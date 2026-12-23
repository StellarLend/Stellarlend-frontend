import { test, expect } from "@playwright/test";
import { connectFreighterViaPicker, setupFreighterMock, mockHorizonAccount } from "./fixtures/freighter";

const TEST_ADDRESS = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

test.describe("Wallet Connection Flows", () => {
  test.beforeEach(async ({ page }) => {
    // Clear localStorage and cookies before each test
    await page.addInitScript(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
  });

  test("scenario 1: marks Freighter as not installed in the wallet picker", async ({ page }) => {
    await setupFreighterMock(page, { status: "not_installed" });
    await page.goto("/markets");

    const connectBtn = page.getByRole("button", { name: /Connect Freighter/i }).first();
    await expect(connectBtn).toBeVisible();
    await connectBtn.click();

    // The picker lists Freighter as unavailable and links to its install page.
    const dialog = page.getByRole("dialog", { name: /Connect a Wallet/i });
    await expect(dialog).toBeVisible();
    const freighter = dialog.getByRole("button", { name: /Freighter/ });
    await expect(freighter).toBeDisabled();
    await expect(freighter).toContainText("Not installed");
  });

  test("scenario 2: shows the rejection in the picker when the user declines", async ({ page }) => {
    await setupFreighterMock(page, { status: "declined" });
    await page.goto("/markets");

    const dialog = await connectFreighterViaPicker(page);

    await expect(dialog.getByRole("alert")).toContainText(/rejected/i);
    await expect(page.getByText("Demo mode (no wallet connected)")).toBeVisible();
  });

  test("scenario 3: connects successfully and displays funded balance", async ({ page }) => {
    await setupFreighterMock(page, { status: "connected", address: TEST_ADDRESS });
    await mockHorizonAccount(page, { address: TEST_ADDRESS, funded: true, nativeBalance: "250.5000000" });

    await page.goto("/markets");

    await connectFreighterViaPicker(page);

    // Verify address is displayed in shortened form: GA5ZSEJY...K4KZVN (slice 0,8 ... -6)
    await expect(page.getByText("GA5ZSEJY...K4KZVN")).toBeVisible();
    await expect(page.getByText("- 250.50 XLM")).toBeVisible();

    // Disconnect button in header shows the short address and balance
    const disconnectBtn = page.getByRole("button", { name: "GA5Z...KZVN (250.50 XLM)" });
    await expect(disconnectBtn).toBeVisible();

    // Click disconnect
    await disconnectBtn.click();
    await expect(page.getByText("Demo mode (no wallet connected)")).toBeVisible();
  });

  test("scenario 3b: connects successfully with unfunded account", async ({ page }) => {
    await setupFreighterMock(page, { status: "connected", address: TEST_ADDRESS });
    await mockHorizonAccount(page, { address: TEST_ADDRESS, funded: false });

    await page.goto("/markets");

    await connectFreighterViaPicker(page);

    await expect(page.getByText("GA5ZSEJY...K4KZVN")).toBeVisible();
    await expect(page.getByText("- 0.00 (unfunded on testnet) XLM")).toBeVisible();
  });
});
