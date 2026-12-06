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
    Circle: mk('Circle'),
    Defs: mk('Defs'),
    Filter: mk('Filter'),
    FeGaussianBlur: mk('FeGaussianBlur'),
  };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));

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
    GestureDetector: ({ children }: any) => R.createElement(R.Fragment, null, children),
    GestureHandlerRootView: 'View',
  };
});

let mockLocale = 'en-US';
jest.mock('@/contexts/CurrencyContext', () => ({
  useCurrency: () => ({
    formatAmount: (n: number) => '$' + n,
    formatAmountCompact: (n: number) => 'k' + n,
    formatAmountCompactScaled: (n: number) => 'SCALED' + n,
    meta: { locale: mockLocale },
  }),
}));

import PlayerNetChart from '@/components/PlayerNetChart';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { gameIndexAtX, gameX, PAD, samplePoints, X_INSET_RIGHT, yScale } from '@/utils/netChart';

const NETS = [10, -20, 30, -5, 15, -8, 12, 40, -30, 20, 5, -10];
// Oct 14 2024 ... Sep 14 2025, one game a month
const rows12 = NETS.map((net, i) => ({
  gameId: `g${i}`,
  gameName: `Game ${i + 1}`,
  date: new Date(2024, 9 + i, 14),
  net,
  buyIn: 50,
}));
const NOW = new Date(2025, 9, 1);

const WIDTH = 348; // plot 348 (no y-label column), inner 342
const INNER = WIDTH - 6;

const render = (rows = rows12, now = NOW): ReactTestRenderer => {
  let r!: ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<PlayerNetChart rows={rows} width={WIDTH} now={now} />);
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

const pan = (name: 'onStart' | 'onUpdate' | 'onFinalize', x = 0) =>
  act(() => {
    mockRec.pan.cb[name]({ x });
  });
const tapAt = (x: number) =>
  act(() => {
    mockRec.tap.cb.onEnd({ x });
  });
const a11yNode = (r: ReactTestRenderer) =>
  r.root.findAll(
    (n: any) =>
      typeof n.props.accessibilityLabel === 'string' &&
      n.props.accessibilityLabel.startsWith('Net over time'),
  )[0];
const readout = (r: ReactTestRenderer): string =>
  readoutBox(r)
    .findAllByType(Text)
    .map((t) => t.props.children)
    .join('');
const readoutParts = (r: ReactTestRenderer): string[] =>
  readoutBox(r)
    .findAllByType(Text)
    .map((t) => t.props.children);
const readoutBox = (r: ReactTestRenderer) =>
  r.root.findAll((n: any) => n.props.testID === 'net-readout')[0];
const buttons = (r: ReactTestRenderer) => r.root.findAllByType(Pressable);

