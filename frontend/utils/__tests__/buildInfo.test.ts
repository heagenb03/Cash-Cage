import { getBatchMeta } from '@/utils/buildInfo';

describe('getBatchMeta', () => {
  const orig = process.env.EXPO_PUBLIC_BUILD_PROFILE;
  afterEach(() => {
    if (orig === undefined) delete process.env.EXPO_PUBLIC_BUILD_PROFILE;
    else process.env.EXPO_PUBLIC_BUILD_PROFILE = orig;
  });

  it('defaults profile to unset and dev true when unset', () => {
    delete process.env.EXPO_PUBLIC_BUILD_PROFILE;
    const m = getBatchMeta('inst');
    expect(m.installId).toBe('inst');
    expect(m.profile).toBe('unset');
    expect(m.dev).toBe(true);
    expect(typeof m.appVersion).toBe('string');
    expect(['ios', 'android', 'web']).toContain(m.platform);
  });

  it('reads the build profile', () => {
    process.env.EXPO_PUBLIC_BUILD_PROFILE = 'preview';
    expect(getBatchMeta('i').profile).toBe('preview');
  });
});
