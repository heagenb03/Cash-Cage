import { calculateOptimalSettlements } from '@/services/settlementService';
import {
  SAMPLE_BALANCES_USD,
  SAMPLE_PAYMENTS,
  SAMPLE_SETTLEMENTS_USD,
} from '@/constants/sampleGame';
import { buildPaymentUri } from '@/utils/paymentLinks';
import { sampleScale, scaledSample } from '@/utils/sampleGame';
import type { PlayerBalance, Settlement } from '@/types/game';

function residuals(balances: readonly PlayerBalance[], settlements: readonly Settlement[]) {
  const net = new Map(balances.map((b) => [b.playerName, b.netBalance]));
  for (const s of settlements) {
    net.set(s.from, (net.get(s.from) ?? 0) + s.amount);
    net.set(s.to, (net.get(s.to) ?? 0) - s.amount);
  }
  return [...net.values()];
}

describe('sample night data', () => {
  it('nets sum to zero and match in/out', () => {
    for (const b of SAMPLE_BALANCES_USD) {
      expect(b.netBalance).toBe(b.totalCashouts - b.totalBuyins);
    }
    expect(SAMPLE_BALANCES_USD.reduce((s, b) => s + b.netBalance, 0)).toBe(0);
  });

  it('settlements settle every balance exactly', () => {
    for (const r of residuals(SAMPLE_BALANCES_USD, SAMPLE_SETTLEMENTS_USD)) {
      expect(r).toBe(0);
    }
  });

  it('uses the fewest payments', () => {
    expect(SAMPLE_SETTLEMENTS_USD.length).toBe(5);
    expect(SAMPLE_SETTLEMENTS_USD.length).toBeLessThanOrEqual(
      calculateOptimalSettlements([...SAMPLE_BALANCES_USD]).length,
    );
  });

  it('three winners carry Venmo, Cash App, PayPal', () => {
    const recipients = [...new Set(SAMPLE_SETTLEMENTS_USD.map((s) => s.to))].sort();
    expect(recipients).toEqual(SAMPLE_PAYMENTS.map(([name]) => name).sort());
    expect(SAMPLE_PAYMENTS.map(([, p]) => p.method).sort()).toEqual(['cashapp', 'paypal', 'venmo']);
  });

  it('every sample handle builds a Pay link', () => {
    for (const [, p] of SAMPLE_PAYMENTS) {
      expect(buildPaymentUri(p.method, p.handle, 10, '')).not.toBeNull();
    }
  });

  it('scale factors', () => {
    expect(sampleScale('USD')).toBe(1);
    expect(sampleScale('EUR')).toBe(1);
    expect(sampleScale('JPY')).toBe(100);
    expect(sampleScale('INR')).toBe(80);
    expect(sampleScale('BRL')).toBe(4);
    expect(sampleScale('MXN')).toBe(16);
  });

  it.each(['USD', 'JPY', 'INR', 'MXN'] as const)('scaledSample keeps totals consistent (%s)', (c) => {
    const scale = sampleScale(c);
    const { balances, settlements, totalPot } = scaledSample(c);
    expect(totalPot).toBe(480 * scale);
    expect(balances.reduce((s, b) => s + b.netBalance, 0)).toBe(0);
    for (const r of residuals(balances, settlements)) expect(r).toBe(0);
  });
});
