/**
 * Where the bundled sample game was opened from, and what that changes.
 *
 * Pure so the rules are jest-tested; app/sample-game.tsx cannot be (FlatList).
 */
export type SampleSource = 'home' | 'game' | 'help';

/** `home` and `help` as given; anything else is the in-game link. */
export function sampleSource(from: string | undefined): SampleSource {
  return from === 'home' || from === 'help' ? from : 'game';
}

/** Help is a reference, not a funnel: no "Start your own game" there. */
export function showsStartButton(source: SampleSource): boolean {
  return source !== 'help';
}

/** Browsing the sample from help must not count as the first-time open. */
export function marksSampleOpened(source: SampleSource): boolean {
  return source !== 'help';
}

/** The sample's "?": help is directly underneath only when opened from help, so go back to it. */
export function sampleHelpAction(source: SampleSource): 'back' | 'open' {
  return source === 'help' ? 'back' : 'open';
}

/** The help screen's sample row: close when the sample is already under it. */
export function helpSampleRowAction(from: string | undefined): 'close' | 'open' {
  return from === 'sample' ? 'close' : 'open';
}
