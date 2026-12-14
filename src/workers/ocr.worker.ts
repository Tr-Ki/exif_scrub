import { gunzipSync } from 'fflate';
import type { TesseractCoreInstance } from 'tesseract.js-core/tesseract-core-lstm.js';
import {
  detectSensitiveOcrLines,
  parseTesseractTsvToLines,
  type SensitiveSuggestion,
} from '../core/pii-patterns';

export interface OcrWorkerRequest {
  readonly id: string;
  readonly buffer: ArrayBuffer;
  readonly width: number;
  readonly height: number;
}

export interface OcrWorkerResponse {
  readonly id: string;
  readonly ok: boolean;
  readonly suggestions?: readonly SensitiveSuggestion[];
  readonly error?: string;
}

export const MAX_OCR_PIXELS = 25_000_000;

/**
 * Emscripten eagerly resolves `wasmBinaryFile` via `locateFile('tesseract-core-lstm.wasm')`
 * even when `wasmBinary` is supplied inline. Allow only that sentinel name and throw on any
 * other path so Emscripten can never fall back to network fetches.
 */
export function createOcrLocateFile(): (path: string) => string {
  return (path: string) => {
    if (path === 'tesseract-core-lstm.wasm') {
      return '';
    }
    throw new Error(`Chặn tải tài nguyên ngoài qua locateFile: ${path}`);
  };
}

let cachedCore: Promise<TesseractCoreInstance> | null = null;

async function getOcrCore(): Promise<TesseractCoreInstance> {
  if (!cachedCore) {
    cachedCore = (async () => {
      const [{ default: createCore }, { default: getOcrWasm }, { default: getVieGz }, { default: getEngGz }] =
        await Promise.all([
          import('tesseract.js-core/tesseract-core-lstm.js'),
          import('virtual:ocr-wasm'),
          import('virtual:tessdata-vie'),
          import('virtual:tessdata-eng'),
        ]);

      let wasmBinary: Uint8Array | null = getOcrWasm();
      const core = await createCore({
        wasmBinary,
        locateFile: createOcrLocateFile(),
        print: () => undefined,
        printErr: () => undefined,
      });
      wasmBinary.fill(0);
      wasmBinary = null;

      try {
        core.FS.mkdir('/tessdata');
      } catch {
        // Directory already exists in Emscripten MEMFS
      }

      let vieGz: Uint8Array | null = getVieGz();
      let vieRaw: Uint8Array | null = gunzipSync(vieGz);
      core.FS.writeFile('/tessdata/vie.traineddata', vieRaw);
      vieGz = null;
      vieRaw = null;

      let engGz: Uint8Array | null = getEngGz();
      let engRaw: Uint8Array | null = gunzipSync(engGz);
      core.FS.writeFile('/tessdata/eng.traineddata', engRaw);
      engGz = null;
      engRaw = null;

      return core;
    })().catch((err: unknown) => {
      cachedCore = null;
      throw err;
    });
  }
  return cachedCore;
}

export async function processOcrRequest(
  req: OcrWorkerRequest,
  coreLoader: () => Promise<TesseractCoreInstance> = getOcrCore,
): Promise<OcrWorkerResponse> {
  const { id, buffer, width, height } = req;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    return { id, ok: false, error: 'Kích thước ảnh OCR không hợp lệ.' };
  }
  if (width * height > MAX_OCR_PIXELS) {
    return {
      id,
      ok: false,
      error: `Ảnh OCR vượt giới hạn an toàn ${MAX_OCR_PIXELS.toLocaleString('en-US')} điểm ảnh.`,
    };
  }
  const expectedBytes = width * height * 4;
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== expectedBytes) {
    return { id, ok: false, error: 'Độ dài buffer RGBA không khớp với kích thước ảnh OCR.' };
  }

  try {
    const core = await coreLoader();
    const api = new core.TessBaseAPI();
    let tsv = '';
    const rgba = new Uint8ClampedArray(buffer);
    let imgPtr = 0;
    try {
      const initRc = api.Init('/tessdata', 'vie+eng', 1);
      if (initRc !== 0) {
        throw new Error('Không thể khởi tạo mô hình OCR vie+eng cục bộ.');
      }
      imgPtr = core._malloc(rgba.byteLength);
      if (!imgPtr) {
        throw new Error('Không đủ bộ nhớ WASM cho ảnh OCR.');
      }
      // Read core.HEAPU8 strictly AFTER _malloc in case WebAssembly.Memory.grow() detached earlier views
      core.HEAPU8.set(rgba, imgPtr);
      api.SetImage(imgPtr, width, height, 4, width * 4);
      api.SetSourceResolution(96);
      api.Recognize();
      tsv = api.GetTSVText(0);
    } finally {
      if (imgPtr !== 0) {
        // Re-read core.HEAPU8 in case memory grew during OCR and zero-fill before freeing
        core.HEAPU8.fill(0, imgPtr, imgPtr + rgba.byteLength);
        core._free(imgPtr);
      }
      rgba.fill(0);
      api.Clear();
      api.End();
      if (typeof core.destroy === 'function') {
        core.destroy(api);
      }
    }

    const lines = parseTesseractTsvToLines(tsv);
    // Discard full raw OCR transcript immediately after matching sensitive patterns
    tsv = '';
    const suggestions = detectSensitiveOcrLines(lines, width, height);
    lines.length = 0;

    return { id, ok: true, suggestions };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi chạy OCR cục bộ';
    return { id, ok: false, error: message };
  }
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  self.onmessage = async (event: MessageEvent<OcrWorkerRequest>) => {
    const response = await processOcrRequest(event.data);
    self.postMessage(response);
  };
}
