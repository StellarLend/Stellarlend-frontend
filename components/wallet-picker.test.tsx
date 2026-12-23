import { render, screen, act, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import enMessages from "../messages/en.json";
import esMessages from "../messages/es.json";
import { WalletPickerModal } from "./wallet-picker";

type Locale = "en" | "es";
const LOCALE_MESSAGES: Record<Locale, typeof enMessages.wallet> = {
  en: enMessages.wallet,
  es: esMessages.wallet,
};
let currentLocale: Locale = "en";

function lookupTranslation(obj: Record<string, unknown>, key: string): string {
  const parts = key.split(".");
  let current: unknown = obj;
  for (const part of parts) {
    if (current && typeof current === "object" && part in current) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return key;
    }
  }
  return typeof current === "string" ? current : key;
}

// Mock next-intl
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) =>
    lookupTranslation(LOCALE_MESSAGES[currentLocale] as unknown as Record<string, unknown>, key),
}));

// Mock SUPPORTED_WALLETS while keeping real normalizeWalletError
vi.mock("@/lib/wallets", async () => {
  const actual = await vi.importActual<typeof import("@/lib/wallets")>("@/lib/wallets");
  return {
    ...actual,
    SUPPORTED_WALLETS: [
      {
        id: "freighter",
        name: "Freighter",
        icon: "freighter.svg",
        installUrl: "https://freighter.app",
        loadAdapter: async () => ({
          id: "freighter",
          name: "Freighter",
          icon: "freighter.svg",
          isAvailable: async () => true,
          connect: async () => "GBF...",
          signTransaction: async () => "",
          disconnect: async () => {},
        }),
      },
      {
        id: "xbull",
        name: "xBull",
        icon: "xbull.svg",
        installUrl: "https://xbull.app",
        loadAdapter: async () => ({
          id: "xbull",
          name: "xBull",
          icon: "xbull.svg",
          isAvailable: async () => false,
          connect: async () => "GBX...",
          signTransaction: async () => "",
          disconnect: async () => {},
        }),
      },
    ],
  };
});

describe("WalletPickerModal", () => {
  beforeEach(() => {
    currentLocale = "en";
  });
  it("renders modal when open with available and unavailable wallets", async () => {
    render(
      <WalletPickerModal
        isOpen={true}
        onClose={vi.fn()}
        onSelectWallet={vi.fn()}
        lastWalletId="freighter"
      />
    );

    expect(screen.getByRole("dialog")).toBeDefined();
    expect(screen.getByText("Connect a Wallet")).toBeDefined();

    // Wait for availability promises to resolve
    const availableLabel = await screen.findByText("Available");
    expect(availableLabel).toBeDefined();

    const notInstalledLabel = await screen.findByText("Not installed");
    expect(notInstalledLabel).toBeDefined();

    // Check Recent badge
    expect(screen.getByText("Recent")).toBeDefined();

    // Check Install link for unavailable wallet
    const installLink = screen.getByText("Install");
    expect(installLink.getAttribute("href")).toBe("https://xbull.app");
  });

  it("calls onClose when Esc key is pressed", async () => {
    const onClose = vi.fn();
    render(
      <WalletPickerModal
        isOpen={true}
        onClose={onClose}
        onSelectWallet={vi.fn()}
      />
    );

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("handles wallet selection", async () => {
    const onSelect = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <WalletPickerModal
        isOpen={true}
        onClose={onClose}
        onSelectWallet={onSelect}
      />
    );

    const freighterBtn = await screen.findByRole("button", { name: /Freighter/i });
    await act(async () => {
      freighterBtn.click();
    });

    expect(onSelect).toHaveBeenCalledWith("freighter");
    expect(onClose).toHaveBeenCalled();
  });

  describe.each<Locale>(["en", "es"])("localized error alerts (%s)", (locale) => {
    const cases = [
      {
        code: "user_rejected" as const,
        error: new Error("User rejected connection request."),
      },
      {
        code: "not_installed" as const,
        error: new Error("Freighter extension is not installed."),
      },
      {
        code: "unknown" as const,
        error: new Error("Something unexpected happened"),
      },
    ];

    it.each(cases)(
      "renders wallet.errors.$code inside the dialog alert",
      async ({ code, error }) => {
        currentLocale = locale;
        const onSelect = vi.fn().mockRejectedValue(error);
        const onClose = vi.fn();

        render(
          <WalletPickerModal
            isOpen={true}
            onClose={onClose}
            onSelectWallet={onSelect}
          />
        );

        const freighterBtn = await screen.findByRole("button", { name: /Freighter/i });
        await act(async () => {
          freighterBtn.click();
        });

        const dialog = screen.getByRole("dialog");
        const alert = within(dialog).getByRole("alert");
        expect(alert.textContent).toBe(LOCALE_MESSAGES[locale].errors[code]);
        expect(onClose).not.toHaveBeenCalled();
      }
    );
  });
});
