import { assertPixelBounds, PixelAdapterError } from './orientation';
import type { PixelEncodeAdapter } from './types';

export interface HeicDecodeResult {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

/**
 * Decodes HEIC/HEIF locally using the bundled WASM build of libheif-js (zero network fetches)
 * and encodes the primary image frame to clean JPEG bytes.
 */
export async function convertHeicToJpeg(bytes: Uint8Array, adapter: PixelEncodeAdapter): Promise<Uint8Array> {
  const libheifModule = await import('libheif-js/wasm-bundle.js');
  const libheif = libheifModule.default;
  const decoder = new libheif.HeifDecoder();
  const images = decoder.decode(bytes);
  const primary = images[0];

  if (!primary) {
    throw new PixelAdapterError('CORRUPT_HEADER', 'HEIC container has no decodable image frames');
  }

  try {
    const width = primary.get_width();
    const height = primary.get_height();
    assertPixelBounds(width, height);

    const rgba = new Uint8ClampedArray(width * height * 4);
    const rendered = await new Promise<boolean>((resolve) => {
      primary.display({ data: rgba, width, height }, (displayData) => {
        resolve(displayData !== null);
      });
    });

    if (!rendered) {
      throw new PixelAdapterError('CORRUPT_HEADER', 'HEIC decoder returned empty frame');
    }

    return await adapter.encodeRgbaToJpeg(rgba, width, height);
  } finally {
    for (const img of images) {
      if (typeof img.free === 'function') {
        img.free();
      }
    }
  }
}
