import { useCallback, useEffect, useRef, useState } from 'react';
import { readPref, writePref } from '@/services/userPrefsService';
import {
  ACCOUNT_SECTIONS_KEY,
  SECTIONS_OPEN,
  parseSectionsCollapsed,
  type SectionsCollapsed,
} from '@/utils/accountSections';

/**
 * Account page collapsed sections, saved per account at
 * `cc.accountSectionsCollapsed:<uid>`. `collapsed` is null until the stored
 * value for the CURRENT uid has loaded, so callers can hold the sections back
 * instead of flashing them open. Signed out: open, and toggling saves nothing.
 */
export function useSectionsCollapsed(uid: string | undefined): {
  collapsed: SectionsCollapsed | null;
  toggle: (section: keyof SectionsCollapsed) => void;
} {
  const [state, setState] = useState<{ uid: string | undefined; value: SectionsCollapsed | null }>(
    () => ({ uid, value: uid ? null : SECTIONS_OPEN }),
  );

  // Reset during render on a uid change so account B never renders a frame
  // with account A's state.
  let current = state;
  if (state.uid !== uid) {
    current = { uid, value: uid ? null : SECTIONS_OPEN };
    setState(current);
  }

  const currentRef = useRef(current);
  currentRef.current = current;

  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    readPref(ACCOUNT_SECTIONS_KEY, uid).then((raw) => {
      if (cancelled) return;
      const value = parseSectionsCollapsed(raw);
      setState((prev) => (prev.uid === uid && prev.value === null ? { uid, value } : prev));
    });
    return () => {
      cancelled = true;
    };
  }, [uid]);

  const toggle = useCallback((section: keyof SectionsCollapsed) => {
    const { uid: u, value } = currentRef.current;
    if (!u || value === null) return;
    const next = { ...value, [section]: !value[section] };
    currentRef.current = { uid: u, value: next };
    setState({ uid: u, value: next });
    void writePref(ACCOUNT_SECTIONS_KEY, u, JSON.stringify(next));
  }, []);

  return { collapsed: current.value, toggle };
}
