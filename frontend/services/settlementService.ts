import {
  PlayerBalance,
  Settlement,
  SettlementRequestSettings,
  SettlementResult,
  SettlementSource,
  Validation,
} from '@/types/game';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { SERVER_REJECTED_SENTINEL } from '@/constants/settlementSentinels';
import { getAppCheckTokenFor } from '@/services/appCheck';
import { roundToUnit } from '@/utils/roundingUtils';
import { roundCents } from '@/utils/roundCents';
import { roundAndAbsorb, spreadImbalance } from '@/utils/settlementParity';

/**
 * How long the client waits for the server solver before falling back to greedy.
 *
 * The server's own CBC budget is 5s of CPU, which is ~5s of wall clock at
 * MemorySize: 1769 — but the limit is SOFT (CBC checks it at branch-and-bound
 * nodes) and measured overshoot reached ~4s at N=24. Observed tail on dev at N=50
 * with the full production request body: 8393ms. Cold starts on the container-image
 * Lambda add another 2-3s (see backend/CLAUDE.md).
 *
 * 10s left roughly 1.6s of margin at N=50 and produced greedy fallbacks. Do not
 * lower this without re-probing, and never set it equal to the solver's limit.
 */
const DEFAULT_TIMEOUT_MS = 15000;
const SETTLEMENT_ENDPOINT_PATH = '/settlements/optimal';
/** Longest the client waits for an App Check token before sending without one. */
const APP_CHECK_TOKEN_WAIT_MS = 3000;

export interface SettlementOptions {
  /** Optional fully qualified endpoint overriding the default base + path. */
  endpoint?: string;
  /** Milliseconds to wait before aborting the server request. */
  timeoutMs?: number;
  /** Forces the calculation to stay on-device even if a server endpoint exists. */
  forceLocal?: boolean;
  /** Lets callers pass their own AbortSignal (used for screen unmounts). */
  signal?: AbortSignal;
  /** Extra tuning flags forwarded to the backend solver. */
  settings?: SettlementRequestSettings;
}

interface SettlementApiResponse {
  settlements: Settlement[];
  algorithm?: string;
  generatedAt?: string;
  requestId?: string;
  warnings?: string[];
  /** false: an empty list is a real answer (nothing to pay). true or absent (pre-2.1.2 server): an empty list is a rejection. */
  rejected?: boolean;
}

export function calculateOptimalSettlements(balances: PlayerBalance[]): Settlement[] {
  const settlements: Settlement[] = [];
  
  const debtorsDict = balances.filter(b => b.netBalance < 0)
    .map(b => ({ name: b.playerName, amount: Math.abs(b.netBalance) }))
    .sort((a, b) => b.amount - a.amount);

  const creditorsDict = balances.filter(b => b.netBalance > 0)
    .map(b => ({ name: b.playerName, amount: b.netBalance }))
    .sort((a, b) => b.amount - a.amount);

  let debtorIndex = 0;
  let creditorIndex = 0;

  while (debtorIndex < debtorsDict.length && creditorIndex < creditorsDict.length) {
    const debtor = debtorsDict[debtorIndex];
    const creditor = creditorsDict[creditorIndex];

    const settlementAmount = Math.min(debtor.amount, creditor.amount);
    
    settlements.push({
      from: debtor.name,
      to: creditor.name,
      amount: parseFloat(settlementAmount.toFixed(2))
    });
    
    debtor.amount -= settlementAmount;
    creditor.amount -= settlementAmount;
    
    if (debtor.amount === 0) {
      debtorIndex++;
    }
    if (creditor.amount === 0) {
      creditorIndex++;
    }
  }
  
  return settlements;
}

const LOCAL_ALGORITHM_ID = 'client-greedy-v1';
const DEFAULT_SERVER_ALGORITHM_ID = 'server-milp-v1';
const LOCAL_BANKER_ALGORITHM_ID = 'client-banker-v1';

