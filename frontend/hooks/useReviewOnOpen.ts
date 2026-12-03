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
 * An open is a cold start or a background -> active transition; navigating back to Home and
 * inactive -> active (Control Center, Face ID, system alerts) never arm it.
 */
export function useReviewOnOpen(params: {
  focused: boolean;
  games: Game[];
  accountCreatedAt: Date | null;
  appStateSource?: AppStateLike;
}): void {
  const { focused, games, accountCreatedAt, appStateSource = AppState } = params;

  const [armed, setArmed] = useState(true); // cold start is an open
  const [appActive, setAppActive] = useState(appStateSource.currentState === 'active');
  const gamesRef = useRef(games);
  const createdRef = useRef(accountCreatedAt);
  gamesRef.current = games;
  createdRef.current = accountCreatedAt;
  const wasBackgroundedRef = useRef(appStateSource.currentState === 'background');

  useEffect(() => {
    const sub = appStateSource.addEventListener('change', (next) => {
      setAppActive(next === 'active');
      if (next === 'background') wasBackgroundedRef.current = true;
      if (next === 'active' && wasBackgroundedRef.current) {
        wasBackgroundedRef.current = false;
        setArmed(true);
      }
    });
    return () => sub.remove();
  }, [appStateSource]);

  const ready = accountCreatedAt !== null;

  useEffect(() => {
    if (!armed || !focused || !appActive || !ready) return;
    const timer = setTimeout(() => {
      setArmed(false);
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
