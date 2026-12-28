/**
 * Tests for hooks/use-market-query-state.ts
 *
 * Covers the URL round-trip of the search, sort and "mine only" filters:
 * seeding from ?q=&sort=&mine=1, debounced search sync, sort sync and the
 * position-filter sync.
 */

import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMarketQueryState } from "./use-market-query-state";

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

describe("useMarketQueryState", () => {
  it("seeds q, sort and mine from the URL query", () => {
    currentSearchParams = new URLSearchParams("q=DOGE&sort=borrowApy&mine=1");

    const { result } = renderHook(() => useMarketQueryState());

    expect(result.current.searchInput).toBe("DOGE");
    expect(result.current.debouncedSearch).toBe("DOGE");
    expect(result.current.sortBy).toBe("borrowApy");
    expect(result.current.mineOnly).toBe(true);
  });

  it("falls back to the default sort for an unknown URL sort param", () => {
    currentSearchParams = new URLSearchParams("sort=nonexistent");

    const { result } = renderHook(() => useMarketQueryState());

    expect(result.current.sortBy).toBe("default");
  });

  it("debounces search input and syncs ?q= into the URL", async () => {
    const { result } = renderHook(() => useMarketQueryState());

    act(() => {
      result.current.setSearchInput("btc");
    });

    expect(replaceMock).not.toHaveBeenCalled();

    await waitFor(
      () => {
        expect(replaceMock).toHaveBeenCalledWith("/en/markets?q=btc", { scroll: false });
      },
      { timeout: 500 }
    );
    expect(result.current.debouncedSearch).toBe("btc");
  });

  it("syncs ?sort= when the sort selection changes", () => {
    const { result } = renderHook(() => useMarketQueryState());

    act(() => {
      result.current.selectSort("borrowApy");
    });

    expect(result.current.sortBy).toBe("borrowApy");
    expect(replaceMock).toHaveBeenCalledWith("/en/markets?sort=borrowApy", { scroll: false });
  });

  it("keeps the default sort out of the URL and ignores unknown sort values", () => {
    const { result } = renderHook(() => useMarketQueryState());

    act(() => {
      result.current.selectSort("nonexistent");
    });

    expect(result.current.sortBy).toBe("default");
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("syncs ?mine=1 when the position filter toggles on", () => {
    const { result } = renderHook(() => useMarketQueryState());

    act(() => {
      result.current.setMineOnly(true);
    });

    expect(result.current.mineOnly).toBe(true);
    expect(replaceMock).toHaveBeenCalledWith("/en/markets?mine=1", { scroll: false });
  });

  it("round-trips q, sort and mine together into one query string", async () => {
    currentSearchParams = new URLSearchParams("q=xlm");
    const { result } = renderHook(() => useMarketQueryState());

    act(() => {
      result.current.selectSort("utilization");
      result.current.setMineOnly(true);
    });
    act(() => {
      result.current.setSearchInput("btc");
    });

    await waitFor(
      () => {
        expect(replaceMock).toHaveBeenCalledWith(
          "/en/markets?q=btc&sort=utilization&mine=1",
          { scroll: false }
        );
      },
      { timeout: 500 }
    );
  });
});
