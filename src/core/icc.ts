import { unzlibSync } from 'fflate';

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  for (let i = 0; i < len && start + i < bytes.length; i++) {
    const code = bytes[start + i] ?? 0;
    if (code === 0) {
      break;
    }
    out += String.fromCharCode(code);
  }
  return out;
}

function readUtf16Be(bytes: Uint8Array, start: number, byteLen: number): string {
  let out = '';
  const end = Math.min(bytes.length, start + byteLen);
  for (let i = start; i + 1 < end; i += 2) {
    const codeUnit = ((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0);
    if (codeUnit === 0) {
      break;
    }
    out += String.fromCharCode(codeUnit);
  }
  return out;
}

/**
 * Extracts the human-readable 'desc' tag from a binary ICC profile (v2 'desc' ASCII or v4 'mluc' UTF-16BE).
 */
export function extractIccDescription(iccBytes: Uint8Array): string | null {
  if (iccBytes.length < 132) {
    return null;
  }
  if (readAscii(iccBytes, 36, 4) !== 'acsp') {
    return null;
  }

  const view = new DataView(iccBytes.buffer, iccBytes.byteOffset, iccBytes.byteLength);
  const tagCount = view.getUint32(128, false);
  const maxEntries = Math.min(tagCount, 256);
  if (132 + maxEntries * 12 > iccBytes.length) {
    return null;
  }

  for (let i = 0; i < maxEntries; i++) {
    const entryOffset = 132 + i * 12;
    const sig = readAscii(iccBytes, entryOffset, 4);
    if (sig !== 'desc') {
      continue;
    }
    const tagOffset = view.getUint32(entryOffset + 4, false);
    const tagSize = view.getUint32(entryOffset + 8, false);
    if (tagOffset < 132 || tagSize < 12 || tagOffset + tagSize > iccBytes.length) {
      return null;
    }

    const typeSig = readAscii(iccBytes, tagOffset, 4);
    if (typeSig === 'desc') {
      const asciiLen = view.getUint32(tagOffset + 8, false);
      const maxStr = Math.min(asciiLen, tagSize - 12);
      return readAscii(iccBytes, tagOffset + 12, maxStr).trim();
    }
    if (typeSig === 'mluc' && tagSize >= 28) {
      const recordCount = view.getUint32(tagOffset + 8, false);
      if (recordCount >= 1) {
        const strLen = view.getUint32(tagOffset + 20, false);
        const strOffset = view.getUint32(tagOffset + 24, false);
        if (strOffset + strLen <= tagSize) {
          return readUtf16Be(iccBytes, tagOffset + strOffset, strLen).trim();
        }
      }
    }
    return null;
  }
  return null;
}

const STANDARD_ICC_PATTERNS: readonly RegExp[] = [
  /^srgb(?:\s+iec61966[- ]?2\.1)?(?:\s+built-in)?$/i,
  /^srgb2014$/i,
  /^iec\s*61966-2-1(?:\s+default\s+rgb\s+colour\s+space\s*-\s*srgb)?$/i,
  /^display\s*p3(?:\s*\(.*\))?$/i,
];

/**
 * Only standard sRGB and Display P3 color profiles are safe to retain when the user opts
 * to preserve color profiles. Custom/calibration monitor profiles can fingerprint devices and are stripped.
 */
export function isKnownStandardIccProfile(iccBytes: Uint8Array): boolean {
  const desc = extractIccDescription(iccBytes);
  if (!desc) {
    return false;
  }
  return STANDARD_ICC_PATTERNS.some((pattern) => pattern.test(desc));
}

/**
 * Validates and inspects a PNG iCCP chunk payload (profileName\0 + compressionMethod=0 + zlib ICC).
 */
export function isKnownStandardPngIccp(iccpPayload: Uint8Array): boolean {
  const limit = Math.min(iccpPayload.length, 80);
  let nulIdx = -1;
  for (let i = 1; i < limit; i++) {
    if (iccpPayload[i] === 0) {
      nulIdx = i;
      break;
    }
  }
  if (nulIdx < 1 || nulIdx + 2 >= iccpPayload.length || iccpPayload[nulIdx + 1] !== 0) {
    return false;
  }
  try {
    const compressed = iccpPayload.subarray(nulIdx + 2);
    const uncompressed = unzlibSync(compressed);
    return isKnownStandardIccProfile(uncompressed);
  } catch {
    return false;
  }
}
