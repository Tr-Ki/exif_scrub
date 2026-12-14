import { isKnownStandardIccProfile } from './icc';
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

/**
 * Why allowlist instead of denylist:
 * JPEG permits vendor/proprietary metadata in APP3-APP12 (e.g. APP11 JUMBF/C2PA), APP15,
 * reserved markers (JPG0-JPG13), JFIF/JFXX embedded thumbnails inside APP0, and secondary
 * MPF/UltraHDR gain-map JPEGs appended after EOI. A denylist fails open whenever a new marker
 * appears. An allowlist fails closed: only segments strictly needed to decode pixels and color
 * (plus validated ICC_PROFILE when the user opts to keep ICC) are preserved.
 */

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

function isSofMarker(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  );
}

function validateStructuralMarkerLength(marker: number, payload: Uint8Array, segLen: number): boolean {
  if (isSofMarker(marker)) {
    const components = payload[5] ?? 0;
    return segLen >= 8 && components >= 1 && segLen === 8 + 3 * components;
  }
  if (marker === 0xdd || marker === 0xdc) {
    // DRI / DNL
    return segLen === 4;
  }
  if (marker === 0xdf) {
    // EXP
    return segLen === 3;
  }
  if (marker === 0xde) {
    // DHP
    return segLen >= 8;
  }
  // DQT (0xDB), DHT (0xC4), DAC (0xCC)
  return segLen > 2;
}

function isValidIccSegment(payload: Uint8Array): boolean {
  if (payload.length < 14 || !startsWithAscii(payload, 0, 'ICC_PROFILE\x00')) {
    return false;
  }
  const seq = payload[12] ?? 0;
  const total = payload[13] ?? 0;
  if (seq < 1 || total < 1 || seq > total) {
    return false;
  }
  if (seq === 1 && payload.length >= 54 && !startsWithAscii(payload, 50, 'acsp')) {
    return false;
  }
  return true;
}

function isStandardSingleChunkIcc(payload: Uint8Array): boolean {
  if (!isValidIccSegment(payload)) {
    return false;
  }
  const seq = payload[12] ?? 0;
  const total = payload[13] ?? 0;
  // Multi-chunk ICC profiles cannot be validated per-chunk alone; require single-chunk standard sRGB / Display P3
  if (total !== 1 || seq !== 1) {
    return false;
  }
  return isKnownStandardIccProfile(payload.subarray(14));
}

function classifyDroppedMarker(marker: number, payload: Uint8Array): string {
  if (marker === 0xe1) {
    if (startsWithAscii(payload, 0, 'Exif\x00\x00')) {
      return 'APP1 (EXIF)';
    }
    if (readAscii(payload, 0, 29).includes('ns.adobe.com/xap')) {
      return 'APP1 (XMP)';
    }
    return 'APP1';
  }
  if (marker === 0xe2) {
    if (startsWithAscii(payload, 0, 'ICC_PROFILE\x00')) {
      return 'APP2 (ICC)';
    }
    if (startsWithAscii(payload, 0, 'MPF\x00')) {
      return 'APP2 (MPF)';
    }
    return 'APP2';
  }
  if (marker === 0xeb) {
    return 'APP11 (JUMBF/C2PA)';
  }
  if (marker === 0xed) {
    return 'APP13 (IPTC)';
  }
  if (marker === 0xfe) {
    return 'COM';
  }
  if (marker >= 0xe0 && marker <= 0xef) {
    return `APP${marker - 0xe0}`;
  }
  return `Marker 0x${marker.toString(16).toUpperCase().padStart(2, '0')}`;
}

/**
 * Losslessly strips non-allowlisted segments from a JPEG without re-encoding image scan data.
 */
