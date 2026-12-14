import { detectImageFormat } from './format';

export const POLYGLOT_REJECT_DETAIL =
  'Tệp nghi ngờ đa định dạng (polyglot: khớp cả chữ ký ảnh và %PDF-). Từ chối xử lý để đảm bảo an toàn.';

/**
 * Checks whether the first 1024 bytes contain a `%PDF-` signature.
 */
export function hasPdfSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 8) {
    return false;
  }
  const scanLimit = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= scanLimit; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Detects dangerous image+PDF polyglot payloads (matching both an image signature and `%PDF-`).
 */
export function isImagePdfPolyglot(bytes: Uint8Array): boolean {
  return detectImageFormat(bytes) !== null && hasPdfSignature(bytes);
}

/**
 * Lightweight magic-byte check for PDF headers (%PDF- within first 1024 bytes)
 * kept separate from pdf-lib so image-only sessions never load the PDF parser.
 * Rejects files whose leading bytes also match a raster image format.
 */
export function detectPdfFormat(bytes: Uint8Array): boolean {
  if (detectImageFormat(bytes) !== null) {
    return false;
  }
  return hasPdfSignature(bytes);
}
