import exifr from 'exifr';
import { extractWebpMetadataChunks, scanBinaryMetadataMarkers } from './inspect';
import type { VerificationResult } from './types';

const SENSITIVE_DEVICE_KEYS = [
  'Make',
  'Model',
  'SerialNumber',
  'BodySerialNumber',
  'CameraSerialNumber',
  'InternalSerialNumber',
  'LensSerialNumber',
  'LensModel',
] as const;

const SENSITIVE_OTHER_KEYS = [
  'Artist',
  'Creator',
  'Copyright',
  'Software',
  'CreatorTool',
  'DateTimeOriginal',
  'CreateDate',
  'ModifyDate',
] as const;

/**
 * Re-reads cleaned output bytes independently with exifr and raw binary container inspection
 * to prove sensitive metadata and embedded thumbnails have been eliminated.
 */
export async function verifyCleanImage(
  bytes: Uint8Array,
  format: 'jpeg' | 'png' | 'webp',
  allowIccMarker: boolean,
): Promise<VerificationResult> {
  const scan = scanBinaryMetadataMarkers(bytes, format);
  const disallowedMarkers = scan.markers.filter((marker) => {
    if (allowIccMarker && (marker === 'APP2 (ICC)' || marker === 'iCCP' || marker === 'ICCP')) {
      return false;
    }
    return true;
  });

  let gpsFieldCount = 0;
  let deviceFieldCount = 0;
  let otherFieldCount = 0;
  let hasThumbnail = scan.hasMpf;

  try {
    let parsed: Record<string, unknown> | undefined;
    if (format === 'webp') {
      const webpChunks = extractWebpMetadataChunks(bytes);
      if (webpChunks.exifTiff && webpChunks.exifTiff.length >= 8) {
        parsed = (await exifr.parse(webpChunks.exifTiff, {
          tiff: true,
          exif: true,
          gps: true,
          translateValues: false,
        })) as Record<string, unknown> | undefined;
      }
      if (webpChunks.xmpXml) {
        otherFieldCount += 1;
      }
    } else {
      parsed = (await exifr.parse(bytes, {
        tiff: true,
        exif: true,
        gps: true,
        xmp: true,
        iptc: true,
        icc: false,
        translateValues: false,
      })) as Record<string, unknown> | undefined;
      if (format === 'jpeg') {
        const thumb = await exifr.thumbnail(bytes);
        if (thumb && thumb.byteLength > 0) {
          hasThumbnail = true;
        }
      }
    }

    if (parsed) {
      if (typeof parsed.latitude === 'number' || typeof parsed.longitude === 'number') {
        gpsFieldCount += 1;
      }
      for (const key of SENSITIVE_DEVICE_KEYS) {
        if (parsed[key] !== undefined && parsed[key] !== null && parsed[key] !== '') {
          deviceFieldCount += 1;
        }
      }
      for (const key of SENSITIVE_OTHER_KEYS) {
        if (parsed[key] !== undefined && parsed[key] !== null && parsed[key] !== '') {
          otherFieldCount += 1;
        }
      }
    }
  } catch {
    // Expected when no EXIF/XMP segments remain.
  }

  const verified =
    gpsFieldCount === 0 &&
    deviceFieldCount === 0 &&
    otherFieldCount === 0 &&
    !hasThumbnail &&
    disallowedMarkers.length === 0;

  const summaryVi = verified
    ? 'Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng'
    : `Cảnh báo xác minh: còn ${gpsFieldCount} GPS, ${deviceFieldCount} thiết bị, ${disallowedMarkers.length} khối metadata`;

  return {
    verified,
    gpsFieldCount,
    deviceFieldCount,
    hasThumbnail,
    remainingMarkers: disallowedMarkers,
    summaryVi,
  };
}
