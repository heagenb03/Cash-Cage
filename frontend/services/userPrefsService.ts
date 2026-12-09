import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Account-scoped storage for the user's *game default* preferences.
 *
 * These values were originally stored under device-global keys (`cc.currency`,
 * `cc.defaultBuyIn`, ...). That leaked one account's settings into another's
 * session on a shared device: account B, whose Firestore user doc carries no
 * value for the field, fell through to the AsyncStorage copy that account A had
 * written. For `defaultBuyIn` the leaked value is then stamped onto B's new
 * games and creates real buy-in transactions.
 *
 * Keys are now namespaced by uid. The local copy is still the offline-first
 * fallback for *that* account: signed in, offline, cold start, no user doc — B
 * resolves B's own last value and nobody else's.
 *
 * NOT covered here, deliberately: onboarding and review-prompt state
 * (`cc.intro_seen`, `cc.help_hint_seen`, `review_last_prompt_date`,
 * `review_pending`). Those describe the
 * device/install, not the account, and stay device-global.
 */

/** Base (unnamespaced) key per preference. Namespace with {@link prefKeyFor}. */
export const PREF_KEYS = {
  currency: 'cc.currency',
  defaultCashUnit: 'cc.defaultCashUnit',
  defaultSettlementMode: 'cc.defaultSettlementMode',
  defaultTolerance: 'cc.defaultTolerance',
  defaultBuyIn: 'cc.defaultBuyIn',
} as const;

/**
 * The pre-account-scoping device-global keys. These are PURGED, never migrated:
 * migrating would copy whoever-set-it-last into the first account that signs in
 * after the update, which is the leak this module exists to close. Anyone who
 * set a preference while signed in and online has it in their Firestore user
 * doc, which resolves ahead of storage anyway, so they see no change.
 */
export const LEGACY_PREF_KEYS: readonly string[] = Object.values(PREF_KEYS);

/** Per-account local key for a preference. */
export function prefKeyFor(base: string, uid: string): string {
  return `${base}:${uid}`;
}

/**
 * Read an account's stored preference. Returns null when signed out — there is
 * no anonymous bucket, and falling back to one would re-open the leak.
 */
export async function readPref(base: string, uid: string | undefined): Promise<string | null> {
  if (!uid) return null;
  try {
    return await AsyncStorage.getItem(prefKeyFor(base, uid));
  } catch {
    return null;
  }
}

/** Persist an account's preference. A no-op when signed out. Never throws. */
export async function writePref(
  base: string,
  uid: string | undefined,
  value: string
): Promise<void> {
  if (!uid) return;
  try {
    await AsyncStorage.setItem(prefKeyFor(base, uid), value);
  } catch {
    // Storage failure is not fatal — Firestore still carries the value.
  }
}

/**
 * Cache a value that resolved from the Firestore user doc into this account's
 * local key, but only when there is no local copy yet.
 *
 * This is what makes purging the legacy keys lossless. Without it, an existing
 * user whose first launch after the update happens OFFLINE loses the value
 * outright: `AuthContext` leaves `userDoc` null on the `unavailable` path, the
 * legacy key has just been purged, and the namespaced key was never written
 * (only the setters write it). It would not self-heal either — coming back
 * online populates `userDoc` for display but writes nothing locally, so every
 * later offline cold start would revert again. Seeding on resolve also gives a
 * second device a local cache without the user re-picking anything.
 *
 * `stored !== null` short-circuits, so a value the user changed on this device
 * is never clobbered by a staler doc copy.
 */
export async function seedPrefIfAbsent(
  base: string,
  uid: string | undefined,
  stored: string | null,
  resolved: string | number | undefined
): Promise<void> {
  if (!uid || stored !== null || resolved === undefined) return;
  await writePref(base, uid, String(resolved));
}

