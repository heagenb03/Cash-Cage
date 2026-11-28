export type UserDocFetchOutcome =
  | { kind: 'found'; data: Record<string, unknown> }
  | { kind: 'missing' }
  | { kind: 'offline' }
  | { kind: 'error'; error: unknown };

export interface UserDocFetchDeps {
  read: (uid: string) => Promise<{ exists(): boolean; data(): Record<string, unknown> }>;
  /** True while `uid` is still the signed-in user. */
  isCurrent: (uid: string) => boolean;
  apply: (uid: string, outcome: UserDocFetchOutcome) => void;
  wait: (ms: number) => Promise<void>;
}

/**
 * One-shot /users/{uid} fetch. Every result, and every retry, is dropped unless `uid` is still
 * the signed-in user, so a slow read for a previous account can never land on the next one.
 */
export async function fetchUserDocFor(uid: string, deps: UserDocFetchDeps, attempt = 0): Promise<void> {
  let outcome: UserDocFetchOutcome;
  try {
    const snapshot = await deps.read(uid);
    outcome = snapshot.exists() ? { kind: 'found', data: snapshot.data() } : { kind: 'missing' };
  } catch (err: any) {
    if (err?.code === 'unavailable') {
      // Offline-first: the doc is re-fetched once connectivity returns.
      outcome = { kind: 'offline' };
    } else if (err?.code === 'permission-denied' && attempt < 4) {
      // New users can briefly get permission-denied while the auth token propagates to Firestore.
      if (!deps.isCurrent(uid)) return;
      await deps.wait(1000 * (attempt + 1));
      if (!deps.isCurrent(uid)) return;
      return fetchUserDocFor(uid, deps, attempt + 1);
    } else {
      outcome = { kind: 'error', error: err };
    }
  }
  if (!deps.isCurrent(uid)) return;
  deps.apply(uid, outcome);
}
