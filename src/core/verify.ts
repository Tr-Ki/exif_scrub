import exifr from 'exifr';
import { extractWebpMetadataChunks } from './inspect';
import { computePngCrc32 } from './png';
import type { VerificationResult } from './types';

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  for (let i = 0; i < len && start + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[start + i] ?? 0);
  }
  return out;
}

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

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const ALLOWED_PNG_AUDIT: Readonly<Record<string, (len: number) => boolean>> = {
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

function isJpegSof(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  );
}

/**
 * Independent fail-closed container audit: validates structure, full scan/EOI/IEND/RIFF bounds,
 * and rejects any non-allowlisted marker/chunk, trailing data, or nested ANMF metadata.
 */
function auditCleanJpeg(bytes: Uint8Array, allowIcc: boolean): string[] {
  const findings: string[] = [];
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return ['INVALID_JPEG_HEADER'];
  }
  let sawSof = false;
  let sawSos = false;
  let sawEoi = false;
  let offset = 2;

  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      findings.push('CORRUPT_JPEG_STREAM');
      break;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) {
      findings.push('TRUNCATED_JPEG_MARKER');
      break;
    }
    const marker = bytes[offset] ?? 0;
    offset += 1;

    if (marker === 0xd9) {
      sawEoi = true;
      if (offset < bytes.length) {
        findings.push('Trailing data after EOI');
      }
      break;
    }
    if (marker === 0xd8 || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      findings.push(`Disallowed marker 0x${marker.toString(16).toUpperCase()}`);
      break;
    }
    if (offset + 2 > bytes.length) {
      findings.push('TRUNCATED_JPEG_SEGMENT');
      break;
    }
    const segLen = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
    if (segLen < 2 || offset + segLen > bytes.length) {
      findings.push('INVALID_JPEG_SEGMENT_LEN');
      break;
    }
    const segEnd = offset + segLen;
    const payload = bytes.subarray(offset + 2, segEnd);

    if (marker === 0xda) {
      sawSos = true;
      let scanPos = segEnd;
      let foundNext = false;
      while (scanPos + 1 < bytes.length) {
        if (bytes[scanPos] === 0xff) {
          const ffStart = scanPos;
          let ffRun = scanPos + 1;
          while (ffRun < bytes.length && bytes[ffRun] === 0xff) {
            ffRun += 1;
          }
          if (ffRun >= bytes.length) {
            break;
          }
          const nb = bytes[ffRun] ?? 0;
          if (ffRun === ffStart + 1 && (nb === 0x00 || nb === 0x01 || (nb >= 0xd0 && nb <= 0xd7))) {
            scanPos = ffRun + 1;
            continue;
          }
          offset = ffStart;
          foundNext = true;
          break;
        }
        scanPos += 1;
      }
      if (!foundNext) {
        findings.push('TRUNCATED_JPEG_SCAN');
        break;
      }
      continue;
    }

    if (isJpegSof(marker)) {
      sawSof = true;
    } else if (marker === 0xe0) {
      const validJfif =
        payload.length === 14 && startsWithAscii(payload, 0, 'JFIF\x00') && payload[12] === 0 && payload[13] === 0;
      if (!validJfif) {
        findings.push('APP0 (non-sanitized JFIF)');
      }
    } else if (marker === 0xee) {
      const validAdobe = payload.length === 12 && startsWithAscii(payload, 0, 'Adobe') && (payload[11] ?? 99) <= 2;
      if (!validAdobe) {
        findings.push('APP14 (non-Adobe)');
      }
    } else if (marker === 0xe2) {
      if (!allowIcc || !startsWithAscii(payload, 0, 'ICC_PROFILE\x00')) {
        findings.push(startsWithAscii(payload, 0, 'MPF\x00') ? 'APP2 (MPF)' : 'APP2');
      }
    } else if (
      marker !== 0xc4 &&
      marker !== 0xcc &&
      marker !== 0xdb &&
      marker !== 0xdc &&
      marker !== 0xdd &&
      marker !== 0xde &&
      marker !== 0xdf
    ) {
      findings.push(
        marker === 0xeb
          ? 'APP11 (JUMBF/C2PA)'
          : marker === 0xfe
            ? 'COM'
            : `APP/Marker 0x${marker.toString(16).toUpperCase()}`,
      );
    }

    offset = segEnd;
  }

  if (!sawSof || !sawSos || !sawEoi) {
    findings.push('INCOMPLETE_JPEG_STRUCTURE');
  }
  return findings;
}

