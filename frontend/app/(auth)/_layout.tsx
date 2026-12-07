import { Stack } from 'expo-router';
import { navLockScreenListeners } from '@/utils/navLock';

/**
 * Auth stack — rendered when the user is not signed in.
 * No tab bar, no header. Clean white-on-black layout.
 */
export default function AuthLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }} screenListeners={navLockScreenListeners}>
      <Stack.Screen name="login" />
      <Stack.Screen name="signup" />
      <Stack.Screen name="forgot-password" />
    </Stack>
  );
}
