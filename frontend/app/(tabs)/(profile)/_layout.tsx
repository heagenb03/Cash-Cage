import { Stack } from 'expo-router';
import { navLockScreenListeners } from '@/utils/navLock';

export default function AccountLayout() {
  return (
    <Stack
      screenListeners={navLockScreenListeners}
      screenOptions={{
        headerShown: false,  // Use parent tab's DynamicCashCageHeader
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="settings" />
      <Stack.Screen name="saved-players" />
      <Stack.Screen name="about" />
      <Stack.Screen name="played-game" />
      <Stack.Screen name="played-game-activity" />
      <Stack.Screen name="report" />
    </Stack>
  );
}
