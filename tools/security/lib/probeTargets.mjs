// Safety rules for deleting the 2026-11-17..19 probe accounts. Pure: no Firebase here.

export const WINDOW = Object.freeze({
  start: Date.parse('2026-11-17T00:00:00Z'),
  end: Date.parse('2026-11-20T00:00:00Z'),
});

const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** `ab***@domain.com`: never print a full email. */
export function maskEmail(email) {
  const [local = '', domain = ''] = String(email ?? '').split('@');
  return `${local.slice(0, 2)}***@${domain}`;
}

/**
 * Whether one Auth account may be deleted. Every rule must hold, checked in order.
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function checkTarget(user, protectedEmails) {
  const ids = user.providerIds ?? [];
  if (ids.length !== 1 || ids[0] !== 'password') return { ok: false, reason: 'not-password-only' };
  if (user.emailVerified) return { ok: false, reason: 'verified' };
  if (!(user.createdMs >= WINDOW.start && user.createdMs < WINDOW.end)) {
    return { ok: false, reason: 'outside-window' };
  }
  if (user.lastSignInMs != null && utcDay(user.lastSignInMs) !== utcDay(user.createdMs)) {
    return { ok: false, reason: 'used-after-day-one' };
  }
  if (protectedEmails.has(String(user.email ?? '').toLowerCase())) return { ok: false, reason: 'protected' };
  return { ok: true };
}

/** Write only when every target passed and the caller stated the exact count. Dry run always allowed. */
export function planRun(results, expect, write) {
  if (!write) return { allowed: true };
  const bad = results.filter((r) => !r.ok).length;
  if (bad > 0) return { allowed: false, why: `${bad} target(s) failed a safety rule` };
  if (expect == null) return { allowed: false, why: '--write needs --expect <count>' };
  if (expect !== results.length) {
    return { allowed: false, why: `--expect ${expect} does not match ${results.length} targets` };
  }
  return { allowed: true };
}

/** Refusal reasons no override may lift: the account is a protected one, or signs in with Google/Apple. */
export const NEVER_OVERRIDE = Object.freeze(['protected', 'not-password-only']);

/**
 * Heagen-approved exceptions: each named uid must be a refused target. A name that matches no
 * refused target (typo, or an account that already passed) is reported in `unknown`; a name whose
 * refusal is in NEVER_OVERRIDE stays refused and is reported in `forbidden`. Either makes the
 * caller refuse to write.
 */
export function applyOverrides(results, allowUids) {
  const allow = new Set(allowUids);
  const refused = new Set(results.filter((r) => !r.ok).map((r) => r.uid));
  const unknown = [...allow].filter((u) => !refused.has(u));
  const forbidden = results
    .filter((r) => !r.ok && allow.has(r.uid) && NEVER_OVERRIDE.includes(r.reason))
    .map((r) => r.uid);
  const out = results.map((r) =>
    !r.ok && allow.has(r.uid) && !NEVER_OVERRIDE.includes(r.reason) ? { ...r, ok: true, overridden: true } : r,
  );
  return { results: out, unknown, forbidden };
}
