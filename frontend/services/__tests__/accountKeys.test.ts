import * as fs from 'fs';
import * as path from 'path';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ACCOUNT_KEY_BASES,
  accountKeysFor,
  purgeAccountLocalData,
} from '@/services/accountKeys';
import { createSavedPlayer } from '@/services/savedPlayersService';
import { saveSavedPlayersToFirestore } from '@/services/firebaseService';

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
    expect(keys).toHaveLength(20);
    expect(keys).toEqual(ACCOUNT_KEY_BASES.map((b) => `${b}:u1`));
    expect(keys).toEqual(
      expect.arrayContaining([
        'cc.tierCache:u1',
        'saved_player_names:u1',
        'saved_player_tombstones:u1',
        '@cashcage:lastOfferedShare:u1',
        'cc.currency:u1',
        'cc.leftoverDismissed:u1',
        'cc.reminders:u1',
        '@cashcage:games.corrupt:u1',
        'cc.usageQueue:u1',
        'cc.usageLastOpen:u1',
      ]),
    );
  });
});

describe('purgeAccountLocalData', () => {
  it('a saved-players write in flight cannot re-create the key after the purge', async () => {
    (saveSavedPlayersToFirestore as jest.Mock).mockResolvedValue(undefined);
    const setItem = AsyncStorage.setItem as jest.Mock;
    const original = setItem.getMockImplementation()!;
    let release!: () => void;
    const held = new Promise<void>(r => { release = r; });
    let heldOnce = false;
    setItem.mockImplementation(async (key: string, value: string) => {
      if (key === 'saved_player_names:u1' && !heldOnce) {
        heldOnce = true;
        await held;
      }
      return original(key, value);
    });
    try {
      const write = createSavedPlayer('u1', 'Alice');
      // Let the queued write reach the held setItem before the purge starts.
      for (let i = 0; i < 10 && !heldOnce; i++) await new Promise(r => setTimeout(r, 0));
      expect(heldOnce).toBe(true);
      const purge = purgeAccountLocalData('u1');
      // Give an unqueued purge time to finish its removals before the held write lands.
      for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0));
      release();
      await Promise.all([write, purge]);
      expect(await AsyncStorage.getItem('saved_player_names:u1')).toBeNull();
    } finally {
      setItem.mockImplementation(original);
    }
  });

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

  it('removes cc.reminders:<uid>', async () => {
    await AsyncStorage.setItem('cc.reminders:u1', '{}');
    await AsyncStorage.setItem('cc.reminders:u2', '{}');
    await purgeAccountLocalData('u1');
    expect(await AsyncStorage.getItem('cc.reminders:u1')).toBeNull();
    expect(await AsyncStorage.getItem('cc.reminders:u2')).toBe('{}');
  });

  it('purgeAccountLocalData removes the games backup', async () => {
    await AsyncStorage.setItem('@cashcage:games.corrupt:u1', '[]');
    await AsyncStorage.setItem('@cashcage:games.corrupt:u2', '[]');
    await purgeAccountLocalData('u1');
    expect(await AsyncStorage.getItem('@cashcage:games.corrupt:u1')).toBeNull();
    expect(await AsyncStorage.getItem('@cashcage:games.corrupt:u2')).toBe('[]');
  });

  it('purgeAccountLocalData removes the unscoped (signed-out) games backup', async () => {
    await AsyncStorage.setItem('@cashcage:games.corrupt', '[]');
    await purgeAccountLocalData('u1');
    expect(await AsyncStorage.getItem('@cashcage:games.corrupt')).toBeNull();
  });

  it('purgeAccountLocalData removes unsent-pref markers', async () => {
    await AsyncStorage.setItem('cc.currency.unsent:u1', 'EUR');
    await AsyncStorage.setItem('cc.defaultBuyIn.unsent:u1', '20');
    await AsyncStorage.setItem('cc.currency.unsent:u2', 'GBP');
    await purgeAccountLocalData('u1');
    expect(await AsyncStorage.getItem('cc.currency.unsent:u1')).toBeNull();
    expect(await AsyncStorage.getItem('cc.defaultBuyIn.unsent:u1')).toBeNull();
    expect(await AsyncStorage.getItem('cc.currency.unsent:u2')).toBe('GBP');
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
    'services/leftoverDismissal.ts',
    'services/reminderPrefs.ts',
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
    // Any template ending in `:${uid}`: a lone `${NAME}` resolves through the file's
    // consts, a plain literal is the base, anything else fails loudly as UNRESOLVED.
    for (const m of src.matchAll(/`([^`]*):\$\{uid\}`/g)) {
      const body = m[1];
      const ref = /^\$\{([\w.]+)\}$/.exec(body);
      if (ref) {
        if (ref[1] !== 'base') add(ref[1], undefined); // `base` is prefKeyFor's own parameter
      } else if (!body.includes('${')) add(undefined, body);
      else bases.push(`UNRESOLVED:${body}`);
    }
    return bases;
  }

  describe('extraction proves itself on synthetic sources', () => {
    const missing = (src: string): string[] =>
      basesIn(src).filter((b) => !ACCOUNT_KEY_BASES.includes(b));

    it('finds prefKeyFor with a literal base', () => {
      expect(missing(`prefKeyFor('cc.newThing', uid)`)).toEqual(['cc.newThing']);
    });
    it('finds a named const used as a template base', () => {
      const src = "const NEW_BASE = 'cc.newThing';\nconst k = `${NEW_BASE}:${uid}`;";
      expect(missing(src)).toEqual(['cc.newThing']);
    });
    it('finds an inline template base', () => {
      expect(missing('const k = `new_thing:${uid}`;')).toEqual(['new_thing']);
    });
    it('finds a named const passed to prefKeyFor', () => {
      const src = "const NEW_BASE = 'cc.newThing';\nprefKeyFor(NEW_BASE, uid);";
      expect(missing(src)).toEqual(['cc.newThing']);
    });
    it('fails loudly on a base it cannot resolve (object property)', () => {
      expect(missing('const k = `${KEYS.thing}:${uid}`;')).toEqual(['UNRESOLVED:KEYS.thing']);
      expect(missing('prefKeyFor(PREF_KEYS.newThing, uid)')).toEqual([
        'UNRESOLVED:PREF_KEYS.newThing',
      ]);
      expect(missing('const k = `${a}${b}:${uid}`;')).toEqual(['UNRESOLVED:${a}${b}']);
    });
    it('does not flag a listed base', () => {
      expect(missing(`prefKeyFor('cc.currency', uid)`)).toEqual([]);
    });
  });

  it('finds the bases it should', () => {
    const found = files.flatMap((f) => basesIn(read(f)));
    expect(found).toEqual(
      expect.arrayContaining([
        'cc.tierCache',
        'saved_player_names',
        'saved_player_tombstones',
        '@cashcage:lastOfferedShare',
        'cc.leftoverDismissed',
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