// ---------------------------------------------------------------------------
// Unsent-preference markers.
//
// Firestore's `updateDoc` does not reject offline: it resolves only when the
// server acks, and with the in-memory cache a queued write dies with the
// process. So a preference changed offline would (a) hold any caller that awaits
// the write, and (b) after a kill + relaunch lose to the still-old `userDoc`.
// `sendPref` writes a per-preference, per-uid marker BEFORE sending and removes
// it only on ack, only if it still holds exactly what that call wrote. The
// marker is `v2:<seq>:<text>`: the seq is unique per call, so an ack for an
// earlier pick of the same value (A, B, A) cannot clear the latest one.
// While a marker is set, the loads resolve the preference from the local copy
// and re-send it with `resendUnsentPref`, which sends only if the marker is
// still the one the load read, and never rewrites it. A marker without the
// `v2:` prefix (written by an earlier build) is plain text.
// ---------------------------------------------------------------------------

/** Appended to a preference base key to form its unsent-marker base key. */
export const UNSENT_SUFFIX = '.unsent';

/**
 * Marker base keys, one per preference. Deliberately NOT part of `PREF_KEYS`
 * (which feeds the legacy purge); they are in `ACCOUNT_KEY_BASES` instead.
 */
export const UNSENT_PREF_KEY_BASES: readonly string[] = Object.values(PREF_KEYS).map(
  (base) => base + UNSENT_SUFFIX
);

const MARKER_PREFIX = 'v2:';

/** An unsent marker: the preference text and the exact stored value. */
export interface UnsentMarker {
  text: string;
  raw: string;
}

function parseMarker(raw: string): UnsentMarker {
  if (raw.startsWith(MARKER_PREFIX)) {
    const rest = raw.slice(MARKER_PREFIX.length);
    const sep = rest.indexOf(':');
    if (sep >= 0) return { text: rest.slice(sep + 1), raw };
  }
  return { text: raw, raw };
}

let markerSeq = 0;
function newMarkerRaw(text: string): string {
  markerSeq += 1;
  return `${MARKER_PREFIX}${Date.now()}.${markerSeq}:${text}`;
}

/** The unsent marker of a preference whose Firestore write has not been acked, or null. */
export async function readUnsentMarker(base: string, uid: string | undefined): Promise<UnsentMarker | null> {
  const raw = await readPref(base + UNSENT_SUFFIX, uid);
  return raw === null ? null : parseMarker(raw);
}

/** The local text of a preference whose Firestore write has not been acked, or null. */
export async function readUnsentPref(base: string, uid: string | undefined): Promise<string | null> {
  return (await readUnsentMarker(base, uid))?.text ?? null;
}

type PrefSender = (uid: string, patch: Record<string, unknown>) => Promise<void>;

function defaultSend(uid: string, patch: Record<string, unknown>): Promise<void> {
  // Lazy so importing this module (accountKeys, tests) does not initialise Firebase.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { doc, updateDoc } = require('firebase/firestore');
  const { db } = require('./firebaseService');
  /* eslint-enable @typescript-eslint/no-require-imports */
  return updateDoc(doc(db, 'users', uid), patch);
}

// Marker writes and compare-and-removes for one marker key run one at a time, in
// call order: the ack's read-compare-remove spans awaits, and a newer marker
// written between them would otherwise be deleted.
const markerChains = new Map<string, Promise<void>>();

function enqueueMarkerOp(key: string, op: () => Promise<void>): Promise<void> {
  const prev = markerChains.get(key) ?? Promise.resolve();
  const next = prev.then(op, op);
  const tail = next.catch(() => undefined);
  markerChains.set(key, tail);
  void tail.then(() => {
    if (markerChains.get(key) === tail) markerChains.delete(key);
  });
  return next;
}

// Pending sends by marker key, so a repeat call with the same text (sendPref) or
// the same marker (resendUnsentPref) is a no-op (the contexts' load runs on
// every userDoc snapshot). `written` settles once that entry's marker write has run,
// so a duplicate sendPref resolves no earlier than the first one.
type InFlightEntry = { text: string; raw: string; written: Promise<void> };
const inFlight = new Map<string, InFlightEntry>();

