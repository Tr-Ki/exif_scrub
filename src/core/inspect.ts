import exifr from 'exifr';
import type { ExposureItem, GpsLocationInfo, ImageFormat, InspectResult } from './types';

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

export interface WebpExtractedChunks {
  readonly exifTiff?: Uint8Array;
  readonly xmpXml?: string;
  readonly hasIcc: boolean;
  readonly rawMarkers: readonly string[];
}

export function extractWebpMetadataChunks(bytes: Uint8Array): WebpExtractedChunks {
  const rawMarkers = new Set<string>();
  let exifTiff: Uint8Array | undefined;
  let xmpXml: string | undefined;
  let hasIcc = false;

  if (bytes.length < 12 || readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WEBP') {
    return { hasIcc, rawMarkers: [] };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffSize = view.getUint32(4, true);
  const riffEnd = Math.min(bytes.length, riffSize >= 4 ? 8 + riffSize : bytes.length);

  let offset = 12;
  while (offset + 8 <= riffEnd) {
    const id = readAscii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > riffEnd) {
      break;
    }
    const payload = bytes.subarray(dataStart, dataEnd);
    if (id === 'EXIF') {
      rawMarkers.add('EXIF');
      // Never overwrite an already-extracted non-empty EXIF chunk with an empty one
      if (!exifTiff || exifTiff.length < 8) {
        exifTiff = startsWithAscii(payload, 0, 'Exif\x00\x00') ? payload.subarray(6) : payload;
      }
    } else if (id === 'XMP ') {
      rawMarkers.add('XMP');
      if (!xmpXml) {
        xmpXml = new TextDecoder('utf-8', { fatal: false }).decode(payload);
      }
    } else if (id === 'ICCP') {
      rawMarkers.add('ICCP');
      hasIcc = true;
    } else if (id === 'ANMF' && size >= 16) {
      let subPos = 16;
      const subView = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      while (subPos + 8 <= payload.length) {
        const subId = readAscii(payload, subPos, 4);
        const subSize = subView.getUint32(subPos + 4, true);
        if (subPos + 8 + subSize > payload.length) {
          break;
        }
        if (subId !== 'ALPH' && subId !== 'VP8 ' && subId !== 'VP8L') {
          rawMarkers.add(`ANMF(${subId.trim()})`);
        }
        subPos += 8 + subSize + (subSize % 2);
      }
    } else if (id !== 'VP8X' && id !== 'VP8 ' && id !== 'VP8L' && id !== 'ALPH' && id !== 'ANIM') {
      rawMarkers.add(id.trim() || 'UNKNOWN');
    }
    offset = dataEnd + (size % 2);
  }

  return { exifTiff, xmpXml, hasIcc, rawMarkers: Array.from(rawMarkers) };
}

export interface BinaryMarkerScan {
  readonly markers: readonly string[];
  readonly hasIcc: boolean;
  readonly hasComment: boolean;
  readonly hasMpf: boolean;
  readonly hasXmpOrIptc: boolean;
}

