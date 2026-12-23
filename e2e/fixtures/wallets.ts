import { expect, Page } from "@playwright/test";

export type WalletMockScenario =
  | { status: "connected"; address: string }
  | { status: "rejected" };

export type PickerWalletName = "xBull" | "Albedo";

const WALLET_BUTTON_LABELS: Record<PickerWalletName, RegExp> = {
  xBull: /xBull/,
  Albedo: /Albedo/,
};

/**
 * Stubs the xBull browser entry points used by
 * @creit.tech/xbull-wallet-connect and lib/wallets/xbull.ts:
 * - `window.xbull` marks the extension as available in the picker.
 * - `window.xBullSDK` is the extension bridge used by the default
 *   `preferredTarget: "extension"` path in xBullWalletConnect.connect().
 */
export async function setupXbullMock(page: Page, scenario: WalletMockScenario) {
  await page.addInitScript((sc) => {
    const win = window as unknown as {
      xbull?: boolean;
      xBullSDK?: {
        getAddress: () => Promise<{ address: string }>;
      };
    };

    win.xbull = true;
    win.xBullSDK = {
      async getAddress() {
        if (sc.status === "rejected") {
          throw new Error("User rejected connection request.");
        }
        return { address: sc.address };
      },
    };
  }, scenario);
}

/**
 * Stubs the Albedo intent popup transport without loading albedo.link.
 *
 * @albedo-link/intent opens `https://albedo.link/confirm` via window.open,
 * performs a `{ albedo: { protocol: 3 } }` handshake, then posts the intent
 * request to the popup and awaits an `albedoIntentResult` message back.
 */
export async function setupAlbedoMock(page: Page, scenario: WalletMockScenario) {
  await page.addInitScript((sc) => {
    const originalOpen = window.open.bind(window);

    window.open = ((url?: string | URL, target?: string, features?: string) => {
      const href = typeof url === "string" ? url : url?.toString() ?? "";
      if (!href.startsWith("https://albedo.link")) {
        return originalOpen(url, target, features);
      }

      const popup = {
        closed: false,
        close() {
          popup.closed = true;
        },
        postMessage(request: Record<string, unknown>) {
          const reqid = request.__reqid;
          if (typeof reqid !== "string") return;

          window.setTimeout(() => {
            if (sc.status === "connected") {
              window.postMessage(
                {
                  albedoIntentResult: {
                    __reqid: reqid,
                    intent: request.intent,
                    pubkey: sc.address,
                  },
                },
                window.location.origin
              );
            } else {
              window.postMessage(
                {
                  albedoIntentResult: {
                    __reqid: reqid,
                    error: {
                      code: -4,
                      message: "Action request was rejected by the user.",
                    },
                  },
                },
                window.location.origin
              );
            }
          }, 0);
        },
      };

      window.setTimeout(() => {
        window.postMessage({ albedo: { protocol: 3 } }, window.location.origin);
      }, 0);

      return popup as unknown as Window;
    }) as typeof window.open;
  }, scenario);
}

export async function connectWalletViaPicker(page: Page, walletName: PickerWalletName) {
  await page.getByRole("button", { name: /Connect Freighter/i }).first().click();
  const dialog = page.getByRole("dialog", { name: /Connect a Wallet/i });
  await expect(dialog).toBeVisible();
  const wallet = dialog.getByRole("button", { name: WALLET_BUTTON_LABELS[walletName] });
  await expect(wallet).toBeEnabled();
  await wallet.click();
  return dialog;
}
