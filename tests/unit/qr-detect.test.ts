import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectQrAndBarcodes } from '../../src/core/qr-detect';
import { createSyntheticQrRgba } from '../fixtures/generate-qr-fixture';

describe('Local QR & barcode detector', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('falls back to locally bundled jsQR when BarcodeDetector is unavailable and returns padded QR box', async () => {
    vi.stubGlobal('BarcodeDetector', undefined);
    const { rgba, width, height } = createSyntheticQrRgba('EXIFSCRUB-QR-1');

    const hits = await detectQrAndBarcodes({ data: rgba, width, height });
    expect(hits.length).toBeGreaterThanOrEqual(1);
    const qr = hits[0];
    expect(qr?.kind).toBe('qr-barcode');
    // Padded box must cover the full QR region [24..150, 24..150]
    expect(qr?.x).toBeLessThanOrEqual(24);
    expect(qr?.y).toBeLessThanOrEqual(24);
    expect((qr?.x ?? 0) + (qr?.width ?? 0)).toBeGreaterThanOrEqual(150);
    expect((qr?.y ?? 0) + (qr?.height ?? 0)).toBeGreaterThanOrEqual(150);
  });

  it('uses native BarcodeDetector when available for QR and 1D barcodes without duplicate overlap', async () => {
    class MockBarcodeDetector {
      detect(): Promise<Array<{ rawValue: string; format: string; boundingBox: DOMRectReadOnly }>> {
        return Promise.resolve([
          {
            rawValue: '1234567890128',
            format: 'ean_13',
            boundingBox: { x: 10, y: 180, width: 120, height: 40 } as DOMRectReadOnly,
          },
        ]);
      }
    }
    vi.stubGlobal('BarcodeDetector', MockBarcodeDetector);

    const { rgba, width, height } = createSyntheticQrRgba('EXIFSCRUB-QR-1');
    const hits = await detectQrAndBarcodes({ data: rgba, width, height });
    // Detects barcode via BarcodeDetector + QR via jsQR without crashing
    expect(hits.some((h) => h.labelVi.includes('Mã vạch') || h.labelVi.includes('QR'))).toBe(true);
    expect(hits.length).toBe(2);
  });
});
