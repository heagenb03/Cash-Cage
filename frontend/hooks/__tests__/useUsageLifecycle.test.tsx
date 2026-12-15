/**
 * Cold-start ordering: React runs a child's passive effects before its parent's in one
 * commit, so a screen's first event (share_link_opened, useTrackScreen views) used to land
 * in the pre-auth queue when the lifecycle hook bound the uid in a passive effect.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useEffect } from 'react';
import { AppState } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

import { useUsageLifecycle } from '@/hooks/useUsageLifecycle';
import { registerUsageSender, resetUsageEventsForTests, track } from '@/services/usageEvents';
import type { UsageEvent } from '@/constants/usageEvents';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@/services/firebaseService', () => ({
  writeUsageEventBatch: jest.fn(() => new Promise<void>(() => undefined)),
}));

jest.mock('@/services/appCheckFailures', () => ({
  deliverAppCheckFailures: jest.fn(() => Promise.resolve()),
}));

function Screen(): null {
  useEffect(() => {
    track('share_link_opened', { signedIn: true });
  }, []);
  return null;
}

function Root({ uid, resolved }: { uid: string | null; resolved: boolean }): React.ReactElement | null {
  useUsageLifecycle(uid, resolved);
  if (!resolved) return null;
  return <Screen />;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 200; i++) await Promise.resolve();
}

beforeEach(async () => {
  // react-native-web's AppState returns no subscription under node.
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => undefined } as never);
  jest.useFakeTimers();
  resetUsageEventsForTests();
  // The reset clears the sender the hook module registered at load.
  registerUsageSender(
    (jest.requireMock('@/services/firebaseService') as { writeUsageEventBatch: never })
      .writeUsageEventBatch,
  );
  await AsyncStorage.clear();
});

afterEach(() => {
  jest.restoreAllMocks();
  resetUsageEventsForTests();
  jest.useRealTimers();
});

describe('useUsageLifecycle', () => {
  it("binds the uid before a child screen's first mount effect tracks", async () => {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<Root uid="u1" resolved={false} />);
    });
    await act(async () => {
      renderer.update(<Root uid="u1" resolved />);
    });
    await settle();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    await settle();

    const queued = JSON.parse(
      (await AsyncStorage.getItem('cc.usageQueue:u1')) ?? '{"pending":[],"batches":[]}',
    ) as { pending: UsageEvent[]; batches: { events: UsageEvent[] }[] };
    const names = [...queued.batches.flatMap((b) => b.events), ...queued.pending].map((e) => e.n);
    expect(names).toContain('share_link_opened');
    const pre = JSON.parse((await AsyncStorage.getItem('cc.usagePreAuth')) ?? '[]') as UsageEvent[];
    expect(pre.map((e) => e.n)).not.toContain('share_link_opened');
    // The bind's flush (passive effect) still runs, under the bound uid.
    const { writeUsageEventBatch } = jest.requireMock('@/services/firebaseService') as {
      writeUsageEventBatch: jest.Mock;
    };
    expect(writeUsageEventBatch).toHaveBeenCalled();
    expect(writeUsageEventBatch.mock.calls[0][0]).toBe('u1');

    await act(async () => {
      renderer.unmount();
    });
  });

  it('delivers stored App Check failures once a uid is bound', async () => {
    const { deliverAppCheckFailures } = jest.requireMock('@/services/appCheckFailures') as {
      deliverAppCheckFailures: jest.Mock;
    };
    deliverAppCheckFailures.mockClear();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<Root uid={null} resolved />);
    });
    expect(deliverAppCheckFailures).not.toHaveBeenCalled();
    await act(async () => {
      renderer.update(<Root uid="u1" resolved />);
    });
    expect(deliverAppCheckFailures).toHaveBeenCalledTimes(1);
    await act(async () => {
      renderer.unmount();
    });
  });
});
