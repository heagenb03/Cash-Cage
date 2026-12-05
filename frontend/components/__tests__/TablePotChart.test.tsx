import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import TestRenderer, { act, ReactTestRenderer } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('react-native-svg', () => {
  const R = require('react');
  const mk = (n: string) => (p: any) => R.createElement(n, p, p.children);
  return {
    __esModule: true,
    default: mk('Svg'),
    Svg: mk('Svg'),
    Path: mk('Path'),
    Line: mk('Line'),
    Rect: mk('Rect'),
    Circle: mk('Circle'),
  };
});

const mockRec: { pan: any; tap: any } = { pan: null, tap: null };
jest.mock('react-native-gesture-handler', () => {
  const R = require('react');
  const chain = (kind: 'pan' | 'tap') => {
    const g: any = { config: {}, cb: {} };
    const cfg = (name: string) => (...args: any[]) => {
      g.config[name] = args;
      return g;
    };
    const cb = (name: string) => (fn: any) => {
      g.cb[name] = fn;
      return g;
    };
    for (const k of ['runOnJS', 'activeOffsetX', 'failOffsetY', 'maxDistance']) g[k] = cfg(k);
    for (const k of ['onBegin', 'onStart', 'onUpdate', 'onFinalize', 'onEnd']) g[k] = cb(k);
    mockRec[kind] = g;
    return g;
  };
  return {
    Gesture: {
      Pan: () => chain('pan'),
      Tap: () => chain('tap'),
      Race: (...g: any[]) => ({ race: g }),
    },
    GestureDetector: ({ children }: any) => R.createElement('GD', null, children),
    GestureHandlerRootView: 'View',
  };
});

let mockLocale = 'en-US';
jest.mock('@/contexts/CurrencyContext', () => ({
  useCurrency: () => ({
    formatAmount: (n: number) => '$' + n,
    formatAmountCompact: (n: number) => '$' + n,
    meta: { locale: mockLocale },
  }),
}));

import TablePotChart, { TablePotChartPlaceholder } from '@/components/TablePotChart';
import { Text, View } from '@/components/Themed';
import { PAD } from '@/utils/netChart';
import { PotRow } from '@/utils/tableStats';

const row = (i: number, pot: number, players = 5, date = new Date(2025, i, 10)): PotRow => ({
  gameId: `g${i}`,
  date,
  name: `Game ${i + 1}`,
  players,
  pot,
});
const rows3 = [row(0, 100), row(1, 200), row(2, 300)];
const NOW = new Date(2025, 9, 1);
const WIDTH = 348; // plot view 348 (no y-label column), slots span 336 (112 each for 3 games)
const slotCenter = (i: number, n: number, width = WIDTH) => PAD + ((width - 2 * PAD) / n) * (i + 0.5);

const render = (rows = rows3, onViewGame: (id: string) => void = () => {}, width = WIDTH): ReactTestRenderer => {
  let r!: ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<TablePotChart rows={rows} width={width} onViewGame={onViewGame} now={NOW} />);
  });
  return r;
};

const texts = (node: any, out: string[] = []): string[] => {
  if (node == null) return out;
  if (typeof node === 'string') {
    out.push(node);
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((c) => texts(c, out));
    return out;
  }
  if (node.children) node.children.forEach((c: any) => texts(c, out));
  return out;
};
const all = (r: ReactTestRenderer): string[] => texts(r.toJSON());
const has = (r: ReactTestRenderer, s: string): boolean => all(r).some((t) => t === s);
const caption = (r: ReactTestRenderer): string =>
  r.root
    .findAll((n: any) => n.props.testID === 'pot-caption')[0]
    .findAllByType(Text)
    .map((t) => t.props.children)
    .join('');
const captionBox = (r: ReactTestRenderer) => r.root.findAll((n: any) => n.props.testID === 'pot-caption')[0];
const buttons = (r: ReactTestRenderer) => r.root.findAllByType(Pressable);
const rangeButtons = (r: ReactTestRenderer) =>
  buttons(r).filter((b: any) => b.props.accessibilityLabel === undefined);
