import { useSegments } from 'expo-router';
import { useEffect } from 'react';

import { useAuth } from '@/contexts/AuthContext';
import { useGame } from '@/contexts/GameContext';
import { setLaunchReady } from '@/services/launchStage';
import { needsVerification } from '@/utils/emailVerification';
import { isLaunchReady } from '@/utils/launchAnimation';

/** Tells the launch stage when the landing screen is mounted and settled. */
export default function LaunchReadyReporter({ hydrated }: { hydrated: boolean }) {
  const { user, isLoading, emailVerified } = useAuth();
  const { loading } = useGame();
  const segments = useSegments();
  const seg0 = (segments as string[])[0];

  const ready = isLaunchReady({
    isLoading,
    hydrated,
    seg0,
    hasUser: !!user,
    mustVerify: needsVerification(user, emailVerified),
    gamesLoading: loading,
  });

  useEffect(() => {
    setLaunchReady(ready);
  }, [ready]);

  return null;
}
