import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

type Resp = { type: string; params: Record<string, string>; error?: unknown } | null;
let mockResponse: Resp = null;
const mockPromptAsync = jest.fn();

jest.mock('expo-web-browser', () => ({ maybeCompleteAuthSession: jest.fn() }));
jest.mock('expo-auth-session/providers/google', () => ({
  useIdTokenAuthRequest: () => [{}, mockResponse, mockPromptAsync],
}));
jest.mock('expo-apple-authentication', () => ({
  signInAsync: jest.fn(),
  AppleAuthenticationScope: { EMAIL: 1 },
}));
jest.mock('@/utils/oauthResponseSummary', () => {
  const actual = jest.requireActual('@/utils/oauthResponseSummary');
  return { ...actual, summarizeOAuthResponse: jest.fn(actual.summarizeOAuthResponse) };
});

import { OAUTH_CANCELLED, useOAuthPrompt, type OAuthPrompt } from '@/hooks/useOAuthPrompt';
import { summarizeOAuthResponse } from '@/utils/oauthResponseSummary';

let prompt!: OAuthPrompt;
function Probe() {
  prompt = useOAuthPrompt();
  return null;
}

let logSpy: jest.SpyInstance;
let warnSpy: jest.SpyInstance;

beforeEach(() => {
  mockResponse = null;
  mockPromptAsync.mockReset();
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

/** Starts promptGoogle, lets promptAsync resolve with `promptResult`, then delivers `response`. */
async function runGoogle(promptResult: unknown, response: Resp) {
  mockPromptAsync.mockResolvedValue(promptResult);
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Probe />);
  });
  const pending = prompt.promptGoogle();
  const settled = pending.then(
    (v) => ({ ok: true as const, v }),
    (e) => ({ ok: false as const, e }),
  );
  await act(async () => {
    await Promise.resolve();
  });
  mockResponse = response;
  await act(async () => {
    r.update(<Probe />);
  });
  return settled;
}

const lines = (tag: string) =>
  logSpy.mock.calls.filter((c) => typeof c[0] === 'string' && c[0].startsWith(tag));

describe('useOAuthPrompt Google bug-776 logging', () => {
  it('resolves a success and logs only the promptAsync result', async () => {
    const out = await runGoogle(
      { type: 'success', params: { code: 'c1' } },
      { type: 'success', params: { id_token: 'tok' } },
    );
    expect(out).toEqual({ ok: true, v: 'tok' });
    expect(lines('[bug-776] Google promptAsync result')).toHaveLength(1);
    expect(lines('[bug-776] Google auth response')).toHaveLength(0);
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain('tok');
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain('c1');
  });

  it('logs the auth response on error and still rejects', async () => {
    const out = await runGoogle({ type: 'error', params: {} }, { type: 'error', params: {} });
    expect(out.ok).toBe(false);
    expect((out as { e: Error }).e.message).toBe('Google sign-in failed.');
    expect(lines('[bug-776] Google auth response')).toHaveLength(1);
  });

  it('logs with console.log, never console.warn (no LogBox toast)', async () => {
    await runGoogle({ type: 'dismiss', params: {} }, { type: 'dismiss', params: {} });
    expect(warnSpy.mock.calls.filter((c) => String(c[0]).startsWith('[bug-776]'))).toHaveLength(0);
  });

  it('still settles the sign-in when the summary throws', async () => {
    (summarizeOAuthResponse as jest.Mock).mockImplementationOnce(() => {
      throw new Error('boom');
    });
    const out = await runGoogle({ type: 'dismiss', params: {} }, { type: 'dismiss', params: {} });
    expect(out).toEqual({ ok: false, e: OAUTH_CANCELLED });
  });
});
