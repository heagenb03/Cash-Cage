export const DEVICES = {
  iphone: { width: 1290, height: 2796, dir: 'iphone-6_9' },
  ipad: { width: 2064, height: 2752, dir: 'ipad-13' },
};

// 2.1.0 set (item E1, 2026-12-05). Every capture is from Heagen's iPhone 16 on the main
// account seeded with `qa.mjs seed store-demo`, in captures/2.1.0/. Status bars were
// tidied after capture (one clean 5:15 bar pasted over rows 0-149 of each; nothing
// below changed), which also removed friend-shared's "◀ Notes" breadcrumb.
const CAP = '../captures/2.1.0';
// 2.1.0 iPad set (item E2, 2026-12-06): Heagen's iPad 10th gen (1640x2360), same account state.
const CAP_IPAD = '../captures/2.1.0-ipad';
// 2.1.2 set (Dec 2026): slides 1, 3, 4 and 5 recaptured on the same devices after the active
// screen revamp and the activity log; store-demo re-seeded (Poker Night, $400 still to cash out).
// Status bars pasted with statusbar.mjs: iPhone from the 2.1.0 summary (5:15), iPad from the 2.1.2
// iPad summary (11:15 AM Sat Dec 26; the 2.1.0 bar's Sun Dec 6 clashed with the game's date).
// Slides 2 and 6 keep 2.1.0.
const CAP_212 = '../captures/2.1.2';
const CAP_212_IPAD = '../captures/2.1.2-ipad';

// The app's real Share output for the completed Friday Night Poker (Daniel and Wolfgang
// cash out $200 each), pasted by Heagen 2026-12-26, with its final URL line removed:
// slide 3 shows the link as the chat client's preview card instead (no raw share URL on
// any slide). Four transfers.
const SHARE_TEXT = `Friday Night Poker

Total Pot: $2,100.00

Settlements:
• Doyle (Venmo @doylethewhale): $200.00 from Daniel
• Maria (Venmo @mariahluvpoker): $100.00 from Wolfgang, $80.00 from Johnny
• Phil (Zelle (123)456-7890): $220.00 from Johnny


View the game and pay with a tap:`;

