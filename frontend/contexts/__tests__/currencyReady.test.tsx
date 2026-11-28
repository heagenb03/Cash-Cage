import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('firebase/firestore', () => ({
  doc: jest.fn(() => ({})),
  updateDoc: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/services/firebaseService', () => ({ db: {} }));

let mockUser: { uid: string } | null = null;
// userDocUid: the uid whose EXISTING doc is in userDoc. userDocSettledUid: the uid
// whose initial doc fetch finished in any way (success, missing, offline, error).
let mockDoc: { userDoc: any; userDocUid: string | null; userDocSettledUid: string | null } = {
  userDoc: null,
  userDocUid: null,
  userDocSettledUid: null,
};
jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockUser, ...mockDoc }),
}));

// readPref is driven by hand so each test controls when load() resolves.
const pending: Array<{ uid: string; resolve: (v: string | null) => void }> = [];
jest.mock('@/services/userPrefsService', () => ({
  ...jest.requireActual('@/services/userPrefsService'),
  readPref: jest.fn(
    (_key: string, uid: string) =>
      new Promise<string | null>(resolve => {
        pending.push({ uid, resolve });
      }),
  ),
  seedPrefIfAbsent: jest.fn(() => Promise.resolve()),
}));

import { CurrencyProvider, useCurrency } from '@/contexts/CurrencyContext';

let seen: ReturnType<typeof useCurrency> | null = null;
function Probe() {
  seen = useCurrency();
  return null;
}

const tree = () => (
  <CurrencyProvider>
    <Probe />
  </CurrencyProvider>
);

async function resolveLatest(uid: string, value: string | null = null) {
  const idx = pending.map(p => p.uid).lastIndexOf(uid);
  expect(idx).toBeGreaterThanOrEqual(0);
  const [entry] = pending.splice(idx, 1);
  await act(async () => {
    entry.resolve(value);
  });
}

async function setUser(r: TestRenderer.ReactTestRenderer, uid: string | null) {
  mockUser = uid ? { uid } : null;
  await act(async () => {
    r.update(tree());
  });
}

async function setDoc(r: TestRenderer.ReactTestRenderer, next: Partial<typeof mockDoc>) {
  mockDoc = { ...mockDoc, ...next };
  await act(async () => {
    r.update(tree());
  });
}

async function mountAs(uid: string): Promise<TestRenderer.ReactTestRenderer> {
  mockUser = { uid };
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(tree());
  });
  return r;
}

beforeEach(() => {
  mockUser = null;
  mockDoc = { userDoc: null, userDocUid: null, userDocSettledUid: null };
  seen = null;
  pending.length = 0;
});

