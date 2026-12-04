import {
  helpSampleRowAction,
  marksSampleOpened,
  sampleHelpAction,
  sampleSource,
  showsStartButton,
} from '../sampleEntry';

describe('sampleSource', () => {
  it('keeps home and help', () => {
    expect(sampleSource('home')).toBe('home');
    expect(sampleSource('help')).toBe('help');
  });
  it('treats game, unknown and missing as game', () => {
    expect(sampleSource('game')).toBe('game');
    expect(sampleSource('x')).toBe('game');
    expect(sampleSource(undefined)).toBe('game');
  });
});
it('only the help entry hides Start your own game', () => {
  expect(showsStartButton('home')).toBe(true);
  expect(showsStartButton('game')).toBe(true);
  expect(showsStartButton('help')).toBe(false);
});
it('only the help entry skips sampleOpenedAt', () => {
  expect(marksSampleOpened('home')).toBe(true);
  expect(marksSampleOpened('game')).toBe(true);
  expect(marksSampleOpened('help')).toBe(false);
});
it('help closes onto a sample under it, otherwise opens one', () => {
  expect(helpSampleRowAction('sample')).toBe('close');
  expect(helpSampleRowAction(undefined)).toBe('open');
  expect(helpSampleRowAction('settings')).toBe('open');
});
it('the sample "?" goes back only when help is underneath', () => {
  expect(sampleHelpAction('help')).toBe('back');
  expect(sampleHelpAction('home')).toBe('open');
  expect(sampleHelpAction('game')).toBe('open');
});
