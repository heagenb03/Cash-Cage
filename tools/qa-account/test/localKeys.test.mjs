import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localWipeKeys } from '../lib/localKeys.mjs';

// Checked 2026-11-29 against frontend/services/{storageService,syncService,savedPlayersService,
// userPrefsService}.ts: syncService has no keys of its own; nothing else is account- or game-scoped.
test('localWipeKeys lists the 11 account and game keys for the uid', () => {
  assert.deepEqual(localWipeKeys('u1'), [
    '@cashcage:games',
    '@cashcage:activeGameId',
    '@cashcage:pendingMutations',
    'saved_player_names:u1',
    'saved_player_names',
    'saved_player_tombstones:u1',
    'cc.currency:u1',
    'cc.defaultCashUnit:u1',
    'cc.defaultSettlementMode:u1',
    'cc.defaultTolerance:u1',
    'cc.defaultBuyIn:u1',
  ]);
});

test('localWipeKeys refuses an empty uid', () => {
  assert.throws(() => localWipeKeys(''));
});
