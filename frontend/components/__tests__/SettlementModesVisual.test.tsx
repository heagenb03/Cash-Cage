import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('react-native-svg', () => {
  const R = require('react');
  const mk = (n: string) => (p: any) => R.createElement(n, p, p.children);
  return {
    __esModule: true,
    default: mk('Svg'),
    Svg: mk('Svg'),
    Line: mk('Line'),
    Polygon: mk('Polygon'),
    Rect: mk('Rect'),
    Text: mk('SvgText'),
  };
});

import SettlementModesVisual from '@/components/SettlementModesVisual';

const LABEL =
  'Diagram: in Direct, losers pay winners directly. In Banker, everyone pays or is paid by the banker.';

function render() {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<SettlementModesVisual />);
  });
  return r.root;
}

describe('SettlementModesVisual', () => {
  it('is one accessible image with the diagram label', () => {
    const root = render();
    const labelled = root.findAll((n) => n.props.accessibilityLabel === LABEL);
    expect(labelled.length).toBeGreaterThan(0);
    expect(labelled[0].props.accessible).toBe(true);
  });

  it('draws the four players in both panels and one Banker node', () => {
    const root = render();
    const names = root.findAllByType('SvgText' as any).map((t) => t.props.children);
    for (const n of ['Alex', 'Jordan', 'Casey', 'Riley']) {
      expect(names.filter((x) => x === n)).toHaveLength(2);
    }
    expect(names.filter((x) => x === 'Banker')).toHaveLength(1);
  });

  it('draws 2 arrows for Direct and 4 for Banker', () => {
    const root = render();
    expect(root.findAllByType('Polygon' as any)).toHaveLength(6);
  });

  it('captions both panels', () => {
    const root = render();
    const text = JSON.stringify(
      root.findAll((n) => typeof n.props.children === 'string').map((n) => n.props.children),
    );
    expect(text).toContain('Direct');
    expect(text).toContain('Banker');
  });
});