/**
 * Marks "the solve outlived the client's budget" in `SettlementResult.error`.
 *
 * Deliberately not derived from the error message: an aborted fetch rejects with a
 * platform-dependent message — "Aborted" on React Native, "The user aborted a
 * request." elsewhere — so the message cannot be branched on.
 *
 * This only means the request was not answered inside our own budget — the server
 * may or may not have been reached (a DNS blackhole or dropped packets can abort
 * here with the fetch never actually landing). Copy keyed off this value must not
 * claim the server was reached (see utils/fallbackBannerCopy.ts).
 */
export const SOLVER_TIMEOUT_SENTINEL = 'solver-timeout';

/**
 * Local greedy fallback. Runs the server's two pre-solve steps first, in the server's
 * order (spread the imbalance, then round to the unit with the biggest winner
 * absorbing the leftover), so only the solver differs from `server-milp-v1`. Unlike
 * the server it spreads an over-tolerance imbalance too: it is the only path that can
 * settle such a table (bug-357). `warnings` are the server's (if it rejected) followed
 * by this solve's own; `undefined` when both are empty.
 */
function createLocalSettlementResult(
  balances: PlayerBalance[],
  reason?: string,
  cashRoundingUnit?: number,
  warnings?: string[],
): SettlementResult {
  const spread = spreadImbalance(balances);
  const unit = typeof cashRoundingUnit === 'number' && cashRoundingUnit > 0 ? cashRoundingUnit : 0;
  const rounded = roundAndAbsorb(spread.balances, unit);

  const clientWarnings = [spread.warning, rounded.warning].filter(
    (w): w is string => typeof w === 'string',
  );
  const allWarnings = [...(warnings ?? []), ...clientWarnings];

  return {
    settlements: calculateOptimalSettlements(rounded.balances),
    algorithm: LOCAL_ALGORITHM_ID,
    source: 'client',
    generatedAt: new Date().toISOString(),
    error: reason,
    warnings: allWarnings.length > 0 ? allWarnings : undefined,
  };
}

/**
 * Casino / "the bank" settlement for a home game where buy-ins are handed to the
 * banker live and the banker holds the pot. At the end the banker pays each player
 * their full cash-out (stack value) — NOT their net: a player who finished down
 * still redeems whatever chips they have left. Losers are never chased at the end;
 * their buy-ins are already in the pot. Computed on-device only.
 *   for each non-banker with cash-out > 0:  { from: banker, to: player, amount: cashout }
 */
export function calculateBankerSettlements(
  balances: PlayerBalance[],
  banker: { id: string; name: string },
  cashRoundingUnit?: number,
): SettlementResult {
  const unit =
    typeof cashRoundingUnit === 'number' && cashRoundingUnit > 0 ? cashRoundingUnit : 0;

  const settlements: Settlement[] = [];
  for (const b of balances) {
    if (b.playerId === banker.id) continue;
    const cashout = parseFloat(roundToUnit(b.totalCashouts, unit).toFixed(2));
    if (cashout > 0) {
      settlements.push({ from: banker.name, to: b.playerName, amount: cashout });
    }
  }

  return {
    settlements,
    algorithm: LOCAL_BANKER_ALGORITHM_ID,
    source: 'client',
    generatedAt: new Date().toISOString(),
  };
}

function resolveEndpoint(customEndpoint?: string): string | undefined {
  if (customEndpoint) {
    return customEndpoint;
  }

  const baseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  if (!baseUrl) {
    return undefined;
  }

  return `${baseUrl.replace(/\/$/, '')}${SETTLEMENT_ENDPOINT_PATH}`;
}

function sanitizeSettings(
  settings?: SettlementRequestSettings
): SettlementRequestSettings | undefined {
  if (!settings) {
    return undefined;
  }

  const entries = Object.entries(settings).filter(([, value]) =>
    typeof value === 'number' && Number.isFinite(value)
  );

  if (entries.length === 0) {
    return undefined;
  }

  return Object.fromEntries(entries) as SettlementRequestSettings;
}

