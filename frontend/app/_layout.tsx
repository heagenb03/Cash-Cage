import 'react-native-gesture-handler';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { DarkTheme, ThemeProvider } from '@react-navigation/native';
import { useFonts } from 'expo-font';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';
import 'react-native-reanimated';

import ClipboardShareHandoff from '@/components/ClipboardShareHandoff';
import LaunchReadyReporter from '@/components/LaunchReadyReporter';
import LaunchStage from '@/components/LaunchStage';
import { navLockScreenListeners } from '@/utils/navLock';
import ReminderSync from '@/components/ReminderSync';
import UpdateRequiredScreen from '@/components/UpdateRequiredScreen';
import Colors from '@/constants/Colors';
import { GameProvider } from '@/contexts/GameContext';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { CurrencyProvider } from '@/contexts/CurrencyContext';
import { GameDefaultsProvider } from '@/contexts/GameDefaultsContext';
import { NetworkProvider } from '@/contexts/NetworkContext';
import { needsVerification } from '@/utils/emailVerification';
import { useUpdateRequired } from '@/hooks/useUpdateRequired';
import { useUsageLifecycle } from '@/hooks/useUsageLifecycle';
import { useLaunchActive } from '@/services/launchStage';
import { consumePendingShare, hydratePendingShare } from '@/services/pendingShare';
import { configureNotificationHandler } from '@/services/reminderScheduler';
import { resolveAuthGateNavigation } from '@/utils/authRedirect';
import { registerDevReviewReset } from '@/utils/devReviewReset';

export {
  ErrorBoundary,
} from 'expo-router';

export const unstable_settings = {
  initialRouteName: '(auth)',
};

// Keep the native splash still up. On native the launch stage (components/LaunchStage)
// covers the app and hides the still on its first layout; on web AuthNavigator hides it.
SplashScreen.preventAutoHideAsync();

// Foreground notification presentation; must be set once, before any notification arrives.
try {
  configureNotificationHandler();
} catch (e) {
  console.warn('[reminders] notification handler setup failed', e);
}

// Dev builds only: "Reset review prompt (QA)" in the dev menu (release bundles skip it).
if (__DEV__ && Platform.OS !== 'web') {
  void registerDevReviewReset();
}

// ---------------------------------------------------------------------------
// Custom dark theme
// ---------------------------------------------------------------------------

const CustomDarkTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: '#B072BB',
    background: '#0A0A0A',
    card: '#1A1A1A',
    text: Colors.dark.textPrimary,
    border: '#2A2A2A',
    notification: '#B072BB',
  },
};

// ---------------------------------------------------------------------------
// Root layout — font loading gate
// ---------------------------------------------------------------------------

export default function RootLayout() {
  const launchActive = useLaunchActive();
  const blocked = useUpdateRequired();
  const [loaded, error] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
    ...FontAwesome.font,
  });

  useEffect(() => {
    if (error) throw error;
  }, [error]);

  if (!loaded) return null;

  return (
    <GestureHandlerRootView style={styles.root}>
      <View
        style={styles.root}
        accessibilityElementsHidden={launchActive || blocked}
        importantForAccessibility={launchActive || blocked ? 'no-hide-descendants' : 'auto'}
      >
        <ThemeProvider value={CustomDarkTheme}>
          <NetworkProvider>
            <AuthProvider>
              <AuthNavigator />
            </AuthProvider>
          </NetworkProvider>
        </ThemeProvider>
      </View>
      {blocked && <UpdateRequiredScreen />}
      {launchActive && <LaunchStage />}
    </GestureHandlerRootView>
  );
}

// ---------------------------------------------------------------------------
// AuthNavigator — routes the user to the correct segment. On web it also hides
// the splash once auth state resolves; on native the launch stage does that.
// ---------------------------------------------------------------------------

function AuthNavigator() {
  const { user, isLoading, emailVerified } = useAuth();
  useUsageLifecycle(user?.uid ?? null, !isLoading);
  const router = useRouter();
  const segments = useSegments();

  // Native: the launch stage hides the splash on its first layout. Web never
  // mounts the stage, so hide here once auth state is known.
  useEffect(() => {
    if (Platform.OS === 'web' && !isLoading) {
      SplashScreen.hideAsync();
    }
  }, [isLoading]);

  // A share link tapped before an App Store round trip is stashed in
  // AsyncStorage; pull it back into memory once, at launch. Never overwrites an
  // id set this session — see services/pendingShare.ts.
  //
  // The flag is what ORDERS this before the redirect effect's consume. Set it in
  // `finally`: a storage failure must let the gate proceed, not wedge every user
  // on the splash screen forever. Losing the stash degrades to "lands on the
  // tabs", and the documented recovery is to re-tap the link in the group chat.
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    hydratePendingShare().finally(() => {
      if (!cancelled) setHydrated(true);
    });
    return () => { cancelled = true; };
  }, []);

  // Redirect based on auth + verification state once auth has resolved. The
  // decision itself (including the hydrate-ordering gate and the post-consume
  // latch that guards against a stale re-fire clobbering a share navigation)
  // lives in resolveAuthGateNavigation — see utils/authRedirect.ts — so it is
  // unit-testable without rendering this component tree.
  useEffect(() => {
    const seg0 = (segments as string[])[0];
    const mustVerify = needsVerification(user, emailVerified);

    const destination = resolveAuthGateNavigation(
      { isLoading, hydrated, seg0, hasUser: !!user, mustVerify },
      consumePendingShare,
    );

    // `as any` because typedRoutes cannot narrow a computed path string — the
    // same reason the previous three router.replace calls carried the cast.
    if (destination) router.replace(destination as any);
  }, [user, isLoading, emailVerified, segments, hydrated]);

  // Neutral loading state — on native the launch stage covers this (web: the splash)
  if (isLoading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color="#B072BB" size="large" />
      </View>
    );
  }

  // Main navigation tree — always mounted once auth state is known
  return (
    <CurrencyProvider>
      <GameDefaultsProvider>
        <GameProvider>
          <View style={styles.root}>
            <Stack screenOptions={{ headerShown: false }} screenListeners={navLockScreenListeners}>
              <Stack.Screen name="(auth)" />
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="verify-email" />
              <Stack.Screen name="g/[shareId]" />
              <Stack.Screen name="how-it-works" options={{ presentation: 'modal' }} />
              <Stack.Screen name="sample-game" />
              <Stack.Screen name="sample-game-sheet" options={{ presentation: 'fullScreenModal' }} />
            </Stack>
            <ClipboardShareHandoff />
            <LaunchReadyReporter hydrated={hydrated} />
            <ReminderSync />
          </View>
        </GameProvider>
      </GameDefaultsProvider>
    </CurrencyProvider>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  loading: {
    flex: 1,
    backgroundColor: '#0A0A0A',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
