import { isKnownStandardIccProfile } from './icc';
import type { LosslessStripResult } from './jpeg';
import type { CleanOptions } from './types';

/**
 * Why allowlist instead of denylist:
 * WebP RIFF containers can carry arbitrary FourCC chunks (C2PA, JUNK, LIST, INFO, PRIV),
 * trailing bytes past the declared RIFF length, reserved flags/bytes inside VP8X, AND nested
 * metadata sub-chunks inside ANMF animation frames. An allowlist enforces exact RIFF bounds,
 * allows only visual decoding chunks (plus ICCP if retained), and recursively filters ANMF.
 */

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  for (let i = 0; i < len && start + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[start + i] ?? 0);
  }
  return out;
}

function writeAscii(target: Uint8Array, start: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    target[start + i] = text.charCodeAt(i) & 0xff;
  }
}

function makeEvenRiffChunk(fourCC: string, payload: Uint8Array): Uint8Array {
  const paddedLen = payload.length + (payload.length % 2);
  const out = new Uint8Array(8 + paddedLen);
  writeAscii(out, 0, fourCC);
  new DataView(out.buffer).setUint32(4, payload.length, true);
  out.set(payload, 8); // remaining pad byte is zero-initialized
  return out;
}

const ANMF_ALLOWED_SUBCHUNKS = new Set(['ALPH', 'VP8 ', 'VP8L']);

function filterAnmfChunk(
  payload: Uint8Array,
  removedMarkers: Set<string>,
): { ok: true; chunk: Uint8Array } | { ok: false; reason: string } {
  if (payload.length < 16) {
    return { ok: false, reason: 'Malformed WebP ANMF chunk (< 16 bytes)' };
  }
  const frameHeader = payload.subarray(0, 16);
  const subChunks: Uint8Array[] = [];
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  let sawFrameBitstream = false;
  let offset = 16;

  while (offset < payload.length) {
    if (offset + 8 > payload.length) {
      return { ok: false, reason: 'Truncated sub-chunk inside WebP ANMF frame' };
    }
    const subId = readAscii(payload, offset, 4);
    const subSize = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + subSize;
    if (subSize === 0 || dataEnd > payload.length) {
      return { ok: false, reason: `Invalid sub-chunk ${subId} inside WebP ANMF` };
    }
    const paddedEnd = Math.min(dataStart + subSize + (subSize % 2), payload.length);

    if (ANMF_ALLOWED_SUBCHUNKS.has(subId)) {
      if (subId === 'VP8 ' || subId === 'VP8L') {
        sawFrameBitstream = true;
      }
      subChunks.push(makeEvenRiffChunk(subId, payload.subarray(dataStart, dataEnd)));
    } else {
      removedMarkers.add(`ANMF(${subId.trim()})`);
    }
    offset = paddedEnd;
  }

  if (!sawFrameBitstream) {
    return { ok: false, reason: 'WebP ANMF frame missing VP8/VP8L image data' };
  }

  let subTotal = 0;
  for (const s of subChunks) {
    subTotal += s.length;
  }
  const newPayload = new Uint8Array(16 + subTotal);
  newPayload.set(frameHeader, 0);
  let pos = 16;
  for (const s of subChunks) {
    newPayload.set(s, pos);
    pos += s.length;
  }
  return { ok: true, chunk: makeEvenRiffChunk('ANMF', newPayload) };
}

/**
 * Losslessly retains only allowlisted WebP chunks (and filters nested ANMF sub-chunks),
 * enforces RIFF payload bounds, updates VP8X flags, and discards trailing bytes.
 */
