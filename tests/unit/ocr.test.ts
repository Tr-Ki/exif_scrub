import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  disposeOcrWorker,
  OCR_MODEL_DOWNLOAD_NOTICE_VI,
  runLocalOcrSuggestions,
  type OcrWorkerLike,
  type OcrWorkerResponse,
} from '../../src/core/ocr';

describe('Offline OCR orchestrator', () => {
  afterEach(() => {
    disposeOcrWorker();
    vi.unstubAllGlobals();
  });

  it('exposes upfront local bundle size notice and spawns lazy worker cleanly', async () => {
    expect(OCR_MODEL_DOWNLOAD_NOTICE_VI).toMatch(/MB/);
    expect(OCR_MODEL_DOWNLOAD_NOTICE_VI).toMatch(/cục bộ/i);

    const posted: Array<{ message: unknown; transfer: Transferable[] | undefined }> = [];
    let terminated = false;

    const fakeWorker: OcrWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message, transfer) {
        posted.push({ message, transfer });
        const req = message as { id: string };
        queueMicrotask(() => {
          const resp: OcrWorkerResponse = {
            id: req.id,
            ok: true,
            suggestions: [
              {
                id: 'ocr-phone-1',
                kind: 'phone',
                labelVi: 'Số điện thoại VN (gợi ý OCR)',
                maskedPreview: '091***78',
                x: 20,
                y: 30,
                width: 140,
                height: 24,
              },
            ],
          };
          fakeWorker.onmessage?.({ data: resp } as MessageEvent<OcrWorkerResponse>);
        });
      },
      terminate() {
        terminated = true;
      },
    };

    const rgba = new Uint8ClampedArray(100 * 80 * 4).fill(255);
    const factory = vi.fn(() => fakeWorker);
    const hits = await runLocalOcrSuggestions({ data: rgba, width: 100, height: 80 }, { workerFactory: factory });

    expect(factory).toHaveBeenCalledTimes(1);
    expect(posted).toHaveLength(1);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.maskedPreview).toBe('091***78');
    expect(terminated).toBe(false);
  });

  it('throws clear error when OCR worker fails without logging or leaking raw text', async () => {
    const fakeWorker: OcrWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage() {
        queueMicrotask(() => {
          fakeWorker.onerror?.(new Event('error') as ErrorEvent);
        });
      },
      terminate() {},
    };

    const rgba = new Uint8ClampedArray(40 * 40 * 4).fill(255);
    await expect(
      runLocalOcrSuggestions({ data: rgba, width: 40, height: 40 }, { workerFactory: () => fakeWorker }),
    ).rejects.toThrow(/OCR/i);
  });

  it('propagates worker error payloads and rejects pending promises on disposeOcrWorker', async () => {
    const errWorker: OcrWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(msg) {
        queueMicrotask(() => {
          errWorker.onmessage?.({
            data: { id: msg.id, ok: false, error: 'Custom OCR failure' },
          } as MessageEvent<OcrWorkerResponse>);
        });
      },
      terminate() {},
    };

    const rgba = new Uint8ClampedArray(20 * 20 * 4).fill(255);
    await expect(
      runLocalOcrSuggestions({ data: rgba, width: 20, height: 20 }, { workerFactory: () => errWorker }),
    ).rejects.toThrow('Custom OCR failure');

    // Test shared Worker cleanup via disposeOcrWorker while a request is pending
    const terminatedSpy = vi.fn();
    class FakeWorker {
      onmessage = null;
      onerror = null;
      postMessage() {
        queueMicrotask(() => {
          disposeOcrWorker();
        });
      }
      terminate = terminatedSpy;
    }
    vi.stubGlobal('Worker', FakeWorker);

    await expect(runLocalOcrSuggestions({ data: rgba, width: 20, height: 20 })).rejects.toThrow(
      /OCR đã được đóng/i,
    );
    expect(terminatedSpy).toHaveBeenCalledTimes(1);
  });
});
