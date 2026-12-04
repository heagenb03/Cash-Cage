import React from 'react';
import TestRenderer, { act, ReactTestInstance } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));

import PaywallContent from '@/components/paywall/PaywallContent';

const PLANS = {
  monthly: { priceString: '$1.99', price: 1.99, pricePerMonthString: '$1.99' },
  annual: { priceString: '$10.99', price: 10.99, pricePerMonthString: '$0.92' },
  lifetime: { priceString: '$17.99', price: 17.99, pricePerMonthString: null },
};
const LIMITS = { freeSaved: 15, proSaved: 200, freePlayers: 12, proPlayers: 50, freeHistory: 10 };

function baseProps(over: Record<string, unknown> = {}) {
  return {
    label: 'TRIAL ENDED',
    headline: 'Every stat from your 15 games',
    plans: PLANS,
    limits: LIMITS,
    offeringsState: 'ready' as const,
    selected: 'annual' as const,
    onSelect: jest.fn(),
    onPurchase: jest.fn(),
    onRetry: jest.fn(),
    onRestore: jest.fn(),
    purchasing: false,
    restoring: false,
    error: '',
    os: 'ios',
    width: 400,
    ...over,
  };
}

function render(over: Record<string, unknown> = {}) {
  const props = baseProps(over);
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<PaywallContent {...(props as any)} />);
  });
  return { root: r.root, props };
}

function texts(root: ReactTestInstance): string[] {
  const out: string[] = [];
  const walk = (n: any) => {
    if (typeof n === 'string') return;
    n.children.forEach((c: any) => {
      if (typeof c === 'string') out.push(c);
      else walk(c);
    });
  };
  walk(root);
  return out;
}

function byTestId(root: ReactTestInstance, id: string): ReactTestInstance {
  const hits = root.findAll((n: any) => (n.props.testID === id || n.props['data-testid'] === id) && typeof n.type === 'string');
  if (hits.length === 0) throw new Error(`no host node ${id}`);
  return hits[0];
}

function press(root: ReactTestInstance, id: string) {
  const node = root.findAll((n) => n.props.testID === id && typeof n.props.onPress === 'function')[0];
  act(() => node.props.onPress());
}

function labelOf(root: ReactTestInstance, id: string): string {
  const props = byTestId(root, id).props;
  return props['aria-label'] ?? props.accessibilityLabel;
}

describe('PaywallContent', () => {
  it('shows the label and headline', () => {
    const { root } = render();
    const t = texts(root);
    expect(t).toContain('TRIAL ENDED');
    expect(t).toContain('Every stat from your 15 games');
  });

  it('shows the six table rows with the limits', () => {
    const t = texts(render().root);
    for (const s of ['15', '200', '12', '50', 'Last 10', 'Player stats', 'Basic', 'Bulk manage players']) {
      expect(t).toContain(s);
    }
  });

  it('annual card shows price, per-month sub-line and Save pill; lifetime has no Save', () => {
    const { root } = render();
    const t = texts(root);
    expect(t).toContain('$10.99');
    expect(t).toContain('Billed yearly · $0.92/mo');
    expect(t).toContain('Save 54%');
    expect(t).toContain('Pay once');
    expect(t.filter((s) => /^Save \d+%$/.test(s))).toEqual(['Save 54%']);
  });

  it('renewal line follows the selected plan', () => {
    expect(texts(render().root)).toContain(
      'Renews at $10.99/year until you cancel in App Store settings.',
    );
    expect(texts(render({ selected: 'lifetime' }).root)).toContain('One payment. Never renews.');
    expect(texts(render({ os: 'android' }).root)).toContain(
      'Renews at $10.99/year until you cancel in Google Play settings.',
    );
  });

  it('pressing Monthly selects it; pressing Get Pro purchases', () => {
    const { root, props } = render();
    press(root, 'plan-monthly');
    expect(props.onSelect).toHaveBeenCalledWith('monthly');
    press(root, 'get-pro');
    expect(props.onPurchase).toHaveBeenCalledTimes(1);
  });

  it('missing monthly price: no Save text, no crash', () => {
    const { root } = render({ plans: { ...PLANS, monthly: null } });
    expect(texts(root).some((s) => /^Save \d+%$/.test(s))).toBe(false);
  });

  it('drops the per-month part when pricePerMonthString is null', () => {
    const { root } = render({
      plans: { ...PLANS, annual: { ...PLANS.annual, pricePerMonthString: null } },
    });
    expect(texts(root)).toContain('Billed yearly');
  });

  it('failed offerings: Prices unavailable, retry works, no prices, Get Pro disabled', () => {
    const { root, props } = render({ offeringsState: 'failed', plans: { monthly: null, annual: null, lifetime: null } });
    const t = texts(root);
    expect(t).toContain('Prices unavailable');
    expect(t).toContain('Try again');
    expect(t.some((s) => s.includes('$'))).toBe(false);
    press(root, 'retry');
    expect(props.onRetry).toHaveBeenCalledTimes(1);
    const pro = root.findAll((n) => n.props.testID === 'get-pro' && typeof n.props.onPress === 'function')[0];
    act(() => pro.props.onPress?.());
    expect(props.onPurchase).not.toHaveBeenCalled();
  });

  it('never says Apple ID or Best Value', () => {
    const joined = texts(render().root).join(' ');
    expect(joined).not.toContain('Apple ID');
    expect(joined).not.toContain('Best Value');
  });

  it('table rows and the Annual card read as one element', () => {
    const { root } = render();
    expect(labelOf(root, 'row-saved')).toBe('Saved players, free 15, Pro 200');
    expect(labelOf(root, 'row-csv')).toBe('CSV export, Pro only');
    expect(labelOf(root, 'plan-annual')).toBe('Annual, $10.99 per year, save 54%');
  });
});

