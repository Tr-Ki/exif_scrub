import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { PDFDocument, PDFName } from 'pdf-lib';
import { createSyntheticDirtyPdf } from '../fixtures/generate-pdf-fixtures';

test('rewrites synthetic dirty PDF cleanly, downloads exif-scrub-*.pdf, and makes zero external requests', async ({
  page,
}) => {
  const unexpectedRequests: string[] = [];
  const consoleErrors: string[] = [];
  let runtimeStarted = false;

  page.on('request', (req) => {
    const url = req.url();
    if (!runtimeStarted) {
      return;
    }
    if (req.method() !== 'GET' || !url.startsWith('http://127.0.0.1:4173/assets/')) {
      if (!url.startsWith('blob:') && !url.startsWith('data:')) {
        unexpectedRequests.push(`${req.method()} ${url}`);
      }
    }
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  await page.goto('/');
  await page.waitForLoadState('networkidle');
  runtimeStarted = true;

  const dirtyPdf = await createSyntheticDirtyPdf();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'secret-contract.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(dirtyPdf),
  });

  await expect(page.getByText(/Đã xác minh PDF \(1 trang\): 0 Info, 0 XMP/)).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('Nguyen Van A')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Che vùng nhạy cảm' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'So sánh Trước / Sau' }).click();
  await expect(page.getByText(/Nội dung văn bản và ảnh hiển thị bên trong trang PDF vẫn giữ nguyên/)).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: /Tải PDF sạch/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^exif-scrub-[0-9a-f]{24}\.pdf$/);

  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();
  if (!downloadPath) {
    throw new Error('Download path missing');
  }
  const outBytes = new Uint8Array(readFileSync(downloadPath));
  const outDoc = await PDFDocument.load(outBytes, { updateMetadata: false });
  expect(outDoc.context.trailerInfo.Info).toBeUndefined();
  expect(outDoc.context.trailerInfo.ID).toBeUndefined();
  expect(outDoc.catalog.has(PDFName.of('Metadata'))).toBe(false);
  expect(outDoc.catalog.has(PDFName.of('OpenAction'))).toBe(false);
  expect(outDoc.getPageCount()).toBe(1);

  expect(unexpectedRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
