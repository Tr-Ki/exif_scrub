import { applyRedactionsToRgba } from './redact';
import type { PixelEncodeAdapter, PixelRedactRegion } from './types';

export const MAX_PIXEL_DIMENSION = 16384;
export const MAX_TOTAL_PIXELS = 100_000_000;

export class PixelAdapterError extends Error {
  readonly code: 'PIXEL_DIMENSIONS_EXCEEDED' | 'CANVAS_UNAVAILABLE' | 'CORRUPT_HEADER';

  constructor(code: 'PIXEL_DIMENSIONS_EXCEEDED' | 'CANVAS_UNAVAILABLE' | 'CORRUPT_HEADER', message: string) {
    super(message);
    this.code = code;
  }
}

export function assertPixelBounds(width: number, height: number): void {
  if (
    width <= 0 ||
    height <= 0 ||
    width > MAX_PIXEL_DIMENSION ||
    height > MAX_PIXEL_DIMENSION ||
    width * height > MAX_TOTAL_PIXELS
  ) {
    throw new PixelAdapterError(
      'PIXEL_DIMENSIONS_EXCEEDED',
      `Image dimensions ${width}x${height} exceed safe memory limit`,
    );
  }
}

export function readJpegSofDimensions(
  bytes: Uint8Array,
): { readonly width: number; readonly height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      return null;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    const marker = bytes[offset] ?? 0;
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) {
      return null;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > bytes.length) {
      return null;
    }
    const segLen = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
    if (segLen < 2 || offset + segLen > bytes.length) {
      return null;
    }
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && segLen >= 7) {
      const height = ((bytes[offset + 3] ?? 0) << 8) | (bytes[offset + 4] ?? 0);
      const width = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0);
      return { width, height };
    }
    offset += segLen;
  }
  return null;
}

function readPngHeaderDimensions(bytes: Uint8Array): { readonly width: number; readonly height: number } | null {
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  ) {
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }
  return null;
}

function readWebpHeaderDimensions(bytes: Uint8Array): { readonly width: number; readonly height: number } | null {
  if (bytes.length < 30) {
    return null;
  }
  // VP8X extended chunk
  if (bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x58) {
    const w = 1 + ((bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16));
    const h = 1 + ((bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16));
    return { width: w, height: h };
  }
  // VP8 lossy bitstream keyframe header: bytes[20..22] == 9D 01 2A
  if (
    bytes[12] === 0x56 &&
    bytes[13] === 0x50 &&
    bytes[14] === 0x38 &&
    bytes[15] === 0x20 &&
    bytes[23] === 0x9d &&
    bytes[24] === 0x01 &&
    bytes[25] === 0x2a
  ) {
    const rawW = (bytes[26] ?? 0) | ((bytes[27] ?? 0) << 8);
    const rawH = (bytes[28] ?? 0) | ((bytes[29] ?? 0) << 8);
    return { width: rawW & 0x3fff, height: rawH & 0x3fff };
  }
  // VP8L lossless bitstream signature 0x2f at byte 20
  if (
    bytes[12] === 0x56 &&
    bytes[13] === 0x50 &&
    bytes[14] === 0x38 &&
    bytes[15] === 0x4c &&
    bytes[20] === 0x2f
  ) {
    const b1 = bytes[21] ?? 0;
    const b2 = bytes[22] ?? 0;
    const b3 = bytes[23] ?? 0;
    const b4 = bytes[24] ?? 0;
    const bits = (b1 | (b2 << 8) | (b3 << 16) | (b4 << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

function assertHeaderBoundsBeforeDecode(bytes: Uint8Array, mime: string): void {
  const dims =
    mime === 'image/jpeg'
      ? readJpegSofDimensions(bytes)
      : mime === 'image/png'
        ? readPngHeaderDimensions(bytes)
        : mime === 'image/webp'
          ? readWebpHeaderDimensions(bytes)
          : null;
  if (dims) {
    assertPixelBounds(dims.width, dims.height);
  }
}

export function getOrientedDimensions(
  width: number,
  height: number,
  orientation: number,
): { readonly width: number; readonly height: number } {
  if (orientation >= 5 && orientation <= 8) {
    return { width: height, height: width };
  }
  return { width, height };
}

export function applyExifOrientationTransform(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  orientation: number,
): void {
  switch (orientation) {
    case 2:
      ctx.transform(-1, 0, 0, 1, width, 0);
      break;
    case 3:
      ctx.transform(-1, 0, 0, -1, width, height);
      break;
    case 4:
      ctx.transform(1, 0, 0, -1, 0, height);
      break;
    case 5:
      ctx.transform(0, 1, 1, 0, 0, 0);
      break;
    case 6:
      ctx.transform(0, 1, -1, 0, height, 0);
      break;
    case 7:
      ctx.transform(0, -1, -1, 0, height, width);
      break;
    case 8:
      ctx.transform(0, -1, 1, 0, 0, width);
      break;
    default:
      break;
  }
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new PixelAdapterError('CANVAS_UNAVAILABLE', 'FileReader did not return ArrayBuffer'));
      }
    };
    reader.onerror = () => {
      reject(new PixelAdapterError('CANVAS_UNAVAILABLE', 'FileReader failed to read blob'));
    };
    reader.readAsArrayBuffer(blob);
  });
}

