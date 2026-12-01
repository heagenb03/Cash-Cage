import * as fs from 'fs';
import * as path from 'path';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ACCOUNT_KEY_BASES,
  accountKeysFor,
  purgeAccountLocalData,
} from '@/services/accountKeys';

jest.mock('@/services/firebaseService', () => ({
  saveSavedPlayersToFirestore: jest.fn(),
  fetchSavedPlayersFromFirestore: jest.fn(),
  isFirestoreOfflineError: jest.fn(),
}));

const root = path.resolve(__dirname, '..', '..');
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('accountKeysFor', () => {
  it('builds <base>:<uid> for every base', () => {
    const keys = accountKeysFor('u1');
    expect(keys).toHaveLength(10);
    expect(keys).toEqual(ACCOUNT_KEY_BASES.map((b) => `${b}:u1`));
    expect(keys).toEqual(
      expect.arrayContaining([
        'cc.tierCache:u1',
        'saved_player_names:u1',
        'saved_player_tombstones:u1',
        '@cashcage:lastOfferedShare:u1',
        'cc.currency:u1',
      ]),
    );
  });
});

describe('purgeAccountLocalData', () => {
  it('removes every key for the uid and leaves another uid keys intact', async () => {
    for (const k of [...accountKeysFor('u1'), ...accountKeysFor('u2')]) {
      await AsyncStorage.setItem(k, 'x');
    }
    await purgeAccountLocalData('u1');
    for (const k of accountKeysFor('u1')) {
      expect(await AsyncStorage.getItem(k)).toBeNull();
    }
    for (const k of accountKeysFor('u2')) {
      expect(await AsyncStorage.getItem(k)).toBe('x');
    }
  });

  it('keeps going when one removeItem rejects', async () => {
    for (const k of accountKeysFor('u1')) await AsyncStorage.setItem(k, 'x');
    (AsyncStorage.removeItem as jest.Mock).mockImplementationOnce(() =>
      Promise.reject(new Error('boom')),
    );
    await expect(purgeAccountLocalData('u1')).resolves.toBeUndefined();
    const remaining: string[] = [];
    for (const k of accountKeysFor('u1')) {
      if ((await AsyncStorage.getItem(k)) !== null) remaining.push(k);
    }
    // Only the first key (whose removal rejected) survives.
    expect(remaining).toEqual([accountKeysFor('u1')[0]]);
  });
});

describe('every per-uid key base in the services is listed', () => {
  const files = [
    'services/userPrefsService.ts',
    'services/tierCache.ts',
    'services/savedPlayersService.ts',
    'utils/clipboardHandoff.ts',
  ];

  function basesIn(src: string): string[] {
    const consts = new Map<string, string>();
    for (const m of src.matchAll(/const\s+(\w+)\s*=\s*'([^']+)'/g)) consts.set(m[1], m[2]);
    const bases: string[] = [];
    const add = (name: string | undefined, literal: string | undefined) => {
      if (literal !== undefined) bases.push(literal);
      else if (name && consts.has(name)) bases.push(consts.get(name) as string);
      else if (name) bases.push(`UNRESOLVED:${name}`);
    };
    for (const m of src.matchAll(/prefKeyFor\(\s*(?:'([^']+)'|(\w+(?:\.\w+)?))\s*,/g)) {
      // Skip the parameter named `base` in prefKeyFor's own definition/callers.
      if (m[2] === 'base') continue;
      add(m[2], m[1]);
    }
    for (const m of src.matchAll(/`\$\{(\w+)\}:\$\{uid\}`/g)) {
      if (m[1] === 'base') continue; // prefKeyFor's own parameter
      add(m[1], undefined);
    }
    for (const m of src.matchAll(/`([^`$]+):\$\{uid\}`/g)) add(undefined, m[1]);
    return bases;
  }

  it('finds the bases it should', () => {
    const found = files.flatMap((f) => basesIn(read(f)));
    expect(found).toEqual(
      expect.arrayContaining([
        'cc.tierCache',
        'saved_player_names',
        'saved_player_tombstones',
        '@cashcage:lastOfferedShare',
      ]),
    );
  });

  it.each(files)('%s', (file) => {
    for (const base of basesIn(read(file))) {
      expect(ACCOUNT_KEY_BASES).toContain(base);
    }
  });

  it('lists every PREF_KEYS value', () => {
    const block = /PREF_KEYS\s*=\s*\{([\s\S]*?)\}\s*as const/.exec(
      read('services/userPrefsService.ts'),
    );
    const values = [...(block?.[1] ?? '').matchAll(/:\s*'([^']+)'/g)].map((m) => m[1]);
    expect(values).toHaveLength(5);
    for (const v of values) expect(ACCOUNT_KEY_BASES).toContain(v);
  });
});
