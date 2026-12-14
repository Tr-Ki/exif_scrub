import type { ImageFormat, SupportedImageFormat } from './types';

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const HEIC_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'mif1',
  'msf1',
]);

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  for (let i = 0; i < len && start + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[start + i] ?? 0);
  }
  return out;
}

/**
 * Sniffs actual image format from magic bytes rather than trusting file extensions.
 */
export function detectImageFormat(bytes: Uint8Array): SupportedImageFormat | null {
  if (bytes.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  let isPng = true;
  for (let i = 0; i < PNG_SIG.length; i++) {
    if (bytes[i] !== PNG_SIG[i]) {
      isPng = false;
      break;
    }
  }
  if (isPng) {
    return 'png';
  }

  // WebP: RIFF <4 bytes> WEBP
  if (readAscii(bytes, 0, 4) === 'RIFF' && readAscii(bytes, 8, 4) === 'WEBP') {
    return 'webp';
  }

  // ISO-BMFF HEIC/HEIF: size(4) + 'ftyp' + major_brand(4) + minor(4) + compatible_brands...
  if (readAscii(bytes, 4, 4) === 'ftyp') {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const boxSize = view.getUint32(0, false);
    const majorBrand = readAscii(bytes, 8, 4);
    if (HEIC_BRANDS.has(majorBrand)) {
      return 'heic';
    }
    const scanLimit = Math.min(bytes.length, boxSize >= 16 ? boxSize : 64);
    for (let offset = 16; offset + 4 <= scanLimit; offset += 4) {
      if (HEIC_BRANDS.has(readAscii(bytes, offset, 4))) {
        return 'heic';
      }
    }
  }

  return null;
}

export function formatToExtension(format: 'jpeg' | 'png' | 'webp'): 'jpg' | 'png' | 'webp' {
  if (format === 'jpeg') {
    return 'jpg';
  }
  return format;
}

export function formatToMime(
  format: ImageFormat,
): 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | 'application/pdf' {
  switch (format) {
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'heic':
      return 'image/heic';
    case 'pdf':
      return 'application/pdf';
  }
}