function auditCleanPng(bytes: Uint8Array, allowIcc: boolean): string[] {
  const findings: string[] = [];
  if (bytes.length < 33) {
    return ['INVALID_PNG_HEADER'];
  }
  for (let i = 0; i < PNG_SIG.length; i++) {
    if (bytes[i] !== PNG_SIG[i]) {
      return ['INVALID_PNG_SIGNATURE'];
    }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;
  let offset = 8;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = readAscii(bytes, offset + 4, 4);
    const totalLen = 12 + length;
    if (length > 0x7fffffff || offset + totalLen > bytes.length) {
      findings.push(`TRUNCATED_PNG_CHUNK(${type})`);
      break;
    }
    const expectedCrc = view.getUint32(offset + 8 + length, false);
    const actualCrc = computePngCrc32(bytes.subarray(offset + 4, offset + 8 + length));
    if (expectedCrc !== actualCrc) {
      findings.push(`INVALID_PNG_CRC(${type})`);
    }
    const validator = ALLOWED_PNG_AUDIT[type];
    if (validator) {
      if (!validator(length)) {
        findings.push(`MALFORMED_PNG_CHUNK(${type})`);
      }
      if (type === 'IHDR') {
        if (offset !== 8 || sawIhdr) {
          findings.push('MISPLACED_OR_DUPLICATE_IHDR');
        }
        sawIhdr = true;
      } else if (type === 'IDAT') {
        sawIdat = true;
      }
    } else if (type === 'iCCP' && allowIcc) {
      // Allowed when user keeps ICC
    } else {
      findings.push(type);
    }

    offset += totalLen;
    if (type === 'IEND') {
      sawIend = true;
      if (offset < bytes.length) {
        findings.push('Trailing data after IEND');
      }
      break;
    }
  }

  if (!sawIhdr || !sawIdat || !sawIend) {
    findings.push('INCOMPLETE_PNG_STRUCTURE');
  }
  return findings;
}

function auditCleanWebp(bytes: Uint8Array, allowIcc: boolean): string[] {
  const findings: string[] = [];
  if (bytes.length < 20 || readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WEBP') {
    return ['INVALID_WEBP_HEADER'];
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffSize = view.getUint32(4, true);
  if (riffSize < 12 || 8 + riffSize > bytes.length) {
    return ['TRUNCATED_WEBP_RIFF'];
  }
  const riffEnd = 8 + riffSize;
  if (riffEnd < bytes.length) {
    findings.push('Trailing data after RIFF');
  }

  let sawBitstream = false;
  let sawAnim = false;
  let anmfCount = 0;
  let sawIccp = false;
  let vp8xFlags: number | null = null;
  let offset = 12;

  while (offset < riffEnd) {
    if (offset + 8 > riffEnd) {
      findings.push('TRUNCATED_WEBP_CHUNK');
      break;
    }
    const id = readAscii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > riffEnd) {
      findings.push(`TRUNCATED_WEBP_CHUNK(${id})`);
      break;
    }

    if (id === 'VP8X') {
      if (offset !== 12 || size !== 10 || vp8xFlags !== null) {
        findings.push('INVALID_VP8X');
      } else {
        vp8xFlags = bytes[dataStart] ?? 0;
        if ((vp8xFlags & (0xc1 | 0x08 | 0x04)) !== 0) {
          findings.push('VP8X_METADATA_OR_RESERVED_FLAGS_SET');
        }
      }
    } else if (id === 'VP8 ' || id === 'VP8L') {
      sawBitstream = true;
    } else if (id === 'ALPH') {
      // Allowed extended alpha chunk
    } else if (id === 'ANIM') {
      if (size !== 6) {
        findings.push('INVALID_ANIM');
      }
      sawAnim = true;
    } else if (id === 'ANMF') {
      if (size < 16) {
        findings.push('INVALID_ANMF');
      } else {
        anmfCount += 1;
        let subPos = dataStart + 16;
        while (subPos < dataEnd) {
          if (subPos + 8 > dataEnd) {
            findings.push('TRUNCATED_ANMF_SUBCHUNK');
            break;
          }
          const subId = readAscii(bytes, subPos, 4);
          const subSize = view.getUint32(subPos + 4, true);
          if (subPos + 8 + subSize > dataEnd) {
            findings.push(`TRUNCATED_ANMF_SUBCHUNK(${subId})`);
            break;
          }
          if (subId !== 'ALPH' && subId !== 'VP8 ' && subId !== 'VP8L') {
            findings.push(`ANMF(${subId.trim()})`);
          }
          subPos += 8 + subSize + (subSize % 2);
        }
      }
    } else if (id === 'ICCP' && allowIcc) {
      sawIccp = true;
    } else {
      findings.push(id.trim() || 'UNKNOWN');
    }

    offset = Math.min(dataStart + size + (size % 2), riffEnd);
  }

  if (vp8xFlags !== null && (vp8xFlags & 0x20) !== 0 && !sawIccp) {
    findings.push('VP8X_ICC_FLAG_MISMATCH');
  }
  if (!sawBitstream && !(sawAnim && anmfCount > 0)) {
    findings.push('MISSING_WEBP_BITSTREAM');
  }
  return findings;
}

