import exifr from 'exifr';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanImageBuffer, MAX_FILE_BYTES } from '../../src/core/clean';
import { applyExifOrientationTransform, assertPixelBounds, getOrientedDimensions, PixelAdapterError } from '../../src/core/orientation';
import type { PixelEncodeAdapter } from '../../src/core/types';
import * as verifyMod from '../../src/core/verify';
import {
  buildBaselineGrayJpegBody,
  createCorruptFixtures,
  createSyntheticJpeg,
  createSyntheticPng,
  createSyntheticWebp,
} from '../fixtures/generate-fixtures';

function buildClean16x8Jpeg(): Uint8Array {
  const { header, scanData } = buildBaselineGrayJpegBody(1, 2); // 8x16 rotated dimensions
  const out = new Uint8Array(2 + header.length + scanData.length + 2);
  out[0] = 0xff;
  out[1] = 0xd8;
  out.set(header, 2);
  out.set(scanData, 2 + header.length);
  out[out.length - 2] = 0xff;
  out[out.length - 1] = 0xd9;
  return out;
}

function createMockPixelAdapter(): PixelEncodeAdapter {
  return {
    async bakeOrientationToJpeg(_bytes, orientation) {
      expect(orientation).toBe(6);
      return Promise.resolve(buildClean16x8Jpeg());
    },
    async encodeRgbaToJpeg() {
      return Promise.resolve(buildClean16x8Jpeg());
    },
    async reencodeFallback() {
      return Promise.resolve({ data: buildClean16x8Jpeg(), mime: 'image/jpeg' });
    },
  };
}

