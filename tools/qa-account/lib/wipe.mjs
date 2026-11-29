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
