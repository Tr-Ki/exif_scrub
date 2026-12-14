import { afterEach, describe, expect, it, vi } from 'vitest';
import { convertHeicToJpeg } from '../../src/core/heic';
import { createBrowserPixelAdapter, PixelAdapterError } from '../../src/core/orientation';
import { buildBaselineGrayJpegBody } from '../fixtures/generate-fixtures';

function buildCleanSampleJpeg(): Uint8Array {
  const { header, scanData } = buildBaselineGrayJpegBody(2, 1);
  const out = new Uint8Array(2 + header.length + scanData.length + 2);
  out[0] = 0xff;
  out[1] = 0xd8;
  out.set(header, 2);
  out.set(scanData, 2 + header.length);
  out[out.length - 2] = 0xff;
  out[out.length - 1] = 0xd9;
  return out;
}

describe('createBrowserPixelAdapter', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('throws CANVAS_UNAVAILABLE when createImageBitmap is missing', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    const adapter = createBrowserPixelAdapter();
    await expect(adapter.bakeOrientationToJpeg(buildCleanSampleJpeg(), 6)).rejects.toMatchObject({
      code: 'CANVAS_UNAVAILABLE',
    });
  });

  it('bakes orientation, encodes RGBA, and performs fallback encode with OffscreenCanvas', async () => {
    const sampleOut = buildCleanSampleJpeg();
    const closeSpy = vi.fn();
    const transformSpy = vi.fn();
    const drawImageSpy = vi.fn();
    const putImageDataSpy = vi.fn();

    class FakeOffscreenCanvas {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
      }
      getContext() {
        return {
          transform: transformSpy,
          drawImage: drawImageSpy,
          putImageData: putImageDataSpy,
        };
      }
      convertToBlob() {
        return Promise.resolve(new Blob([new Uint8Array(sampleOut)], { type: 'image/jpeg' }));
      }
    }

    class FakeImageData {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    }

    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    vi.stubGlobal('ImageData', FakeImageData);
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 16, height: 8, close: closeSpy }),
    );

    const adapter = createBrowserPixelAdapter();
    // Case A: bitmap matches SOF0 unrotated dimensions (16x8) -> adapter applies transform
    const baked = await adapter.bakeOrientationToJpeg(sampleOut, 6);
    expect(baked.byteLength).toBeGreaterThan(20);
    expect(transformSpy).toHaveBeenCalledWith(0, 1, -1, 0, 8, 0);
    expect(drawImageSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);

    // Case B: browser already auto-oriented bitmap to 8x16 -> adapter draws 1:1 without double rotating
    transformSpy.mockClear();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 8, height: 16, close: closeSpy }),
    );
    await adapter.bakeOrientationToJpeg(sampleOut, 6);
    expect(transformSpy).not.toHaveBeenCalled();

    const encodedRgba = await adapter.encodeRgbaToJpeg(new Uint8ClampedArray(16 * 8 * 4), 16, 8);
    expect(encodedRgba.byteLength).toBeGreaterThan(20);
    expect(putImageDataSpy).toHaveBeenCalledTimes(1);

    const fallback = await adapter.reencodeFallback(sampleOut, 'image/png');
    expect(fallback.mime).toBe('image/png');
    expect(fallback.data.byteLength).toBeGreaterThan(20);

    const getImageDataSpy = vi.fn().mockReturnValue({
      data: new Uint8ClampedArray(16 * 8 * 4).fill(200),
      width: 16,
      height: 8,
    });
    class FakeRedactCanvas extends FakeOffscreenCanvas {
      override getContext() {
        return {
          transform: transformSpy,
          drawImage: drawImageSpy,
          putImageData: putImageDataSpy,
          getImageData: getImageDataSpy,
        };
      }
    }
    vi.stubGlobal('OffscreenCanvas', FakeRedactCanvas);
    const redacted = await adapter.redactImageToBuffer?.(sampleOut, 'image/jpeg', [
      { x: 0, y: 0, width: 4, height: 4, mode: 'blackout' },
    ]);
    expect(redacted?.mime).toBe('image/jpeg');
    expect(getImageDataSpy).toHaveBeenCalledTimes(1);
    expect(putImageDataSpy).toHaveBeenCalledTimes(2);
  });

  it('rejects decompression-bomb headers BEFORE invoking createImageBitmap', async () => {
    const decodeSpy = vi.fn();
    vi.stubGlobal('createImageBitmap', decodeSpy);

    // Crafted PNG header claiming 20000 x 20000 pixels (400 MP > 100 MP limit)
    const bombPng = new Uint8Array(24);
    bombPng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
    const view = new DataView(bombPng.buffer);
    view.setUint32(16, 20000, false);
    view.setUint32(20, 20000, false);

    const adapter = createBrowserPixelAdapter();
    await expect(adapter.reencodeFallback(bombPng, 'image/png')).rejects.toMatchObject({
      code: 'PIXEL_DIMENSIONS_EXCEEDED',
    });
    expect(decodeSpy).not.toHaveBeenCalled();

    // Crafted WebP VP8X header claiming 20000 x 20000 pixels
    const bombWebp = new Uint8Array(30);
    bombWebp.set([0x52, 0x49, 0x46, 0x46, 22, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58], 0);
    // width - 1 = 19999 (0x4E1F -> 1F 4E 00)
    bombWebp[24] = 0x1f;
    bombWebp[25] = 0x4e;
    bombWebp[27] = 0x1f;
    bombWebp[28] = 0x4e;
    await expect(adapter.reencodeFallback(bombWebp, 'image/webp')).rejects.toMatchObject({
      code: 'PIXEL_DIMENSIONS_EXCEEDED',
    });
    expect(decodeSpy).not.toHaveBeenCalled();

    // Crafted simple VP8 lossy WebP claiming 20000 x 20000? Max VP8 14-bit is 16383x16383 = 268MP > 100MP
    const bombVp8 = new Uint8Array(32);
    bombVp8.set([0x52, 0x49, 0x46, 0x46, 24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20], 0);
    bombVp8[23] = 0x9d;
    bombVp8[24] = 0x01;
    bombVp8[25] = 0x2a;
    bombVp8[26] = 0x00;
    bombVp8[27] = 0x30; // 12288 wide
    bombVp8[28] = 0x00;
    bombVp8[29] = 0x30; // 12288 tall -> 150MP > 100MP
    await expect(adapter.reencodeFallback(bombVp8, 'image/webp')).rejects.toMatchObject({
      code: 'PIXEL_DIMENSIONS_EXCEEDED',
    });

    // Crafted VP8L lossless WebP claiming 12000 x 12000 (> 100MP)
    const bombVp8l = new Uint8Array(30);
    bombVp8l.set([0x52, 0x49, 0x46, 0x46, 22, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c], 0);
    bombVp8l[20] = 0x2f;
    const wMinus1 = 11999;
    const hMinus1 = 11999;
    const packed = (wMinus1 | (hMinus1 << 14)) >>> 0;
    bombVp8l[21] = packed & 0xff;
    bombVp8l[22] = (packed >> 8) & 0xff;
    bombVp8l[23] = (packed >> 16) & 0xff;
    bombVp8l[24] = (packed >> 24) & 0xff;
    await expect(adapter.reencodeFallback(bombVp8l, 'image/webp')).rejects.toMatchObject({
      code: 'PIXEL_DIMENSIONS_EXCEEDED',
    });
    expect(decodeSpy).not.toHaveBeenCalled();
  });

  it('rejects oversized decoded bitmaps cleanly', async () => {
    const closeSpy = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 20000, height: 20000, close: closeSpy }),
    );
    const adapter = createBrowserPixelAdapter();
    await expect(adapter.bakeOrientationToJpeg(buildCleanSampleJpeg(), 2)).rejects.toBeInstanceOf(PixelAdapterError);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});

