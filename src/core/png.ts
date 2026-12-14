import type { LosslessStripResult } from './jpeg';
import type { CleanOptions } from './types';

/**
 * Why allowlist instead of denylist:
 * PNG supports custom private/ancillary chunks (such as iDOT, caBX/c2pa, prVW, dSIG, caNv, vpAg)
 * as well as arbitrary trailing data after IEND. A denylist only removing eXIf/tEXt/iTXt/zTXt/tIME
 * would pass vendor metadata and C2PA manifests through. An allowlist retains only chunks strictly
 * required to decode pixels, alpha, aspect ratio, color, and APNG animation.
 */

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function computePngCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    const entry = CRC_TABLE[(crc ^ (bytes[i] ?? 0)) & 0xff] ?? 0;
    crc = (crc >>> 8) ^ entry;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const PNG_CHUNK_VALIDATORS: Readonly<Record<string, (len: number) => boolean>> = {
  IHDR: (len) => len === 13,
  PLTE: (len) => len >= 3 && len <= 768 && len % 3 === 0,
  IDAT: (len) => len > 0,
  IEND: (len) => len === 0,
  tRNS: (len) => len >= 1 && len <= 256,
  gAMA: (len) => len === 4,
  cHRM: (len) => len === 32,
  sRGB: (len) => len === 1,
  cICP: (len) => len === 4,
  bKGD: (len) => len === 1 || len === 2 || len === 6,
  sBIT: (len) => len >= 1 && len <= 4,
  pHYs: (len) => len === 9,
  acTL: (len) => len === 8,
  fcTL: (len) => len === 26,
  fdAT: (len) => len >= 4,
};

function isValidAsciiChunkType(bytes: Uint8Array, start: number): boolean {
  for (let i = 0; i < 4; i++) {
    const code = bytes[start + i] ?? 0;
    const isUpper = code >= 0x41 && code <= 0x5a;
    const isLower = code >= 0x61 && code <= 0x7a;
    if (!isUpper && !isLower) {
      return false;
    }
  }
  return true;
}

function isValidIccpChunk(payload: Uint8Array): boolean {
  // Profile name: 1..79 bytes followed by 0x00, then compression method byte 0x00, then >=1 byte zlib
  const limit = Math.min(payload.length, 80);
  for (let i = 1; i < limit; i++) {
    if (payload[i] === 0) {
      return i + 2 < payload.length && payload[i + 1] === 0;
    }
  }
  return false;
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  for (let i = 0; i < len && start + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[start + i] ?? 0);
  }
  return out;
}

function concatChunks(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) {
    total += c.length;
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Losslessly retains only allowlisted PNG chunks (and iCCP if user opts to keep ICC),
 * verifying CRCs and rejecting unknown critical chunks instead of corrupting the image.
 */
export function stripPngMetadata(bytes: Uint8Array, options: CleanOptions): LosslessStripResult {
  if (bytes.length < 33) {
    return { ok: false, reason: 'PNG buffer too short' };
  }
  for (let i = 0; i < PNG_SIG.length; i++) {
    if (bytes[i] !== PNG_SIG[i]) {
      return { ok: false, reason: 'Invalid PNG signature' };
    }
  }

  const kept: Uint8Array[] = [PNG_SIG];
  const removedMarkers = new Set<string>();
  let keptIccProfile = false;
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    if (!isValidAsciiChunkType(bytes, offset + 4)) {
      return { ok: false, reason: 'Invalid PNG chunk type bytes' };
    }
    const type = readAscii(bytes, offset + 4, 4);
    const totalChunkLen = 12 + length;
    if (length > 0x7fffffff || offset + totalChunkLen > bytes.length) {
      return { ok: false, reason: `Truncated or invalid PNG chunk ${type}` };
    }

    const isCritical = ((bytes[offset + 4] ?? 0) & 0x20) === 0;
    const payload = bytes.subarray(offset + 8, offset + 8 + length);
    const validator = PNG_CHUNK_VALIDATORS[type];

    if (offset === 8) {
      if (type !== 'IHDR' || length !== 13) {
        return { ok: false, reason: 'PNG must begin with a valid 13-byte IHDR chunk' };
      }
    } else if (type === 'IHDR') {
      return { ok: false, reason: 'Duplicate PNG IHDR chunk' };
    }

    let keepChunk = false;
    if (validator) {
      if (!validator(length)) {
        return { ok: false, reason: `Malformed allowlisted PNG chunk ${type} (len=${length})` };
      }
      // Validate CRC on allowlisted chunks to fail closed on corrupted data
      const expectedCrc = view.getUint32(offset + 8 + length, false);
      const actualCrc = computePngCrc32(bytes.subarray(offset + 4, offset + 8 + length));
      if (expectedCrc !== actualCrc) {
        return { ok: false, reason: `Invalid CRC in PNG chunk ${type}` };
      }
      keepChunk = true;
    } else if (type === 'iCCP' && !options.stripIccProfile) {
      if (!isValidIccpChunk(payload)) {
        return { ok: false, reason: 'Malformed PNG iCCP chunk' };
      }
      const expectedCrc = view.getUint32(offset + 8 + length, false);
      const actualCrc = computePngCrc32(bytes.subarray(offset + 4, offset + 8 + length));
      if (expectedCrc !== actualCrc) {
        return { ok: false, reason: 'Invalid CRC in PNG chunk iCCP' };
      }
      keepChunk = true;
      keptIccProfile = true;
    } else if (isCritical) {
      // Unknown critical chunk (e.g. Apple CgBI) cannot be safely dropped without corrupting pixels
      return { ok: false, reason: `Unsupported critical PNG chunk ${type}` };
    }

    if (keepChunk) {
      if (type === 'IHDR') {
        sawIhdr = true;
      } else if (type === 'IDAT') {
        sawIdat = true;
      }
      kept.push(bytes.subarray(offset, offset + totalChunkLen));
    } else {
      removedMarkers.add(type);
    }

    offset += totalChunkLen;

    if (type === 'IEND') {
      sawIend = true;
      if (offset < bytes.length) {
        removedMarkers.add('Trailing data after IEND');
      }
      break;
    }
  }

  if (!sawIhdr || !sawIdat || !sawIend) {
    return { ok: false, reason: 'PNG missing required IHDR, IDAT, or IEND chunk' };
  }

  return {
    ok: true,
    data: concatChunks(kept),
    removedMarkers: Array.from(removedMarkers),
    keptIccProfile,
  };
}
