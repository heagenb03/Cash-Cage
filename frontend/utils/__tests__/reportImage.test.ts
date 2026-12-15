import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { REPORT_IMAGE_MAX_BYTES, REPORT_JPEG_QUALITY } from '@/constants/report';
import { base64ByteLength, prepareScreenshot } from '@/utils/reportImage';

jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: jest.fn() },
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));

const manipulate = ImageManipulator.manipulate as jest.Mock;

const b64OfBytes = (n: number): string => Buffer.alloc(n, 1).toString('base64');

function arrange(base64: string) {
  const saveAsync = jest.fn().mockResolvedValue({ uri: 'file:///out.jpg', base64 });
  const renderAsync = jest.fn().mockResolvedValue({ saveAsync });
  const ctx = { resize: jest.fn().mockReturnThis(), renderAsync };
  manipulate.mockReturnValue(ctx);
  return { ctx, saveAsync };
}

beforeEach(() => jest.clearAllMocks());

describe('base64ByteLength', () => {
  it.each([0, 1, 2, 3, 1000])('returns %i for %i bytes', (n) => {
    expect(base64ByteLength(b64OfBytes(n))).toBe(n);
  });
});

describe('prepareScreenshot', () => {
  const run = (width: number, height: number) =>
    prepareScreenshot({ uri: 'file:///in.png', width, height });

  it('resizes a wide image by width', async () => {
    const { ctx, saveAsync } = arrange(b64OfBytes(10));
    const res = await run(4000, 3000);
    expect(ctx.resize).toHaveBeenCalledWith({ width: 1600 });
    expect(saveAsync).toHaveBeenCalledWith({
      compress: REPORT_JPEG_QUALITY,
      format: SaveFormat.JPEG,
      base64: true,
    });
    expect(res).toEqual({ ok: true, base64: b64OfBytes(10), uri: 'file:///out.jpg' });
  });

  it('resizes a tall image by height', async () => {
    const { ctx } = arrange(b64OfBytes(10));
    await run(1000, 3000);
    expect(ctx.resize).toHaveBeenCalledWith({ height: 1600 });
  });

  it('does not resize a small image', async () => {
    const { ctx, saveAsync } = arrange(b64OfBytes(10));
    await run(800, 600);
    expect(ctx.resize).not.toHaveBeenCalled();
    expect(saveAsync).toHaveBeenCalledWith({
      compress: REPORT_JPEG_QUALITY,
      format: SaveFormat.JPEG,
      base64: true,
    });
  });

  it('refuses a result over the byte cap', async () => {
    arrange(b64OfBytes(REPORT_IMAGE_MAX_BYTES + 1));
    expect(await run(800, 600)).toEqual({ ok: false, reason: 'too-large' });
  });

  it('accepts a result exactly at the cap', async () => {
    arrange(b64OfBytes(REPORT_IMAGE_MAX_BYTES));
    expect((await run(800, 600)).ok).toBe(true);
  });

  it('returns failed when the manipulator throws', async () => {
    manipulate.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(await run(800, 600)).toEqual({ ok: false, reason: 'failed' });
  });
});
