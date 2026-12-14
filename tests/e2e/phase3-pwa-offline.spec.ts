import { expect, test } from '@playwright/test';
import exifr from 'exifr';
import { createSyntheticJpeg } from '../fixtures/generate-fixtures';

test('caches static app shell cleanly (excluding OCR lazy chunks) and cleans JPEG completely offline', async ({
  context,
  page,
}) => {
  const failed: string[] = [];
  const errors: string[] = [];
  page.on('requestfailed', (req) => failed.push(`${req.url()} :: ${req.failure()?.errorText}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto('/');
  await page.waitForLoadState('networkidle');

  // Wait for Service Worker registration & activation (built into dist/sw.js)
  const cacheKeys = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) {
      throw new Error('Service Worker API unavailable');
    }
    const reg = await navigator.serviceWorker.ready;
    if (!reg.active) {
      throw new Error('Service Worker did not activate');
    }
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => {
        navigator.serviceWorker.addEventListener(
          'controllerchange',
          () => {
            resolve();
          },
          { once: true },
        );
        setTimeout(() => {
          resolve();
        }, 3000);
      });
    }
    const names = await caches.keys();
    const urls: string[] = [];
    for (const name of names) {
      const cache = await caches.open(name);
      const reqs = await cache.keys();
      for (const r of reqs) {
        urls.push(new URL(r.url).pathname);
      }
    }
    return urls;
  });

  // Verify static shell precached and heavy OCR (~5.7 MB) NOT precached upfront
  expect(cacheKeys.some((p) => p === '/' || p === '/index.html')).toBe(true);
  expect(cacheKeys.some((p) => p.includes('clean.worker'))).toBe(true);
  expect(cacheKeys.some((p) => p.includes('ocr-lazy') || p.includes('ocr.worker'))).toBe(false);

  // Switch browser context offline and reload the app
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'ExifScrub' })).toBeVisible();
  expect(failed).toEqual([]);
  expect(errors).toEqual([]);

  // Process a dirty JPEG with GPS + embedded thumbnail completely offline
  const jpeg = createSyntheticJpeg({ orientation: 1, includeThumbnail: true });
  await page.locator('input[type="file"]').setInputFiles({
    name: 'offline-photo.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(jpeg),
  });

  await expect(page.getByText('Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng')).toBeVisible({
    timeout: 15000,
  });

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: /Tải ảnh sạch/ }).click(),
  ]);
  const path = await download.path();
  expect(path).toBeTruthy();
  if (path) {
    const { readFileSync } = await import('node:fs');
    const outBytes = new Uint8Array(readFileSync(path));
    expect(await exifr.parse(outBytes, { gps: true }).catch(() => undefined)).toBeUndefined();
    expect(await exifr.thumbnail(outBytes)).toBeUndefined();
  }

  // Confirm Cache Storage contains ZERO user images, PDFs, or blob URLs
  const postRunCachedUrls = await page.evaluate(async () => {
    const names = await caches.keys();
    const entries: string[] = [];
    for (const name of names) {
      const cache = await caches.open(name);
      const reqs = await cache.keys();
      for (const r of reqs) {
        entries.push(r.url);
      }
    }
    return entries;
  });

  expect(postRunCachedUrls.some((u) => u.startsWith('blob:') || /\.(jpg|jpeg|png|webp|heic|pdf)$/i.test(u))).toBe(
    false,
  );
  await context.setOffline(false);
});