export function scanBinaryMetadataMarkers(bytes: Uint8Array, format: ImageFormat): BinaryMarkerScan {
  const markers = new Set<string>();
  let hasIcc = false;
  let hasComment = false;
  let hasMpf = false;
  let hasXmpOrIptc = false;

  if (format === 'jpeg') {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      return { markers: [], hasIcc, hasComment, hasMpf, hasXmpOrIptc };
    }
    let offset = 2;
    while (offset + 1 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        break;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) {
        offset += 1;
      }
      if (offset >= bytes.length) {
        break;
      }
      const marker = bytes[offset] ?? 0;
      offset += 1;
      if (marker === 0xd9 || marker === 0xda) {
        break;
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > bytes.length) {
        break;
      }
      const segLen = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
      if (segLen < 2 || offset + segLen > bytes.length) {
        break;
      }
      const payload = bytes.subarray(offset + 2, offset + segLen);
      if (marker === 0xe1) {
        if (startsWithAscii(payload, 0, 'Exif\x00\x00')) {
          markers.add('APP1 (EXIF)');
        } else if (readAscii(payload, 0, 29).includes('ns.adobe.com/xap')) {
          markers.add('APP1 (XMP)');
          hasXmpOrIptc = true;
        } else {
          markers.add('APP1');
        }
      } else if (marker === 0xe2) {
        if (startsWithAscii(payload, 0, 'ICC_PROFILE\x00')) {
          markers.add('APP2 (ICC)');
          hasIcc = true;
        } else if (startsWithAscii(payload, 0, 'MPF\x00')) {
          markers.add('APP2 (MPF)');
          hasMpf = true;
        } else {
          markers.add('APP2');
        }
      } else if (marker === 0xeb) {
        markers.add('APP11 (JUMBF/C2PA)');
        hasXmpOrIptc = true;
      } else if (marker === 0xed) {
        markers.add('APP13 (IPTC)');
        hasXmpOrIptc = true;
      } else if (marker === 0xfe) {
        markers.add('COM');
        hasComment = true;
      } else if (marker >= 0xe3 && marker <= 0xef && marker !== 0xee) {
        markers.add(`APP${marker - 0xe0}`);
      }
      offset += segLen;
    }
  } else if (format === 'png') {
    if (bytes.length < 8) {
      return { markers: [], hasIcc, hasComment, hasMpf, hasXmpOrIptc };
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset, false);
      const type = readAscii(bytes, offset + 4, 4);
      const next = offset + 12 + length;
      if (next > bytes.length) {
        break;
      }
      if (type === 'eXIf' || type === 'tEXt' || type === 'iTXt' || type === 'zTXt' || type === 'tIME') {
        markers.add(type);
        if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') {
          hasComment = true;
        }
      } else if (type === 'iCCP') {
        markers.add('iCCP');
        hasIcc = true;
      }
      if (type === 'IEND') {
        break;
      }
      offset = next;
    }
  } else if (format === 'webp') {
    const webp = extractWebpMetadataChunks(bytes);
    for (const m of webp.rawMarkers) {
      markers.add(m);
    }
    hasIcc = webp.hasIcc;
    if (webp.xmpXml) {
      hasXmpOrIptc = true;
    }
  }

  return {
    markers: Array.from(markers),
    hasIcc,
    hasComment,
    hasMpf,
    hasXmpOrIptc,
  };
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().replace('T', ' ').slice(0, 19);
  }
  return undefined;
}

