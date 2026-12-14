import Constants from 'expo-constants';
import { Platform } from 'react-native';

import type { BatchMeta } from '@/constants/usageEvents';
import { isDevBuild } from '@/utils/usageEventBatch';

export function getBatchMeta(installId: string): BatchMeta {
  const profile = process.env.EXPO_PUBLIC_BUILD_PROFILE ?? 'unset';
  const os = Platform.OS;
  return {
    installId,
    appVersion: Constants.expoConfig?.version ?? 'unknown',
    profile,
    platform: os === 'ios' || os === 'android' ? os : 'web',
    dev: isDevBuild(__DEV__, process.env.EXPO_PUBLIC_BUILD_PROFILE),
  };
}
