import { describe, expect, it, vi } from 'vitest';
import type { PixelEncodeAdapter } from '../../src/core/types';
import { handleCleanWorkerRequest } from '../../src/workers/clean.worker';
import { buildBaselineGrayJpegBody, createSyntheticJpeg } from '../fixtures/generate-fixtures';
import { createSyntheticDirtyPdf } from '../fixtures/generate-pdf-fixtures';

function buildCleanSampleJpeg(): Uint8Array {
  const { header, scanData } = buildBaselineGrayJpegBody(2, 1);
  const out = new Uint8Array(2 + header.length + scanData.length + 2);
  out[0] = 0xff;
  out[1] = 0xd8;
  out.set(header, 2);
  out.set(scanData, 2 + header.length);
  out[out.length - 2] = 0xff;
  out[out.length - 1] = 0xd9;
  return out;
}

const dummyAdapter: PixelEncodeAdapter = {
  bakeOrientationToJpeg: vi.fn(),
  encodeRgbaToJpeg: vi.fn(),
  reencodeFallback: vi.fn(),
  redactImageToBuffer: vi.fn().mockResolvedValue({ data: buildCleanSampleJpeg(), mime: 'image/jpeg' as const }),
};

describe('clean.worker request handler', () => {
  it('cleans JPEG, prepares transferables including thumbnail, and zero-fills input buffer', async () => {
    const dirtyJpeg = createSyntheticJpeg({ orientation: 1, includeThumbnail: true });
    const reqBuf = new Uint8Array(dirtyJpeg).buffer;

    const { response, transferables } = await handleCleanWorkerRequest(
      { id: 'job-jpeg', buffer: reqBuf, options: { stripIccProfile: true } },
      dummyAdapter,
    );

    expect(response.id).toBe('job-jpeg');
    expect(response.outcome.ok).toBe(true);
    expect(transferables.length).toBe(2);
    // Transferred input buffer must be wiped to zeroes after cleaning
    expect(new Uint8Array(reqBuf).every((b) => b === 0)).toBe(true);
  });

  it('routes clean PDF requests and rejects JPEG+PDF polyglots with zero-fill', async () => {
    const dirtyPdf = await createSyntheticDirtyPdf();
    const pdfBuf = new Uint8Array(dirtyPdf).buffer;

    const pdfRes = await handleCleanWorkerRequest(
      { id: 'job-pdf', buffer: pdfBuf, options: { stripIccProfile: true } },
      dummyAdapter,
    );
    expect(pdfRes.response.outcome.ok).toBe(true);
    expect(pdfRes.transferables.length).toBe(1);
    expect(new Uint8Array(pdfBuf).every((b) => b === 0)).toBe(true);

    const jpeg = createSyntheticJpeg();
    const poly = new Uint8Array(jpeg.length + 12);
    poly.set(jpeg.subarray(0, 2), 0);
    poly.set([0xff, 0xfe, 0x00, 0x0a], 2);
    poly.set(new TextEncoder().encode('%PDF-1.7'), 6);
    poly.set(jpeg.subarray(2), 14);
    const polyBuf = poly.buffer.slice(0);

    const polyRes = await handleCleanWorkerRequest(
      { id: 'job-poly', buffer: polyBuf, options: { stripIccProfile: true } },
      dummyAdapter,
    );
    expect(polyRes.response.outcome.ok).toBe(false);
    if (!polyRes.response.outcome.ok) {
      expect(polyRes.response.outcome.code).toBe('UNSUPPORTED_FORMAT');
    }
    expect(polyRes.transferables).toEqual([]);
    expect(new Uint8Array(polyBuf).every((b) => b === 0)).toBe(true);
  });

  it('handles redaction requests and transfers cleaned pixel output', async () => {
    const cleanJpeg = buildCleanSampleJpeg();
    const reqBuf = new Uint8Array(cleanJpeg).buffer;

    const { response, transferables } = await handleCleanWorkerRequest(
      {
        action: 'redact',
        id: 'job-redact',
        buffer: reqBuf,
        sourceFormat: 'jpeg',
        regions: [{ x: 0, y: 0, width: 4, height: 4, mode: 'blackout' }],
        options: { stripIccProfile: true },
      },
      dummyAdapter,
    );

    expect(response.outcome.ok).toBe(true);
    expect(transferables.length).toBe(1);
    expect(new Uint8Array(reqBuf).every((b) => b === 0)).toBe(true);
  });
});
