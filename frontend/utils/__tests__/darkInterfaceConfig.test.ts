/**
 * The app is dark-only, so native UI the app presents (Alert.alert dialogs, pickers,
 * the keyboard) must be dark too. With "automatic" they follow the system and turn
 * light in Light mode, which fails Apple's Dark Interface label (E5, 2026-12-07).
 */
import appJson from '../../app.json';

describe('dark interface config', () => {
  it('forces the dark appearance for native UI', () => {
    expect(appJson.expo.userInterfaceStyle).toBe('dark');
  });
});
