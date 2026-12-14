/**
 * Lightweight magic-byte check for PDF headers (%PDF- within first 1024 bytes)
 * kept separate from pdf-lib so image-only sessions never load the PDF parser.
 */
export function detectPdfFormat(bytes: Uint8Array): boolean {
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
