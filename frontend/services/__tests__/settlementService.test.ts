import { SERVER_REJECTED_SENTINEL } from '@/constants/settlementSentinels';
import {
  calculateOptimalSettlements,
  validateSettlements,
  getSettlements,
  calculateBankerSettlements,
  SOLVER_TIMEOUT_SENTINEL,
  isNothingToSettle,
  isFallbackSource,
} from '../settlementService';
import { PlayerBalance } from '@/types/game';

// ---- local fallback cashRoundingUnit parity ----

describe('local fallback honors cashRoundingUnit', () => {
  it('rounds local greedy amounts to whole units', async () => {
    const balances = [
      { playerId: 'a', playerName: 'A', totalBuyins: 53, totalCashouts: 0, netBalance: -53 },
      { playerId: 'c', playerName: 'C', totalBuyins: 0, totalCashouts: 53, netBalance: 53 },
    ];
    const result = await getSettlements(balances, {
      forceLocal: true,
      settings: { cashRoundingUnit: 20 },
    });
    expect(result.source).toBe('client');
    expect(result.settlements.every(s => s.amount % 20 === 0)).toBe(true);
  });

  it('rounds local greedy amounts to the resolved default unit (5)', async () => {
    const balances = [
      { playerId: 'a', playerName: 'A', totalBuyins: 53, totalCashouts: 0, netBalance: -53 },
      { playerId: 'c', playerName: 'C', totalBuyins: 0, totalCashouts: 53, netBalance: 53 },
    ];
    const result = await getSettlements(balances, {
      forceLocal: true,
      settings: { cashRoundingUnit: 5 },
    });
    expect(result.source).toBe('client');
    expect(result.settlements.every(s => s.amount % 5 === 0)).toBe(true);
  });
});

function makeBalance(
  name: string,
  buyins: number,
  cashouts: number
): PlayerBalance {
  return {
    playerId: `id_${name}`,
    playerName: name,
    totalBuyins: buyins,
    totalCashouts: cashouts,
    netBalance: cashouts - buyins,
  };
}

// ---- calculateOptimalSettlements ----

describe('calculateOptimalSettlements', () => {
  it('returns empty array for empty balances', () => {
    expect(calculateOptimalSettlements([])).toEqual([]);
  });

  it('returns empty array when all balances are zero', () => {
    const balances = [
      makeBalance('Alice', 100, 100),
      makeBalance('Bob', 50, 50),
    ];
    expect(calculateOptimalSettlements(balances)).toEqual([]);
  });

  it('handles simple two-player case', () => {
    const balances = [
      makeBalance('Alice', 100, 0),   // net = -100 (debtor)
      makeBalance('Bob', 0, 100),     // net = +100 (creditor)
    ];

    const result = calculateOptimalSettlements(balances);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ from: 'Alice', to: 'Bob', amount: 100 });
  });

  it('handles three-player case', () => {
    const balances = [
      makeBalance('Alice', 100, 0),   // net = -100
      makeBalance('Bob', 0, 60),      // net = +60
      makeBalance('Charlie', 0, 40),  // net = +40
    ];

    const result = calculateOptimalSettlements(balances);
    // Alice owes 100 total: 60 to Bob + 40 to Charlie
    const totalPaid = result.reduce((sum, s) => sum + s.amount, 0);
    expect(totalPaid).toBe(100);
    expect(result.every(s => s.from === 'Alice')).toBe(true);
  });

  it('handles case with multiple debtors and creditors', () => {
    const balances = [
      makeBalance('Alice', 80, 0),   // net = -80
      makeBalance('Bob', 60, 0),     // net = -60
      makeBalance('Charlie', 0, 90), // net = +90
      makeBalance('Dave', 0, 50),    // net = +50
    ];

    const result = calculateOptimalSettlements(balances);
    const totalDebts = result.reduce((sum, s) => sum + s.amount, 0);
    expect(totalDebts).toBe(140);
  });

  it('rounds amounts to two decimal places', () => {
    const balances = [
      makeBalance('Alice', 33, 0),  // net = -33
      makeBalance('Bob', 0, 33),    // net = +33
    ];

    const result = calculateOptimalSettlements(balances);
    result.forEach(s => {
      const decimals = s.amount.toString().split('.')[1];
      if (decimals) {
        expect(decimals.length).toBeLessThanOrEqual(2);
      }
    });
  });
});

