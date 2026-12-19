/**
 * AsyncStorage keys a wipe clears for one account. Device-scoped keys (review_*, cc.intro_seen,
 * cc.help_hint_seen) and Firebase Auth persistence stay, so the QA account stays signed in.
 * Source: the per-uid keys are frontend/services/accountKeys.ts ACCOUNT_KEY_BASES (test/localKeys.test.mjs
 * fails if they drift); the game keys (games, activeGameId,
 * pendingMutations, gamesOwner) are frontend/services/storageService.ts.
 */
export function localWipeKeys(uid) {
  if (typeof uid !== 'string' || uid.length === 0) throw new Error('localWipeKeys needs a uid');
  return [
    '@cashcage:games',
    '@cashcage:activeGameId',
    '@cashcage:pendingMutations',
    '@cashcage:gamesOwner',
    `saved_player_names:${uid}`,
    // Legacy unnamespaced key; savedPlayersService migrates it into saved_player_names:<uid> on read,
    // so one left behind would bring old saved players back after a wipe.
    'saved_player_names',
    `saved_player_tombstones:${uid}`,
    `cc.currency:${uid}`,
    `cc.defaultCashUnit:${uid}`,
    `cc.defaultSettlementMode:${uid}`,
    `cc.defaultTolerance:${uid}`,
    `cc.defaultBuyIn:${uid}`,
    `cc.tierCache:${uid}`,
    `@cashcage:lastOfferedShare:${uid}`,
    `cc.leftoverDismissed:${uid}`,
    `cc.reminders:${uid}`,
    // Retired and unread, but older installs may still hold it.
    `cc.accountSectionsExpanded:${uid}`,
    // Unsent-preference markers (userPrefsService UNSENT_PREF_KEY_BASES).
    `cc.currency.unsent:${uid}`,
    `cc.defaultCashUnit.unsent:${uid}`,
    `cc.defaultSettlementMode.unsent:${uid}`,
    `cc.defaultTolerance.unsent:${uid}`,
    `cc.defaultBuyIn.unsent:${uid}`,
    `@cashcage:games.corrupt:${uid}`,
    // Unscoped games backup written by a signed-out read; purgeAccountLocalData removes it too.
    '@cashcage:games.corrupt',
    // Usage-event queue and last-open time; a stale queue would send old events after a wipe.
    `cc.usageQueue:${uid}`,
    `cc.usageLastOpen:${uid}`,
  ];
}
