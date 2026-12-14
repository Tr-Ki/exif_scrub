import { maskSensitivePreview, type SensitiveSuggestion } from './pii-patterns';

export interface RgbaImageInput {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

interface DetectedBarcodeLike {
  readonly rawValue?: string;
  readonly format?: string;
  readonly boundingBox?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

interface BarcodeDetectorConstructorLike {
  new (options?: { formats?: string[] }): {
    detect(image: unknown): Promise<readonly DetectedBarcodeLike[]>;
  };
}

function padAndClampRect(
  x: number,
  y: number,
  width: number,
  height: number,
  imgWidth: number,
  imgHeight: number,
): { x: number; y: number; width: number; height: number } {
  const pad = Math.max(8, Math.round(Math.max(width, height) * 0.08));
  const clampedX = Math.max(0, Math.floor(x - pad));
  const clampedY = Math.max(0, Math.floor(y - pad));
  const right = Math.min(imgWidth, Math.ceil(x + width + pad));
  const bottom = Math.min(imgHeight, Math.ceil(y + height + pad));
  return {
    x: clampedX,
    y: clampedY,
    width: Math.max(12, right - clampedX),
    height: Math.max(12, bottom - clampedY),
  };
}

function boxIoU(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): number {
  const interLeft = Math.max(a.x, b.x);
  const interTop = Math.max(a.y, b.y);
  const interRight = Math.min(a.x + a.width, b.x + b.width);
  const interBottom = Math.min(a.y + a.height, b.y + b.height);
  const interArea = Math.max(0, interRight - interLeft) * Math.max(0, interBottom - interTop);
  const unionArea = a.width * a.height + b.width * b.height - interArea;
  return unionArea > 0 ? interArea / unionArea : 0;
}

/**
 * Detects QR codes and 1D barcodes 100% locally:
 * 1) Uses browser native BarcodeDetector if supported (covers QR + EAN/Code128/Code39)
 * 2) Runs locally bundled jsQR fallback so QR codes always work cross-browser offline
 */
export async function detectQrAndBarcodes(
  rgba: RgbaImageInput,
  bitmapSource?: ImageBitmap | HTMLCanvasElement,
): Promise<SensitiveSuggestion[]> {
  const suggestions: SensitiveSuggestion[] = [];
  let seq = 1;

  const NativeDetector = (globalThis as { BarcodeDetector?: BarcodeDetectorConstructorLike }).BarcodeDetector;
  if (typeof NativeDetector === 'function') {
    try {
      const detector = new NativeDetector();
      const input =
        bitmapSource ??
        (typeof ImageData !== 'undefined' ? new ImageData(new Uint8ClampedArray(rgba.data), rgba.width, rgba.height) : rgba);
      const nativeHits = await detector.detect(input);
      for (const hit of nativeHits) {
        if (!hit.boundingBox || hit.boundingBox.width <= 0 || hit.boundingBox.height <= 0) {
          continue;
        }
        const rect = padAndClampRect(
          hit.boundingBox.x,
          hit.boundingBox.y,
          hit.boundingBox.width,
          hit.boundingBox.height,
          rgba.width,
          rgba.height,
        );
        const isQr = hit.format?.toLowerCase().includes('qr') ?? false;
        suggestions.push({
          id: `qr-native-${seq++}`,
          kind: 'qr-barcode',
          labelVi: isQr ? 'Mã QR (gợi ý cục bộ)' : `Mã vạch ${hit.format ?? ''} (gợi ý cục bộ)`.trim(),
          maskedPreview: hit.rawValue ? maskSensitivePreview(hit.rawValue) : 'QR/Barcode',
          ...rect,
        });
      }
    } catch {
      // Fall back cleanly to jsQR if native BarcodeDetector fails on the environment input
    }
  }

  try {
    const { default: jsQR } = await import('jsqr');
    const qrResult = jsQR(rgba.data, rgba.width, rgba.height, { inversionAttempts: 'attemptBoth' });
    if (qrResult) {
      const loc = qrResult.location;
      const xs = [loc.topLeftCorner.x, loc.topRightCorner.x, loc.bottomLeftCorner.x, loc.bottomRightCorner.x];
      const ys = [loc.topLeftCorner.y, loc.topRightCorner.y, loc.bottomLeftCorner.y, loc.bottomRightCorner.y];
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const maxX = Math.max(...xs);
      const maxY = Math.max(...ys);

      const rect = padAndClampRect(minX, minY, maxX - minX, maxY - minY, rgba.width, rgba.height);
      const alreadyMatched = suggestions.some((existing) => boxIoU(existing, rect) > 0.35);
      if (!alreadyMatched) {
        suggestions.push({
          id: `qr-jsqr-${seq++}`,
          kind: 'qr-barcode',
          labelVi: 'Mã QR (gợi ý cục bộ)',
          maskedPreview: qrResult.data ? maskSensitivePreview(qrResult.data) : 'Mã QR',
          ...rect,
        });
      }
    }
  } catch {
    // Return any native detector hits without crashing
  }

  return suggestions;
}
