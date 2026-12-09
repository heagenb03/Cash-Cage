import { showsHeaderHelp } from '../headerButtons';

describe('showsHeaderHelp', () => {
  it('shows on Home game screens', () => {
    expect(showsHeaderHelp('/game/active')).toBe(true);
    expect(showsHeaderHelp('/game/summary')).toBe(true);
  });

  it('shows on the Account played-game screen', () => {
    expect(showsHeaderHelp('/played-game')).toBe(true);
  });

  it('hides elsewhere', () => {
    expect(showsHeaderHelp('/settings')).toBe(false);
    expect(showsHeaderHelp(undefined)).toBe(false);
    expect(showsHeaderHelp(null)).toBe(false);
  });
});
