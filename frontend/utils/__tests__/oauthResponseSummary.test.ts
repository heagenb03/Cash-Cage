import { summarizeOAuthResponse } from '@/utils/oauthResponseSummary';

describe('summarizeOAuthResponse', () => {
  it('returns null for success', () => {
    expect(summarizeOAuthResponse({ type: 'success', params: { id_token: 'secret' } })).toBeNull();
  });

  it('summarizes an error without token values', () => {
    const result = summarizeOAuthResponse({
      type: 'error',
      errorCode: 'x',
      error: { code: 'ERR_X', message: 'boom' },
      params: { id_token: 'secret', state: 's' },
    });
    expect(result).toEqual({
      type: 'error',
      errorCode: 'x',
      error: { code: 'ERR_X', message: 'boom' },
      paramKeys: ['id_token', 'state'],
    });
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('tolerates missing error and params', () => {
    expect(summarizeOAuthResponse({ type: 'error' })).toEqual({
      type: 'error',
      errorCode: null,
      error: null,
      paramKeys: [],
    });
  });

  it('summarizes dismiss', () => {
    expect(summarizeOAuthResponse({ type: 'dismiss' })).toEqual({
      type: 'dismiss',
      errorCode: null,
      error: null,
      paramKeys: [],
    });
  });
});
