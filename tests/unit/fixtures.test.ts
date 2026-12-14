import exifr from 'exifr';
import { describe, expect, it } from 'vitest';
import {
  createLargeSyntheticJpeg,
  createSyntheticJpeg,
  createSyntheticPng,
  createSyntheticWebp,
} from '../fixtures/generate-fixtures';

function extractRiffChunk(webp: Uint8Array, fourCC: string): Uint8Array | undefined {
  const decoder = new TextDecoder('ascii');
  if (webp.length < 12 || decoder.decode(webp.subarray(0, 4)) !== 'RIFF' || decoder.decode(webp.subarray(8, 12)) !== 'WEBP') {
    return undefined;
  }
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  let offset = 12;
  while (offset + 8 <= webp.length) {
    const id = decoder.decode(webp.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > webp.length) {
      break;
    }
    if (id === fourCC) {
      return webp.subarray(dataStart, dataEnd);
    }
    offset = dataEnd + (size % 2);
  }
  return undefined;
}

describe('synthetic metadata fixtures', () => {
  it('generates a valid JPEG containing GPS, device info, serial, thumbnail, XMP, and custom orientation', async () => {
    const jpeg = createSyntheticJpeg({ orientation: 6, includeThumbnail: true });
    const parsed = (await exifr.parse(jpeg, {
      tiff: true,
      exif: true,
      gps: true,
      xmp: true,
      iptc: true,
    })) as Record<string, unknown>;

    expect(parsed.Make).toBe('TestCam Corp');
    expect(parsed.Model).toBe('CleanShot-Synth-X1');
    expect(parsed.SerialNumber).toBe('SN-SYNTH-00012345');
    expect(await exifr.orientation(jpeg)).toBe(6);
    expect(parsed.latitude).toBeCloseTo(10.0, 2);
    expect(parsed.longitude).toBeCloseTo(106.0, 2);

    const thumb = await exifr.thumbnail(jpeg);
    expect(thumb).toBeDefined();
    expect(thumb?.byteLength).toBeGreaterThan(50);
  });

  it('generates a valid PNG containing eXIf GPS and text chunks', async () => {
    const png = createSyntheticPng();
    const parsed = (await exifr.parse(png, { tiff: true, exif: true, gps: true })) as Record<string, unknown>;

    expect(parsed.Make).toBe('TestCam Corp');
    expect(parsed.latitude).toBeCloseTo(10.0, 2);
    expect(parsed.longitude).toBeCloseTo(106.0, 2);
  });

  it('generates a valid WebP containing EXIF GPS and XMP', async () => {
    const webp = createSyntheticWebp();
    const exifChunk = extractRiffChunk(webp, 'EXIF');
    const xmpChunk = extractRiffChunk(webp, 'XMP ');

    expect(exifChunk).toBeDefined();
    expect(xmpChunk).toBeDefined();
    if (!exifChunk || !xmpChunk) {
      return;
    }

    const parsed = (await exifr.parse(exifChunk, { tiff: true, exif: true, gps: true })) as Record<string, unknown>;
    expect(parsed.Make).toBe('TestCam Corp');
    expect(parsed.latitude).toBeCloseTo(10.0, 2);
    expect(parsed.longitude).toBeCloseTo(106.0, 2);
    expect(new TextDecoder('utf-8').decode(xmpChunk)).toContain('SyntheticWebpTool');
  });

  it('generates a 20MB+ synthetic JPEG with valid EXIF GPS', async () => {
    const large = createLargeSyntheticJpeg(20 * 1024 * 1024);
    expect(large.byteLength).toBeGreaterThanOrEqual(20 * 1024 * 1024);
    const parsed = (await exifr.parse(large, { gps: true, tiff: true })) as Record<string, unknown>;
    expect(parsed.latitude).toBeCloseTo(10.0, 2);
  });
});
