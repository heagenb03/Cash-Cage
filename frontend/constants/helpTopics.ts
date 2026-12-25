import { FREE_SAVED_CAP, PRO_SAVED_CAP } from '@/services/savedPlayersService';

export type HelpTopicId =
  | 'settlement-modes'
  | 'rounding'
  | 'imbalance-tolerance'
  | 'saved-players'
  | 'swipe-actions'
  | 'sharing'
  | 'summary-why-direct'
  | 'summary-why-banker'
  | 'your-stats'
  | 'linking-past-games'
  | 'exporting-games'
  | 'activity-log';

export interface HelpTopic {
  /** Stable id used for subset selection. */
  id: HelpTopicId;
  /** Row title. */
  title: string;
  /** Ionicons name. */
  icon: string;
  /** Body copy, one string per paragraph. */
  paragraphs: string[];
  /** Static visual rendered with the topic; see topicVisual for where each one shows. */
  visual?: 'swipe' | 'modes';
}

export const HELP_TOPICS: HelpTopic[] = [
  {
    id: 'settlement-modes',
    title: 'Direct vs Banker settlement',
    icon: 'git-compare-outline',
    visual: 'modes',
    paragraphs: [
      'Cash Cage can settle any game in two ways.',
      'Direct: the app works out the fewest payments it can find between the playing players, where winners get paid directly by the losers. The summary shows exactly who owes who, and how much.',
      "Banker: one person, playing or not, is the designated banker and handles all the cash. The summary shows who the banker needs to pay and how much, linked to each player's preferred payment method, just like at a real table. It assumes the banker has received all buy-ins before the game ends.",
    ],
  },
  {
    id: 'rounding',
    title: 'Rounding',
    icon: 'cash-outline',
    paragraphs: [
      'Rounding sets each payment to a round, easy amount so nobody is stuck making change.',
      'A $5 unit rounds every payment to the nearest $5, while "Exact" keeps payments down to the cent. The app still makes sure the total owed and the total paid are equal, even when individual payments are rounded up or down.',
    ],
  },
  {
    id: 'imbalance-tolerance',
    title: 'Imbalance tolerance',
    icon: 'warning-outline',
    paragraphs: [
      "Imbalance tolerance sets how far a game's books can be off before Cash Cage warns you at game completion. When the total cashed out differs from the total bought in by more than this amount, you'll get a heads-up before the game settles.",
      "Pick a tighter limit (or Exact) to catch every discrepancy, or a looser one for casual games where being off by a few dollars is fine.",
      'This is only a warning. You can always finish the game anyway, but the settlements will not be optimized if you do.',
    ],
  },
  {
    id: 'saved-players',
    title: 'Saved players',
    icon: 'people-outline',
    paragraphs: [
      'Players you add and their payment information are remembered, so you can reuse them in future games without retyping names.',
      `These players can be saved during an active game, or added/deleted directly in the settings. Free accounts remember up to ${FREE_SAVED_CAP} players, and Pro remembers up to ${PRO_SAVED_CAP}.`,
    ],
  },
  {
    id: 'swipe-actions',
    title: 'Swiping player cards',
    icon: 'swap-horizontal-outline',
    visual: 'swipe',
    paragraphs: [
      'Swipe a player card to reveal their quick actions.',
      'Active players: tap to rename, swipe right to mark complete (cashed out and left), or swipe left to delete.',
      'Completed players: swipe right to reactivate them back into the game, or swipe left to delete.',
    ],
  },
  {
    id: 'activity-log',
    title: 'Activity log',
    icon: 'time-outline',
    paragraphs: [
      'Every game keeps a log of what was entered and when: players added, removed and renamed, each buy-in and cash-out change, players marked done or back in play, and when the game was completed or reopened.',
      "Tap the clock at the top of a game to open it. Tap player names to see only their changes; select several, or none for everyone. People you share the game with see the log as it was when the link was last updated.",
      'Games from before version 2.1.2 start a log from their next change.',
    ],
  },
  {
    id: 'sharing',
    title: 'Sharing & getting paid',
    icon: 'share-social-outline',
    paragraphs: [
      'Once a game is settled, tap Share to send the results to any group chat, so everyone sees who pays who and how much.',
      'If players saved a preferred payment method (like Venmo or PayPal), Cash Cage includes their handle in that message.',
      "When you're online, the message includes a link to the full results. Players open it in Cash Cage to see the balances and who pays who; they need the app and an account. It's read-only.",
    ],
  },
  {
    id: 'summary-why-direct',
    title: 'Why these payments?',
    icon: 'git-compare-outline',
    paragraphs: [
      'These payments come from the Direct settlement mode.',
      'Cash Cage looked for the fewest payments it could find to settle the group.',
      'Each card shows a player who gets paid, who pays them, and exactly how much.'
    ],
  },
  {
    id: 'summary-why-banker',
    title: 'Why these payments?',
    icon: 'person-outline',
    paragraphs: [
      'These payments run through the designated banker, using the Banker settlement mode.',
      'Each player card shows how much they cashed out with, and a Pay button that sends the payment to their preferred payment method.',
    ],
  },
  {
    id: 'your-stats',
    title: 'Your stats',
    icon: 'stats-chart-outline',
    paragraphs: [
      'Your Account tab tracks every completed game: the pot of each game, your average table, average buy-in and games per month, table records, and a leaderboard of your saved players.',
      "Tap a player's name to see their own stats: net over time, win rate, streaks and game history.",
      `Free accounts see the pot chart, the host tiles, the leaderboard, each player's win rate, streak and average night, and the biggest night, worst night and "up the most" records. The rest is Pro.`,
      "Games played in a currency other than your account's aren't counted.",
    ],
  },
  {
    id: 'linking-past-games',
    title: 'Linking past games',
    icon: 'link-outline',
    paragraphs: [
      "Stats count a player's games once they're linked to a saved player. If you saved a player after already playing with them, their earlier games aren't linked yet.",
      'Tap "Link past games" on their card in Saved players or in their stats, and pick the games that are theirs. Games are matched by name, and you choose which to link. You can undo right after.',
    ],
  },
  {
    id: 'exporting-games',
    title: 'Exporting your games',
    icon: 'download-outline',
    paragraphs: [
      'Pro accounts can export every completed game as a spreadsheet file (CSV) from Settings → Export Games.',
      'Each row is one player in one game: date, game, currency, player, saved player, buy-ins, cash-outs and net.',
    ],
  },
];

