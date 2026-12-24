import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import { renderWithProviders } from "@/test-utils/render";
import MarketsApp from "./markets-app";
import enMessages from "@/messages/en.json";

const replaceMock = vi.fn();
let currentSearchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock }),
  usePathname: () => "/en/markets",
  useSearchParams: () => currentSearchParams,
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
}));

beforeEach(() => {
  replaceMock.mockReset();
  currentSearchParams = new URLSearchParams();
});

function renderMarketsApp() {
  return renderWithProviders(<MarketsApp />, {
    locale: "en",
    messages: enMessages,
  });
}

describe("MarketsApp Trade Panel", () => {
  it("opens trade panel and shows tabbed actions and Confirm button", async () => {
    renderMarketsApp();

    // Click trade on XLM
    const tradeButtons = screen.getAllByRole("button", { name: /Trade/i });
    fireEvent.click(tradeButtons[0]);

    // Trade panel should appear with tabbed action buttons and Confirm Supply
    expect(screen.getAllByRole("tab", { name: "Supply" })[0]).toBeInTheDocument();
    expect(screen.getAllByRole("tab", { name: "Borrow" })[0]).toBeInTheDocument();
    expect(screen.getAllByRole("tab", { name: "Withdraw" })[0]).toBeInTheDocument();
    expect(screen.getAllByRole("tab", { name: "Repay" })[0]).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Confirm Supply" })[0]).toBeInTheDocument();
  });

  it("allows entering an amount and submitting a demo supply", async () => {
    renderMarketsApp();

    const tradeButtons = screen.getAllByRole("button", { name: /Trade/i });
    fireEvent.click(tradeButtons[0]); // XLM

    const input = screen.getAllByPlaceholderText("Amount in XLM")[0] as HTMLInputElement;
    fireEvent.change(input, { target: { value: "100" } });
    expect(input.value).toBe("100");

    fireEvent.click(screen.getAllByRole("button", { name: "Confirm Supply" })[0]);
    expect(screen.getAllByRole("status")[0]).toBeInTheDocument();
  });

  it("switches between Supply and Borrow tabs", async () => {
    renderMarketsApp();

    const tradeButtons = screen.getAllByRole("button", { name: /Trade/i });
    fireEvent.click(tradeButtons[0]); // XLM

    const borrowTab = screen.getAllByRole("tab", { name: "Borrow" })[0];
    fireEvent.click(borrowTab);

    expect(borrowTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("button", { name: "Confirm Borrow" })[0]).toBeInTheDocument();
  });

  it("switches to Withdraw and Repay tabs", async () => {
    renderMarketsApp();

    const tradeButtons = screen.getAllByRole("button", { name: /Trade/i });
    fireEvent.click(tradeButtons[0]); // XLM

    const withdrawTab = screen.getAllByRole("tab", { name: "Withdraw" })[0];
    fireEvent.click(withdrawTab);
    expect(withdrawTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("button", { name: "Confirm Withdraw" })[0]).toBeInTheDocument();

    const repayTab = screen.getAllByRole("tab", { name: "Repay" })[0];
    fireEvent.click(repayTab);
    expect(repayTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("button", { name: "Confirm Repay" })[0]).toBeInTheDocument();
  });

  it("shows validation feedback when submitting an invalid amount", async () => {
    renderMarketsApp();

    const tradeButtons = screen.getAllByRole("button", { name: /Trade/i });
    fireEvent.click(tradeButtons[0]); // XLM

    const input = screen.getAllByPlaceholderText("Amount in XLM")[0];
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Confirm Supply" })[0]);

    expect(screen.getAllByRole("alert")[0]).toBeInTheDocument();
  });

  it("switches trade panel to another market when clicking its Trade button", async () => {
    renderMarketsApp();

    const tradeButtons = screen.getAllByRole("button", { name: /Trade/i });
    fireEvent.click(tradeButtons[0]); // XLM
    expect(screen.getAllByPlaceholderText("Amount in XLM")[0]).toBeInTheDocument();

    fireEvent.click(tradeButtons[1]); // USDC
    expect(screen.getAllByPlaceholderText("Amount in USDC")[0]).toBeInTheDocument();
  });
});

describe("MarketsApp search, sort, and position filter", () => {
  it("filters by symbol and syncs query param after 150ms debounce", async () => {
    renderMarketsApp();

    const search = screen.getByLabelText("Search markets");
    fireEvent.change(search, { target: { value: "btc" } });

    await waitFor(
      () => {
        expect(replaceMock).toHaveBeenCalledWith("/en/markets?q=btc", { scroll: false });
      },
      { timeout: 400 }
    );

    const table = screen.getByRole("table", { name: "Markets" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("BTC");
  });

  it("sorts by borrow apy desc and updates URL", () => {
    renderMarketsApp();

    const sortSelect = screen.getByLabelText("Sort by");
    fireEvent.change(sortSelect, { target: { value: "borrowApy" } });

    expect(replaceMock).toHaveBeenCalledWith("/en/markets?sort=borrowApy", { scroll: false });

    const table = screen.getByRole("table", { name: "Markets" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.querySelector("b")?.textContent)).toEqual([
      "USDC",
      "EURC",
      "XLM",
      "BTC",
    ]);
  });

  it("ignores unknown sort from URL and keeps default order", () => {
    currentSearchParams = new URLSearchParams("sort=nonexistent");
    renderMarketsApp();

    const sortSelect = screen.getByLabelText("Sort by") as HTMLSelectElement;
    expect(sortSelect.value).toBe("default");

    const table = screen.getByRole("table", { name: "Markets" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.querySelector("b")?.textContent)).toEqual([
      "XLM",
      "USDC",
      "EURC",
      "BTC",
    ]);
  });

  it("restores query params on reload and shows localized empty state when no markets match", () => {
    currentSearchParams = new URLSearchParams("q=DOGE&mine=1");
    renderMarketsApp();

    expect((screen.getByLabelText("Search markets") as HTMLInputElement).value).toBe("DOGE");
    expect((screen.getByLabelText("My positions only") as HTMLInputElement).checked).toBe(true);
    expect(screen.getAllByText("No markets match your current filters.").length).toBeGreaterThan(0);
  });

  it("hides the health monitor chip when no wallet is connected", () => {
    renderMarketsApp();
    expect(screen.queryByTestId("health-chip")).not.toBeInTheDocument();
  });
});
