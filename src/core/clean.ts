import { createRandomFilename } from './filename';
import { detectImageFormat, formatToExtension, formatToMime } from './format';
import { convertHeicToJpeg } from './heic';
import { inspectImageMetadata } from './inspect';
import { stripJpegMetadata } from './jpeg';
import { isImagePdfPolyglot, POLYGLOT_REJECT_DETAIL } from './pdf-detect';
import { LARGE_FILE_WARN_BYTES, MAX_FILE_BYTES } from './limits';
import { PixelAdapterError } from './orientation';
import { stripPngMetadata } from './png';
import type { CleanOptions, CleanOutcome, PixelEncodeAdapter, ReencodeReason } from './types';
import { verifyCleanImage } from './verify';
import { stripWebpMetadata } from './webp';

export { LARGE_FILE_WARN_BYTES, MAX_FILE_BYTES };

function mapErrorToOutcome(err: unknown): CleanOutcome {
  if (err instanceof PixelAdapterError) {
    return { ok: false, code: err.code, detail: err.message };
  }
  const message = err instanceof Error ? err.message : 'Unknown processing error';
  return { ok: false, code: 'CORRUPT_HEADER', detail: message };
}

/**
 * Runs the full ExifScrub privacy pipeline on an image buffer:
 * 1. Magic-byte sniffing + size guardrails
 * 2. Metadata exposure inspection
 * 3. Format-appropriate allowlist cleaning (HEIC decode -> JPEG strip, Orientation bake -> JPEG strip,
 *    lossless binary allowlist strip for JPEG/PNG/WebP, or explicit canvas fallback)
 * 4. Fail-closed independent post-clean verification & randomized filename generation
 */
export async function cleanImageBuffer(
  bytes: Uint8Array,
  options: CleanOptions,
  adapter?: PixelEncodeAdapter,
): Promise<CleanOutcome> {
  if (bytes.length === 0) {
    return { ok: false, code: 'CORRUPT_HEADER', detail: 'Tệp rỗng (0 bytes)' };
  }
  if (bytes.length > MAX_FILE_BYTES) {
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      detail: `Kích thước tệp (${Math.round(bytes.length / (1024 * 1024))} MB) vượt giới hạn an toàn 100 MB`,
    };
  }

  if (isImagePdfPolyglot(bytes)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_FORMAT',
      detail: POLYGLOT_REJECT_DETAIL,
    };
  }

  const inputFormat = detectImageFormat(bytes);
  if (!inputFormat) {
    return {
      ok: false,
      code: 'UNSUPPORTED_FORMAT',
      detail: 'Định dạng không được hỗ trợ hoặc phần đầu tệp bị hỏng (chỉ hỗ trợ JPEG, PNG, WebP, HEIC/HEIF)',
    };
  }

  try {
    const beforeInspect = await inspectImageMetadata(bytes, inputFormat);

    let cleanedData: Uint8Array;
    let outputFormat: 'jpeg' | 'png' | 'webp';
    let removedMarkers: readonly string[] = [];
    let keptIccProfile = false;
    let reencoded = false;
    let reencodeReason: ReencodeReason = 'none';

    if (inputFormat === 'heic') {
      if (!adapter) {
        return { ok: false, code: 'CANVAS_UNAVAILABLE', detail: 'Thiếu bộ giải mã pixel để chuyển đổi HEIC' };
      }
      const jpegBytes = await convertHeicToJpeg(bytes, adapter);
      const stripped = stripJpegMetadata(jpegBytes, options);
      if (!stripped.ok) {
        return { ok: false, code: 'HEIC_DECODE_FAILED', detail: stripped.reason };
      }
      cleanedData = stripped.data;
      outputFormat = 'jpeg';
      removedMarkers = Array.from(new Set([...beforeInspect.rawMarkersFound, ...stripped.removedMarkers]));
      keptIccProfile = stripped.keptIccProfile;
      reencoded = true;
      reencodeReason = 'heic-convert';
    } else if (inputFormat === 'jpeg' && beforeInspect.orientation > 1) {
      if (!adapter) {
        return {
          ok: false,
          code: 'CANVAS_UNAVAILABLE',
          detail: 'Thiếu bộ vẽ canvas để xoay ảnh có Orientation lệch trước khi xóa EXIF',
        };
      }
      const bakedJpeg = await adapter.bakeOrientationToJpeg(bytes, beforeInspect.orientation);
      const stripped = stripJpegMetadata(bakedJpeg, options);
      if (!stripped.ok) {
        return { ok: false, code: 'CORRUPT_HEADER', detail: stripped.reason };
      }
      cleanedData = stripped.data;
      outputFormat = 'jpeg';
      removedMarkers = Array.from(new Set([...beforeInspect.rawMarkersFound, ...stripped.removedMarkers]));
      keptIccProfile = stripped.keptIccProfile;
      reencoded = true;
      reencodeReason = 'orientation-bake';
    } else {
      const stripResult =
        inputFormat === 'jpeg'
          ? stripJpegMetadata(bytes, options)
          : inputFormat === 'png'
            ? stripPngMetadata(bytes, options)
            : stripWebpMetadata(bytes, options);

      if (stripResult.ok) {
        cleanedData = stripResult.data;
        outputFormat = inputFormat;
        removedMarkers = stripResult.removedMarkers;
        keptIccProfile = stripResult.keptIccProfile;
      } else if (adapter) {
        // Malformed container fallback: re-encode pixels via canvas and strip any browser headers
        const fallback = await adapter.reencodeFallback(bytes, formatToMime(inputFormat));
        const fallbackFormat = fallback.mime === 'image/png' ? 'png' : 'jpeg';
        const fallbackStripped =
          fallbackFormat === 'png'
            ? stripPngMetadata(fallback.data, { stripIccProfile: true })
            : stripJpegMetadata(fallback.data, { stripIccProfile: true });
        if (!fallbackStripped.ok) {
          return { ok: false, code: 'CORRUPT_HEADER', detail: stripResult.reason };
        }
        cleanedData = fallbackStripped.data;
        outputFormat = fallbackFormat;
        removedMarkers = Array.from(new Set([...beforeInspect.rawMarkersFound, ...fallbackStripped.removedMarkers]));
        keptIccProfile = false;
        reencoded = true;
        reencodeReason = 'canvas-fallback';
      } else {
        return { ok: false, code: 'CORRUPT_HEADER', detail: stripResult.reason };
      }
    }

    const verification = await verifyCleanImage(cleanedData, outputFormat, keptIccProfile);
    if (!verification.verified) {
      return {
        ok: false,
        code: 'VERIFICATION_FAILED',
        detail: verification.summaryVi,
      };
    }

    const outputMime = outputFormat === 'jpeg' ? 'image/jpeg' : outputFormat === 'png' ? 'image/png' : 'image/webp';
    const randomName = createRandomFilename(formatToExtension(outputFormat));

    return {
      ok: true,
      inputFormat,
      outputFormat,
      outputMime,
      data: cleanedData,
      randomName,
      beforeInspect,
      stripReport: {
        removedMarkers,
        keptIccProfile,
        reencoded,
        reencodeReason,
      },
      verification,
    };
  } catch (err) {
    return mapErrorToOutcome(err);
  }
}
