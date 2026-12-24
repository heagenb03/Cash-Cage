import { resolveRenameBinding, confirmWhenRenamed } from '../renameBinding';
import type { SavedPlayer } from '@/services/savedPlayersService';

const fin = { id: 's-fin', name: 'Fin' } as SavedPlayer;
const bob = { id: 's-bob', name: 'Bob' } as SavedPlayer;

describe('resolveRenameBinding (bug-791)', () => {
  it('keeps the link and offers a rename when the new name matches no saved player', () => {
    expect(resolveRenameBinding(fin, 'Finn', [])).toEqual({ kind: 'keep', offerRename: true });
  });

  it('keeps the link and offers a rename on a case-only change', () => {
    expect(resolveRenameBinding(fin, 'FIN', [fin])).toEqual({ kind: 'keep', offerRename: true });
  });

  it('keeps the link without a prompt when the new name is the saved name exactly', () => {
    expect(resolveRenameBinding(fin, 'Fin', [fin])).toEqual({ kind: 'keep', offerRename: false });
  });

  it('rebinds to another saved player whose name matches', () => {
    expect(resolveRenameBinding(fin, 'Bob', [bob])).toEqual({ kind: 'rebind', saved: bob });
  });

  it('unbinds when the new name matches 2+ saved players', () => {
    expect(resolveRenameBinding(fin, 'Bob', [bob, { ...bob, id: 's-bob2' }])).toEqual({ kind: 'unbind' });
  });

  it('binds an unlinked player to a unique match, as today', () => {
    expect(resolveRenameBinding(undefined, 'Bob', [bob])).toEqual({ kind: 'rebind', saved: bob });
  });

  it('leaves an unlinked player unlinked when nothing matches, as today', () => {
    expect(resolveRenameBinding(undefined, 'Zed', [])).toEqual({ kind: 'unbind' });
  });

  it('treats a binding to a deleted saved player as unlinked', () => {
    // the caller passes undefined when getSavedPlayerById finds nothing
    expect(resolveRenameBinding(undefined, 'Finn', [])).toEqual({ kind: 'unbind' });
  });
});

describe('confirmWhenRenamed (bug-791 review)', () => {
  it('turns a silent payment write-back into a confirm when the slot name differs from the saved name', () => {
    expect(confirmWhenRenamed('silent', 'Zed', 'Fin')).toBe('confirm');
  });

  it('keeps silent when the names match ignoring case and spaces', () => {
    expect(confirmWhenRenamed('silent', ' fin ', 'Fin')).toBe('silent');
  });

  it('never changes skip or confirm', () => {
    expect(confirmWhenRenamed('skip', 'Zed', 'Fin')).toBe('skip');
    expect(confirmWhenRenamed('confirm', 'Fin', 'Fin')).toBe('confirm');
  });
});
