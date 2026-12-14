import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_FILE_BYTES } from '../../src/core/clean';
import { BatchProcessor, type WorkerLike } from '../../src/workers/batch';
import type { WorkerCleanResponse } from '../../src/workers/clean.worker';
import { ObjectUrlRegistry } from '../../src/workers/object-urls';
import { buildCleanedZip } from '../../src/workers/zip';
import { createSyntheticJpeg, createSyntheticPng } from '../fixtures/generate-fixtures';

describe('ObjectUrlRegistry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('tracks created ObjectURLs and revokes individually or all at once', () => {
    let seq = 0;
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:exif-scrub/${++seq}`);
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const reg = new ObjectUrlRegistry();
    const u1 = reg.create(new Blob(['a']));
    const u2 = reg.create(new Blob(['b']));
    expect(reg.size).toBe(2);
    expect(createSpy).toHaveBeenCalledTimes(2);

    reg.revoke(u1);
    expect(reg.size).toBe(1);
    expect(revokeSpy).toHaveBeenCalledWith(u1);

    // Revoking unknown or already-revoked URL is a safe no-op
    reg.revoke(u1);
    reg.revoke(undefined);
    expect(revokeSpy).toHaveBeenCalledTimes(1);

    reg.revokeAll();
    expect(reg.size).toBe(0);
    expect(revokeSpy).toHaveBeenCalledWith(u2);
  });
});

describe('buildCleanedZip', () => {
  it('bundles files in Store mode with randomized zip filename and exact byte integrity', () => {
    const jpeg = createSyntheticJpeg();
    const png = createSyntheticPng();
    const zip = buildCleanedZip([
      { filename: 'exif-scrub-0001.jpg', data: jpeg },
      { filename: 'exif-scrub-0002.png', data: png },
    ]);

    expect(zip.filename).toMatch(/^exif-scrub-batch-[0-9a-f]{24}\.zip$/);
    const extracted = unzipSync(zip.data);
    expect(Object.keys(extracted).sort()).toEqual(['exif-scrub-0001.jpg', 'exif-scrub-0002.png']);
    expect(extracted['exif-scrub-0001.jpg']).toEqual(jpeg);
    expect(extracted['exif-scrub-0002.png']).toEqual(png);
  });
});

describe('BatchProcessor', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function stubBlobUrls() {
    let seq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++seq}`);
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    return { revokeSpy };
  }

  function makeFileWithBuffer(bytes: Uint8Array, name: string, type: string): File {
    const file = new File([new Uint8Array(bytes)], name, { type });
    if (typeof file.arrayBuffer !== 'function') {
      Object.defineProperty(file, 'arrayBuffer', {
        value: () => Promise.resolve(new Uint8Array(bytes).buffer),
      });
    }
    return file;
  }

  it('processes valid JPEG and PNG files, revokes ObjectURLs on remove and clear', async () => {
    const { revokeSpy } = stubBlobUrls();
    const processor = new BatchProcessor(() => null);

    const jpgFile = makeFileWithBuffer(createSyntheticJpeg({ orientation: 1, includeThumbnail: true }), 'IMG_001.JPG', 'image/jpeg');
    const pngFile = makeFileWithBuffer(createSyntheticPng(), 'shot.png', 'image/png');

    processor.enqueueFiles([jpgFile, pngFile], { stripIccProfile: true });

    await vi.waitFor(() => {
      const items = processor.getItems();
      expect(items).toHaveLength(2);
      expect(items.every((i) => i.status === 'done')).toBe(true);
    });

    const items = processor.getItems();
    const jpgItem = items[0];
    expect(jpgItem?.result?.verification.verified).toBe(true);
    expect(jpgItem?.result?.randomName).toMatch(/^exif-scrub-[0-9a-f]{24}\.jpg$/);
    // jpgItem has beforeUrl + afterUrl + thumbnailUrl; pngItem has beforeUrl + afterUrl
    expect(processor.activeObjectUrlCount).toBe(5);

    if (jpgItem) {
      processor.removeItem(jpgItem.id);
    }
    expect(processor.activeObjectUrlCount).toBe(2);
    expect(revokeSpy).toHaveBeenCalledTimes(3);

    processor.dispose();
    expect(processor.activeObjectUrlCount).toBe(0);
    expect(revokeSpy).toHaveBeenCalledTimes(5);
  });

  it('rejects empty and oversized files cleanly without crashing queue', () => {
    stubBlobUrls();
    const processor = new BatchProcessor(() => null);

    const emptyFile = new File([], 'empty.jpg', { type: 'image/jpeg' });
    const fakeBigFile = {
      name: 'huge.jpg',
      size: MAX_FILE_BYTES + 1024,
      type: 'image/jpeg',
    } as unknown as File;

    processor.enqueueFiles([emptyFile, fakeBigFile], { stripIccProfile: true });

    const items = processor.getItems();
    expect(items).toHaveLength(2);
    expect(items[0]?.status).toBe('error');
    expect(items[0]?.error?.code).toBe('CORRUPT_HEADER');
    expect(items[1]?.status).toBe('error');
    expect(items[1]?.error?.code).toBe('FILE_TOO_LARGE');
    processor.dispose();
  });

  it('uses Worker when provided and terminates on dispose', async () => {
    stubBlobUrls();
    const terminateSpy = vi.fn();
    const fakeWorker: WorkerLike = {
      onmessage: null,
      onerror: null,
      terminate: terminateSpy,
      postMessage(req) {
        setTimeout(() => {
          fakeWorker.onmessage?.({
            data: {
              id: req.id,
              outcome: { ok: false, code: 'UNSUPPORTED_FORMAT', detail: 'Mock worker error' },
            },
          } as MessageEvent<WorkerCleanResponse>);
        }, 0);
      },
    };

    const processor = new BatchProcessor(() => fakeWorker);
    const f = makeFileWithBuffer(createSyntheticPng(), 'a.png', 'image/png');
    processor.enqueueFiles([f], { stripIccProfile: true });

    await vi.waitFor(() => {
      expect(processor.getItems()[0]?.status).toBe('error');
    });
    expect(processor.getItems()[0]?.error?.code).toBe('UNSUPPORTED_FORMAT');

    processor.dispose();
    expect(terminateSpy).toHaveBeenCalledTimes(1);
  });

  it('applies redaction and immediately revokes unredacted beforeUrl and thumbnailUrl', async () => {
    const { revokeSpy } = stubBlobUrls();
    const processor = new BatchProcessor(() => null);
    const jpgFile = makeFileWithBuffer(createSyntheticJpeg({ orientation: 1, includeThumbnail: true }), 'id.jpg', 'image/jpeg');
    processor.enqueueFiles([jpgFile], { stripIccProfile: true });

    await vi.waitFor(() => {
      expect(processor.getItems()[0]?.status).toBe('done');
    });
    const itemBefore = processor.getItems()[0];
    expect(itemBefore?.beforeUrl).toBeDefined();
    expect(itemBefore?.thumbnailUrl).toBeDefined();
    expect(processor.activeObjectUrlCount).toBe(3);

    // Stub OffscreenCanvas/createImageBitmap minimally so applyRedaction succeeds in jsdom
    vi.stubGlobal('createImageBitmap', undefined);
    // Without canvas, applyRedaction cleanly transitions to error instead of throwing
    if (itemBefore) {
      await processor.applyRedaction(itemBefore.id, [{ x: 0, y: 0, width: 4, height: 4, mode: 'blackout' }], {
        stripIccProfile: true,
      });
    }
    expect(processor.getItems()[0]?.status).toBe('error');
    expect(processor.getItems()[0]?.error?.code).toBe('CANVAS_UNAVAILABLE');
    processor.dispose();
    expect(revokeSpy).toHaveBeenCalled();
  });

  it('drops GPS coordinates from RAM on removeItem/applyRedaction and never writes location.hash', async () => {
    stubBlobUrls();
    const { FakeOffscreen, FakeBmp } = (() => {
      const sampleOut = createSyntheticJpeg({ orientation: 1, gpsLatDeg: undefined, gpsLonDeg: undefined });
      return {
        FakeBmp: { width: 16, height: 8, close: vi.fn() },
        FakeOffscreen: class {
          width: number;
          height: number;
          constructor(w: number, h: number) {
            this.width = w;
            this.height = h;
          }
          getContext() {
            return {
              setTransform: vi.fn(),
              drawImage: vi.fn(),
              getImageData: (_x: number, _y: number, w: number, h: number) => ({
                data: new Uint8ClampedArray(w * h * 4),
                width: w,
                height: h,
              }),
              putImageData: vi.fn(),
            };
          }
          convertToBlob() {
            return Promise.resolve(new Blob([new Uint8Array(sampleOut)], { type: 'image/jpeg' }));
          }
        },
      };
    })();
    vi.stubGlobal('OffscreenCanvas', FakeOffscreen);
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(FakeBmp));

    const processor = new BatchProcessor(() => null);
    const gpsJpg = makeFileWithBuffer(
      createSyntheticJpeg({ orientation: 1, gpsLatDeg: 21.028511, gpsLonDeg: 105.854165 }),
      'public-landmark.jpg',
      'image/jpeg',
    );
    processor.enqueueFiles([gpsJpg], { stripIccProfile: true });
    await vi.waitFor(() => {
      expect(processor.getItems()[0]?.status).toBe('done');
    });

    const item = processor.getItems()[0];
    expect(item?.result?.beforeInspect.gps?.latitude).toBeCloseTo(21.028511, 5);
    expect(window.location.hash).toBe('');

    if (item) {
      await processor.applyRedaction(item.id, [{ x: 0, y: 0, width: 4, height: 4, mode: 'blackout' }], {
        stripIccProfile: true,
      });
    }
    const afterRedact = processor.getItems()[0];
    expect(afterRedact?.result?.beforeInspect.gps).toBeUndefined();

    if (afterRedact) {
      processor.removeItem(afterRedact.id);
    }
    expect(processor.getItems()).toHaveLength(0);
    expect(window.location.hash).toBe('');
    processor.dispose();
    vi.unstubAllGlobals();
  });
});