export function stripJpegMetadata(bytes: Uint8Array, options: CleanOptions): LosslessStripResult {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return { ok: false, reason: 'Invalid JPEG SOI header' };
  }

  const kept: Uint8Array[] = [new Uint8Array([0xff, 0xd8])];
  const removedMarkers = new Set<string>();
  let keptIccProfile = false;
  let keptJfif = false;
  let keptAdobe = false;
  let sawSof = false;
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

    // EOI: terminate immediately and drop all trailing bytes (MPF/gain maps/appended EXIF)
    if (marker === 0xd9) {
      kept.push(new Uint8Array([0xff, 0xd9]));
      sawEoi = true;
      if (offset < bytes.length) {
        removedMarkers.add('Trailing data after EOI');
      }
      break;
    }

    // Duplicate SOI or stuffed zero outside scan is malformed
    if (marker === 0xd8 || marker === 0x00) {
      return { ok: false, reason: `Invalid marker 0xFF 0x${marker.toString(16).toUpperCase()} outside scan` };
    }

    // RST0..RST7 must only appear inside SOS scan data
    if (marker >= 0xd0 && marker <= 0xd7) {
      return { ok: false, reason: 'Unexpected JPEG restart marker outside SOS scan' };
    }

    // TEM (0x01) is 0-length; drop without misreading 2 length bytes
    if (marker === 0x01) {
      removedMarkers.add('TEM');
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

    // SOS: require SOF first, validate SOS header length (6 + 2*Ns), copy scan stream until next marker
    if (marker === 0xda) {
      const ns = payload[0] ?? 0;
      if (!sawSof || segLen < 6 || ns < 1 || ns > 4 || segLen !== 6 + 2 * ns) {
        return { ok: false, reason: 'Invalid or premature JPEG SOS segment' };
      }
      sawSos = true;

      let scanPos = segEnd;
      let nextMarkerStart = -1;
      while (scanPos + 1 < bytes.length) {
        if (bytes[scanPos] === 0xff) {
          const ffStart = scanPos;
          let ffRun = scanPos + 1;
          while (ffRun < bytes.length && bytes[ffRun] === 0xff) {
            ffRun += 1;
          }
          if (ffRun >= bytes.length) {
            return { ok: false, reason: 'JPEG stream truncated at marker fill inside scan' };
          }
          const nextByte = bytes[ffRun] ?? 0;
          if (
            ffRun === ffStart + 1 &&
            (nextByte === 0x00 || nextByte === 0x01 || (nextByte >= 0xd0 && nextByte <= 0xd7))
          ) {
            scanPos = ffRun + 1;
            continue;
          }
          nextMarkerStart = ffStart;
          break;
        }
        scanPos += 1;
      }

      if (nextMarkerStart < 0) {
        return { ok: false, reason: 'JPEG stream truncated before EOI' };
      }

      // Slice cleanly at nextMarkerStart so stray 0xFF fill bytes are not leaked into kept SOS bytes
      kept.push(bytes.subarray(markerStart, nextMarkerStart));
      offset = nextMarkerStart;
      continue;
    }

    // Essential decode structure allowlist
    if (
      isSofMarker(marker) ||
      marker === 0xc4 ||
      marker === 0xcc ||
      marker === 0xdb ||
      marker === 0xdc ||
      marker === 0xdd ||
      marker === 0xde ||
      marker === 0xdf
    ) {
      if (!validateStructuralMarkerLength(marker, payload, segLen)) {
        return { ok: false, reason: `Malformed JPEG structural marker 0x${marker.toString(16).toUpperCase()}` };
      }
      if (isSofMarker(marker)) {
        sawSof = true;
      }
      kept.push(bytes.subarray(markerStart, segEnd));
      offset = segEnd;
      continue;
    }

    // Sanitized APP0 JFIF allowlist (strips embedded RGB thumbnails & trailing padding)
    if (marker === 0xe0) {
      if (!keptJfif && payload.length >= 14 && startsWithAscii(payload, 0, 'JFIF\x00')) {
        keptJfif = true;
        if (payload.length === 14 && payload[12] === 0 && payload[13] === 0) {
          kept.push(bytes.subarray(markerStart, segEnd));
        } else {
          const cleanApp0 = new Uint8Array(18);
          cleanApp0[0] = 0xff;
          cleanApp0[1] = 0xe0;
          cleanApp0[2] = 0x00;
          cleanApp0[3] = 0x10; // length 16 = 2-byte len + 14-byte JFIF payload
          cleanApp0.set(payload.subarray(0, 12), 4);
          cleanApp0[16] = 0x00; // Xthumbnail = 0
          cleanApp0[17] = 0x00; // Ythumbnail = 0
          kept.push(cleanApp0);
          removedMarkers.add('APP0 (JFIF thumbnail/padding)');
        }
      } else {
        removedMarkers.add('APP0 (JFXX/other)');
      }
      offset = segEnd;
      continue;
    }

    // Validated APP14 Adobe allowlist (per Adobe Tech Note #5116: 12-byte payload starting with 5-byte 'Adobe')
    if (marker === 0xee) {
      const colorTransform = payload[11] ?? 255;
      if (!keptAdobe && payload.length === 12 && startsWithAscii(payload, 0, 'Adobe') && colorTransform <= 2) {
        keptAdobe = true;
        kept.push(bytes.subarray(markerStart, segEnd));
      } else {
        removedMarkers.add('APP14 (non-Adobe)');
      }
      offset = segEnd;
      continue;
    }

    // Conditional APP2 ICC_PROFILE\0 allowlist (only standard sRGB/Display P3 when user opts to keep ICC)
    if (marker === 0xe2 && !options.stripIccProfile && isValidIccSegment(payload)) {
      if (isStandardSingleChunkIcc(payload)) {
        keptIccProfile = true;
        kept.push(bytes.subarray(markerStart, segEnd));
      } else {
        removedMarkers.add('APP2 (ICC custom/non-standard)');
      }
      offset = segEnd;
      continue;
    }

    // Everything else (APP1, APP2 MPF/other, APP3..APP13 incl. APP11 JUMBF/C2PA, APP15, COM, reserved) is dropped
    removedMarkers.add(classifyDroppedMarker(marker, payload));
    offset = segEnd;
  }

  if (!sawSof || !sawSos || !sawEoi) {
    return { ok: false, reason: 'JPEG missing SOF, SOS, or EOI marker' };
  }

  return {
    ok: true,
    data: concatChunks(kept),
    removedMarkers: Array.from(removedMarkers),
    keptIccProfile,
  };
}
