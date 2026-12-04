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
    useAnimatedStyle: () => ({}),
    withTiming: (v: any) => v,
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

  it('bars: hides the native still once, on the first layout', () => {
    mockPhase = 'bars';
    mockReduced = false;
    const r = render();
    expect(mockHide).not.toHaveBeenCalled();
    act(() => {
      root(r).props.onLayout({ nativeEvent: { layout: {} } });
    });
    act(() => {
      root(r).props.onLayout({ nativeEvent: { layout: {} } });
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
});
