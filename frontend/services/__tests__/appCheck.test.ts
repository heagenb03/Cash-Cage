import type { AppAttestNative } from '@/modules/app-attest';
import {
  chooseProvider,
  createAppCheckTokenSource,
  type TokenSourceDeps,
} from '@/services/appCheck';
import type { AppCheckFailure } from '@/services/appCheckFailures';

jest.mock('@/modules/app-attest', () => ({ AppAttest: null }));
jest.mock('firebase/app-check', () => ({
  CustomProvider: jest.fn(),
  initializeAppCheck: jest.fn(),
  getToken: jest.fn(),
}));

const b64 = (s: string): string => Buffer.from(s).toString('base64');
const CHALLENGE = b64('challenge-bytes');
const ARTIFACT = b64('artifact-bytes');
const TOKEN = 'eyJraWQiOiJ4In0.SECRET-PAYLOAD.SECRET-SIG';
const IOS_APP = '1:174064701058:ios:213ef8a19540f24b112e9b';
const ANDROID_APP = '1:174064701058:android:90dba995388ff1ab112e9b';

type Json = Record<string, unknown>;
type Route = (body: Json) => { status: number; json?: Json } | Promise<never> | 'hang';

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    getItem: jest.fn(async (k: string) => map.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => {
      map.set(k, v);
    }),
    removeItem: jest.fn(async (k: string) => {
      map.delete(k);
    }),
  };
}

function fakeAttest(over: Partial<AppAttestNative> = {}): jest.Mocked<AppAttestNative> {
  return {
    isSupported: true,
    generateKeyAsync: jest.fn(async () => 'key-1'),
    attestKeyAsync: jest.fn(async () => 'attestation-stmt'),
    generateAssertionAsync: jest.fn(async () => 'assertion-blob'),
    ...over,
  } as jest.Mocked<AppAttestNative>;
}

const okChallenge: Route = () => ({ status: 200, json: { challenge: CHALLENGE, ttl: '60s' } });
const okAttestation: Route = () => ({
  status: 200,
  json: { artifact: ARTIFACT, appCheckToken: { token: TOKEN, ttl: '3600s' } },
});
const okToken: Route = () => ({ status: 200, json: { token: TOKEN, ttl: '3600s' } });

function fakeFetch(routes: Partial<Record<string, Route>>) {
  return jest.fn(async (url: string, init: { body: string }) => {
    const method = String(url).split(':').pop() as string;
    const route = routes[method];
    if (!route) throw new Error(`unrouted ${method}`);
    const r = route(JSON.parse(init.body) as Json);
    if (r === 'hang') return new Promise(() => undefined);
    const res = await r;
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      text: async () => JSON.stringify(res.json ?? {}),
    };
  });
}

function setup(over: Partial<TokenSourceDeps> & { routes?: Partial<Record<string, Route>> } = {}) {
  const clock = { t: 1_000_000 };
  const storage = fakeStorage();
  const attest = fakeAttest();
  const record = jest.fn<void, [AppCheckFailure]>();
  const fetchMock = fakeFetch(
    over.routes ?? {
      generateAppAttestChallenge: okChallenge,
      exchangeAppAttestAttestation: okAttestation,
      exchangeAppAttestAssertion: okToken,
      exchangeDebugToken: okToken,
    },
  );
  const deps: TokenSourceDeps = {
    mode: 'appattest',
    platform: 'ios',
    attest,
    storage,
    fetch: fetchMock as unknown as typeof fetch,
    now: () => clock.t,
    record,
    ...over,
  };
  delete (deps as Partial<{ routes: unknown }>).routes;
  return { clock, storage, attest, record, fetchMock, source: createAppCheckTokenSource(deps) };
}

function bodyOf(fetchMock: jest.Mock, method: string): Json {
  const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith(`:${method}`));
  return JSON.parse((call as [string, { body: string }])[1].body) as Json;
}