describe('PlayerNetChart', () => {
  beforeEach(() => {
    mockLocale = 'en-US';
  });
  it('headline shows the all-games total and the date-span caption', () => {
    const r = render();
    expect(has(r, '+$59')).toBe(true);
    expect(has(r, 'Oct 2024 – Sep 2025')).toBe(true);
  });

  it('pan onUpdate at gameX(4) shows game 5 running net, its date, name and signed night net', () => {
    const r = render();
    pan('onStart', 0);
    pan('onUpdate', gameX(4, INNER, 12));
    expect(has(r, '+$30')).toBe(true); // running net after game 5
    expect(readout(r)).toBe('Feb 14, 2025 · Game 5+$15');
  });

  it('onFinalize clears the readout and restores the total', () => {
    const r = render();
    pan('onStart', gameX(4, INNER, 12));
    pan('onUpdate', gameX(4, INNER, 12));
    pan('onFinalize');
    expect(all(r).some((t) => t.includes('Game 5'))).toBe(false);
    expect(has(r, '+$59')).toBe(true);
  });

  it('a pan finalize with no prior onStart (a plain tap) keeps the tapped selection', () => {
    const r = render();
    tapAt(gameX(4, INNER, 12));
    expect(readout(r)).toBe('Feb 14, 2025 · Game 5+$15');
    pan('onFinalize');
    expect(readout(r)).toBe('Feb 14, 2025 · Game 5+$15');
  });

  it('an emptied range window falls back to All games instead of throwing', () => {
    let r!: ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<PlayerNetChart rows={rows12} width={WIDTH} now={NOW} />);
    });
    act(() => {
      buttons(r)[1].props.onPress();
    });
    expect(has(r, 'Oct 2024 – Sep 2025')).toBe(true);
    const old = rows12.map((row, i) => ({ ...row, date: new Date(2015, i, 14) }));
    expect(() => {
      act(() => {
        r.update(<PlayerNetChart rows={old} width={WIDTH} now={NOW} />);
      });
    }).not.toThrow();
    expect(has(r, 'Jan 2015 – Dec 2015')).toBe(true);
    expect(has(r, '+$59')).toBe(true);
  });

  it('pan is built with activeOffsetX([-8, 8]) and failOffsetY([-12, 12]) and runOnJS(true)', () => {
    render();
    expect(mockRec.pan.config.activeOffsetX).toEqual([[-8, 8]]);
    expect(mockRec.pan.config.failOffsetY).toEqual([[-12, 12]]);
    expect(mockRec.pan.config.runOnJS).toEqual([true]);
  });

  it('tap is built with maxDistance(10) and runOnJS(true)', () => {
    render();
    expect(mockRec.tap.config.maxDistance).toEqual([10]);
    expect(mockRec.tap.config.runOnJS).toEqual([true]);
  });

  it('pan has no onBegin callback', () => {
    render();
    expect(mockRec.pan.cb.onBegin).toBeUndefined();
  });

  it('a tap selects a game; the next tap, on a different game, clears it', () => {
    const r = render();
    tapAt(gameX(4, INNER, 12));
    expect(readout(r)).toBe('Feb 14, 2025 · Game 5+$15');
    tapAt(gameX(9, INNER, 12));
    expect(readoutParts(r)).toEqual(['Oct 2024 – Sep 2025', '12 games']);
    expect(has(r, '+$59')).toBe(true);
  });

  it('the block has no card: no fill, border, radius or padding', () => {
    const s = StyleSheet.flatten(render().root.findAllByType(View)[0].props.style);
    expect(s.backgroundColor).toBe('transparent');
    expect(s.borderWidth).toBeUndefined();
    expect(s.borderRadius).toBeUndefined();
    expect(s.padding).toBeUndefined();
  });

  it('headline is 28pt', () => {
    const r = render();
    const head = r.root.findAll((n: any) => n.type === Text && n.props.children === '+$59')[0];
    expect(StyleSheet.flatten(head.props.style).fontSize).toBe(28);
  });

  it('no view inside the block paints its own background over the sheet', () => {
    const inner = render().root.findAllByType(View).slice(1);
    expect(inner.length).toBeGreaterThan(0);
    inner.forEach((v) => expect(StyleSheet.flatten(v.props.style).backgroundColor).toBe('transparent'));
  });

  it('idle, the readout row shows the range caption; selecting a game replaces it', () => {
    const r = render();
    expect(readoutParts(r)).toEqual(['Oct 2024 – Sep 2025', '12 games']);
    tapAt(gameX(4, INNER, 12));
    expect(readout(r)).toBe('Feb 14, 2025 · Game 5+$15');
    expect(readoutParts(r).some((t) => /games?$/.test(t))).toBe(false);
    expect(all(r).filter((t) => t === 'Oct 2024 – Sep 2025')).toHaveLength(0);
  });

  it('idle readout follows a range change', () => {
    const r = render();
    expect(readoutParts(r)).toEqual(['Oct 2024 – Sep 2025', '12 games']);
    act(() => {
      buttons(r)[0].props.onPress();
    });
    expect(readoutParts(r)).toEqual(['Dec 2024 – Sep 2025', '10 games']);
  });

  it('the idle count sits right of a flexing caption, both in the caption style', () => {
    const parts = readoutBox(render()).findAllByType(Text);
    const [cap, count] = parts.map((t) => StyleSheet.flatten(t.props.style));
    expect(cap.flex).toBe(1);
    expect(count.fontSize).toBe(cap.fontSize);
    expect(count.color).toBe(cap.color);
  });

  it('a window count is singular for one game and plural otherwise', () => {
    const r = render(rows12.slice(0, 2));
    act(() => {
      buttons(r)[0].props.onPress();
    });
    expect(readoutParts(r)[1]).toBe('2 games');
    expect(readoutParts(render([rows12[0]]))[1]).toBe('1 game');
  });

  it('after the All fallback the count matches the fallback window, not the pressed button', () => {
    let r!: ReactTestRenderer;
    const two = rows12.slice(0, 11);
    act(() => {
      r = TestRenderer.create(<PlayerNetChart rows={two} width={WIDTH} now={NOW} />);
    });
    act(() => {
      buttons(r)[1].props.onPress(); // 1 year
    });
    const old = rows12.slice(0, 3).map((row, i) => ({ ...row, date: new Date(2015, i, 14) }));
    act(() => {
      r.update(<PlayerNetChart rows={old} width={WIDTH} now={NOW} />);
    });
    expect(readoutParts(r)).toEqual(['Jan 2015 – Mar 2015', '3 games']);
  });

  it('selected readout has no separator before the amount', () => {
    const r = render();
    tapAt(gameX(4, INNER, 12));
    const t = readoutBox(r).findAllByType(Text).map((x) => x.props.children);
    expect(t[t.length - 1]).toBe('+$15');
    expect(t[0]).toBe('Feb 14, 2025 · ');
  });

  it("the selected night's amount is coloured by that night's sign, not the line's", () => {
    const r = render(); // window total +$59, so the line is green
    const amountColor = () => {
      const t = readoutBox(r).findAllByType(Text);
      return StyleSheet.flatten(t[t.length - 1].props.style).color;
    };
    tapAt(gameX(1, INNER, 12)); // Game 2: -$20
    expect(readoutParts(r)[1]).toBe('Game 2');
    expect(amountColor()).toBe(Colors.dark.statDown);
    tapAt(gameX(1, INNER, 12)); // a second tap clears the selection
    tapAt(gameX(4, INNER, 12)); // Game 5: +$15
    expect(amountColor()).toBe(Colors.dark.statUp);
  });

  it('range buttons are text only; the active label is purp and semibold', () => {
    const r = render();
    const btns = buttons(r);
    btns.forEach((b) => expect(StyleSheet.flatten(b.props.style).backgroundColor).toBeUndefined());
    const label = (i: number) => StyleSheet.flatten(btns[i].findAllByType(Text)[0].props.style);
    expect(label(2).color).toBe(Colors.dark.purp);
    expect(label(2).fontWeight).toBe('600');
    expect(label(0).color).toBe('rgba(255,255,255,0.5)');
    expect(label(1).color).toBe('rgba(255,255,255,0.5)');
  });

  it('the range row is centered', () => {
    const r = render();
    const rowNode = r.root.findAll((n: any) => StyleSheet.flatten(n.props.style)?.gap === 20)[0];
    expect(StyleSheet.flatten(rowNode.props.style).justifyContent).toBe('center');
  });

  it('each range button is at least 44pt tall and 44pt wide', () => {
    const btns = buttons(render());
    expect(btns).toHaveLength(3);
    btns.forEach((b) => {
      const st = StyleSheet.flatten(b.props.style);
      expect(st.minHeight).toBe(44);
      expect(st.minWidth).toBe(44);
      expect(st.alignItems).toBe('center');
    });
  });

  it('the readout row is mounted with the same height whether or not a game is selected', () => {
    const r = render();
    const h = () => StyleSheet.flatten(readoutBox(r).props.style).height;
    const before = h();
    tapAt(gameX(4, INNER, 12));
    expect(readout(r)).not.toBe('');
    expect(h()).toBe(before);
    expect(before).toBeGreaterThan(0);
  });

  it('a 50-char game name keeps the night net in its own Text, outside the flexing name', () => {
    const name = 'N'.repeat(50);
    const long = rows12.map((row, i) => (i === 4 ? { ...row, gameName: name } : row));
    const r = render(long);
    tapAt(gameX(4, INNER, 12));
    const parts = readoutBox(r).findAllByType(Text);
    expect(parts).toHaveLength(3);
    expect(parts[1].props.children).toBe(name);
    expect(parts[1].props.numberOfLines).toBe(1);
    expect(StyleSheet.flatten(parts[1].props.style).flex).toBe(1);
    expect(parts[2].props.children).toBe('+$15');
    expect(StyleSheet.flatten(parts[2].props.style).flexShrink).toBe(0);
    expect(StyleSheet.flatten(parts[2].props.style).marginLeft).toBe(8);
  });

  it('Last 10 rebases: headline equals the sum of the last 10 nets, date-span caption', () => {
    const r = render();
    act(() => {
      buttons(r)[0].props.onPress();
    });
    expect(has(r, '+$69')).toBe(true);
    expect(has(r, 'Dec 2024 – Sep 2025')).toBe(true);
  });

  it('1 year is disabled when no game is within 365 days', () => {
    const r = render(rows12, new Date(2030, 0, 1));
    const btns = buttons(r);
    expect(btns[1].props.accessibilityState).toEqual({ selected: false, disabled: true });
    expect(btns[2].props.accessibilityState).toEqual({ selected: true, disabled: false });
  });

  it('a range switch keeps the pin when the game is in the new window; headline is its running net there', () => {
    const r = render();
    tapAt(gameX(4, INNER, 12));
    expect(readout(r)).toBe('Feb 14, 2025 · Game 5+$15');
    expect(has(r, '+$30')).toBe(true);
    act(() => {
      buttons(r)[0].props.onPress();
    });
    expect(readout(r)).toBe('Feb 14, 2025 · Game 5+$15');
    expect(has(r, '+$40')).toBe(true);
  });

  it('switching back to All keeps the pin and restores its All running net', () => {
    const r = render();
    tapAt(gameX(4, INNER, 12));
    act(() => {
      buttons(r)[0].props.onPress();
    });
    act(() => {
      buttons(r)[2].props.onPress();
    });
    expect(readout(r)).toBe('Feb 14, 2025 · Game 5+$15');
    expect(has(r, '+$30')).toBe(true);
  });

  it('a range switch clears the pin when the game is not in the new window', () => {
    const r = render();
    tapAt(gameX(0, INNER, 12));
    expect(readout(r)).toBe('Oct 14, 2024 · Game 1+$10');
    act(() => {
      buttons(r)[0].props.onPress();
    });
    expect(all(r).some((t) => t.includes('·'))).toBe(false);
    expect(has(r, '+$69')).toBe(true);
  });

  it('a pin dropped by a range switch does not come back when switching back to All', () => {
    const r = render();
    tapAt(gameX(0, INNER, 12));
    act(() => {
      buttons(r)[0].props.onPress();
    });
    act(() => {
      buttons(r)[2].props.onPress();
    });
    expect(all(r).some((t) => t.includes('·'))).toBe(false);
  });

  it('a tap after a range switch dropped the pin selects', () => {
    const r = render();
    tapAt(gameX(0, INNER, 12));
    act(() => {
      buttons(r)[0].props.onPress();
    });
    tapAt(gameX(0, INNER, 10)); // first game of Last 10 = Game 3
    expect(readout(r)).toBe('Dec 14, 2024 · Game 3+$30');
  });

  it('a pinned game that disappears from rows clears the selection', () => {
    const r = render();
    tapAt(gameX(4, INNER, 12));
    const without = rows12.filter((x) => x.gameId !== 'g4');
    act(() => {
      r.update(<PlayerNetChart rows={without} width={WIDTH} now={NOW} />);
    });
    expect(all(r).some((t) => t.includes('·'))).toBe(false);
  });

  it('range buttons stay live for a 1-game player', () => {
    const r = render([{ ...rows12[0], date: new Date(2025, 8, 24) }]);
    expect(buttons(r)).toHaveLength(3);
    expect(buttons(r).map((b: any) => b.props.accessibilityState.disabled)).toEqual([false, false, false]);
    expect(has(r, '+$10')).toBe(true);
  });

  it('renders no y labels and no x date labels', () => {
    const r = render();
    const t = all(r);
    expect(t.some((x) => /^k-?\d/.test(x))).toBe(false);
    expect(t.some((x) => x.startsWith('SCALED'))).toBe(false);
    for (const lbl of ["Oct '24", "Sep '25", 'Oct 14', 'Mar 14']) expect(t).not.toContain(lbl);
    const oneYear = rows12.slice(3, 6).map((row, i) => ({ ...row, date: new Date(2025, i, 14) }));
    const w = all(render(oneYear));
    for (const lbl of ['Jan 14', 'Feb 14', 'Mar 14']) expect(w).not.toContain(lbl);
  });

  it('the plot view and the chart SVG span the full width', () => {
    const r = render();
    expect(StyleSheet.flatten(a11yNode(r).props.style).width).toBe(WIDTH);
    expect(r.root.findAllByType('Svg' as any)[0].props.width).toBe(WIDTH);
  });

  it('a tap at x = 0 selects the first game and at x = WIDTH - 1 the last', () => {
    const r = render();
    tapAt(0);
    expect(readout(r)).toBe('Oct 14, 2024 · Game 1+$10');
    tapAt(0); // clears
    tapAt(WIDTH - 1);
    expect(readout(r)).toBe('Sep 14, 2025 · Game 12$-10');
  });

  it('chart accessibilityLabel names the game count, date range and total', () => {
    const r = render();
    const node = a11yNode(r);
    expect(node.props.accessibilityLabel).toBe(
      'Net over time, 12 games, from Oct 2024 to Sep 2025, ending +$59',
    );
    const one = render([rows12[0]]);
    const n1 = a11yNode(one);
    expect(n1.props.accessibilityLabel).toBe('Net over time, 1 game, Oct 2024, +$10');
  });

  it('a drag across the half-step boundary (inner width) switches games at the inner-width boundary', () => {
    // 4 games, narrow chart: step is 36px, the 6px inset is a real fraction of it.
    const four = rows12.slice(0, 4);
    const w = 6 + 144; // inner 144
    let r!: ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<PlayerNetChart rows={four} width={w} now={NOW} />);
    });
    const inner = 144;
    // Boundary between games 2 and 3 over the INNER width is (1 + 1.5) * step. One px above it must
    // select game 3; a gesture using the wider plot width would still pick game 2.
    const boundary = ((1 + 1.5) * inner) / 4;
    pan('onStart', boundary - 1);
    expect(all(r).some((t) => t.includes('Game 2'))).toBe(true);
    pan('onUpdate', boundary + 1);
    expect(all(r).some((t) => t.includes('Game 3'))).toBe(true);
    expect(all(r).some((t) => t.includes('Game 2'))).toBe(false);
  });

  it('the pan-active flag resets: drag, then tap select, then a bare pan finalize keeps the tap', () => {
    const r = render();
    pan('onStart', 0);
    pan('onUpdate', gameX(2, INNER, 12));
    pan('onFinalize');
    tapAt(gameX(4, INNER, 12));
    pan('onFinalize');
    expect(readout(r)).toBe('Feb 14, 2025 · Game 5+$15');
  });

  it('cursor Line x equals gameX(i, innerWidth, n) and feeding that x back selects i', () => {
    const r = render();
    const i = 7;
    const x = gameX(i, INNER, 12);
    expect(gameIndexAtX(x, INNER, 12)).toBe(i);
    pan('onStart', x);
    const cursor = r.root
      .findAllByType('Line' as any)
      .find((l: any) => l.props.stroke === 'rgba(255,255,255,0.35)')!;
    expect(cursor.props.x1).toBeCloseTo(x, 5);
    // running net after game 8: 10-20+30-5+15-8+12+40 = 74
    expect(has(r, '+$74')).toBe(true);
    expect(readout(r)).toBe('May 14, 2025 · Game 8+$40');
  });

  it('a11y dates use the same en-US format as the visible dates, whatever the currency locale', () => {
    mockLocale = 'de-DE';
    const r = render();
    expect(a11yNode(r).props.accessibilityLabel).toBe(
      'Net over time, 12 games, from Oct 2024 to Sep 2025, ending +$59',
    );
  });

  it('a single-game chart a11y label also uses the en-US month format, whatever the currency locale', () => {
    mockLocale = 'de-DE';
    const r = render([rows12[0]]);
    expect(a11yNode(r).props.accessibilityLabel).toBe('Net over time, 1 game, Oct 2024, +$10');
  });

  it('idle caption is en-US under a de-DE currency locale', () => {
    mockLocale = 'de-DE';
    const r = render([
      { ...rows12[0], date: new Date(2026, 9, 5) },
      { ...rows12[1], date: new Date(2026, 10, 9) },
    ]);
    expect(has(r, 'Oct 2026 – Nov 2026')).toBe(true);
  });

  it('a11y label collapses a one-month span like the caption', () => {
    mockLocale = 'de-DE';
    const r = render([
      { ...rows12[0], date: new Date(2026, 10, 2) },
      { ...rows12[1], date: new Date(2026, 10, 20) },
    ]);
    const label = a11yNode(r).props.accessibilityLabel;
    expect(label).toContain('Nov 2026');
    expect(label).not.toContain('from Nov 2026 to Nov 2026');
  });

  it('dragging within one game does not re-render the chart', () => {
    let commits = 0;
    act(() => {
      TestRenderer.create(
        <React.Profiler
          id="c"
          onRender={() => {
            commits += 1;
          }}
        >
          <PlayerNetChart rows={rows12} width={WIDTH} now={NOW} />
        </React.Profiler>,
      );
    });
    const x = gameX(3, INNER, 12);
    pan('onStart', x);
    const afterSelect = commits;
    for (let i = 0; i < 10; i++) pan('onUpdate', x + (i % 3) - 1);
    expect(commits).toBe(afterSelect);
  });
});

