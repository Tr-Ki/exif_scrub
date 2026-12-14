import { cleanImageBuffer } from '../core/clean';
import { createBrowserPixelAdapter } from '../core/orientation';
import { detectPdfFormat, isImagePdfPolyglot, POLYGLOT_REJECT_DETAIL } from '../core/pdf-detect';
import { redactAndCleanImage, type RedactionRegion } from '../core/redact';
import type { CleanOptions, CleanOutcome, PixelEncodeAdapter } from '../core/types';

export type WorkerCleanRequest =
  | {
      readonly action?: 'clean';
      readonly id: string;
      readonly buffer: ArrayBuffer;
      readonly options: CleanOptions;
    }
  | {
      readonly action: 'redact';
      readonly id: string;
      readonly buffer: ArrayBuffer;
      readonly sourceFormat: 'jpeg' | 'png' | 'webp';
      readonly regions: readonly RedactionRegion[];
      readonly options: CleanOptions;
    };

export interface WorkerCleanResponse {
  readonly id: string;
  readonly outcome: CleanOutcome;
}

function toOwnedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer;
  }
  return new Uint8Array(bytes).buffer;
}

export async function handleCleanWorkerRequest(
  req: WorkerCleanRequest,
  adapter: PixelEncodeAdapter = createBrowserPixelAdapter(),
): Promise<{ response: WorkerCleanResponse; transferables: Transferable[] }> {
  const bytes = new Uint8Array(req.buffer);
  let outcome: CleanOutcome;
  try {
    if (req.action === 'redact') {
      outcome = await redactAndCleanImage(bytes, req.sourceFormat, req.regions, req.options, adapter);
    } else if (isImagePdfPolyglot(bytes)) {
      outcome = { ok: false, code: 'UNSUPPORTED_FORMAT', detail: POLYGLOT_REJECT_DETAIL };
    } else if (detectPdfFormat(bytes)) {
      const { cleanPdfBuffer } = await import('../core/pdf');
      outcome = await cleanPdfBuffer(bytes);
    } else {
      outcome = await cleanImageBuffer(bytes, req.options, adapter);
    }
  } finally {
    // Zero-fill transferred input buffer inside worker after processing
    bytes.fill(0);
  }

  const transferables: Transferable[] = [];
  if (outcome.ok) {
    const dataBuf = toOwnedArrayBuffer(outcome.data);
    transferables.push(dataBuf);
    let thumbBuf: ArrayBuffer | undefined;
    if (outcome.beforeInspect.embeddedThumbnailBytes) {
      thumbBuf = toOwnedArrayBuffer(outcome.beforeInspect.embeddedThumbnailBytes);
      transferables.push(thumbBuf);
    }

    const response: WorkerCleanResponse = {
      id: req.id,
      outcome: {
        ...outcome,
        data: new Uint8Array(dataBuf),
        beforeInspect: {
          ...outcome.beforeInspect,
          embeddedThumbnailBytes: thumbBuf ? new Uint8Array(thumbBuf) : undefined,
        },
      },
    };
    return { response, transferables };
  }

  const response: WorkerCleanResponse = { id: req.id, outcome };
  return { response, transferables };
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  self.onmessage = async (event: MessageEvent<WorkerCleanRequest>) => {
    const { response, transferables } = await handleCleanWorkerRequest(event.data);
    self.postMessage(response, transferables);
  };
}