const viewBtn = (r: ReactTestRenderer) =>
  buttons(r).filter((b: any) => typeof b.props.accessibilityLabel === 'string')[0];
const bars = (r: ReactTestRenderer) => r.root.findAllByType('Rect' as any);
const pan = (name: 'onStart' | 'onUpdate' | 'onFinalize', x = 0) =>
  act(() => {
    mockRec.pan.cb[name]({ x });
  });
const tapAt = (x: number) =>
  act(() => {
    mockRec.tap.cb.onEnd({ x });
  });
const plotNode = (r: ReactTestRenderer) => r.root.findAll((n: any) => n.props.testID === 'pot-plot')[0];
const a11yAction = (r: ReactTestRenderer, actionName: 'increment' | 'decrement') =>
  act(() => {
    plotNode(r).props.onAccessibilityAction({ nativeEvent: { actionName } });
  });
const plotLabel = (r: ReactTestRenderer): string => plotNode(r).props.accessibilityValue?.text;

describe('TablePotChart layout (no axes)', () => {
  const byId = (r: ReactTestRenderer, id: string) => r.root.findAll((n: any) => n.props.testID === id)[0];
  const countId = (r: ReactTestRenderer, id: string) => r.root.findAll((n: any) => n.props.testID === id).length;
  const rows900 = [row(0, 100), row(1, 900), row(2, 300)];
  const renderPlaceholder = (width = WIDTH): ReactTestRenderer => {
    let p!: ReactTestRenderer;
    act(() => {
      p = TestRenderer.create(<TablePotChartPlaceholder width={width} />);
    });
    return p;
  };

  it('renders no y column and no x row, in the chart and the placeholder', () => {
    for (const r of [render(rows900), renderPlaceholder()]) {
      expect(countId(r, 'pot-y-col')).toBe(0);
      expect(countId(r, 'pot-x-row')).toBe(0);
    }
    const t = all(render(rows900));
    expect(t).not.toContain('$900');
    expect(t).not.toContain('$0');
    expect(t.some((x) => /^[A-Z][a-z]{2} \d{1,2}$/.test(x))).toBe(false); // no "Jan 10" axis dates
  });

  it('range row is centered', () => {
    expect(StyleSheet.flatten(byId(render(), 'pot-range-row').props.style).justifyContent).toBe('center');
  });

  it('the gesture wraps the plot', () => {
    const gd = render(rows900).root.findAll((n: any) => n.type === 'GD')[0];
    expect(gd.findAll((n: any) => n.props.testID === 'pot-plot').length).toBeGreaterThan(0);
  });

  it('a tap at a bar center selects that bar', () => {
    const r = render(rows900);
    tapAt(slotCenter(2, 3));
    expect(caption(r).startsWith('Mar 10, 2025 · Game 3')).toBe(true);
    tapAt(0); // clear
    tapAt(slotCenter(1, 3));
    expect(caption(r).startsWith('Feb 10, 2025 · Game 2')).toBe(true);
  });

  it('a tap at x = 0 selects the first bar and at x = WIDTH - 1 the last', () => {
    const r = render(rows900);
    tapAt(0);
    expect(caption(r).startsWith('Jan 10, 2025 · Game 1')).toBe(true);
    tapAt(0); // clear
    tapAt(WIDTH - 1);
    expect(caption(r).startsWith('Mar 10, 2025 · Game 3')).toBe(true);
  });

  it('the plot view and SVG are the full width', () => {
    const r = render(rows900);
    expect(r.root.findAllByType('Svg' as any)[0].props.width).toBe(WIDTH);
    expect(StyleSheet.flatten(byId(r, 'pot-plot').props.style).width).toBe(WIDTH);
  });

  it('placeholder keeps the chart height: same head, caption, plot and range row styles', () => {
    const p = renderPlaceholder();
    const c = render(rows900);
    for (const id of ['pot-head', 'pot-caption', 'pot-plot', 'pot-range-row']) {
      expect(StyleSheet.flatten(byId(p, id).props.style)).toEqual(StyleSheet.flatten(byId(c, id).props.style));
    }
  });

  // The block's own rows, as elements: a row added to only one of the two (a spacer, a label row) changes the
  // height the tiles below sit at, so the placeholder must have the same rows with the same styles, in order.
  const blockRows = (r: ReactTestRenderer) => {
    let block: any = (byId(r, 'pot-head') as any).parent;
    while (block && !block.findAll((n: any) => n.props.testID === 'pot-range-row').length) block = block.parent;
    while (block && React.Children.toArray(block.props.children).length < 2) block = block.parent;
    return React.Children.toArray(block.props.children).map((el: any) => StyleSheet.flatten(el.props.style));
  };

  it('placeholder has the same top-level rows as the chart, with the same styles, in order', () => {
    const p = blockRows(renderPlaceholder());
    const c = blockRows(render(rows900));
    expect(c).toHaveLength(4);
    expect(p).toEqual(c);
  });
});