describe('PlayerNetChart access states', () => {
  const mkRows = (nets: number[]) =>
    nets.map((net, i) => ({
      gameId: `a${i}`,
      gameName: `G${i}`,
      date: new Date(2025, i, 10),
      net,
      buyIn: 50,
    }));
  const renderAccess = (nets: number[], access: 'open' | 'tagged' | 'locked', onLockedPress?: () => void) => {
    let r!: ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(
        <PlayerNetChart rows={mkRows(nets)} width={WIDTH} now={NOW} access={access} onLockedPress={onLockedPress} />,
      );
    });
    return r;
  };
  const headline = (r: ReactTestRenderer, text: string) =>
    r.root.findAllByType(Text).find((t) => t.props.children === text);
  const samplePath = (up: boolean): string => {
    const s = samplePoints(up);
    const { yOf } = yScale(s, 180, PAD);
    const inner = WIDTH - X_INSET_RIGHT;
    return [
      `M0 ${yOf(0).toFixed(2)}`,
      ...s.map((v, i) => `L${gameX(i, inner, 12).toFixed(2)} ${yOf(v).toFixed(2)}`),
    ].join(' ');
  };
  const pathOf = (r: ReactTestRenderer) => r.root.findAll((n: any) => n.type === 'Path')[0];
  const spacers = (r: ReactTestRenderer) =>
    r.root.findAllByType(View).filter((n) => n.props.testID === 'locked-range-spacer');

  it('locked shows the real total, no range buttons, and the plot press calls onLockedPress', () => {
    const onLockedPress = jest.fn();
    const r = renderAccess([50, -20, 30], 'locked', onLockedPress);
    expect(has(r, '+$60')).toBe(true);
    for (const t of ['Last 10', '1 year', 'All']) expect(has(r, t)).toBe(false);
    const plot = r.root.findAllByType(Pressable)[0];
    expect(plot.props.accessibilityRole).toBe('button');
    expect(plot.props.accessibilityLabel).toBe('Net over time chart, Pro stat');
    expect(plot.props.accessibilityHint).toBe('Double-tap to see Pro');
    act(() => plot.props.onPress());
    expect(onLockedPress).toHaveBeenCalledTimes(1);
  });

  it('sample line falls and is red for a negative net', () => {
    const a = renderAccess([-50, 10], 'locked');
    const b = renderAccess([-5, -90, 3], 'locked');
    const head = headline(a, '$-40');
    expect(StyleSheet.flatten(head!.props.style).color).toBe(Colors.dark.statDown);
    expect(pathOf(a).props.stroke).toBe(Colors.dark.statDown);
    expect(pathOf(a).props.d).toBe(samplePath(false));
    expect(pathOf(b).props.d).toBe(pathOf(a).props.d);
  });

  it('zero net rises in the neutral colour', () => {
    const r = renderAccess([20, -20], 'locked');
    const head = headline(r, '$0');
    expect(StyleSheet.flatten(head!.props.style).color).toBe(Colors.dark.text);
    expect(pathOf(r).props.stroke).toBe(Colors.dark.text);
    expect(pathOf(r).props.d).toBe(samplePath(true));
  });

  it('locked plot: blurred sample line and lock badge', () => {
    const r = renderAccess([50, -20, 30], 'locked');
    const filter = r.root.findAll((n: any) => n.type === 'Filter')[0];
    expect(filter.props.id).toBe('lockedBlur');
    const blurs = r.root.findAll((n: any) => n.type === 'FeGaussianBlur');
    expect(blurs.map((b) => b.props.stdDeviation)).toEqual([16, 16]);
    const path = pathOf(r);
    expect(path.props.filter).toBe('url(#lockedBlur)');
    expect(path.props.strokeOpacity).toBe(0.55);
    expect(path.props.strokeWidth).toBe(8);
    const plot = r.root.findAll((n: any) => n.props.testID === 'locked-plot')[0];
    const icons = plot.findAll((n: any) => n.type === 'Ionicons');
    expect(icons).toHaveLength(1);
    expect(icons[0].props.name).toBe('lock-closed');
  });

  it('reserves the range row from 1 game up', () => {
    expect(spacers(renderAccess([10], 'locked'))).toHaveLength(1);
    expect(spacers(renderAccess([10, 5], 'locked'))).toHaveLength(1);
  });

  it('tagged shows a PRO tag, all range buttons and ", Pro" in the a11y label', () => {
    const r = renderAccess([10, 5, -3], 'tagged');
    expect(has(r, 'PRO')).toBe(true);
    for (const t of ['Last 10', '1 year', 'All']) expect(has(r, t)).toBe(true);
    expect(a11yNode(r).props.accessibilityLabel.endsWith(', Pro')).toBe(true);
  });
});

