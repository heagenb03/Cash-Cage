import React from 'react';
import { AppState } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

import { useUpdateRequired } from '@/hooks/useUpdateRequired';
import { fetchMinVersion } from '@/services/minVersion';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@/services/minVersion', () => ({ fetchMinVersion: jest.fn() }));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { version: '2.1.0' } },
}));

const mockFetch = fetchMinVersion as jest.Mock;
let appStateHandler: ((s: string) => void) | null = null;
let seen: boolean[] = [];

function Probe(): null {
  seen.push(useUpdateRequired());
  return null;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

async function foreground(): Promise<void> {
  await act(async () => {
    appStateHandler?.('active');
    await settle();
  });
}

beforeEach(() => {
  seen = [];
  appStateHandler = null;
  mockFetch.mockReset();
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-15T00:00:00Z'));
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, h: (s: string) => void) => {
    appStateHandler = h;
    return { remove: () => undefined };
  }) as never);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('useUpdateRequired', () => {
  it('blocks after a launch read above the app version', async () => {
    mockFetch.mockResolvedValue('9.0.0');
    await act(async () => {
      TestRenderer.create(<Probe />);
      await settle();
    });
    expect(seen[0]).toBe(false);
    expect(seen[seen.length - 1]).toBe(true);
  });

  it('stays open when the read yields null', async () => {
    mockFetch.mockResolvedValue(null);
    await act(async () => {
      TestRenderer.create(<Probe />);
      await settle();
    });
    expect(seen[seen.length - 1]).toBe(false);
  });

  it('does not refetch on foreground within 24 h, but does after', async () => {
    mockFetch.mockResolvedValue(null);
    await act(async () => {
      TestRenderer.create(<Probe />);
      await settle();
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    jest.setSystemTime(new Date('2026-12-15T23:00:00Z'));
    await foreground();
    expect(mockFetch).toHaveBeenCalledTimes(1);

    jest.setSystemTime(new Date('2026-12-16T00:00:01Z'));
    await foreground();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
