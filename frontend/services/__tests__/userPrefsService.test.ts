import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  PREF_KEYS,
  LEGACY_PREF_KEYS,
  prefKeyFor,
  readPref,
  writePref,
  purgeLegacyPrefKeys,
  seedPrefIfAbsent,
  resolveFloatPref,
  resolveIntPref,
  resolveEnumPref,
  UNSENT_SUFFIX,
  UNSENT_PREF_KEY_BASES,
  readUnsentPref,
  readUnsentMarker,
  resendUnsentPref,
  sendPref,
  __resetUnsentPrefStateForTests,
  dropUnsentMarker,
} from '@/services/userPrefsService';

const UID_A = 'uid_account_a';
const UID_B = 'uid_account_b';

beforeEach(async () => {
  await AsyncStorage.clear();
  __resetUnsentPrefStateForTests();
});

// ---------------------------------------------------------------------------
// Key namespacing
// ---------------------------------------------------------------------------

describe('prefKeyFor', () => {
  it('namespaces a preference key by uid', () => {
    expect(prefKeyFor(PREF_KEYS.defaultBuyIn, UID_A)).toBe(`cc.defaultBuyIn:${UID_A}`);
  });

  it('produces a distinct key per account', () => {
    expect(prefKeyFor(PREF_KEYS.defaultBuyIn, UID_A)).not.toBe(
      prefKeyFor(PREF_KEYS.defaultBuyIn, UID_B)
    );
  });

  it('never collides with the legacy device-global key', () => {
    for (const base of LEGACY_PREF_KEYS) {
      expect(prefKeyFor(base, UID_A)).not.toBe(base);
    }
  });
});

// ---------------------------------------------------------------------------
// THE REPORTED BUG: account A's defaults must not reach account B.
// ---------------------------------------------------------------------------

describe('cross-account isolation (regression: bug-364)', () => {
  it.each(Object.values(PREF_KEYS))(
    'does not leak %s from account A to account B',
    async (base) => {
      await writePref(base, UID_A, '20');
      expect(await readPref(base, UID_B)).toBeNull();
    }
  );

  it('resolves to undefined for B when only A has a stored default buy-in', async () => {
    await writePref(PREF_KEYS.defaultBuyIn, UID_A, '20');
    // B's userDoc carries no defaultBuyIn — the exact reported scenario.
    const storedForB = await readPref(PREF_KEYS.defaultBuyIn, UID_B);
    expect(resolveFloatPref(undefined, storedForB)).toBeUndefined();
  });

  it('still resolves A back to A', async () => {
    await writePref(PREF_KEYS.defaultBuyIn, UID_A, '20');
    expect(resolveFloatPref(undefined, await readPref(PREF_KEYS.defaultBuyIn, UID_A))).toBe(20);
  });

  it('keeps two accounts on the same device independently set', async () => {
    await writePref(PREF_KEYS.defaultBuyIn, UID_A, '20');
    await writePref(PREF_KEYS.defaultBuyIn, UID_B, '5');
    expect(await readPref(PREF_KEYS.defaultBuyIn, UID_A)).toBe('20');
    expect(await readPref(PREF_KEYS.defaultBuyIn, UID_B)).toBe('5');
  });
});

// ---------------------------------------------------------------------------
// Signed-out reads/writes touch no account bucket
// ---------------------------------------------------------------------------

