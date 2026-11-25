import { signOutBody } from '@/utils/signOutCopy';

describe('signOutBody', () => {
  it('says the games come back on sign-in when everything is synced', () => {
    expect(signOutBody('a@b.com', 0)).toBe(
      'Sign out of a@b.com?\nYour games are saved to your account and will be back when you sign in.',
    );
  });

  it('warns about one unsynced game', () => {
    expect(signOutBody('a@b.com', 1)).toBe(
      "Sign out of a@b.com?\n1 game hasn't finished syncing. Signing out now will lose its latest changes.",
    );
  });

  it('warns about several unsynced games', () => {
    expect(signOutBody('a@b.com', 3)).toBe(
      "Sign out of a@b.com?\n3 games haven't finished syncing. Signing out now will lose their latest changes.",
    );
  });
});
