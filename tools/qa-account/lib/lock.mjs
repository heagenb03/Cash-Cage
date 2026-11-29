// The only account and project this tool may touch. No flag or env var overrides these.
export const QA_EMAIL = 'cashcageapp@gmail.com';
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
 * Resolve the QA account's uid. Every write path takes its uid from here only.
 * Throws QaLockError on a project mismatch, a failed lookup, or a user whose email is not QA_EMAIL.
 *
 * getAdmin pins the app to QA_PROJECT, so the project check cannot fail through getAdmin today. It is a
 * second line: it catches a future getAdmin change, or any other caller passing another project.
 */
export async function resolveQaUid(auth, projectId) {
  if (projectId !== QA_PROJECT) {
    throw new QaLockError(`refusing: project is "${projectId}", expected "${QA_PROJECT}"`);
  }
  let user;
  try {
    user = await auth.getUserByEmail(QA_EMAIL);
  } catch (err) {
    throw new QaLockError(`refusing: lookup of ${QA_EMAIL} failed: ${err?.message ?? err}`);
  }
  const email = typeof user?.email === 'string' ? user.email.trim() : '';
  if (email !== QA_EMAIL) {
    throw new QaLockError(`refusing: lookup returned "${email}", expected "${QA_EMAIL}"`);
  }
  if (typeof user.uid !== 'string' || user.uid.length === 0) {
    throw new QaLockError('refusing: lookup returned no uid');
  }
  return user.uid;
}
