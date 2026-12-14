import { describe, expect, it } from 'vitest';
import { stripJpegMetadata } from '../../src/core/jpeg';
import { stripPngMetadata } from '../../src/core/png';
import { verifyCleanImage } from '../../src/core/verify';
import { stripWebpMetadata } from '../../src/core/webp';
import {
  createAnimatedWebpWithSmuggledExif,
  createCorruptFixtures,
  createSyntheticJpeg,
  createSyntheticPng,
  createSyntheticWebp,
} from '../fixtures/generate-fixtures';

describe('verifyCleanImage (fail-closed independent auditor)', () => {
  it('fails verification on uncleaned JPEG and passes after allowlist strip', async () => {
    const dirty = createSyntheticJpeg({
      includeThumbnail: true,
      includeApp11C2pa: true,
      includeTrailingJpegWithExif: true,
    });
    const dirtyCheck = await verifyCleanImage(dirty, 'jpeg', true);
    expect(dirtyCheck.verified).toBe(false);
    expect(dirtyCheck.gpsFieldCount).toBeGreaterThan(0);
    expect(dirtyCheck.deviceFieldCount).toBeGreaterThan(0);
    expect(dirtyCheck.hasThumbnail).toBe(true);
    expect(dirtyCheck.remainingMarkers).toContain('APP11 (JUMBF/C2PA)');
    expect(dirtyCheck.remainingMarkers).toContain('Trailing data after EOI');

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
    expect(cleanCheck.remainingMarkers).toEqual([]);
    expect(cleanCheck.summaryVi).toContain('Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng');
  });

  it('fails closed on corrupt, truncated, unknown PNG/WebP chunks, and smuggled ANMF EXIF', async () => {
    const { empty, fakeJpg, truncatedJpeg, truncatedPng } = createCorruptFixtures();
    expect((await verifyCleanImage(empty, 'jpeg', false)).verified).toBe(false);
    expect((await verifyCleanImage(fakeJpg, 'jpeg', false)).verified).toBe(false);
    expect((await verifyCleanImage(truncatedJpeg, 'jpeg', false)).verified).toBe(false);
    expect((await verifyCleanImage(truncatedPng, 'png', false)).verified).toBe(false);

    const dirtyPng = createSyntheticPng({ includeUnknownAncillary: true, includeTrailingBytes: true });
    const pngAudit = await verifyCleanImage(dirtyPng, 'png', true);
    expect(pngAudit.verified).toBe(false);
    expect(pngAudit.remainingMarkers).toEqual(expect.arrayContaining(['caBX', 'prVt', 'iDOT', 'Trailing data after IEND']));

    const animSmuggled = createAnimatedWebpWithSmuggledExif();
    const animAudit = await verifyCleanImage(animSmuggled, 'webp', false);
    expect(animAudit.verified).toBe(false);
    expect(animAudit.remainingMarkers).toContain('ANMF(EXIF)');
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