async function encodeCanvas(
  canvas: OffscreenCanvas | HTMLCanvasElement,
  mime: 'image/jpeg' | 'image/png',
  quality: number,
): Promise<Uint8Array> {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    const blob = await canvas.convertToBlob({ type: mime, quality });
    return await blobToUint8Array(blob);
  }
  if (typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement) {
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => {
        resolve(b);
      }, mime, quality);
    });
    if (!blob) {
      throw new PixelAdapterError('CANVAS_UNAVAILABLE', 'Canvas failed to encode image blob');
    }
    return await blobToUint8Array(blob);
  }
  throw new PixelAdapterError('CANVAS_UNAVAILABLE', 'No supported canvas encoder available');
}

function createCanvasAndContext(
  width: number,
  height: number,
): {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
} {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      return { canvas, ctx };
    }
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      return { canvas, ctx };
    }
  }
  throw new PixelAdapterError('CANVAS_UNAVAILABLE', 'Neither OffscreenCanvas nor HTMLCanvasElement 2D is available');
}

async function decodeAutoOrientedBitmap(bytes: Uint8Array, mime: string): Promise<ImageBitmap> {
  if (typeof createImageBitmap !== 'function') {
    throw new PixelAdapterError('CANVAS_UNAVAILABLE', 'createImageBitmap is not available in this environment');
  }
  const copy = new Uint8Array(bytes);
  const blob = new Blob([copy], { type: mime });
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    return await createImageBitmap(blob);
  }
}

