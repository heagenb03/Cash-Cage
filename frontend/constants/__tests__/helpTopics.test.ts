// Keeps the real service (and Firebase) out of the top-level import.
jest.mock('@/services/savedPlayersService', () => ({ FREE_SAVED_CAP: 15, PRO_SAVED_CAP: 200 }));

import {
  HELP_TOPICS,
  ACTIVE_GAME_TOPIC_IDS,
  GUIDE_SECTIONS,
  topicVisual,
  getSummaryTopicIds,
  getTopicsByIds,
  HelpTopic,
  HelpTopicId,
} from '../helpTopics';

describe('helpTopics', () => {
  it('every subset id references a real topic', () => {
    const known = new Set(HELP_TOPICS.map((t) => t.id));
    const all: HelpTopicId[] = [
      ...ACTIVE_GAME_TOPIC_IDS,
      ...GUIDE_SECTIONS.flatMap((s) => s.ids),
      ...getSummaryTopicIds('optimal'),
      ...getSummaryTopicIds('banker'),
    ];
    all.forEach((id) => expect(known.has(id)).toBe(true));
  });

  it('getSummaryTopicIds returns the banker "why" topic in banker mode', () => {
    expect(getSummaryTopicIds('banker')).toEqual([
      'summary-why-banker',
      'rounding',
      'sharing',
      'activity-log',
    ]);
  });

  it('getSummaryTopicIds returns the direct "why" topic for optimal or undefined', () => {
    const direct = ['summary-why-direct', 'rounding', 'sharing', 'activity-log'];
    expect(getSummaryTopicIds('optimal')).toEqual(direct);
    expect(getSummaryTopicIds(undefined)).toEqual(direct);
  });

  it('getTopicsByIds preserves order and drops unknown ids', () => {
    const topics = getTopicsByIds(['rounding', 'nonexistent' as HelpTopicId, 'sharing']);
    expect(topics.map((t) => t.id)).toEqual(['rounding', 'sharing']);
  });

  it('the swipe topic carries the swipe visual marker', () => {
    const swipe = HELP_TOPICS.find((t) => t.id === 'swipe-actions');
    expect(swipe?.visual).toBe('swipe');
  });

  it('groups the guide into before, during and after the game', () => {
    expect(GUIDE_SECTIONS).toEqual([
      { label: 'Before the game', ids: ['saved-players'] },
      { label: 'During the game', ids: ['swipe-actions', 'settlement-modes', 'rounding', 'imbalance-tolerance', 'activity-log'] },
      { label: 'After the game', ids: ['sharing', 'your-stats', 'linking-past-games', 'exporting-games'] },
    ]);
  });

  it('the guide leaves out the summary-only "why" topics', () => {
    const ids = GUIDE_SECTIONS.flatMap((s) => s.ids);
    expect(ids).not.toContain('summary-why-direct');
    expect(ids).not.toContain('summary-why-banker');
  });

  it('active-game and summary sheets carry the activity-log topic', () => {
    expect(ACTIVE_GAME_TOPIC_IDS).toEqual([
      'settlement-modes', 'rounding', 'imbalance-tolerance', 'saved-players', 'swipe-actions', 'activity-log',
    ]);
  });

  it('every topic has a title, an icon and at least one paragraph', () => {
    HELP_TOPICS.forEach((t) => {
      expect(t.title.length).toBeGreaterThan(0);
      expect(t.icon.length).toBeGreaterThan(0);
      expect(t.paragraphs.length).toBeGreaterThan(0);
    });
  });

  it('the swipe visual shows in the guide and in sheets', () => {
    const swipe = HELP_TOPICS.find((t) => t.id === 'swipe-actions')!;
    expect(topicVisual(swipe, 'guide')).toBe('swipe');
    expect(topicVisual(swipe, 'sheet')).toBe('swipe');
  });

  it('the Direct vs Banker diagram shows in the guide only', () => {
    const modes = HELP_TOPICS.find((t) => t.id === 'settlement-modes')!;
    expect(topicVisual(modes, 'guide')).toBe('modes');
    expect(topicVisual(modes, 'sheet')).toBeUndefined();
  });

  it('a topic without a visual has none in either context', () => {
    const rounding = HELP_TOPICS.find((t) => t.id === 'rounding')!;
    expect(topicVisual(rounding, 'guide')).toBeUndefined();
    expect(topicVisual(rounding, 'sheet')).toBeUndefined();
  });

  it('no known typos remain in any topic', () => {
    const text = HELP_TOPICS.flatMap((t) => [t.title, ...t.paragraphs]).join(' ');
    ['handeling', 'recieved', 'settlmenet', 'Eacgh', 'So A $5', 'does takes'].forEach((typo) =>
      expect(text).not.toContain(typo),
    );
  });

  it('saved-player caps come from the constants', () => {
    // Fake values, so a hardcoded 15 / 200 fails this test.
    jest.isolateModules(() => {
      // Needed: without it the doMock below does not override the top-level mock.
      jest.resetModules();
      jest.doMock('@/services/savedPlayersService', () => ({ FREE_SAVED_CAP: 7, PRO_SAVED_CAP: 99 }));
      const { HELP_TOPICS: topics } = require('../helpTopics');
      const saved = topics.find((t: HelpTopic) => t.id === 'saved-players').paragraphs.join(' ');
      expect(saved).toContain('up to 7 players');
      expect(saved).toContain('up to 99');
    });
  });

  it('sharing explains the results link', () => {
    const sharing = HELP_TOPICS.find((t) => t.id === 'sharing')!.paragraphs.join(' ');
    expect(sharing).toContain('link to the full results');
  });
});

