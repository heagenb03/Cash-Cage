/**
 * RevenueCat v1 entitlement parsing. The v1 subscriber payload has no
 * `entitlements.active` key: each entitlement carries `expires_date` (null or
 * absent for lifetime) and an optional `grace_period_expires_date`.
 */

import {timingSafeEqual} from 'crypto';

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

export type WebhookPreflight =
  | {ok: true; id: string; eventType: string}
  | {ok: false; status: number; body: {error: string} | Record<string, string>; warn?: string};

/** Constant-time compare of the raw header value with the token (byte-wise). */
function tokenMatches(header: string, token: string): boolean {
  const a = Buffer.from(header);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Every decision the webhook makes before touching RevenueCat or Firestore, in
 * the handler's order: token (401), event present (400), app_user_id.
 */
export function webhookPreflight(
  authHeader: string | undefined,
  expectedToken: string | undefined,
  body: unknown,
): WebhookPreflight {
  if (!expectedToken || !authHeader || !tokenMatches(authHeader, expectedToken)) {
    return {
      ok: false,
      status: 401,
      body: {error: 'Unauthorized'},
      warn: 'revenuecatWebhook: unauthorized request',
    };
  }
  const event = (body as {event?: {app_user_id?: unknown; type?: unknown}} | null | undefined)?.event;
  if (!event) {
    return {ok: false, status: 400, body: {error: 'Missing event payload'}};
  }
  const check = checkWebhookAppUserId(event.app_user_id);
  if (!check.ok) {
    return {ok: false, status: check.status, body: check.body, warn: check.warn};
  }
  return {ok: true, id: check.id, eventType: (event.type as string | undefined) ?? ''};
}

/** RevenueCat dashboard "Send test event" carries type TEST and a throwaway app_user_id. */
export function isWebhookTestEvent(eventType: string): boolean {
  return eventType === 'TEST';
}

/** True for Firestore's NOT_FOUND (gRPC code 5, or the string form 'not-found'). */
export function isFirestoreNotFound(err: unknown): boolean {
  const code = (err as {code?: unknown} | null | undefined)?.code;
  return code === 5 || code === 'not-found';
}
