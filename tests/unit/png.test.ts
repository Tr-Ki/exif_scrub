import { describe, expect, it } from 'vitest';
import { scanBinaryMetadataMarkers } from '../../src/core/inspect';
import { stripPngMetadata } from '../../src/core/png';
import { createCorruptFixtures, createSyntheticPng } from '../fixtures/generate-fixtures';

describe('stripPngMetadata', () => {
  it('strips eXIf, tEXt, iTXt, zTXt, tIME and keeps iCCP when stripIccProfile is false', () => {
    const png = createSyntheticPng({ includeIcc: true });
    const result = stripPngMetadata(png, { stripIccProfile: false });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.keptIccProfile).toBe(true);
    expect(result.removedMarkers).toEqual(expect.arrayContaining(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']));
    expect(scanBinaryMetadataMarkers(result.data, 'png').markers).toEqual(['iCCP']);
  });

  it('strips iCCP as well when stripIccProfile is true', () => {
    const png = createSyntheticPng({ includeIcc: true });
    const result = stripPngMetadata(png, { stripIccProfile: true });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.keptIccProfile).toBe(false);
    expect(result.removedMarkers).toContain('iCCP');
    expect(scanBinaryMetadataMarkers(result.data, 'png').markers).toEqual([]);
  });

  it('rejects truncated or non-PNG inputs', () => {
    const { empty, fakeJpg, truncatedPng } = createCorruptFixtures();
    expect(stripPngMetadata(empty, { stripIccProfile: true }).ok).toBe(false);
    expect(stripPngMetadata(fakeJpg, { stripIccProfile: true }).ok).toBe(false);
    expect(stripPngMetadata(truncatedPng, { stripIccProfile: true }).ok).toBe(false);
  });
});
