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
    G: mk('G'),
    Path: mk('Path'),
    Rect: mk('Rect'),
    Defs: mk('Defs'),
    ClipPath: mk('ClipPath'),
    LinearGradient: mk('LinearGradient'),
    Stop: mk('Stop'),
  };
});

const mockTimings: Array<{ to: number; duration: number }> = [];
const mockStyleFns: Array<() => any> = [];

jest.mock('react-native-reanimated', () => {
  const R = require('react');
  const { View } = require('react-native');
  const sv = (v: any) => ({ value: v });
  const create = (C: any) => (p: any) => {
    const { animatedProps, ...rest } = p;
    return R.createElement(C, rest, p.children);
  };
  return {
    __esModule: true,
    default: { View, createAnimatedComponent: create },
    createAnimatedComponent: create,
    useSharedValue: (v: any) => R.useRef(sv(v)).current,
    useAnimatedProps: () => ({}),
    useAnimatedStyle: (fn: () => any) => {
      mockStyleFns.push(fn);
      return {};
    },
    withTiming: (v: any, cfg: any) => {
      mockTimings.push({ to: v, duration: cfg?.duration });
      return v;
    },
    withDelay: (_d: number, v: any) => v,
    withSequence: (...v: any[]) => v[v.length - 1],
    Easing: {
      in: (f: any) => f,
      out: (f: any) => f,
      quad: (x: number) => x,
      cubic: (x: number) => x,
    },
  };
});

const mockHide = jest.fn((..._a: any[]) => Promise.resolve());
jest.mock('expo-splash-screen', () => ({
  hideAsync: (...a: any[]) => mockHide(...a),
  preventAutoHideAsync: jest.fn(),
}));

let mockPhase = 'pending';
let mockReduced: boolean | null = null;
jest.mock('@/hooks/useLaunchSequence', () => ({
  useLaunchSequence: () => ({ phase: mockPhase, reduced: mockReduced }),
}));

import { MID_FADE_MS, REDUCED_FADE_MS, WINDOW_CLEAR_MS, ZOOM_MS, ZOOM_SCALE } from '@/utils/launchAnimation';
import LaunchStage from '@/components/LaunchStage';
import * as stage from '@/services/launchStage';

function render() {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<LaunchStage />);
  });
  return r;
}

function root(r: TestRenderer.ReactTestRenderer) {
  return (r.root as any).findByProps({ testID: 'launch-stage' });
}

beforeEach(() => {
  mockHide.mockClear();
  mockTimings.length = 0;
  mockStyleFns.length = 0;
  mockPhase = 'pending';
  mockReduced = null;
  stage.resetLaunchStageForTests(true);
});

describe('LaunchStage', () => {
  it('pending renders nothing and never hides the native still', () => {
    const r = render();
    expect(r.toJSON()).toBeNull();
    expect(mockHide).not.toHaveBeenCalled();
  });

  it('bars: hides the native still once, only after the sized Svg has laid out', () => {
    mockPhase = 'bars';
    mockReduced = false;
    const r = render();
    const layout = { nativeEvent: { layout: { width: 390, height: 844 } } };
    expect(mockHide).not.toHaveBeenCalled();
    act(() => {
      root(r).props.onLayout(layout);
    });
    // The root has laid out and the Svg now exists, but the diamond is not
    // yet on screen: the still must stay up.
    expect(r.root.findAllByType('Svg' as any)).toHaveLength(1);
    expect(mockHide).not.toHaveBeenCalled();
    act(() => {
      r.root.findAllByType('Svg' as any)[0].props.onLayout(layout);
    });
    act(() => {
      r.root.findAllByType('Svg' as any)[0].props.onLayout(layout);
    });
    expect(mockHide).toHaveBeenCalledTimes(1);
  });

  it('done: ends the launch', () => {
    mockPhase = 'done';
    mockReduced = false;
    const spy = jest.spyOn(stage, 'endLaunch');
    render();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('root hides descendants from a11y and takes touches', () => {
    mockPhase = 'bars';
    mockReduced = false;
    const r = render();
    const props = root(r).props;
    expect(props.accessibilityElementsHidden).toBe(true);
    expect(props.importantForAccessibility).toBe('no-hide-descendants');
    expect(props.pointerEvents).not.toBe('none');
  });

  it('is opaque before the first layout, then sizes the Svg from the stage layout', () => {
    mockPhase = 'bars';
    mockReduced = false;
    const r = render();
    expect([root(r).props.style].flat(3)).toContainEqual({ backgroundColor: '#0A0A0A' });
    expect(r.root.findAllByType('Svg' as any)).toHaveLength(0);
    act(() => {
      root(r).props.onLayout({ nativeEvent: { layout: { width: 390, height: 844 } } });
    });
    const svg = r.root.findAllByType('Svg' as any)[0];
    expect(svg.props.width).toBe(390);
    expect(svg.props.height).toBe(844);
    expect([root(r).props.style].flat(3)).not.toContainEqual({ backgroundColor: '#0A0A0A' });
  });

  it('shares one horizontal and one vertical bar gradient', () => {
    mockPhase = 'bars';
    mockReduced = false;
    const r = render();
    act(() => {
      root(r).props.onLayout({ nativeEvent: { layout: { width: 390, height: 844 } } });
    });
    const ids = r.root.findAllByType('LinearGradient' as any).map((n) => n.props.id);
    expect(ids.filter((id: string) => id.startsWith('bar')).sort()).toEqual(['barH', 'barV']);
  });

  it('ending, motion on: zooms the stage, clears the window, fades the middle bar', () => {
    mockPhase = 'ending';
    mockReduced = false;
    const r = render();
    act(() => {
      root(r).props.onLayout({ nativeEvent: { layout: { width: 390, height: 844 } } });
    });
    expect(mockTimings).toContainEqual({ to: ZOOM_SCALE, duration: ZOOM_MS });
    expect(mockTimings).toContainEqual({ to: 0, duration: WINDOW_CLEAR_MS });
    expect(mockTimings).toContainEqual({ to: 0, duration: MID_FADE_MS });
  });

  it('ending, reduced motion: fades the stage, no zoom, no window or middle-bar animation', () => {
    mockPhase = 'ending';
    mockReduced = true;
    const r = render();
    act(() => {
      root(r).props.onLayout({ nativeEvent: { layout: { width: 390, height: 844 } } });
    });
    expect(mockTimings).toContainEqual({ to: 0, duration: REDUCED_FADE_MS });
    expect(mockTimings.some((t) => t.duration === ZOOM_MS)).toBe(false);
    expect(mockTimings.some((t) => t.duration === WINDOW_CLEAR_MS)).toBe(false);
    expect(mockTimings.some((t) => t.duration === MID_FADE_MS)).toBe(false);
    const style = mockStyleFns[mockStyleFns.length - 1]();
    expect(style.opacity).toBe(0);
    expect(style.transform).toEqual([{ scale: 1 }]);
  });
});
