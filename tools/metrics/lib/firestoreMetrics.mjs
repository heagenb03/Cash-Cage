/** Pure Firestore usage/conversion metrics. No I/O. */

/** Normalise Timestamp / Date / ISO string / millis to a UTC YYYY-MM-DD, or null. */
export function toDay(v) {
  if (v === null || v === undefined || v === '') return null;
  let d;
  if (typeof v === 'object' && typeof v.toDate === 'function') d = v.toDate();
  else if (v instanceof Date) d = v;
  else if (typeof v === 'number' || typeof v === 'string') d = new Date(v);
  else return null;
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

const isSet = (v) => v !== null && v !== undefined;
const completedOf = (games) => (games ?? []).filter((g) => g?.status === 'completed');

export function computeFirestoreMetrics(input, opts) {
  const { to, from, newSince, savedCap } = opts;
  const { gamesByUid = {}, savedCountByUid = {} } = input;
  let createdAtUnknown = 0;
  const accounts = [];
  for (const u of input.users ?? []) {
    const day = toDay(u.createdAt);
    if (day === null) {
      if (from) continue;
      createdAtUnknown += 1;
    } else if (day > to || (from && day < from)) continue;
    accounts.push({ u, day });
  }

  const win = { from: from ?? null, to };
  const metric = (id, value, extra = {}) => ({
    id, value, window: win, def: 1, source: 'firestore', ...extra,
  });
  const count = (pred) => accounts.filter(({ u }) => pred(u)).length;
  const completedCount = (u) => completedOf(gamesByUid[u.uid]).length;

  const signup = { direct: 0, share: 0, unknown: 0 };
  for (const { u } of accounts) {
    signup[u.signupSource === 'direct' || u.signupSource === 'share' ? u.signupSource : 'unknown'] += 1;
  }
  const trigger = {};
  for (const { u } of accounts) {
    if (!isSet(u.proSince)) continue;
    const k = typeof u.proTrigger === 'string' && u.proTrigger ? u.proTrigger : 'unknown';
    trigger[k] = (trigger[k] ?? 0) + 1;
  }

  return [
    metric('accounts.real', accounts.length, { breakdown: { createdAtUnknown } }),
    {
      ...metric('accounts.new', newSince ? accounts.filter(({ day }) => day !== null && day > newSince).length : null),
      window: { from: newSince ?? null, to },
    },
    metric('accounts.bySignupSource', accounts.length, { breakdown: signup }),
    metric('hosts.completedAny', count((u) => completedCount(u) >= 1)),
    metric('hosts.completed2plus', count((u) => completedCount(u) >= 2)),
    metric('hosts.completed8plus', count((u) => completedCount(u) >= 8)),
    metric('hosts.atSavedCap', count((u) => u.tier !== 'pro' && (savedCountByUid[u.uid] ?? 0) >= savedCap)),
    metric('pro.ever', count((u) => isSet(u.proSince))),
    metric('pro.tierPro', count((u) => u.tier === 'pro')),
    metric('pro.byTrigger', Object.values(trigger).reduce((a, b) => a + b, 0), { breakdown: trigger }),
    metric('trial.active', count((u) => {
      const end = toDay(u.trialEndsAt);
      return end !== null && end > to && !isSet(u.proSince);
    })),
    metric('sample.opened', count((u) => isSet(u.sampleOpenedAt))),
    metric('currency.multi', count((u) => {
      const cur = new Set(completedOf(gamesByUid[u.uid]).map((g) => g.currency).filter(Boolean));
      return cur.size > 1;
    })),
  ];
}
