import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { createSyntheticJpeg } from '../fixtures/generate-fixtures';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];

test('has zero critical or serious WCAG 2.2 AA violations in light and dark modes', async ({ page }) => {
  await page.goto('/');

  // 1. Light mode empty state
  const emptyResults = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const emptySerious = emptyResults.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  expect(emptySerious).toEqual([]);

  // 2. Light mode with exposure table populated
  const jpeg = createSyntheticJpeg({ orientation: 1, includeThumbnail: true });
  await page.locator('input[type="file"]').setInputFiles({
    name: 'sample.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(jpeg),
  });
  await expect(page.getByText('Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng')).toBeVisible();

  const lightResults = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const lightSerious = lightResults.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  expect(lightSerious).toEqual([]);

  // 3. Dark mode with Before/After compare view
  await page.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click();
  await page.getByRole('tab', { name: 'So sánh Trước / Sau' }).click();
  const darkResults = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const darkSerious = darkResults.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  expect(darkSerious).toEqual([]);
});
