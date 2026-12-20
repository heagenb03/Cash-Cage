/**
 * A loggable summary of an expo-auth-session response that didn't succeed (bug-776).
 * It keeps the names of the returned params, never their values, and never reads `url`, so no
 * token reaches the log.
 */
export type OAuthResponseSummary = {
  type: string;
  errorCode: string | null;
  error: { code: string | null; message: string | null } | null;
  paramKeys: string[];
};

type OAuthResultLike = {
  type: string;
  errorCode?: string | null;
  error?: { code?: string; message?: string } | null;
  params?: Record<string, string>;
};

/** The response the hook's effect sees (after the code exchange). Success logs nothing. */
export function summarizeOAuthResponse(response: OAuthResultLike): OAuthResponseSummary | null {
  if (response.type === 'success') return null;
  return summarize(response);
}

/**
 * What promptAsync() resolves with, before the library's code-for-token exchange. Logged for
 * every type: a success here with no later effect log means the exchange never completed.
 */
export function summarizePromptResult(
  result: OAuthResultLike | null | undefined,
): OAuthResponseSummary {
  return summarize(result ?? { type: 'none' });
}

function summarize(response: OAuthResultLike): OAuthResponseSummary {
  return {
    type: response.type,
    errorCode: response.errorCode ?? null,
    error: response.error
      ? { code: response.error.code ?? null, message: response.error.message ?? null }
      : null,
    paramKeys: Object.keys(response.params ?? {}).sort(),
  };
}
