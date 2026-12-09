/**
 * Findings 1.9 + 2.4: a preference changed offline survives a relaunch (the
 * unsent marker makes the local copy win over a still-old userDoc), and a setter
 * never waits on Firestore.
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockUpdateDoc = jest.fn((..._args: unknown[]): Promise<void> => Promise.resolve());
jest.mock('firebase/firestore', () => ({
  doc: jest.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
}));
jest.mock('@/services/firebaseService', () => ({ db: {} }));

let mockAuth: { user: { uid: string } | null; userDoc: any } = { user: null, userDoc: null };
jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    ...mockAuth,
    userDocUid: mockAuth.userDoc ? mockAuth.user?.uid ?? null : null,
    userDocSettledUid: mockAuth.user?.uid ?? null,
  }),
}));

import { CurrencyProvider, useCurrency } from '@/contexts/CurrencyContext';
import { GameDefaultsProvider, useGameDefaults } from '@/contexts/GameDefaultsContext';
import { PREF_KEYS, readUnsentPref, __resetUnsentPrefStateForTests } from '@/services/userPrefsService';

let currency: ReturnType<typeof useCurrency> | null = null;
let defaults: ReturnType<typeof useGameDefaults> | null = null;
function Probe() {
  currency = useCurrency();
  defaults = useGameDefaults();
  return null;
}

async function mount() {
  await act(async () => {
    TestRenderer.create(
      <CurrencyProvider>
        <GameDefaultsProvider>
          <Probe />
        </GameDefaultsProvider>
      </CurrencyProvider>
    );
  });
}

beforeEach(async () => {
  await AsyncStorage.clear();
  __resetUnsentPrefStateForTests();
  mockUpdateDoc.mockReset();
  mockUpdateDoc.mockImplementation(() => Promise.resolve());
  currency = null;
  defaults = null;
  mockAuth = { user: { uid: 'u1' }, userDoc: { currency: 'USD', defaultBuyIn: 10 } };
});

describe('unsent preference markers', () => {
  it('local currency wins over userDoc while its marker is set', async () => {
    await AsyncStorage.setItem('cc.currency:u1', 'EUR');
    await AsyncStorage.setItem('cc.currency.unsent:u1', 'EUR');
    await mount();
    expect(currency!.currency).toBe('EUR');
    expect(mockUpdateDoc).toHaveBeenCalledWith(expect.anything(), { currency: 'EUR' });
  });

  it('userDoc wins with no marker', async () => {
    await AsyncStorage.setItem('cc.currency:u1', 'EUR');
    await mount();
    expect(currency!.currency).toBe('USD');
    expect(mockUpdateDoc).not.toHaveBeenCalled();
  });

  it('a numeric default with a marker wins as a number and is re-sent as a number', async () => {
    await AsyncStorage.setItem('cc.defaultBuyIn:u1', '25');
    await AsyncStorage.setItem('cc.defaultBuyIn.unsent:u1', '25');
    await mount();
    expect(defaults!.defaultBuyIn).toBe(25);
    expect(mockUpdateDoc).toHaveBeenCalledWith(expect.anything(), { defaultBuyIn: 25 });
  });

  it('setCurrency resolves while updateDoc never settles', async () => {
    mockUpdateDoc.mockImplementation(() => new Promise<void>(() => {}));
    await mount();
    let done = false;
    await act(async () => {
      await currency!.setCurrency('GBP');
      done = true;
    });
    expect(done).toBe(true);
    expect(currency!.currency).toBe('GBP');
    expect(await readUnsentPref(PREF_KEYS.currency, 'u1')).toBe('GBP');
  });

  it('a default setter resolves while updateDoc never settles', async () => {
    mockUpdateDoc.mockImplementation(() => new Promise<void>(() => {}));
    await mount();
    let done = false;
    await act(async () => {
      await defaults!.setDefaultTolerance(5);
      done = true;
    });
    expect(done).toBe(true);
    expect(await readUnsentPref(PREF_KEYS.defaultTolerance, 'u1')).toBe('5');
  });

  it('a sequenced marker wins, is re-sent, and its ack clears it', async () => {
    await AsyncStorage.setItem('cc.currency:u1', 'EUR');
    await AsyncStorage.setItem('cc.currency.unsent:u1', 'v2:1.1:EUR');
    await mount();
    expect(currency!.currency).toBe('EUR');
    expect(mockUpdateDoc).toHaveBeenCalledWith(expect.anything(), { currency: 'EUR' });
    await act(async () => { await new Promise<void>((r) => setImmediate(r)); });
    expect(await AsyncStorage.getItem('cc.currency.unsent:u1')).toBeNull();
  });
});
