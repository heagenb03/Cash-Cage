/**
 * RevenueCat v1 entitlement parsing. The v1 subscriber payload has no
 * `entitlements.active` key: each entitlement carries `expires_date` (null or
 * absent for lifetime) and an optional `grace_period_expires_date`.
 */

function isFuture(value: unknown, now: Date): boolean {
  if (typeof value !== 'string') return false;
  const ms = Date.parse(value);
  return !Number.isNaN(ms) && ms > now.getTime();
}

export function isEntitlementActive(
  subscriber: unknown,
  entitlementId: string,
  now: Date,
): boolean {
  if (typeof subscriber !== 'object' || subscriber === null) return false;
  const entitlements = (subscriber as {entitlements?: unknown}).entitlements;
  if (typeof entitlements !== 'object' || entitlements === null) return false;
  const entry = (entitlements as Record<string, unknown>)[entitlementId];
  if (typeof entry !== 'object' || entry === null) return false;
  const {expires_date: expires, grace_period_expires_date: grace} = entry as {
    expires_date?: unknown;
    grace_period_expires_date?: unknown;
  };
  if (expires === null || expires === undefined) return true;
  return isFuture(expires, now) || isFuture(grace, now);
}

/** Firebase uids are 28 chars; anything outside this shape is never a user doc id. */
export function isValidAppUserId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
}

export interface EntitlementLookup {
  active: boolean | null;
  status: number | null;
  error?: unknown;
}

/** active: true/false is the answer; null means the lookup itself failed. */
export async function lookupProEntitlementDetailed(
  appUserId: string,
  secretKey: string,
  now: Date,
  fetchFn: typeof fetch = fetch,
): Promise<EntitlementLookup> {
  let status: number | null = null;
  try {
    const res = await fetchFn(
      `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`,
      {headers: {Authorization: `Bearer ${secretKey}`}},
    );
    status = res.status;
    if (!res.ok) return {active: null, status};
    const body = (await res.json()) as {subscriber?: unknown} | null;
    const subscriber = body?.subscriber;
    if (typeof subscriber !== 'object' || subscriber === null) return {active: null, status};
    return {active: isEntitlementActive(subscriber, 'pro', now), status};
  } catch (error) {
    return {active: null, status, error};
  }
}

/** true/false is the answer; null means the lookup itself failed. */
export async function lookupProEntitlement(
  appUserId: string,
  secretKey: string,
  now: Date,
  fetchFn: typeof fetch = fetch,
): Promise<boolean | null> {
  return (await lookupProEntitlementDetailed(appUserId, secretKey, now, fetchFn)).active;
}

export type WebhookIdCheck =
  | {ok: true; id: string}
  | {ok: false; status: 400 | 200; body: Record<string, string>; warn: string};

export function checkWebhookAppUserId(appUserId: unknown): WebhookIdCheck {
  if (!appUserId) {
    return {
      ok: false,
      status: 400,
      body: {error: 'Missing app_user_id'},
      warn: 'revenuecatWebhook: missing app_user_id in event',
    };
  }
  if (!isValidAppUserId(appUserId)) {
    return {
      ok: false,
      status: 200,
      body: {ignored: 'malformed app_user_id'},
      warn: 'revenuecatWebhook: rejected malformed app_user_id',
    };
  }
  return {ok: true, id: appUserId};
}
