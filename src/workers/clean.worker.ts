import { cleanImageBuffer } from '../core/clean';
import { createBrowserPixelAdapter } from '../core/orientation';
import type { CleanOptions, CleanOutcome } from '../core/types';

export interface WorkerCleanRequest {
  readonly id: string;
  readonly buffer: ArrayBuffer;
  readonly options: CleanOptions;
}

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

self.onmessage = async (event: MessageEvent<WorkerCleanRequest>) => {
  const { id, buffer, options } = event.data;
  const adapter = createBrowserPixelAdapter();
  const outcome = await cleanImageBuffer(new Uint8Array(buffer), options, adapter);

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
      id,
      outcome: {
        ...outcome,
        data: new Uint8Array(dataBuf),
        beforeInspect: {
          ...outcome.beforeInspect,
          embeddedThumbnailBytes: thumbBuf ? new Uint8Array(thumbBuf) : undefined,
        },
      },
    };
    self.postMessage(response, transferables);
    return;
  }

  const response: WorkerCleanResponse = { id, outcome };
  self.postMessage(response);
};
