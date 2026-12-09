/**
 * AuthContext's RevenueCat answer belongs to one uid, and tierKnown waits for it.
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

let mockAuthCb: ((u: any) => Promise<void> | void) | null = null;
jest.mock('firebase/auth', () => ({
  onAuthStateChanged: jest.fn((_auth: any, cb: any) => {
    mockAuthCb = (u: any) => {
      require('@/services/firebaseService').auth.currentUser = u;
      return cb(u);
    };
    return () => {};
  }),
}));

const mockGetDoc = jest.fn();
jest.mock('firebase/firestore', () => ({
  doc: jest.fn(() => ({})),
  getDoc: (...a: any[]) => mockGetDoc(...a),
  onSnapshot: jest.fn(() => () => {}),
}));
jest.mock('@/services/firebaseService', () => ({
  auth: { currentUser: null },
  db: {},
  firebaseSignOut: jest.fn(() => Promise.resolve()),
  createUserDocument: jest.fn(() => Promise.resolve()),
}));
const mockGetIsPro = jest.fn();
const mockGetAppUserId = jest.fn();
jest.mock('@/services/revenueCatService', () => ({
  initializePurchases: jest.fn(),
  loginPurchases: jest.fn(() => Promise.resolve()),
  logoutPurchases: jest.fn(() => Promise.resolve()),
  getIsPro: () => mockGetIsPro(),
  getAppUserId: () => mockGetAppUserId(),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { RC_TIER_TIMEOUT_MS } from '@/utils/rcPro';

let seen: ReturnType<typeof useAuth> | null = null;
function Probe() {
  seen = useAuth();
  return null;
}

async function mount() {
  await act(async () => {
    TestRenderer.create(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
  });
}

const user = (uid: string) => ({ uid, emailVerified: true });
const freeDoc = { exists: () => true, data: () => ({ tier: 'free', email: 'x' }) };

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  mockAuthCb = null;
  seen = null;
  mockGetDoc.mockReset().mockResolvedValue(freeDoc);
  mockGetIsPro.mockReset();
  mockGetAppUserId.mockReset();
  return AsyncStorage.clear();
});

describe('AuthContext RevenueCat ownership', () => {
  it("A's late Pro answer does not reach B, and does not clobber B's own answer", async () => {
    await mount();
    const aPro = deferred<boolean>();
    mockGetIsPro.mockReturnValueOnce(aPro.promise);
    mockGetAppUserId.mockResolvedValue('A');
    await act(async () => {
      void mockAuthCb!(user('A'));
    });
    // B signs in; the SDK now answers as B and says not Pro.
    mockGetIsPro.mockResolvedValueOnce(false);
    mockGetAppUserId.mockResolvedValue('B');
    await act(async () => {
      await mockAuthCb!(user('B'));
    });
    expect(seen!.isPro).toBe(false);
    expect(seen!.tierKnown).toBe(true);
    // A's in-flight fetch resolves now (the SDK id read afterwards is A's).
    mockGetAppUserId.mockResolvedValue('A');
    await act(async () => {
      aPro.resolve(true);
    });
    expect(seen!.isPro).toBe(false);
    expect(seen!.tierKnown).toBe(true);
  });

  it('a failed login that leaves the SDK on A does not make B Pro', async () => {
    await mount();
    mockGetIsPro.mockResolvedValue(true);
    mockGetAppUserId.mockResolvedValue('A');
    await act(async () => {
      await mockAuthCb!(user('B'));
    });
    expect(seen!.isPro).toBe(false);
    expect(seen!.tierKnown).toBe(true);
  });

  it('the SDK on the signed-in uid counts as Pro', async () => {
    await mount();
    mockGetIsPro.mockResolvedValue(true);
    mockGetAppUserId.mockResolvedValue('A');
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    expect(seen!.isPro).toBe(true);
  });

  it('tierKnown is false until RevenueCat answers, even after the doc settled', async () => {
    await mount();
    const rc = deferred<boolean>();
    mockGetIsPro.mockReturnValueOnce(rc.promise);
    mockGetAppUserId.mockResolvedValue('A');
    await act(async () => {
      void mockAuthCb!(user('A'));
    });
    expect(seen!.userDocSettledUid).toBe('A');
    expect(seen!.tierKnown).toBe(false);
    await act(async () => {
      rc.resolve(false);
    });
    expect(seen!.tierKnown).toBe(true);
  });

  it('a second sign-in event for the same uid resets the answer', async () => {
    await mount();
    mockGetIsPro.mockResolvedValueOnce(false);
    mockGetAppUserId.mockResolvedValue('A');
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    expect(seen!.tierKnown).toBe(true);
    mockGetIsPro.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => {
      void mockAuthCb!(user('A'));
    });
    expect(seen!.tierKnown).toBe(false);
  });

  it('a throwing RevenueCat call still settles tierKnown', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    await mount();
    mockGetIsPro.mockRejectedValue(new Error('boom'));
    mockGetAppUserId.mockResolvedValue('A');
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    expect(seen!.isPro).toBe(false);
    expect(seen!.tierKnown).toBe(true);
    err.mockRestore();
  });
});

describe('AuthContext RevenueCat timeout', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.useRealTimers();
    warn.mockRestore();
  });
  const pastTimeout = () =>
    act(async () => {
      await jest.advanceTimersByTimeAsync(RC_TIER_TIMEOUT_MS);
    });

  it('a RevenueCat call that never settles still settles tierKnown after the timeout', async () => {
    await mount();
    mockGetIsPro.mockReturnValue(new Promise(() => {}));
    mockGetAppUserId.mockResolvedValue('A');
    await act(async () => {
      void mockAuthCb!(user('A'));
    });
    expect(seen!.tierKnown).toBe(false);
    await pastTimeout();
    expect(seen!.tierKnown).toBe(true);
    expect(seen!.isPro).toBe(false);
    expect(seen!.isLoading).toBe(false);
  });

  it('a late Pro answer after the timeout still makes the user Pro', async () => {
    await mount();
    const rc = deferred<boolean>();
    mockGetIsPro.mockReturnValueOnce(rc.promise);
    mockGetAppUserId.mockResolvedValue('A');
    await act(async () => {
      void mockAuthCb!(user('A'));
    });
    await pastTimeout();
    expect(seen!.isPro).toBe(false);
    expect(seen!.tierKnown).toBe(true);
    await act(async () => {
      rc.resolve(true);
    });
    expect(seen!.isPro).toBe(true);
  });

  it('a stale sign-in answer arriving after a newer refresh does not overwrite it', async () => {
    await mount();
    const signIn = deferred<boolean>();
    mockGetIsPro.mockReturnValueOnce(signIn.promise);
    mockGetAppUserId.mockResolvedValue('A');
    await act(async () => {
      void mockAuthCb!(user('A'));
    });
    await pastTimeout();
    // The user buys Pro; the paywall's refresh answers Pro.
    mockGetIsPro.mockResolvedValueOnce(true);
    await act(async () => {
      await seen!.refreshEntitlements();
    });
    expect(seen!.isPro).toBe(true);
    // The original sign-in call finally answers with its pre-purchase snapshot.
    await act(async () => {
      signIn.resolve(false);
    });
    expect(seen!.isPro).toBe(true);
  });

  it("A's timeout does not overwrite B's answer", async () => {
    await mount();
    mockGetIsPro.mockReturnValueOnce(new Promise(() => {}));
    mockGetAppUserId.mockResolvedValue('A');
    await act(async () => {
      void mockAuthCb!(user('A'));
    });
    mockGetIsPro.mockResolvedValueOnce(true);
    mockGetAppUserId.mockResolvedValue('B');
    await act(async () => {
      await mockAuthCb!(user('B'));
    });
    expect(seen!.isPro).toBe(true);
    await pastTimeout();
    expect(seen!.isPro).toBe(true);
  });
});

describe('refreshEntitlements after a purchase (2.3)', () => {
  async function signedInFree() {
    await mount();
    mockGetIsPro.mockResolvedValueOnce(false);
    mockGetAppUserId.mockResolvedValue('A');
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    expect(seen!.isPro).toBe(false);
  }

  it('refreshEntitlements(true) shows Pro before RevenueCat answers', async () => {
    await signedInFree();
    mockGetIsPro.mockReturnValueOnce(new Promise<boolean>(() => {}));
    await act(async () => {
      void seen!.refreshEntitlements(true);
    });
    expect(seen!.isPro).toBe(true);
  });

  it('a late not-Pro answer after a purchase does not remove Pro', async () => {
    await signedInFree();
    const rc = deferred<boolean>();
    mockGetIsPro.mockReturnValueOnce(rc.promise);
    await act(async () => {
      void seen!.refreshEntitlements(true);
    });
    await act(async () => {
      rc.resolve(false);
    });
    expect(seen!.isPro).toBe(true);
  });

  it('refreshEntitlements() with no purchase answer still takes RevenueCat at its word', async () => {
    await signedInFree();
    mockGetIsPro.mockResolvedValueOnce(false);
    await act(async () => {
      await seen!.refreshEntitlements();
    });
    expect(seen!.isPro).toBe(false);
  });
});
