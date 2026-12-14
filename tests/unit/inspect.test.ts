import { describe, expect, it } from 'vitest';
import { inspectImageMetadata } from '../../src/core/inspect';
import {
  createCorruptFixtures,
  createSyntheticJpeg,
  createSyntheticPng,
  createSyntheticWebp,
} from '../fixtures/generate-fixtures';

describe('inspectImageMetadata', () => {
  it('classifies GPS, thumbnail, serial, device, author, timestamp, software, and ICC in JPEG', async () => {
    const jpeg = createSyntheticJpeg({ orientation: 6, includeThumbnail: true });
    const report = await inspectImageMetadata(jpeg, 'jpeg');

    expect(report.format).toBe('jpeg');
    expect(report.orientation).toBe(6);
    expect(report.hasEmbeddedThumbnail).toBe(true);
    expect(report.embeddedThumbnailBytes?.byteLength).toBeGreaterThan(50);
    expect(report.hasIccProfile).toBe(true);
    expect(report.gpsFieldCount).toBe(1);
    expect(report.deviceFieldCount).toBe(2);

    const byId = new Map(report.items.map((item) => [item.id, item]));
    expect(byId.get('gps')?.risk).toBe('high');
    expect(byId.get('gps')?.valueText).toContain('10.000000° N');
    expect(byId.get('gps')?.valueText).toContain('106.000000° E');
    // Ensure no external map URLs are embedded anywhere in exposure text
    expect(byId.get('gps')?.valueText).not.toMatch(/https?:/i);
    expect(byId.get('thumbnail')?.risk).toBe('high');
    expect(byId.get('serial')?.risk).toBe('high');
    expect(byId.get('device')?.valueText).toContain('ExifScrub-Synth-X1');
    expect(byId.get('author')?.valueText).toBe('Synthetic Author');
    expect(byId.get('software')?.valueText).toBe('SyntheticEditor 1.0');
  });

  it('inspects PNG eXIf and text/time/ICC chunks', async () => {
    const png = createSyntheticPng();
    const report = await inspectImageMetadata(png, 'png');

    expect(report.gpsFieldCount).toBe(1);
    expect(report.hasIccProfile).toBe(true);
    expect(report.rawMarkersFound).toContain('eXIf');
    expect(report.rawMarkersFound).toContain('tEXt');
    expect(report.rawMarkersFound).toContain('tIME');
  });

  it('inspects WebP EXIF and XMP chunks including Orientation != 1', async () => {
    const webp = createSyntheticWebp({ orientation: 6 });
    const report = await inspectImageMetadata(webp, 'webp');

    expect(report.gpsFieldCount).toBe(1);
    expect(report.hasIccProfile).toBe(true);
    expect(report.orientation).toBe(6);
    expect(report.rawMarkersFound).toContain('EXIF');
    expect(report.rawMarkersFound).toContain('XMP');

    const png = createSyntheticPng({ orientation: 6 });
    const pngReport = await inspectImageMetadata(png, 'png');
    expect(pngReport.orientation).toBe(6);
  });

  it('handles truncated metadata gracefully without throwing', async () => {
    const { truncatedJpeg } = createCorruptFixtures();
    const report = await inspectImageMetadata(truncatedJpeg, 'jpeg');
    expect(report.format).toBe('jpeg');
    expect(report.gpsFieldCount).toBe(0);
    expect(report.gps).toBeUndefined();
  });

  it('extracts numeric public landmark GPS coordinates and accuracy for offline map preview', async () => {
    // Public landmark: Hoan Kiem Lake, Hanoi (21.028511 N, 105.854165 E)
    const jpeg = createSyntheticJpeg({
      orientation: 1,
      gpsLatDeg: 21.028511,
      gpsLonDeg: 105.854165,
    });
    const report = await inspectImageMetadata(jpeg, 'jpeg');
    expect(report.gps).toBeDefined();
    expect(report.gps?.latitude).toBeCloseTo(21.028511, 5);
    expect(report.gps?.longitude).toBeCloseTo(105.854165, 5);
    expect(report.gps?.accuracyMeters).toBeGreaterThanOrEqual(1);
    expect(report.gps?.accuracySource).toBe('estimated');
  });
});
