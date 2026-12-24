import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { publicRoutes } from '../lib/site';
import { defaultLocale, locales } from '../i18n/routing';

type RouteCase = { path: string; name: string };

function localizedPath(path: string, locale: string): string {
  if (locale === defaultLocale) return path;
  return path === '/' ? `/${locale}` : `/${locale}${path}`;
}

const routeCases: RouteCase[] = [
  ...publicRoutes.flatMap(({ path, locales: routeLocales }) =>
    routeLocales.map((locale) => ({
      path: localizedPath(path, locale),
      name: `${path} [${locale}]`,
    })),
  ),
  { path: '/admin/emergency', name: '/admin/emergency [en]' },
  { path: '/admin/emergency', name: '/admin/emergency [es]' },
];

async function scanPage(page: import('@playwright/test').Page, routePath: string) {
  const results = await new AxeBuilder({ page }).analyze();
  const seriousOrCritical = results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => `${routePath} :: ${violation.id} (${violation.impact})`);

  expect(
    seriousOrCritical,
    `Serious/critical axe violations:\n${seriousOrCritical.join('\n')}`,
  ).toEqual([]);
}

for (const { path, name } of routeCases) {
  test(`${name} should have no serious or critical accessibility violations`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState('domcontentloaded');
    await scanPage(page, path);
  });
}

test('Markets page (/markets) should have no serious or critical accessibility violations at mobile width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/markets');
  await page.waitForLoadState('domcontentloaded');
  await scanPage(page, '/markets (mobile)');
});

test('Wallet picker open state on /markets should have no serious or critical accessibility violations', async ({ page }) => {
  await page.goto('/markets');
  await page.waitForLoadState('domcontentloaded');
  const connectButton = page.getByRole('button', { name: /connect/i }).first();
  await connectButton.click();
  await page.waitForSelector('[role="dialog"]');
  await scanPage(page, '/markets (wallet picker open)');
});
