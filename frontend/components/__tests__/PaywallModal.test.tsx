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
  purchasePackage: jest.fn(),
  restorePurchases: jest.fn(),
}));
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
