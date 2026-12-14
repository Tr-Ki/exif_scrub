import { describe, expect, it } from 'vitest';
import { scanBinaryMetadataMarkers } from '../../src/core/inspect';
import { stripPngMetadata } from '../../src/core/png';
import { verifyCleanImage } from '../../src/core/verify';
import {
  createCorruptFixtures,
  createPngWithUnknownCriticalChunk,
  createSyntheticPng,
} from '../fixtures/generate-fixtures';

describe('stripPngMetadata (allowlist)', () => {
  it('strips eXIf, tEXt, iTXt, zTXt, tIME, unknown ancillary chunks (caBX/prVt/iDOT), and trailing bytes after IEND', async () => {
    const png = createSyntheticPng({
      includeIcc: true,
      includeUnknownAncillary: true,
      includeTrailingBytes: true,
    });
    const result = stripPngMetadata(png, { stripIccProfile: false });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.keptIccProfile).toBe(true);
    expect(result.removedMarkers).toEqual(
      expect.arrayContaining(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME', 'caBX', 'prVt', 'iDOT', 'Trailing data after IEND']),
    );
    expect(scanBinaryMetadataMarkers(result.data, 'png').markers).toEqual(['iCCP']);
    expect(new TextDecoder('ascii').decode(result.data)).not.toContain('TRAILING_PNG_PAYLOAD_SECRET');

    const verify = await verifyCleanImage(result.data, 'png', true);
    expect(verify.verified).toBe(true);
  });

  it('strips iCCP as well when stripIccProfile is true', async () => {
    const png = createSyntheticPng({ includeIcc: true });
    const result = stripPngMetadata(png, { stripIccProfile: true });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.keptIccProfile).toBe(false);
    expect(result.removedMarkers).toContain('iCCP');
    expect(scanBinaryMetadataMarkers(result.data, 'png').markers).toEqual([]);
    const verify = await verifyCleanImage(result.data, 'png', false);
    expect(verify.verified).toBe(true);
  });

  it('fails closed on unknown critical chunks (CgBI), corrupt IHDR, invalid chunk lengths, and truncated PNGs', () => {
    const { empty, fakeJpg, truncatedPng, pngInvalidChunkLen, pngCorruptIhdr } = createCorruptFixtures();
    const unknownCritical = createPngWithUnknownCriticalChunk();

    for (const bad of [empty, fakeJpg, truncatedPng, pngInvalidChunkLen, pngCorruptIhdr, unknownCritical]) {
      const res = stripPngMetadata(bad, { stripIccProfile: true });
      expect(res.ok).toBe(false);
    }
  });
});