describe('convertHeicToJpeg', () => {
  it('throws CORRUPT_HEADER when HEIC payload has no decodable frames', async () => {
    const mockAdapter = {
      bakeOrientationToJpeg: vi.fn(),
      encodeRgbaToJpeg: vi.fn(),
      reencodeFallback: vi.fn(),
    };
    await expect(convertHeicToJpeg(new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112]), mockAdapter)).rejects.toMatchObject({
      code: 'CORRUPT_HEADER',
    });
  });

  it('decodes HEIC frame via libheif-js and forwards RGBA to adapter', async () => {
    const libheifMod = await import('libheif-js/wasm-bundle.js');
    const freeSpy = vi.fn();
    vi.spyOn(libheifMod.default, 'HeifDecoder').mockImplementation(
      class MockHeifDecoder {
        decode() {
          return [
            {
              get_width: () => 4,
              get_height: () => 4,
              display: (
                imgData: { data: Uint8ClampedArray; width: number; height: number },
                cb: (d: { data: Uint8ClampedArray; width: number; height: number } | null) => void,
              ) => {
                imgData.data.fill(128);
                cb(imgData);
              },
              free: freeSpy,
            },
          ];
        }
      },
    );

    const sample = buildCleanSampleJpeg();
    const encodeRgbaToJpeg = vi.fn().mockResolvedValue(sample);
    const out = await convertHeicToJpeg(new Uint8Array(24), {
      bakeOrientationToJpeg: vi.fn(),
      encodeRgbaToJpeg,
      reencodeFallback: vi.fn(),
    });

    expect(out).toEqual(sample);
    expect(encodeRgbaToJpeg).toHaveBeenCalledWith(expect.any(Uint8ClampedArray), 4, 4);
    expect(freeSpy).toHaveBeenCalledTimes(1);
  });
});
