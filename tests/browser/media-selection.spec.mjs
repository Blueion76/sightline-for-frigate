import { expect, test } from '@playwright/test';

for (const layout of ['desktop', 'mobile']) {
  test.describe(layout, () => {
    const mobile = layout === 'mobile';
    if (mobile) test.use({viewport:{width:390,height:844}, hasTouch:true, isMobile:true});

    for (const tab of ['clips', 'reviews']) {
      test(`${tab} identifies the current row through refresh and clears it on Live`, async ({page}) => {
        await page.goto(`/?viewport=${layout}&theme=${mobile ? 'light' : 'dark'}&cameras=1`);
        const card = page.locator('sightline-card');
        const tabButton = card.locator(`[data-gallery-tab="${tab}"]`);
        const grid = card.locator('.media-gallery-grid');
        const currentRows = grid.locator('[aria-current="true"]');
        await expect(grid.locator('[data-ev]').first()).toBeVisible();
        if (tab === 'reviews') await tabButton.click();

        const isReview = tab === 'reviews';
        const rows = grid.locator(isReview ? '[data-review-open]' : '[data-ev]');
        const key = isReview ? 'data-review-id' : 'data-ev';
        const first = grid.locator(`[${key}="${await rows.first().getAttribute(key)}"]`);
        const second = grid.locator(`[${key}="${await rows.nth(1).getAttribute(key)}"]`);
        const rowContent = isReview ? '.rev-inf' : '.ei';
        await expect(currentRows).toHaveCount(0);
        const inactiveBorder = await first.evaluate(row => getComputedStyle(row).borderColor);

        if (mobile) await first.locator(rowContent).tap();
        else await first.locator(rowContent).click();
        await page.mouse.move(2, 2);
        await expect(card.locator('#viewer video')).toBeVisible();
        await expect(first).toHaveAttribute('aria-current', 'true');
        await expect(currentRows).toHaveCount(1);
        await expect(first).toHaveCSS('border-width', '1px');
        expect(await first.evaluate(row => getComputedStyle(row).borderColor)).not.toBe(inactiveBorder);

        const refreshed = await page.evaluate(async tab => {
          const card = window.preview.card;
          const row = card.shadowRoot.querySelector('.media-gallery-grid [aria-current="true"]');
          if (tab === 'reviews') await card._loadReviews();
          else await card._loadWindow(true);
          card._renderGallery();
          return !row.isConnected;
        }, tab);
        expect(refreshed).toBe(true);
        await expect(first).toHaveAttribute('aria-current', 'true');

        if (mobile) await second.locator(rowContent).tap();
        else await second.locator(rowContent).click();
        await expect(second).toHaveAttribute('aria-current', 'true');
        await expect(currentRows).toHaveCount(1);

        await card.locator('[data-gallery-tab="live"]').click();
        await tabButton.click();
        await expect(rows.first()).toBeVisible();
        await expect(currentRows).toHaveCount(0);
      });
    }
  });
}
