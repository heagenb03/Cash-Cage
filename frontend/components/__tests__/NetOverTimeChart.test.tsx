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
    Path: mk('Path'),
    Line: mk('Line'),
    Circle: mk('Circle'),
  };
});

import NetOverTimeChart from '@/components/NetOverTimeChart';
import { gameX, PAD, X_INSET_RIGHT, yScale } from '@/utils/netChart';

const render = (points: number[], selectedIndex: number | null = null) => {
  let r: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<NetOverTimeChart points={points} width={300} height={120} selectedIndex={selectedIndex} />);
  });
  return r!;
};

describe('NetOverTimeChart', () => {
  it('0 points renders nothing', () => {
    expect(render([]).toJSON()).toBeNull();
  });

  it('n points draw a path with n + 1 vertices starting at the $0 line', () => {
    const pts = [5, -3, 8, 2];
    const d: string = render(pts).root.findAllByType('Path' as any)[0].props.d;
    expect(d.match(/[ML]/g)).toHaveLength(pts.length + 1);
    const first = d.split(' ');
    expect(first[0]).toBe('M0');
    expect(Number(first[1])).toBeCloseTo(yScale(pts, 120, PAD).yOf(0), 1);
  });

  it('1 point draws one Path (anchor segment) and one Circle', () => {
    const r = render([5]);
    expect(r.root.findAllByType('Circle' as any)).toHaveLength(1);
    expect(r.root.findAllByType('Path' as any)).toHaveLength(1);
  });

  it('selectedIndex 2 draws a cursor Line at gameX(2) and a second Circle', () => {
    const pts = [1, 2, 3, 4];
    const r = render(pts, 2);
    const x = gameX(2, 300 - X_INSET_RIGHT, 4);
    const lines = r.root.findAllByType('Line' as any);
    expect(lines).toHaveLength(1);
    expect(lines[0].props.x1).toBeCloseTo(x, 5);
    expect(r.root.findAllByType('Circle' as any)).toHaveLength(1);
    expect(r.root.findAllByType('Circle' as any)[0].props.cx).toBeCloseTo(x, 5);
  });

  it('selectedIndex null draws no cursor', () => {
    const r = render([1, 2, 3, 4]);
    expect(r.root.findAllByType('Line' as any)).toHaveLength(0);
    expect(r.root.findAllByType('Circle' as any)).toHaveLength(0);
  });

  it('draws no $0 baseline: no Line without a selection', () => {
    expect(render([1, 2, 3]).root.findAllByType('Line' as any)).toHaveLength(0);
  });

  it('an all-negative series still starts its path at the $0 height on the left edge', () => {
    const pts = [-10, -40, -30];
    const d: string = render(pts).root.findAllByType('Path' as any)[0].props.d;
    expect(d.startsWith(`M0 ${yScale(pts, 120, PAD).yOf(0).toFixed(2)}`)).toBe(true);
  });

  it('250 points render exactly one data Path without throwing', () => {
    const pts = Array.from({ length: 250 }, (_, i) => Math.sin(i / 7) * 50);
    const r = render(pts);
    const paths = r.root.findAllByType('Path' as any);
    expect(paths).toHaveLength(1);
    expect(paths[0].props.d).not.toMatch(/NaN/);
  });

  it('all-equal and all-zero points produce no NaN', () => {
    for (const pts of [[0, 0, 0], [3, 3, 3]]) {
      const r = render(pts);
      expect(r.root.findAllByType('Path' as any)[0].props.d).not.toMatch(/NaN/);
    }
  });

  it('a negative last point uses #DE6170', () => {
    const r = render([10, -5]);
    expect(r.root.findAllByType('Path' as any)[0].props.stroke).toBe('#DE6170');
  });

  it('a non-negative last point uses #4CAF50', () => {
    const r = render([-10, 5]);
    expect(r.root.findAllByType('Path' as any)[0].props.stroke).toBe('#4CAF50');
  });
});