function formatGpsText(lat: number, lon: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(6)}° ${latDir}, ${Math.abs(lon).toFixed(6)}° ${lonDir}`;
}

const RISK_ORDER: Record<ExposureItem['risk'], number> = {
  high: 0,
  medium: 1,
  low: 2,
};

/**
 * Parses metadata locally via exifr + raw container scan and builds a Vietnamese privacy exposure report.
 */
export async function inspectImageMetadata(bytes: Uint8Array, format: ImageFormat): Promise<InspectResult> {
  const scan = scanBinaryMetadataMarkers(bytes, format);
  let parsed: Record<string, unknown> | undefined;
  let orientation = 1;
  let thumbBytes: Uint8Array | undefined;
  let webpXmpXml: string | undefined;

  if (format === 'webp') {
    const webpChunks = extractWebpMetadataChunks(bytes);
    webpXmpXml = webpChunks.xmpXml;
    if (webpChunks.exifTiff && webpChunks.exifTiff.length >= 8) {
      try {
        parsed = (await exifr.parse(webpChunks.exifTiff, {
          tiff: true,
          exif: true,
          gps: true,
          translateValues: false,
        })) as Record<string, unknown> | undefined;
        if (typeof parsed?.Orientation === 'number' && parsed.Orientation >= 1 && parsed.Orientation <= 8) {
          orientation = parsed.Orientation;
        }
      } catch {
        parsed = undefined;
      }
    }
  } else {
    // Isolate exifr.parse, orientation, and thumbnail so corrupt XMP/IPTC never skips orientation detection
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
      parsed = undefined;
    }

    try {
      const parsedOrientation = await exifr.orientation(bytes);
      if (typeof parsedOrientation === 'number' && parsedOrientation >= 1 && parsedOrientation <= 8) {
        orientation = parsedOrientation;
      }
    } catch {
      orientation = 1;
    }

    if (format === 'jpeg') {
      try {
        const thumb = await exifr.thumbnail(bytes);
        if (thumb && thumb.byteLength > 0) {
          thumbBytes = thumb;
        }
      } catch {
        thumbBytes = undefined;
      }
    }
  }

  const items: ExposureItem[] = [];
  let gpsFieldCount = 0;
  let deviceFieldCount = 0;
  let gpsInfo: GpsLocationInfo | undefined;

  if (
    parsed &&
    typeof parsed.latitude === 'number' &&
    typeof parsed.longitude === 'number' &&
    Number.isFinite(parsed.latitude) &&
    Number.isFinite(parsed.longitude) &&
    Math.abs(parsed.latitude) <= 90 &&
    Math.abs(parsed.longitude) <= 180
  ) {
    gpsFieldCount += 1;
    const rawHPosErr = parsed.GPSHPositioningError;
    const hasExifError = typeof rawHPosErr === 'number' && Number.isFinite(rawHPosErr) && rawHPosErr > 0;
    const accuracyMeters = hasExifError ? Math.max(1, Math.min(10_000, Math.round(rawHPosErr))) : 15;
    gpsInfo = {
      latitude: parsed.latitude,
      longitude: parsed.longitude,
      accuracyMeters,
      accuracySource: hasExifError ? 'exif' : 'estimated',
    };
    items.push({
      id: 'gps',
      category: 'gps',
      risk: 'high',
      labelVi: 'Vị trí GPS',
      valueText: formatGpsText(parsed.latitude, parsed.longitude),
      explanationVi:
        'Tọa độ chính xác nơi chụp ảnh. Người lạ có thể tra ra địa chỉ nhà riêng, trường học hoặc nơi làm việc.',
    });
  }

  if (thumbBytes || scan.hasMpf) {
    items.push({
      id: 'thumbnail',
      category: 'thumbnail',
      risk: 'high',
      labelVi: 'Ảnh thu nhỏ (Thumbnail) nhúng trong EXIF',
      valueText: thumbBytes
        ? `Có bản xem trước nhúng (${thumbBytes.byteLength} bytes)`
        : 'Phát hiện khung hình phụ MPF nhúng trong JPEG',
      explanationVi:
        'Thumbnail nhúng đôi khi vẫn giữ bản ảnh gốc trước khi cắt hoặc che vùng nhạy cảm. ExifScrub luôn xóa bỏ hoàn toàn.',
    });
  }

  const serial =
    asNonEmptyString(parsed?.SerialNumber) ??
    asNonEmptyString(parsed?.BodySerialNumber) ??
    asNonEmptyString(parsed?.CameraSerialNumber) ??
    asNonEmptyString(parsed?.InternalSerialNumber) ??
    asNonEmptyString(parsed?.LensSerialNumber);

  if (serial) {
    deviceFieldCount += 1;
    items.push({
      id: 'serial',
      category: 'serial',
      risk: 'high',
      labelVi: 'Số sê-ri thiết bị / ống kính',
      valueText: serial,
      explanationVi:
        'Mã định danh duy nhất của máy ảnh hoặc ống kính, có thể dùng để liên kết nhiều bức ảnh khác nhau về cùng một chủ sở hữu.',
    });
  }

  const make = asNonEmptyString(parsed?.Make);
  const model = asNonEmptyString(parsed?.Model);
  if (make || model) {
    deviceFieldCount += 1;
    const combined = [make, model].filter(Boolean).join(' ');
    items.push({
      id: 'device',
      category: 'device',
      risk: 'medium',
      labelVi: 'Thiết bị chụp (Hãng / Model)',
      valueText: combined,
      explanationVi: 'Cho biết chính xác điện thoại hoặc máy ảnh bạn sử dụng, hỗ trợ lập hồ sơ thiết bị.',
    });
  }

  const author =
    asNonEmptyString(parsed?.Artist) ??
    asNonEmptyString(parsed?.Creator) ??
    asNonEmptyString(parsed?.Byline) ??
    asNonEmptyString(parsed?.Copyright);
  if (author) {
    items.push({
      id: 'author',
      category: 'author',
      risk: 'medium',
      labelVi: 'Tên tác giả / Bản quyền',
      valueText: author,
      explanationVi: 'Tên cá nhân hoặc tài khoản được máy ảnh hoặc phần mềm tự động gắn vào tệp ảnh.',
    });
  }

  const captureTime =
    asNonEmptyString(parsed?.DateTimeOriginal) ??
    asNonEmptyString(parsed?.CreateDate) ??
    asNonEmptyString(parsed?.ModifyDate) ??
    asNonEmptyString(parsed?.DateTime);
  if (captureTime) {
    items.push({
      id: 'timestamp',
      category: 'timestamp',
      risk: 'medium',
      labelVi: 'Thời gian chụp',
      valueText: captureTime,
      explanationVi: 'Tiết lộ ngày giờ chính xác bức ảnh được chụp, giúp suy luận lịch trình sinh hoạt của bạn.',
    });
  }

  const software = asNonEmptyString(parsed?.Software) ?? asNonEmptyString(parsed?.CreatorTool);
  if (software) {
    items.push({
      id: 'software',
      category: 'software',
      risk: 'low',
      labelVi: 'Phần mềm / Phiên bản hệ điều hành',
      valueText: software,
      explanationVi: 'Cho biết phiên bản iOS, Android hoặc ứng dụng chỉnh sửa ảnh đã xử lý bức ảnh này.',
    });
  }

  if (scan.hasXmpOrIptc || Boolean(webpXmpXml)) {
    items.push({
      id: 'xmp-iptc',
      category: 'xmp-iptc',
      risk: 'medium',
      labelVi: 'Dữ liệu XMP / IPTC nhúng',
      valueText: 'Phát hiện gói metadata XMP hoặc IPTC',
      explanationVi: 'Có thể chứa lịch sử chỉnh sửa, từ khóa, tên người dùng hoặc thông tin tác giả từ phần mềm đồ họa.',
    });
  }

  if (scan.hasComment) {
    items.push({
      id: 'comment',
      category: 'comment',
      risk: 'low',
      labelVi: 'Ghi chú / Chữ ký văn bản nhúng',
      valueText: 'Phát hiện dữ liệu văn bản (COM / PNG tEXt / iTXt / zTXt)',
      explanationVi: 'Các trường văn bản ẩn trong tệp ảnh có thể chứa tên phần mềm xuất ảnh hoặc ghi chú ngoài ý muốn.',
    });
  }

  if (scan.hasIcc) {
    items.push({
      id: 'icc-profile',
      category: 'icc-profile',
      risk: 'low',
      labelVi: 'Hồ sơ màu ICC',
      valueText: 'Có nhúng hồ sơ màu (ví dụ Display P3 / sRGB)',
      explanationVi:
        'Giúp hiển thị màu sắc chính xác trên màn hình dải màu rộng, nhưng đôi khi tiết lộ cấu hình màn hình/thiết bị. Bạn có thể chọn giữ hoặc xóa.',
    });
  }

  items.sort((a, b) => RISK_ORDER[a.risk] - RISK_ORDER[b.risk]);

  return {
    format,
    items,
    orientation,
    hasEmbeddedThumbnail: Boolean(thumbBytes) || scan.hasMpf,
    embeddedThumbnailBytes: thumbBytes,
    hasIccProfile: scan.hasIcc,
    gps: gpsInfo,
    gpsFieldCount,
    deviceFieldCount,
    totalFieldCount: items.length,
    rawMarkersFound: scan.markers,
  };
}