/** Tests only: forget the module-level marker state so one test cannot leak into the next. */
export function __resetUnsentPrefStateForTests(): void {
  inFlight.clear();
  markerChains.clear();
  deniedOnce.clear();
  markerSeq = 0;
}

/** Ack handler: remove the marker only if it still holds `raw`. */
function clearMarkerIf(key: string, raw: string): Promise<void> {
  return enqueueMarkerOp(key, async () => {
    if ((await AsyncStorage.getItem(key)) === raw) await AsyncStorage.removeItem(key);
  }).catch((err) => console.warn('sendPref: could not clear the unsent marker', key, err));
}

/**
 * How the server refused a preference write: 'invalid' (the value, never accepted),
 * 'denied' (the rules), or 'retry' (offline or transient: keep the marker).
 */
export function prefRejectionKind(err: unknown): 'invalid' | 'denied' | 'retry' {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code !== 'string') return 'retry';
  const bare = code.startsWith('firestore/') ? code.slice('firestore/'.length) : code;
  if (bare === 'invalid-argument') return 'invalid';
  if (bare === 'permission-denied') return 'denied';
  return 'retry';
}

// Marker raws refused once with permission-denied. Right after signup the rules refuse
// writes for a few seconds while the auth token propagates, so one refusal is not proof:
// the marker is kept and the next load's re-send tries again. A second refusal of the
// same marker drops it, so a write the rules really refuse is not re-sent forever.
const deniedOnce = new Set<string>();

function startSend(
  key: string,
  entry: InFlightEntry,
  run: () => Promise<void>
): void {
  const release = () => {
    if (inFlight.get(key) === entry) inFlight.delete(key);
  };
  try {
    run().then(
      () => {
        deniedOnce.delete(entry.raw);
        return clearMarkerIf(key, entry.raw);
      },
      (err) => {
        const kind = prefRejectionKind(err);
        // Offline or a transient failure: the marker stays so the next load retries.
        if (kind === 'retry') return undefined;
        if (kind === 'denied' && !deniedOnce.has(entry.raw)) {
          deniedOnce.add(entry.raw);
          return undefined;
        }
        deniedOnce.delete(entry.raw);
        console.warn('sendPref: the server refused the preference; dropping its unsent marker', key, kind);
        return clearMarkerIf(key, entry.raw);
      }
    ).finally(release);
  } catch (err) {
    release();
    console.warn('sendPref: send threw', key, err);
  }
}

/**
 * Send a preference to the user doc with an unsent marker around it.
 *
 * Resolves once the marker is written; the Firestore send continues in the
 * background and clears the marker on ack. Never throws.
 */
export async function sendPref(
  uid: string,
  base: string,
  field: string,
  value: string | number,
  text: string,
  send: PrefSender = defaultSend
): Promise<void> {
  const key = prefKeyFor(base + UNSENT_SUFFIX, uid);
  const pending = inFlight.get(key);
  if (pending?.text === text) {
    await pending.written;
    return;
  }
  const raw = newMarkerRaw(text);
  const written = enqueueMarkerOp(key, () => AsyncStorage.setItem(key, raw)).catch((err) => {
    // Not fatal: the send below still carries the value while the app lives.
    console.warn('sendPref: could not write the unsent marker', key, err);
  });
  const entry: InFlightEntry = { text, raw, written };
  inFlight.set(key, entry);
  await written;
  startSend(key, entry, () => send(uid, { [field]: value }));
}

/**
 * Re-send a preference whose unsent marker a load read (`readUnsentMarker`).
 *
 * Sends only if the stored marker is still exactly `marker.raw` (a newer pick
 * wins otherwise), never writes the marker, and on ack removes it only if it
 * still holds `marker.raw`. A repeat call for the same marker while one is
 * pending is a no-op. Resolves once the check has run; never throws.
 */
