import React from 'react';
import TestRenderer, { act, ReactTestInstance } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

// Always render children: the real Modal keeps them mounted while it slides out.
jest.mock('react-native-web/dist/exports/Modal', () => ({
  __esModule: true,
  default: (props: any) => props.children,
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('@/services/firebaseService', () => ({
  setProSince: jest.fn(() => Promise.resolve()),
  setProTrigger: jest.fn(() => Promise.resolve()),
  saveSavedPlayersToFirestore: jest.fn(() => Promise.resolve()),
  fetchSavedPlayersFromFirestore: jest.fn(() => Promise.resolve({ players: [], tombstones: {} })),
  isFirestoreOfflineError: jest.fn(() => false),
}));
jest.mock('@/services/revenueCatService', () => ({
  getOfferings: jest.fn(() => new Promise(() => {})),
  purchasePackage: jest.fn(() => Promise.resolve(null)),
  restorePurchases: jest.fn(),
  PRO_ENTITLEMENT_ID: 'pro',
}));
import { getOfferings, purchasePackage, restorePurchases } from '@/services/revenueCatService';
import { setProSince, setProTrigger } from '@/services/firebaseService';
const mockRefreshEntitlements = jest.fn((_knownPro?: boolean) => Promise.resolve());
jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'u1' },
    refreshEntitlements: mockRefreshEntitlements,
    lapsed: false,
    trialExpired: true,
  }),
}));
let mockGames: any[] = [];
jest.mock('@/contexts/GameContext', () => ({ useGame: () => ({ games: mockGames }) }));
jest.mock('@/contexts/CurrencyContext', () => ({ useCurrency: () => ({ currency: 'USD' }) }));

import PaywallModal from '@/components/PaywallModal';

beforeEach(() => {
  jest.clearAllMocks();
  mockGames = [];
});

function texts(root: ReactTestInstance): string[] {
  const out: string[] = [];
  const walk = (n: any): void =>
    n.children.forEach((c: any) => (typeof c === 'string' ? out.push(c) : walk(c)));
  walk(root);
  return out;
}

it('keeps the last shown label and headline while closing', () => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(
      <PaywallModal visible onClose={() => {}} trigger={{ kind: 'export' }} />,
    );
  });
  expect(texts(r.root)).toContain('Export your games');
  expect(texts(r.root)).toContain('TRIAL ENDED');

  act(() => {
    r.update(<PaywallModal visible={false} onClose={() => {}} trigger={undefined} />);
  });
  expect(texts(r.root)).toContain('Export your games');
  expect(texts(r.root)).not.toContain('Cash Cage Pro');
});

it('selects a plan that has a package when annual is missing, and Get Pro purchases it', async () => {
  const monthly = {
    packageType: 'MONTHLY',
    product: { identifier: 'pro_monthly', priceString: '$1.99', price: 1.99, currencyCode: 'USD', pricePerMonthString: '$1.99' },
  };
  (getOfferings as jest.Mock).mockResolvedValueOnce({ current: { availablePackages: [monthly] } });
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<PaywallModal visible onClose={() => {}} />);
  });
  const radios = r.root.findAll((n: any) => n.props.accessibilityRole === 'radio' && typeof n.props.onPress === 'function' && typeof n.type !== 'string');
  expect(radios.length).toBeGreaterThan(0);
  expect(r.root.findAll((n: any) => n.props.testID === 'plan-annual').length).toBe(0);
  expect(radios[0].props.accessibilityState.checked).toBe(true);
  const cta = r.root.findAll((n: any) => (n.props.testID === 'get-pro') && typeof n.props.onPress === 'function')[0];
  await act(async () => {
    cta.props.onPress();
  });
  expect(purchasePackage).toHaveBeenCalledWith(monthly);
});

const PKG = {
  monthly: {
    packageType: 'MONTHLY',
    product: { identifier: 'pro_monthly', priceString: '$1.99', price: 1.99, currencyCode: 'USD', pricePerMonthString: '$1.99' },
  },
  annual: {
    packageType: 'ANNUAL',
    product: { identifier: 'pro_annual', priceString: '$14.99', price: 14.99, currencyCode: 'USD', pricePerMonthString: '$1.25' },
  },
};

async function openReady(trigger?: any, onClose: () => void = () => {}) {
  (getOfferings as jest.Mock).mockResolvedValueOnce({
    current: { availablePackages: [PKG.monthly, PKG.annual] },
  });
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<PaywallModal visible onClose={onClose} trigger={trigger} />);
  });
  return r;
}

const press = (r: TestRenderer.ReactTestRenderer, testID: string) =>
  r.root.findAll((n: any) => n.props.testID === testID && typeof n.props.onPress === 'function')[0];

