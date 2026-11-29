import { UsageError } from './lock.mjs';

/** Marks a field for deletion; the admin layer maps it to FieldValue.delete(). */
export const DELETE = Symbol('DELETE');

const DAY_MS = 86400000;
export const TIER_STATES = ['free', 'trial', 'trial-expired', 'pro', 'lapsed'];

/**
 * User-doc fields for one account state. Mirrors AuthContext: paidPro = tier === 'pro';
 * isTrialing = !paidPro && trialEndsAt > now; lapsed = !paidPro && !!proSince.
 */
export function tierFields(state, { now, days, existingProSince = null }) {
  const ago = new Date(now.getTime() - DAY_MS);
  switch (state) {
    case 'free':
      return { tier: 'free', trialEndsAt: DELETE, proSince: DELETE };
    case 'trial':
      if (!Number.isInteger(days) || days < 1 || days > 3650) {
        throw new UsageError(`tier trial needs a whole number of days from 1 to 3650, got "${days}"`);
      }
      return { tier: 'free', trialEndsAt: new Date(now.getTime() + days * DAY_MS), proSince: DELETE };
    case 'trial-expired':
      return { tier: 'free', trialEndsAt: ago, proSince: DELETE };
    case 'pro':
      return { tier: 'pro', proSince: existingProSince ?? now };
    case 'lapsed':
      return { tier: 'free', proSince: existingProSince ?? now, trialEndsAt: ago };
    default:
      throw new UsageError(`unknown tier state "${state}"; use one of ${TIER_STATES.join(', ')}`);
  }
}

/** Parse the CLI's days argument; anything but a plain integer string becomes NaN (rejected above). */
export function parseDays(arg) {
  if (arg === undefined) return undefined;
  return /^-?\d+$/.test(arg) ? Number(arg) : NaN;
}
