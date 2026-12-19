import { shouldSendLink, shouldRepublishOnSettle, settlementsDiffer } from '@/utils/sharePublishGate';

describe('shouldSendLink', () => {
  it('sends the link when this write acked', () => {
    expect(shouldSendLink({ acked: true, previouslyAcked: undefined })).toBe(true);
  });

  it('sends the link when an earlier write acked, even on a timeout now', () => {
    // The document exists from that earlier ack. A timeout here means the
    // recipient may read a stale snapshot — not a dead link.
    expect(shouldSendLink({ acked: false, previouslyAcked: true })).toBe(true);
  });

  it('withholds the link on a first share that timed out', () => {
    expect(shouldSendLink({ acked: false, previouslyAcked: undefined })).toBe(false);
  });

  it('withholds the link when a first share timed out and the second also timed out', () => {
    // THE REGRESSION. The old code read `raceResult === 'acked' || isRefresh`,
    // and isRefresh was true here because share #1 persisted the minted
    // shareId. A link went out to a document that may never have been written.
    // previouslyAcked is an explicit false, not undefined: share #1 stored it.
    expect(shouldSendLink({ acked: false, previouslyAcked: false })).toBe(false);
  });

  it('sends the link when both this write and an earlier one acked', () => {
    expect(shouldSendLink({ acked: true, previouslyAcked: true })).toBe(true);
  });
});

describe('shouldRepublishOnSettle', () => {
  const live = { shareId: 'abcdefghij0123456789', shareAcked: true as const };
  const ctx = { uid: 'u1', isOnline: true };

  it('true for an acked share, signed in and online', () => {
    expect(shouldRepublishOnSettle(live, ctx)).toBe(true);
  });

  it('false when shareId is missing', () => {
    expect(shouldRepublishOnSettle({ shareAcked: true }, ctx)).toBe(false);
  });

  it('false when shareAcked is not true', () => {
    // A minted id whose write never acked: the host never sent the link.
    expect(shouldRepublishOnSettle({ shareId: live.shareId }, ctx)).toBe(false);
    expect(shouldRepublishOnSettle({ shareId: live.shareId, shareAcked: false }, ctx)).toBe(false);
  });

  it('false when uid is undefined', () => {
    expect(shouldRepublishOnSettle(live, { uid: undefined, isOnline: true })).toBe(false);
  });

  it('false when offline', () => {
    expect(shouldRepublishOnSettle(live, { uid: 'u1', isOnline: false })).toBe(false);
  });

  it('false when listsRepaired is true', () => {
    expect(shouldRepublishOnSettle({ ...live, listsRepaired: true }, ctx)).toBe(false);
  });
});

describe('settlementsDiffer', () => {
  const a = [{ from: 'Daniel', to: 'Quinn', amount: 150 }];

  it('false for equal from/to/amount in the same order', () => {
    expect(settlementsDiffer(a, [{ from: 'Daniel', to: 'Quinn', amount: 150 }])).toBe(false);
  });

  it('true when an amount differs', () => {
    expect(settlementsDiffer(a, [{ from: 'Daniel', to: 'Quinn', amount: 50 }])).toBe(true);
  });

  it('true when lengths differ', () => {
    expect(settlementsDiffer(a, [])).toBe(true);
  });

  it('true when from or to differs', () => {
    expect(settlementsDiffer(a, [{ from: 'Doyle', to: 'Quinn', amount: 150 }])).toBe(true);
    expect(settlementsDiffer(a, [{ from: 'Daniel', to: 'Ada', amount: 150 }])).toBe(true);
  });
});
