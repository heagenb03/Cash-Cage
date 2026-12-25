import React from 'react';
import { StyleSheet } from 'react-native';
import TestRenderer, { act, ReactTestRenderer } from 'react-test-renderer';

type ReactTestInstance = any;

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-reanimated', () => ({ runOnJS: (fn: any) => fn }));
jest.mock('react-native-gesture-handler', () => {
  const R = require('react');
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    Gesture: { Tap: () => chain },
    GestureDetector: ({ children }: any) => R.createElement(R.Fragment, null, children),
  };
});
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => {
  const R = require('react');
  return {
    __esModule: true,
    default: R.forwardRef(({ children }: any, _ref: any) => R.createElement(R.Fragment, null, children)),
  };
});
// GameCard formats with formattersFor(gameCurrencyCode(game, currency)). The unstamped-game tests set the
// account to GBP so they prove an unstamped game follows the account, not the USD default.
let mockAccountCurrency = 'USD';
jest.mock('@/contexts/CurrencyContext', () => ({
  useCurrency: () => ({
    currency: mockAccountCurrency,
    formatAmount: (n: number) =>
      '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  }),
}));

import GameCard from '@/components/GameCard';
import { Text } from '@/components/Themed';
import { Game } from '@/types/game';
import { defaultGameName } from '@/utils/gameName';

const DATE = new Date(2026, 7, 6);

const makeGame = (players: number, buyins: number[], name = 'Untitled Game'): Game => ({
  id: 'g1',
  name,
  date: DATE,
  status: 'active',
  createdAt: DATE,
  players: Array.from({ length: players }, (_, i) => ({ id: `p${i}`, name: `P${i}` })) as any,
  transactions: buyins.map((amount, i) => ({
    id: `t${i}`,
    playerId: `p${i % players}`,
    type: 'buyin' as const,
    amount,
    timestamp: DATE,
  })),
});

const POT_GAME = makeGame(12, [5000, 110]);

const render = (game: Game, isCompleted = false): ReactTestRenderer => {
  let r!: ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(
      <GameCard game={game} onPress={() => {}} onDelete={() => {}} isCompleted={isCompleted} reduceMotion />,
    );
  });
  return r;
};

const textNodes = (r: ReactTestRenderer): ReactTestInstance[] =>
  r.root.findAll((n: any) => typeof n.type === 'string' && n.props.children !== undefined).filter((n: any) => {
    const c = n.props.children;
    return typeof c === 'string' || typeof c === 'number' || (Array.isArray(c) && c.every((x) => typeof x === 'string' || typeof x === 'number'));
  });
const textOf = (n: ReactTestInstance): string => {
  const c = n.props.children;
  return Array.isArray(c) ? c.join('') : String(c);
};
const texts = (r: ReactTestRenderer): string[] => textNodes(r).map(textOf);
const nodeWithText = (r: ReactTestRenderer, t: string): ReactTestInstance => {
  const hits = textNodes(r).filter((n) => textOf(n) === t);
  expect(hits.length).toBeGreaterThan(0);
  return hits[0];
};
const labels = (r: ReactTestRenderer): string[] =>
  r.root
    .findAll((n: any) => typeof n.type === 'string')
    .map((n: any) => n.props.accessibilityLabel ?? n.props['aria-label'])
    .filter((l): l is string => typeof l === 'string');

