import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import type { Game } from '@/types/game';
import {
  REVIEW_OPEN_DELAY_MS,
  countCompletedGames,
  hasRecentActiveGame,
  maybeAskForReview,
} from '@/utils/reviewPrompt';

export interface AppStateLike {
  currentState: string;
  addEventListener(type: 'change', cb: (s: string) => void): { remove(): void };
}

/**
 * Asks for an App Store review on the next app OPEN after a completed game.
 * An open is a cold start or a background -> active transition that lands on a focused Home.
 * Leaving Home uses the open up, so Done -> Home in the same session never prompts; navigating
 * back to Home and inactive -> active (Control Center, Face ID, system alerts) never arm it.
 */
export function useReviewOnOpen(params: {
  focused: boolean;
  games: Game[];
  accountCreatedAt: Date | null;
  gamesLoaded: boolean;
  /** True while the reminder ask owns this open; the open is consumed without asking. */
  blocked?: boolean;
  /** True while another prompt has the open (sheet pending or visible); the open is consumed on sight. */
  consumeOpen?: boolean;
  appStateSource?: AppStateLike;
}): void {
  const { focused, games, accountCreatedAt, gamesLoaded, blocked = false, consumeOpen = false, appStateSource = AppState } = params;

  const [armed, setArmed] = useState(true); // cold start is an open
  const [appActive, setAppActive] = useState(appStateSource.currentState === 'active');
  const gamesRef = useRef(games);
  const createdRef = useRef(accountCreatedAt);
  gamesRef.current = games;
  createdRef.current = accountCreatedAt;
  const wasBackgroundedRef = useRef(appStateSource.currentState === 'background');
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;

  // Leaving Home (e.g. into a game) uses up the open.
  const prevFocusedRef = useRef(focused);
  useEffect(() => {
    if (prevFocusedRef.current && !focused) setArmed(false);
    prevFocusedRef.current = focused;
  }, [focused]);

  useEffect(() => {
    const sub = appStateSource.addEventListener('change', (next) => {
      setAppActive(next === 'active');
      if (next === 'background') wasBackgroundedRef.current = true;
      if (next === 'active' && wasBackgroundedRef.current) {
        wasBackgroundedRef.current = false;
        if (focusedRef.current) setArmed(true);
      }
    });
    return () => sub.remove();
  }, [appStateSource]);

  // Seen while armed: the ask took this open, even if it is answered before the 3 s timer.
  useEffect(() => {
    if (armed && consumeOpen) setArmed(false);
  }, [armed, consumeOpen]);

  const ready = accountCreatedAt !== null && gamesLoaded;

  useEffect(() => {
    if (!armed || !focused || !appActive || !ready) return;
    const timer = setTimeout(() => {
      setArmed(false);
      if (blockedRef.current) return;
      const current = gamesRef.current;
      if (hasRecentActiveGame(current, Date.now())) return;
      void maybeAskForReview('open', {
        completedGames: countCompletedGames(current),
        accountCreatedAt: createdRef.current,
      });
    }, REVIEW_OPEN_DELAY_MS);
    return () => clearTimeout(timer);
  }, [armed, focused, appActive, ready]);
}
