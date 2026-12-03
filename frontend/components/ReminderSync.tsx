import { router } from 'expo-router';
import { useEffect } from 'react';

import { useAuth } from '@/contexts/AuthContext';
import { useGame } from '@/contexts/GameContext';
import { useReminderSync } from '@/hooks/useReminderSync';

/** Renders nothing: keeps reminders synced and sends a notification tap to Home. */
export default function ReminderSync() {
  const { user } = useAuth();
  const { games, loading, loadedUid } = useGame();
  const uid = user?.uid ?? null;
  // loadedUid tells the previous account's games from the current one's (loading lags a uid change).
  useReminderSync({ uid, gamesLoaded: !loading && loadedUid === uid, games });

  useEffect(() => {
    // Lazy require keeps the native module out of module scope (jest-safe).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    try {
      const N: typeof import('expo-notifications') = require('expo-notifications');
      const sub = N.addNotificationResponseReceivedListener(() => {
        router.navigate('/(tabs)/(home)' as any);
      });
      return () => sub.remove();
    } catch (e) {
      console.warn('[reminders] tap listener setup failed', e);
      return undefined;
    }
  }, []);

  return null;
}