describe('proTrigger write', () => {
  it('writes the trigger id on a successful purchase', async () => {
    (purchasePackage as jest.Mock).mockResolvedValueOnce({ entitlements: { active: { pro: {} } } });
    const r = await openReady({ kind: 'export' });
    await act(async () => {
      press(r, 'get-pro').props.onPress();
    });
    expect(setProTrigger).toHaveBeenCalledTimes(1);
    expect(setProTrigger).toHaveBeenCalledWith('u1', 'export');
  });

  it("writes 'general' when no trigger is passed", async () => {
    (purchasePackage as jest.Mock).mockResolvedValueOnce({ entitlements: { active: { pro: {} } } });
    const r = await openReady();
    await act(async () => {
      press(r, 'get-pro').props.onPress();
    });
    expect(setProTrigger).toHaveBeenCalledTimes(1);
    expect(setProTrigger).toHaveBeenCalledWith('u1', 'general');
  });

  it('does not write it on restore, but still stamps proSince', async () => {
    (restorePurchases as jest.Mock).mockResolvedValueOnce({ entitlements: { active: { pro: {} } } });
    const r = await openReady({ kind: 'export' });
    await act(async () => {
      r.root
        .findAll((n: any) => n.props.accessibilityLabel === 'Restore purchases' && typeof n.props.onPress === 'function')[0]
        .props.onPress();
    });
    expect(restorePurchases).toHaveBeenCalledTimes(1);
    expect(setProSince).toHaveBeenCalledWith('u1');
    expect(setProTrigger).not.toHaveBeenCalled();
  });

  it('does not write it when the purchase is cancelled or fails', async () => {
    const r = await openReady({ kind: 'export' });
    await act(async () => {
      press(r, 'get-pro').props.onPress(); // default mock resolves null = cancelled
    });
    (purchasePackage as jest.Mock).mockRejectedValueOnce(new Error('boom'));
    await act(async () => {
      press(r, 'get-pro').props.onPress();
    });
    expect(purchasePackage).toHaveBeenCalledTimes(2);
    expect(setProTrigger).not.toHaveBeenCalled();
    expect(setProSince).not.toHaveBeenCalled();
  });
});

describe('Pro shows before the paywall closes (2.3)', () => {
  it('passes knownPro true when the purchase reports Pro', async () => {
    (purchasePackage as jest.Mock).mockResolvedValueOnce({ entitlements: { active: { pro: {} } } });
    const r = await openReady();
    await act(async () => {
      press(r, 'get-pro').props.onPress();
    });
    expect(mockRefreshEntitlements).toHaveBeenCalledWith(true);
  });

  it('passes knownPro false when the purchase info has no active Pro', async () => {
    (purchasePackage as jest.Mock).mockResolvedValueOnce({ entitlements: { active: {} } });
    const r = await openReady();
    await act(async () => {
      press(r, 'get-pro').props.onPress();
    });
    expect(mockRefreshEntitlements).toHaveBeenCalledWith(false);
  });

  it('passes knownPro true when a restore finds Pro', async () => {
    (restorePurchases as jest.Mock).mockResolvedValueOnce({ entitlements: { active: { pro: {} } } });
    const r = await openReady();
    await act(async () => {
      r.root
        .findAll((n: any) => n.props.accessibilityLabel === 'Restore purchases' && typeof n.props.onPress === 'function')[0]
        .props.onPress();
    });
    expect(mockRefreshEntitlements).toHaveBeenCalledWith(true);
  });

  const pressRestore = async (r: TestRenderer.ReactTestRenderer) => {
    await act(async () => {
      r.root
        .findAll((n: any) => n.props.accessibilityLabel === 'Restore purchases' && typeof n.props.onPress === 'function')[0]
        .props.onPress();
    });
  };

  it('shows not-found when restore has no Pro entitlement', async () => {
    (restorePurchases as jest.Mock).mockResolvedValueOnce({ entitlements: { active: {} } });
    const r = await openReady();
    await pressRestore(r);
    expect(texts(r.root)).toContain('No active Pro subscription found to restore.');
    expect(mockRefreshEntitlements).not.toHaveBeenCalled();
  });

  it('shows not-found when restore returns no customer info', async () => {
    (restorePurchases as jest.Mock).mockResolvedValueOnce(null);
    const r = await openReady();
    await pressRestore(r);
    expect(texts(r.root)).toContain('No active Pro subscription found to restore.');
    expect(mockRefreshEntitlements).not.toHaveBeenCalled();
  });
});

it('resets the selected plan to Annual when reopened', async () => {
  const checked = (r: TestRenderer.ReactTestRenderer, id: string) =>
    r.root.findAll((n: any) => n.props.testID === id && n.props.accessibilityState)[0].props.accessibilityState.checked;
  (getOfferings as jest.Mock).mockResolvedValue({ current: { availablePackages: [PKG.monthly, PKG.annual] } });
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<PaywallModal visible onClose={() => {}} />);
  });
  expect(checked(r, 'plan-annual')).toBe(true);
  await act(async () => {
    press(r, 'plan-monthly').props.onPress();
  });
  expect(checked(r, 'plan-monthly')).toBe(true);
  expect(checked(r, 'plan-annual')).toBe(false);
  await act(async () => {
    r.update(<PaywallModal visible={false} onClose={() => {}} />);
  });
  await act(async () => {
    r.update(<PaywallModal visible onClose={() => {}} />);
  });
  expect(checked(r, 'plan-annual')).toBe(true);
  expect(checked(r, 'plan-monthly')).toBe(false);
  (getOfferings as jest.Mock).mockReset();
  (getOfferings as jest.Mock).mockImplementation(() => new Promise(() => {}));
});

it('counts completed games only in the general headline', () => {
  const g = (id: string, status: string) => ({
    id, status, currency: 'USD', players: [], transactions: [], createdAt: new Date(),
  });
  mockGames = [g('a', 'completed'), g('b', 'completed'), g('c', 'active')];
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<PaywallModal visible onClose={() => {}} />);
  });
  expect(texts(r.root)).toContain('Every stat from your 2 games');
});
