import type { Game, PaymentCarrier } from '@/types/game';
import type { SavedPlayer } from '@/services/savedPlayersService';
import type { LinkReceipt } from '@/services/syncService';
import { distinctGameCount, latestPaymentAmong, type EntryRef } from './linkPastGames';
import {
  paymentWriteBackAction,
  paymentWriteBackPatch,
  samePaymentSet,
} from './paymentMethods';

export interface LinkFlowDeps {
  link: (savedPlayerId: string, refs: EntryRef[]) => Promise<LinkReceipt>;
  undo: (receipt: LinkReceipt) => Promise<unknown>;
  games: () => Game[];
  getSaved: (id: string) => Promise<SavedPlayer | undefined>;
  updateSaved: (id: string, patch: PaymentCarrier) => Promise<unknown>;
  confirmPayment: (name: string) => Promise<boolean>;
}

export interface LinkOutcome {
  receipt: LinkReceipt;
  linkedGames: number;
  paymentBefore: PaymentCarrier | undefined;
  paymentWritten: PaymentCarrier | undefined;
}

/**
 * Link the refs, then carry the newest linked entry's payment onto the saved
 * player (silently, or after a confirm when it would replace something).
 * Saved payment is never written into games.
 */
export async function performLink(
  deps: LinkFlowDeps,
  saved: SavedPlayer,
  refs: EntryRef[],
): Promise<LinkOutcome> {
  const receipt = await deps.link(saved.id, refs);
  const changedRefs = receipt.changed.map(c => c.ref);
  const outcome: LinkOutcome = {
    receipt,
    linkedGames: distinctGameCount(changedRefs),
    paymentBefore: undefined,
    paymentWritten: undefined,
  };
  if (changedRefs.length === 0) return outcome;

  const source = latestPaymentAmong(deps.games(), changedRefs);
  if (!source) return outcome;

  // The caller's snapshot may predate an earlier link or edit; decide from what is stored now.
  // A failed read skips the payment step: the snapshot could overwrite a stored payment, and
  // the games are already linked, so the link must still succeed.
  let stored: SavedPlayer | undefined;
  try {
    stored = await deps.getSaved(saved.id);
  } catch (e) {
    console.warn('Link past games: could not read saved player; payment left unchanged', e);
    return outcome;
  }
  const current = stored ?? saved;
  const action = paymentWriteBackAction(current, source);
  if (action === 'skip') return outcome;
  if (action === 'confirm' && !(await deps.confirmPayment(current.name))) return outcome;

  const before: PaymentCarrier =
    current.methods || current.defaultMethod
      ? { methods: current.methods, defaultMethod: current.defaultMethod }
      : {};
  await deps.updateSaved(saved.id, paymentWriteBackPatch(source));
  return { ...outcome, paymentBefore: before, paymentWritten: source };
}

export interface UndoOutcome {
  /** The games were unlinked, but the saved payment could not be checked or put back. */
  paymentRestoreFailed: boolean;
}

/** Undo the link; restore the saved payment only if it is still what the link wrote. */
export async function performUndo(deps: LinkFlowDeps, outcome: LinkOutcome): Promise<UndoOutcome> {
  const restored = { paymentRestoreFailed: false };
  await deps.undo(outcome.receipt);
  if (!outcome.paymentWritten) return restored;
  const id = outcome.receipt.savedPlayerId;
  // The games are already unlinked; a failed read only skips the payment restore, and the
  // caller tells the user the payment was not put back.
  let current: SavedPlayer | undefined;
  try {
    current = await deps.getSaved(id);
  } catch (e) {
    console.warn('Link past games: could not read saved player; payment not restored', e);
    return { paymentRestoreFailed: true };
  }
  if (!current || !samePaymentSet(current, outcome.paymentWritten)) return restored;
  await deps.updateSaved(id, paymentWriteBackPatch(outcome.paymentBefore ?? {}));
  return restored;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export function offerMessage(name: string, n: number): string {
  return `${name} has ${n} past ${plural(n, 'game', 'games')}. Link ${plural(n, 'it', 'them')}?`;
}

export function linkedMessage(name: string, n: number): string {
  return `Linked ${n} ${plural(n, 'game', 'games')} to ${name}.`;
}

export function undoPaymentNotRestoredMessage(name: string): string {
  return `Unlinked ${name}'s games, but their saved payment could not be put back.`;
}

export function paymentConfirmMessage(name: string): string {
  return `Use ${name}'s payment from their last linked game?`;
}

export function linkButtonLabel(n: number): string {
  return `Link ${n} ${plural(n, 'game', 'games')}`;
}

export function olderGamesLabel(k: number): string {
  return `+${k} older ${plural(k, 'game', 'games')}`;
}
