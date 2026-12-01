import AsyncStorage from '@react-native-async-storage/async-storage';
import { prefKeyFor } from '@/services/userPrefsService';

/**
 * Per-account device copy of the tier fields. Firestore uses a memory cache, so an
 * offline cold start never gets the user doc; this copy keeps a Pro or trialing
 * account from reading as Free until a live doc arrives. It is never a source of
 * truth once a live doc exists for the same uid.
 */
export interface TierSnapshot {
  tier: string | null;
  trialEndsAt: Date | null;
  proSince: Date | null;
  createdAt: Date | null;
}

export interface TierSnapshotInput {
  tier?: unknown;
  trialEndsAt?: Date | null;
  proSince?: Date | null;
  createdAt?: Date | null;
}

export const TIER_CACHE_KEY = 'cc.tierCache';

// Last serialised value written per uid this session: snapshot listeners fire on
// every stat counter change, and the tier fields rarely change.
const lastWritten = new Map<string, string>();

/** Drops the session write memo for a uid so a purged copy is not skipped as unchanged. */
export function forgetTierCacheMemo(uid: string): void {
  lastWritten.delete(uid);
}

export function tierSnapshotOf(doc: TierSnapshotInput): TierSnapshot {
  return {
    tier: typeof doc.tier === 'string' ? doc.tier : null,
    trialEndsAt: doc.trialEndsAt ?? null,
    proSince: doc.proSince ?? null,
    createdAt: doc.createdAt ?? null,
  };
}

const toMs = (d: Date | null): number | null => (d ? d.getTime() : null);

const fromMs = (v: unknown): Date | null => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return new Date(v);
};

function serialise(snap: TierSnapshot): string {
  return JSON.stringify({
    tier: snap.tier,
    trialEndsAt: toMs(snap.trialEndsAt),
    proSince: toMs(snap.proSince),
    createdAt: toMs(snap.createdAt),
  });
}

/** Never throws; bad JSON or a storage error reads as no copy. */
export async function readTierCache(uid: string): Promise<TierSnapshot | null> {
  try {
    const raw = await AsyncStorage.getItem(prefKeyFor(TIER_CACHE_KEY, uid));
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object') return null;
    return {
      tier: typeof p.tier === 'string' ? p.tier : null,
      trialEndsAt: fromMs(p.trialEndsAt),
      proSince: fromMs(p.proSince),
      createdAt: fromMs(p.createdAt),
    };
  } catch {
    return null;
  }
}

/** Never throws. */
export async function writeTierCache(uid: string, snap: TierSnapshot): Promise<void> {
  try {
    const value = serialise(snap);
    if (lastWritten.get(uid) === value) return;
    await AsyncStorage.setItem(prefKeyFor(TIER_CACHE_KEY, uid), value);
    lastWritten.set(uid, value);
  } catch {
    // best effort
  }
}

/** A live doc for the current uid wins; otherwise that uid's device copy. */
export function effectiveTierDoc(p: {
  uid: string | undefined;
  liveDoc: TierSnapshotInput | null;
  liveDocUid: string | null;
  cached: { uid: string; snap: TierSnapshot } | null;
}): TierSnapshot | null {
  if (p.uid && p.liveDocUid === p.uid && p.liveDoc) return tierSnapshotOf(p.liveDoc);
  if (p.cached && p.cached.uid === p.uid) return p.cached.snap;
  // Signed in as someone else with no copy: never show the previous account's live doc.
  if (p.uid) return null;
  return p.liveDoc ? tierSnapshotOf(p.liveDoc) : null;
}
