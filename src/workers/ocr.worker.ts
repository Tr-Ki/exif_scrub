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

self.onmessage = async (event: MessageEvent<OcrWorkerRequest>) => {
  const { id, buffer, width, height } = event.data;
  try {
    const core = await getOcrCore();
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
      core.HEAPU8.set(rgba, imgPtr);
      api.SetImage(imgPtr, width, height, 4, width * 4);
      api.SetSourceResolution(96);
      api.Recognize();
      tsv = api.GetTSVText(0);
    } finally {
      if (imgPtr !== 0) {
        // Zero-fill image buffer inside WASM linear memory before freeing
        core.HEAPU8.fill(0, imgPtr, imgPtr + rgba.byteLength);
        core._free(imgPtr);
      }
      rgba.fill(0);
      api.Clear();
      api.End();
    }

    const lines = parseTesseractTsvToLines(tsv);
    // Discard full raw OCR transcript immediately after matching sensitive patterns
    tsv = '';
    const suggestions = detectSensitiveOcrLines(lines, width, height);
    lines.length = 0;

    const okResponse: OcrWorkerResponse = { id, ok: true, suggestions };
    self.postMessage(okResponse);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi chạy OCR cục bộ';
    const errResponse: OcrWorkerResponse = { id, ok: false, error: message };
    self.postMessage(errResponse);
  }
};
