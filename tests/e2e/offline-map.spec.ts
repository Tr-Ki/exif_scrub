import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { buildBaselineGrayJpegBody, createSyntheticJpeg } from '../fixtures/generate-fixtures';

// Public landmark only (Hoan Kiem Lake, Hanoi)
const LANDMARK_LAT = 21.028511;
const LANDMARK_LON = 105.854165;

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

test('renders offline Natural Earth SVG map lazily with 0 external requests, keyboard zoom, WCAG AA, and opt-in OSM link', async ({
  page,
}) => {
  const runtimeRequests: string[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  let runtimeStarted = false;

  page.on('request', (req) => {
    if (runtimeStarted) {
      runtimeRequests.push(req.url());
    }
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
  await page.waitForLoadState('networkidle');
  runtimeStarted = true;

  const gpsJpeg = createSyntheticJpeg({
    orientation: 1,
    includeThumbnail: false,
    gpsLatDeg: LANDMARK_LAT,
    gpsLonDeg: LANDMARK_LON,
  });

  await page.locator('input[type="file"]').setInputFiles({
    name: 'hoan-kiem-public-landmark.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(gpsJpeg),
  });

  await expect(page.getByText('Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng')).toBeVisible({
    timeout: 15000,
  });

  // Map lazy chunk must NOT be requested before user clicks to open the map panel
  expect(runtimeRequests.some((u) => u.includes('offline-map-lazy'))).toBe(false);

  const openMapBtn = page.getByRole('button', { name: /Xem bản đồ vị trí lộ ra/ });
  await expect(openMapBtn).toBeVisible();
  await openMapBtn.click();

  // Wait for lazy SVG map panel to render
  const mapSvg = page.getByRole('img', { name: /Bản đồ vector ngoại tuyến tại tọa độ/ });
  await expect(mapSvg).toBeVisible({ timeout: 10000 });

  // Verify accessible <title>, <desc>, Natural Earth paths, regional disclaimer, and accuracy scale comparison
  await expect(mapSvg.locator('title')).toContainText('21.028511, 105.854165');
  await expect(mapSvg.locator('desc')).toContainText('Natural Earth');
  expect(await mapSvg.locator('path.map-country-path').count()).toBeGreaterThan(0);
  expect(await mapSvg.locator('path.map-province-path').count()).toBeGreaterThan(0);
  await expect(page.getByText(/Bản đồ ngoại tuyến chỉ cho thấy khu vực/)).toBeVisible();
  await expect(page.getByText(/đã được lược giản.*ngoài khu vực Đông Nam Á/)).toBeVisible();
  await expect(page.getByText('Ước lượng ±15 m (ảnh không ghi độ chính xác)')).toBeVisible();
  await expect(page.getByText('1 căn nhà (~12 m)', { exact: true })).toBeVisible();
  await expect(page.getByText('1 con phố (~150 m)', { exact: true })).toBeVisible();

  // Test keyboard zoom (+, -, 0) on the focused interactive map stage
  const mapStage = page.getByRole('group', { name: /Khung bản đồ tương tác/ });
  await mapStage.focus();
  await expect(page.getByText(/Thu phóng 32×/)).toBeVisible();
  await page.keyboard.press('Equal');
  await expect(page.getByText(/Thu phóng 64×/)).toBeVisible();
  await page.keyboard.press('0');
  await expect(page.getByText(/Thu phóng 32×/)).toBeVisible();
  await page.keyboard.press('Minus');
  await expect(page.getByText(/Thu phóng 16×/)).toBeVisible();
  await page.keyboard.press('0');
  await expect(page.getByText(/Thu phóng 32×/)).toBeVisible();

  // Verify OpenStreetMap opt-in external link & warning (never Google Maps, zero iframe)
  await expect(page.getByText(/Tọa độ sẽ được gửi cho OpenStreetMap khi bạn mở/)).toBeVisible();
  const osmLink = page.getByRole('link', { name: /Xem trên bản đồ trực tuyến \(OpenStreetMap\)/ });
  await expect(osmLink).toBeVisible();
  await expect(osmLink).toHaveAttribute('target', '_blank');
  await expect(osmLink).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(osmLink).toHaveAttribute(
    'href',
    'https://www.openstreetmap.org/?mlat=21.028511&mlon=105.854165#map=17/21.028511/105.854165',
  );
  expect(await page.locator('iframe').count()).toBe(0);

  // Confirm 0 external network requests when opening the offline map
  const nonLocalRequests = runtimeRequests.filter((u) => !u.startsWith('http://127.0.0.1:4173/'));
  expect(nonLocalRequests).toEqual([]);
  expect(runtimeRequests.some((u) => u.includes('offline-map-lazy'))).toBe(true);

  // Check WCAG 2.2 AA in Light Mode & Dark Mode
  const axeLight = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axeLight.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

  await page.getByRole('button', { name: /Chuyển sang giao diện/ }).click();
  const axeDark = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axeDark.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

  // Delete image -> coordinates disappear from DOM, URL hash stays empty, localStorage stays empty
  await page.getByRole('button', { name: /Xóa tệp hoan-kiem-public-landmark\.jpg/ }).click();
  await expect(mapSvg).toHaveCount(0);
  expect(await page.evaluate(() => window.location.hash)).toBe('');
  expect(await page.evaluate(() => window.localStorage.length)).toBe(0);

  // Upload a clean image without GPS -> offline map and OpenStreetMap link must stay hidden
  await page.locator('input[type="file"]').setInputFiles({
    name: 'clean-no-gps.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(buildCleanSampleJpeg()),
  });
  await expect(page.getByText('Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng')).toBeVisible();
  await expect(page.getByRole('button', { name: /Xem bản đồ vị trí lộ ra/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Xem trên bản đồ trực tuyến/ })).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
