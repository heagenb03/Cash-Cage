import { updateStoreLink } from '@/utils/updateStoreLink';

describe('updateStoreLink', () => {
  it('sends iOS to the App Store', () => {
    expect(updateStoreLink('ios')).toEqual({
      url: 'https://apps.apple.com/app/id6759301097',
      label: 'Update in the App Store',
    });
  });

  it('sends Android to Google Play', () => {
    expect(updateStoreLink('android')).toEqual({
      url: 'https://play.google.com/store/apps/details?id=com.heagenb03.CashCage',
      label: 'Update in Google Play',
    });
  });

  it('falls back to the App Store on any other OS', () => {
    expect(updateStoreLink('web')).toEqual(updateStoreLink('ios'));
  });
});