const GPS_KEY_RE = /^gps|latitude|longitude/i;
const DEVICE_KEY_RE = /^(Make|Model|.*SerialNumber|LensModel|LensMake)$/i;
const PNG_IHDR_DISPLAY_KEYS = new Set([
  'ImageWidth',
  'ImageHeight',
  'BitDepth',
  'ColorType',
  'Compression',
  'Filter',
  'Interlace',
  'RenderingIntent',
]);

/**
 * Independently audits cleaned output bytes via strict allowlist container inspection + exifr
 * so non-allowlisted segments/chunks, trailing data, thumbnails, or leftover tags never pass.
 */
export async function verifyCleanImage(
  bytes: Uint8Array,
  format: 'jpeg' | 'png' | 'webp',
  allowIccMarker: boolean,
): Promise<VerificationResult> {
  const structuralFindings =
    format === 'jpeg'
      ? auditCleanJpeg(bytes, allowIccMarker)
      : format === 'png'
        ? auditCleanPng(bytes, allowIccMarker)
        : auditCleanWebp(bytes, allowIccMarker);

  let gpsFieldCount = 0;
  let deviceFieldCount = 0;
  let otherFieldCount = 0;
  let hasThumbnail = structuralFindings.some((f) => f.includes('MPF') || f.includes('JFIF'));

  let parsed: Record<string, unknown> | undefined;
  if (format === 'webp') {
    const webpChunks = extractWebpMetadataChunks(bytes);
    if (webpChunks.xmpXml) {
      otherFieldCount += 1;
    }
    if (webpChunks.exifTiff && webpChunks.exifTiff.length >= 8) {
      try {
        parsed = (await exifr.parse(webpChunks.exifTiff, {
          tiff: true,
          exif: true,
          gps: true,
          translateValues: false,
        })) as Record<string, unknown> | undefined;
      } catch {
        otherFieldCount += 1;
      }
    }
  } else {
    try {
      parsed = (await exifr.parse(bytes, {
        tiff: true,
        exif: true,
        gps: true,
        xmp: true,
        iptc: true,
        icc: false,
        translateValues: false,
      })) as Record<string, unknown> | undefined;
    } catch {
      // Expected on clean PNG/JPEG with zero EXIF/XMP blocks; structural audit above proves container validity
      parsed = undefined;
    }

    if (format === 'jpeg') {
      try {
        const thumb = await exifr.thumbnail(bytes);
        if (thumb && thumb.byteLength > 0) {
          hasThumbnail = true;
        }
      } catch {
        // Expected when no EXIF thumbnail remains
      }
    }
  }

  if (parsed) {
    for (const [key, val] of Object.entries(parsed)) {
      if (val === undefined || val === null || val === '' || key === 'errors') {
        continue;
      }
      if (format === 'png' && PNG_IHDR_DISPLAY_KEYS.has(key)) {
        continue;
      }
      if (format === 'png' && allowIccMarker && key === 'ProfileName') {
        continue;
      }
      if (GPS_KEY_RE.test(key)) {
        gpsFieldCount += 1;
      } else if (DEVICE_KEY_RE.test(key)) {
        deviceFieldCount += 1;
      } else {
        otherFieldCount += 1;
      }
    }
  }

  const remainingMarkers = Array.from(new Set(structuralFindings));
  const verified =
    gpsFieldCount === 0 &&
    deviceFieldCount === 0 &&
    otherFieldCount === 0 &&
    !hasThumbnail &&
    remainingMarkers.length === 0;

  const summaryVi = verified
    ? 'Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng'
    : `Xác minh thất bại: ${gpsFieldCount} GPS, ${deviceFieldCount} thiết bị, ${otherFieldCount} trường khác, ${remainingMarkers.length} lỗi/khối không hợp lệ (${remainingMarkers.join(', ')})`;

  return {
    verified,
    gpsFieldCount,
    deviceFieldCount,
    hasThumbnail,
    remainingMarkers,
    summaryVi,
  };
}