// ---- validateSettlements ----

describe('validateSettlements', () => {
  it('returns error for empty balances array', () => {
    const result = validateSettlements([]);
    expect(result.isValid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it('returns error when players have no activity', () => {
    const balances = [
      makeBalance('Alice', 0, 0), // no activity
      makeBalance('Bob', 100, 100),
    ];

    const result = validateSettlements(balances);
    expect(result.isValid).toBe(false);
    expect(result.errors[0]).toContain('Alice');
  });

  it('returns valid for balanced game', () => {
    const balances = [
      makeBalance('Alice', 100, 50),
      makeBalance('Bob', 50, 100),
    ];

    const result = validateSettlements(balances);
    expect(result.isValid).toBe(true);
    expect(result.errors).toHaveLength(0);
    expect(result.warnings).toHaveLength(0);
    expect(result.totalBuyins).toBe(150);
    expect(result.totalCashouts).toBe(150);
    expect(result.netDifference).toBe(0);
  });

  it('returns warning for imbalance > $2.50 (buy-ins higher)', () => {
    const balances = [
      makeBalance('Alice', 100, 50),
      makeBalance('Bob', 50, 97),  // total buyins = 150, cashouts = 147, diff = 3
    ];

    const result = validateSettlements(balances);
    expect(result.isValid).toBe(true); // warnings don't block
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.netDifference).toBe(3);

    const msg = result.warnings[0];
    expect(msg).toContain('Buy-ins are');
    expect(msg).toContain('more than cash-outs');
    expect(msg).toContain('your $2.50 limit');
    expect(msg).toContain('non-optimized settlements');
    expect(msg).toBe(
      'Buy-ins are $3.00 more than cash-outs, over your $2.50 limit (In $150.00 · Out $147.00). Proceeding will produce non-optimized settlements.'
    );
  });

  it('returns warning for imbalance > $2.50 (cash-outs higher, direction flips)', () => {
    const balances = [
      makeBalance('Alice', 50, 100),
      makeBalance('Bob', 97, 50),  // total buyins = 147, cashouts = 150, diff = 3
    ];

    const result = validateSettlements(balances);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.netDifference).toBe(3);

    const msg = result.warnings[0];
    expect(msg).toContain('Cash-outs are');
    expect(msg).toContain('more than buy-ins');
  });

  it('returns no warning for imbalance within tolerance ($2.50)', () => {
    const balances = [
      makeBalance('Alice', 100, 50),
      makeBalance('Bob', 50, 98), // diff = 2, within tolerance
    ];

    const result = validateSettlements(balances);
    expect(result.isValid).toBe(true);
    expect(result.warnings).toHaveLength(0);
  });

  it('returns no warning at exactly $2.50 difference (boundary, strict >)', () => {
    const balances = [
      makeBalance('Alice', 100, 50),
      makeBalance('Bob', 50, 97.5), // diff = 2.50 exactly
    ];

    const result = validateSettlements(balances);
    expect(result.isValid).toBe(true);
    expect(result.warnings).toHaveLength(0);
    expect(result.netDifference).toBe(2.5);
  });

  it('rounds the difference to cents before the tolerance test (float noise)', () => {
    const balances = [
      makeBalance('Alice', 10.1, 0),
      makeBalance('Bob', 20.2, 30.3),
    ];
    const result = validateSettlements(balances, undefined, undefined, undefined, 0);
    expect(result.warnings).toHaveLength(0);
    expect(result.netDifference).toBe(0);
  });

  it('honors a custom (looser) tolerance — no warning under it', () => {
    const balances = [
      makeBalance('Alice', 100, 100),
      makeBalance('Bob', 50, 54), // diff = 4.00
    ];
    const result = validateSettlements(balances, undefined, undefined, undefined, 5.0);
    expect(result.warnings).toHaveLength(0);
    expect(result.isValid).toBe(true);
  });

  it('honors a custom (stricter) tolerance — warns above it', () => {
    const balances = [
      makeBalance('Alice', 100, 100),
      makeBalance('Bob', 50, 49), // diff = 1.00
    ];
    const result = validateSettlements(balances, undefined, undefined, undefined, 0);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.isValid).toBe(true); // still a warning, never a block
  });

  it('defaults to 2.50 tolerance when omitted (back-compat)', () => {
    const balances = [
      makeBalance('Alice', 100, 100),
      makeBalance('Bob', 50, 46), // diff = 4.00 > 2.50
    ];
    const result = validateSettlements(balances);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it('computes totals correctly', () => {
    const balances = [
      makeBalance('Alice', 200, 80),
      makeBalance('Bob', 100, 220),
    ];

    const result = validateSettlements(balances);
    expect(result.totalBuyins).toBe(300);
    expect(result.totalCashouts).toBe(300);
    expect(result.netDifference).toBe(0);
  });
});

// ---- getSettlements request headers ----

jest.mock('@/services/appCheck', () => ({
  getAppCheckTokenFor: jest.fn(),
}));

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { version: '2.1.1' } },
}));