describe('approved wording (2026-12-04)', () => {
  const para = (id: HelpTopicId) => HELP_TOPICS.find((t) => t.id === id)!.paragraphs.join(' ');

  it('uses the approved sentences', () => {
    expect(para('sharing')).toContain(
      'Once a game is settled, tap Share to send the results to any group chat, so everyone sees who pays who and how much.',
    );
    expect(para('summary-why-direct')).toContain('These payments come from the Direct settlement mode.');
    expect(para('summary-why-direct')).toContain(
      'Each card shows a player who gets paid, who pays them, and exactly how much.',
    );
    expect(para('imbalance-tolerance')).toContain(
      "Imbalance tolerance sets how far a game's books can be off before Cash Cage warns you at game completion.",
    );
    expect(para('imbalance-tolerance')).toContain(
      'This is only a warning. You can always finish the game anyway, but the settlements will not be optimized if you do.',
    );
    expect(para('rounding')).toContain(
      'Rounding sets each payment to a round, easy amount so nobody is stuck making change.',
    );
  });

  it('the settlement-modes body no longer promises a time-limited search', () => {
    const body = HELP_TOPICS.find((t) => t.id === 'settlement-modes')!.paragraphs.join(' ');
    expect(body).not.toContain('few seconds');
    expect(body).toContain('The summary shows exactly who owes who, and how much.');
  });

  it('the rounding topic is titled "Rounding"', () => {
    const rounding = HELP_TOPICS.find((t) => t.id === 'rounding')!;
    expect(rounding.title).toBe('Rounding');
  });

  it('no How It Works topic title ends with a question mark', () => {
    const byId = new Map(HELP_TOPICS.map((t) => [t.id, t]));
    GUIDE_SECTIONS.flatMap((s) => s.ids).forEach((id) => {
      expect(byId.get(id)!.title.endsWith('?')).toBe(false);
    });
  });

  it('drops the old phrasings', () => {
    const all = HELP_TOPICS.flatMap((t) => t.paragraphs).join(' ');
    for (const s of ['Player-to-Player', 'friendly desired', 'warns before game completion', 'warning as you can']) {
      expect(all).not.toContain(s);
    }
  });
});
