import { test, expect } from "@playwright/test";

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
