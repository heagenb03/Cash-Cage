/**
 * Android back on the home summary goes to the Games list, like Done (bug-785).
 *
 * Completion pushes the summary on top of the active screen, and Reopen replaces
 * the summary with active, so the stack under a summary can hold one or two active
 * screens for the game that was just completed. Plain back popped onto them: an
 * editable active screen for a finished game. Done already uses dismissAll(); this
 * makes the hardware back button do the same.
 *
 * The iOS edge swipe can't be redirected (a prevented native-stack swipe is just
 * cancelled; see report.tsx, bug-775), so (home)/_layout.tsx turns the gesture off
 * for game/summary instead, and Done is the way out on iOS.
 *
 * Registered on focus only, so the handler never fires for a screen pushed above.
 */
import { useCallback } from 'react';
import { BackHandler } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';

export function useSummaryBackToGames(): void {
  const nav = useGuardedRouter();
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        nav.dismissAll();
        // Consumed even if the nav lock dropped the call: a default pop here is the bug.
        return true;
      });
      return () => sub.remove();
    }, [nav]),
  );
}
