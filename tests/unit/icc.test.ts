import { describe, expect, it } from 'vitest';
import { extractIccDescription, isKnownStandardIccProfile, isKnownStandardPngIccp } from '../../src/core/icc';
import { stripJpegMetadata } from '../../src/core/jpeg';
import { stripPngMetadata } from '../../src/core/png';
import { stripWebpMetadata } from '../../src/core/webp';
import {
  buildMinimalIccProfile,
  createSyntheticJpeg,
  createSyntheticPng,
  createSyntheticWebp,
} from '../fixtures/generate-fixtures';

function buildMlucIccProfile(text: string): Uint8Array {
  const utf16Bytes = new Uint8Array(text.length * 2 + 2);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    utf16Bytes[i * 2] = (code >> 8) & 0xff;
    utf16Bytes[i * 2 + 1] = code & 0xff;
  }
  const tagSize = 28 + utf16Bytes.length;
  const totalLen = 132 + 12 + tagSize;
  const buf = new Uint8Array(totalLen);
  const view = new DataView(buf.buffer);
  view.setUint32(0, totalLen, false);
  buf.set([0x61, 0x63, 0x73, 0x70], 36); // 'acsp'
  view.setUint32(128, 1, false);
  buf.set([0x64, 0x65, 0x73, 0x63], 132); // 'desc'
  view.setUint32(136, 144, false);
  view.setUint32(140, tagSize, false);
  buf.set([0x6d, 0x6c, 0x75, 0x63], 144); // 'mluc'
  view.setUint32(152, 1, false); // recordCount = 1
  view.setUint32(164, utf16Bytes.length, false); // strLen
  view.setUint32(168, 28, false); // strOffset
  buf.set(utf16Bytes, 172);
  return buf;
}

describe('standard ICC profile allowlist', () => {
  it('accepts sRGB and Display P3 ICC profiles (v2 desc and v4 mluc) and rejects custom/malformed ICC', () => {
    expect(isKnownStandardIccProfile(buildMinimalIccProfile('sRGB IEC61966-2.1'))).toBe(true);
    expect(isKnownStandardIccProfile(buildMinimalIccProfile('Display P3'))).toBe(true);
    expect(isKnownStandardIccProfile(buildMlucIccProfile('Display P3'))).toBe(true);
    expect(extractIccDescription(buildMlucIccProfile('Display P3'))).toBe('Display P3');
    expect(isKnownStandardIccProfile(buildMinimalIccProfile('Private Calibration Monitor XYZ'))).toBe(false);
    expect(isKnownStandardIccProfile(new Uint8Array(10))).toBe(false);

    // Invalid signature & truncated tag table
    const badAcsp = new Uint8Array(150);
    expect(extractIccDescription(badAcsp)).toBeNull();
    const badTable = new Uint8Array(140);
    badTable.set([0x61, 0x63, 0x73, 0x70], 36);
    new DataView(badTable.buffer).setUint32(128, 10, false);
    expect(extractIccDescription(badTable)).toBeNull();

    // Invalid compressed PNG iCCP payload
    expect(isKnownStandardPngIccp(new Uint8Array([0x73, 0x52, 0x47, 0x42]))).toBe(false);
    expect(isKnownStandardPngIccp(new Uint8Array([0x73, 0x00, 0x00, 0x01, 0x02]))).toBe(false);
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
