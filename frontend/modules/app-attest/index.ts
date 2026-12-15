import { requireOptionalNativeModule } from 'expo';

export interface AppAttestNative {
  readonly isSupported: boolean;
  generateKeyAsync(): Promise<string>;
  /** clientDataBase64: the raw bytes Firebase expects hashed, base64-encoded. */
  attestKeyAsync(keyId: string, clientDataBase64: string): Promise<string>;
  generateAssertionAsync(keyId: string, clientDataBase64: string): Promise<string>;
}

/** null on Android, web and anywhere the native module is not linked. */
export const AppAttest = requireOptionalNativeModule<AppAttestNative>('AppAttest');
