import { showsHeaderHelp } from '../headerButtons';

describe('showsHeaderHelp', () => {
  it('shows on Home game screens', () => {
    expect(showsHeaderHelp('/game/active')).toBe(true);
    expect(showsHeaderHelp('/game/summary')).toBe(true);
  });

  it('shows on the Account played-game screen', () => {
    expect(showsHeaderHelp('/played-game')).toBe(true);
  });

  it('hides on the activity pages, which register no help', () => {
    expect(showsHeaderHelp('/game/activity')).toBe(false);
    expect(showsHeaderHelp('/played-game-activity')).toBe(false);
  });

  it('hides elsewhere', () => {
    expect(showsHeaderHelp('/settings')).toBe(false);
    expect(showsHeaderHelp(undefined)).toBe(false);
    expect(showsHeaderHelp(null)).toBe(false);
  });
});
