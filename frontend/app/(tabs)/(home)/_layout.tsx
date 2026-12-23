import { Stack } from 'expo-router';
import { navLockScreenListeners } from '@/utils/navLock';

export default function HomeLayout() {

  return (
    <Stack
      screenListeners={navLockScreenListeners}
      screenOptions={{
        headerStyle: {
          backgroundColor: '#0A0A0A',
        },
        headerTintColor: '#B072BB',
        headerTitleStyle: {
          fontWeight: 'bold',
        },
      }}
    >
      <Stack.Screen
        name="index"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="game/active"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="game/activity"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="game/summary"
        options={{
          headerShown: false,
          // bug-785: the swipe would pop onto the active screen of the game just
          // completed. Done (dismissAll) is the way out; Android back does the same.
          gestureEnabled: false,
        }}
      />
    </Stack>
  );
}