export const SLIDES = [
  {
    // Poker Night's summary: 7 players settled in 4 payments (greedy needs 6), round amounts,
    // Doyle's card expanded. No number or comparison in the copy (2.1.2 spec). Headline
    // picked by Heagen on the render (2026-12-26).
    n: 1, template: 'device-slide.html', layout: 'hero',
    kicker: 'Settle Up', headline: ['Fewest Payments,', 'No Loose Change'],
    capture: `${CAP_212}/summary.png`,
    deviceWidth: '88%', deviceY: '-8%',
    perDevice: { ipad: { capture: `${CAP_212_IPAD}/summary.png`, deviceWidth: '80%', deviceY: '-11%' } },
    cards: [],
  },
  {
    // Two phones: the Account page (pot per game, records) behind on the left,
    // Doyle's player sheet (net chart, W5 streak) in front on the right. If either
    // is unreadable at thumbnail size, this splits into two slides (plan Task 6).
    n: 2, template: 'device-slide.html', layout: 'duo',
    kicker: 'Poker Stats', headline: ['Know Your Table', 'Game After Game'],
    capture: `${CAP}/account-stats.png`,
    capture2: `${CAP}/player-doyle.png`,
    deviceWidth: '64%', deviceY: '-3%',
    deviceWidth2: '64%', deviceY2: '11%',
    perDevice: { ipad: { capture: `${CAP_IPAD}/account-stats.png`, capture2: `${CAP_IPAD}/player-doyle.png`, deviceWidth: '52%', deviceY: '-8%', deviceWidth2: '66%', deviceY2: '18%' } },
    cards: [],
  },
  {
    // Chat behind (the share text after it has left the app, link as a preview
    // card), the friend's phone in front of its lower half: the shared game with Pay.
    // `sentStyle: 'accent'` keeps the grey sent bubble (see the slide-3 tests).
    n: 3, template: 'chat-slide.html',
    kicker: 'Share & Pay', headline: ['Tap The Link,', 'Pay In One Tap'],
    sentStyle: 'accent',
    shareText: SHARE_TEXT,
    linkPreview: {
      title: 'Cash Cage: see who owes what',
      domain: 'cashcage-app.web.app',
      image: '../../../public/og-share.png',
    },
    chat: { title: 'The Fishes', members: ['D', 'M', 'P', 'W'], count: 6 },
    // Matches the 5:15 in the captures' status bars.
    timestamp: '5:15 PM',
    // Emoji depend on Chromium's system-font fallback (Inter has no emoji glyphs).
    reactions: { emoji: ['\u{1F525}', '\u{1F4B0}'], count: 3 },
    // Rail-agnostic by contract -- see the 'reply copy names no payment rail' test.
    // Johnny pays both Maria and Phil in this game.
    replies: [],
    // Heagen's pick (R of three angles, 2026-12-05): bottom-right, tilted right, so the
    // card's icon and title start stay visible to its left and Pay is in view.
    // Round 2 (3C): phone 60% -> 54% so the preview card's title shows beside it.
    phone: { capture: `${CAP_212}/friend-shared.png`, x: '50%', deviceY: '57%', deviceWidth: '54%', tilt: '6deg' },
    // timestamp matches the iPad status bar (2.1.2: the iPad Poker Night capture's own bar,
    // 11:15 AM Sat Dec 26, so the bar's date matches the game's).
    perDevice: { ipad: { timestamp: '11:15 AM', phone: { capture: `${CAP_212_IPAD}/friend-shared.png`, x: '50%', deviceY: '57%', deviceWidth: '54%', tilt: '6deg' } } },
    cards: [],
  },
  {
    // Two phones: the activity log page behind, the revamped active game (Pot, Still in,
    // To cash out; Activity | Settings) in front (Heagen, 2026-12-26: active in front).
    n: 4, template: 'device-slide.html', layout: 'duo',
    kicker: 'Game Night', headline: ['Track Every', 'Buy-In & Cashout'],
    capture: `${CAP_212}/activity.png`,
    capture2: `${CAP_212}/active.png`,
    deviceWidth: '64%', deviceY: '-3%',
    deviceWidth2: '64%', deviceY2: '11%',
    perDevice: { ipad: { capture: `${CAP_212_IPAD}/activity.png`, capture2: `${CAP_212_IPAD}/active.png`, deviceWidth: '52%', deviceY: '-8%', deviceWidth2: '66%', deviceY2: '18%' } },
    cards: [],
  },
  {
    // Settings panel opened from the Activity | Settings bar, Banker selected.
    n: 5, template: 'device-slide.html', layout: 'left',
    kicker: 'Two Ways to Settle', headline: ['Direct Or Banker', 'Your Call'],
    capture: `${CAP_212}/settings-banker.png`,
    deviceWidth: '94%', deviceY: '-6%', deviceX: '1%',
    perDevice: { ipad: { capture: `${CAP_212_IPAD}/settings-banker.png`, deviceWidth: '90%', deviceY: '-8%', deviceX: '7%' } },
    cards: [],
  },
  {
    // Saved players with their payment handles at the right edge of each row, so
    // (iPad: deviceX pulls the bleed in so the handles stay on canvas)
    // the right-edge bleed stays small (see layout-right in base.css).
    n: 6, template: 'device-slide.html', layout: 'right',
    kicker: 'Saved Players', headline: ['Your Table,', 'On Every Device'],
    capture: `${CAP}/saved-players.png`,
    deviceWidth: '120%', deviceY: '-1%',
    perDevice: { ipad: { capture: `${CAP_IPAD}/saved-players.png`, deviceWidth: '96%', deviceY: '-1%', deviceX: '6%' } },
    cards: [],
  },
];
