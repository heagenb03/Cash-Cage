import { SERVER_REJECTED_SENTINEL } from '@/constants/settlementSentinels';
import { fallbackBannerCopy, isRetryableFallback, netDifferenceOf } from '../fallbackBannerCopy';
import type { PlayerBalance } from '@/types/game';

const fmt = (n: number) => `$${n.toFixed(2)}`;

describe('fallbackBannerCopy', () => {
  it('shows the optimizing message while a retry is in flight', () => {
    expect(fallbackBannerCopy(true, true, 0, 2.5, fmt)).toBe('Optimizing settlements...');
  });

  it('shows the server-unreachable message when retryable and not retrying', () => {
    expect(fallbackBannerCopy(true, false, 0, 2.5, fmt)).toBe(
      "Couldn't reach server. Settlements are non-optimized",
    );
  });

  it('names the imbalance amounts when over tolerance', () => {
    const text = fallbackBannerCopy(false, false, 8, 2.5, fmt);
    expect(text).toContain('$8.00');
    expect(text).toContain('$2.50');
    expect(text).toContain('best-effort estimate');
  });

  it('stays generic for a non-imbalance rejection (netDifference within tolerance)', () => {
    expect(fallbackBannerCopy(false, false, 1, 2.5, fmt)).toBe(
      "Couldn't optimize these settlements. They're a best-effort estimate.",
    );
  });

  it('names a slow solve rather than an unreachable server when it timed out', () => {
    expect(fallbackBannerCopy(true, false, 0, 2.5, fmt, true)).toBe(
      'Optimizing took too long. These settlements are correct, just possibly not the fewest payments.',
    );
  });

  it('still leads with the imbalance when a timeout lands on an out-of-tolerance table', () => {
    const text = fallbackBannerCopy(false, false, 8, 2.5, fmt, true);
    expect(text).toContain('$8.00');
    expect(text).toContain('best-effort estimate');
    expect(text).not.toContain('These settlements are correct');
  });

  it('never claims the server was unreachable when the solve timed out', () => {
    for (const retryable of [true, false]) {
      for (const netDifference of [0, 1, 8]) {
        const text = fallbackBannerCopy(retryable, false, netDifference, 2.5, fmt, true);
        expect(text).not.toContain("Couldn't reach server");
      }
    }
  });

  it('keeps the retry message while a retry is in flight even on a timeout', () => {
    expect(fallbackBannerCopy(true, true, 0, 2.5, fmt, true)).toBe('Optimizing settlements...');
  });
});

const bal = (totalBuyins: number, totalCashouts: number): PlayerBalance => ({
  playerId: 'p',
  playerName: 'p',
  totalBuyins,
  totalCashouts,
  netBalance: totalCashouts - totalBuyins,
});

describe('isRetryableFallback', () => {
  it('noisy totals whose true difference equals the tolerance stay retryable', () => {
    // buy-ins 0.1 + 2.7, cash-outs 0.3 → 2.5000000000000004 unrounded
    expect(isRetryableFallback(undefined, [bal(0.1, 0), bal(2.7, 0.3)], 2.5)).toBe(true);
  });
  it('difference beyond tolerance is not retryable', () => {
    expect(isRetryableFallback(undefined, [bal(100, 92)], 2.5)).toBe(false);
  });
  it('4xx error is not retryable', () => {
    expect(isRetryableFallback('Server responded with status 400', [bal(10, 10)], 2.5)).toBe(false);
  });
  it('a server rejection is not retryable even when totals are within tolerance', () => {
    expect(isRetryableFallback(SERVER_REJECTED_SENTINEL, [bal(10, 10)], 2.5)).toBe(false);
  });
  it('no balances → retryable', () => {
    expect(isRetryableFallback(undefined, undefined, 2.5)).toBe(true);
  });
});

describe('netDifferenceOf', () => {
  it('rounds to cents', () => {
    expect(netDifferenceOf([bal(0.1, 0), bal(2.7, 0.3)])).toBe(2.5);
  });
  it('no balances → 0', () => {
    expect(netDifferenceOf(undefined)).toBe(0);
  });
});