describe('signed-out access', () => {
  it('reads nothing when there is no uid', async () => {
    await writePref(PREF_KEYS.defaultBuyIn, UID_A, '20');
    expect(await readPref(PREF_KEYS.defaultBuyIn, undefined)).toBeNull();
  });

  it('writes nothing when there is no uid', async () => {
    await writePref(PREF_KEYS.defaultBuyIn, undefined, '20');
    const all = await AsyncStorage.getAllKeys();
    expect(all).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Resolution — userDoc wins, then namespaced storage, then undefined.
// `0` is a LEGITIMATE stored value meaning "off"; truthiness checks destroy it.
// ---------------------------------------------------------------------------

describe('resolveFloatPref', () => {
  it('prefers the userDoc value over storage', () => {
    expect(resolveFloatPref(50, '20')).toBe(50);
  });

  it('preserves an explicit userDoc 0 (the off switch) over a stored value', () => {
    expect(resolveFloatPref(0, '20')).toBe(0);
  });

  it('preserves an explicit stored "0" (the off switch)', () => {
    expect(resolveFloatPref(undefined, '0')).toBe(0);
  });

  it('falls back to storage when the userDoc lacks the field', () => {
    expect(resolveFloatPref(undefined, '12.5')).toBe(12.5);
  });

  it('returns undefined when neither source has a value', () => {
    expect(resolveFloatPref(undefined, null)).toBeUndefined();
  });

  it('ignores a non-numeric userDoc value', () => {
    expect(resolveFloatPref('20', '5')).toBe(5);
  });

  it('ignores unparseable stored text', () => {
    expect(resolveFloatPref(undefined, 'twenty')).toBeUndefined();
  });

  it('ignores a non-finite userDoc value', () => {
    expect(resolveFloatPref(Number.NaN, null)).toBeUndefined();
  });
});

describe('resolveIntPref', () => {
  it('parses a stored integer', () => {
    expect(resolveIntPref(undefined, '25')).toBe(25);
  });

  it('preserves an explicit stored "0"', () => {
    expect(resolveIntPref(undefined, '0')).toBe(0);
  });

  it('prefers the userDoc value', () => {
    expect(resolveIntPref(100, '25')).toBe(100);
  });

  it('returns undefined when absent', () => {
    expect(resolveIntPref(undefined, null)).toBeUndefined();
  });
});

describe('resolveEnumPref', () => {
  const MODES = ['optimal', 'banker'] as const;

  it('prefers a valid userDoc value', () => {
    expect(resolveEnumPref('banker', 'optimal', MODES)).toBe('banker');
  });

  it('falls back to a valid stored value', () => {
    expect(resolveEnumPref(undefined, 'banker', MODES)).toBe('banker');
  });

  it('rejects a value outside the allowed set', () => {
    expect(resolveEnumPref('greedy', 'greedy', MODES)).toBeUndefined();
  });

  it('returns undefined when absent', () => {
    expect(resolveEnumPref(undefined, null, MODES)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Legacy purge — the shared device-global keys are dropped, not migrated.
// Migrating them would hand account A's value to whoever signs in first,
// which is the reported bug all over again.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Write-through — what makes dropping the legacy keys lossless.
// ---------------------------------------------------------------------------

describe('seedPrefIfAbsent', () => {
  it('caches a doc-resolved value when the account has no local copy', async () => {
    await seedPrefIfAbsent(PREF_KEYS.defaultBuyIn, UID_A, null, 20);
    expect(await readPref(PREF_KEYS.defaultBuyIn, UID_A)).toBe('20');
  });

  it('caches an explicit 0 rather than treating it as nothing to cache', async () => {
    await seedPrefIfAbsent(PREF_KEYS.defaultBuyIn, UID_A, null, 0);
    expect(await readPref(PREF_KEYS.defaultBuyIn, UID_A)).toBe('0');
  });

  it('never clobbers an existing local value', async () => {
    await writePref(PREF_KEYS.defaultBuyIn, UID_A, '7');
    await seedPrefIfAbsent(PREF_KEYS.defaultBuyIn, UID_A, '7', 20);
    expect(await readPref(PREF_KEYS.defaultBuyIn, UID_A)).toBe('7');
  });

  it('writes nothing when there is no value to cache', async () => {
    await seedPrefIfAbsent(PREF_KEYS.defaultBuyIn, UID_A, null, undefined);
    expect(await readPref(PREF_KEYS.defaultBuyIn, UID_A)).toBeNull();
  });

  it('writes nothing when signed out', async () => {
    await seedPrefIfAbsent(PREF_KEYS.defaultBuyIn, undefined, null, 20);
    expect(await AsyncStorage.getAllKeys()).toHaveLength(0);
  });

  it('seeds into the account’s own key, never a shared one', async () => {
    await seedPrefIfAbsent(PREF_KEYS.defaultBuyIn, UID_A, null, 20);
    expect(await AsyncStorage.getItem(PREF_KEYS.defaultBuyIn)).toBeNull();
    expect(await readPref(PREF_KEYS.defaultBuyIn, UID_B)).toBeNull();
  });
});

describe('purgeLegacyPrefKeys', () => {
  it('removes every legacy device-global key', async () => {
    for (const key of LEGACY_PREF_KEYS) {
      await AsyncStorage.setItem(key, '20');
    }
    await purgeLegacyPrefKeys();
    for (const key of LEGACY_PREF_KEYS) {
      expect(await AsyncStorage.getItem(key)).toBeNull();
    }
  });

  it('leaves namespaced per-account keys untouched', async () => {
    await AsyncStorage.setItem(PREF_KEYS.defaultBuyIn, '20');
    await writePref(PREF_KEYS.defaultBuyIn, UID_A, '5');
    await purgeLegacyPrefKeys();
    expect(await readPref(PREF_KEYS.defaultBuyIn, UID_A)).toBe('5');
  });

  it('leaves unrelated device-scoped keys untouched', async () => {
    await AsyncStorage.setItem('review_install_date', '123');
    await AsyncStorage.setItem('cc.intro_seen', '1');
    await purgeLegacyPrefKeys();
    expect(await AsyncStorage.getItem('review_install_date')).toBe('123');
    expect(await AsyncStorage.getItem('cc.intro_seen')).toBe('1');
  });

  it('is idempotent and safe when nothing is stored', async () => {
    await expect(purgeLegacyPrefKeys()).resolves.toBeUndefined();
    await expect(purgeLegacyPrefKeys()).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Unsent-preference markers
// ---------------------------------------------------------------------------

describe('sendPref / unsent markers', () => {
  const BASE = PREF_KEYS.currency;
  const FIELD = 'currency';
  const markerKey = (uid: string) => prefKeyFor(BASE + UNSENT_SUFFIX, uid);

  type Deferred = { promise: Promise<void>; resolve: () => void; reject: (e: unknown) => void };
  function deferred(): Deferred {
    let resolve!: () => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }
  const flush = () => new Promise<void>((r) => setImmediate(r));

  it('exposes one marker base per preference, outside PREF_KEYS', () => {
    expect(UNSENT_PREF_KEY_BASES).toEqual(Object.values(PREF_KEYS).map((b) => b + UNSENT_SUFFIX));
    expect(UNSENT_PREF_KEY_BASES.some((b) => LEGACY_PREF_KEYS.includes(b))).toBe(false);
  });

  it('writes the marker before sending', async () => {
    const d = deferred();
    let markerAtSend: string | null | undefined;
    const send = jest.fn(async () => {
      markerAtSend = await AsyncStorage.getItem(markerKey('u_w'));
      return d.promise;
    });
    await sendPref('u_w', BASE, FIELD, 'EUR', 'EUR', send);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    // The marker must already be stored at the moment send runs, not just afterwards.
    expect(markerAtSend).toMatch(/^v2:[^:]+:EUR$/);
    expect(await readUnsentPref(BASE, 'u_w')).toBe('EUR');
    expect(await readUnsentPref(BASE, 'u_w')).toBe('EUR');
    d.resolve();
  });

  it('ack clears the marker', async () => {
    const send = jest.fn(() => Promise.resolve());
    await sendPref('u_a', BASE, FIELD, 'EUR', 'EUR', send);
    await flush();
    expect(send).toHaveBeenCalledWith('u_a', { currency: 'EUR' });
    expect(await AsyncStorage.getItem(markerKey('u_a'))).toBeNull();
  });

  it('failed send keeps the marker and does not throw', async () => {
    const send = jest.fn(() => Promise.reject(new Error('offline')));
    await expect(sendPref('u_f', BASE, FIELD, 'EUR', 'EUR', send)).resolves.toBeUndefined();
    await flush();
    expect(await readUnsentPref(BASE, 'u_f')).toBe('EUR');
  });

  it('never throws when AsyncStorage itself rejects', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const orig = (AsyncStorage.setItem as jest.Mock).getMockImplementation();
    try {
      (AsyncStorage.setItem as jest.Mock).mockImplementationOnce(() => Promise.reject(new Error('disk')));
      await expect(
        sendPref('u_s', BASE, FIELD, 'EUR', 'EUR', jest.fn(() => Promise.resolve()))
      ).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      if (orig) (AsyncStorage.setItem as jest.Mock).mockImplementation(orig);
    }
  });

  it('ack of an older value keeps the newer marker', async () => {
    const eur = deferred();
    const gbp = deferred();
    await sendPref('u_o', BASE, FIELD, 'EUR', 'EUR', () => eur.promise);
    await sendPref('u_o', BASE, FIELD, 'GBP', 'GBP', () => gbp.promise);
    eur.resolve();
    await flush();
    expect(await readUnsentPref(BASE, 'u_o')).toBe('GBP');
    gbp.resolve();
    await flush();
    expect(await AsyncStorage.getItem(markerKey('u_o'))).toBeNull();
  });

  it('a newer send in the same tick as an ack is not erased', async () => {
    const eur = deferred();
    await sendPref('u_r', BASE, FIELD, 'EUR', 'EUR', () => eur.promise);
    eur.resolve();
    // Same tick: the EUR ack's compare-and-remove is queued; GBP is sent now.
    const gbp = deferred();
    const pending = sendPref('u_r', BASE, FIELD, 'GBP', 'GBP', () => gbp.promise);
    await pending;
    await flush();
    expect(await readUnsentPref(BASE, 'u_r')).toBe('GBP');
    gbp.resolve();
  });

  it('ack clears only its own uid marker', async () => {
    const d1 = deferred();
    const d2 = deferred();
    await sendPref('u1', BASE, FIELD, 'EUR', 'EUR', () => d1.promise);
    await sendPref('u2', BASE, FIELD, 'EUR', 'EUR', () => d2.promise);
    d1.resolve();
    await flush();
    expect(await AsyncStorage.getItem(markerKey('u1'))).toBeNull();
    expect(await readUnsentPref(BASE, 'u2')).toBe('EUR');
    d2.resolve();
  });

  it('repeat send of the same text while pending sends once', async () => {
    const d = deferred();
    const send = jest.fn(() => d.promise);
    await sendPref('u_p', BASE, FIELD, 'EUR', 'EUR', send);
    await sendPref('u_p', BASE, FIELD, 'EUR', 'EUR', send);
    expect(send).toHaveBeenCalledTimes(1);
    d.resolve();
    await flush();
  });

  it('an older send settling does not drop a newer pending entry', async () => {
    const eur = deferred();
    const gbp = deferred();
    const sendGbp = jest.fn(() => gbp.promise);
    await sendPref('u_i', BASE, FIELD, 'EUR', 'EUR', () => eur.promise);
    await sendPref('u_i', BASE, FIELD, 'GBP', 'GBP', sendGbp);
    eur.resolve();
    await flush();
    await sendPref('u_i', BASE, FIELD, 'GBP', 'GBP', sendGbp);
    expect(sendGbp).toHaveBeenCalledTimes(1);
    gbp.resolve();
    await flush();
  });

  it('A, B, A with slow acks: the first A ack keeps the last A marker', async () => {
    const a1 = deferred();
    const b = deferred();
    const a2 = deferred();
    await sendPref('u_m2', BASE, FIELD, 'EUR', 'EUR', () => a1.promise);
    await sendPref('u_m2', BASE, FIELD, 'GBP', 'GBP', () => b.promise);
    await sendPref('u_m2', BASE, FIELD, 'EUR', 'EUR', () => a2.promise);
    a1.resolve();
    await flush();
    expect(await readUnsentPref(BASE, 'u_m2')).toBe('EUR');
    b.resolve();
    await flush();
    expect(await readUnsentPref(BASE, 'u_m2')).toBe('EUR');
    a2.resolve();
    await flush();
    expect(await readUnsentPref(BASE, 'u_m2')).toBeNull();
  });

  it('resend skips when the marker changed', async () => {
    const never = () => new Promise<void>(() => {});
    await sendPref('u_m1', BASE, FIELD, 'EUR', 'EUR', never);
    const m = await readUnsentMarker(BASE, 'u_m1');
    await sendPref('u_m1', BASE, FIELD, 'GBP', 'GBP', never);
    const resend = jest.fn(() => Promise.resolve());
    await resendUnsentPref('u_m1', BASE, FIELD, 'EUR', m!, resend);
    await flush();
    expect(resend).not.toHaveBeenCalled();
    expect(await readUnsentPref(BASE, 'u_m1')).toBe('GBP');
  });

  it('resend sends and clears an unchanged marker without rewriting it', async () => {
    await sendPref('u_rs', BASE, FIELD, 'EUR', 'EUR', () => Promise.reject(new Error('offline')));
    await flush();
    const m = await readUnsentMarker(BASE, 'u_rs');
    expect(m?.text).toBe('EUR');
    const d = deferred();
    const resend = jest.fn(() => d.promise);
    await resendUnsentPref('u_rs', BASE, FIELD, 'EUR', m!, resend);
    await flush();
    expect(resend).toHaveBeenCalledTimes(1);
    expect(resend).toHaveBeenCalledWith('u_rs', { currency: 'EUR' });
    expect(await AsyncStorage.getItem(markerKey('u_rs'))).toBe(m!.raw);
    d.resolve();
    await flush();
    expect(await AsyncStorage.getItem(markerKey('u_rs'))).toBeNull();
  });

  it('resend ack keeps a newer marker', async () => {
    await sendPref('u_rk', BASE, FIELD, 'EUR', 'EUR', () => Promise.reject(new Error('offline')));
    await flush();
    const m = await readUnsentMarker(BASE, 'u_rk');
    const d = deferred();
    await resendUnsentPref('u_rk', BASE, FIELD, 'EUR', m!, () => d.promise);
    await flush();
    await sendPref('u_rk', BASE, FIELD, 'GBP', 'GBP', () => new Promise<void>(() => {}));
    d.resolve();
    await flush();
    expect(await readUnsentPref(BASE, 'u_rk')).toBe('GBP');
  });

  it('repeat resend of the same marker while pending sends once', async () => {
    await sendPref('u_rr', BASE, FIELD, 'EUR', 'EUR', () => Promise.reject(new Error('offline')));
    await flush();
    const m = await readUnsentMarker(BASE, 'u_rr');
    const d = deferred();
    const resend = jest.fn(() => d.promise);
    await resendUnsentPref('u_rr', BASE, FIELD, 'EUR', m!, resend);
    await resendUnsentPref('u_rr', BASE, FIELD, 'EUR', m!, resend);
    await flush();
    expect(resend).toHaveBeenCalledTimes(1);
    d.resolve();
    await flush();
  });

  it('legacy plain marker reads and clears', async () => {
    await AsyncStorage.setItem(markerKey('u_lg'), '2.5');
    const m = await readUnsentMarker(BASE, 'u_lg');
    expect(m).toEqual({ text: '2.5', raw: '2.5' });
    expect(await readUnsentPref(BASE, 'u_lg')).toBe('2.5');
    await resendUnsentPref('u_lg', BASE, FIELD, 2.5, m!, () => Promise.resolve());
    await flush();
    expect(await AsyncStorage.getItem(markerKey('u_lg'))).toBeNull();
  });

  it('a duplicate sendPref resolves only after the first call wrote its marker', async () => {
    const gate = deferred();
    const setItem = AsyncStorage.setItem as jest.Mock;
    const realSet = setItem.getMockImplementation()!;
    setItem.mockImplementationOnce(async (k: string, v: string) => {
      await gate.promise;
      return realSet(k, v);
    });
    const never = () => new Promise<void>(() => {});
    const first = sendPref('u_dup', BASE, FIELD, 'EUR', 'EUR', never);
    let secondDone = false;
    const second = sendPref('u_dup', BASE, FIELD, 'EUR', 'EUR', never).then(() => {
      secondDone = true;
    });
    await flush();
    expect(secondDone).toBe(false);
    gate.resolve();
    await Promise.all([first, second]);
    expect(secondDone).toBe(true);
    expect(await readUnsentPref(BASE, 'u_dup')).toBe('EUR');
  });

  it('a load re-send does not take the slot of a newer pending pick', async () => {
    await AsyncStorage.setItem(markerKey('u_ts'), 'v2:1.1:EUR');
    const m = await readUnsentMarker(BASE, 'u_ts');
    const resend = jest.fn(() => new Promise<void>(() => {}));
    const sends: unknown[] = [];
    const send = jest.fn((_uid: string, patch: Record<string, unknown>) => {
      sends.push(patch);
      return new Promise<void>(() => {});
    });
    // The load's re-send is queued first; the user's GBP pick starts before its check runs.
    const r = resendUnsentPref('u_ts', BASE, FIELD, 'EUR', m!, resend);
    const g = sendPref('u_ts', BASE, FIELD, 'GBP', 'GBP', send);
    await Promise.all([r, g]);
    await flush();
    expect(resend).not.toHaveBeenCalled();
    // The user then picks EUR again: it must be sent and become the marker, not be deduped.
    await sendPref('u_ts', BASE, FIELD, 'EUR', 'EUR', send);
    await flush();
    expect(sends).toEqual([{ currency: 'GBP' }, { currency: 'EUR' }]);
    expect(await readUnsentPref(BASE, 'u_ts')).toBe('EUR');
  });

  it('a first permission-denied keeps the marker (the token can still be propagating after signup)', async () => {
    await sendPref('u_pd1', BASE, FIELD, 'EUR', 'EUR', () => Promise.reject({ code: 'permission-denied' }));
    await flush();
    await flush();
    expect(await readUnsentPref(BASE, 'u_pd1')).toBe('EUR');
  });

  it('a second permission-denied for the same marker clears it', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const refuse = () => Promise.reject({ code: 'permission-denied' });
    await sendPref('u_pd', BASE, FIELD, 'EUR', 'EUR', refuse);
    await flush();
    await flush();
    const m = await readUnsentMarker(BASE, 'u_pd');
    await resendUnsentPref('u_pd', BASE, FIELD, 'EUR', m!, refuse);
    await flush();
    await flush();
    expect(await readUnsentMarker(BASE, 'u_pd')).toBeNull();
    warn.mockRestore();
  });

  it('a re-send that succeeds after a first permission-denied clears the marker normally', async () => {
    await sendPref('u_pdok', BASE, FIELD, 'EUR', 'EUR', () => Promise.reject({ code: 'permission-denied' }));
    await flush();
    await flush();
    const m = await readUnsentMarker(BASE, 'u_pdok');
    const ok = jest.fn(() => Promise.resolve());
    await resendUnsentPref('u_pdok', BASE, FIELD, 'EUR', m!, ok);
    await flush();
    await flush();
    expect(ok).toHaveBeenCalledWith('u_pdok', { currency: 'EUR' });
    expect(await readUnsentMarker(BASE, 'u_pdok')).toBeNull();
  });

  it('a send rejected with invalid-argument clears its marker at once', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await sendPref('u_ia', BASE, FIELD, 'EUR', 'EUR', () => Promise.reject({ code: 'invalid-argument' }));
    await flush();
    await flush();
    expect(await readUnsentMarker(BASE, 'u_ia')).toBeNull();
    warn.mockRestore();
  });

  it('a send rejected as unavailable keeps its marker', async () => {
    await sendPref('u_un', BASE, FIELD, 'EUR', 'EUR', () => Promise.reject({ code: 'unavailable' }));
    await flush();
    await flush();
    expect(await readUnsentPref(BASE, 'u_un')).toBe('EUR');
  });

  it('dropUnsentMarker removes the marker it was given', async () => {
    await AsyncStorage.setItem(markerKey('u_dr'), 'v2:1.1:banana');
    const m = await readUnsentMarker(BASE, 'u_dr');
    await dropUnsentMarker('u_dr', BASE, m!);
    expect(await AsyncStorage.getItem(markerKey('u_dr'))).toBeNull();
  });

  it('dropUnsentMarker leaves a newer marker alone', async () => {
    await AsyncStorage.setItem(markerKey('u_dn'), 'v2:1.1:banana');
    const m = await readUnsentMarker(BASE, 'u_dn');
    await sendPref('u_dn', BASE, FIELD, 'GBP', 'GBP', () => new Promise<void>(() => {}));
    await dropUnsentMarker('u_dn', BASE, m!);
    expect(await readUnsentPref(BASE, 'u_dn')).toBe('GBP');
  });

  it('marker text containing a colon round-trips', async () => {
    await sendPref('u_cl', BASE, FIELD, 'a:b', 'a:b', () => new Promise<void>(() => {}));
    expect(await readUnsentPref(BASE, 'u_cl')).toBe('a:b');
  });
});
