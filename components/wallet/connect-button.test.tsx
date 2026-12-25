import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import { ConnectButton } from "./connect-button";

const TEST_ADDRESS = "GABCDEFGHIJKLMNOPQRSTUVWXYZ234567890ABCDEFGHIJKLMNOPQRST";

const mockUseWallet = vi.fn();

vi.mock("./wallet-context", () => ({
  useWallet: () => mockUseWallet(),
}));

vi.mock("./wallet-provider", () => ({
  prefetchWalletPicker: vi.fn(),
}));

describe("ConnectButton", () => {
  beforeEach(() => {
    mockUseWallet.mockReturnValue({
      address: TEST_ADDRESS,
      balance: "100.50",
      accountStatus: "funded",
      isFunding: false,
      fundAccount: vi.fn(),
      openPicker: vi.fn(),
      disconnect: vi.fn(),
    });
  });

  it.each([
    { locale: "en", messages: en },
    { locale: "es", messages: es },
  ])("renders translated copy and explorer labels in $locale without raw keys", ({
    locale,
    messages,
  }) => {
    const { container } = render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <ConnectButton />
      </NextIntlClientProvider>,
    );

    const copyBtn = screen.getByRole("button", { name: messages.wallet.copyAddress });
    expect(copyBtn).toHaveAttribute("title", messages.wallet.copyAddress);
    expect(copyBtn).toHaveTextContent(messages.wallet.copyAddress);

    const explorerLink = screen.getByRole("link", { name: messages.wallet.viewOnExplorer });
    expect(explorerLink).toHaveAttribute("title", messages.wallet.viewOnExplorer);

    expect(container.textContent).not.toMatch(/^wallet\./);
    expect(container.textContent).not.toMatch(/\bwallet\./);
  });

  it("renders translated copied state when clipboard write succeeds", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <ConnectButton />
      </NextIntlClientProvider>,
    );

    const copyBtn = screen.getByRole("button", { name: en.wallet.copyAddress });
    await user.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(TEST_ADDRESS);
      expect(copyBtn).toHaveTextContent(en.wallet.copied);
    });
  });

  it("renders translated copyFailed state when clipboard write fails", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockRejectedValue(new Error("Clipboard denied"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(
      <NextIntlClientProvider locale="es" messages={es}>
        <ConnectButton />
      </NextIntlClientProvider>,
    );

    const copyBtn = screen.getByRole("button", { name: es.wallet.copyAddress });
    await user.click(copyBtn);

    await waitFor(() => {
      expect(copyBtn).toHaveTextContent(es.wallet.copyFailed);
    });
  });
});
