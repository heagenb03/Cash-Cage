/**
 * AuthContext's userDocUid / userDocSettledUid: the signals CurrencyContext uses to
 * decide whether a currency is real (userDocUid) and whether read-only screens may
 * stop waiting (userDocSettledUid). Every exit of the doc fetch must settle.
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

let mockAuthCb: ((u: any) => Promise<void> | void) | null = null;
jest.mock('firebase/auth', () => ({
  onAuthStateChanged: jest.fn((_auth: any, cb: any) => {
    // Keep the mocked auth.currentUser in step with the driven user: the fetch drops its
    // result unless the uid is still the signed-in one.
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
  // The live listener never fires in these tests: only the one-shot fetch is driven.
  onSnapshot: jest.fn(() => () => {}),
}));
jest.mock('@/services/firebaseService', () => ({
  auth: { currentUser: null },
  db: {},
  firebaseSignOut: jest.fn(() => Promise.resolve()),
  createUserDocument: jest.fn(() => Promise.resolve()),
  isAccountGone: jest.fn(() => Promise.resolve(undefined)),
}));
jest.mock('@/services/accountKeys', () => ({
  purgeAccountLocalData: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/services/usageEvents', () => ({
  flushUsageEvents: jest.fn(() => Promise.resolve()),
  bindUsageUser: jest.fn(),
  discardUsageEvents: jest.fn(),
}));
// Connectivity as an external store, so flipping it re-renders AuthProvider.
let mockOnline = true;
const mockOnlineSubs = new Set<() => void>();
function mockSetOnline(v: boolean) {
  mockOnline = v;
  mockOnlineSubs.forEach(fn => fn());
}
jest.mock('@/contexts/NetworkContext', () => ({
  useOptionalNetwork: () => ({
    isOnline: require('react').useSyncExternalStore(
      (fn: () => void) => {
        mockOnlineSubs.add(fn);
        return () => mockOnlineSubs.delete(fn);
      },
      () => mockOnline,
    ),
  }),
}));
jest.mock('@/services/revenueCatService', () => ({
  initializePurchases: jest.fn(),
  loginPurchases: jest.fn(() => Promise.resolve()),
  logoutPurchases: jest.fn(() => Promise.resolve()),
  getIsPro: jest.fn(() => Promise.resolve(false)),
}));

import { onSnapshot as mockOnSnapshotFn, doc as mockDocFn } from 'firebase/firestore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import {
  setPendingShare,
  signupCameFromShare,
  __resetPendingShareForTests,
} from '@/services/pendingShare';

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
const existing = (data: any) => ({ exists: () => true, data: () => data });

beforeEach(() => {
  mockAuthCb = null;
  seen = null;
  mockGetDoc.mockReset();
  return AsyncStorage.clear();
});

describe('AuthContext user-doc signals', () => {
  it('in-session sign-in: neither signal is set while the fetch is pending', async () => {
    await mount();
    mockGetDoc.mockReturnValue(new Promise(() => {}));
    await act(async () => {
      void mockAuthCb!(user('A'));
    });
    expect(seen!.user?.uid).toBe('A');
    expect(seen!.userDocUid).toBeNull();
    expect(seen!.userDocSettledUid).toBeNull();
  });

  it('an existing doc sets both', async () => {
    await mount();
    mockGetDoc.mockResolvedValue(existing({ currency: 'GBP' }));
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    expect(seen!.userDoc?.currency).toBe('GBP');
    expect(seen!.userDocUid).toBe('A');
    expect(seen!.userDocSettledUid).toBe('A');
  });

  it('offline: settled, but no doc uid', async () => {
    await mount();
    mockGetDoc.mockRejectedValue({ code: 'unavailable' });
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    expect(seen!.userDocUid).toBeNull();
    expect(seen!.userDocSettledUid).toBe('A');
  });

  it('a missing doc: settled, but no doc uid', async () => {
    await mount();
    mockGetDoc.mockResolvedValue({ exists: () => false, data: () => undefined });
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    expect(seen!.userDocUid).toBeNull();
    expect(seen!.userDocSettledUid).toBe('A');
  });

  it('a hard failure: settled, but no doc uid', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    await mount();
    mockGetDoc.mockRejectedValue({ code: 'internal' });
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    expect(seen!.userDocUid).toBeNull();
    expect(seen!.userDocSettledUid).toBe('A');
    err.mockRestore();
  });

  it('sign-out clears both', async () => {
    await mount();
    mockGetDoc.mockResolvedValue(existing({}));
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    expect(seen!.userDocUid).toBe('A');
    await act(async () => {
      await mockAuthCb!(null);
    });
    expect(seen!.userDocUid).toBeNull();
    expect(seen!.userDocSettledUid).toBeNull();
  });

  it('a permission-denied retry is dropped when another user signed in during the backoff', async () => {
    jest.useFakeTimers();
    try {
      await mount();
      mockGetDoc.mockResolvedValue(existing({}));
      await act(async () => {
        await mockAuthCb!(user('A'));
      });
      // The error callback the live listener was given for A.
      const errCb = (mockOnSnapshotFn as jest.Mock).mock.calls.at(-1)![2];
      await act(async () => {
        await mockAuthCb!(user('B'));
      });
      const docCallsFor = (uid: string) =>
        (mockDocFn as jest.Mock).mock.calls.filter((c) => c[2] === uid).length;
      const aBefore = docCallsFor('A');
      act(() => {
        errCb({ code: 'permission-denied' });
      });
      await act(async () => {
        jest.advanceTimersByTime(1500);
      });
      expect(docCallsFor('A')).toBe(aBefore);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('offline cold start tier copy (bug-550)', () => {
  const created = new Date('2026-01-05T00:00:00Z');
  const seed = (uid: string) =>
    AsyncStorage.setItem(
      `cc.tierCache:${uid}`,
      JSON.stringify({ tier: 'pro', trialEndsAt: null, proSince: null, createdAt: created.getTime() }),
    );

  it('keeps Pro and createdAt from the copy while offline', async () => {
    await seed('u1');
    await mount();
    mockGetDoc.mockRejectedValue({ code: 'unavailable' });
    await act(async () => {
      await mockAuthCb!(user('u1'));
    });
    expect(seen!.isPro).toBe(true);
    expect(seen!.accountCreatedAt?.getTime()).toBe(created.getTime());
  });

  it('does not show another account copy', async () => {
    await seed('u1');
    await mount();
    mockGetDoc.mockRejectedValue({ code: 'unavailable' });
    await act(async () => {
      await mockAuthCb!(user('u2'));
    });
    expect(seen!.isPro).toBe(false);
  });

  it('a missing doc clears the copy fallback', async () => {
    await seed('u1');
    await mount();
    mockGetDoc.mockResolvedValue({ exists: () => false, data: () => undefined });
    await act(async () => {
      await mockAuthCb!(user('u1'));
    });
    expect(seen!.isPro).toBe(false);
  });

  const emitMissing = (fromCache: boolean) => {
    const cb = (mockOnSnapshotFn as jest.Mock).mock.calls.at(-1)![1];
    return act(async () => {
      cb({ exists: () => false, data: () => undefined, metadata: { fromCache } });
    });
  };

  it('a cache-only empty snapshot keeps the copy and does not heal', async () => {
    const { createUserDocument } = require('@/services/firebaseService');
    (createUserDocument as jest.Mock).mockClear();
    await seed('u1');
    await mount();
    mockGetDoc.mockRejectedValue({ code: 'unavailable' });
    await act(async () => {
      await mockAuthCb!(user('u1'));
    });
    await emitMissing(true);
    expect(seen!.isPro).toBe(true);
    expect(seen!.userDocSettledUid).toBe('u1');
    expect(createUserDocument).not.toHaveBeenCalled();
  });

  it('a server-confirmed missing snapshot clears the copy', async () => {
    await seed('u1');
    await mount();
    mockGetDoc.mockRejectedValue({ code: 'unavailable' });
    await act(async () => {
      await mockAuthCb!(user('u1'));
    });
    await emitMissing(false);
    expect(seen!.isPro).toBe(false);
  });

  it('a live free doc wins and rewrites the copy', async () => {
    await seed('u1');
    await mount();
    mockGetDoc.mockResolvedValue(existing({ tier: 'free' }));
    await act(async () => {
      await mockAuthCb!(user('u1'));
    });
    expect(seen!.isPro).toBe(false);
    const stored = JSON.parse((await AsyncStorage.getItem('cc.tierCache:u1'))!);
    expect(stored.tier).toBe('free');
  });
});

describe('account deletion stops the user-doc listener', () => {
  it('a server-confirmed missing snapshot during deletion does not recreate the doc', async () => {
    const { createUserDocument } = require('@/services/firebaseService');
    (createUserDocument as jest.Mock).mockClear();
    await mount();
    mockGetDoc.mockResolvedValue(existing({}));
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    const unsub = jest.fn();
    (mockOnSnapshotFn as jest.Mock).mockImplementationOnce(() => unsub);
    // Re-subscribe so the listener we hold is the one we can observe.
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    const cb = (mockOnSnapshotFn as jest.Mock).mock.calls.at(-1)![1];
    act(() => {
      seen!.beginAccountDeletion();
    });
    expect(unsub).toHaveBeenCalled();
    // A snapshot already in flight still must not heal.
    await act(async () => {
      cb({ exists: () => false, data: () => undefined, metadata: { fromCache: false } });
    });
    expect(createUserDocument).not.toHaveBeenCalled();
  });

  it('a permission-denied retry pending during deletion does not resubscribe', async () => {
    jest.useFakeTimers();
    try {
      await mount();
      mockGetDoc.mockResolvedValue(existing({}));
      await act(async () => {
        await mockAuthCb!(user('A'));
      });
      const errCb = (mockOnSnapshotFn as jest.Mock).mock.calls.at(-1)![2];
      act(() => {
        errCb({ code: 'permission-denied' });
      });
      act(() => {
        seen!.beginAccountDeletion();
      });
      const before = (mockOnSnapshotFn as jest.Mock).mock.calls.length;
      await act(async () => {
        jest.advanceTimersByTime(1500);
      });
      expect((mockOnSnapshotFn as jest.Mock).mock.calls.length).toBe(before);
    } finally {
      jest.useRealTimers();
    }
  });

  it('cancelAccountDeletion resubscribes a still-signed-in user and re-enables healing', async () => {
    (require('@/services/firebaseService').isAccountGone as jest.Mock).mockReset().mockResolvedValue(false);
    const { createUserDocument } = require('@/services/firebaseService');
    (createUserDocument as jest.Mock).mockClear();
    await mount();
    mockGetDoc.mockResolvedValue(existing({}));
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    act(() => {
      seen!.beginAccountDeletion();
    });
    const before = (mockOnSnapshotFn as jest.Mock).mock.calls.length;
    act(() => {
      seen!.cancelAccountDeletion();
    });
    expect((mockOnSnapshotFn as jest.Mock).mock.calls.length).toBe(before + 1);
    const cb = (mockOnSnapshotFn as jest.Mock).mock.calls.at(-1)![1];
    await act(async () => {
      cb({ exists: () => false, data: () => undefined, metadata: { fromCache: false } });
    });
    expect(createUserDocument).toHaveBeenCalledTimes(1);
  });

  it('a sign-in after an unfinished deletion re-enables healing', async () => {
    (require('@/services/firebaseService').isAccountGone as jest.Mock).mockReset().mockResolvedValue(false);
    // runAccountDeletion's "cannot tell" outcome leaves the deletion flags set (no cancel).
    const { createUserDocument } = require('@/services/firebaseService');
    (createUserDocument as jest.Mock).mockClear();
    await mount();
    mockGetDoc.mockResolvedValue(existing({}));
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    act(() => {
      seen!.beginAccountDeletion();
    });
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    const cb = (mockOnSnapshotFn as jest.Mock).mock.calls.at(-1)![1];
    await act(async () => {
      cb({ exists: () => false, data: () => undefined, metadata: { fromCache: false } });
    });
    expect(createUserDocument).toHaveBeenCalledTimes(1);
  });
});

describe('an unresolved account deletion settles once online', () => {
  const fb = () => require('@/services/firebaseService');
  const keys = () => require('@/services/accountKeys');

  async function signedInMidDeletion() {
    await mount();
    mockGetDoc.mockResolvedValue(existing({}));
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    act(() => {
      seen!.beginAccountDeletion();
    });
  }

  afterEach(() => {
    mockSetOnline(true);
  });

  it('waits while offline, then re-enables the listener when the account still exists', async () => {
    mockSetOnline(false);
    (fb().isAccountGone as jest.Mock).mockReset().mockResolvedValue(false);
    await signedInMidDeletion();
    const before = (mockOnSnapshotFn as jest.Mock).mock.calls.length;
    await act(async () => {
      seen!.markAccountDeletionUnresolved('A');
    });
    expect(fb().isAccountGone).not.toHaveBeenCalled();
    await act(async () => {
      mockSetOnline(true);
    });
    expect(fb().isAccountGone).toHaveBeenCalledTimes(1);
    expect((mockOnSnapshotFn as jest.Mock).mock.calls.length).toBe(before + 1);
  });

  it('signs out and purges when the account turns out to be gone', async () => {
    (fb().isAccountGone as jest.Mock).mockReset().mockResolvedValue(true);
    (fb().firebaseSignOut as jest.Mock).mockClear();
    (keys().purgeAccountLocalData as jest.Mock).mockClear();
    await signedInMidDeletion();
    await act(async () => {
      seen!.markAccountDeletionUnresolved('A');
    });
    expect(fb().firebaseSignOut).toHaveBeenCalledTimes(1);
    expect(keys().purgeAccountLocalData).toHaveBeenCalledWith('A');
  });

  it('still cannot tell: nothing happens until the next reconnect asks again', async () => {
    (fb().isAccountGone as jest.Mock).mockReset().mockResolvedValue(undefined);
    await signedInMidDeletion();
    const before = (mockOnSnapshotFn as jest.Mock).mock.calls.length;
    await act(async () => {
      seen!.markAccountDeletionUnresolved('A');
    });
    expect(fb().isAccountGone).toHaveBeenCalledTimes(1);
    expect((mockOnSnapshotFn as jest.Mock).mock.calls.length).toBe(before);
    (fb().isAccountGone as jest.Mock).mockResolvedValue(false);
    await act(async () => {
      mockSetOnline(false);
    });
    await act(async () => {
      mockSetOnline(true);
    });
    expect(fb().isAccountGone).toHaveBeenCalledTimes(2);
    expect((mockOnSnapshotFn as jest.Mock).mock.calls.length).toBe(before + 1);
  });

  it('a marker for an account that is no longer signed in is dropped without asking', async () => {
    (fb().isAccountGone as jest.Mock).mockReset().mockResolvedValue(false);
    await signedInMidDeletion();
    await act(async () => {
      await mockAuthCb!(user('B'));
    });
    await act(async () => {
      seen!.markAccountDeletionUnresolved('A');
    });
    expect(fb().isAccountGone).not.toHaveBeenCalled();
  });
});

describe('a second device whose account was deleted elsewhere', () => {
  const fb = () => require('@/services/firebaseService');
  const keys = () => require('@/services/accountKeys');
  const missing = { exists: () => false, data: () => undefined, metadata: { fromCache: false } };

  async function signedIn(uid = 'A') {
    await mount();
    mockGetDoc.mockResolvedValue(existing({}));
    await act(async () => {
      await mockAuthCb!(user(uid));
    });
  }
  const fire = () => {
    const cb = (mockOnSnapshotFn as jest.Mock).mock.calls.at(-1)![1];
    return act(async () => {
      cb(missing);
    });
  };

  beforeEach(() => {
    fb().isAccountGone.mockReset().mockResolvedValue(undefined);
    fb().createUserDocument.mockReset().mockResolvedValue(undefined);
    fb().firebaseSignOut.mockClear();
    keys().purgeAccountLocalData.mockClear();
    mockSetOnline(true);
  });

  it('gone: signs out and purges, never heals', async () => {
    fb().isAccountGone.mockResolvedValue(true);
    await signedIn();
    await fire();
    expect(fb().firebaseSignOut).toHaveBeenCalledTimes(1);
    expect(keys().purgeAccountLocalData).toHaveBeenCalledTimes(1);
    expect(keys().purgeAccountLocalData).toHaveBeenCalledWith('A');
    expect(fb().createUserDocument).not.toHaveBeenCalled();
  });

  it('a live account with a missing doc is healed', async () => {
    fb().isAccountGone.mockResolvedValue(false);
    await signedIn();
    await fire();
    expect(fb().createUserDocument).toHaveBeenCalledTimes(1);
    expect(fb().firebaseSignOut).not.toHaveBeenCalled();
  });

  it('cannot tell: nothing now, wipes on the next reconnect', async () => {
    await signedIn();
    await fire();
    expect(fb().createUserDocument).not.toHaveBeenCalled();
    expect(fb().firebaseSignOut).not.toHaveBeenCalled();
    fb().isAccountGone.mockResolvedValue(true);
    await act(async () => {
      mockSetOnline(false);
    });
    await act(async () => {
      mockSetOnline(true);
    });
    expect(fb().firebaseSignOut).toHaveBeenCalledTimes(1);
    expect(keys().purgeAccountLocalData).toHaveBeenCalledTimes(1);
    expect(keys().purgeAccountLocalData).toHaveBeenCalledWith('A');
  });

  it('cannot tell, then the doc comes back: the pending check is dropped, a reconnect does not ask', async () => {
    await signedIn();
    await fire();
    fb().isAccountGone.mockClear();
    const cb = (mockOnSnapshotFn as jest.Mock).mock.calls.at(-1)![1];
    await act(async () => {
      cb({ ...existing({}), metadata: { fromCache: false } });
    });
    await act(async () => {
      mockSetOnline(false);
    });
    await act(async () => {
      mockSetOnline(true);
    });
    expect(fb().isAccountGone).not.toHaveBeenCalled();
  });

  it('cannot tell, then the account turns out to exist: heals via the re-fired listener', async () => {
    await signedIn();
    await fire();
    fb().isAccountGone.mockResolvedValue(false);
    const before = (mockOnSnapshotFn as jest.Mock).mock.calls.length;
    await act(async () => {
      mockSetOnline(false);
    });
    await act(async () => {
      mockSetOnline(true);
    });
    expect((mockOnSnapshotFn as jest.Mock).mock.calls.length).toBe(before + 1);
    await fire();
    expect(fb().createUserDocument).toHaveBeenCalledTimes(1);
    expect(fb().firebaseSignOut).not.toHaveBeenCalled();
  });

  it('the listener firing twice before the answer asks once and wipes once', async () => {
    let resolveGone!: (v: boolean) => void;
    fb().isAccountGone.mockReturnValue(new Promise<boolean>(r => (resolveGone = r)));
    await signedIn();
    const cb = (mockOnSnapshotFn as jest.Mock).mock.calls.at(-1)![1];
    await act(async () => {
      cb(missing);
      cb(missing);
    });
    expect(fb().isAccountGone).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveGone(true);
    });
    expect(fb().firebaseSignOut).toHaveBeenCalledTimes(1);
    expect(keys().purgeAccountLocalData).toHaveBeenCalledTimes(1);
    expect(keys().purgeAccountLocalData).toHaveBeenCalledWith('A');
  });

  it('reconnect path: the SDK signing itself out before the answer still purges A once', async () => {
    await signedIn();
    await fire(); // cannot tell -> goneCheckUid = 'A'
    await act(async () => {
      mockSetOnline(false);
    });
    let release!: () => void;
    const gate = new Promise<void>(r => (release = r));
    fb().isAccountGone.mockImplementation(async () => {
      fb().auth.currentUser = null;
      await mockAuthCb!(null);
      await gate; // let React commit the cleared goneCheckUid first
      return true;
    });
    await act(async () => {
      mockSetOnline(true);
    });
    await act(async () => {
      release();
    });
    expect(keys().purgeAccountLocalData).toHaveBeenCalledTimes(1);
    expect(keys().purgeAccountLocalData).toHaveBeenCalledWith('A');
    expect(fb().createUserDocument).not.toHaveBeenCalled();
  });

  it('reconnect path: a different user signed in drops the check without asking or wiping', async () => {
    await signedIn();
    await fire(); // goneCheckUid = 'A'
    await act(async () => {
      mockSetOnline(false);
    });
    fb().isAccountGone.mockClear();
    fb().auth.currentUser = user('C'); // switched without the auth callback
    await act(async () => {
      mockSetOnline(true);
    });
    expect(fb().isAccountGone).not.toHaveBeenCalled();
    expect(fb().firebaseSignOut).not.toHaveBeenCalled();
    expect(keys().purgeAccountLocalData).not.toHaveBeenCalled();
  });

  it('the SDK signing itself out before the answer still purges A once', async () => {
    fb().isAccountGone.mockImplementation(async () => {
      fb().auth.currentUser = null;
      await mockAuthCb!(null);
      return true;
    });
    await signedIn();
    await fire();
    expect(keys().purgeAccountLocalData).toHaveBeenCalledTimes(1);
    expect(keys().purgeAccountLocalData).toHaveBeenCalledWith('A');
    expect(fb().createUserDocument).not.toHaveBeenCalled();
  });

  describe('a refused heal', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      fb().isAccountGone.mockResolvedValueOnce(false);
      fb().createUserDocument.mockRejectedValue({ code: 'permission-denied' });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('re-asks after 2 s and wipes when the account is gone', async () => {
      await signedIn();
      await fire();
      expect(fb().firebaseSignOut).not.toHaveBeenCalled();
      fb().isAccountGone.mockResolvedValue(true);
      await act(async () => {
        jest.advanceTimersByTime(2000);
      });
      expect(fb().firebaseSignOut).toHaveBeenCalledTimes(1);
      expect(keys().purgeAccountLocalData).toHaveBeenCalledTimes(1);
      expect(keys().purgeAccountLocalData).toHaveBeenCalledWith('A');
    });

    it('backoff ends cannot-tell while still signed in: asks again on the next reconnect', async () => {
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      fb().createUserDocument.mockRejectedValueOnce({ code: 'permission-denied' });
      await signedIn();
      fb().isAccountGone.mockResolvedValue(undefined);
      await fire();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(2000 + 5000 + 15000 + 30000 + 60000);
      });
      expect(fb().firebaseSignOut).not.toHaveBeenCalled();
      fb().isAccountGone.mockResolvedValue(true);
      await act(async () => {
        mockSetOnline(false);
      });
      await act(async () => {
        mockSetOnline(true);
      });
      expect(fb().firebaseSignOut).toHaveBeenCalledTimes(1);
      expect(keys().purgeAccountLocalData).toHaveBeenCalledWith('A');
      errSpy.mockRestore();
    });

    it('a different user signing in during the backoff is not signed out or purged', async () => {
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      await signedIn();
      await fire();
      fb().isAccountGone.mockResolvedValue(true);
      await act(async () => {
        await mockAuthCb!(user('C'));
      });
      await act(async () => {
        jest.advanceTimersByTime(2000);
      });
      expect(fb().firebaseSignOut).not.toHaveBeenCalled();
      expect(keys().purgeAccountLocalData).not.toHaveBeenCalled();
      expect(errSpy).not.toHaveBeenCalledWith(
        expect.stringContaining('heal refused'),
        expect.anything(),
      );
      errSpy.mockRestore();
    });
  });
});

describe('signupFromShare flag and sign-out', () => {
  beforeEach(() => {
    __resetPendingShareForTests();
  });

  it('explicit signOut clears the flag', async () => {
    await mount();
    setPendingShare('aB3dEfGh1JkLmN0pQrSt');
    expect(signupCameFromShare()).toBe(true);
    await act(async () => {
      await seen!.signOut();
    });
    expect(signupCameFromShare()).toBe(false);
  });

  it('an auth state of no user at startup does not clear it', async () => {
    await mount();
    setPendingShare('aB3dEfGh1JkLmN0pQrSt');
    await act(async () => {
      await mockAuthCb!(null);
    });
    expect(signupCameFromShare()).toBe(true);
  });
});

describe('usage events across sign-out and deletion', () => {
  const ue = () => require('@/services/usageEvents');
  const fb = () => require('@/services/firebaseService');

  beforeEach(() => {
    (ue().flushUsageEvents as jest.Mock).mockClear();
    (ue().bindUsageUser as jest.Mock).mockClear();
    (ue().discardUsageEvents as jest.Mock).mockClear();
    (fb().firebaseSignOut as jest.Mock).mockClear();
  });

  it('signOut flushes first and unbinds after firebaseSignOut resolves', async () => {
    await mount();
    let resolveSignOut!: () => void;
    (fb().firebaseSignOut as jest.Mock).mockImplementationOnce(
      () => new Promise<void>((r) => { resolveSignOut = r; }),
    );
    let done!: Promise<void>;
    await act(async () => {
      done = seen!.signOut();
    });
    expect(ue().flushUsageEvents).toHaveBeenCalledTimes(1);
    expect(fb().firebaseSignOut).toHaveBeenCalledTimes(1);
    expect((ue().flushUsageEvents as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
      (fb().firebaseSignOut as jest.Mock).mock.invocationCallOrder[0],
    );
    expect(ue().bindUsageUser).not.toHaveBeenCalled();
    await act(async () => {
      resolveSignOut();
      await done;
    });
    expect(ue().bindUsageUser).toHaveBeenCalledWith(null);
  });

  it('beginAccountDeletion discards the signed-in uid', async () => {
    await mount();
    mockGetDoc.mockResolvedValue(existing({}));
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    act(() => {
      seen!.beginAccountDeletion();
    });
    expect(ue().discardUsageEvents).toHaveBeenCalledWith('A');
  });

  it('cancelAccountDeletion rebinds the still-signed-in uid', async () => {
    await mount();
    mockGetDoc.mockResolvedValue(existing({}));
    await act(async () => {
      await mockAuthCb!(user('A'));
    });
    act(() => {
      seen!.beginAccountDeletion();
    });
    (ue().bindUsageUser as jest.Mock).mockClear();
    act(() => {
      seen!.cancelAccountDeletion();
    });
    expect(ue().bindUsageUser).toHaveBeenCalledWith('A');
  });
});
