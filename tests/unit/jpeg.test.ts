import { describe, expect, it } from 'vitest';
import { scanBinaryMetadataMarkers } from '../../src/core/inspect';
import { stripJpegMetadata } from '../../src/core/jpeg';
import { createCorruptFixtures, createSyntheticJpeg } from '../fixtures/generate-fixtures';

function findSosOffset(jpeg: Uint8Array): number {
  let offset = 2;
  while (offset + 3 < jpeg.length) {
    if (jpeg[offset] !== 0xff) {
      return -1;
    }
    while (offset < jpeg.length && jpeg[offset] === 0xff) {
      offset += 1;
    }
    const marker = jpeg[offset] ?? 0;
    if (marker === 0xda) {
      return offset - 1;
    }
    offset += 1;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xd9) {
      continue;
    }
    const segLen = ((jpeg[offset] ?? 0) << 8) | (jpeg[offset + 1] ?? 0);
    offset += segLen;
  }
  return -1;
}

describe('stripJpegMetadata', () => {
  it('losslessly strips EXIF, XMP, IPTC, COM, and MPF while keeping SOS scan bytes identical', () => {
    const input = createSyntheticJpeg({ includeThumbnail: true, includeIcc: true, includeMpf: true });
    const result = stripJpegMetadata(input, { stripIccProfile: false });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.keptIccProfile).toBe(true);
    expect(result.removedMarkers).toEqual(
      expect.arrayContaining(['APP1 (EXIF)', 'APP1 (XMP)', 'APP13 (IPTC)', 'APP2 (MPF)', 'COM']),
    );

    const scanAfter = scanBinaryMetadataMarkers(result.data, 'jpeg');
    expect(scanAfter.markers).toEqual(['APP2 (ICC)']);

    // Verify lossless guarantee: bytes from SOS to EOI are identical to original
    const origSos = findSosOffset(input);
    const cleanSos = findSosOffset(result.data);
    expect(origSos).toBeGreaterThan(0);
    expect(cleanSos).toBeGreaterThan(0);
    expect(result.data.subarray(cleanSos)).toEqual(input.subarray(origSos));
  });

  it('strips APP2 ICC_PROFILE when stripIccProfile is true', () => {
    const input = createSyntheticJpeg({ includeIcc: true, includeMpf: true });
    const result = stripJpegMetadata(input, { stripIccProfile: true });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.keptIccProfile).toBe(false);
    expect(result.removedMarkers).toContain('APP2 (ICC)');
    expect(result.removedMarkers).toContain('APP2 (MPF)');
    expect(scanBinaryMetadataMarkers(result.data, 'jpeg').markers).toEqual([]);
  });

  it('drops trailing garbage appended after EOI', () => {
    const input = createSyntheticJpeg();
    const withTrailing = new Uint8Array(input.length + 12);
    withTrailing.set(input, 0);
    withTrailing.set([0x48, 0x49, 0x44, 0x44, 0x45, 0x4e], input.length);

    const result = stripJpegMetadata(withTrailing, { stripIccProfile: true });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.slice(-2)).toEqual(new Uint8Array([0xff, 0xd9]));
      expect(result.data.length).toBeLessThan(input.length);
    }
  });

  it('rejects corrupt or truncated JPEG inputs cleanly', () => {
    const { empty, fakeJpg, truncatedJpeg } = createCorruptFixtures();
    expect(stripJpegMetadata(empty, { stripIccProfile: true }).ok).toBe(false);
    expect(stripJpegMetadata(fakeJpg, { stripIccProfile: true }).ok).toBe(false);
    expect(stripJpegMetadata(truncatedJpeg, { stripIccProfile: true }).ok).toBe(false);
  });
});