describe('getSettlements request headers', () => {
  const balances = [
    makeBalance('Alice', 100, 0),
    makeBalance('Bob', 0, 100),
  ];
  const endpoint = 'https://api.example.com/settlements/optimal';
  const okResponse = {
    ok: true,
    json: () => Promise.resolve({ settlements: [{ from: 'Alice', to: 'Bob', amount: 100 }] }),
  };

  let originalFetch: typeof global.fetch;

  beforeEach(() => {
    originalFetch = global.fetch;
    jest.restoreAllMocks();
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('sends App Check, version and platform headers', async () => {
    const { getAppCheckTokenFor } = jest.requireMock('@/services/appCheck');
    (getAppCheckTokenFor as jest.Mock).mockResolvedValue('tok');
    global.fetch = jest.fn().mockResolvedValue(okResponse);
    const { Platform } = jest.requireActual('react-native');

    await getSettlements(balances, { endpoint });

    const init = (global.fetch as jest.Mock).mock.calls[0][1];
    expect(init.headers).toEqual(
      expect.objectContaining({
        'X-Firebase-AppCheck': 'tok',
        'X-App-Version': '2.1.1',
        'X-App-Platform': Platform.OS,
      })
    );
  });

  it('no token, no App Check header; request still sent', async () => {
    const { getAppCheckTokenFor } = jest.requireMock('@/services/appCheck');
    (getAppCheckTokenFor as jest.Mock).mockResolvedValue(null);
    global.fetch = jest.fn().mockResolvedValue(okResponse);

    const result = await getSettlements(balances, { endpoint });

    const init = (global.fetch as jest.Mock).mock.calls[0][1];
    expect(init.headers).not.toHaveProperty('X-Firebase-AppCheck');
    expect(result.source).toBe('server');
  });

  it('token wait is capped at 3000 ms', async () => {
    const { getAppCheckTokenFor } = jest.requireMock('@/services/appCheck');
    (getAppCheckTokenFor as jest.Mock).mockResolvedValue(null);
    global.fetch = jest.fn().mockResolvedValue(okResponse);

    await getSettlements(balances, { endpoint });

    expect(getAppCheckTokenFor).toHaveBeenCalledWith(3000);
  });

  it('does not wait for a token when no endpoint is configured', async () => {
    const { getAppCheckTokenFor } = jest.requireMock('@/services/appCheck');
    (getAppCheckTokenFor as jest.Mock).mockClear();
    delete process.env.EXPO_PUBLIC_API_BASE_URL;

    const result = await getSettlements(balances);

    expect(result.error).toBe('missing-endpoint');
    expect(getAppCheckTokenFor).not.toHaveBeenCalled();
  });
});

// ---- getSettlements ----

describe('getSettlements', () => {
  const balances = [
    makeBalance('Alice', 100, 0),
    makeBalance('Bob', 0, 100),
  ];

  let originalFetch: typeof global.fetch;

  beforeEach(() => {
    originalFetch = global.fetch;
    jest.restoreAllMocks();
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
  });

  it('returns local result when forceLocal is true', async () => {
    const result = await getSettlements(balances, { forceLocal: true });
    expect(result.source).toBe('client');
    expect(result.algorithm).toBe('client-greedy-v1');
    expect(result.error).toBe('force-local');
    expect(result.settlements).toHaveLength(1);
  });

  it('returns local result for empty balances', async () => {
    const result = await getSettlements([], { forceLocal: false });
    expect(result.source).toBe('client');
    expect(result.settlements).toEqual([]);
  });

  it('returns local result when no endpoint is configured', async () => {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    const result = await getSettlements(balances);
    expect(result.source).toBe('client');
    expect(result.error).toBe('missing-endpoint');
  });

  it('returns server result on successful fetch', async () => {
    const mockResponse = {
      settlements: [{ from: 'Alice', to: 'Bob', amount: 100 }],
      algorithm: 'server-milp-v1',
      generatedAt: '2025-01-01T00:00:00Z',
      requestId: 'req_123',
      warnings: ['adjusted'],
    };

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockResponse),
    });

    const result = await getSettlements(balances, {
      endpoint: 'https://api.example.com/settlements/optimal',
    });

    expect(result.source).toBe('server');
    expect(result.algorithm).toBe('server-milp-v1');
    expect(result.settlements).toHaveLength(1);
    expect(result.serverRequestId).toBe('req_123');
    expect(result.warnings).toEqual(['adjusted']);
  });

  it('falls back to local on fetch failure', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('Network error'));

    const result = await getSettlements(balances, {
      endpoint: 'https://api.example.com/settlements/optimal',
    });

    expect(result.source).toBe('client');
    expect(result.error).toBe('Network error');
    expect(result.settlements).toHaveLength(1);
  });

  it('reports a stable sentinel when our own budget expires', async () => {
    global.fetch = jest.fn().mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            // Mirrors a real aborted fetch: the message is platform-dependent,
            // only `name` is reliable.
            const err = new Error('The user aborted a request.');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    );

    const result = await getSettlements(balances, {
      endpoint: 'https://api.example.com/settlements/optimal',
      timeoutMs: 10,
    });

    expect(result.source).toBe('client');
    expect(result.error).toBe(SOLVER_TIMEOUT_SENTINEL);
  });

  it('does not report a solver timeout for an ordinary network failure', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('Network error'));

    const result = await getSettlements(balances, {
      endpoint: 'https://api.example.com/settlements/optimal',
    });

    expect(result.error).toBe('Network error');
    expect(result.error).not.toBe(SOLVER_TIMEOUT_SENTINEL);
  });

  it('does not report a solver timeout when the caller supplies its own signal', async () => {
    // A caller-supplied signal (e.g. a screen unmounting) makes `controller` null
    // internally, so even though this abort is name/message-identical to a real
    // solver timeout, it must NOT be reported as one — that result is being
    // discarded anyway. This is the case that falsifies a name/message-based
    // implementation (e.g. `error.name === 'AbortError'`), which cannot tell it
    // apart from an internal-timeout abort.
    const callerController = new AbortController();

    global.fetch = jest.fn().mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const err = new Error('The user aborted a request.');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    );

    const promise = getSettlements(balances, {
      endpoint: 'https://api.example.com/settlements/optimal',
      signal: callerController.signal,
    });

    // Abort mid-request: let the App Check token await settle so fetch has started.
    for (let i = 0; i < 5; i++) await Promise.resolve();
    callerController.abort();
    const result = await promise;

    expect(result.error).toBe('The user aborted a request.');
    expect(result.error).not.toBe(SOLVER_TIMEOUT_SENTINEL);
  });

  it('falls back to local on non-ok response', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: () => Promise.resolve({}),
    });

    const result = await getSettlements(balances, {
      endpoint: 'https://api.example.com/settlements/optimal',
    });

    expect(result.source).toBe('client');
    expect(result.error).toContain('500');
  });

  it('falls back to local when server returns empty settlements array', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ settlements: [] }),
    });

    const result = await getSettlements(balances, {
      endpoint: 'https://api.example.com/settlements/optimal',
    });

    expect(result.source).toBe('client');
    expect(result.error).toContain('Invalid settlement payload');
  });

  it('falls back to local with the server explanation when the server rejects with warnings', async () => {
    const warning = 'Game imbalance ($4.00) exceeds tolerance ($2.50)';
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ settlements: [], warnings: [warning] }),
    });

    const result = await getSettlements(balances, {
      endpoint: 'https://api.example.com/settlements/optimal',
    });

    expect(result.source).toBe('client');
    expect(result.algorithm).toBe('client-greedy-v1');
    expect(result.error).toBe(SERVER_REJECTED_SENTINEL);
    expect(result.warnings).toEqual([warning]);
    expect(result.settlements).toHaveLength(1);
  });

  it('marks a rejection the server flags with rejected: true', async () => {
    const warning = 'Game imbalance ($4.00) exceeds tolerance ($2.50)';
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ settlements: [], warnings: [warning], rejected: true }),
    });

    const result = await getSettlements(balances, {
      endpoint: 'https://api.example.com/settlements/optimal',
    });

    expect(result.source).toBe('client');
    expect(result.error).toBe(SERVER_REJECTED_SENTINEL);
    expect(result.warnings).toEqual([warning]);
  });

  it('treats an empty list the server marks rejected: false as a server result with nothing to pay', async () => {
    // bug-811 repro: both players down, imbalance exactly the tolerance; the adjustment zeroes everyone.
    const allDown = [makeBalance('Doyle', 0.1, 0), makeBalance('Phil', 2.7, 0.3)];
    const warning = 'Balances adjusted by $2.50 to resolve imbalance (distributed proportionally)';
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ settlements: [], warnings: [warning], rejected: false, requestId: 'r1' }),
    });

    const result = await getSettlements(allDown, {
      endpoint: 'https://api.example.com/settlements/optimal',
      settings: { cashRoundingUnit: 5, imbalanceTolerance: 2.5 },
    });

    expect(result.source).toBe('server');
    expect(result.settlements).toEqual([]);
    expect(result.error).toBeUndefined();
    expect(result.warnings).toEqual([warning]);
    expect(result.serverRequestId).toBe('r1');
  });

  it('falls back to the local solver when an unrejected empty answer leaves payments owed (solver failure)', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ settlements: [], warnings: [], rejected: false }),
    });

    const result = await getSettlements(balances, {
      endpoint: 'https://api.example.com/settlements/optimal',
    });

    expect(result.source).toBe('client');
    expect(result.settlements).toHaveLength(1);
    expect(result.error).not.toBe(SERVER_REJECTED_SENTINEL);
    expect(result.error).toBeDefined();
  });

  it('uses EXPO_PUBLIC_API_BASE_URL when no custom endpoint provided', async () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'https://api.example.com';

    const mockResponse = {
      settlements: [{ from: 'Alice', to: 'Bob', amount: 100 }],
    };

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockResponse),
    });

    await getSettlements(balances);

    expect(global.fetch).toHaveBeenCalledWith(
      'https://api.example.com/settlements/optimal',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('handles timeout via AbortController', async () => {
    jest.useFakeTimers();

    global.fetch = jest.fn().mockImplementation(
      (_url: string, options: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          if (options.signal) {
            options.signal.addEventListener('abort', () => {
              reject(new DOMException('The operation was aborted.', 'AbortError'));
            });
          }
        })
    );

    const promise = getSettlements(balances, {
      endpoint: 'https://api.example.com/settlements/optimal',
      timeoutMs: 5000,
    });

    // The request timer starts after the App Check token await, so let that settle first.
    for (let i = 0; i < 5; i++) await Promise.resolve();
    jest.advanceTimersByTime(5000);
    const result = await promise;

    expect(result.source).toBe('client');
    // The internal timeout fired `controller.abort()`, so `controller.signal.aborted`
    // is true regardless of the rejection's shape (DOMException here isn't even
    // `instanceof Error`) — this is precisely the case the sentinel exists to mark.
    expect(result.error).toBe(SOLVER_TIMEOUT_SENTINEL);
  });
});

