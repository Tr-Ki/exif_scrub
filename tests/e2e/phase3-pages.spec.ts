import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('Threat Model and Self-Verification pages render honestly, expose meta CSP, leak zero requests, and pass WCAG AA', async ({
  page,
}) => {
  const runtimeRequests: string[] = [];
  const consoleErrors: string[] = [];
  let runtimeStarted = false;

  page.on('request', (req) => {
    if (runtimeStarted) {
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

  // Navigate to Threat Model page
  await page.getByRole('button', { name: 'Mô hình mối đe dọa' }).click();
  await expect(page.getByRole('heading', { name: /Mô hình mối đe dọa/ })).toBeVisible();
  await expect(page.getByText(/Chữ ký số & Biểu mẫu PDF/)).toBeVisible();
  await expect(page.getByText(/Nội dung chữ, ảnh & tên font nhúng trong trang PDF/)).toBeVisible();
  await expect(page.getByText(/PDF nén kiểu zip-bomb/)).toBeVisible();

  const axeThreat = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axeThreat.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

  // Navigate to Self-Verification page (Light mode)
  await page.getByRole('button', { name: 'Tự kiểm chứng' }).click();
  await expect(page.getByRole('heading', { name: /Tự kiểm chứng/ })).toBeVisible();
  await expect(page.getByText(/Thẻ <meta> CSP hiện hành đang khóa connect-src 'none'/)).toBeVisible();
  await expect(page.getByText(/Giới hạn kỹ thuật của <meta> CSP so với HTTP Header/)).toBeVisible();
  await expect(page.getByText(/Phạm vi chạy ngoại tuyến \(PWA\)/)).toBeVisible();

  const axeVerifyLight = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axeVerifyLight.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

  // Check Dark mode WCAG AA on Self-Verification page too
  await page.getByRole('button', { name: /Chuyển sang giao diện/ }).click();
  const axeVerifyDark = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axeVerifyDark.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

  expect(runtimeRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
