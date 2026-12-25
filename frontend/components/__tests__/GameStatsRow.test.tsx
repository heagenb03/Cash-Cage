import { moneyCell } from '@/components/GameStatsRow';

const F = (n: number) => '$' + n;

describe('moneyCell', () => {
  it('maps toCashOut', () => {
    expect(moneyCell({ kind: 'toCashOut', amount: 80 }, F)).toEqual({
      label: 'TO CASH OUT',
      value: '$80',
      tone: 'normal',
    });
  });
  it('maps balanced', () => {
    expect(moneyCell({ kind: 'balanced' }, F)).toEqual({ label: 'BALANCED', value: '✓', tone: 'good' });
  });
  it('maps short', () => {
    expect(moneyCell({ kind: 'short', amount: 15 }, F)).toEqual({ label: 'SHORT', value: '$15', tone: 'warn' });
  });
  it('maps over', () => {
    expect(moneyCell({ kind: 'over', amount: 5 }, F)).toEqual({ label: 'OVER', value: '$5', tone: 'warn' });
  });
});