// ---- calculateBankerSettlements (casino / cash-out model) ----

describe('calculateBankerSettlements', () => {
  const banker = { id: 'id_Bank', name: 'Bank' };

  it('pays each non-banker their full cash-out (stack), not their net', () => {
    const balances = [
      makeBalance('Bank', 0, 0),      // non-playing banker
      makeBalance('Alice', 100, 150), // net +50, cash-out 150
      makeBalance('Bob', 100, 50),    // net -50, but still redeems his $50 stack
    ];
    const { settlements, algorithm, source } = calculateBankerSettlements(balances, banker);
    expect(algorithm).toBe('client-banker-v1');
    expect(source).toBe('client');
    expect(settlements).toContainEqual({ from: 'Bank', to: 'Alice', amount: 150 });
    expect(settlements).toContainEqual({ from: 'Bank', to: 'Bob', amount: 50 });
    expect(settlements).toHaveLength(2);
  });

  it('omits busted players (cash-out 0) and never pays the banker itself', () => {
    const balances = [
      makeBalance('Bank', 100, 150), // playing banker — no self-row despite cash-out > 0
      makeBalance('Cara', 100, 0),   // busted — no row
      makeBalance('Alice', 50, 80),  // cash-out 80
    ];
    const { settlements } = calculateBankerSettlements(balances, banker);
    expect(settlements).toEqual([{ from: 'Bank', to: 'Alice', amount: 80 }]);
  });

  it('excludes strictly by id — a same-name, different-id player is still paid', () => {
    const dealerBanker = { id: 'id_Dealer', name: 'Dealer' };
    const balances = [
      // Same NAME as the banker but a DIFFERENT id → must be paid (id-keyed
      // exclusion), producing a same-name self-loop {from:'Dealer', to:'Dealer'}
      // as the discriminator: an id-keyed impl keeps it, a name-keyed one drops it.
      { playerId: 'id_Dealer_2', playerName: 'Dealer', totalBuyins: 0, totalCashouts: 40, netBalance: 40 },
      makeBalance('W1', 0, 40),
    ];
    const { settlements } = calculateBankerSettlements(balances, dealerBanker);
    expect(settlements).toHaveLength(2);
    expect(settlements).toContainEqual({ from: 'Dealer', to: 'Dealer', amount: 40 });
    expect(settlements).toContainEqual({ from: 'Dealer', to: 'W1', amount: 40 });
  });

  it('rounds cash-outs to the cash unit', () => {
    const balances = [
      makeBalance('Bank', 0, 0),
      makeBalance('Alice', 0, 53), // 53 → 55 at unit 5
    ];
    const { settlements } = calculateBankerSettlements(balances, banker, 5);
    expect(settlements).toEqual([{ from: 'Bank', to: 'Alice', amount: 55 }]);
  });

  it('banker cash-out of 12.50 at unit 5 pays 15', () => {
    const balances: PlayerBalance[] = [
      { playerId: 'B', playerName: 'B', totalBuyins: 0, totalCashouts: 0, netBalance: 0 },
      { playerId: 'P', playerName: 'P', totalBuyins: 20, totalCashouts: 12.5, netBalance: -7.5 },
    ];
    const { settlements } = calculateBankerSettlements(balances, { id: 'B', name: 'B' }, 5);
    expect(settlements).toEqual([{ from: 'B', to: 'P', amount: 15 }]);
  });

  it('returns no settlements when nobody has cashed out', () => {
    const balances = [
      makeBalance('Bank', 0, 0),
      makeBalance('Alice', 50, 0),
      makeBalance('Bob', 30, 0),
    ];
    const { settlements } = calculateBankerSettlements(balances, banker);
    expect(settlements).toEqual([]);
  });
});

