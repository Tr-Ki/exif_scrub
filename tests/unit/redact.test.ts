import exifr from 'exifr';
import { describe, expect, it, vi } from 'vitest';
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
});
