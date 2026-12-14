import { describe, expect, it } from 'vitest';
import { scanBinaryMetadataMarkers } from '../../src/core/inspect';
import { stripWebpMetadata } from '../../src/core/webp';
import { createCorruptFixtures, createSyntheticWebp } from '../fixtures/generate-fixtures';

function readVp8xFlags(webp: Uint8Array): number | undefined {
  const decoder = new TextDecoder('ascii');
  let offset = 12;
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  while (offset + 8 <= webp.length) {
    const id = decoder.decode(webp.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    if (id === 'VP8X') {
      return webp[offset + 8];
    }
    offset += 8 + size + (size % 2);
  }
  return undefined;
}

describe('stripWebpMetadata', () => {
  it('strips EXIF and XMP chunks, clears VP8X EXIF/XMP flags, and updates RIFF size', () => {
    const webp = createSyntheticWebp({ includeIcc: true });
    const result = stripWebpMetadata(webp, { stripIccProfile: false });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.keptIccProfile).toBe(true);
    expect(result.removedMarkers).toEqual(expect.arrayContaining(['EXIF', 'XMP']));
    expect(scanBinaryMetadataMarkers(result.data, 'webp').markers).toEqual(['ICCP']);

    const riffSize = new DataView(result.data.buffer, result.data.byteOffset).getUint32(4, true);
    expect(riffSize).toBe(result.data.length - 8);

    const flags = readVp8xFlags(result.data);
    expect(flags).toBeDefined();
    if (flags !== undefined) {
      expect(flags & 0x08).toBe(0); // EXIF cleared
      expect(flags & 0x04).toBe(0); // XMP cleared
      expect(flags & 0x20).toBe(0x20); // ICCP preserved
    }
  });

  it('also strips ICCP and clears VP8X ICC bit when stripIccProfile is true', () => {
    const webp = createSyntheticWebp({ includeIcc: true });
    const result = stripWebpMetadata(webp, { stripIccProfile: true });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(scanBinaryMetadataMarkers(result.data, 'webp').markers).toEqual([]);
    const flags = readVp8xFlags(result.data);
    expect((flags ?? 0) & 0x20).toBe(0);
  });

  it('rejects invalid WebP buffers', () => {
    const { fakeJpg } = createCorruptFixtures();
    expect(stripWebpMetadata(fakeJpg, { stripIccProfile: true }).ok).toBe(false);
  });
});