describe('validateSettlements banker exemption', () => {
  it('does not error on a zero-activity player when they are the banker', () => {
    const balances = [
      makeBalance('Bank', 0, 0), // banker, no activity
      makeBalance('L1', 50, 0),
      makeBalance('W1', 0, 50),
    ];
    const v = validateSettlements(balances, undefined, 'id_Bank');
    expect(v.errors).toHaveLength(0);
    expect(v.isValid).toBe(true);
  });

  it('still errors on a zero-activity player who is NOT the banker', () => {
    const balances = [
      makeBalance('Bank', 40, 40),
      makeBalance('Ghost', 0, 0), // not the banker
      makeBalance('L1', 50, 0),
    ];
    const v = validateSettlements(balances, undefined, 'id_Bank');
    expect(v.isValid).toBe(false);
    expect(v.errors.join(' ')).toContain('Ghost');
  });
});

describe('validateSettlements banker-mode gate', () => {
  // This gate predates 2026-08-07 and was already reachable: GameContext seeds
  // settlementMode from the Banker creation default with no bankerPlayerId, so
  // "banker mode, no banker" has always been possible from a fresh game. What
  // 2026-08-07 added is a second route into the same state — removing the
  // banker player mid-game (removePlayer used to reset settlementMode back to
  // 'optimal' instead). These tests pin the gate directly at
  // validateSettlements(), complementing the existing coverage that reaches it
  // through validateGame() in gameService.test.ts.

  it('blocks completion in banker mode when no banker is set', () => {
    const balances = [makeBalance('L1', 50, 0), makeBalance('W1', 0, 50)];
    const v = validateSettlements(balances, undefined, undefined, 'banker');
    expect(v.isValid).toBe(false);
    expect(v.errors).toContain('Choose a banker before completing the game.');
  });

  it('blocks completion when the banker id no longer resolves to a player', () => {
    const balances = [makeBalance('L1', 50, 0), makeBalance('W1', 0, 50)];
    const v = validateSettlements(balances, undefined, 'id_Gone', 'banker');
    expect(v.isValid).toBe(false);
    expect(v.errors).toContain('Choose a banker before completing the game.');
  });

  it('reports ONLY the banker error, suppressing a zero-activity player', () => {
    // The gate returns early, so it is the single error the host sees. Pinning
    // this stops a future refactor from burying it under a list of other errors.
    const balances = [
      makeBalance('Ghost', 0, 0),
      makeBalance('L1', 50, 0),
      makeBalance('W1', 0, 50),
    ];
    const v = validateSettlements(balances, undefined, undefined, 'banker');
    expect(v.errors).toEqual(['Choose a banker before completing the game.']);
  });

  it('allows completion once the banker resolves to a player', () => {
    const balances = [
      makeBalance('Bank', 0, 0),
      makeBalance('L1', 50, 0),
      makeBalance('W1', 0, 50),
    ];
    const v = validateSettlements(balances, undefined, 'id_Bank', 'banker');
    expect(v.isValid).toBe(true);
    expect(v.errors).toHaveLength(0);
  });

  it('does not gate optimal mode when no banker is set', () => {
    const balances = [makeBalance('L1', 50, 0), makeBalance('W1', 0, 50)];
    const v = validateSettlements(balances, undefined, undefined, 'optimal');
    expect(v.isValid).toBe(true);
  });
});