describe('TablePotChart', () => {
  afterEach(() => {
    mockLocale = 'en-US';
  });

  it('caption is en-US under a de-DE currency locale', () => {
    mockLocale = 'de-DE';
    const r = render([row(0, 100, 5, new Date(2026, 9, 5)), row(1, 200, 5, new Date(2026, 10, 9))]);
    expect(caption(r)).toBe('2 games · Oct 2026 – Nov 2026');
  });

  it('plot label collapses a one-month span like the caption', () => {
    mockLocale = 'de-DE';
    const r = render([row(0, 100, 5, new Date(2026, 10, 2)), row(1, 200, 5, new Date(2026, 10, 20))]);
    expect(plotLabel(r)).toContain(', Nov 2026, total');
  });

  it('renders nothing with no rows', () => {
    expect(render([]).toJSON()).toBeNull();
  });

  it('idle: headline is the window total with "tracked", caption "N games · span"', () => {
    const r = render();
    expect(has(r, '$600')).toBe(true);
    expect(has(r, 'tracked')).toBe(true);
    expect(caption(r)).toBe('3 games · Jan 2025 – Mar 2025');
  });

  it('average line label shows the window average', () => {
    expect(has(render(), 'avg $200')).toBe(true);
  });

  it('one game: one bar, no average label, caption "1 game · <date>"', () => {
    const r = render([row(0, 150)]);
    expect(bars(r)).toHaveLength(1);
    expect(r.root.findAll((n: any) => n.props.testID === 'pot-range-row').length).toBeGreaterThan(0);
    expect(all(r).some((t) => t.startsWith('avg'))).toBe(false);
    expect(r.root.findAllByType('Line' as any)).toHaveLength(0);
    expect(caption(r)).toBe('1 game · Jan 10, 2025');
  });

  it('one game last week: all three range buttons render, All is selected, none is disabled', () => {
    const r = render([row(0, 150, 5, new Date(2025, 8, 24))]);
    const btns = rangeButtons(r);
    expect(btns).toHaveLength(3);
    expect(btns.map((b: any) => texts(b.children.map((c: any) => c.children ?? c)).join(''))).toEqual([
      'Last 10',
      '1 year',
      'All',
    ]);
    expect(btns.map((b: any) => b.props.accessibilityState)).toEqual([
      { selected: false, disabled: false },
      { selected: false, disabled: false },
      { selected: true, disabled: false },
    ]);
  });

  it('one game two years ago: 1 year is disabled, Last 10 and All stay live', () => {
    const r = render([row(0, 150, 5, new Date(2023, 8, 24))]);
    expect(rangeButtons(r).map((b: any) => b.props.accessibilityState.disabled)).toEqual([false, true, false]);
  });

  it('tap selects: headline is that pot with "pot", caption date · name · N players, View game shows', () => {
    const r = render();
    tapAt(slotCenter(1, 3));
    expect(has(r, '$200')).toBe(true);
    expect(has(r, 'pot')).toBe(true);
    expect(has(r, 'tracked')).toBe(false);
    expect(caption(r)).toBe('Feb 10, 2025 · Game 2 · 5 playersView game ›');
    expect(viewBtn(r).props.accessibilityRole).toBe('button');
    expect(viewBtn(r).props.accessibilityLabel).toBe('View Game 2');
  });

  it('selected bar is full opacity and the others are dimmed', () => {
    const r = render();
    expect(bars(r).map((b: any) => b.props.opacity)).toEqual([0.85, 0.85, 0.85]);
    tapAt(slotCenter(1, 3));
    expect(bars(r).map((b: any) => b.props.opacity)).toEqual([0.35, 1, 0.35]);
  });

  it('the next tap clears the selection', () => {
    const r = render();
    tapAt(slotCenter(1, 3));
    tapAt(slotCenter(2, 3));
    expect(has(r, '$600')).toBe(true);
    expect(has(r, 'tracked')).toBe(true);
    expect(all(r).includes('View game ›')).toBe(false);
  });

  it('pan scrubs and clears on release; a plain tap\'s pan finalize keeps the tap selection', () => {
    const r = render();
    pan('onStart', slotCenter(0, 3));
    expect(has(r, '$100')).toBe(true);
    pan('onUpdate', slotCenter(2, 3));
    expect(has(r, '$300')).toBe(true);
    pan('onFinalize');
    expect(has(r, '$600')).toBe(true);
    tapAt(slotCenter(1, 3));
    pan('onFinalize');
    expect(has(r, '$200')).toBe(true);
  });

  it('pan and tap are configured like PlayerNetChart', () => {
    render();
    expect(mockRec.pan.config.activeOffsetX).toEqual([[-8, 8]]);
    expect(mockRec.pan.config.failOffsetY).toEqual([[-12, 12]]);
    expect(mockRec.pan.config.runOnJS).toEqual([true]);
    expect(mockRec.pan.cb.onBegin).toBeUndefined();
    expect(mockRec.tap.config.maxDistance).toEqual([10]);
    expect(mockRec.tap.config.runOnJS).toEqual([true]);
  });

  it('View game calls onViewGame with the selected gameId', () => {
    const onView = jest.fn();
    const r = render(rows3, onView);
    tapAt(slotCenter(2, 3));
    act(() => {
      viewBtn(r).props.onPress();
    });
    expect(onView).toHaveBeenCalledWith('g2');
  });

  it('a range switch keeps the pin when the game is in the new window', () => {
    const twelve = Array.from({ length: 12 }, (_, i) => row(i, (i + 1) * 10, 4, new Date(2024, 9 + i, 14)));
    const r = render(twelve);
    tapAt(slotCenter(4, 12));
    expect(has(r, '$50')).toBe(true);
    act(() => {
      rangeButtons(r)[0].props.onPress();
    });
    expect(has(r, 'pot')).toBe(true);
    expect(has(r, '$50')).toBe(true);
    expect(all(r).includes('View game ›')).toBe(true);
  });

  it('a range switch clears the pin when the game is not in the new window; Last 10 headline is the last 10 pots\' sum', () => {
    const twelve = Array.from({ length: 12 }, (_, i) => row(i, (i + 1) * 10, 4, new Date(2024, 9 + i, 14)));
    const r = render(twelve);
    expect(has(r, '$780')).toBe(true);
    tapAt(slotCenter(0, 12));
    expect(has(r, 'pot')).toBe(true);
    act(() => {
      rangeButtons(r)[0].props.onPress();
    });
    expect(has(r, 'tracked')).toBe(true);
    // pots 30..120 = 750
    expect(has(r, '$750')).toBe(true);
    expect(all(r).includes('View game ›')).toBe(false);
  });

  it('an emptied range falls back to All', () => {
    const rows = Array.from({ length: 3 }, (_, i) => row(i, 100, 4, new Date(2025, i, 14)));
    let r!: ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<TablePotChart rows={rows} width={WIDTH} onViewGame={() => {}} now={NOW} />);
    });
    act(() => {
      rangeButtons(r)[1].props.onPress(); // 1 year
    });
    const old = rows.map((x, i) => ({ ...x, date: new Date(2015, i, 14) }));
    expect(() => {
      act(() => {
        r.update(<TablePotChart rows={old} width={WIDTH} onViewGame={() => {}} now={NOW} />);
      });
    }).not.toThrow();
    expect(caption(r)).toBe('3 games · Jan 2015 – Mar 2015');
    expect(has(r, '$300')).toBe(true);
  });

  it('selection clears when the selected game leaves rows', () => {
    let r!: ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<TablePotChart rows={rows3} width={WIDTH} onViewGame={() => {}} now={NOW} />);
    });
    tapAt(slotCenter(2, 3));
    expect(has(r, '$300')).toBe(true);
    act(() => {
      r.update(<TablePotChart rows={rows3.slice(0, 2)} width={WIDTH} onViewGame={() => {}} now={NOW} />);
    });
    expect(has(r, 'tracked')).toBe(true);
    expect(has(r, 'pot')).toBe(false);
    expect(all(r).includes('View game ›')).toBe(false);
  });

  it('after the selected game leaves rows, one tap selects; the old selection does not return with its row', () => {
    const el = (rows: PotRow[]) => (
      <TablePotChart rows={rows} width={WIDTH} onViewGame={() => {}} now={NOW} />
    );
    let r!: ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(el(rows3));
    });
    tapAt(slotCenter(2, 3)); // selects g2 ($300)
    act(() => {
      r.update(el(rows3.slice(0, 2)));
    });
    tapAt(slotCenter(0, 2)); // one tap must select g0, not just clear a stale id
    expect(has(r, '$100')).toBe(true);
    expect(has(r, 'pot')).toBe(true);
    tapAt(slotCenter(0, 2)); // clear
    act(() => {
      r.update(el(rows3));
    });
    expect(has(r, 'tracked')).toBe(true);
    expect(has(r, 'pot')).toBe(false);
  });

  it('a stale selection is cleared even with no further tap, so it cannot reappear', () => {
    const el = (rows: PotRow[]) => (
      <TablePotChart rows={rows} width={WIDTH} onViewGame={() => {}} now={NOW} />
    );
    let r!: ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(el(rows3));
    });
    tapAt(slotCenter(2, 3));
    act(() => {
      r.update(el(rows3.slice(0, 2)));
    });
    act(() => {
      r.update(el(rows3));
    });
    expect(has(r, 'tracked')).toBe(true);
    expect(all(r).includes('View game ›')).toBe(false);
  });

  it('300 rows on All: bars render at least 1.5 wide and a tap at the right edge selects the last game', () => {
    const many = Array.from({ length: 300 }, (_, i) => row(i, 50 + (i % 7), 6, new Date(2024, 0, 1 + i)));
    const r = render(many);
    expect(bars(r)).toHaveLength(300);
    bars(r).forEach((b: any) => expect(b.props.width).toBeGreaterThanOrEqual(1.5));
    tapAt(WIDTH);
    expect(caption(r).startsWith('Oct 26, 2024 · Game 300')).toBe(true);
    tapAt(0); // clears
    tapAt(-5);
    expect(caption(r).includes('Game 1 ·')).toBe(true);
  });

  it('"1 player" singular in the selected caption', () => {
    const r = render([row(0, 100, 1), row(1, 200, 3)]);
    tapAt(slotCenter(0, 2));
    expect(caption(r)).toContain('· 1 player');
    expect(caption(r)).not.toContain('1 players');
  });

  it('the caption row keeps its height and the name truncates while View game never does', () => {
    const long = [row(0, 100, 4), { ...row(1, 200, 4), name: 'N'.repeat(60) }];
    const r = render(long);
    const before = StyleSheet.flatten(captionBox(r).props.style).height;
    tapAt(slotCenter(1, 2));
    expect(StyleSheet.flatten(captionBox(r).props.style).height).toBe(before);
    const name = captionBox(r).findAllByType(Text).find((t) => t.props.children === 'N'.repeat(60))!;
    expect(name.props.numberOfLines).toBe(1);
    expect(viewBtn(r).findAllByType(Text)[0].props.numberOfLines).toBeUndefined();
  });

  it('no inner view paints a background', () => {
    const r = render();
    tapAt(slotCenter(1, 3));
    const inner = r.root.findAllByType(View).slice(1);
    expect(inner.length).toBeGreaterThan(0);
    inner.forEach((v) => expect(StyleSheet.flatten(v.props.style).backgroundColor).toBe('transparent'));
  });

  it('plot value text names count, span, total and average; label is constant', () => {
    const r = render();
    expect(plotLabel(r)).toBe('3 games, from Jan 2025 to Mar 2025, total $600, average $200');
    expect(plotNode(r).props.accessibilityLabel).toBe('Pot per game');
  });

  describe('screen reader stepping', () => {
    const date1 = 'Jan 10, 2025';
    it('plot is adjustable with increment and decrement actions', () => {
      const p = plotNode(render()).props;
      expect(p.accessibilityRole ?? p.role).toBe('adjustable');
      const names = (p.accessibilityActions as { name: string }[]).map((a) => a.name);
      expect(names).toEqual(expect.arrayContaining(['increment', 'decrement']));
    });
    it('increment from idle selects the oldest game and shows View', () => {
      const r = render();
      a11yAction(r, 'increment');
      const l = plotLabel(r);
      expect(l.startsWith(`${date1}, Game 1, pot `)).toBe(true);
      expect(l.endsWith('game 1 of 3')).toBe(true);
      expect(l).toContain('5 players');
      expect(viewBtn(r).props.accessibilityLabel).toBe('View Game 1');
    });
    it('increment stays on the last game at the end', () => {
      const r = render();
      for (let i = 0; i < 4; i++) a11yAction(r, 'increment');
      expect(plotLabel(r).endsWith('game 3 of 3')).toBe(true);
    });
    it('decrement from idle selects the newest; repeated decrement stops at the first', () => {
      const r = render();
      a11yAction(r, 'decrement');
      expect(plotLabel(r).endsWith('game 3 of 3')).toBe(true);
      for (let i = 0; i < 4; i++) a11yAction(r, 'decrement');
      expect(plotLabel(r).endsWith('game 1 of 3')).toBe(true);
    });
    it('"1 player" is singular in the spoken label', () => {
      const r = render([row(0, 100, 1), row(1, 200, 3)]);
      a11yAction(r, 'increment');
      expect(plotLabel(r)).toContain(', 1 player, game 1 of 2');
    });
    it('label stays constant while the value text carries the selection', () => {
      const r = render();
      a11yAction(r, 'increment');
      expect(plotNode(r).props.accessibilityLabel).toBe('Pot per game');
      a11yAction(r, 'increment');
      expect(plotNode(r).props.accessibilityLabel).toBe('Pot per game');
    });
    it('idle: no activate action and no hint', () => {
      const p = plotNode(render()).props;
      expect((p.accessibilityActions as { name: string }[]).map((a) => a.name)).not.toContain('activate');
      expect(p.accessibilityHint).toBeUndefined();
    });
    it('selected: activate opens the selected game and a hint is set', () => {
      const onViewGame = jest.fn();
      const r = render(undefined, onViewGame);
      a11yAction(r, 'increment');
      const p = plotNode(r).props;
      expect((p.accessibilityActions as { name: string }[]).map((a) => a.name)).toContain('activate');
      expect(p.accessibilityHint).toBe('Double-tap to view this game');
      act(() => {
        p.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
      });
      expect(onViewGame).toHaveBeenCalledTimes(1);
      expect(onViewGame).toHaveBeenCalledWith('g0');
    });
    it('a range change keeps the selected value and hint when the game is in the new window', () => {
      const r = render(); // rows3, all inside Last 10
      a11yAction(r, 'increment');
      const before = plotLabel(r);
      expect(before.startsWith('3 games, ')).toBe(false);
      act(() => {
        rangeButtons(r)[0].props.onPress();
      });
      expect(plotLabel(r)).toBe(before);
      expect(plotNode(r).props.accessibilityHint).toBe('Double-tap to view this game');
    });
    it('a range change returns to the summary value when the selected game is not in the new window', () => {
      const twelve = Array.from({ length: 12 }, (_, i) => row(i, (i + 1) * 10, 4, new Date(2024, 9 + i, 14)));
      const r = render(twelve);
      a11yAction(r, 'increment'); // idle increment selects the oldest game, g0
      act(() => {
        rangeButtons(r)[0].props.onPress();
      });
      expect(plotLabel(r).startsWith('10 games, ')).toBe(true);
      expect(plotNode(r).props.accessibilityHint).toBeUndefined();
    });
  });

  describe('bar width cap', () => {
    const W = 335;
    const plot = W - PAD * 2;
    it('n=1 bar is capped at 28', () => {
      const b = bars(render([row(0, 100)], () => {}, W));
      expect(b).toHaveLength(1);
      expect(b[0].props.width).toBe(28);
      expect(b[0].props.x).toBeCloseTo(PAD + (plot - 28) / 2);
    });
    it('n=2 capped and centred', () => {
      const b = bars(render([row(0, 100), row(1, 200)], () => {}, W));
      const slot = plot / 2;
      b.forEach((bar, i) => {
        expect(bar.props.width).toBe(28);
        expect(bar.props.x).toBeCloseTo(PAD + i * slot + (slot - 28) / 2);
      });
    });
    it('n=10 width unchanged', () => {
      const ten = Array.from({ length: 10 }, (_, i) => row(i, 100 + i, 5, new Date(2025, 0, 1 + i)));
      const b = bars(render(ten, () => {}, W));
      expect(b).toHaveLength(10);
      b.forEach((bar) => expect(bar.props.width).toBeCloseTo((plot / 10) * 0.7));
    });
  });
  describe('loading placeholder', () => {
    const renderPlaceholder = (width = 335): ReactTestRenderer => {
      let r!: ReactTestRenderer;
      act(() => {
        r = TestRenderer.create(<TablePotChartPlaceholder width={width} />);
      });
      return r;
    };
    const byId = (r: ReactTestRenderer, id: string) => r.root.findAll((n: any) => n.props.testID === id)[0];
    const flat = (r: ReactTestRenderer, id: string) => StyleSheet.flatten(byId(r, id).props.style);

    it("placeholder uses the chart's plot height", () => {
      const r = renderPlaceholder();
      expect(byId(r, 'pot-chart-placeholder')).toBeDefined();
      const plot = flat(r, 'pot-plot');
      expect(plot.height).toBe(170);
      expect(plot.width).toBe(335);
      expect(has(r, '—')).toBe(true);
      expect(has(r, 'tracked')).toBe(true);
      expect(bars(r)).toHaveLength(0);
    });

    it('placeholder and one-game chart share the frame styles', () => {
      const p = renderPlaceholder(WIDTH);
      const c = render([row(0, 150)]);
      for (const id of ['pot-head', 'pot-caption', 'pot-plot', 'pot-range-row']) {
        expect(flat(p, id)).toEqual(flat(c, id));
      }
    });

    it('placeholder and chart share the frame styles', () => {
      const p = renderPlaceholder(WIDTH);
      const c = render(rows3);
      for (const id of ['pot-head', 'pot-caption', 'pot-plot', 'pot-range-row']) {
        expect(flat(p, id)).toEqual(flat(c, id));
      }
    });
  });
});
