import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import exifr from 'exifr';
import { createSyntheticJpeg } from '../fixtures/generate-fixtures';

test('manual blackout redaction bakes into pixels, strips EXIF/thumbnail, passes a11y, and leaks 0 network requests', async ({
  page,
}) => {
  const runtimeRequests: string[] = [];
  const consoleErrors: string[] = [];
  let runtimeStarted = false;

  page.on('request', (req) => {
    if (runtimeStarted && (req.url().startsWith('http://') || req.url().startsWith('https://'))) {
      runtimeRequests.push(`${req.method()} ${req.url()}`);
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

  const jpeg = createSyntheticJpeg({ orientation: 1, includeThumbnail: true });
  await page.locator('input[type="file"]').setInputFiles({
    name: 'sensitive-id.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(jpeg),
  });

  await expect(page.getByText('Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng')).toBeVisible();

  await page.getByRole('tab', { name: 'Che vùng nhạy cảm' }).click();
  await expect(page.getByRole('heading', { name: 'Che vùng nhạy cảm thủ công' })).toBeVisible();

  // Check WCAG 2.2 AA on redaction editor tab
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

  // Add region via keyboard-accessible button, verify undo/redo and list update
  await page.getByRole('button', { name: '+ Thêm khung bằng bàn phím' }).click();
  await expect(page.getByText(/Vùng #1:/)).toBeVisible();
  await page.getByRole('button', { name: 'Hoàn tác' }).click();
  await expect(page.getByText(/Vùng #1:/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Làm lại' }).click();
  await expect(page.getByText(/Vùng #1:/)).toBeVisible();

  // Apply redaction -> rebuilds from redacted pixels and revokes unredacted preview
  await page.getByRole('button', { name: /Áp dụng che & tạo ảnh sạch/ }).click();
  await expect(
    page.getByText('Bản xem trước ảnh gốc chưa che đã được giải phóng khỏi RAM ngay sau khi áp dụng che vùng nhạy cảm.'),
  ).toBeVisible({ timeout: 10000 });

  // Download redacted image and verify 0 EXIF/thumbnail + dark pixels in center region
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: /Tải ảnh sạch/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^exif-scrub-[0-9a-f]{24}\.jpg$/);
  const path = await download.path();
  expect(path).toBeTruthy();
  if (path) {
    const outBytes = new Uint8Array(readFileSync(path));
    expect(await exifr.parse(outBytes, { gps: true }).catch(() => undefined)).toBeUndefined();
    expect(await exifr.thumbnail(outBytes)).toBeUndefined();

    // Verify center pixel of redacted 16x8 JPEG is actually black (R,G,B <= 16 due to JPEG YCbCr)
    const centerPixel = await page.evaluate(async (arr) => {
      const blob = new Blob([new Uint8Array(arr)], { type: 'image/jpeg' });
      const bmp = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return null;
      }
      ctx.drawImage(bmp, 0, 0);
      const data = ctx.getImageData(Math.floor(bmp.width / 2), Math.floor(bmp.height / 2), 1, 1).data;
      bmp.close();
      return [data[0], data[1], data[2]];
    }, Array.from(outBytes));

    expect(centerPixel).not.toBeNull();
    if (centerPixel) {
      expect(centerPixel[0]).toBeLessThan(20);
      expect(centerPixel[1]).toBeLessThan(20);
      expect(centerPixel[2]).toBeLessThan(20);
    }
  }

  expect(runtimeRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