// ---- local fallback matches the server's pre-solve steps (bug-357) ----

describe('local fallback pre-solve parity with the server', () => {
  const SPREAD_WARNING =
    'Balances adjusted by $60.00 to resolve imbalance (distributed proportionally)';
  const ROUND_WARNING = 'Balances rounded to $5 increments for easier cash payments';

  // Winners total 1000, losers 940: $60 short.
  const philTable = (): PlayerBalance[] => [
    makeBalance('Doyle', 100, 500),
    makeBalance('Maria', 100, 480),
    makeBalance('Phil', 100, 320),
    makeBalance('Daniel', 500, 100),
    makeBalance('Johnny', 400, 100),
    makeBalance('Wolfgang', 340, 100),
  ];

  const totals = (settlements: { from: string; to: string; amount: number }[]) => {
    const received: Record<string, number> = {};
    const paid: Record<string, number> = {};
    for (const s of settlements) {
      received[s.to] = (received[s.to] ?? 0) + s.amount;
      paid[s.from] = (paid[s.from] ?? 0) + s.amount;
    }
    return { received, paid };
  };

  let originalFetch: typeof global.fetch;
  beforeEach(() => {
    originalFetch = global.fetch;
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('bug-357: nobody absorbs the whole shortfall', async () => {
    const result = await getSettlements(philTable(), {
      forceLocal: true,
      settings: { cashRoundingUnit: 5 },
    });
    const { received, paid } = totals(result.settlements);
    expect(received).toEqual({ Doyle: 380, Maria: 370, Phil: 215 });
    expect(paid).toEqual({ Daniel: 410, Johnny: 310, Wolfgang: 245 });
    expect(result.warnings).toEqual([SPREAD_WARNING, ROUND_WARNING]);
  });

  it('rounding leftover no longer strands money on a balanced table', async () => {
    // 7, 7, -14 rounds to 5, 5, -15 at $5. Without the absorb step C's last $5 has
    // nobody to go to and the greedy settles only 10 of the 15 C owes.
    const result = await getSettlements(
      [makeBalance('A', 0, 7), makeBalance('B', 0, 7), makeBalance('C', 14, 0)],
      { forceLocal: true, settings: { cashRoundingUnit: 5 } },
    );
    const { received, paid } = totals(result.settlements);
    expect(paid).toEqual({ C: 15 });
    expect(received).toEqual({ A: 10, B: 5 });
  });

  it('unchanged for a balanced Exact table', async () => {
    const table = [makeBalance('A', 0, 30), makeBalance('B', 0, 20), makeBalance('C', 50, 0)];
    const result = await getSettlements(table, {
      forceLocal: true,
      settings: { cashRoundingUnit: 0 },
    });
    expect(result.settlements).toEqual(calculateOptimalSettlements(table));
    expect(result.warnings).toBeUndefined();
  });

  it('server rejection keeps its message first', async () => {
    const rejection = 'Game imbalance ($60.00) exceeds tolerance ($2.50)';
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ settlements: [], warnings: [rejection] }),
    });
    const result = await getSettlements(philTable(), {
      endpoint: 'https://api.example.com/settlements/optimal',
      settings: { cashRoundingUnit: 5 },
    });
    expect(result.source).toBe('client');
    expect(result.error).toBe(SERVER_REJECTED_SENTINEL);
    expect(result.warnings?.[0]).toBe(rejection);
    expect(result.warnings?.slice(1)).toEqual([SPREAD_WARNING, ROUND_WARNING]);
  });
});

