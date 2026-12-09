import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo, ReactNode } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import {
  CurrencyCode,
  CurrencyMeta,
  SUPPORTED_CURRENCIES,
  DEFAULT_CURRENCY,
} from '@/constants/Currencies';
import {
  PREF_KEYS,
  readPref,
  readUnsentMarker,
  resendUnsentPref,
  dropUnsentMarker,
  writePref,
  sendPref,
  ensureLegacyPrefsPurged,
  seedPrefIfAbsent,
  resolveEnumPref,
} from '@/services/userPrefsService';
import { createCurrencyFormatters } from '@/utils/currencyFormat';
import { gameCurrencyCode, formattersFor } from '@/utils/gameCurrency';
import type { Game } from '@/types/game';

const CURRENCY_CODES = Object.keys(SUPPORTED_CURRENCIES) as CurrencyCode[];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface CurrencyContextType {
  currency: CurrencyCode;
  meta: CurrencyMeta;
  setCurrency: (code: CurrencyCode) => Promise<void>;
  /** Full locale-formatted amount, e.g. "$1,234.56", "¥1,235", "1.234,56 €" */
  formatAmount: (value: number) => string;
  /**
   * Compact stat format at a flat 1,000 threshold, e.g. "$1.2k", "￥1.2k".
   * For summary and profile tiles, which show computed totals at a glance.
   */
  formatAmountCompact: (value: number) => string;
  /**
   * Compact format whose threshold scales with the currency's smallest banknote
   * (JPY does not truncate until ￥200,000). For the collapsed Settings row,
   * which echoes a value the host chose — see docs/superpowers/specs/
   * 2026-08-10-compact-amount-formatting-design.md.
   */
  formatAmountCompactScaled: (value: number) => string;
  /**
   * True once the CURRENT account's currency came from a real source: this account's
   * user doc (fetched and existing, even with no currency field, which legitimately
   * means USD) or this account's stored copy. Never true on the guessed default.
   * False while signed out, before the first resolution, and right after an account
   * switch. Anything that WRITES a currency into a game waits on this.
   */
  currencyReady: boolean;
  /**
   * `currencyReady`, OR: the local copy has been read and the user-doc fetch has
   * finished without supplying one (offline on a new device). Then `currency` is the
   * default and may be used to CLASSIFY for display, never to stamp. Lets read-only
   * screens leave their loading state instead of spinning forever.
   */
  currencySettled: boolean;
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

const CurrencyContext = createContext<CurrencyContextType | undefined>(undefined);

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const { user, userDoc, userDocUid, userDocSettledUid } = useAuth();
  const uid = user?.uid;

  // Resolve starting currency: userDoc > this account's local copy (in effect)
  const [currency, setCurrencyState] = useState<CurrencyCode>(DEFAULT_CURRENCY);

  // The uid whose currency load() has resolved. `currencyReady` compares it with
  // the current uid, and it is also cleared on every uid change (below) so a
  // return to a previously-ready uid (A -> signed out -> A) is not ready again
  // until load() has run for it.
  const [readyUid, setReadyUid] = useState<string | undefined>(undefined);
  const currencyReady = uid != null && readyUid === uid;
  // The uid whose local copy load() has read (whatever it found). Cleared with readyUid.
  const [localReadUid, setLocalReadUid] = useState<string | undefined>(undefined);
  const currencySettled =
    currencyReady || (uid != null && localReadUid === uid && userDocSettledUid === uid);

  // Drop the previous account's currency DURING RENDER so no child ever formats
  // an amount in a currency belonging to a different account. Keyed on `uid`
  // alone — `userDoc` gets a new identity on every Firestore snapshot for the
  // same user and goes transiently null while offline.
  const lastUidRef = useRef<string | undefined>(uid);
  if (lastUidRef.current !== uid) {
    lastUidRef.current = uid;
    setCurrencyState(DEFAULT_CURRENCY);
    setReadyUid(undefined);
    setLocalReadUid(undefined);
  }

  // On auth change: read from this account's userDoc first, then its local copy
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      ensureLegacyPrefsPurged();
      // Signed out: stay on the default and read no account's preference.
      if (!uid) return;
      const [stored, unsentMarker] = await Promise.all([
        readPref(PREF_KEYS.currency, uid),
        readUnsentMarker(PREF_KEYS.currency, uid),
      ]);
      const unsent = unsentMarker?.text ?? null;
      // Guard against a fast account switch resolving out of order.
      if (cancelled) return;
      // Trust userDoc only when it is THIS account's fetched, existing doc: on an
      // account switch it can still hold the previous account's data for a moment.
      const docIsOurs = userDocUid === uid;
      // An unsent marker means the local change never reached the server: the
      // local copy wins over the (still old) doc, and the change is sent again.
      const unsentCode = resolveEnumPref<CurrencyCode>(undefined, unsent, CURRENCY_CODES);
      const resolved =
        unsentCode ??
        resolveEnumPref<CurrencyCode>(docIsOurs ? userDoc?.currency : undefined, stored, CURRENCY_CODES);
      // Re-send only while the marker is still the one read here (a newer pick wins).
      if (unsentCode !== undefined && unsentMarker) {
        void resendUnsentPref(uid, PREF_KEYS.currency, 'currency', unsentCode, unsentMarker);
      } else if (unsentMarker) {
        // A marker whose text is not a known currency can never be sent: drop it.
        void dropUnsentMarker(uid, PREF_KEYS.currency, unsentMarker);
      }
      setLocalReadUid(uid);
      if (resolved !== undefined) {
        setCurrencyState(resolved);
        setReadyUid(uid);
      } else if (docIsOurs) {
        // The doc exists and has no currency: the account really is on the default.
        setCurrencyState(DEFAULT_CURRENCY);
        setReadyUid(uid);
      }
      // Otherwise no real source yet: leave currency and readiness as they are. A
      // transient null userDoc must not un-ready an account or reset its currency,
      // and the default must never be reported ready (it would be stamped).
      // Keep an offline copy of a doc-supplied currency for this account — see
      // seedPrefIfAbsent for why purging the legacy key needs this to be lossless.
      await seedPrefIfAbsent(PREF_KEYS.currency, uid, stored, resolved);
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [uid, userDoc, userDocUid]);

  const setCurrency = useCallback(async (code: CurrencyCode) => {
    setCurrencyState(code);
    // Persist locally immediately (works offline)
    await writePref(PREF_KEYS.currency, uid, code);
    // Sync to Firestore if signed in. Resolves once the unsent marker is written;
    // the server ack is NOT awaited (offline it never comes).
    if (uid) await sendPref(uid, PREF_KEYS.currency, 'currency', code, code);
  }, [uid]);

  // One formatter bundle per currency, not one per call. PlayerCardActive calls
  // formatAmount 4x per card, so a 50-player active screen would otherwise
  // construct ~200 Intl.NumberFormats per mount. `currency` is a plain string, so
  // this rebuilds only on a real currency change.
  //
  // Construction can throw on a runtime with limited Intl support, and it happens
  // during render — createCurrencyFormatters catches it internally and degrades
  // to a symbol-prefix fallback rather than taking the whole provider down.
  const { meta, formatAmount, formatAmountCompact, formatAmountCompactScaled } = useMemo(
    () => createCurrencyFormatters(currency),
    [currency],
  );

  return (
    <CurrencyContext.Provider
      value={{
        currency,
        meta,
        setCurrency,
        formatAmount,
        formatAmountCompact,
        formatAmountCompactScaled,
        currencyReady,
        currencySettled,
      }}
    >
      {children}
    </CurrencyContext.Provider>
  );
}

export function useCurrency(): CurrencyContextType {
  const context = useContext(CurrencyContext);
  if (context === undefined) {
    throw new Error('useCurrency must be used within a CurrencyProvider');
  }
  return context;
}

/**
 * Re-provides the account context with a game's own currency, so every amount in
 * the subtree formats in the currency the game was played in. The setter and the
 * readiness flags stay the account's.
 */
export function GameCurrencyScope({
  game,
  children,
}: {
  game: Game | null | undefined;
  children: ReactNode;
}) {
  const account = useCurrency();
  const code = gameCurrencyCode(game, account.currency);
  const value = useMemo<CurrencyContextType>(
    () => ({ ...account, currency: code, ...formattersFor(code) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [account, code],
  );
  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}
