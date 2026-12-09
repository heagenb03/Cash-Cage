import React, { createContext, useContext, useState, useEffect, useRef, useCallback, ReactNode } from 'react';
import { useAuth } from '@/contexts/AuthContext';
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
  resolveIntPref,
  resolveFloatPref,
  resolveEnumPref,
} from '@/services/userPrefsService';

type SettlementMode = 'optimal' | 'banker';

const SETTLEMENT_MODES: readonly SettlementMode[] = ['optimal', 'banker'];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface GameDefaultsContextType {
  /** User-preferred rounding unit for new games. Undefined = use the currency's default note. */
  defaultCashUnit: number | undefined;
  /** User-preferred settlement mode for new games. Undefined = 'optimal'. */
  defaultSettlementMode: SettlementMode | undefined;
  /** User-preferred imbalance tolerance for new games (native currency units). Undefined = currency default. */
  defaultTolerance: number | undefined;
  /** User-preferred default buy-in for new games (native currency units). Undefined or 0 = off. */
  defaultBuyIn: number | undefined;
  setDefaultCashUnit: (unit: number) => Promise<void>;
  setDefaultSettlementMode: (mode: SettlementMode) => Promise<void>;
  setDefaultTolerance: (tolerance: number) => Promise<void>;
  setDefaultBuyIn: (amount: number) => Promise<void>;
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

const GameDefaultsContext = createContext<GameDefaultsContextType | undefined>(undefined);

export function GameDefaultsProvider({ children }: { children: ReactNode }) {
  const { user, userDoc } = useAuth();
  const uid = user?.uid;

  const [defaultCashUnit, setCashUnitState] = useState<number | undefined>(undefined);
  const [defaultSettlementMode, setModeState] = useState<SettlementMode | undefined>(undefined);
  const [defaultTolerance, setToleranceState] = useState<number | undefined>(undefined);
  const [defaultBuyIn, setBuyInState] = useState<number | undefined>(undefined);

  // Clear the previous account's defaults DURING RENDER, not in an effect.
  // GameContext stamps these four values onto every new game, so an async reset
  // leaves a window in which the incoming user could create a game carrying the
  // previous user's values — and once stamped they are persisted into the game
  // document, which is far worse than a transient UI flash. Adjusting state in
  // render means no child ever observes the stale value.
  //
  // Keyed on `uid` and nothing else: `userDoc` gets a fresh object identity on
  // every Firestore snapshot for the SAME user (and goes transiently null on
  // the offline/missing-doc paths), so keying on it would blank the defaults
  // repeatedly mid-session.
  const lastUidRef = useRef<string | undefined>(uid);
  if (lastUidRef.current !== uid) {
    lastUidRef.current = uid;
    setCashUnitState(undefined);
    setModeState(undefined);
    setToleranceState(undefined);
    setBuyInState(undefined);
  }

  // Resolve each value: this account's Firestore user doc first, then this
  // account's locally cached copy for whatever the doc did not supply.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      // One-time hygiene: drop the pre-account-scoping device-global keys.
      ensureLegacyPrefsPurged();

      // Signed out: hold "unset" and read no account's preferences.
      if (!uid) return;

      const [
        [storedUnit, storedMode, storedTol, storedBuyIn],
        [unitMarker, modeMarker, tolMarker, buyInMarker],
      ] = await Promise.all([
        Promise.all([
          readPref(PREF_KEYS.defaultCashUnit, uid),
          readPref(PREF_KEYS.defaultSettlementMode, uid),
          readPref(PREF_KEYS.defaultTolerance, uid),
          readPref(PREF_KEYS.defaultBuyIn, uid),
        ]),
        Promise.all([
          readUnsentMarker(PREF_KEYS.defaultCashUnit, uid),
          readUnsentMarker(PREF_KEYS.defaultSettlementMode, uid),
          readUnsentMarker(PREF_KEYS.defaultTolerance, uid),
          readUnsentMarker(PREF_KEYS.defaultBuyIn, uid),
        ]),
      ]);
      const unsentUnit = unitMarker?.text ?? null;
      const unsentMode = modeMarker?.text ?? null;
      const unsentTol = tolMarker?.text ?? null;
      const unsentBuyIn = buyInMarker?.text ?? null;
      // A fast account switch can resolve this read after the next account's
      // reset has already run; dropping it here is what keeps A's value from
      // landing on top of B.
      if (cancelled) return;

      // A preference with an unsent marker was changed locally and never reached
      // the server: the local value wins over the (still old) doc and is re-sent.
      // The marker text is parsed back the same way stored values are.
      const unsentUnitValue = resolveIntPref(undefined, unsentUnit);
      const unsentModeValue = resolveEnumPref(undefined, unsentMode, SETTLEMENT_MODES);
      const unsentTolValue = resolveFloatPref(undefined, unsentTol);
      const unsentBuyInValue = resolveFloatPref(undefined, unsentBuyIn);

      const unit = unsentUnitValue ?? resolveIntPref(userDoc?.defaultCashUnit, storedUnit);
      const mode =
        unsentModeValue ?? resolveEnumPref(userDoc?.defaultSettlementMode, storedMode, SETTLEMENT_MODES);
      const tol = unsentTolValue ?? resolveFloatPref(userDoc?.defaultTolerance, storedTol);
      const buyIn = unsentBuyInValue ?? resolveFloatPref(userDoc?.defaultBuyIn, storedBuyIn);

      // Re-send only while each marker is still the one read here (a newer pick wins).
      if (unsentUnitValue !== undefined && unitMarker) {
        void resendUnsentPref(uid, PREF_KEYS.defaultCashUnit, 'defaultCashUnit', unsentUnitValue, unitMarker);
      }
      if (unsentModeValue !== undefined && modeMarker) {
        void resendUnsentPref(uid, PREF_KEYS.defaultSettlementMode, 'defaultSettlementMode', unsentModeValue, modeMarker);
      }
      if (unsentTolValue !== undefined && tolMarker) {
        void resendUnsentPref(uid, PREF_KEYS.defaultTolerance, 'defaultTolerance', unsentTolValue, tolMarker);
      }
      if (unsentBuyInValue !== undefined && buyInMarker) {
        void resendUnsentPref(uid, PREF_KEYS.defaultBuyIn, 'defaultBuyIn', unsentBuyInValue, buyInMarker);
      }
      // A marker whose text does not parse can never be sent: drop it.
      if (unsentUnitValue === undefined && unitMarker) {
        void dropUnsentMarker(uid, PREF_KEYS.defaultCashUnit, unitMarker);
      }
      if (unsentModeValue === undefined && modeMarker) {
        void dropUnsentMarker(uid, PREF_KEYS.defaultSettlementMode, modeMarker);
      }
      if (unsentTolValue === undefined && tolMarker) {
        void dropUnsentMarker(uid, PREF_KEYS.defaultTolerance, tolMarker);
      }
      if (unsentBuyInValue === undefined && buyInMarker) {
        void dropUnsentMarker(uid, PREF_KEYS.defaultBuyIn, buyInMarker);
      }

      setCashUnitState(unit);
      setModeState(mode);
      setToleranceState(tol);
      setBuyInState(buyIn);

      // Cache anything that came from the user doc, so this account keeps an
      // offline copy. Without it, purging the legacy keys loses the value for a
      // user whose first launch after the update is offline (userDoc is null on
      // that path) and it never self-heals.
      await Promise.all([
        seedPrefIfAbsent(PREF_KEYS.defaultCashUnit, uid, storedUnit, unit),
        seedPrefIfAbsent(PREF_KEYS.defaultSettlementMode, uid, storedMode, mode),
        seedPrefIfAbsent(PREF_KEYS.defaultTolerance, uid, storedTol, tol),
        seedPrefIfAbsent(PREF_KEYS.defaultBuyIn, uid, storedBuyIn, buyIn),
      ]);
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [uid, userDoc]);

  const setDefaultCashUnit = useCallback(async (unit: number) => {
    setCashUnitState(unit);
    await writePref(PREF_KEYS.defaultCashUnit, uid, String(unit));
    if (uid) await sendPref(uid, PREF_KEYS.defaultCashUnit, 'defaultCashUnit', unit, String(unit));
  }, [uid]);

  const setDefaultSettlementMode = useCallback(async (mode: SettlementMode) => {
    setModeState(mode);
    await writePref(PREF_KEYS.defaultSettlementMode, uid, mode);
    if (uid) await sendPref(uid, PREF_KEYS.defaultSettlementMode, 'defaultSettlementMode', mode, mode);
  }, [uid]);

  const setDefaultTolerance = useCallback(async (tolerance: number) => {
    setToleranceState(tolerance);
    await writePref(PREF_KEYS.defaultTolerance, uid, String(tolerance));
    if (uid) await sendPref(uid, PREF_KEYS.defaultTolerance, 'defaultTolerance', tolerance, String(tolerance));
  }, [uid]);

  const setDefaultBuyIn = useCallback(async (amount: number) => {
    setBuyInState(amount);
    await writePref(PREF_KEYS.defaultBuyIn, uid, String(amount));
    if (uid) await sendPref(uid, PREF_KEYS.defaultBuyIn, 'defaultBuyIn', amount, String(amount));
  }, [uid]);

  return (
    <GameDefaultsContext.Provider
      value={{
        defaultCashUnit,
        defaultSettlementMode,
        defaultTolerance,
        defaultBuyIn,
        setDefaultCashUnit,
        setDefaultSettlementMode,
        setDefaultTolerance,
        setDefaultBuyIn,
      }}
    >
      {children}
    </GameDefaultsContext.Provider>
  );
}

export function useGameDefaults(): GameDefaultsContextType {
  const context = useContext(GameDefaultsContext);
  if (context === undefined) {
    throw new Error('useGameDefaults must be used within a GameDefaultsProvider');
  }
  return context;
}
