import { test as base, expect, type Page } from "@playwright/test";
import { mockHorizonAccount } from "./fixtures/freighter";
import {
  connectWalletViaPicker,
  setupAlbedoMock,
  setupXbullMock,
  type PickerWalletName,
  type WalletMockScenario,
} from "./fixtures/wallets";

const TEST_ADDRESS = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const AUTOCONNECT_STORAGE_KEY = "stellarlend.wallet.autoconnect";

type WalletCase = {
  name: PickerWalletName;
  setup: (page: Page, scenario: WalletMockScenario) => Promise<void>;
};

const WALLET_CASES: WalletCase[] = [
  { name: "xBull", setup: setupXbullMock },
  { name: "Albedo", setup: setupAlbedoMock },
];

const test = base.extend<{ cspViolations: string[] }>({
  cspViolations: [
    async ({ page }, use) => {
      const violations: string[] = [];
      page.on("console", (message) => {
        const text = message.text();
        if (
          /content[- ]security[- ]policy/i.test(text) &&
          /violat|refused|blocked/i.test(text)
        ) {
          violations.push(`[${message.type()}] ${text}`);
        }
      });
      await use(violations);
      expect(
        violations,
        `Console reported Content-Security-Policy violations:\n${violations.join("\n")}`
      ).toEqual([]);
    },
    { auto: true },
  ],
});

test.describe("Wallet picker multi-wallet flows", () => {
  for (const wallet of WALLET_CASES) {
    test.describe(`${wallet.name} via wallet picker`, () => {
      test("connects, shows the shortened address in the header, and survives reload", async ({
        page,
      }) => {
        await wallet.setup(page, { status: "connected", address: TEST_ADDRESS });
        await mockHorizonAccount(page, {
          address: TEST_ADDRESS,
          funded: true,
          nativeBalance: "100.0000000",
        });

        await page.goto("/markets");
        await connectWalletViaPicker(page, wallet.name);

        const header = page.locator("header");
        await expect(
          header.getByRole("button", { name: /GA5Z\.\.\.KZVN/ })
        ).toBeVisible();
        await expect(page.getByText("GA5ZSEJY...K4KZVN")).toBeVisible();
        expect(
          await page.evaluate((key) => window.localStorage.getItem(key), AUTOCONNECT_STORAGE_KEY)
        ).toBe("true");

        await page.reload();

        await expect(
          header.getByRole("button", { name: /GA5Z\.\.\.KZVN/ })
        ).toBeVisible();
        await expect(page.getByText("GA5ZSEJY...K4KZVN")).toBeVisible();
      });

      test("shows the picker error alert when the connection is rejected", async ({ page }) => {
        await wallet.setup(page, { status: "rejected" });

        await page.goto("/markets");
        const dialog = await connectWalletViaPicker(page, wallet.name);

        await expect(dialog.getByRole("alert")).toBeVisible();
        await expect(dialog.getByRole("alert")).toContainText(/reject|failed/i);
        await expect(page.getByText("Demo mode (no wallet connected)")).toBeVisible();
      });
    });
  }
});
