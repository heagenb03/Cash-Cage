import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Platform } from 'react-native';

import type { ReportDevice } from '@/constants/report';

export function getReportDevice(currency: string): ReportDevice {
  return {
    appVersion: Constants.expoConfig?.version ?? 'unknown',
    profile: process.env.EXPO_PUBLIC_BUILD_PROFILE ?? 'unset',
    platform: Platform.OS,
    osVersion: String(Platform.Version),
    model: Device.modelName ?? 'unknown',
    currency,
  };
}
