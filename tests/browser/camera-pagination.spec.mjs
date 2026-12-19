import { test, expect } from '@playwright/test';

const card = (page) => page.locator('sightline-card');

test.beforeEach(async ({ page }) => {
  page.previewErrors = [];
  page.on('pageerror', (error) => page.previewErrors.push(error.message));
  await page.goto('/?cameras=3');
  await expect(card(page).locator('#cam-grid ha-camera-stream')).toHaveCount(3);
});

test.afterEach(async ({ page }) => {
  expect(page.previewErrors, 'Unhandled browser errors').toEqual([]);
});

test('Multiview page size limits mounted players and pagination swaps the page', async ({ page }) => {
  const host = card(page);
  await host.evaluate((c) => c.setConfig({
    cameras: c._config.cameras,
    default_view: 'multiview',
    stream_type: 'hls',
    aspect_ratio: '16:9',
    multiview: { page_size: 2, pagination: true },
  }));

  await expect(host.locator('#grid-pager')).toBeVisible();
  await expect(host.locator('.grid-page-label')).toHaveCount(0);
  await expect(host.locator('.grid-page-dot')).toHaveCount(2);
  await expect(host.locator('.grid-page-dot').nth(0)).toHaveAttribute('title', 'Cameras 1–2');
  await expect(host.locator('.grid-page-dot').nth(1)).toHaveAttribute('title', 'Camera 3');
  await expect(host.locator('.grid-page-dot.active')).toHaveAttribute('aria-label', 'Page 1 of 2: cameras 1–2');
  await expect(host.locator('.grid-page-dot.active')).toHaveAttribute('aria-current', 'page');
  await expect(host.locator('#cam-grid .grid-slot:not(.placeholder)')).toHaveCount(2);
  await expect(host.locator('#cam-grid ha-camera-stream')).toHaveCount(2);
  await expect(host.locator('#cam-grid .grid-label')).toHaveText(['Front Door', 'Driveway']);

  await host.locator('.grid-page-dot').nth(1).click();
  await expect(host.locator('.grid-page-dot.active')).toHaveAttribute('aria-label', 'Page 2 of 2: cameras 3–3');
  await expect(host.locator('#cam-grid .grid-slot:not(.placeholder)')).toHaveCount(1);
  await expect(host.locator('#cam-grid ha-camera-stream')).toHaveCount(1);
  await expect(host.locator('#cam-grid .grid-label')).toHaveText(['Garden']);

  await host.locator('.grid-page-btn[aria-label="Previous camera page"]').click();
  await expect(host.locator('.grid-page-dot.active')).toHaveAttribute('aria-label', 'Page 1 of 2: cameras 1–2');
  await expect(host.locator('#cam-grid ha-camera-stream')).toHaveCount(2);
});

test('disabling Multiview pagination mounts every configured camera', async ({ page }) => {
  const host = card(page);
  await host.evaluate((c) => c.setConfig({
    cameras: c._config.cameras,
    default_view: 'multiview',
    stream_type: 'hls',
    aspect_ratio: '16:9',
    multiview: { page_size: 2, pagination: false },
  }));

  await expect(host.locator('#grid-pager')).toBeHidden();
  await expect(host.locator('#cam-grid ha-camera-stream')).toHaveCount(3);
});
