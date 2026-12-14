import { describe, expect, it, vi } from 'vitest';
import type { TesseractCoreInstance } from 'tesseract.js-core/tesseract-core-lstm.js';
import { createOcrLocateFile, MAX_OCR_PIXELS, processOcrRequest } from '../../src/workers/ocr.worker';

describe('ocr.worker hardening', () => {
  it('validates dimensions, max pixel budget, and byteLength before touching WASM _malloc', async () => {
    const mallocSpy = vi.fn().mockReturnValue(64);
    const mockCore: TesseractCoreInstance = {
      FS: { mkdir: vi.fn(), writeFile: vi.fn() },
      HEAPU8: new Uint8Array(1024),
      _malloc: mallocSpy,
      _free: vi.fn(),
      TessBaseAPI: class {
        Init = () => 0;
        SetImage = vi.fn();
        SetSourceResolution = vi.fn();
        Recognize = () => 0;
        GetTSVText = () => '';
        Clear = vi.fn();
        End = vi.fn();
      },
    };
    const coreLoader = vi.fn().mockResolvedValue(mockCore);

    const rZero = await processOcrRequest(
      { id: '1', buffer: new ArrayBuffer(0), width: 0, height: 10 },
      coreLoader,
    );
    expect(rZero.ok).toBe(false);

    const rFloat = await processOcrRequest(
      { id: '2', buffer: new ArrayBuffer(16), width: 2.5, height: 2 },
      coreLoader,
    );
    expect(rFloat.ok).toBe(false);

    const rTooManyPixels = await processOcrRequest(
      { id: '3', buffer: new ArrayBuffer(16), width: MAX_OCR_PIXELS + 1, height: 1 },
      coreLoader,
    );
    expect(rTooManyPixels.ok).toBe(false);

    const rMismatchBytes = await processOcrRequest(
      { id: '4', buffer: new ArrayBuffer(12), width: 2, height: 2 },
      coreLoader,
    );
    expect(rMismatchBytes.ok).toBe(false);
    expect(mallocSpy).not.toHaveBeenCalled();
  });

  it('re-reads core.HEAPU8 after _malloc (memory.grow safety) and destroys TessBaseAPI after End()', async () => {
    const callOrder: string[] = [];
    const oldHeap = new Uint8Array(1024);
    const grownHeap = new Uint8Array(2048);

    const mockCore: TesseractCoreInstance & { destroy: (obj: unknown) => void } = {
      FS: { mkdir: vi.fn(), writeFile: vi.fn() },
      HEAPU8: oldHeap,
      _malloc(size: number) {
        callOrder.push(`malloc:${size}`);
        // Simulate WebAssembly memory.grow() detaching oldHeap and replacing core.HEAPU8
        mockCore.HEAPU8 = grownHeap;
        return 100;
      },
      _free(ptr: number) {
        callOrder.push(`free:${ptr}`);
      },
      destroy(obj: unknown) {
        callOrder.push(obj ? 'destroy' : 'destroy-null');
      },
      TessBaseAPI: class {
        Init = () => 0;
        SetImage = () => undefined;
        SetSourceResolution = () => undefined;
        Recognize = () => {
          throw new Error('Synthetic OCR failure');
        };
        GetTSVText = () => '';
        Clear = () => {
          callOrder.push('Clear');
        };
        End = () => {
          callOrder.push('End');
        };
      },
    };

    const pixels = new Uint8ClampedArray([10, 20, 30, 40, 50, 60, 70, 80]);
    const reqBuf = pixels.buffer.slice(0);
    const res = await processOcrRequest(
      { id: 'grow-1', buffer: reqBuf, width: 2, height: 1 },
      () => Promise.resolve(mockCore),
    );

    expect(res.ok).toBe(false);
    // oldHeap must remain untouched; grownHeap must be written then zero-filled in finally
    expect(oldHeap.slice(100, 108)).toEqual(new Uint8Array(8));
    expect(grownHeap.slice(100, 108)).toEqual(new Uint8Array(8));
    expect(callOrder.indexOf('End')).toBeGreaterThan(-1);
    expect(callOrder.indexOf('destroy')).toBeGreaterThan(callOrder.indexOf('End'));
  });

  it('blocks external WASM/traineddata fetches via locateFile', () => {
    const locateFile = createOcrLocateFile();
    expect(locateFile('tesseract-core-lstm.wasm')).toBe('');
    expect(() => locateFile('https://cdn.example.com/tesseract-core.wasm')).toThrow();
    expect(() => locateFile('vie.traineddata')).toThrow();
  });
});
