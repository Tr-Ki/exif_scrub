import type { LosslessStripResult } from './jpeg';
import type { CleanOptions } from './types';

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

const IMAGE_CHUNKS = new Set(['VP8 ', 'VP8L', 'ANIM']);

/**
 * Losslessly removes EXIF, XMP, and optionally ICCP chunks from a WebP RIFF container,
 * updates VP8X feature flags, and recalculates the RIFF payload length.
 */
export function stripWebpMetadata(bytes: Uint8Array, options: CleanOptions): LosslessStripResult {
  if (bytes.length < 20 || readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WEBP') {
    return { ok: false, reason: 'Invalid WebP RIFF header' };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const keptChunks: Uint8Array[] = [];
  const removedMarkers: string[] = [];
  let keptIccProfile = false;
  let sawImageBitstream = false;

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = readAscii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const paddedSize = size + (size % 2);
    const chunkEnd = offset + 8 + paddedSize;
    if (offset + 8 + size > bytes.length) {
      return { ok: false, reason: `Truncated WebP chunk ${id}` };
    }
    const sliceEnd = Math.min(chunkEnd, bytes.length);

    if (IMAGE_CHUNKS.has(id)) {
      sawImageBitstream = true;
    }

    if (id === 'EXIF') {
      removedMarkers.push('EXIF');
    } else if (id === 'XMP ') {
      removedMarkers.push('XMP');
    } else if (id === 'ICCP' && options.stripIccProfile) {
      removedMarkers.push('ICCP');
    } else if (id === 'VP8X' && size >= 10) {
      // Copy VP8X chunk and clear EXIF (bit 3 = 0x08), XMP (bit 2 = 0x04), and optionally ICCP (bit 5 = 0x20)
      const vp8xCopy = new Uint8Array(8 + paddedSize);
      vp8xCopy.set(bytes.subarray(offset, sliceEnd), 0);
      let flags = vp8xCopy[8] ?? 0;
      flags &= ~0x08; // clear EXIF bit
      flags &= ~0x04; // clear XMP bit
      if (options.stripIccProfile) {
        flags &= ~0x20; // clear ICCP bit
      }
      vp8xCopy[8] = flags;
      keptChunks.push(vp8xCopy);
    } else {
      if (id === 'ICCP') {
        keptIccProfile = true;
      }
      if (size % 2 === 1 && offset + 8 + size === bytes.length) {
        // Normalize unpadded odd trailing chunk to padded RIFF chunk
        const normalized = new Uint8Array(8 + paddedSize);
        normalized.set(bytes.subarray(offset, bytes.length), 0);
        keptChunks.push(normalized);
      } else {
        keptChunks.push(bytes.subarray(offset, sliceEnd));
      }
    }

    offset = sliceEnd;
  }

  if (!sawImageBitstream) {
    return { ok: false, reason: 'WebP missing VP8/VP8L/ANIM image bitstream' };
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
    removedMarkers: Array.from(new Set(removedMarkers)),
    keptIccProfile,
  };
}