/** Topics shown in the active-game (?) sheet. */
export const ACTIVE_GAME_TOPIC_IDS: HelpTopicId[] = [
  'settlement-modes',
  'rounding',
  'imbalance-tolerance',
  'saved-players',
  'swipe-actions',
  'activity-log',
];

export type HelpContext = 'guide' | 'sheet';

/** The visual a topic shows in a context: the modes diagram is guide-only. */
export function topicVisual(
  topic: HelpTopic,
  context: HelpContext,
): 'swipe' | 'modes' | undefined {
  if (topic.visual === 'modes' && context !== 'guide') return undefined;
  return topic.visual;
}

export interface GuideSection {
  label: string;
  ids: HelpTopicId[];
}

/** The full Guide, grouped by the order of a game night. */
export const GUIDE_SECTIONS: GuideSection[] = [
  { label: 'Before the game', ids: ['saved-players'] },
  { label: 'During the game', ids: ['swipe-actions', 'settlement-modes', 'rounding', 'imbalance-tolerance', 'activity-log'] },
  { label: 'After the game', ids: ['sharing', 'your-stats', 'linking-past-games', 'exporting-games'] },
];

/** Topics shown in the summary (?) sheet, branched on settlement mode. */
export function getSummaryTopicIds(mode?: 'optimal' | 'banker'): HelpTopicId[] {
  const why: HelpTopicId =
    mode === 'banker' ? 'summary-why-banker' : 'summary-why-direct';
  return [why, 'rounding', 'sharing', 'activity-log'];
}

/** Resolve ids to topics, preserving order and dropping any unknown id. */
export function getTopicsByIds(ids: HelpTopicId[]): HelpTopic[] {
  return ids
    .map((id) => HELP_TOPICS.find((t) => t.id === id))
    .filter((t): t is HelpTopic => !!t);
}
