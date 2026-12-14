import exifr from 'exifr';
import { describe, expect, it } from 'vitest';
import { scanBinaryMetadataMarkers } from '../../src/core/inspect';
import { stripJpegMetadata } from '../../src/core/jpeg';
import { verifyCleanImage } from '../../src/core/verify';
import {
  createCorruptFixtures,
  createSyntheticArithmeticJpeg,
  createSyntheticJpeg,
  createSyntheticProgressiveJpegWithDriRst,
} from '../fixtures/generate-fixtures';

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

describe('stripJpegMetadata (allowlist)', () => {
  it('losslessly strips EXIF, XMP, IPTC, COM, MPF, APP11/C2PA, and APP3-12/15 while keeping SOS scan bytes identical', () => {
    const input = createSyntheticJpeg({
      includeThumbnail: true,
      includeIcc: true,
      includeMpf: true,
      includeApp11C2pa: true,
      includeUnknownApp: true,
      includeAdobeApp14: true,
    });
    const result = stripJpegMetadata(input, { stripIccProfile: false });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.keptIccProfile).toBe(true);
    expect(result.removedMarkers).toEqual(
      expect.arrayContaining([
        'APP1 (EXIF)',
        'APP1 (XMP)',
        'APP11 (JUMBF/C2PA)',
        'APP13 (IPTC)',
        'APP2 (MPF)',
        'APP7',
        'APP12',
        'APP15',
        'COM',
      ]),
    );

    const scanAfter = scanBinaryMetadataMarkers(result.data, 'jpeg');
    expect(scanAfter.markers).toEqual(['APP2 (ICC)']);
    // Valid 12-byte Adobe APP14 is allowlisted and preserved
    expect(new TextDecoder('ascii').decode(result.data)).toContain('Adobe');
    // Forbidden C2PA/APP7/APP12/APP15 payloads are absent
    const asciiOut = new TextDecoder('ascii').decode(result.data);
    expect(asciiOut).not.toContain('jumbc2pa');
    expect(asciiOut).not.toContain('APP7_VENDOR_SECRET');
    expect(asciiOut).not.toContain('APP12_DUCKY_SECRET');
    expect(asciiOut).not.toContain('APP15_PRIVATE_SECRET');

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

  it('sanitizes JFIF APP0 embedded RGB thumbnail down to canonical 14-byte JFIF', async () => {
    const input = createSyntheticJpeg({ includeJfifThumbnail: true, includeIcc: false });
    const result = stripJpegMetadata(input, { stripIccProfile: true });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.removedMarkers).toContain('APP0 (JFIF thumbnail/padding)');
    const verify = await verifyCleanImage(result.data, 'jpeg', false);
    expect(verify.verified).toBe(true);
  });

  it('drops trailing secondary JPEG carrying its own EXIF GPS after EOI', async () => {
    const input = createSyntheticJpeg({ includeTrailingJpegWithExif: true });
    const result = stripJpegMetadata(input, { stripIccProfile: true });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.removedMarkers).toContain('Trailing data after EOI');
    expect(result.data.slice(-2)).toEqual(new Uint8Array([0xff, 0xd9]));
    expect(await exifr.parse(result.data, { gps: true }).catch(() => undefined)).toBeUndefined();
    const verify = await verifyCleanImage(result.data, 'jpeg', false);
    expect(verify.verified).toBe(true);
  });

  it('strips metadata cleanly from progressive multi-scan JPEG (SOF2 + DRI + RST0) and arithmetic-coded JPEG (SOF9 + DAC + TEM)', async () => {
    const prog = createSyntheticProgressiveJpegWithDriRst();
    const progRes = stripJpegMetadata(prog, { stripIccProfile: true });
    expect(progRes.ok).toBe(true);
    if (progRes.ok) {
      expect(progRes.removedMarkers).toEqual(expect.arrayContaining(['APP1 (EXIF)', 'APP11 (JUMBF/C2PA)']));
      const vProg = await verifyCleanImage(progRes.data, 'jpeg', false);
      expect(vProg.verified).toBe(true);
    }

    const arith = createSyntheticArithmeticJpeg();
    const arithRes = stripJpegMetadata(arith, { stripIccProfile: true });
    expect(arithRes.ok).toBe(true);
    if (arithRes.ok) {
      expect(arithRes.removedMarkers).toEqual(expect.arrayContaining(['APP1 (EXIF)', 'APP11 (JUMBF/C2PA)']));
      const vArith = await verifyCleanImage(arithRes.data, 'jpeg', false);
      expect(vArith.verified).toBe(true);
    }
  });

  it('rejects corrupt, truncated, duplicate-SOI, missing-SOF, and bad-length JPEGs cleanly', () => {
    const {
      empty,
      fakeJpg,
      truncatedJpeg,
      jpegInvalidSegLen,
      jpegOverflowSegLen,
      jpegDuplicateSoiSmuggle,
      jpegMissingSof,
    } = createCorruptFixtures();

    for (const bad of [
      empty,
      fakeJpg,
      truncatedJpeg,
      jpegInvalidSegLen,
      jpegOverflowSegLen,
      jpegDuplicateSoiSmuggle,
      jpegMissingSof,
    ]) {
      const res = stripJpegMetadata(bad, { stripIccProfile: true });
      expect(res.ok).toBe(false);
    }
  });
});
