import type { CleanOptions } from './types';

export type LosslessStripResult =
  | {
      readonly ok: true;
      readonly data: Uint8Array;
      readonly removedMarkers: readonly string[];
      readonly keptIccProfile: boolean;
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

function startsWithAscii(bytes: Uint8Array, start: number, text: string): boolean {
  if (start + text.length > bytes.length) {
    return false;
  }
  for (let i = 0; i < text.length; i++) {
    if (bytes[start + i] !== text.charCodeAt(i)) {
      return false;
    }
  }
  return true;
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
 * Losslessly strips metadata segments (APP1 EXIF/XMP, APP13 IPTC, COM, APP2 MPF, non-essential APPn,
 * and optionally APP2 ICC_PROFILE) from a JPEG without re-encoding image scan data.
 */
export function stripJpegMetadata(bytes: Uint8Array, options: CleanOptions): LosslessStripResult {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return { ok: false, reason: 'Invalid JPEG SOI header' };
  }

  const kept: Uint8Array[] = [new Uint8Array([0xff, 0xd8])];
  const removedMarkers: string[] = [];
  let keptIccProfile = false;
  let sawSos = false;
  let sawEoi = false;

  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      return { ok: false, reason: `Unexpected byte at offset ${offset} before marker` };
    }
    const markerStart = offset;
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) {
      return { ok: false, reason: 'Truncated JPEG marker' };
    }
    const marker = bytes[offset] ?? 0;
    offset += 1;

    // EOI
    if (marker === 0xd9) {
      kept.push(new Uint8Array([0xff, 0xd9]));
      sawEoi = true;
      break;
    }

    // Standalone markers (TEM or RST0..RST7)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      kept.push(bytes.subarray(markerStart, offset));
      continue;
    }

    if (offset + 2 > bytes.length) {
      return { ok: false, reason: 'Truncated JPEG segment length' };
    }
    const segLen = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
    if (segLen < 2 || offset + segLen > bytes.length) {
      return { ok: false, reason: `Invalid JPEG segment length ${segLen}` };
    }

    const segEnd = offset + segLen;
    const payload = bytes.subarray(offset + 2, segEnd);

    // SOS: copy header + entropy-coded scan stream until next unstuffed marker
    if (marker === 0xda) {
      sawSos = true;
      let scanPos = segEnd;
      let foundNextMarker = false;
      while (scanPos + 1 < bytes.length) {
        if (bytes[scanPos] === 0xff) {
          const nextByte = bytes[scanPos + 1] ?? 0;
          if (nextByte === 0x00 || (nextByte >= 0xd0 && nextByte <= 0xd7)) {
            scanPos += 2;
            continue;
          }
          if (nextByte === 0xff) {
            scanPos += 1;
            continue;
          }
          foundNextMarker = true;
          break;
        }
        scanPos += 1;
      }

      if (!foundNextMarker) {
        return { ok: false, reason: 'JPEG stream truncated before EOI' };
      }

      kept.push(bytes.subarray(markerStart, scanPos));
      offset = scanPos;
      continue;
    }

    // Classify metadata vs essential image structure segments
    let shouldStrip = false;
    let label = '';

    if (marker === 0xe1) {
      shouldStrip = true;
      if (startsWithAscii(payload, 0, 'Exif\x00\x00')) {
        label = 'APP1 (EXIF)';
      } else if (readAscii(payload, 0, 29).includes('ns.adobe.com/xap')) {
        label = 'APP1 (XMP)';
      } else {
        label = 'APP1';
      }
    } else if (marker === 0xed) {
      shouldStrip = true;
      label = 'APP13 (IPTC)';
    } else if (marker === 0xfe) {
      shouldStrip = true;
      label = 'COM';
    } else if (marker === 0xe2) {
      if (startsWithAscii(payload, 0, 'ICC_PROFILE\x00')) {
        if (options.stripIccProfile) {
          shouldStrip = true;
          label = 'APP2 (ICC)';
        } else {
          keptIccProfile = true;
        }
      } else if (startsWithAscii(payload, 0, 'MPF\x00')) {
        shouldStrip = true;
        label = 'APP2 (MPF)';
      } else {
        shouldStrip = true;
        label = 'APP2';
      }
    } else if (marker >= 0xe3 && marker <= 0xef && marker !== 0xee) {
      shouldStrip = true;
      label = `APP${marker - 0xe0}`;
    }

    if (shouldStrip) {
      removedMarkers.push(label);
    } else {
      kept.push(bytes.subarray(markerStart, segEnd));
    }

    offset = segEnd;
  }

  if (!sawSos || !sawEoi) {
    return { ok: false, reason: 'JPEG missing SOS or EOI marker' };
  }

  return {
    ok: true,
    data: concatChunks(kept),
    removedMarkers: Array.from(new Set(removedMarkers)),
    keptIccProfile,
  };
}