function normalizeSettlements(raw: Settlement[]): Settlement[] {
  return raw
    .filter(
      (item): item is Settlement =>
        Boolean(item) &&
        typeof item.from === 'string' &&
        typeof item.to === 'string' &&
        (typeof item.amount === 'number' || typeof item.amount === 'string')
    )
    .map(item => ({
      from: item.from,
      to: item.to,
      amount: Number(item.amount),
    }))
    .filter(item => Number.isFinite(item.amount));
}

function toSerializableBalances(balances: PlayerBalance[]): PlayerBalance[] {
  return balances.map(balance => ({
    ...balance,
    totalBuyins: Number(balance.totalBuyins),
    totalCashouts: Number(balance.totalCashouts),
    netBalance: Number(balance.netBalance),
  }));
}

/** True when every player nets zero (so there is nothing to pay). */
export function isNothingToSettle(balances: PlayerBalance[]): boolean {
  return balances.length > 0 && balances.every(b => Math.abs(b.netBalance) < 0.005);
}

/** Only the on-device greedy fallback is a fallback; 'none' is a normal result. */
export function isFallbackSource(source: SettlementSource): boolean {
  return source === 'client';
}

/**
 * Server-first settlement resolver (POST /settlements/optimal):
 * Request body → { balances: PlayerBalance[], settings?: SettlementRequestSettings }
 * Response body → { settlements: Settlement[], algorithm?: string, generatedAt?: string, requestId?: string, warnings?: string[] }
 * Falls back to the local greedy solver whenever the remote endpoint is unavailable.
 */
