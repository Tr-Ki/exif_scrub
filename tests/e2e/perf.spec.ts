import { expect, test } from '@playwright/test';
import { createLargeSyntheticJpeg } from '../fixtures/generate-fixtures';

test('processes 20MB+ JPEG in Web Worker without blocking main-thread UI interactions', async ({ page }) => {
  await page.goto('/');
  const largeJpeg = createLargeSyntheticJpeg(20 * 1024 * 1024);

  await page.locator('input[type="file"]').setInputFiles({
    name: 'large-20mb.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(largeJpeg),
  });

  // Main thread must remain responsive while Worker processes the 20MB+ image
  const t0 = Date.now();
  await page.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const uiLatencyMs = Date.now() - t0;
  expect(uiLatencyMs).toBeLessThan(1000);

  await expect(page.getByText('Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng')).toBeVisible({
    timeout: 20000,
  });
});
