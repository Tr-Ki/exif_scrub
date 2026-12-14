import { createRandomFilename } from './filename';
import { formatToExtension, formatToMime } from './format';
import { inspectImageMetadata } from './inspect';
import { stripJpegMetadata } from './jpeg';
import { PixelAdapterError } from './orientation';
import { stripPngMetadata } from './png';
import type { CleanOptions, CleanOutcome, PixelEncodeAdapter, PixelRedactRegion } from './types';
import { verifyCleanImage } from './verify';

export type RedactionRegion = PixelRedactRegion;

const MIN_PIXELATE_BLOCK_SIZE = 16;

/**
 * Permanently applies destructive pixel redaction directly onto RGBA pixel data.
 * Only solid blackout (#000000) and large-block pixelation (>= 16px blocks) are supported;
 * Gaussian blur is intentionally excluded because blur kernels can be partially inverted.
 */
export function applyRedactionsToRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  regions: readonly RedactionRegion[],
): void {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return;
  }

  for (const region of regions) {
    const x0 = Math.max(0, Math.floor(region.x));
    const y0 = Math.max(0, Math.floor(region.y));
    const x1 = Math.min(width, Math.ceil(region.x + region.width));
    const y1 = Math.min(height, Math.ceil(region.y + region.height));
    const boxW = x1 - x0;
    const boxH = y1 - y0;
    if (boxW <= 0 || boxH <= 0) {
      continue;
    }

    if (region.mode === 'blackout') {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = (y * width + x) * 4;
          rgba[idx] = 0;
          rgba[idx + 1] = 0;
          rgba[idx + 2] = 0;
          rgba[idx + 3] = 255;
        }
      }
      continue;
    }

    // Large-block pixelate: block size at least 16px; absorb remainder so every cell is >= min(dim, blockSize)
    const blockSize = Math.max(MIN_PIXELATE_BLOCK_SIZE, Math.round(Math.min(boxW, boxH) / 4));
    const cols = Math.max(1, Math.floor(boxW / blockSize));
    const rows = Math.max(1, Math.floor(boxH / blockSize));

    for (let r = 0; r < rows; r++) {
      const by = y0 + Math.round((r * boxH) / rows);
      const cellYEnd = y0 + Math.round(((r + 1) * boxH) / rows);
      for (let c = 0; c < cols; c++) {
        const bx = x0 + Math.round((c * boxW) / cols);
        const cellXEnd = x0 + Math.round(((c + 1) * boxW) / cols);
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let sumWeight = 0;

        for (let y = by; y < cellYEnd; y++) {
          for (let x = bx; x < cellXEnd; x++) {
            const idx = (y * width + x) * 4;
            const alpha = rgba[idx + 3] ?? 255;
            const weight = alpha / 255;
            sumR += (rgba[idx] ?? 0) * weight;
            sumG += (rgba[idx + 1] ?? 0) * weight;
            sumB += (rgba[idx + 2] ?? 0) * weight;
            sumWeight += weight;
          }
        }

        // Alpha-weighted average + force opaque alpha=255 so transparent PNG shapes/strokes never leak via alpha channel
        const avgR = sumWeight > 0 ? Math.round(sumR / sumWeight) : 0;
        const avgG = sumWeight > 0 ? Math.round(sumG / sumWeight) : 0;
        const avgB = sumWeight > 0 ? Math.round(sumB / sumWeight) : 0;

        for (let y = by; y < cellYEnd; y++) {
          for (let x = bx; x < cellXEnd; x++) {
            const idx = (y * width + x) * 4;
            rgba[idx] = avgR;
            rgba[idx + 1] = avgG;
            rgba[idx + 2] = avgB;
            rgba[idx + 3] = 255;
          }
        }
      }
    }
  }
}

/**
 * Enforces mandatory privacy pipeline order:
 * 1. Bake redaction boxes permanently into image pixels (re-encode)
 * 2. Strip ALL metadata including any browser-emitted chunks and EXIF thumbnails
 * 3. Independently verify clean output (fail-closed)
 * 4. Generate randomized output filename
 */
export async function redactAndCleanImage(
  sourceBytes: Uint8Array,
  sourceFormat: 'jpeg' | 'png' | 'webp',
  regions: readonly RedactionRegion[],
  _options: CleanOptions,
  adapter: PixelEncodeAdapter,
): Promise<CleanOutcome> {
  if (regions.length === 0) {
    return {
      ok: false,
      code: 'CORRUPT_HEADER',
      detail: 'Chưa có vùng che nào được chọn để áp dụng',
    };
  }
  if (!adapter.redactImageToBuffer) {
    return {
      ok: false,
      code: 'CANVAS_UNAVAILABLE',
      detail: 'Thiếu bộ vẽ canvas để ghi đè điểm ảnh đã che',
    };
  }

  try {
    const beforeInspect = await inspectImageMetadata(sourceBytes, sourceFormat);
    const encoded = await adapter.redactImageToBuffer(
      sourceBytes,
      formatToMime(sourceFormat),
      regions,
      beforeInspect.orientation,
    );
    const outFormat: 'jpeg' | 'png' = encoded.mime === 'image/png' ? 'png' : 'jpeg';

    // Always strip browser-generated ICC profiles on re-encoded redacted images regardless of user option
    const stripped =
      outFormat === 'png'
        ? stripPngMetadata(encoded.data, { stripIccProfile: true })
        : stripJpegMetadata(encoded.data, { stripIccProfile: true });

    if (!stripped.ok) {
      return { ok: false, code: 'CORRUPT_HEADER', detail: stripped.reason };
    }

    const verification = await verifyCleanImage(stripped.data, outFormat, stripped.keptIccProfile);
    if (!verification.verified) {
      return { ok: false, code: 'VERIFICATION_FAILED', detail: verification.summaryVi };
    }

    return {
      ok: true,
      inputFormat: sourceFormat,
      outputFormat: outFormat,
      outputMime: outFormat === 'png' ? 'image/png' : 'image/jpeg',
      data: stripped.data,
      randomName: createRandomFilename(formatToExtension(outFormat)),
      beforeInspect,
      stripReport: {
        removedMarkers: Array.from(new Set([...beforeInspect.rawMarkersFound, ...stripped.removedMarkers])),
        keptIccProfile: stripped.keptIccProfile,
        reencoded: true,
        reencodeReason: 'redaction',
        redacted: true,
      },
      verification,
    };
  } catch (err) {
    if (err instanceof PixelAdapterError) {
      return { ok: false, code: err.code, detail: err.message };
    }
    const detail = err instanceof Error ? err.message : 'Không thể áp dụng che vùng nhạy cảm';
    return { ok: false, code: 'CORRUPT_HEADER', detail };
  }
}
