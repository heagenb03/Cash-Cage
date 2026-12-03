/**
 * Whether opening the sample game should stamp `sampleOpenedAt` on the user doc.
 *
 * `userDocUid` is the uid the loaded `userDoc` belongs to: right after an account
 * switch `userDoc` can still hold the previous account's data, so it only counts
 * when it matches `uid`. `markedThisSession` stops a re-render from writing twice.
 */
export function shouldMarkSampleOpened(
  uid: string | null,
  userDocUid: string | null,
  userDoc: { sampleOpenedAt?: unknown } | null,
  markedThisSession: ReadonlySet<string>,
): boolean {
  if (!uid || userDocUid !== uid || !userDoc) return false;
  if (userDoc.sampleOpenedAt != null) return false;
  return !markedThisSession.has(uid);
}
