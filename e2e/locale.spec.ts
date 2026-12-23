import { test, expect } from "@playwright/test";
import en from "../messages/en.json";
import es from "../messages/es.json";
import { buildMetadata } from "../lib/site";

const HOME_HEADING_ES = es.home.title.replace("{brand}", es.home.brand);

test.describe("locale routing", () => {
  test("/en/markets redirects to /markets", async ({ page }) => {
    await page.goto("/en/markets");
    await expect(page).toHaveURL(/\/markets$/);
    expect(new URL(page.url()).pathname).toBe("/markets");
  });

  test("/es serves Spanish with html lang=es", async ({ page }) => {
    await page.goto("/es");
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(HOME_HEADING_ES);
  });

  test("/es/markets renders Spanish heading and html lang=es", async ({ page }) => {
    await page.goto("/es/markets");
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(es.market.title);
  });

  test("switcher preserves query and hash across both locales", async ({ page }) => {
    await page.goto("/markets?q=usd#trade");

    const toSpanish = page.getByRole("link", { name: en.nav.switchLocale, exact: true });
    await expect(toSpanish).toHaveAttribute("href", "/es/markets?q=usd#trade");
    await toSpanish.click();
    await expect(page).toHaveURL(/\/es\/markets\?q=usd#trade$/);
    expect(new URL(page.url()).search).toBe("?q=usd");
    expect(new URL(page.url()).hash).toBe("#trade");

    const toEnglish = page.getByRole("link", { name: es.nav.switchLocale, exact: true });
    await expect(toEnglish).toHaveAttribute("href", "/markets?q=usd#trade");
    await toEnglish.click();
    await expect(page).toHaveURL(/\/markets\?q=usd#trade$/);
    expect(new URL(page.url()).search).toBe("?q=usd");
    expect(new URL(page.url()).hash).toBe("#trade");
  });

  test("hreflang alternate points at the /es URL from buildMetadata", async ({ page }) => {
    await page.goto("/markets");

    const languages = buildMetadata({
      locale: "en",
      path: "/markets",
      title: en.meta.markets.title,
      description: en.meta.markets.description,
    }).alternates?.languages as Record<string, string>;
    const spanishHref = languages.es;
    expect(new URL(spanishHref).pathname).toBe("/es/markets");

    const alternate = page.locator('link[rel="alternate"][hreflang="es"]');
    await expect(alternate).toHaveAttribute("href", spanishHref);
  });

  test("unsupported locale prefix /fr/markets returns the 404 page", async ({ page }) => {
    const response = await page.goto("/fr/markets");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: en.errors.notFound.title })).toBeVisible();
  });
});
