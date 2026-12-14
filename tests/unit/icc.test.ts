import { describe, expect, it } from 'vitest';
import { isKnownStandardIccProfile } from '../../src/core/icc';
import { stripJpegMetadata } from '../../src/core/jpeg';
import { stripPngMetadata } from '../../src/core/png';
import { stripWebpMetadata } from '../../src/core/webp';
import {
  buildMinimalIccProfile,
  createSyntheticJpeg,
  createSyntheticPng,
  createSyntheticWebp,
} from '../fixtures/generate-fixtures';

describe('standard ICC profile allowlist', () => {
  it('accepts sRGB and Display P3 ICC profiles and rejects custom/unknown ICC profiles', () => {
    expect(isKnownStandardIccProfile(buildMinimalIccProfile('sRGB IEC61966-2.1'))).toBe(true);
    expect(isKnownStandardIccProfile(buildMinimalIccProfile('Display P3'))).toBe(true);
    expect(isKnownStandardIccProfile(buildMinimalIccProfile('Private Calibration Monitor XYZ'))).toBe(false);
    expect(isKnownStandardIccProfile(new Uint8Array(10))).toBe(false);
  });

  it('strips custom ICC profiles from JPEG, PNG, and WebP even when stripIccProfile is false', () => {
    const customJpeg = createSyntheticJpeg({ includeIcc: true, iccDescription: 'Private Studio Display 99' });
    const resJpeg = stripJpegMetadata(customJpeg, { stripIccProfile: false });
    expect(resJpeg.ok).toBe(true);
    if (resJpeg.ok) {
      expect(resJpeg.keptIccProfile).toBe(false);
      expect(resJpeg.removedMarkers).toContain('APP2 (ICC custom/non-standard)');
    }

    const customPng = createSyntheticPng({ includeIcc: true, iccDescription: 'Private Studio Display 99' });
    const resPng = stripPngMetadata(customPng, { stripIccProfile: false });
    expect(resPng.ok).toBe(true);
    if (resPng.ok) {
      expect(resPng.keptIccProfile).toBe(false);
      expect(resPng.removedMarkers).toContain('iCCP');
    }

    const customWebp = createSyntheticWebp({ includeIcc: true, iccDescription: 'Private Studio Display 99' });
    const resWebp = stripWebpMetadata(customWebp, { stripIccProfile: false });
    expect(resWebp.ok).toBe(true);
    if (resWebp.ok) {
      expect(resWebp.keptIccProfile).toBe(false);
      expect(resWebp.removedMarkers).toContain('ICCP');
    }
  });
});
