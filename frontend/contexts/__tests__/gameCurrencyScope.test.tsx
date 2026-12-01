import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('firebase/firestore', () => ({
  doc: jest.fn(() => ({})),
  updateDoc: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/services/firebaseService', () => ({ db: {} }));
jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null, userDoc: null }),
}));

import { CurrencyProvider, GameCurrencyScope, useCurrency } from '@/contexts/CurrencyContext';

let account: ReturnType<typeof useCurrency> | null = null;
let probe: ReturnType<typeof useCurrency> | null = null;
function AccountProbe() {
  account = useCurrency();
  return null;
}
function Probe() {
  probe = useCurrency();
  return null;
}

const baseGame: any = { id: 'g1', players: [], transactions: [], status: 'active' };

async function renderScope(game: any) {
  await act(async () => {
    TestRenderer.create(
      <CurrencyProvider>
        <AccountProbe />
        <GameCurrencyScope game={game}>
          <Probe />
        </GameCurrencyScope>
      </CurrencyProvider>,
    );
  });
}

describe('GameCurrencyScope', () => {
  it('inside the scope, useCurrency returns the game currency and the account setter', async () => {
    await renderScope({ ...baseGame, currency: 'EUR' });
    expect(probe!.currency).toBe('EUR');
    expect(probe!.meta.code).toBe('EUR');
    expect(probe!.formatAmount(5)).toContain('€');
    expect(probe!.setCurrency).toBe(account!.setCurrency);
    expect(probe!.currencyReady).toBe(account!.currencyReady);
    expect(probe!.currencySettled).toBe(account!.currencySettled);
  });
  it('an unstamped game follows the account currency', async () => {
    await renderScope(baseGame);
    expect(probe!.currency).toBe('USD');
    expect(probe!.formatAmount(5)).toContain('$');
  });
  it('an unsupported stamp falls back to the account currency', async () => {
    await renderScope({ ...baseGame, currency: 'XYZ' });
    expect(probe!.currency).toBe('USD');
  });
  it('a null game passes the account through', async () => {
    await renderScope(null);
    expect(probe!.currency).toBe('USD');
  });
});
