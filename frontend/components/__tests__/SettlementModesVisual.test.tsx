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

import { Text as ThemedText } from '@/components/Themed';
import SettlementModesVisual, { diagramSize } from '@/components/SettlementModesVisual';

const LABEL =
  "Diagram: in Direct, losers pay winners directly at the end. In Banker, buy-ins go to the banker during the game, and at the end the banker pays each player's cash-out.";

function render(width = 303) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<SettlementModesVisual />);
  });
  const measure = r.root.findAll((n) => typeof n.props.onLayout === 'function')[0];
  act(() => {
    measure.props.onLayout({ nativeEvent: { layout: { width, height: 0, x: 0, y: 0 } } });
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
    const captions = root
      .findAllByType(ThemedText)
      .map((n) => n.props.children)
      .filter((c) => typeof c === 'string');
    expect(captions).toEqual(['Direct', 'Banker']);
  });

  it('labels the Banker flows Buy-ins and Cash-outs', () => {
    const root = render();
    const names = root.findAllByType('SvgText' as any).map((t) => t.props.children);
    expect(names.filter((x) => x === 'Buy-ins')).toHaveLength(1);
    expect(names.filter((x) => x === 'Cash-outs')).toHaveLength(1);
  });
});

const GAP = 4;
interface Box {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function geometry() {
  const root = render();
  const rects = root.findAllByType('Rect' as any).map((r) => r.props);
  const names = root
    .findAllByType('SvgText' as any)
    .map((t) => t.props.children as string)
    .filter((n) => n !== 'Buy-ins' && n !== 'Cash-outs');
  const boxes: Box[] = rects.map((r, i) => ({
    name: names[i],
    x: r.x,
    y: r.y,
    w: r.width,
    h: r.height,
  }));
  const lines = root.findAllByType('Line' as any).map((l) => l.props);
  const tips = root
    .findAllByType('Polygon' as any)
    .map((p) => String(p.props.points).split(' ')[0].split(',').map(Number));
  const arrows = lines.map((l, i) => ({ x1: l.x1 as number, y1: l.y1 as number, tx: tips[i][0], ty: tips[i][1] }));
  return { direct: boxes.slice(0, 4), banker: boxes.slice(4), dArrows: arrows.slice(0, 2), bArrows: arrows.slice(2) };
}

function endpoints(boxes: Box[], a: { x1: number; y1: number; tx: number; ty: number }) {
  const from = boxes.find((b) => a.x1 === b.x + b.w + GAP && a.y1 >= b.y && a.y1 <= b.y + b.h);
  const to = boxes.find((b) => a.tx === b.x - GAP && a.ty >= b.y && a.ty <= b.y + b.h);
  return [from?.name, to?.name];
}

describe('arrow directions', () => {
  it('Direct: Riley to Alex, Casey to Jordan, pointing right', () => {
    const g = geometry();
    expect(g.dArrows.map((a) => endpoints(g.direct, a))).toEqual([
      ['Riley', 'Alex'],
      ['Casey', 'Jordan'],
    ]);
    for (const a of g.dArrows) expect(a.tx).toBeGreaterThan(a.x1);
  });

  it('Banker: Riley and Casey to Banker, then Banker to Alex and Jordan', () => {
    const g = geometry();
    expect(g.bArrows.map((a) => endpoints(g.banker, a))).toEqual([
      ['Riley', 'Banker'],
      ['Casey', 'Banker'],
      ['Banker', 'Alex'],
      ['Banker', 'Jordan'],
    ]);
    for (const a of g.bArrows) expect(a.tx).toBeGreaterThan(a.x1);
  });
});

describe('diagramSize', () => {
  it('takes a per-panel viewBox height', () => {
    expect(diagramSize(304, 96)).toEqual({ width: 304, height: 96 });
  });

  it('below the cap uses the full width and the viewBox ratio', () => {
    expect(diagramSize(303)).toEqual({ width: 303, height: (303 * 88) / 304 });
  });

  it('above the cap clamps width and height together (tablet)', () => {
    expect(diagramSize(990)).toEqual({ width: 360, height: (360 * 88) / 304 });
  });

  it('is empty before the first measure', () => {
    expect(diagramSize(0)).toEqual({ width: 0, height: 0 });
  });
});

describe('SettlementModesVisual sizing', () => {
  it('sizes each drawing box to the capped width on a tablet', () => {
    const root = render(990);
    const svgs = root.findAllByType('Svg' as any);
    expect(svgs).toHaveLength(2);
    expect(svgs.map((s) => s.props.width)).toEqual([360, 360]);
    expect(svgs[0].props.height).toBeCloseTo((360 * 88) / 304);
    expect(svgs[1].props.height).toBeCloseTo((360 * 96) / 304);
  });

  it('outer nodes sit at x=0 and x=300 and every node stroke stays inside its viewBox (bug-637)', () => {
    const svgs = render(375).findAllByType('Svg' as any);
    expect(svgs).toHaveLength(2);
    for (const svg of svgs) {
      const [vx, vy, vw, vh] = String(svg.props.viewBox).split(' ').map(Number);
      const rects = svg.findAllByType('Rect' as any).map((r) => r.props);
      expect(Math.min(...rects.map((r) => r.x))).toBe(0);
      expect(Math.max(...rects.map((r) => r.x + r.width))).toBe(300);
      for (const r of rects) {
        const half = r.strokeWidth / 2;
        expect(r.x - half).toBeGreaterThanOrEqual(vx);
        expect(r.x + r.width + half).toBeLessThanOrEqual(vx + vw);
        expect(r.y - half).toBeGreaterThanOrEqual(vy);
        expect(r.y + r.height + half).toBeLessThanOrEqual(vy + vh);
      }
    }
  });

  it('both viewBoxes carry a 2-unit side margin around the 0..300 drawing', () => {
    const svgs = render(990).findAllByType('Svg' as any);
    expect(svgs.map((s) => s.props.viewBox)).toEqual(['-2 0 304 88', '-2 -8 304 96']);
  });

  it('draws nothing until measured', () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<SettlementModesVisual />);
    });
    expect(r.root.findAllByType('Svg' as any)).toHaveLength(0);
  });
});
