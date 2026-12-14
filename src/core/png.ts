import type { LosslessStripResult } from './jpeg';
import type { CleanOptions } from './types';

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const METADATA_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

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
 * Losslessly removes PNG metadata chunks (eXIf, tEXt, iTXt, zTXt, tIME, and optionally iCCP)
 * while preserving IDAT pixel chunks and CRCs byte-for-byte.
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
  const removedMarkers: string[] = [];
  let keptIccProfile = false;
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = readAscii(bytes, offset + 4, 4);
    const totalChunkLen = 12 + length;
    if (length > 0x7fffffff || offset + totalChunkLen > bytes.length) {
      return { ok: false, reason: `Truncated or invalid PNG chunk ${type}` };
    }

    if (type === 'IHDR') {
      sawIhdr = true;
    } else if (type === 'IDAT') {
      sawIdat = true;
    }

    const isIcc = type === 'iCCP';
    const shouldStrip = METADATA_CHUNKS.has(type) || (isIcc && options.stripIccProfile);

    if (shouldStrip) {
      removedMarkers.push(type);
    } else {
      if (isIcc) {
        keptIccProfile = true;
      }
      kept.push(bytes.subarray(offset, offset + totalChunkLen));
    }

    offset += totalChunkLen;

    if (type === 'IEND') {
      sawIend = true;
      break;
    }
  }

  if (!sawIhdr || !sawIdat || !sawIend) {
    return { ok: false, reason: 'PNG missing required IHDR, IDAT, or IEND chunk' };
  }

  return {
    ok: true,
    data: concatChunks(kept),
    removedMarkers: Array.from(new Set(removedMarkers)),
    keptIccProfile,
  };
}