describe('cleanImageBuffer pipeline', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('losslessly cleans JPEG Orientation=1 and passes verification', async () => {
    const input = createSyntheticJpeg({ orientation: 1, includeThumbnail: true });
    const result = await cleanImageBuffer(input, { stripIccProfile: true });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.stripReport.reencoded).toBe(false);
    expect(result.stripReport.reencodeReason).toBe('none');
    expect(result.verification.verified).toBe(true);
    expect(result.verification.hasThumbnail).toBe(false);
    expect(result.randomName).toMatch(/^exif-scrub-[0-9a-f]{24}\.jpg$/);
  });

  it('bakes Orientation=6 into pixels and eliminates embedded EXIF thumbnail', async () => {
    const input = createSyntheticJpeg({ orientation: 6, includeThumbnail: true });
    const result = await cleanImageBuffer(input, { stripIccProfile: true }, createMockPixelAdapter());

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.stripReport.reencoded).toBe(true);
    expect(result.stripReport.reencodeReason).toBe('orientation-bake');
    expect(result.verification.verified).toBe(true);
    expect(result.verification.hasThumbnail).toBe(false);
    expect(await exifr.thumbnail(result.data)).toBeUndefined();
    expect(await exifr.orientation(result.data)).toBeUndefined();
  });

  it('cleans PNG and WebP through unified pipeline', async () => {
    const pngRes = await cleanImageBuffer(createSyntheticPng(), { stripIccProfile: true });
    expect(pngRes.ok).toBe(true);
    if (pngRes.ok) {
      expect(pngRes.outputMime).toBe('image/png');
      expect(pngRes.verification.verified).toBe(true);
    }

    const webpRes = await cleanImageBuffer(createSyntheticWebp(), { stripIccProfile: false });
    expect(webpRes.ok).toBe(true);
    if (webpRes.ok) {
      expect(webpRes.outputMime).toBe('image/webp');
      expect(webpRes.stripReport.keptIccProfile).toBe(true);
      expect(webpRes.verification.verified).toBe(true);
    }
  });

  it('uses canvas fallback when binary strip fails and adapter is provided', async () => {
    const { truncatedJpeg } = createCorruptFixtures();
    const res = await cleanImageBuffer(truncatedJpeg, { stripIccProfile: true }, createMockPixelAdapter());
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.stripReport.reencoded).toBe(true);
      expect(res.stripReport.reencodeReason).toBe('canvas-fallback');
      expect(res.verification.verified).toBe(true);
    }
  });

  it('rejects empty, unsupported, corrupt, bad-length, and oversized files cleanly without throwing', async () => {
    const {
      empty,
      fakeJpg,
      truncatedJpeg,
      jpegInvalidSegLen,
      jpegOverflowSegLen,
      jpegDuplicateSoiSmuggle,
      jpegMissingSof,
      pngInvalidChunkLen,
      pngCorruptIhdr,
      webpTruncatedRiff,
      webpBadVp8xSize,
    } = createCorruptFixtures();

    for (const hostile of [
      empty,
      fakeJpg,
      truncatedJpeg,
      jpegInvalidSegLen,
      jpegOverflowSegLen,
      jpegDuplicateSoiSmuggle,
      jpegMissingSof,
      pngInvalidChunkLen,
      pngCorruptIhdr,
      webpTruncatedRiff,
      webpBadVp8xSize,
    ]) {
      const res = await cleanImageBuffer(hostile, { stripIccProfile: true });
      expect(res.ok).toBe(false);
    }

    const rEmpty = await cleanImageBuffer(empty, { stripIccProfile: true });
    expect(rEmpty.ok).toBe(false);
    if (!rEmpty.ok) {
      expect(rEmpty.code).toBe('CORRUPT_HEADER');
    }

    const rFake = await cleanImageBuffer(fakeJpg, { stripIccProfile: true });
    expect(rFake.ok).toBe(false);
    if (!rFake.ok) {
      expect(rFake.code).toBe('UNSUPPORTED_FORMAT');
    }

    const tooBig = new Uint8Array(MAX_FILE_BYTES + 1);
    const rBig = await cleanImageBuffer(tooBig, { stripIccProfile: true });
    expect(rBig.ok).toBe(false);
    if (!rBig.ok) {
      expect(rBig.code).toBe('FILE_TOO_LARGE');
    }

    const heicHeader = new Uint8Array(24);
    new DataView(heicHeader.buffer).setUint32(0, 24, false);
    heicHeader.set([0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63], 4);
    const rHeicNoAdapter = await cleanImageBuffer(heicHeader, { stripIccProfile: true });
    expect(rHeicNoAdapter.ok).toBe(false);
    if (!rHeicNoAdapter.ok) {
      expect(rHeicNoAdapter.code).toBe('CANVAS_UNAVAILABLE');
    }

    const rOrientNoAdapter = await cleanImageBuffer(
      createSyntheticJpeg({ orientation: 6 }),
      { stripIccProfile: true },
    );
    expect(rOrientNoAdapter.ok).toBe(false);
    if (!rOrientNoAdapter.ok) {
      expect(rOrientNoAdapter.code).toBe('CANVAS_UNAVAILABLE');
    }
  });

  it('fails closed with VERIFICATION_FAILED if post-clean output still contains metadata', async () => {
    const verifySpy = vi.spyOn(verifyMod, 'verifyCleanImage').mockResolvedValue({
      verified: false,
      gpsFieldCount: 1,
      deviceFieldCount: 0,
      hasThumbnail: false,
      remainingMarkers: ['APP1 (EXIF)'],
      summaryVi: 'Mock leftover GPS',
    });

    const res = await cleanImageBuffer(createSyntheticJpeg({ orientation: 1 }), { stripIccProfile: true });
    verifySpy.mockRestore();

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('VERIFICATION_FAILED');
    }

    const oomAdapter: PixelEncodeAdapter = {
      bakeOrientationToJpeg: () => {
        throw new PixelAdapterError('PIXEL_DIMENSIONS_EXCEEDED', 'Too large');
      },
      encodeRgbaToJpeg: async () => Promise.resolve(buildClean16x8Jpeg()),
      reencodeFallback: async () => Promise.resolve({ data: buildClean16x8Jpeg(), mime: 'image/jpeg' }),
    };
    const rOom = await cleanImageBuffer(createSyntheticJpeg({ orientation: 6 }), { stripIccProfile: true }, oomAdapter);
    expect(rOom.ok).toBe(false);
    if (!rOom.ok) {
      expect(rOom.code).toBe('PIXEL_DIMENSIONS_EXCEEDED');
    }
  });

  it('cleans HEIC through convertHeicToJpeg + stripJpegMetadata + verification', async () => {
    const heicMod = await import('../../src/core/heic');
    const spy = vi.spyOn(heicMod, 'convertHeicToJpeg').mockResolvedValue(buildClean16x8Jpeg());
    const heicHeader = new Uint8Array(24);
    new DataView(heicHeader.buffer).setUint32(0, 24, false);
    heicHeader.set([0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63], 4);

    const res = await cleanImageBuffer(heicHeader, { stripIccProfile: true }, createMockPixelAdapter());
    spy.mockRestore();

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.inputFormat).toBe('heic');
      expect(res.outputFormat).toBe('jpeg');
      expect(res.stripReport.reencodeReason).toBe('heic-convert');
      expect(res.verification.verified).toBe(true);
    }
  });

  it('computes oriented dimensions and validates pixel bounds', () => {
    expect(getOrientedDimensions(100, 50, 1)).toEqual({ width: 100, height: 50 });
    expect(getOrientedDimensions(100, 50, 6)).toEqual({ width: 50, height: 100 });
    expect(getOrientedDimensions(100, 50, 8)).toEqual({ width: 50, height: 100 });
    expect(() => {
      assertPixelBounds(20000, 100);
    }).toThrow(PixelAdapterError);

    const calls: number[][] = [];
    const mockCtx = {
      transform: (...args: number[]) => {
        calls.push(args);
      },
    } as unknown as CanvasRenderingContext2D;
    for (const o of [2, 3, 4, 5, 6, 7, 8]) {
      applyExifOrientationTransform(mockCtx, 10, 20, o);
    }
    expect(calls).toHaveLength(7);
  });
});
