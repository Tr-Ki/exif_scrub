import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import exifr from 'exifr';
import { unzipSync } from 'fflate';
import {
  createSyntheticJpeg,
  createSyntheticPng,
  createSyntheticWebp,
} from '../fixtures/generate-fixtures';

const ARTIFACT_DIR = 'C:/Users/ASUS/.gemini/antigravity/brain/58fe52d6-9eb2-48e6-aa94-44f6e99d6cd3';

test('processes JPEG (Orientation=6), PNG, and WebP locally with zero network leaks and verified outputs', async ({
  page,
}) => {
  const allRequests: Array<{ url: string; method: string; phase: 'initial' | 'runtime'; postDataSize: number }> = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  let phase: 'initial' | 'runtime' = 'initial';

  page.on('request', (req) => {
    const postData = req.postDataBuffer();
    allRequests.push({
      url: req.url(),
      method: req.method(),
      phase,
      postDataSize: postData ? postData.byteLength : 0,
    });
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'ExifScrub' })).toBeVisible();

  // Verify strict CSP meta tag is present
  const cspContent = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(cspContent).toContain("connect-src 'none'");
  expect(cspContent).toContain("script-src 'self' 'wasm-unsafe-eval'");

  // Wait briefly so initial assets settle, then switch tracking phase to runtime
  await page.waitForLoadState('networkidle');
  phase = 'runtime';

  const jpeg = createSyntheticJpeg({ orientation: 6, includeThumbnail: true });
  const png = createSyntheticPng();
  const webp = createSyntheticWebp();

  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles([
    { name: 'IMG_20260115_SECRET_HOME.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg) },
    { name: 'secret-doc.png', mimeType: 'image/png', buffer: Buffer.from(png) },
    { name: 'vacation.webp', mimeType: 'image/webp', buffer: Buffer.from(webp) },
  ]);

  // All 3 files must finish and verify 0 sensitive tags
  const verifiedBadges = page.getByText('Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng');
  await expect(verifiedBadges).toHaveCount(3, { timeout: 15000 });

  // Exposure table checks (plain-text GPS, device, embedded thumbnail warning)
  await expect(page.getByText('10.000000° N, 106.000000° E').first()).toBeVisible();
  await expect(page.getByText('TestCam Corp ExifScrub-Synth-X1').first()).toBeVisible();
  await expect(page.getByText('Hiển thị tọa độ văn bản — không nhúng bản đồ bên thứ ba').first()).toBeVisible();

  // Capture Light Mode screenshot (with exposure table visible)
  await page.screenshot({
    path: join(ARTIFACT_DIR, 'exif-scrub-phase1-light.png'),
    fullPage: true,
  });

  // Switch first card to Before/After Compare tab & verify orientation-6 rotated dimensions (8x16)
  const firstCard = page.locator('li.file-card').first();
  await firstCard.getByRole('tab', { name: 'So sánh Trước / Sau' }).click();
  const afterImg = firstCard.getByRole('img', { name: /Ảnh đã xóa metadata exif-scrub-/ });
  await expect(afterImg).toBeVisible();
  const dims = await afterImg.evaluate((el) => {
    const img = el as HTMLImageElement;
    return { w: img.naturalWidth, h: img.naturalHeight };
  });
  expect(dims.w).toBe(8);
  expect(dims.h).toBe(16);

  // Switch to Dark Mode and capture Dark Mode screenshot (with Before/After compare visible)
  await page.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({
    path: join(ARTIFACT_DIR, 'exif-scrub-phase1-dark.png'),
    fullPage: true,
  });

  // Single file download: randomized filename without original filename leak
  const [singleDownload] = await Promise.all([
    page.waitForEvent('download'),
    firstCard.getByRole('link', { name: /Tải ảnh sạch/ }).click(),
  ]);
  expect(singleDownload.suggestedFilename()).toMatch(/^exif-scrub-[0-9a-f]{24}\.jpg$/);
  expect(singleDownload.suggestedFilename()).not.toContain('SECRET_HOME');

  // Batch ZIP download: randomized zip name + verify contents have 0 GPS
  const [zipDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Tải tất cả \(\.zip\)/ }).click(),
  ]);
  expect(zipDownload.suggestedFilename()).toMatch(/^exif-scrub-batch-[0-9a-f]{24}\.zip$/);
  const zipPath = await zipDownload.path();
  expect(zipPath).toBeTruthy();
  if (zipPath) {
    const zipBytes = new Uint8Array(readFileSync(zipPath));
    const unzipped = unzipSync(zipBytes);
    const names = Object.keys(unzipped);
    expect(names).toHaveLength(3);
    for (const name of names) {
      expect(name).toMatch(/^exif-scrub-[0-9a-f]{24}\.(jpg|png|webp)$/);
      const fileData = unzipped[name];
      if (fileData && name.endsWith('.jpg')) {
        expect(await exifr.parse(fileData, { gps: true }).catch(() => undefined)).toBeUndefined();
        expect(await exifr.thumbnail(fileData)).toBeUndefined();
      }
    }
  }

  // Clear all & confirm list resets cleanly
  await page.getByRole('button', { name: /Xóa tất cả/ }).click();
  await expect(page.locator('li.file-card')).toHaveCount(0);

  // Hard Network & Console Privacy Assertions
  const externalRequests = allRequests.filter(
    (r) => !r.url.startsWith('http://127.0.0.1:4173/') && !r.url.startsWith('blob:') && !r.url.startsWith('data:'),
  );
  const runtimeHttpRequests = allRequests.filter(
    (r) => r.phase === 'runtime' && (r.url.startsWith('http://') || r.url.startsWith('https://')),
  );
  const payloadRequests = allRequests.filter((r) => r.postDataSize > 0);

  expect(externalRequests).toEqual([]);
  expect(runtimeHttpRequests).toEqual([]);
  expect(payloadRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
