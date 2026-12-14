import { LARGE_FILE_WARN_BYTES, MAX_FILE_BYTES } from '../core/limits';
import { detectPdfFormat, isImagePdfPolyglot, POLYGLOT_REJECT_DETAIL } from '../core/pdf-detect';
import type { RedactionRegion } from '../core/redact';
import type { CleanErrorCode, CleanOptions, CleanOutcome, CleanSuccess } from '../core/types';
import type { WorkerCleanRequest, WorkerCleanResponse } from './clean.worker';
import { ObjectUrlRegistry } from './object-urls';

export type BatchItemStatus = 'pending' | 'processing' | 'done' | 'error';

export interface BatchItem {
  readonly id: string;
  readonly originalName: string;
  readonly originalSize: number;
  readonly largeFileWarning: boolean;
  readonly status: BatchItemStatus;
  readonly beforeUrl?: string;
  readonly afterUrl?: string;
  readonly thumbnailUrl?: string;
  readonly result?: CleanSuccess;
  readonly error?: { readonly code: CleanErrorCode; readonly detail: string };
}

export interface WorkerLike {
  postMessage(message: WorkerCleanRequest, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<WorkerCleanResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

export type WorkerFactory = () => WorkerLike;

function defaultWorkerFactory(): WorkerLike | null {
  if (typeof Worker === 'undefined') {
    return null;
  }
  return new Worker(new URL('./clean.worker.ts', import.meta.url), { type: 'module' });
}

interface QueuedJob {
  readonly id: string;
  readonly file: File;
  readonly options: CleanOptions;
}

function makeItemId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const HEAVY_FILE_THRESHOLD = 25 * 1024 * 1024;

/**
 * Coordinates multi-file batch cleaning inside a dedicated Web Worker with bounded concurrency,
 * size guardrails, and strict ObjectURL lifecycle management.
 */
export class BatchProcessor {
  private readonly urlRegistry = new ObjectUrlRegistry();
  private readonly items = new Map<string, BatchItem>();
  private readonly queue: QueuedJob[] = [];
  private readonly listeners = new Set<(items: readonly BatchItem[]) => void>();
  private readonly workerFactory: () => WorkerLike | null;
  private activeCount = 0;
  private worker: WorkerLike | null = null;
  private readonly pendingWorkerResolvers = new Map<string, (outcome: CleanOutcome) => void>();
  private disposed = false;

  constructor(workerFactory: () => WorkerLike | null = defaultWorkerFactory) {
    this.workerFactory = workerFactory;
    this.ensureWorker();
  }

  subscribe(listener: (items: readonly BatchItem[]) => void): () => void {
    this.listeners.add(listener);
    listener(this.getItems());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getItems(): readonly BatchItem[] {
    return Array.from(this.items.values());
  }

  get activeObjectUrlCount(): number {
    return this.urlRegistry.size;
  }

  private emit(): void {
    const snapshot = this.getItems();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  enqueueFiles(files: readonly File[], options: CleanOptions): void {
    if (this.disposed) {
      return;
    }

    for (const file of files) {
      const id = makeItemId();
      if (file.size === 0) {
        this.items.set(id, {
          id,
          originalName: file.name,
          originalSize: 0,
          largeFileWarning: false,
          status: 'error',
          error: { code: 'CORRUPT_HEADER', detail: 'Tệp rỗng (0 bytes)' },
        });
        continue;
      }

      if (file.size > MAX_FILE_BYTES) {
        this.items.set(id, {
          id,
          originalName: file.name,
          originalSize: file.size,
          largeFileWarning: true,
          status: 'error',
          error: {
            code: 'FILE_TOO_LARGE',
            detail: `Kích thước tệp (${Math.round(file.size / (1024 * 1024))} MB) vượt giới hạn an toàn 100 MB`,
          },
        });
        continue;
      }

      const beforeUrl = this.urlRegistry.create(file);
      this.items.set(id, {
        id,
        originalName: file.name,
        originalSize: file.size,
        largeFileWarning: file.size > LARGE_FILE_WARN_BYTES,
        status: 'pending',
        beforeUrl,
      });
      this.queue.push({ id, file, options });
    }

    this.emit();
    this.pumpQueue();
  }

  removeItem(id: string): void {
    const item = this.items.get(id);
    if (!item) {
      return;
    }
    this.urlRegistry.revoke(item.beforeUrl);
    this.urlRegistry.revoke(item.afterUrl);
    this.urlRegistry.revoke(item.thumbnailUrl);
    this.items.delete(id);
    this.emit();
  }

  clearAll(): void {
    this.queue.length = 0;
    this.urlRegistry.revokeAll();
    this.items.clear();
    this.emit();
  }

  dispose(): void {
    this.disposed = true;
    this.clearAll();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.pendingWorkerResolvers.clear();
  }

  private ensureWorker(): WorkerLike | null {
    if (this.worker) {
      return this.worker;
    }
    const created = this.workerFactory();
    if (!created) {
      return null;
    }
    created.onmessage = (event) => {
      const { id, outcome } = event.data;
      const resolver = this.pendingWorkerResolvers.get(id);
      if (resolver) {
        this.pendingWorkerResolvers.delete(id);
        resolver(outcome);
      }
    };
    created.onerror = () => {
      for (const [id, resolver] of this.pendingWorkerResolvers) {
        resolver({
          ok: false,
          code: 'CORRUPT_HEADER',
          detail: 'Lỗi nội bộ trong Web Worker khi xử lý ảnh',
        });
        this.pendingWorkerResolvers.delete(id);
      }
    };
    this.worker = created;
    return created;
  }

  private pumpQueue(): void {
    if (this.disposed) {
      return;
    }
    while (this.queue.length > 0) {
      const next = this.queue[0];
      if (!next) {
        break;
      }
      const maxConcurrency = next.file.size > HEAVY_FILE_THRESHOLD ? 1 : 2;
      if (this.activeCount >= maxConcurrency) {
        break;
      }
      this.queue.shift();
      this.activeCount += 1;
      void this.processJob(next).finally(() => {
        this.activeCount -= 1;
        this.pumpQueue();
      });
    }
  }

  private async runInWorkerOrDirect(id: string, bytes: Uint8Array, options: CleanOptions): Promise<CleanOutcome> {
    const worker = this.ensureWorker();
    if (!worker) {
      if (isImagePdfPolyglot(bytes)) {
        return { ok: false, code: 'UNSUPPORTED_FORMAT', detail: POLYGLOT_REJECT_DETAIL };
      }
      if (detectPdfFormat(bytes)) {
        const { cleanPdfBuffer } = await import('../core/pdf');
        return await cleanPdfBuffer(bytes);
      }
      const [{ cleanImageBuffer }, { createBrowserPixelAdapter }] = await Promise.all([
        import('../core/clean'),
        import('../core/orientation'),
      ]);
      return await cleanImageBuffer(bytes, options, createBrowserPixelAdapter());
    }

    const transferableBuf = new Uint8Array(bytes).buffer;
    const outcome = await new Promise<CleanOutcome>((resolve) => {
      this.pendingWorkerResolvers.set(id, resolve);
      worker.postMessage({ id, buffer: transferableBuf, options }, [transferableBuf]);
    });

    // Fallback to main-thread canvas only if Worker environment lacks OffscreenCanvas
    if (!outcome.ok && outcome.code === 'CANVAS_UNAVAILABLE') {
      const [{ cleanImageBuffer }, { createBrowserPixelAdapter }] = await Promise.all([
        import('../core/clean'),
        import('../core/orientation'),
      ]);
      return await cleanImageBuffer(bytes, options, createBrowserPixelAdapter());
    }
    return outcome;
  }

  private isDisposed(): boolean {
    return this.disposed;
  }

  private async processJob(job: QueuedJob): Promise<void> {
    const current = this.items.get(job.id);
    if (!current || this.isDisposed()) {
      return;
    }

    this.items.set(job.id, { ...current, status: 'processing' });
    this.emit();

    let outcome: CleanOutcome;
    try {
      const buffer = await job.file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      outcome = await this.runInWorkerOrDirect(job.id, bytes, job.options);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Không thể đọc tệp từ thiết bị';
      outcome = { ok: false, code: 'CORRUPT_HEADER', detail };
    }

    const latest = this.items.get(job.id);
    if (!latest || this.isDisposed()) {
      return;
    }

    if (!outcome.ok) {
      this.items.set(job.id, {
        ...latest,
        status: 'error',
        error: { code: outcome.code, detail: outcome.detail },
      });
      this.emit();
      return;
    }

    const afterBlob = new Blob([new Uint8Array(outcome.data)], { type: outcome.outputMime });
    const afterUrl = this.urlRegistry.create(afterBlob);

    let thumbnailUrl: string | undefined;
    if (outcome.beforeInspect.embeddedThumbnailBytes) {
      const thumbBlob = new Blob([new Uint8Array(outcome.beforeInspect.embeddedThumbnailBytes)], {
        type: 'image/jpeg',
      });
      thumbnailUrl = this.urlRegistry.create(thumbBlob);
    }

    this.items.set(job.id, {
      ...latest,
      status: 'done',
      afterUrl,
      thumbnailUrl,
      result: outcome,
    });
    this.emit();
  }

  /**
   * Rebuilds the image from redacted pixels, strips metadata/thumbnails, verifies clean output,
   * and immediately revokes any lingering unredacted ObjectURLs (beforeUrl, old afterUrl, thumbnailUrl).
   */
  async applyRedaction(id: string, regions: readonly RedactionRegion[], options: CleanOptions): Promise<void> {
    const item = this.items.get(id);
    if (!item || item.status !== 'done' || !item.result || this.isDisposed()) {
      return;
    }

    const sourceBytes = item.result.data;
    const sourceFormat = item.result.outputFormat;
    if (sourceFormat === 'pdf') {
      return;
    }
    const originalBeforeInspect = item.result.beforeInspect;
    const previousRemoved = item.result.stripReport.removedMarkers;

    this.items.set(id, { ...item, status: 'processing' });
    this.emit();

    const worker = this.ensureWorker();
    let outcome: CleanOutcome;

    if (!worker) {
      const [{ redactAndCleanImage }, { createBrowserPixelAdapter }] = await Promise.all([
        import('../core/redact'),
        import('../core/orientation'),
      ]);
      outcome = await redactAndCleanImage(sourceBytes, sourceFormat, regions, options, createBrowserPixelAdapter());
    } else {
      const transferableBuf = new Uint8Array(sourceBytes).buffer;
      outcome = await new Promise<CleanOutcome>((resolve) => {
        this.pendingWorkerResolvers.set(id, resolve);
        worker.postMessage(
          { action: 'redact', id, buffer: transferableBuf, sourceFormat, regions, options },
          [transferableBuf],
        );
      });
      if (!outcome.ok && outcome.code === 'CANVAS_UNAVAILABLE') {
        const [{ redactAndCleanImage }, { createBrowserPixelAdapter }] = await Promise.all([
          import('../core/redact'),
          import('../core/orientation'),
        ]);
        outcome = await redactAndCleanImage(sourceBytes, sourceFormat, regions, options, createBrowserPixelAdapter());
      }
    }

    const latest = this.items.get(id);
    if (!latest || this.isDisposed()) {
      return;
    }

    if (!outcome.ok) {
      if (originalBeforeInspect.embeddedThumbnailBytes) {
        originalBeforeInspect.embeddedThumbnailBytes.fill(0);
      }
      this.urlRegistry.revoke(latest.beforeUrl);
      this.urlRegistry.revoke(latest.afterUrl);
      this.urlRegistry.revoke(latest.thumbnailUrl);
      this.items.set(id, {
        ...latest,
        status: 'error',
        beforeUrl: undefined,
        afterUrl: undefined,
        thumbnailUrl: undefined,
        result: undefined,
        error: { code: outcome.code, detail: outcome.detail },
      });
      this.emit();
      return;
    }

    // Revoke unredacted previews & old outputs immediately so only redacted clean bytes remain in RAM
    this.urlRegistry.revoke(latest.beforeUrl);
    this.urlRegistry.revoke(latest.afterUrl);
    this.urlRegistry.revoke(latest.thumbnailUrl);
    if (originalBeforeInspect.embeddedThumbnailBytes) {
      originalBeforeInspect.embeddedThumbnailBytes.fill(0);
    }

    const sanitizedBeforeInspect = {
      ...originalBeforeInspect,
      embeddedThumbnailBytes: undefined,
      gps: undefined,
    };

    const newAfterBlob = new Blob([new Uint8Array(outcome.data)], { type: outcome.outputMime });
    const newAfterUrl = this.urlRegistry.create(newAfterBlob);

    this.items.set(id, {
      ...latest,
      status: 'done',
      beforeUrl: undefined,
      thumbnailUrl: undefined,
      afterUrl: newAfterUrl,
      result: {
        ...outcome,
        beforeInspect: sanitizedBeforeInspect,
        stripReport: {
          ...outcome.stripReport,
          removedMarkers: Array.from(new Set([...previousRemoved, ...outcome.stripReport.removedMarkers])),
          redacted: true,
        },
      },
    });
    this.emit();
  }
}
