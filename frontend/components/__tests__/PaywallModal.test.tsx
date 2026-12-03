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
}));
import { getOfferings, purchasePackage } from '@/services/revenueCatService';
jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'u1' },
    refreshEntitlements: jest.fn(),
    lapsed: false,
    trialExpired: true,
  }),
}));
jest.mock('@/contexts/GameContext', () => ({ useGame: () => ({ games: [] }) }));
jest.mock('@/contexts/CurrencyContext', () => ({ useCurrency: () => ({ currency: 'USD' }) }));

import PaywallModal from '@/components/PaywallModal';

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
