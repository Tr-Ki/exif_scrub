import { describe, expect, it } from 'vitest';
import { scanBinaryMetadataMarkers } from '../../src/core/inspect';
import { verifyCleanImage } from '../../src/core/verify';
import { stripWebpMetadata } from '../../src/core/webp';
import {
  createAnimatedWebpWithSmuggledExif,
  createCorruptFixtures,
  createSyntheticWebp,
} from '../fixtures/generate-fixtures';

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

describe('stripWebpMetadata (allowlist)', () => {
  it('strips EXIF, XMP, unknown chunks (C2PA/JUNK), and trailing data beyond RIFF, updating VP8X and RIFF size', async () => {
    const webp = createSyntheticWebp({
      includeIcc: true,
      includeUnknownChunk: true,
      includeTrailingBytes: true,
    });
    const result = stripWebpMetadata(webp, { stripIccProfile: false });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.keptIccProfile).toBe(true);
    expect(result.removedMarkers).toEqual(
      expect.arrayContaining(['EXIF', 'XMP', 'C2PA', 'JUNK', 'Trailing data after RIFF']),
    );
    expect(scanBinaryMetadataMarkers(result.data, 'webp').markers).toEqual(['ICCP']);
    expect(new TextDecoder('ascii').decode(result.data)).not.toContain('TRAILING_WEBP_SECRET');

    const riffSize = new DataView(result.data.buffer, result.data.byteOffset).getUint32(4, true);
    expect(riffSize).toBe(result.data.length - 8);

    const flags = readVp8xFlags(result.data);
    expect(flags).toBeDefined();
    if (flags !== undefined) {
      expect(flags & 0x08).toBe(0);
      expect(flags & 0x04).toBe(0);
      expect(flags & 0x20).toBe(0x20);
    }

    const verify = await verifyCleanImage(result.data, 'webp', true);
    expect(verify.verified).toBe(true);
  });

  it('strips EXIF sub-chunk smuggled inside animated WebP ANMF frame and recalculates ANMF/RIFF sizes', async () => {
    const animWebp = createAnimatedWebpWithSmuggledExif();
    const result = stripWebpMetadata(animWebp, { stripIccProfile: true });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.removedMarkers).toContain('ANMF(EXIF)');
    const verify = await verifyCleanImage(result.data, 'webp', false);
    expect(verify.verified).toBe(true);
  });

  it('also strips ICCP and clears VP8X ICC bit when stripIccProfile is true', async () => {
    const webp = createSyntheticWebp({ includeIcc: true });
    const result = stripWebpMetadata(webp, { stripIccProfile: true });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(scanBinaryMetadataMarkers(result.data, 'webp').markers).toEqual([]);
    const flags = readVp8xFlags(result.data);
    expect((flags ?? 0) & 0x20).toBe(0);
    const verify = await verifyCleanImage(result.data, 'webp', false);
    expect(verify.verified).toBe(true);
  });

  it('rejects invalid, truncated RIFF, and malformed VP8X WebP buffers cleanly', () => {
    const { fakeJpg, webpTruncatedRiff, webpBadVp8xSize } = createCorruptFixtures();
    for (const bad of [fakeJpg, webpTruncatedRiff, webpBadVp8xSize]) {
      expect(stripWebpMetadata(bad, { stripIccProfile: true }).ok).toBe(false);
    }
  });
});
