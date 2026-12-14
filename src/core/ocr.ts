import type { OcrWorkerRequest, OcrWorkerResponse } from '../workers/ocr.worker';
import type { SensitiveSuggestion } from './pii-patterns';
import type { RgbaImageInput } from './qr-detect';

export type { OcrWorkerRequest, OcrWorkerResponse };

/**
 * Shown upfront before loading lazy OCR JS/WASM + vie+eng traineddata (~5.7 MB gzip / ~9.6 MB bundle).
 */
export const OCR_MODEL_DOWNLOAD_NOTICE_VI =
  'Tải 1 lần ~5.7 MB dữ liệu OCR cục bộ (vie+eng) vào RAM của tab — không gửi ảnh hay văn bản ra ngoài';

export interface OcrWorkerLike {
  postMessage(message: OcrWorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<OcrWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

export interface RunOcrOptions {
  readonly workerFactory?: () => OcrWorkerLike;
}

let sharedWorker: OcrWorkerLike | null = null;
const pendingResolvers = new Map<
  string,
  { resolve: (hits: readonly SensitiveSuggestion[]) => void; reject: (err: Error) => void }
>();
let ocrSeq = 0;

function createDefaultOcrWorker(): OcrWorkerLike {
  return new Worker(new URL('../workers/ocr.worker.ts', import.meta.url), { type: 'module' });
}

function ensureWorker(workerFactory?: () => OcrWorkerLike): OcrWorkerLike {
  if (workerFactory) {
    const custom = workerFactory();
    bindWorkerEvents(custom, false);
    return custom;
  }
  if (!sharedWorker) {
    sharedWorker = createDefaultOcrWorker();
    bindWorkerEvents(sharedWorker, true);
  }
  return sharedWorker;
}

function bindWorkerEvents(worker: OcrWorkerLike, isShared: boolean): void {
  worker.onmessage = (event) => {
    const resp = event.data;
    const entry = pendingResolvers.get(resp.id);
    if (!entry) {
      return;
    }
    pendingResolvers.delete(resp.id);
    if (resp.ok) {
      entry.resolve(resp.suggestions ?? []);
    } else {
      entry.reject(new Error(resp.error ?? 'Không thể chạy OCR cục bộ'));
    }
  };
  worker.onerror = () => {
    for (const [id, entry] of pendingResolvers) {
      entry.reject(new Error('Lỗi Web Worker khi nạp hoặc chạy OCR cục bộ'));
      pendingResolvers.delete(id);
    }
    if (isShared && sharedWorker === worker) {
      sharedWorker.terminate();
      sharedWorker = null;
    }
  };
}

export function disposeOcrWorker(): void {
  if (sharedWorker) {
    sharedWorker.terminate();
    sharedWorker = null;
  }
  for (const [, entry] of pendingResolvers) {
    entry.reject(new Error('Trình nhận diện OCR đã được đóng'));
  }
  pendingResolvers.clear();
}

export async function runLocalOcrSuggestions(
  rgba: RgbaImageInput,
  options: RunOcrOptions = {},
): Promise<readonly SensitiveSuggestion[]> {
  const id = `ocr-${++ocrSeq}`;
  const worker = ensureWorker(options.workerFactory);
  const transferable = new Uint8ClampedArray(rgba.data).buffer;

  return await new Promise<readonly SensitiveSuggestion[]>((resolve, reject) => {
    pendingResolvers.set(id, { resolve, reject });
    worker.postMessage(
      {
        id,
        buffer: transferable,
        width: rgba.width,
        height: rgba.height,
      },
      [transferable],
    );
  });
}
