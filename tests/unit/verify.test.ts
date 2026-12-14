import { describe, expect, it } from 'vitest';
import { stripJpegMetadata } from '../../src/core/jpeg';
import { stripPngMetadata } from '../../src/core/png';
import { stripWebpMetadata } from '../../src/core/webp';
import { verifyCleanImage } from '../../src/core/verify';
import { createSyntheticJpeg, createSyntheticPng, createSyntheticWebp } from '../fixtures/generate-fixtures';

describe('verifyCleanImage', () => {
  it('fails verification on uncleaned JPEG and passes after lossless strip', async () => {
    const dirty = createSyntheticJpeg({ includeThumbnail: true });
    const dirtyCheck = await verifyCleanImage(dirty, 'jpeg', true);
    expect(dirtyCheck.verified).toBe(false);
    expect(dirtyCheck.gpsFieldCount).toBeGreaterThan(0);
    expect(dirtyCheck.deviceFieldCount).toBeGreaterThan(0);
    expect(dirtyCheck.hasThumbnail).toBe(true);

    const cleaned = stripJpegMetadata(dirty, { stripIccProfile: true });
    expect(cleaned.ok).toBe(true);
    if (!cleaned.ok) {
      return;
    }

    const cleanCheck = await verifyCleanImage(cleaned.data, 'jpeg', false);
    expect(cleanCheck.verified).toBe(true);
    expect(cleanCheck.gpsFieldCount).toBe(0);
    expect(cleanCheck.deviceFieldCount).toBe(0);
    expect(cleanCheck.hasThumbnail).toBe(false);
    expect(cleanCheck.summaryVi).toContain('Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng');
  });

  it('verifies cleaned PNG and WebP outputs have zero sensitive metadata', async () => {
    const cleanedPng = stripPngMetadata(createSyntheticPng(), { stripIccProfile: false });
    expect(cleanedPng.ok).toBe(true);
    if (cleanedPng.ok) {
      const checkPng = await verifyCleanImage(cleanedPng.data, 'png', true);
      expect(checkPng.verified).toBe(true);
    }

    const cleanedWebp = stripWebpMetadata(createSyntheticWebp(), { stripIccProfile: true });
    expect(cleanedWebp.ok).toBe(true);
    if (cleanedWebp.ok) {
      const checkWebp = await verifyCleanImage(cleanedWebp.data, 'webp', false);
      expect(checkWebp.verified).toBe(true);
    }
  });
});
