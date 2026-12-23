import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import messages from "@/messages/en.json";
import esMessages from "@/messages/es.json";
import History from "./history";
import type { LendingEvent } from "@/lib/events";

const mockWallet = vi.hoisted(() => ({
  address: "GA5WUJ54Z23KILLCUOUNAKTPBVZWKMQVO4O6EQ5GHLAERIMLLHNCSKYH" as string | null,
  connect: vi.fn(),
  disconnect: vi.fn(),
}));

vi.mock("@/components/wallet", () => ({
  useWallet: () => ({
    address: mockWallet.address,
    connect: mockWallet.connect,
    disconnect: mockWallet.disconnect,
    balance: "100.00",
    error: null,
  }),
  ConnectButton: () => <button onClick={mockWallet.connect}>Connect</button>,
}));

const mockEvents = vi.hoisted(() => ({
  getLendingEvents: vi.fn(),
}));

vi.mock("@/lib/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/events")>();
  return {
    ...actual,
    getLendingEvents: mockEvents.getLendingEvents,
  };
});

const mockHistoryCache = vi.hoisted(() => ({
  load: vi.fn(),
  merge: vi.fn(),
  clear: vi.fn(),
}));

vi.mock("@/lib/history-cache", () => ({
  historyCache: mockHistoryCache,
}));

const sampleDeposit: LendingEvent = {
  id: "deposit-event-1",
  kind: "deposit",
  user: "GA5WUJ54Z23KILLCUOUNAKTPBVZWKMQVO4O6EQ5GHLAERIMLLHNCSKYH",
  amount: BigInt(50_000_000), // 5 XLM
  after: BigInt(150_000_000), // 15 XLM
  timestamp: 1_700_000_000, // 2023-11-14T22:13:20Z
  ledger: 1000,
  txHash: "a".repeat(64),
};

const sampleBorrow: LendingEvent = {
  id: "borrow-event-2",
  kind: "borrow",
  user: "GA5WUJ54Z23KILLCUOUNAKTPBVZWKMQVO4O6EQ5GHLAERIMLLHNCSKYH",
  amount: BigInt(20_000_000), // 2 XLM
  after: BigInt(20_000_000), // 2 XLM
  timestamp: 1_700_000_100, // 2023-11-14T22:15:00Z
  ledger: 1005,
  txHash: "b".repeat(64),
};

const sampleWithdraw: LendingEvent = {
  id: "withdraw-event-3",
  kind: "withdraw",
  user: "GA5WUJ54Z23KILLCUOUNAKTPBVZWKMQVO4O6EQ5GHLAERIMLLHNCSKYH",
  amount: BigInt(10_000_000), // 1 XLM
  after: BigInt(140_000_000), // 14 XLM
  timestamp: 1_700_200_000, // 2023-11-17T05:46:40Z
  ledger: 1010,
  txHash: "c".repeat(64),
};

function renderHistory(locale: string = "en") {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "es" ? esMessages : messages}
    >
      <History />
    </NextIntlClientProvider>
  );
}

