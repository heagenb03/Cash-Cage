import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSectionsExpanded } from '@/hooks/useSectionsExpanded';
import { SECTIONS_PREVIEW, type SectionsExpanded } from '@/utils/accountSections';

// AsyncStorage.getItem is a jest.fn in the mapped mock. Keep its implementation
// so a test can override it and still pass other keys through.
const getItemMock = AsyncStorage.getItem as jest.Mock;
const realGetItem = getItemMock.getMockImplementation()!;

type HookResult = ReturnType<typeof useSectionsExpanded>;

let latest: HookResult;
const seen: (SectionsExpanded | null)[] = [];

function Probe({ uid }: { uid: string | undefined }) {
  latest = useSectionsExpanded(uid);
  seen.push(latest.expanded);
  return null;
}

const flush = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};

beforeEach(async () => {
  await AsyncStorage.clear();
  seen.length = 0;
  getItemMock.mockImplementation(realGetItem);
});

describe('useSectionsExpanded', () => {
  it('defaults to the preview when nothing is stored', async () => {
    await act(async () => {
      TestRenderer.create(<Probe uid="u1" />);
    });
    expect(seen[0]).toBeNull();
    await flush();
    expect(latest.expanded).toEqual(SECTIONS_PREVIEW);
  });

  it('loads the stored value', async () => {
    await AsyncStorage.setItem(
      'cc.accountSectionsExpanded:u1',
      '{"records":true,"leaderboard":false}',
    );
    await act(async () => {
      TestRenderer.create(<Probe uid="u1" />);
    });
    await flush();
    expect(latest.expanded).toEqual({ records: true, leaderboard: false });
  });

  it('toggle flips and persists under the namespaced key', async () => {
    await act(async () => {
      TestRenderer.create(<Probe uid="u1" />);
    });
    await flush();
    await act(async () => {
      latest.toggle('leaderboard');
    });
    await flush();
    expect(latest.expanded).toEqual({ records: false, leaderboard: true });
    const stored = await AsyncStorage.getItem('cc.accountSectionsExpanded:u1');
    expect(JSON.parse(stored as string)).toEqual({ records: false, leaderboard: true });
    expect(await AsyncStorage.getItem('cc.accountSectionsExpanded')).toBeNull();
  });

  it('two toggles both persist', async () => {
    await act(async () => {
      TestRenderer.create(<Probe uid="u1" />);
    });
    await flush();
    await act(async () => {
      latest.toggle('records');
    });
    await act(async () => {
      latest.toggle('leaderboard');
    });
    await flush();
    expect(latest.expanded).toEqual({ records: true, leaderboard: true });
    const stored = await AsyncStorage.getItem('cc.accountSectionsExpanded:u1');
    expect(JSON.parse(stored as string)).toEqual({ records: true, leaderboard: true });
  });

  it("a different uid does not see another account's state", async () => {
    await AsyncStorage.setItem(
      'cc.accountSectionsExpanded:u1',
      '{"records":true,"leaderboard":true}',
    );
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<Probe uid="u1" />);
    });
    await flush();
    expect(latest.expanded).toEqual({ records: true, leaderboard: true });
    seen.length = 0;
    await act(async () => {
      r.update(<Probe uid="u2" />);
    });
    expect(seen[0]).toBeNull();
    await flush();
    expect(latest.expanded).toEqual(SECTIONS_PREVIEW);
    expect(seen).not.toContainEqual({ records: true, leaderboard: true });
  });

  it('a stale load for an old uid is ignored', async () => {
    let releaseU1!: (v: string | null) => void;
    getItemMock.mockImplementation((key: string) => {
      if (key === 'cc.accountSectionsExpanded:u1') {
        return new Promise<string | null>((res) => {
          releaseU1 = res;
        });
      }
      return realGetItem(key);
    });
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<Probe uid="u1" />);
    });
    await act(async () => {
      r.update(<Probe uid="u2" />);
    });
    await flush();
    expect(latest.expanded).toEqual(SECTIONS_PREVIEW);
    await act(async () => {
      releaseU1('{"records":true,"leaderboard":true}');
    });
    await flush();
    expect(latest.expanded).toEqual(SECTIONS_PREVIEW);
  });

  it('with no uid it is the preview and toggle does not write', async () => {
    await act(async () => {
      TestRenderer.create(<Probe uid={undefined} />);
    });
    await flush();
    expect(latest.expanded).toEqual(SECTIONS_PREVIEW);
    await act(async () => {
      latest.toggle('records');
    });
    await flush();
    expect(await AsyncStorage.getAllKeys()).toEqual([]);
  });
});
