import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import {
  REPORT_IMAGE_MAX_BYTES,
  REPORT_IMAGE_MAX_SIDE,
  REPORT_JPEG_QUALITY,
} from '@/constants/report';

export type PreparedScreenshot =
  | { ok: true; base64: string; uri: string }
  | { ok: false; reason: 'too-large' | 'failed' };

/** Decoded byte length of a base64 string (no data-URI prefix). */
export function base64ByteLength(b64: string): number {
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - padding;
}

/** Re-encode a picked image to JPEG (longest side capped) and enforce the byte cap. */
export async function prepareScreenshot(asset: {
  uri: string;
  width: number;
  height: number;
}): Promise<PreparedScreenshot> {
  try {
    let ctx = ImageManipulator.manipulate(asset.uri);
    if (Math.max(asset.width, asset.height) > REPORT_IMAGE_MAX_SIDE) {
      ctx = ctx.resize(
        asset.width >= asset.height
          ? { width: REPORT_IMAGE_MAX_SIDE }
          : { height: REPORT_IMAGE_MAX_SIDE },
      );
    }
    const image = await ctx.renderAsync();
    const result = await image.saveAsync({
      compress: REPORT_JPEG_QUALITY,
      format: SaveFormat.JPEG,
      base64: true,
    });
    if (!result.base64) return { ok: false, reason: 'failed' };
    if (base64ByteLength(result.base64) > REPORT_IMAGE_MAX_BYTES) {
      return { ok: false, reason: 'too-large' };
    }
    return { ok: true, base64: result.base64, uri: result.uri };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}
