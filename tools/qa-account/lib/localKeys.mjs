/**
 * AsyncStorage keys a wipe clears for one account. Device-scoped keys (review_*, cc.intro_seen,
 * cc.help_hint_seen) and Firebase Auth persistence stay, so the QA account stays signed in.
 * Source: frontend/services/{storageService,savedPlayersService,userPrefsService}.ts.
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
  ];
}
