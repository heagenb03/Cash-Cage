import { useCallback, useEffect, useRef, useState } from 'react';
import { readPref, writePref } from '@/services/userPrefsService';
import {
  ACCOUNT_SECTIONS_KEY,
  SECTIONS_PREVIEW,
  parseSectionsExpanded,
  type SectionsExpanded,
} from '@/utils/accountSections';

/**
 * Account page "showing all" flags, saved per account at
 * `cc.accountSectionsExpanded:<uid>`. `expanded` is null until the stored
 * value for the CURRENT uid has loaded, so callers can hold the sections back
 * instead of flashing the wrong length. Signed out: preview, and toggling
 * saves nothing.
 */
export function useSectionsExpanded(uid: string | undefined): {
  expanded: SectionsExpanded | null;
  toggle: (section: keyof SectionsExpanded) => void;
} {
  const [state, setState] = useState<{ uid: string | undefined; value: SectionsExpanded | null }>(
    () => ({ uid, value: uid ? null : SECTIONS_PREVIEW }),
  );

  // Reset during render on a uid change so account B never renders a frame
  // with account A's state.
  let current = state;
  if (state.uid !== uid) {
    current = { uid, value: uid ? null : SECTIONS_PREVIEW };
    setState(current);
  }

  const currentRef = useRef(current);
  currentRef.current = current;

  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    readPref(ACCOUNT_SECTIONS_KEY, uid).then((raw) => {
      if (cancelled) return;
      const value = parseSectionsExpanded(raw);
      setState((prev) => (prev.uid === uid && prev.value === null ? { uid, value } : prev));
    });
    return () => {
      cancelled = true;
    };
  }, [uid]);

  const toggle = useCallback((section: keyof SectionsExpanded) => {
    const { uid: u, value } = currentRef.current;
    if (!u || value === null) return;
    const next = { ...value, [section]: !value[section] };
    currentRef.current = { uid: u, value: next };
    setState({ uid: u, value: next });
    void writePref(ACCOUNT_SECTIONS_KEY, u, JSON.stringify(next));
  }, []);

  return { expanded: current.value, toggle };
}