describe('createAppCheckTokenSource', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('first run attests and stores key + artifact', async () => {
    const { source, storage, attest, fetchMock, clock } = setup();
    const out = await source();
    expect(attest.generateKeyAsync).toHaveBeenCalledTimes(1);
    expect(attest.attestKeyAsync).toHaveBeenCalledWith('key-1', CHALLENGE);
    expect(bodyOf(fetchMock, 'exchangeAppAttestAttestation')).toEqual({
      attestationStatement: 'attestation-stmt',
      challenge: CHALLENGE,
      keyId: 'key-1',
    });
    expect(storage.map.get('appcheck:attestKeyId')).toBe('key-1');
    expect(storage.map.get('appcheck:attestArtifact')).toBe(ARTIFACT);
    expect(out).toEqual({ token: TOKEN, expireTimeMillis: clock.t + 3_600_000 });
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toBe(
      `https://firebaseappcheck.googleapis.com/v1/projects/cashcage-app/apps/${IOS_APP}:generateAppAttestChallenge`,
    );
  });

  it('later run asserts over artifact||challenge', async () => {
    const { source, storage, attest, fetchMock } = setup();
    storage.map.set('appcheck:attestKeyId', 'key-1');
    storage.map.set('appcheck:attestArtifact', ARTIFACT);
    await source();
    const expected = Buffer.concat([
      Buffer.from(ARTIFACT, 'base64'),
      Buffer.from(CHALLENGE, 'base64'),
    ]).toString('base64');
    expect(attest.generateAssertionAsync).toHaveBeenCalledWith('key-1', expected);
    expect(attest.generateKeyAsync).not.toHaveBeenCalled();
    expect(bodyOf(fetchMock, 'exchangeAppAttestAssertion')).toEqual({
      artifact: ARTIFACT,
      assertion: 'assertion-blob',
      challenge: CHALLENGE,
    });
  });

  it('assertion rejection re-attests once, then a second 403 records a rejection', async () => {
    const { source, storage, attest, record, clock } = setup({
      routes: {
        generateAppAttestChallenge: okChallenge,
        exchangeAppAttestAssertion: () => ({ status: 403 }),
        exchangeAppAttestAttestation: () => ({ status: 403 }),
      },
    });
    storage.map.set('appcheck:attestKeyId', 'key-1');
    storage.map.set('appcheck:attestArtifact', ARTIFACT);
    await expect(source()).rejects.toThrow();
    expect(storage.removeItem).toHaveBeenCalledWith('appcheck:attestKeyId');
    expect(storage.removeItem).toHaveBeenCalledWith('appcheck:attestArtifact');
    expect(attest.generateKeyAsync).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith({
      stage: 'exchange',
      code: 'http_403',
      class: 'rejection',
      failedAt: clock.t,
    });
  });

  it('challenge-stage 403 on the assertion path keeps both keys and does not re-attest', async () => {
    const { source, storage, attest } = setup({
      routes: { generateAppAttestChallenge: () => ({ status: 403 }) },
    });
    storage.map.set('appcheck:attestKeyId', 'key-1');
    storage.map.set('appcheck:attestArtifact', ARTIFACT);
    await expect(source()).rejects.toThrow();
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(storage.map.get('appcheck:attestKeyId')).toBe('key-1');
    expect(storage.map.get('appcheck:attestArtifact')).toBe(ARTIFACT);
    expect(attest.generateKeyAsync).not.toHaveBeenCalled();
  });

  it('a native rejection after the deadline keeps the keys and mints no key', async () => {
    jest.useFakeTimers();
    const { source, storage, attest, record } = setup();
    storage.map.set('appcheck:attestKeyId', 'key-1');
    storage.map.set('appcheck:attestArtifact', ARTIFACT);
    let rejectLate: (e: unknown) => void = () => undefined;
    attest.generateAssertionAsync.mockImplementation(
      () => new Promise<string>((_, rej) => (rejectLate = rej)),
    );
    const settled = source().then(
      () => 'ok',
      () => 'rejected',
    );
    await jest.advanceTimersByTimeAsync(10_000);
    expect(await settled).toBe('rejected');
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ stage: 'timeout' }));
    rejectLate(Object.assign(new Error('bad'), { code: 'ERR_APP_ATTEST_INVALID_KEY' }));
    await jest.advanceTimersByTimeAsync(0);
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(storage.map.get('appcheck:attestKeyId')).toBe('key-1');
    expect(storage.map.get('appcheck:attestArtifact')).toBe(ARTIFACT);
    expect(attest.generateKeyAsync).not.toHaveBeenCalled();
  });

  it('offline first launch fetches the challenge before minting a key', async () => {
    const { source, attest } = setup({
      routes: { generateAppAttestChallenge: () => ({ status: 503 }) },
    });
    await expect(source()).rejects.toThrow();
    expect(attest.generateKeyAsync).not.toHaveBeenCalled();
  });

  it('offline keeps the key and records a network failure', async () => {
    const { source, storage, attest, record } = setup();
    storage.map.set('appcheck:attestKeyId', 'key-1');
    storage.map.set('appcheck:attestArtifact', ARTIFACT);
    const offline = jest.fn(async () => {
      throw new TypeError('Network request failed');
    });
    const s = createAppCheckTokenSource({
      mode: 'appattest',
      platform: 'ios',
      attest,
      storage,
      fetch: offline as unknown as typeof fetch,
      now: () => 5,
      record,
    });
    await expect(s()).rejects.toThrow();
    expect(storage.map.get('appcheck:attestKeyId')).toBe('key-1');
    expect(storage.map.get('appcheck:attestArtifact')).toBe(ARTIFACT);
    expect(attest.generateKeyAsync).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'network', class: 'network' }),
    );
  });

  it('Apple server unavailable keeps the key', async () => {
    const { source, storage, attest, record } = setup();
    storage.map.set('appcheck:attestKeyId', 'key-1');
    storage.map.set('appcheck:attestArtifact', ARTIFACT);
    attest.generateAssertionAsync.mockRejectedValue(
      Object.assign(new Error('down'), { code: 'ERR_APP_ATTEST_SERVER_UNAVAILABLE' }),
    );
    await expect(source()).rejects.toThrow();
    expect(storage.map.get('appcheck:attestKeyId')).toBe('key-1');
    expect(attest.generateKeyAsync).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        stage: 'assert',
        code: 'ERR_APP_ATTEST_SERVER_UNAVAILABLE',
        class: 'network',
      }),
    );
  });

  it('HTTP 429 and 5xx are network, other statuses are rejections', async () => {
    for (const [status, cls] of [
      [429, 'network'],
      [503, 'network'],
      [400, 'rejection'],
    ] as const) {
      const { source, record } = setup({
        routes: { generateAppAttestChallenge: () => ({ status }) },
      });
      await expect(source()).rejects.toThrow();
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'challenge', code: `http_${status}`, class: cls }),
      );
    }
  });

  it('deadline then cooldown with doubling and reset on success', async () => {
    jest.useFakeTimers();
    let mode: 'hang' | 'ok' = 'hang';
    const hang: Route = () => (mode === 'hang' ? 'hang' : okChallenge({}));
    const { source, storage, record, fetchMock, clock } = setup({
      routes: {
        generateAppAttestChallenge: hang,
        exchangeAppAttestAssertion: okToken,
      },
    });
    storage.map.set('appcheck:attestKeyId', 'key-1');
    storage.map.set('appcheck:attestArtifact', ARTIFACT);

    const fail = async (): Promise<void> => {
      const p = source();
      const settled = p.then(
        () => 'ok',
        () => 'rejected',
      );
      clock.t += 10_000; // the failure is stamped when the deadline timer fires
      await jest.advanceTimersByTimeAsync(10_000);
      expect(await settled).toBe('rejected');
    };

    await fail();
    const failedAt1 = clock.t;
    expect(record).toHaveBeenLastCalledWith(
      expect.objectContaining({ stage: 'timeout', class: 'network' }),
    );
    expect(storage.map.get('appcheck:attestKeyId')).toBe('key-1');
    expect(record).toHaveBeenCalledTimes(1);

    // Inside the cooldown: fast reject, no fetch, no record.
    clock.t = failedAt1 + 1;
    const calls = fetchMock.mock.calls.length;
    await expect(source()).rejects.toThrow();
    expect(fetchMock.mock.calls.length).toBe(calls);
    expect(record).toHaveBeenCalledTimes(1);

    // After 60 s it tries again; the second failure doubles the cooldown.
    clock.t = failedAt1 + 60_000;
    await fail();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(calls);
    expect(record).toHaveBeenCalledTimes(2);
    const failedAt2 = clock.t;
    clock.t = failedAt2 + 119_999;
    const calls2 = fetchMock.mock.calls.length;
    await expect(source()).rejects.toThrow();
    expect(fetchMock.mock.calls.length).toBe(calls2);
    expect(record).toHaveBeenCalledTimes(2);

    // After 120 s it succeeds, which resets the backoff to 60 s.
    clock.t = failedAt2 + 120_000;
    mode = 'ok';
    await expect(source()).resolves.toEqual(expect.objectContaining({ token: TOKEN }));
    mode = 'hang';
    await fail();
    const failedAt3 = clock.t;
    clock.t = failedAt3 + 59_999;
    const calls3 = fetchMock.mock.calls.length;
    await expect(source()).rejects.toThrow();
    expect(fetchMock.mock.calls.length).toBe(calls3);
    clock.t = failedAt3 + 60_000;
    mode = 'ok';
    await expect(source()).resolves.toBeDefined();
  });

  it('unsupported records once and throws every call', async () => {
    const { source, record } = setup({ attest: null });
    await expect(source()).rejects.toThrow();
    await expect(source()).rejects.toThrow();
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ stage: 'unsupported', class: 'rejection' }),
    );
  });

  it('isSupported false is unsupported too', async () => {
    const { source, record } = setup({ attest: fakeAttest({ isSupported: false }) });
    await expect(source()).rejects.toThrow();
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('debug mode posts exchangeDebugToken for the platform app id, no AppAttest calls', async () => {
    const { source, attest, fetchMock } = setup({
      mode: 'debug',
      platform: 'android',
      debugToken: 'dbg-uuid',
    });
    const out = await source();
    expect(out.token).toBe(TOKEN);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      `https://firebaseappcheck.googleapis.com/v1/projects/cashcage-app/apps/${ANDROID_APP}:exchangeDebugToken`,
    );
    expect(bodyOf(fetchMock, 'exchangeDebugToken')).toEqual({ debugToken: 'dbg-uuid' });
    expect(attest.generateKeyAsync).not.toHaveBeenCalled();
    expect(attest.generateAssertionAsync).not.toHaveBeenCalled();
  });

  it('never logs the raw token', async () => {
    const log = console.log as jest.Mock;
    const warn = console.warn as jest.Mock;
    const ok = setup();
    await ok.source();
    const bad = setup({ routes: { generateAppAttestChallenge: () => ({ status: 403 }) } });
    await expect(bad.source()).rejects.toThrow();
    const logged = JSON.stringify([...log.mock.calls, ...warn.mock.calls]);
    expect(logged).not.toContain('SECRET');
    expect(logged).not.toContain(TOKEN);
    expect(warn).toHaveBeenCalled();
  });
});

describe('chooseProvider', () => {
  const base = { dev: false, attestLinked: true };
  it.each([
    [{ ...base, os: 'ios' }, 'appattest'],
    [{ ...base, os: 'ios', attestLinked: false }, 'appattest'],
    [{ ...base, os: 'ios', dev: true, providerVar: 'appattest' }, 'appattest'],
    [{ ...base, os: 'ios', dev: true, debugToken: 'tok' }, 'debug'],
    [{ ...base, os: 'ios', dev: true }, 'none'],
    [{ ...base, os: 'android', dev: true, debugToken: 'tok' }, 'debug'],
    [{ ...base, os: 'android' }, 'none'],
    [{ ...base, os: 'web', dev: true, debugToken: 'tok' }, 'none'],
    [{ ...base, os: 'web' }, 'none'],
  ])('%j -> %s', (env, expected) => {
    expect(chooseProvider(env)).toBe(expected);
  });
});