// ---- bug-664: nothing to settle is a normal result ----

describe('nothing to settle (bug-664)', () => {
  const bal = (name: string, net: number): PlayerBalance => ({
    playerId: name,
    playerName: name,
    totalBuyins: 0,
    totalCashouts: 0,
    netBalance: net,
  });

  afterEach(() => {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
  });

  it('isNothingToSettle: all zero, sub-half-cent, non-zero, empty', () => {
    expect(isNothingToSettle([bal('a', 0), bal('b', 0)])).toBe(true);
    expect(isNothingToSettle([bal('a', 0.004), bal('b', -0.004)])).toBe(true);
    expect(isNothingToSettle([bal('a', 0.01), bal('b', -0.01)])).toBe(false);
    expect(isNothingToSettle([])).toBe(false);
  });

  it('isFallbackSource is true only for client', () => {
    expect(isFallbackSource('client')).toBe(true);
    expect(isFallbackSource('server')).toBe(false);
    expect(isFallbackSource('none')).toBe(false);
  });

  it('all-zero balances return a none result without calling fetch', async () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'https://example.test';
    const original = global.fetch;
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof global.fetch;
    try {
      const result = await getSettlements([bal('a', 0), bal('b', 0)]);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(result.settlements).toEqual([]);
      expect(result.source).toBe('none');
      expect(result.algorithm).toBe('none-v1');
      expect(result.error).toBeUndefined();
      expect(result.warnings).toBeUndefined();
    } finally {
      global.fetch = original;
    }
  });

  it('a non-zero pair still calls fetch; an empty server list still falls back', async () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'https://example.test';
    const original = global.fetch;
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ settlements: [] }),
    });
    global.fetch = fetchMock as unknown as typeof global.fetch;
    try {
      const result = await getSettlements([bal('a', -10), bal('b', 10)]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(result.source).toBe('client');
    } finally {
      global.fetch = original;
    }
  });
});