describe('value columns fit their longest word (bug-645)', () => {
  const { fitColumnWidth } = jest.requireActual('@/components/paywall/PaywallContent');
  const widthOf = (n: ReactTestInstance) => {
    const flat = ([] as any[]).concat(n.props.style).flat(Infinity).filter(Boolean);
    return Object.assign({}, ...flat).width;
  };
  // Outermost instance per testID (react-native-web host nodes drop testID).
  const boxes = (root: ReactTestInstance, prefix: string) => {
    const byId = new Map<string, ReactTestInstance>();
    root
      .findAll((n) => typeof n.props.testID === 'string' && n.props.testID.startsWith(prefix))
      .forEach((n) => {
        if (!byId.has(n.props.testID)) byId.set(n.props.testID, n);
      });
    return [...byId.values()];
  };

  it('fitColumnWidth keeps the minimum until a value plus padding needs more', () => {
    expect(fitColumnWidth(72, [])).toBe(72);
    expect(fitColumnWidth(72, [42, 59])).toBe(72);
    expect(fitColumnWidth(72, [150.2])).toBe(159);
    expect(fitColumnWidth(56, [25])).toBe(56);
  });

  it('starts at 72 / 56 before anything is measured', () => {
    const { root } = render();
    const free = boxes(root, 'paywall-free-');
    const pro = boxes(root, 'paywall-pro-');
    expect(free.length).toBe(7); // header + six rows
    expect(pro.length).toBe(7);
    free.forEach((n) => expect(widthOf(n)).toBe(72));
    pro.forEach((n) => expect(widthOf(n)).toBe(56));
  });

  it('widens every FREE box, header included, to the widest measured value', () => {
    const { root } = render();
    const measurer = root.findAll((n: any) => n.props.testID === 'paywall-measure-free-Basic')[0];
    act(() => {
      measurer.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 150, height: 20 } } });
    });
    expect(boxes(root, 'paywall-free-').length).toBe(7);
    boxes(root, 'paywall-free-').forEach((n) => expect(widthOf(n)).toBe(158));
    boxes(root, 'paywall-pro-').forEach((n) => expect(widthOf(n)).toBe(56));
  });

  it('measures PRO values in the PRO cell style (bold), FREE values in the FREE style', () => {
    const { StyleSheet } = require('react-native');
    const { root } = render();
    const styleOf = (id: string) =>
      StyleSheet.flatten(root.findAll((n: any) => n.props.testID === id && n.props.style)[0].props.style);
    expect(styleOf('paywall-measure-pro-All').fontWeight).toBe('700');
    expect(styleOf('paywall-measure-free-Basic').fontWeight).not.toBe('700');
  });

  it('hides the measuring copies from screen readers and touches', () => {
    const { root } = render();
    const wrap = root.findAll((n: any) => n.props.testID === 'paywall-measure')[0];
    expect(wrap.props.accessibilityElementsHidden).toBe(true);
    expect(wrap.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(wrap.props.pointerEvents).toBe('none');
  });
});