describe('GameCard (design C)', () => {
  it('shows the full pot under a POT label', () => {
    const t = texts(render(POT_GAME));
    expect(t).toContain('Pot');
    expect(t).toContain('$5,110.00');
    expect(t).not.toContain('Players');
    expect(t).not.toContain('Date');
  });

  it('muted line is "N players · date"', () => {
    expect(texts(render(POT_GAME))).toContain('12 players · Aug 6, 2026');
  });

  it('date-named current-year game hides the repeated date (text and a11y label)', () => {
    // Current year on purpose: the rule compares against the real clock.
    const now = new Date(new Date().getFullYear(), 7, 6);
    const r = render({ ...makeGame(2, [20, 30], defaultGameName(now)), date: now });
    expect(texts(r)).toContain('2 players');
    expect(texts(r).some((t) => t.includes(`Aug 6, ${now.getFullYear()}`))).toBe(false);
    const l = labels(r).find((x) => x.includes('pot'))!;
    expect(l).toBe(`${defaultGameName(now)}, 2 players, pot $50.00`);
  });

  it('a named game keeps "N players · date"', () => {
    expect(texts(render(makeGame(2, [20, 30], 'Friday Night Poker')))).toContain('2 players · Aug 6, 2026');
  });

  it('a date-named game from last year still shows its date', () => {
    const old = new Date(new Date().getFullYear() - 1, 7, 6);
    const g = { ...makeGame(2, [20, 30], defaultGameName(old)), date: old };
    expect(texts(render(g))).toContain(`2 players · Aug 6, ${old.getFullYear()}`);
  });

  it('singular player', () => {
    expect(texts(render(makeGame(1, [20])))).toContain('1 player · Aug 6, 2026');
  });

  it('long name truncates, pot stays one line', () => {
    const name = 'A very long game name that goes on and on okay';
    expect(name.length).toBeGreaterThanOrEqual(45);
    const r = render(makeGame(12, [5000, 110], name));
    // numberOfLines lives on the Themed Text element; react-native-web drops it from the host node.
    const themedText = (t: string) => {
      const hits = r.root.findAll((n: any) => n.type === Text && n.props.children === t);
      expect(hits).toHaveLength(1);
      return hits[0];
    };
    expect(themedText(name).props.numberOfLines).toBe(1);
    const pot = themedText('$5,110.00');
    expect(pot.props.numberOfLines).toBe(1);
    expect(pot.props.adjustsFontSizeToFit).toBeFalsy();
    let wrap: any = (pot as any).parent;
    while (wrap && !wrap.props.style) wrap = wrap.parent;
    expect(StyleSheet.flatten(wrap!.props.style).flexShrink).toBe(0);
  });

  it('pot is 17pt SpaceMono regular in the soft primary white, title is the same white', () => {
    const r = render(POT_GAME);
    const themedText = (t: string) => r.root.findAll((n: any) => n.type === Text && n.props.children === t)[0];
    const pot = StyleSheet.flatten(themedText('$5,110.00').props.style);
    expect(pot).toMatchObject({ color: '#EBEBEB', fontSize: 17, fontFamily: 'SpaceMono' });
    expect([undefined, 'normal', '400']).toContain(pot.fontWeight);
    expect(StyleSheet.flatten(themedText('Untitled Game').props.style).fontFamily).toBeUndefined();
    expect(themedText('$5,110.00').props.numberOfLines).toBe(1);
    expect(StyleSheet.flatten(themedText('Untitled Game').props.style).color).toBe('#EBEBEB');
  });

  it('a11y label includes the pot', () => {
    expect(labels(render(POT_GAME))).toContain('Untitled Game, Aug 6, 2026, 12 players, pot $5,110.00');
  });

  it('no View holds a raw text string (native throws "Text strings must be rendered within a <Text>")', () => {
    // react-native-web renders View as a div, which accepts text, so this has to be checked on the element tree.
    const { View: RNView } = require('react-native');
    for (const completed of [true, false]) {
      const views = render(POT_GAME, completed).root.findAll((n: any) => n.type === RNView);
      expect(views.length).toBeGreaterThan(0);
      for (const v of views) {
        const kids = React.Children.toArray(v.props.children);
        expect(kids.filter((k) => typeof k === 'string' || typeof k === 'number')).toEqual([]);
      }
    }
  });

  it('no card shows a checkmark, completed or active', () => {
    const isCheck = (n: any) => n.type === ('Ionicons' as any) && n.props.name === 'checkmark-circle';
    expect(render(POT_GAME, true).root.findAll(isCheck)).toHaveLength(0);
    expect(render(POT_GAME, false).root.findAll(isCheck)).toHaveLength(0);
  });

  it('formats the pot in the game own currency', () => {
    const g = { ...makeGame(2, [100, 50]), currency: 'EUR' } as Game;
    const r = render(g);
    const pot = texts(r).find((t) => t.includes('150'))!;
    expect(pot).toContain('€');
    expect(pot).not.toContain('$');
    const label = labels(r).find((l) => l.startsWith('Untitled Game'))!;
    expect(label.endsWith(pot)).toBe(true);
  });

  afterEach(() => {
    mockAccountCurrency = 'USD';
  });

  it('an unstamped game uses the account currency', () => {
    mockAccountCurrency = 'GBP';
    const pot = texts(render(makeGame(2, [100, 50]))).find((t) => t.includes('150'))!;
    expect(pot).toContain('£');
    expect(pot).not.toContain('$');
  });

  it('an unsupported stamp falls back without throwing', () => {
    const g = { ...makeGame(2, [100, 50]), currency: 'XYZ' } as unknown as Game;
    mockAccountCurrency = 'GBP';
    const pot = texts(render(g)).find((t) => t.includes('150'))!;
    expect(pot).toContain('£');
  });
});
