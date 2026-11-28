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

/** true/false is the answer; null means the lookup itself failed. */
export async function lookupProEntitlement(
  appUserId: string,
  secretKey: string,
  now: Date,
  fetchFn: typeof fetch = fetch,
): Promise<boolean | null> {
  try {
    const res = await fetchFn(
      `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`,
      {headers: {Authorization: `Bearer ${secretKey}`}},
    );
    if (!res.ok) return null;
    const body = (await res.json()) as {subscriber?: unknown} | null;
    const subscriber = body?.subscriber;
    if (typeof subscriber !== 'object' || subscriber === null) return null;
    return isEntitlementActive(subscriber, 'pro', now);
  } catch {
    return null;
  }
}