// Heagen's pick 1A (2026-12-06): with a title the head row is name left, net right, both 28pt bold.
describe('title head row', () => {
  const ProTag = require('@/components/ProTag').default;
  const mk = (nets: number[]) =>
    nets.map((net, i) => ({ gameId: `t${i}`, gameName: `T${i}`, date: new Date(2025, i, 10), net, buyIn: 50 }));
  const renderTitled = (access: 'open' | 'tagged' | 'locked' = 'open', title: string | null = 'Doyle') => {
    let r!: ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(
        <PlayerNetChart rows={mk([10, 5])} width={WIDTH} now={NOW} access={access} title={title ?? undefined} />,
      );
    });
    return r;
  };
  const textOf = (r: ReactTestRenderer, s: string) => r.root.findAllByType(Text).find((t) => t.props.children === s)!;
  /** The nearest ancestor of the name laid out as a row (the head row View). */
  const rowOf = (r: ReactTestRenderer) => {
    let n: any = (textOf(r, 'Doyle') as any).parent;
    while (n && StyleSheet.flatten(n.props.style)?.flexDirection !== 'row') n = n.parent;
    return n;
  };

  it('puts the name first and the net last in one row, both 28pt bold', () => {
    const r = renderTitled();
    const row = rowOf(r);
    expect(StyleSheet.flatten(row.props.style).flexDirection).toBe('row');
    const kids = row.findAllByType(Text).map((t: any) => t.props.children);
    expect(kids).toEqual(['Doyle', '+$15']);
    const name = StyleSheet.flatten(textOf(r, 'Doyle').props.style);
    const net = StyleSheet.flatten(textOf(r, '+$15').props.style);
    expect([name.fontSize, name.fontWeight, net.fontSize, net.fontWeight]).toEqual([28, 'bold', 28, 'bold']);
    expect(name.color).toBe(Colors.dark.textPrimary);
    expect(net.color).toBe(Colors.dark.statUp);
  });

  it('truncates the name and never shrinks the net', () => {
    const r = renderTitled();
    expect(textOf(r, 'Doyle').props.numberOfLines).toBe(1);
    const name = StyleSheet.flatten(textOf(r, 'Doyle').props.style);
    // Shrinks to truncate but never grows: a growing name would push the PRO tag against the net.
    expect(name.flexShrink).toBe(1);
    expect(name.flex ?? 0).toBe(0);
    expect(name.flexGrow ?? 0).toBe(0);
    expect(StyleSheet.flatten(textOf(r, '+$15').props.style).flexShrink).toBe(0);
  });

  it('tagged puts the PRO tag in the row after the name, not floating at the top right', () => {
    const r = renderTitled('tagged');
    const tags = r.root.findAllByType(ProTag);
    expect(tags).toHaveLength(1);
    expect(rowOf(r).findAllByType(ProTag)).toHaveLength(1);
  });

  it('without a title the tagged chart keeps its floating PRO tag and the net alone', () => {
    const r = renderTitled('tagged', null);
    expect(r.root.findAllByType(ProTag)).toHaveLength(1);
    expect(has(r, 'Doyle')).toBe(false);
    let n: any = (r.root.findAllByType(ProTag)[0] as any).parent;
    while (n && StyleSheet.flatten(n.props.style)?.position == null) n = n.parent;
    expect(StyleSheet.flatten(n.props.style).position).toBe('absolute');
  });

  it('locked keeps the name beside the real net', () => {
    const r = renderTitled('locked');
    expect(rowOf(r).findAllByType(Text).map((t: any) => t.props.children)).toEqual(['Doyle', '+$15']);
  });
});
