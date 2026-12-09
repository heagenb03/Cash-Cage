/**
 * The header shows "?" only while a screen has registered a help handler
 * (2.5 follow-on: /played-game's loading, locked and not-found states have none).
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import { HelpProvider, useHelp } from '@/contexts/HelpContext';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

let seen: ReturnType<typeof useHelp> | null = null;
function Probe() {
  seen = useHelp();
  return null;
}

async function mount() {
  await act(async () => {
    TestRenderer.create(
      <HelpProvider>
        <Probe />
      </HelpProvider>,
    );
  });
}

beforeEach(() => {
  seen = null;
});

describe('HelpContext hasHelp', () => {
  it('hasHelp is false with no handler', async () => {
    await mount();
    expect(seen!.hasHelp).toBe(false);
  });

  it('hasHelp turns true on register', async () => {
    await mount();
    await act(async () => {
      seen!.registerHelp(() => {});
    });
    expect(seen!.hasHelp).toBe(true);
  });

  it('hasHelp is false after the last handler unregisters', async () => {
    await mount();
    let un1!: () => void;
    let un2!: () => void;
    await act(async () => {
      un1 = seen!.registerHelp(() => {});
      un2 = seen!.registerHelp(() => {});
    });
    await act(async () => {
      un1();
    });
    expect(seen!.hasHelp).toBe(true);
    await act(async () => {
      un2();
    });
    expect(seen!.hasHelp).toBe(false);
  });

  it('registerHelp keeps its identity across hasHelp changes', async () => {
    await mount();
    const before = seen!.registerHelp;
    const beforeRequest = seen!.requestHelp;
    await act(async () => {
      seen!.registerHelp(() => {});
    });
    expect(seen!.registerHelp).toBe(before);
    expect(seen!.requestHelp).toBe(beforeRequest);
  });

  it('requestHelp still calls the latest handler', async () => {
    await mount();
    const first = jest.fn();
    const second = jest.fn();
    await act(async () => {
      seen!.registerHelp(first);
      seen!.registerHelp(second);
    });
    seen!.requestHelp();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});
