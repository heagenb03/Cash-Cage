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

const render = (points: number[]) => {
  let r: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<NetOverTimeChart points={points} width={300} height={120} />);
  });
  return r!;
};

describe('NetOverTimeChart', () => {
  it('0 points renders nothing', () => {
    expect(render([]).toJSON()).toBeNull();
  });

  it('1 point renders one Circle and no Path', () => {
    const r = render([5]);
    expect(r.root.findAllByType('Circle' as any)).toHaveLength(1);
    expect(r.root.findAllByType('Path' as any)).toHaveLength(0);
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

  it('a negative last point uses #FF3B5C', () => {
    const r = render([10, -5]);
    expect(r.root.findAllByType('Path' as any)[0].props.stroke).toBe('#FF3B5C');
  });

  it('a non-negative last point uses #00D66F', () => {
    const r = render([-10, 5]);
    expect(r.root.findAllByType('Path' as any)[0].props.stroke).toBe('#00D66F');
  });
});
