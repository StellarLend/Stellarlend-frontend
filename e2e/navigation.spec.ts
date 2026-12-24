import { test, expect } from "@playwright/test";
import en from "../messages/en.json";
import es from "../messages/es.json";

test.describe("Site Navigation", () => {
  test("navigation between /, /markets, and /docs", async ({ page }) => {
    // 1. Start at home /
    await page.goto("/");
    await expect(page).toHaveURL(/\/($|en\/?$)/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Lend and borrow on Stellar");

    // 2. Navigate to /markets via nav header link
    const navigation = page.getByRole("navigation", { name: "Main navigation" });
    const marketsNavLink = navigation.getByRole("link", { name: /^Markets$/i });
    await expect(marketsNavLink).toBeVisible();
    await marketsNavLink.click();

    await expect(page).toHaveURL(/\/markets/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Markets");

    // 3. Navigate to /docs via nav link
    const docsNavLink = navigation.getByRole("link", { name: /^Docs$/i });
    await expect(docsNavLink).toBeVisible();
    await docsNavLink.click();

    await expect(page).toHaveURL(/\/docs/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Documentation");

    // 4. Navigate back to Home via brand link
    const brandLink = page.getByRole("link", { name: /Stellar/i }).first();
    await brandLink.click();
    await expect(page).toHaveURL(/\/($|en\/?$)/);
  });
});

test.describe("Mobile Navigation", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("opens the menu and navigates", async ({ page }) => {
    await page.goto("/");

    const menuButton = page.getByRole("button", { name: /^Menu$/i });
    await expect(menuButton).toBeVisible();
    await expect(menuButton).toHaveAttribute("aria-expanded", "false");

    await menuButton.click();
    await expect(menuButton).toHaveAttribute("aria-expanded", "true");

    const mobileNavigation = page.getByRole("navigation", { name: "Mobile navigation" });
    await expect(mobileNavigation).toBeVisible();
    await mobileNavigation.getByRole("link", { name: /^Markets$/i }).click();

    await expect(page).toHaveURL(/\/markets/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Markets");
    await expect(page.getByRole("button", { name: /^Menu$/i })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });
});

test.describe("Localized not-found pages", () => {
  for (const { locale, prefix, messages } of [
    { locale: "en", prefix: "", messages: en },
    { locale: "es", prefix: "/es", messages: es },
  ]) {
    test(`${locale}: unknown paths return 404 inside the locale layout`, async ({
      page,
    }) => {
      const response = await page.goto(`${prefix}/does-not-exist`);
      expect(response?.status()).toBe(404);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.getByRole("banner")).toBeVisible();
      await expect(page.getByRole("contentinfo")).toBeVisible();

      const main = page.getByRole("main");
      const copy = messages.errors.notFound;
      await expect(main.getByRole("heading", { level: 1 })).toHaveText(
        copy.title,
      );
      await expect(main.getByText(copy.description)).toBeVisible();
      await expect(
        main.getByRole("link", { name: copy.goToMarkets }),
      ).toHaveAttribute("href", `${prefix}/markets`);
      await expect(
        main.getByRole("link", { name: copy.goToDocs }),
      ).toHaveAttribute("href", `${prefix}/docs`);
      await expect(
        main.getByRole("link", { name: copy.goHome }),
      ).toHaveAttribute("href", prefix || "/");
      await main.getByRole("link", { name: copy.goToMarkets }).click();
      await expect(page).toHaveURL(new RegExp(`${prefix}/markets$`));
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
    });
  }

  test("requests outside locale routing retain a standalone fallback", async ({
    page,
  }) => {
    const response = await page.goto("/unknown.txt");
    expect(response?.status()).toBe(404);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      en.errors.notFound.title,
    );
    await expect(
      page.getByRole("link", { name: en.errors.notFound.goHome }),
    ).toHaveAttribute("href", "/");
  });
});