export function stripWebpMetadata(bytes: Uint8Array, options: CleanOptions): LosslessStripResult {
  if (bytes.length < 20 || readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WEBP') {
    return { ok: false, reason: 'Invalid WebP RIFF header' };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffSize = view.getUint32(4, true);
  if (riffSize < 12 || 8 + riffSize > bytes.length) {
    return { ok: false, reason: 'Truncated or invalid WebP RIFF size' };
  }
  const riffEnd = 8 + riffSize;

  const keptChunks: Uint8Array[] = [];
  const removedMarkers = new Set<string>();
  if (riffEnd < bytes.length) {
    removedMarkers.add('Trailing data after RIFF');
  }

  let keptIccProfile = false;
  let sawVp8x = false;
  let vp8xChunkIndex = -1;
  let sawImageBitstream = false;
  let sawAnim = false;
  let anmfCount = 0;

  let offset = 12;
  while (offset < riffEnd) {
    if (offset + 8 > riffEnd) {
      return { ok: false, reason: 'Truncated WebP chunk header' };
    }
    const id = readAscii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > riffEnd) {
      return { ok: false, reason: `Truncated WebP chunk ${id}` };
    }
    const paddedEnd = Math.min(dataStart + size + (size % 2), riffEnd);
    const payload = bytes.subarray(dataStart, dataEnd);

    if (id === 'VP8X') {
      if (offset !== 12 || sawVp8x || size !== 10) {
        return { ok: false, reason: 'Invalid WebP VP8X chunk position or size' };
      }
      sawVp8x = true;
      const vp8xPayload = new Uint8Array(10);
      vp8xPayload.set(payload, 0);
      // Clear reserved bits (0xC1), EXIF (0x08), XMP (0x04), and temporarily ICC (0x20)
      vp8xPayload[0] = (vp8xPayload[0] ?? 0) & ~(0xc1 | 0x08 | 0x04 | 0x20);
      vp8xPayload[1] = 0;
      vp8xPayload[2] = 0;
      vp8xPayload[3] = 0;
      vp8xChunkIndex = keptChunks.length;
      keptChunks.push(makeEvenRiffChunk('VP8X', vp8xPayload));
    } else if (id === 'VP8 ' || id === 'VP8L') {
      if (size === 0) {
        return { ok: false, reason: `Empty WebP bitstream chunk ${id}` };
      }
      sawImageBitstream = true;
      keptChunks.push(makeEvenRiffChunk(id, payload));
    } else if (id === 'ALPH') {
      if (!sawVp8x || size === 0) {
        return { ok: false, reason: 'Invalid WebP ALPH chunk without VP8X' };
      }
      keptChunks.push(makeEvenRiffChunk('ALPH', payload));
    } else if (id === 'ANIM') {
      if (!sawVp8x || size !== 6) {
        return { ok: false, reason: 'Invalid WebP ANIM chunk' };
      }
      sawAnim = true;
      keptChunks.push(makeEvenRiffChunk('ANIM', payload));
    } else if (id === 'ANMF') {
      if (!sawVp8x) {
        return { ok: false, reason: 'WebP ANMF chunk missing leading VP8X' };
      }
      const filtered = filterAnmfChunk(payload, removedMarkers);
      if (!filtered.ok) {
        return filtered;
      }
      anmfCount += 1;
      keptChunks.push(filtered.chunk);
    } else if (id === 'ICCP') {
      if (!sawVp8x) {
        return { ok: false, reason: 'WebP ICCP chunk missing leading VP8X' };
      }
      if (!options.stripIccProfile && size > 0 && isKnownStandardIccProfile(payload)) {
        keptIccProfile = true;
        keptChunks.push(makeEvenRiffChunk('ICCP', payload));
      } else {
        removedMarkers.add('ICCP');
      }
    } else {
      removedMarkers.add(id.trim() || 'UNKNOWN');
    }

    offset = paddedEnd;
  }

  const hasValidVisual = sawImageBitstream || (sawAnim && anmfCount > 0);
  if (!hasValidVisual) {
    return { ok: false, reason: 'WebP missing valid VP8/VP8L or animated ANMF bitstream' };
  }

  // Synchronize VP8X ICCP flag (bit 5 = 0x20) with whether ICCP chunk was actually retained
  if (vp8xChunkIndex >= 0) {
    const vp8xChunk = keptChunks[vp8xChunkIndex];
    if (vp8xChunk && keptIccProfile) {
      vp8xChunk[8] = (vp8xChunk[8] ?? 0) | 0x20;
    }
  }

  let bodyBytes = 0;
  for (const chunk of keptChunks) {
    bodyBytes += chunk.length;
  }

  const out = new Uint8Array(12 + bodyBytes);
  writeAscii(out, 0, 'RIFF');
  new DataView(out.buffer).setUint32(4, 4 + bodyBytes, true);
  writeAscii(out, 8, 'WEBP');
  let writePos = 12;
  for (const chunk of keptChunks) {
    out.set(chunk, writePos);
    writePos += chunk.length;
  }

  return {
    ok: true,
    data: out,
    removedMarkers: Array.from(removedMarkers),
    keptIccProfile,
  };
}