describe('CurrencyContext currencyReady', () => {
  it('is false while signed out', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(tree());
    });
    expect(seen!.currencyReady).toBe(false);
    r.unmount();
  });

  it('is false until load resolves, then true', async () => {
    mockUser = { uid: 'A' };
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(tree());
    });
    expect(seen!.currencyReady).toBe(false);
    await resolveLatest('A', 'JPY');
    expect(seen!.currencyReady).toBe(true);
    expect(seen!.currency).toBe('JPY');
    r.unmount();
  });

  it('switching A to B is not ready until B resolves', async () => {
    mockUser = { uid: 'A' };
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(tree());
    });
    await resolveLatest('A', 'JPY');
    expect(seen!.currencyReady).toBe(true);

    await setUser(r, 'B');
    expect(seen!.currencyReady).toBe(false);
    await resolveLatest('B', 'EUR');
    expect(seen!.currencyReady).toBe(true);
    expect(seen!.currency).toBe('EUR');
    r.unmount();
  });

  it('a stale load for the previous uid does not mark the new uid ready', async () => {
    mockUser = { uid: 'A' };
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(tree());
    });
    await setUser(r, 'B');
    await resolveLatest('A', 'JPY'); // A's load resolves late, after the switch
    expect(seen!.currencyReady).toBe(false);
    await resolveLatest('B', 'EUR');
    expect(seen!.currencyReady).toBe(true);
    r.unmount();
  });

  it('sign out then back in as A is not ready until A resolves again', async () => {
    mockUser = { uid: 'A' };
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(tree());
    });
    await resolveLatest('A', 'JPY');
    expect(seen!.currencyReady).toBe(true);

    await setUser(r, null);
    expect(seen!.currencyReady).toBe(false);

    await setUser(r, 'A');
    expect(seen!.currencyReady).toBe(false);
    expect(seen!.currency).toBe('USD');
    await resolveLatest('A', 'JPY');
    expect(seen!.currencyReady).toBe(true);
    r.unmount();
  });

  it('A to B to A before B resolves is not ready until A resolves again', async () => {
    mockUser = { uid: 'A' };
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(tree());
    });
    await resolveLatest('A', 'JPY');
    await setUser(r, 'B');
    await setUser(r, 'A');
    expect(seen!.currencyReady).toBe(false);
    await resolveLatest('A', 'JPY');
    expect(seen!.currencyReady).toBe(true);
    r.unmount();
  });

  // --- I4: ready only on a real source -------------------------------------

  it('no local copy and no user doc: NOT ready (the default is only a guess)', async () => {
    const r = await mountAs('A');
    await resolveLatest('A', null);
    expect(seen!.currencyReady).toBe(false);
    expect(seen!.currency).toBe('USD');
    r.unmount();
  });

  it('user doc arrives with currency GBP: ready with GBP', async () => {
    const r = await mountAs('A');
    await resolveLatest('A', null);
    expect(seen!.currencyReady).toBe(false);
    await setDoc(r, { userDoc: { currency: 'GBP' }, userDocUid: 'A', userDocSettledUid: 'A' });
    await resolveLatest('A', null);
    expect(seen!.currencyReady).toBe(true);
    expect(seen!.currency).toBe('GBP');
    r.unmount();
  });

  it('user doc arrives with no currency field: ready with USD', async () => {
    const r = await mountAs('A');
    await resolveLatest('A', null);
    await setDoc(r, { userDoc: { displayName: 'x' }, userDocUid: 'A', userDocSettledUid: 'A' });
    await resolveLatest('A', null);
    expect(seen!.currencyReady).toBe(true);
    expect(seen!.currency).toBe('USD');
    r.unmount();
  });

  it('stays ready (and keeps its currency) when the doc goes transiently null', async () => {
    const r = await mountAs('A');
    await resolveLatest('A', null);
    await setDoc(r, { userDoc: { currency: 'GBP' }, userDocUid: 'A', userDocSettledUid: 'A' });
    await resolveLatest('A', null);
    expect(seen!.currencyReady).toBe(true);
    await setDoc(r, { userDoc: null, userDocUid: null });
    await resolveLatest('A', null);
    expect(seen!.currencyReady).toBe(true);
    expect(seen!.currency).toBe('GBP');
    r.unmount();
  });

  it("ignores a user doc that belongs to another uid", async () => {
    mockDoc = { userDoc: { currency: 'GBP' }, userDocUid: 'A', userDocSettledUid: 'A' };
    const r = await mountAs('B');
    await resolveLatest('B', null);
    expect(seen!.currencyReady).toBe(false);
    expect(seen!.currency).toBe('USD');
    r.unmount();
  });

  it('offline on a new device: not ready, but settled once the doc fetch has finished', async () => {
    const r = await mountAs('A');
    expect(seen!.currencySettled).toBe(false);
    await resolveLatest('A', null);
    expect(seen!.currencySettled).toBe(false); // fetch still in flight
    await setDoc(r, { userDocSettledUid: 'A' }); // fetch gave up (offline)
    expect(seen!.currencyReady).toBe(false);
    expect(seen!.currencySettled).toBe(true);
    expect(seen!.currency).toBe('USD');
    r.unmount();
  });

  it('settled waits for the local copy read, so a stored currency never flashes as USD', async () => {
    mockDoc = { userDoc: null, userDocUid: null, userDocSettledUid: 'A' };
    const r = await mountAs('A');
    expect(seen!.currencySettled).toBe(false);
    await resolveLatest('A', 'EUR');
    expect(seen!.currencySettled).toBe(true);
    expect(seen!.currencyReady).toBe(true);
    expect(seen!.currency).toBe('EUR');
    r.unmount();
  });

  it('a settled fetch for another uid does not settle this one', async () => {
    mockDoc = { userDoc: null, userDocUid: null, userDocSettledUid: 'A' };
    const r = await mountAs('B');
    await resolveLatest('B', null);
    expect(seen!.currencySettled).toBe(false);
    r.unmount();
  });
});
