import { test, expect, Page } from '@playwright/test';
import { getPublicRoutePaths } from '../lib/site';

const VIEWPORTS: Array<{ width: number; height: number; label: string }> = [
  { width: 320, height: 800, label: '320' },
  { width: 360, height: 800, label: '360' },
  { width: 390, height: 844, label: '390' },
  { width: 768, height: 1024, label: '768' },
];

const ROUTES = getPublicRoutePaths();

async function getHorizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const body = document.body;
    const width = Math.max(doc.scrollWidth, body?.scrollWidth ?? 0);
    return Math.max(0, width - window.innerWidth);
  });
}

for (const viewport of VIEWPORTS) {
  test.describe(`viewport ${viewport.label}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const route of ROUTES) {
      test(`no horizontal overflow on ${route}`, async ({ page }) => {
        await page.goto(route);
        await expect(page.locator('main')).toBeVisible();
        const overflow = await getHorizontalOverflow(page);
        expect(overflow, `horizontal overflow on ${route} at ${viewport.width}px`).toBe(0);
      });
    }
  });
}

test.describe('mobile navigation', () => {
  test.use({ viewport: { width: 320, height: 800 } });

  test('primary navigation links are reachable by keyboard', async ({ page }) => {
    await page.goto('/');

    const brandLink = page.getByRole('link', { name: /Stellar/i }).first();
    const menuButton = page.getByRole('button', { name: /^Menu$/i });

    await brandLink.focus();
    await page.keyboard.press('Tab');
    await expect(menuButton).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menuButton).toHaveAttribute('aria-expanded', 'true');

    const navigation = page.getByRole('navigation', { name: 'Mobile navigation' });
    const navigationLinks = [
      navigation.getByRole('link', { name: /^Markets$/i }),
      navigation.getByRole('link', { name: /^History$/i }),
      navigation.getByRole('link', { name: /^Flash loans$/i }),
      navigation.getByRole('link', { name: /^Liquidate$/i }),
      navigation.getByRole('link', { name: /^AMM$/i }),
      navigation.getByRole('link', { name: /^Governance$/i }),
      navigation.getByRole('link', { name: /^Docs$/i }),
    ];

    for (const link of navigationLinks) {
      await page.keyboard.press('Tab');
      await expect(link).toBeFocused();
    }
  });
});

test.describe('markets trade sheet', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('opens and closes the trade sheet from a market card', async ({ page }) => {
    await page.goto('/markets');

    const tradeButtons = page.getByRole('button', { name: /^Trade XLM$/i });
    await expect(tradeButtons.first()).toBeVisible();

    // Playwright scrolls the button into view on click, so do that first and
    // measure the page position the user actually sees before opening the sheet.
    await tradeButtons.first().scrollIntoViewIfNeeded();
    const scrollYbefore = await page.evaluate(() => window.scrollY);
    await tradeButtons.first().click();

    const sheet = page.getByTestId('trade-sheet');
    await expect(sheet).toBeVisible();

    const box = await sheet.boundingBox();
    expect(box).not.toBeNull();
    const viewport = page.viewportSize();
    if (box && viewport) {
      expect(box.y).toBeLessThan(viewport.height);
      expect(box.y + box.height).toBeGreaterThan(0);
    }

    const closeButton = page.getByTestId('trade-sheet-close');
    await closeButton.click();
    await expect(sheet).toBeHidden();

    const scrollYAfter = await page.evaluate(() => window.scrollY);
    expect(Math.abs(scrollYAfter - scrollYbefore)).toBeLessThanOrEqual(2);
  });
});
