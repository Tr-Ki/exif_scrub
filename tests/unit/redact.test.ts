import exifr from 'exifr';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBrowserPixelAdapter } from '../../src/core/orientation';
import { applyRedactionsToRgba, redactAndCleanImage, type RedactionRegion } from '../../src/core/redact';
import type { PixelEncodeAdapter } from '../../src/core/types';
import { buildBaselineGrayJpegBody, createSyntheticJpeg } from '../fixtures/generate-fixtures';

function buildPatternRgba(width: number, height: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const stripe = (x + y * 3) % 5 === 0 ? 245 : 25;
      rgba[idx] = stripe;
      rgba[idx + 1] = (x * 7) % 256;
      rgba[idx + 2] = (y * 11) % 256;
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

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

describe('manual pixel redaction (blackout & large-block pixelate)', () => {
  it('fills blackout region with uniform opaque black (0,0,0,255) and preserves outside pixels', () => {
    const original = buildPatternRgba(64, 64);
    const working = new Uint8ClampedArray(original);

    applyRedactionsToRgba(working, 64, 64, [{ x: 8, y: 8, width: 32, height: 32, mode: 'blackout' }]);

    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const idx = (y * 64 + x) * 4;
        const inside = x >= 8 && x < 40 && y >= 8 && y < 40;
        if (inside) {
          expect(working[idx]).toBe(0);
          expect(working[idx + 1]).toBe(0);
          expect(working[idx + 2]).toBe(0);
          expect(working[idx + 3]).toBe(255);
        } else {
          expect(working[idx]).toBe(original[idx]);
          expect(working[idx + 1]).toBe(original[idx + 1]);
          expect(working[idx + 2]).toBe(original[idx + 2]);
        }
      }
    }
  });

  it('pixelates with large >=16px uniform blocks so fine character/stripe detail is unrecoverable', () => {
    const original = buildPatternRgba(64, 64);
    const working = new Uint8ClampedArray(original);

    applyRedactionsToRgba(working, 64, 64, [{ x: 8, y: 8, width: 32, height: 32, mode: 'pixelate' }]);

    // Inside top-left 16x16 block (8..24, 8..24), every pixel must have identical RGBA
    const baseIdx = (8 * 64 + 8) * 4;
    const r0 = working[baseIdx];
    const g0 = working[baseIdx + 1];
    const b0 = working[baseIdx + 2];
    for (let y = 8; y < 24; y++) {
      for (let x = 8; x < 24; x++) {
        const idx = (y * 64 + x) * 4;
        expect(working[idx]).toBe(r0);
        expect(working[idx + 1]).toBe(g0);
        expect(working[idx + 2]).toBe(b0);
      }
    }
    // Outside pixel remains unchanged
    expect(working[0]).toBe(original[0]);
  });

  it('merges remainder strips in pixelate mode so 17x17 or N*block+1 regions never leave 1x1 original pixels', () => {
    const original = buildPatternRgba(64, 64);
    const working = new Uint8ClampedArray(original);

    applyRedactionsToRgba(working, 64, 64, [{ x: 4, y: 4, width: 17, height: 17, mode: 'pixelate' }]);

    // Every pixel in the 17x17 box must share the single 17x17 block average (no 1x1 unredacted corner)
    const firstIdx = (4 * 64 + 4) * 4;
    const cornerIdx = (20 * 64 + 20) * 4;
    expect(working[cornerIdx]).toBe(working[firstIdx]);
    expect(working[cornerIdx + 1]).toBe(working[firstIdx + 1]);
    expect(working[cornerIdx + 2]).toBe(working[firstIdx + 2]);
  });

  it('clamps out-of-bounds coordinates and ignores empty regions safely', () => {
    const original = buildPatternRgba(32, 32);
    const working = new Uint8ClampedArray(original);
    applyRedactionsToRgba(working, 32, 32, [
      { x: -10, y: -5, width: 14, height: 10, mode: 'blackout' },
      { x: 10, y: 10, width: 0, height: 10, mode: 'blackout' },
    ]);
    expect(working[0]).toBe(0);
    expect(working[(4 * 32 + 3) * 4]).toBe(0);
    expect(working[(20 * 32 + 20) * 4]).toBe(original[(20 * 32 + 20) * 4]);
  });

  it('rebuilds image from redacted pixels, strips metadata & embedded EXIF thumbnail, and verifies output', async () => {
    const dirtyJpeg = createSyntheticJpeg({ orientation: 1, includeThumbnail: true });
    const regions: RedactionRegion[] = [{ x: 1, y: 1, width: 6, height: 6, mode: 'blackout' }];

    const redactImageToBuffer = vi.fn().mockResolvedValue({
      data: buildCleanSampleJpeg(),
      mime: 'image/jpeg' as const,
    });
    const adapter: PixelEncodeAdapter = {
      bakeOrientationToJpeg: vi.fn(),
      encodeRgbaToJpeg: vi.fn(),
      reencodeFallback: vi.fn(),
      redactImageToBuffer,
    };

    const res = await redactAndCleanImage(dirtyJpeg, 'jpeg', regions, { stripIccProfile: true }, adapter);
    expect(res.ok).toBe(true);
    if (!res.ok) {
      return;
    }
    expect(redactImageToBuffer).toHaveBeenCalledTimes(1);
    expect(res.stripReport.reencoded).toBe(true);
    expect(res.stripReport.reencodeReason).toBe('redaction');
    expect(res.verification.verified).toBe(true);
    expect(res.verification.hasThumbnail).toBe(false);
    expect(res.randomName).toMatch(/^exif-scrub-[0-9a-f]{24}\.jpg$/);
    expect(await exifr.thumbnail(res.data)).toBeUndefined();
  });

  it('pixelates transparent-background PNG text using alpha-weighted average and forces alpha=255', () => {
    // 64x64 fully transparent background (0,0,0,0) with opaque red text pixels (255,0,0,255)
    // and opaque black stroke pixels (0,0,0,255)
    const rgba = new Uint8ClampedArray(64 * 64 * 4);
    for (let y = 2; y < 14; y++) {
      for (let x = 2; x < 14; x++) {
        const idx = (y * 64 + x) * 4;
        rgba[idx] = 255;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 255;
      }
    }
    for (let y = 20; y < 30; y++) {
      for (let x = 20; x < 30; x++) {
        const idx = (y * 64 + x) * 4;
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 255;
      }
    }

    applyRedactionsToRgba(rgba, 64, 64, [{ x: 0, y: 0, width: 64, height: 64, mode: 'pixelate' }]);

    // Every pixel in the redacted box MUST have alpha = 255 (no alpha-channel stroke leak)
    for (let i = 3; i < rgba.length; i += 4) {
      expect(rgba[i]).toBe(255);
    }

    // Top-left cell (containing opaque red text on transparent backdrop) must be pure red (255,0,0,255)
    // under alpha-weighted averaging rather than unweighted RGB dilution
    const redCellIdx = (4 * 64 + 4) * 4;
    expect(rgba[redCellIdx]).toBe(255);
    expect(rgba[redCellIdx + 1]).toBe(0);
    expect(rgba[redCellIdx + 2]).toBe(0);
    expect(rgba[redCellIdx + 3]).toBe(255);

    // Cell containing opaque black stroke on transparent backdrop still outputs alpha=255
    const blackCellIdx = (24 * 64 + 24) * 4;
    expect(rgba[blackCellIdx]).toBe(0);
    expect(rgba[blackCellIdx + 1]).toBe(0);
    expect(rgba[blackCellIdx + 2]).toBe(0);
    expect(rgba[blackCellIdx + 3]).toBe(255);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('always strips ICC profile on redacted JPEG even when stripIccProfile option is false', async () => {
    const dirtyJpeg = createSyntheticJpeg({ orientation: 1, includeIcc: true });
    const jpegWithIcc = createSyntheticJpeg({ orientation: 1, includeIcc: true });
    const adapter: PixelEncodeAdapter = {
      bakeOrientationToJpeg: vi.fn(),
      encodeRgbaToJpeg: vi.fn(),
      reencodeFallback: vi.fn(),
      redactImageToBuffer: vi.fn().mockResolvedValue({ data: jpegWithIcc, mime: 'image/jpeg' as const }),
    };

    const res = await redactAndCleanImage(
      dirtyJpeg,
      'jpeg',
      [{ x: 0, y: 0, width: 4, height: 4, mode: 'blackout' }],
      { stripIccProfile: false },
      adapter,
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.stripReport.keptIccProfile).toBe(false);
    const raw = new TextDecoder('latin1').decode(res.data);
    expect(raw).not.toContain('ICC_PROFILE');
  });

  it('applies browserDidNotRotate guard in redactImageToBuffer when JPEG has Orientation > 1', async () => {
    const orientedJpeg = createSyntheticJpeg({ orientation: 6, includeThumbnail: false });
    const sampleOut = buildCleanSampleJpeg();
    const transformSpy = vi.fn();
    const drawImageSpy = vi.fn();
    const closeSpy = vi.fn();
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
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4).fill(200),
            width: w,
            height: h,
          }),
          putImageData: putImageDataSpy,
        };
      }
      convertToBlob() {
        return Promise.resolve(new Blob([new Uint8Array(sampleOut)], { type: 'image/jpeg' }));
      }
    }

    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    vi.stubGlobal(
      'createImageBitmap',
      // Unrotated SOF0 dimensions in createSyntheticJpeg are 16x8 (2x1 MCUs); returning 16x8 simulates browser ignoring EXIF orientation
      vi.fn().mockResolvedValue({ width: 16, height: 8, close: closeSpy }),
    );

    const adapter = createBrowserPixelAdapter();
    const res = await redactAndCleanImage(
      orientedJpeg,
      'jpeg',
      [{ x: 0, y: 0, width: 4, height: 4, mode: 'blackout' }],
      { stripIccProfile: true },
      adapter,
    );

    expect(res.ok).toBe(true);
    // Must rotate 16x8 -> 8x16 using Orientation 6 transform (0, 1, -1, 0, height=8, 0) BEFORE drawing & redacting
    expect(transformSpy).toHaveBeenCalledWith(0, 1, -1, 0, 8, 0);
  });
});