describe("History Component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, "", "/history");
    mockWallet.address = "GA5WUJ54Z23KILLCUOUNAKTPBVZWKMQVO4O6EQ5GHLAERIMLLHNCSKYH";
    mockHistoryCache.load.mockResolvedValue({ events: [] });
    mockHistoryCache.merge.mockResolvedValue({ events: [] });
    mockHistoryCache.clear.mockResolvedValue(undefined);
    mockEvents.getLendingEvents.mockResolvedValue({
      events: [],
      cursor: "cursor-1",
      hasMore: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders disconnected state when wallet is not connected", async () => {
    mockWallet.address = null;
    renderHistory();

    expect(screen.getByTestId("history-disconnected")).toBeTruthy();
    expect(screen.getByText("Connect wallet to view history")).toBeTruthy();
    expect(
      screen.getByText("Please connect your Stellar wallet to view your on-chain transaction history.")
    ).toBeTruthy();

    const connectBtn = screen.getByRole("button", { name: "Connect wallet" });
    fireEvent.click(connectBtn);
    expect(mockWallet.connect).toHaveBeenCalled();
  });

  it("renders loading state while events are fetching", async () => {
    let resolvePromise: (value: unknown) => void;
    const promise = new Promise((resolve) => {
      resolvePromise = resolve;
    });
    mockEvents.getLendingEvents.mockReturnValue(promise);

    renderHistory();

    expect(screen.getByTestId("history-loading")).toBeTruthy();
    expect(screen.getByText("Loading transaction history...")).toBeTruthy();

    resolvePromise!({ events: [], cursor: "", hasMore: false });
    await waitFor(() => {
      expect(screen.queryByTestId("history-loading")).toBeNull();
    });
  });

  it("renders empty state with RPC retention notice when no events exist", async () => {
    mockEvents.getLendingEvents.mockResolvedValue({
      events: [],
      cursor: "cur",
      hasMore: false,
    });

    renderHistory();

    expect(await screen.findByTestId("history-empty")).toBeTruthy();
    expect(screen.getByText("No transactions found")).toBeTruthy();
    expect(
      screen.getByText(/No transactions found for your address within the RPC retention window/)
    ).toBeTruthy();
  });

  it("renders populated table and handles pagination with load more", async () => {
    mockEvents.getLendingEvents
      .mockResolvedValueOnce({
        events: [sampleDeposit],
        cursor: "cursor-page-1",
        hasMore: true,
      })
      .mockResolvedValueOnce({
        events: [sampleBorrow],
        cursor: "cursor-page-2",
        hasMore: false,
      });

    renderHistory();

    expect(await screen.findByTestId("history-populated")).toBeTruthy();
    expect(screen.getByText("5 XLM")).toBeTruthy();
    expect(screen.getByText("15 XLM")).toBeTruthy();

    // Verify explorer link
    const links = screen.getAllByRole("link", { name: "View" });
    expect(links[0].getAttribute("href")).toContain(sampleDeposit.txHash);

    // Verify Load More
    const loadMoreBtn = screen.getByRole("button", { name: "Load more" });
    expect(loadMoreBtn).toBeTruthy();

    fireEvent.click(loadMoreBtn);

    await waitFor(() => {
      expect(mockEvents.getLendingEvents).toHaveBeenCalledWith(
        expect.objectContaining({ cursor: "cursor-page-1" })
      );
    });

    expect(await screen.findAllByText("2 XLM")).toHaveLength(2);
  });

  it("filters by kind and date range and syncs with URL query parameters", async () => {
    window.history.replaceState(null, "", "/history?kind=borrow");

    mockEvents.getLendingEvents.mockResolvedValueOnce({
      events: [sampleDeposit, sampleBorrow, sampleWithdraw],
      cursor: "c1",
      hasMore: false,
    });

    renderHistory();

    expect(await screen.findByTestId("history-populated")).toBeTruthy();

    // Initial filter from query param ?kind=borrow
    const kindSelect = screen.getByTestId("history-filter-kind") as HTMLSelectElement;
    expect(kindSelect.value).toBe("borrow");
    expect(screen.queryByText("5 XLM")).toBeNull();
    expect(screen.getAllByText("2 XLM").length).toBeGreaterThanOrEqual(1);

    // Switch filter to deposit
    fireEvent.change(kindSelect, { target: { value: "deposit" } });
    expect(window.location.search).toContain("kind=deposit");
    expect(screen.getByText("5 XLM")).toBeTruthy();
    expect(screen.queryByText("2 XLM")).toBeNull();

    // Switch to all kinds and filter by date range (only 2023-11-17)
    fireEvent.change(kindSelect, { target: { value: "all" } });
    const fromInput = screen.getByTestId("history-filter-from");
    const toInput = screen.getByTestId("history-filter-to");
    fireEvent.change(fromInput, { target: { value: "2023-11-16" } });
    fireEvent.change(toInput, { target: { value: "2023-11-18" } });

    expect(window.location.search).toContain("from=2023-11-16");
    expect(window.location.search).toContain("to=2023-11-18");
    expect(screen.getByText("1 XLM")).toBeTruthy();
    expect(screen.queryByText("5 XLM")).toBeNull();
  });

  it("loads entire retention window and cancel stops pagination while keeping loaded rows", async () => {
    let resolvePage3: (value: unknown) => void;
    const page3Promise = new Promise((resolve) => {
      resolvePage3 = resolve;
    });

    mockEvents.getLendingEvents
      .mockResolvedValueOnce({
        events: [sampleDeposit],
        cursor: "cursor-1",
        hasMore: true,
      })
      .mockResolvedValueOnce({
        events: [sampleBorrow],
        cursor: "cursor-2",
        hasMore: true,
      })
      .mockReturnValueOnce(page3Promise);

    renderHistory();

    expect(await screen.findByTestId("history-populated")).toBeTruthy();
    expect(screen.getByText("5 XLM")).toBeTruthy();

    const loadAllBtn = screen.getByTestId("history-load-all");
    fireEvent.click(loadAllBtn);

    // Wait until page 2 is loaded and page 3 is in-flight
    await waitFor(() => {
      expect(screen.getAllByText("2 XLM").length).toBeGreaterThanOrEqual(1);
    });

    const cancelBtn = await screen.findByTestId("history-cancel-load-all");
    fireEvent.click(cancelBtn);

    // Resolve page 3 after cancellation; its rows should not be added and no page 4 called
    resolvePage3!({
      events: [sampleWithdraw],
      cursor: "cursor-3",
      hasMore: true,
    });

    await waitFor(() => {
      expect(screen.queryByTestId("history-cancel-load-all")).toBeNull();
    });

    // Already loaded rows (page 1 & page 2) are kept; page 3 row is ignored
    expect(screen.getByText("5 XLM")).toBeTruthy();
    expect(screen.getAllByText("2 XLM").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("1 XLM")).toBeNull();
    expect(mockEvents.getLendingEvents).toHaveBeenCalledTimes(3);
  });

  it("renders timestamps as <time> with ISO dateTime and sr-only absolute text in es", async () => {
    const timestamp = Date.UTC(2026, 0, 1) / 1000; // 2026-01-01T00:00:00.000Z
    mockEvents.getLendingEvents.mockResolvedValueOnce({
      events: [{ ...sampleDeposit, timestamp }],
      cursor: "",
      hasMore: false,
    });

    const { container } = renderHistory("es");

    expect(await screen.findByTestId("history-populated")).toBeTruthy();
    const time = container.querySelector(
      "time[datetime='2026-01-01T00:00:00.000Z']"
    );
    expect(time).toBeTruthy();

    const absolute = new Intl.DateTimeFormat("es", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(timestamp * 1000));
    const srOnly = time?.querySelector(".sr-only");
    expect(srOnly?.textContent).toBe(absolute);
    // Absolute time is not hover-only: it is in the accessibility tree,
    // with title kept as a hover extra.
    expect(time?.getAttribute("title")).toBe(absolute);
  });

  it("refreshes relative labels every 60 seconds", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:30.000Z"));
    const timestamp = Date.UTC(2026, 0, 1) / 1000;
    mockEvents.getLendingEvents.mockResolvedValueOnce({
      events: [{ ...sampleDeposit, timestamp }],
      cursor: "",
      hasMore: false,
    });

    renderHistory();
    // Flush the getLendingEvents promise under fake timers.
    await act(async () => {});

    expect(screen.getByTestId("history-populated")).toBeTruthy();
    expect(screen.getByText(/30 seconds ago/)).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });

    expect(screen.getByText(/1 minute ago/)).toBeTruthy();
    expect(screen.queryByText(/30 seconds ago/)).toBeNull();
  });

  it("renders '-' without a <time> element for timestamp <= 0", async () => {
    mockEvents.getLendingEvents.mockResolvedValueOnce({
      events: [{ ...sampleDeposit, timestamp: 0 }],
      cursor: "",
      hasMore: false,
    });

    const { container } = renderHistory();

    expect(await screen.findByTestId("history-populated")).toBeTruthy();
    expect(container.querySelector("time")).toBeNull();
    expect(screen.getByText("-")).toBeTruthy();
  });

  it("renders cached events before RPC resolves and shows cache provenance", async () => {
    mockHistoryCache.load.mockResolvedValueOnce({
      events: [sampleDeposit],
      highestLedger: 1000,
      oldestRpcLedger: 900,
    });
    mockEvents.getLendingEvents.mockReturnValueOnce(
      new Promise(() => {})
    );

    renderHistory();

    expect(await screen.findByTestId("history-populated")).toBeTruthy();
    expect(screen.getByText("5 XLM")).toBeTruthy();
    expect(screen.getByTestId("history-cache-note")).toBeTruthy();
    expect(screen.getByText(/oldest event is stored in this browser at local cache ledger 1000/i)).toBeTruthy();
  });

  it("requests RPC events after the cached highest ledger", async () => {
    mockHistoryCache.load.mockResolvedValueOnce({
      events: [sampleDeposit],
      highestLedger: 1000,
      oldestRpcLedger: 900,
    });
    mockEvents.getLendingEvents.mockResolvedValueOnce({
      events: [sampleBorrow],
      cursor: "cursor-2",
      hasMore: false,
      oldestLedger: 900,
      latestLedger: 1200,
    });

    renderHistory();

    expect(await screen.findByTestId("history-populated")).toBeTruthy();
    await waitFor(() => {
      expect(mockEvents.getLendingEvents).toHaveBeenCalledWith(
        expect.objectContaining({
          user: mockWallet.address,
          startLedger: 1001,
        })
      );
    });
  });

  it("clears only the address cache and reloads RPC history", async () => {
    mockHistoryCache.load.mockResolvedValueOnce({
      events: [sampleDeposit],
      highestLedger: 1000,
      oldestRpcLedger: 900,
    });
    mockEvents.getLendingEvents.mockResolvedValueOnce({
      events: [sampleBorrow],
      cursor: "cursor-2",
      hasMore: false,
    });

    renderHistory();
    expect(await screen.findByTestId("history-populated")).toBeTruthy();

    fireEvent.click(screen.getByTestId("history-clear-cache"));

    await waitFor(() => {
      expect(mockHistoryCache.clear).toHaveBeenCalledWith(
        expect.objectContaining({
          address: mockWallet.address,
        })
      );
    });
  });

  it("falls back to RPC-only when cache loading throws", async () => {
    mockHistoryCache.load.mockRejectedValueOnce(new Error("private mode"));
    mockEvents.getLendingEvents.mockResolvedValueOnce({
      events: [sampleBorrow],
      cursor: "cursor-1",
      hasMore: false,
    });

    renderHistory();

    expect(await screen.findByTestId("history-populated")).toBeTruthy();
    expect(screen.getAllByText("2 XLM").length).toBeGreaterThanOrEqual(1);
  });

  it("renders RPC error state with retry button", async () => {
    mockEvents.getLendingEvents.mockRejectedValueOnce(
      new Error("Soroban RPC server unavailable")
    );

    renderHistory();

    expect(await screen.findByTestId("history-error")).toBeTruthy();
    expect(screen.getByText("Failed to load transaction history")).toBeTruthy();
    expect(screen.getByText("Soroban RPC server unavailable")).toBeTruthy();

    // Clicking retry calls getLendingEvents again
    mockEvents.getLendingEvents.mockResolvedValueOnce({
      events: [sampleDeposit],
      cursor: "",
      hasMore: false,
    });

    const retryBtn = screen.getByRole("button", { name: "Try again" });
    fireEvent.click(retryBtn);

    expect(await screen.findByTestId("history-populated")).toBeTruthy();
    expect(screen.getByText("5 XLM")).toBeTruthy();
  });
});
