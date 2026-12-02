/**
 * Hand-off from the player stats sheet to whatever opens next (the link picker or the paywall;
 * the target type decides). iOS silently drops a Modal
 * presented while another Modal is still dismissing, so there the next Modal waits for the
 * stats sheet's `onDismiss` (which RN fires on iOS only). Elsewhere it opens at once.
 * `os` is a parameter so the branches are testable (Platform cannot be mocked under jest-expo).
 */
export function createPickerHandoff<T>(os: string, open: (target: T) => void) {
  let pending: T | null = null;
  return {
    request(target: T, closeSheet: () => void): void {
      if (os === 'ios') {
        pending = target;
        closeSheet();
      } else {
        closeSheet();
        open(target);
      }
    },
    /** Drop a pending target, e.g. when the stats sheet is reopened before its dismiss fired. */
    reset(): void {
      pending = null;
    },
    /** Wire to the sheet's Modal onDismiss. A plain close has no pending target and opens nothing. */
    onDismiss(): void {
      const target = pending;
      pending = null;
      if (target) open(target);
    },
  };
}