export async function resendUnsentPref(
  uid: string,
  base: string,
  field: string,
  value: string | number,
  marker: UnsentMarker,
  send: PrefSender = defaultSend
): Promise<void> {
  const key = prefKeyFor(base + UNSENT_SUFFIX, uid);
  if (inFlight.get(key)?.raw === marker.raw) return;
  try {
    await enqueueMarkerOp(key, async () => {
      if ((await AsyncStorage.getItem(key)) !== marker.raw) return;
      // Any other pending send is a newer pick (its marker write is queued behind this
      // op): it owns the slot, and taking it would dedupe a later pick of this text.
      if (inFlight.has(key)) return;
      const entry: InFlightEntry = { text: marker.text, raw: marker.raw, written: Promise.resolve() };
      inFlight.set(key, entry);
      // Started inside the marker op, so no newer marker write can land between
      // the check and the send; Firestore applies this client's writes in order.
      startSend(key, entry, () => send(uid, { [field]: value }));
    });
  } catch (err) {
    console.warn('resendUnsentPref: could not read the unsent marker', key, err);
  }
}

/**
 * Remove an unsent marker a load read but cannot use (its text does not parse as a
 * value of the preference), only if it still holds `marker.raw`. Never throws.
 */
export async function dropUnsentMarker(uid: string, base: string, marker: UnsentMarker): Promise<void> {
  await clearMarkerIf(prefKeyFor(base + UNSENT_SUFFIX, uid), marker.raw);
}

/** Drop the legacy device-global keys. Idempotent; never throws. */
export async function purgeLegacyPrefKeys(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([...LEGACY_PREF_KEYS]);
  } catch {
    // Nothing depends on the purge succeeding — the namespaced keys are the
    // only ones ever read.
  }
}

let purgeOnce: Promise<void> | null = null;

/** Run {@link purgeLegacyPrefKeys} at most once per app launch. */
export function ensureLegacyPrefsPurged(): Promise<void> {
  if (!purgeOnce) purgeOnce = purgeLegacyPrefKeys();
  return purgeOnce;
}

// ---------------------------------------------------------------------------
// Resolution: Firestore user doc wins, then this account's stored copy, then
// undefined (= "unset", which each caller maps to its own default).
//
// `0` is a LEGITIMATE value for defaultBuyIn — it is the OFF switch. Every
// check below is an explicit type/finite test for exactly that reason. Do not
// "simplify" any of these to `||` or a bare truthiness test.
// ---------------------------------------------------------------------------

function fromDoc(docValue: unknown): number | undefined {
  return typeof docValue === 'number' && Number.isFinite(docValue) ? docValue : undefined;
}

function fromStored(stored: string | null, parse: (s: string) => number): number | undefined {
  if (stored === null) return undefined;
  const n = parse(stored);
  return Number.isFinite(n) ? n : undefined;
}

/** Resolve a decimal preference (tolerance, buy-in). */
export function resolveFloatPref(docValue: unknown, stored: string | null): number | undefined {
  return fromDoc(docValue) ?? fromStored(stored, parseFloat);
}

/** Resolve an integer preference (cash rounding unit). */
export function resolveIntPref(docValue: unknown, stored: string | null): number | undefined {
  return fromDoc(docValue) ?? fromStored(stored, (s) => parseInt(s, 10));
}

/** Resolve a string-enum preference (settlement mode, currency code). */
export function resolveEnumPref<T extends string>(
  docValue: unknown,
  stored: string | null,
  allowed: readonly T[]
): T | undefined {
  if (typeof docValue === 'string' && (allowed as readonly string[]).includes(docValue)) {
    return docValue as T;
  }
  if (stored !== null && (allowed as readonly string[]).includes(stored)) {
    return stored as T;
  }
  return undefined;
}
