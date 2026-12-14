import { expect, type Page, test } from '@playwright/test';
import { createSyntheticQrRgba } from '../fixtures/generate-qr-fixture';

async function rgbaToPngBuffer(
  page: Page,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<Buffer> {
  const bytes = await page.evaluate(
    async ({ pixels, w, h }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d unavailable');
      ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels), w, h), 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((b) => {
          if (b) {
            resolve(b);
          } else {
            reject(new Error('toBlob failed'));
          }
        }, 'image/png');
      });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    },
    { pixels: Array.from(rgba), w: width, h: height },
  );
  return Buffer.from(bytes);
}

async function renderSyntheticPiiPngBuffer(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 760;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText('SDT: 0912.345.678', 32, 70);
    ctx.fillText('Email: user.test@example.vn', 32, 130);
    ctx.fillText('CCCD: 079095012345', 32, 190);
    ctx.fillText('Bien so: 29A-123.45', 32, 250);
    ctx.fillText('STK VCB: 1012345678', 32, 310);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => {
        if (b) {
          resolve(b);
        } else {
          reject(new Error('toBlob failed'));
        }
      }, 'image/png');
    });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return Buffer.from(bytes);
}

test('local QR/barcode and offline vie+eng OCR suggest regions on demand under connect-src none with zero external requests', async ({
  page,
}) => {
  test.setTimeout(60000);

  const unexpectedRequests: string[] = [];
  const failedRequests: string[] = [];
  const consoleErrors: string[] = [];
  let runtimeStarted = false;

  page.on('request', (req) => {
    if (!runtimeStarted) return;
    const url = req.url();
    if (req.method() !== 'GET' || !url.startsWith('http://127.0.0.1:4173/assets/')) {
      if (!url.startsWith('blob:') && !url.startsWith('data:')) {
        unexpectedRequests.push(`${req.method()} ${url}`);
      }
    }
  });
  page.on('requestfailed', (req) => {
    failedRequests.push(`${req.method()} ${req.url()} (${req.failure()?.errorText ?? 'failed'})`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  await page.addInitScript(() => {
    (window as unknown as { __cspViolations?: string[] }).__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __cspViolations?: string[] }).__cspViolations?.push(
        `${e.violatedDirective}:${e.blockedURI}`,
      );
    });
  });

  await page.goto('/');
  await page.waitForLoadState('networkidle');

  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("connect-src 'none'");
  runtimeStarted = true;

  // 1) QR code detection -> suggestion-only, must require manual confirmation
  const qrFixture = createSyntheticQrRgba('EXIFSCRUB-QR-1');
  const qrPng = await rgbaToPngBuffer(page, qrFixture.rgba, qrFixture.width, qrFixture.height);
  await page.locator('input[type="file"]').setInputFiles({
    name: 'qr-sample.png',
    mimeType: 'image/png',
    buffer: qrPng,
  });

  await expect(page.getByText(/Đã xác minh: 0 trường GPS/)).toBeVisible();
  await page.getByRole('tab', { name: 'Che vùng nhạy cảm' }).click();
  await page.getByRole('button', { name: /Quét QR \/ mã vạch/ }).click();

  await expect(page.getByText(/Gợi ý vùng nhạy cảm \(1\)/)).toBeVisible({ timeout: 10000 });
  // Must remain suggestion-only until user confirms
  await expect(page.getByText(/Vùng #1:/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Xác nhận che' }).first().click();
  await expect(page.getByText(/Vùng #1:/)).toBeVisible();

  // Clear first file and upload synthetic text image for offline vie+eng OCR under connect-src 'none'
  await page.getByRole('button', { name: 'Xóa tất cả & giải phóng RAM' }).click();
  const piiPng = await renderSyntheticPiiPngBuffer(page);
  await page.locator('input[type="file"]').setInputFiles({
    name: 'synthetic-pii-card.png',
    mimeType: 'image/png',
    buffer: piiPng,
  });

  await expect(page.getByText(/Đã xác minh: 0 trường GPS/)).toBeVisible();
  await page.getByRole('tab', { name: 'Che vùng nhạy cảm' }).click();

  const ocrButton = page.getByRole('button', { name: /Quét chữ nhạy cảm OCR/ });
  await expect(ocrButton).toContainText('5.7 MB');
  await ocrButton.click();

  await expect(page.getByText(/Gợi ý vùng nhạy cảm \(\d+\)/)).toBeVisible({ timeout: 45000 });
  // Ensure suggestions are never auto-applied
  await expect(page.getByText(/Vùng #1:/)).toHaveCount(0);

  const storageCounts = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
  }));
  expect(storageCounts).toEqual({ local: 0, session: 0 });
  const cspViolations = await page.evaluate(
    () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [],
  );
  expect(cspViolations).toEqual([]);
  expect(failedRequests).toEqual([]);
  expect(unexpectedRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
