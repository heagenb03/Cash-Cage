/**
 * Run wipe steps in order, then a final check. A failure names its step and stops the rest, so the
 * caller can put the cheap refusals (device preflight) before anything is deleted.
 */
export async function runWipe(steps, { verify, log = () => {} }) {
  for (const [name, run] of [...steps, ['verify', verify]]) {
    log(name);
    try {
      await run();
    } catch (err) {
      throw new Error(`wipe failed at ${name}; rerun wipe. Cause: ${err?.message ?? err}`);
    }
  }
}

/**
 * The user-doc update a wipe makes: currency back to USD, the four game defaults cleared, and the
 * profile stat counters zeroed (biggestPot is a running max, so it is deleted, not zeroed). sampleOpenedAt is deleted so the
 * sample-game QA item can be re-run; signupSource is deliberately kept.
 */
export function wipeUserDocUpdate(FieldValue) {
  return {
    currency: 'USD',
    defaultCashUnit: FieldValue.delete(),
    defaultSettlementMode: FieldValue.delete(),
    defaultTolerance: FieldValue.delete(),
    defaultBuyIn: FieldValue.delete(),
    totalGamesPlayed: 0,
    totalMoneyTracked: 0,
    totalPlayersHosted: 0,
    biggestPot: FieldValue.delete(),
    sampleOpenedAt: FieldValue.delete(),
  };
}
