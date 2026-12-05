// The only accounts and project this tool may touch. No flag, env var or file adds to these.
export const QA_ACCOUNTS = Object.freeze({
  main: 'cashcageapp@gmail.com',
  signup1: 'cashcageapp+signup1@gmail.com',
  // Heagen's sandbox-purchase test account (added 2026-12-05, guided iPhone QA).
  sandbox: 'bellheagen@outlook.com',
});
export const QA_ACCOUNT_NAMES = Object.freeze(Object.keys(QA_ACCOUNTS));
export const QA_PROJECT = 'cashcage-app';

export class QaLockError extends Error {
  constructor(message) {
    super(message);
    this.name = 'QaLockError';
  }
}

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

/**
 * Refuse emulator hosts: with only one of them set, Auth and Firestore reach different backends, so an
 * emulator uid could be written to in prod.
 */
export function assertNoEmulatorEnv(env) {
  for (const v of ['FIREBASE_AUTH_EMULATOR_HOST', 'FIRESTORE_EMULATOR_HOST']) {
    if (env[v]) throw new QaLockError(`refusing: ${v} is set; unset it to use this tool`);
  }
}

/**
 * Resolve the uid of the named QA account (a key of QA_ACCOUNTS). Every write path takes its uid from here only.
 * Throws QaLockError on a project mismatch, an unknown account name, a failed lookup, or a user whose email is
 * not exactly that account's email.
 *
 * getAdmin pins the app to QA_PROJECT, so the project check cannot fail through getAdmin today. It is a
 * second line: it catches a future getAdmin change, or any other caller passing another project.
 */
export async function resolveQaUid(auth, projectId, account) {
  if (projectId !== QA_PROJECT) {
    throw new QaLockError(`refusing: project is "${projectId}", expected "${QA_PROJECT}"`);
  }
  // Object.hasOwn, not `in` or a bare lookup: prototype keys like toString must never resolve.
  if (typeof account !== 'string' || !Object.hasOwn(QA_ACCOUNTS, account)) {
    throw new QaLockError(`refusing: unknown account "${account}"; expected ${QA_ACCOUNT_NAMES.join('|')}`);
  }
  const expected = QA_ACCOUNTS[account];
  let user;
  try {
    user = await auth.getUserByEmail(expected);
  } catch (err) {
    throw new QaLockError(`refusing: lookup of ${expected} failed: ${err?.message ?? err}`);
  }
  const email = typeof user?.email === 'string' ? user.email : '';
  if (email !== expected) {
    throw new QaLockError(`refusing: lookup returned "${email}", expected "${expected}"`);
  }
  if (typeof user.uid !== 'string' || user.uid.length === 0) {
    throw new QaLockError('refusing: lookup returned no uid');
  }
  return user.uid;
}