export async function getSettlements(
  balances: PlayerBalance[],
  options: SettlementOptions = {}
): Promise<SettlementResult> {
  const fallbackReason = options.forceLocal ? 'force-local' : undefined;

  if (options.forceLocal || balances.length === 0) {
    return createLocalSettlementResult(balances, fallbackReason, options.settings?.cashRoundingUnit);
  }

  if (isNothingToSettle(balances)) {
    return {
      settlements: [],
      algorithm: 'none-v1',
      source: 'none',
      generatedAt: new Date().toISOString(),
    };
  }

  const endpoint = resolveEndpoint(options.endpoint);
  if (!endpoint) {
    return createLocalSettlementResult(balances, 'missing-endpoint', options.settings?.cashRoundingUnit);
  }

  // Await the token BEFORE the request timeout starts so the wait does not eat the request budget.
  const appCheckToken = await getAppCheckTokenFor(APP_CHECK_TOKEN_WAIT_MS);

  const controller = options.signal ? null : new AbortController();
  const signal = options.signal ?? controller?.signal;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(appCheckToken ? { 'X-Firebase-AppCheck': appCheckToken } : {}),
        'X-App-Version': Constants.expoConfig?.version ?? 'unknown',
        'X-App-Platform': Platform.OS,
      },
      body: JSON.stringify({
        balances: toSerializableBalances(balances),
        settings: sanitizeSettings(options.settings),
      }),
      signal,
    });

    if (!response.ok) {
      throw new Error(`Server responded with status ${response.status}`);
    }

    const payload = (await response.json()) as SettlementApiResponse;

    // An empty settlements array WITH warnings is a deliberate server rejection
    // (e.g. imbalance over tolerance), not a malformed payload — fall back to
    // the local solver but keep the server's explanation.
    // bug-811: the server says the table had nothing left to pay (e.g. the imbalance
    // adjustment or cash rounding zeroed every balance). That is an answer, not a failure,
    // but only when the same pre-solve on the device agrees: a solver that found no solution
    // (or could not start) also answers empty with rejected: false, and caching that would
    // show and share "nobody pays" for a table with real balances.
    if (Array.isArray(payload.settlements) && payload.settlements.length === 0 && payload.rejected === false) {
      const local = createLocalSettlementResult(balances, undefined, options.settings?.cashRoundingUnit);
      if (local.settlements.length > 0) {
        throw new Error('Server returned no settlements for a table with payments owed');
      }
      return {
        settlements: [],
        algorithm: payload.algorithm ?? DEFAULT_SERVER_ALGORITHM_ID,
        source: 'server',
        generatedAt: payload.generatedAt ?? new Date().toISOString(),
        serverRequestId: payload.requestId,
        warnings: payload.warnings,
      } satisfies SettlementResult;
    }

    if (Array.isArray(payload.settlements) && payload.settlements.length === 0 && payload.warnings?.length) {
      return createLocalSettlementResult(
        balances,
        SERVER_REJECTED_SENTINEL,
        options.settings?.cashRoundingUnit,
        payload.warnings,
      );
    }

    if (!Array.isArray(payload.settlements) || payload.settlements.length === 0) {
      throw new Error('Invalid settlement payload received');
    }

    const normalized = normalizeSettlements(payload.settlements);
    if (normalized.length === 0) {
      throw new Error('No valid settlements returned from server');
    }

    return {
      settlements: normalized,
      algorithm: payload.algorithm ?? DEFAULT_SERVER_ALGORITHM_ID,
      source: 'server',
      generatedAt: payload.generatedAt ?? new Date().toISOString(),
      serverRequestId: payload.requestId,
      warnings: payload.warnings,
    } satisfies SettlementResult;
  } catch (error) {
    console.warn('[settlements] Falling back to local solver:', error);
    // Only OUR timeout counts as a solver timeout. When the caller supplies its own
    // signal (a screen unmounting) `controller` is null, and an abort there is not a
    // slow solve — that result is being discarded anyway.
    const timedOut = controller?.signal.aborted === true;
    const message = timedOut
      ? SOLVER_TIMEOUT_SENTINEL
      : error instanceof Error
        ? error.message
        : 'unknown-error';
    return createLocalSettlementResult(balances, message, options.settings?.cashRoundingUnit);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

export function validateSettlements(
  balances: PlayerBalance[],
  formatMoney: (n: number) => string = (n) => `$${n.toFixed(2)}`,
  bankerPlayerId?: string,
  settlementMode?: 'optimal' | 'banker',
  tolerance: number = 2.50,
): Validation {
  const validation : Validation = {
    isValid: false,
    errors: [],
    warnings: [],
    totalBuyins: 0,
    totalCashouts: 0,
    netDifference: 0
  };

  const playersWithNoActivity = balances.filter(
    b => b.totalBuyins === 0 && b.totalCashouts === 0 && b.playerId !== bankerPlayerId
  );
  if (!Array.isArray(balances) || balances.length === 0) {
    validation.errors.push('No player balances available for validation.');
    return validation;
  }

  // Banker mode requires a banker who is still in the roster. Seeding a banker
  // default makes "banker mode, no bankerPlayerId" a persistent, completable
  // state, so block it here rather than feed an undefined banker to the solver.
  if (settlementMode === 'banker') {
    const hasBanker = !!bankerPlayerId && balances.some(b => b.playerId === bankerPlayerId);
    if (!hasBanker) {
      validation.errors.push('Choose a banker before completing the game.');
      return validation;
    }
  }

  if (playersWithNoActivity.length > 0) {
    validation.errors.push(`Players with no activity: ${playersWithNoActivity.map(p => p.playerName).join(', ')}.
    \n Consider removing them from the game.`);
    return validation;
  }

  validation.totalBuyins = balances.reduce((sum, b) => sum + b.totalBuyins, 0);
  validation.totalCashouts = balances.reduce((sum, b) => sum + b.totalCashouts, 0);
  validation.netDifference = roundCents(Math.abs(validation.totalBuyins - validation.totalCashouts));

  if (validation.netDifference > tolerance) {
    const buyinsHigher = validation.totalBuyins > validation.totalCashouts;
    const direction = buyinsHigher
      ? `Buy-ins are ${formatMoney(validation.netDifference)} more than cash-outs`
      : `Cash-outs are ${formatMoney(validation.netDifference)} more than buy-ins`;
    validation.warnings.push(
      `${direction}, over your ${formatMoney(tolerance)} limit (In ${formatMoney(validation.totalBuyins)} · Out ${formatMoney(validation.totalCashouts)}). Proceeding will produce non-optimized settlements.`
    );
  }

  if (validation.errors.length === 0) {
    validation.isValid = true;
  }

  return validation;
}
