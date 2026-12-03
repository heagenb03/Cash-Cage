import { annualSavePercent, renewalLine } from '../paywallPricing';

describe('annualSavePercent', () => {
  it('computes the rounded saving', () => {
    expect(annualSavePercent(1.99, 10.99)).toBe(54);
  });
  it('is currency-free for other magnitudes', () => {
    expect(annualSavePercent(9, 69.99)).toBe(35);
  });
  it('returns null when the saving is 0%', () => {
    expect(annualSavePercent(4.99, 59.88)).toBeNull();
  });
  it('returns null when the annual price is dearer than 12 months', () => {
    expect(annualSavePercent(1, 20)).toBeNull();
  });
  it('returns null when monthly is null', () => {
    expect(annualSavePercent(null, 10.99)).toBeNull();
  });
  it('returns null when annual is null', () => {
    expect(annualSavePercent(1.99, null)).toBeNull();
  });
  it('returns null for zero or negative prices', () => {
    expect(annualSavePercent(0, 10)).toBeNull();
    expect(annualSavePercent(2, 0)).toBeNull();
    expect(annualSavePercent(-1, 10)).toBeNull();
  });
});

describe('renewalLine', () => {
  it('annual on iOS', () => {
    expect(renewalLine('annual', '$10.99', 'ios')).toBe(
      'Renews at $10.99/year until you cancel in App Store settings.',
    );
  });
  it('monthly on Android uses Google Play and the store string verbatim', () => {
    expect(renewalLine('monthly', '1,99 €', 'android')).toBe(
      'Renews at 1,99 €/month until you cancel in Google Play settings.',
    );
  });
  it('monthly on iOS', () => {
    expect(renewalLine('monthly', '$1.99', 'ios')).toBe(
      'Renews at $1.99/month until you cancel in App Store settings.',
    );
  });
  it('lifetime never renews', () => {
    expect(renewalLine('lifetime', '$17.99', 'ios')).toBe('One payment. Never renews.');
    expect(renewalLine('lifetime', null, 'android')).toBe('One payment. Never renews.');
  });
  it('returns null without a price for monthly/annual', () => {
    expect(renewalLine('annual', null, 'ios')).toBeNull();
    expect(renewalLine('monthly', null, 'android')).toBeNull();
  });
});