function disposeCanvas(canvas: OffscreenCanvas | HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

function createOrientedCanvas(
  bitmap: ImageBitmap,
  coded: { readonly width: number; readonly height: number } | null,
  orientation: number,
): {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  width: number;
  height: number;
} {
  assertPixelBounds(bitmap.width, bitmap.height);
  const browserDidNotRotate =
    coded !== null &&
    orientation >= 5 &&
    orientation <= 8 &&
    coded.width !== coded.height &&
    bitmap.width === coded.width &&
    bitmap.height === coded.height;

  if (browserDidNotRotate) {
    const target = getOrientedDimensions(bitmap.width, bitmap.height, orientation);
    assertPixelBounds(target.width, target.height);
    const created = createCanvasAndContext(target.width, target.height);
    applyExifOrientationTransform(created.ctx, bitmap.width, bitmap.height, orientation);
    created.ctx.drawImage(bitmap, 0, 0);
    return { ...created, width: target.width, height: target.height };
  }

  const created = createCanvasAndContext(bitmap.width, bitmap.height);
  created.ctx.drawImage(bitmap, 0, 0);
  return { ...created, width: bitmap.width, height: bitmap.height };
}

export function createBrowserPixelAdapter(): PixelEncodeAdapter {
  return {
    async bakeOrientationToJpeg(bytes: Uint8Array, orientation: number): Promise<Uint8Array> {
      assertHeaderBoundsBeforeDecode(bytes, 'image/jpeg');
      const coded = readJpegSofDimensions(bytes);
      const bitmap = await decodeAutoOrientedBitmap(bytes, 'image/jpeg');
      let canvas: OffscreenCanvas | HTMLCanvasElement | undefined;
      try {
        const oriented = createOrientedCanvas(bitmap, coded, orientation);
        canvas = oriented.canvas;
        return await encodeCanvas(canvas, 'image/jpeg', 0.95);
      } finally {
        bitmap.close();
        if (canvas) {
          disposeCanvas(canvas);
        }
      }
    },

    async encodeRgbaToJpeg(rgba: Uint8ClampedArray, width: number, height: number): Promise<Uint8Array> {
      assertPixelBounds(width, height);
      const { canvas, ctx } = createCanvasAndContext(width, height);
      try {
        const safeRgba = new Uint8ClampedArray(rgba);
        const imageData = new ImageData(safeRgba, width, height);
        ctx.putImageData(imageData, 0, 0);
        return await encodeCanvas(canvas, 'image/jpeg', 0.95);
      } finally {
        disposeCanvas(canvas);
      }
    },

    async reencodeFallback(
      bytes: Uint8Array,
      sourceMime: string,
    ): Promise<{ data: Uint8Array; mime: 'image/jpeg' | 'image/png' }> {
      assertHeaderBoundsBeforeDecode(bytes, sourceMime);
      const bitmap = await decodeAutoOrientedBitmap(bytes, sourceMime);
      let canvas: OffscreenCanvas | HTMLCanvasElement | undefined;
      try {
        assertPixelBounds(bitmap.width, bitmap.height);
        const created = createCanvasAndContext(bitmap.width, bitmap.height);
        canvas = created.canvas;
        created.ctx.drawImage(bitmap, 0, 0);
        // Preserve alpha transparency for both PNG and WebP fallbacks
        const outMime = sourceMime === 'image/png' || sourceMime === 'image/webp' ? 'image/png' : 'image/jpeg';
        const data = await encodeCanvas(created.canvas, outMime, 0.95);
        return { data, mime: outMime };
      } finally {
        bitmap.close();
        if (canvas) {
          disposeCanvas(canvas);
        }
      }
    },

    async redactImageToBuffer(
      bytes: Uint8Array,
      sourceMime: string,
      regions: readonly PixelRedactRegion[],
      orientation = 1,
    ): Promise<{ data: Uint8Array; mime: 'image/jpeg' | 'image/png' }> {
      assertHeaderBoundsBeforeDecode(bytes, sourceMime);
      const coded = sourceMime === 'image/jpeg' ? readJpegSofDimensions(bytes) : null;
      const bitmap = await decodeAutoOrientedBitmap(bytes, sourceMime);
      let canvas: OffscreenCanvas | HTMLCanvasElement | undefined;
      try {
        const oriented = createOrientedCanvas(bitmap, coded, orientation);
        canvas = oriented.canvas;
        // Reset transform before getImageData/putImageData so redaction operates in device-pixel canvas space
        if (typeof oriented.ctx.setTransform === 'function') {
          oriented.ctx.setTransform(1, 0, 0, 1, 0, 0);
        }
        const imageData = oriented.ctx.getImageData(0, 0, oriented.width, oriented.height);
        applyRedactionsToRgba(imageData.data, oriented.width, oriented.height, regions);
        oriented.ctx.putImageData(imageData, 0, 0);
        const outMime = sourceMime === 'image/png' || sourceMime === 'image/webp' ? 'image/png' : 'image/jpeg';
        const data = await encodeCanvas(canvas, outMime, 0.95);
        return { data, mime: outMime };
      } finally {
        bitmap.close();
        if (canvas) {
          disposeCanvas(canvas);
        }
      }
    },
  };
}
