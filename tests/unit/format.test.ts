import { describe, expect, it } from 'vitest';
import { detectImageFormat, formatToExtension, formatToMime } from '../../src/core/format';
import {
  createCorruptFixtures,
  createSyntheticJpeg,
  createSyntheticPng,
  createSyntheticWebp,
} from '../fixtures/generate-fixtures';

describe('detectImageFormat', () => {
  it('detects JPEG, PNG, and WebP from magic bytes', () => {
    expect(detectImageFormat(createSyntheticJpeg())).toBe('jpeg');
    expect(detectImageFormat(createSyntheticPng())).toBe('png');
    expect(detectImageFormat(createSyntheticWebp())).toBe('webp');
  });

  it('detects HEIC ftyp major/compatible brands', () => {
    const heic = new Uint8Array(24);
    new DataView(heic.buffer).setUint32(0, 24, false);
    heic.set([0x66, 0x74, 0x79, 0x70], 4); // ftyp
    heic.set([0x68, 0x65, 0x69, 0x63], 8); // heic
    expect(detectImageFormat(heic)).toBe('heic');

    const mif1 = new Uint8Array(24);
    new DataView(mif1.buffer).setUint32(0, 24, false);
    mif1.set([0x66, 0x74, 0x79, 0x70], 4); // ftyp
    mif1.set([0x6d, 0x69, 0x66, 0x31], 8); // mif1
    mif1.set([0x68, 0x65, 0x69, 0x63], 16); // heic compatible
    expect(detectImageFormat(mif1)).toBe('heic');
  });

  it('returns null for empty, corrupt, or non-image buffers', () => {
    const corrupt = createCorruptFixtures();
    expect(detectImageFormat(corrupt.empty)).toBeNull();
    expect(detectImageFormat(corrupt.fakeJpg)).toBeNull();
    expect(detectImageFormat(corrupt.truncatedPng)).toBeNull();
  });

  it('maps formats to canonical extensions and MIME types', () => {
    expect(formatToExtension('jpeg')).toBe('jpg');
    expect(formatToExtension('png')).toBe('png');
    expect(formatToExtension('webp')).toBe('webp');
    expect(formatToMime('heic')).toBe('image/heic');
  });
});
