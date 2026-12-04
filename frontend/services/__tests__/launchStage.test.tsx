import React from 'react';
import { act, create } from 'react-test-renderer';
import {
  endLaunch,
  launchStageEnabled,
  resetLaunchStageForTests,
  setLaunchReady,
  useLaunchActive,
  useLaunchReady,
} from '../launchStage';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(global as any).IS_REACT_ACT_ENVIRONMENT = true;

function Probe(): React.ReactElement {
  const active = useLaunchActive();
  const ready = useLaunchReady();
  return React.createElement('probe', { active, ready } as object);
}

function render() {
  let r!: ReturnType<typeof create>;
  act(() => {
    r = create(React.createElement(Probe));
  });
  const props = () => (r.toJSON() as { props: { active: boolean; ready: boolean } }).props;
  return {
    props,
    unmount: () => {
      act(() => {
        r.unmount();
      });
    },
  };
}

describe('launchStageEnabled', () => {
  it('is true for native only', () => {
    expect(launchStageEnabled('ios')).toBe(true);
    expect(launchStageEnabled('android')).toBe(true);
    expect(launchStageEnabled('web')).toBe(false);
  });
});

describe('launch stage store', () => {
  beforeEach(() => resetLaunchStageForTests(true));

  it('endLaunch ends the stage for good', () => {
    const { props, unmount } = render();
    expect(props().active).toBe(true);
    act(() => {
      endLaunch();
    });
    expect(props().active).toBe(false);
    act(() => {
      endLaunch();
    });
    act(() => {
      setLaunchReady(true);
    });
    expect(props().active).toBe(false);
    unmount();
  });

  it('useLaunchReady follows setLaunchReady', () => {
    const { props, unmount } = render();
    expect(props().ready).toBe(false);
    act(() => {
      setLaunchReady(true);
    });
    expect(props().ready).toBe(true);
    act(() => {
      setLaunchReady(false);
    });
    expect(props().ready).toBe(false);
    unmount();
  });
});
