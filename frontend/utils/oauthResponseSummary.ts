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

export function summarizeOAuthResponse(response: {
  type: string;
  errorCode?: string | null;
  error?: { code?: string; message?: string } | null;
  params?: Record<string, string>;
}): OAuthResponseSummary | null {
  if (response.type === 'success') return null;
  return {
    type: response.type,
    errorCode: response.errorCode ?? null,
    error: response.error
      ? { code: response.error.code ?? null, message: response.error.message ?? null }
      : null,
    paramKeys: Object.keys(response.params ?? {}).sort(),
  };
}
