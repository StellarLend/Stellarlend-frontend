/**
 * Tests for hooks/use-market-params.ts
 *
 * Covers rendering from the demo MARKETS list, swapping in live on-chain
 * params when the fetch resolves, and keeping the demo list on failure.
 */

import React from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MARKETS } from "@/lib/markets";
import { useMarketParams } from "./use-market-params";

const fetchLiveMarketParams = vi.fn();

vi.mock("@/lib/market-params", () => ({
  fetchLiveMarketParams: (...args: unknown[]) => fetchLiveMarketParams(...args),
}));

const LIVE = MARKETS.map((m) => ({ ...m, ltvBps: 1234 }));

beforeEach(() => {
  fetchLiveMarketParams.mockReset();
});

describe("useMarketParams", () => {
  it("starts from the demo markets with params loading", () => {
    fetchLiveMarketParams.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useMarketParams());

    expect(result.current.markets).toEqual(MARKETS);
    expect(result.current.loadingParams).toBe(true);
  });

  it("swaps in the live params once the fetch resolves", async () => {
    fetchLiveMarketParams.mockResolvedValue(LIVE);
    const { result } = renderHook(() => useMarketParams());

    await waitFor(() => {
      expect(result.current.loadingParams).toBe(false);
    });
    expect(result.current.markets).toEqual(LIVE);
    expect(fetchLiveMarketParams).toHaveBeenCalledWith(MARKETS);
  });

  it("keeps the demo markets and clears loading when the fetch fails", async () => {
    fetchLiveMarketParams.mockRejectedValue(new Error("rpc down"));
    const { result } = renderHook(() => useMarketParams());

    await waitFor(() => {
      expect(result.current.loadingParams).toBe(false);
    });
    expect(result.current.markets).toEqual(MARKETS);
  });
});
