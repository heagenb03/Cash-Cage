/**
 * AsyncStorage keys a wipe clears for one account. Device-scoped keys (review_*, cc.intro_seen,
 * cc.help_hint_seen) and Firebase Auth persistence stay, so the QA account stays signed in.
 * Source: the per-uid keys are frontend/services/accountKeys.ts ACCOUNT_KEY_BASES (test/localKeys.test.mjs
 * fails if they drift); the game keys are frontend/services/storageService.ts.
 */
export function localWipeKeys(uid) {
  if (typeof uid !== 'string' || uid.length === 0) throw new Error('localWipeKeys needs a uid');
  return [
    '@cashcage:games',
    '@cashcage:activeGameId',
    '@cashcage:pendingMutations',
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
  ];
}
