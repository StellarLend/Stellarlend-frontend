/**
 * Tests for hooks/use-trade-form.ts
 *
 * Covers amount validation (negative / malformed / empty inputs surface the
 * localized error message and never touch the ledger) and the Max button
 * computation for supply and borrow modes.
 */

import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MARKETS } from "@/lib/markets";
import type { TradeOracleGuard } from "./use-oracle-guard";
import { useTradeForm, type TradeFormDeps } from "./use-trade-form";

const XLM = MARKETS.find((m) => m.symbol === "XLM")!;

const freshGuard = {
  blocked: false,
  warning: false,
  reason: null,
} as unknown as TradeOracleGuard;

function makeDeps(overrides: Partial<TradeFormDeps> = {}): TradeFormDeps {
  return {
    locale: "en",
    // Translation stub returning the message key keeps assertions stable.
    translate: (key: string) => key,
    market: XLM,
    markets: MARKETS,
    positions: {},
    ledger: {},
    onChainMode: false,
    address: null,
    balance: null,
    balances: {},
    minReserveXlm: 0.5,
    projectedDebt: null,
    evaluateOracle: () => freshGuard,
    trustlineMissing: false,
    signTransaction: vi.fn(async () => "signed-xdr"),
    save: vi.fn(),
    pendingTxs: { isDuplicate: vi.fn(() => false), record: vi.fn() },
    addToast: vi.fn(() => "toast-1"),
    onConfirmed: vi.fn(),
    ...overrides,
  };
}

describe("useTradeForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("defaults to supply mode with an empty amount and no message", () => {
    const { result } = renderHook(() => useTradeForm(makeDeps()));

    expect(result.current.mode).toBe("supply");
    expect(result.current.amount).toBe("");
    expect(result.current.message).toBeNull();
    expect(result.current.busy).toBe(false);
  });

  it("rejects a negative amount with the localized validation message", async () => {
    const deps = makeDeps();
    const { result } = renderHook(() => useTradeForm(deps));

    act(() => {
      result.current.setAmount("-1");
    });
    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.message).toEqual({ text: "status.negative", isError: true });
    expect(deps.save).not.toHaveBeenCalled();
  });

  it("rejects a malformed amount with the localized validation message", async () => {
    const deps = makeDeps();
    const { result } = renderHook(() => useTradeForm(deps));

    act(() => {
      result.current.setAmount("12.3.4");
    });
    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.message?.isError).toBe(true);
    expect(result.current.message?.text).toMatch(/^status\./);
    expect(deps.save).not.toHaveBeenCalled();
  });

  it("rejects an empty amount", async () => {
    const deps = makeDeps();
    const { result } = renderHook(() => useTradeForm(deps));

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.message).toEqual({ text: "status.positiveAmount", isError: true });
    expect(deps.save).not.toHaveBeenCalled();
  });

  it("records a valid demo supply and clears the amount", async () => {
    const deps = makeDeps();
    const { result } = renderHook(() => useTradeForm(deps));

    act(() => {
      result.current.setAmount("10");
    });
    await act(async () => {
      await result.current.submit();
    });

    expect(deps.save).toHaveBeenCalledTimes(1);
    const saved = vi.mocked(deps.save).mock.calls[0][0];
    expect(saved.XLM.supplied).toBe(10n * 10n ** 7n);
    expect(result.current.amount).toBe("");
    expect(result.current.message?.isError).toBe(false);
  });

  it("blocks submit entirely while the oracle guard blocks the mode", async () => {
    const blockedGuard = {
      blocked: true,
      warning: false,
      reason: "stale",
    } as unknown as TradeOracleGuard;
    const deps = makeDeps({ evaluateOracle: () => blockedGuard });
    const { result } = renderHook(() => useTradeForm(deps));

    act(() => {
      result.current.setAmount("10");
    });
    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.oracleGuard.blocked).toBe(true);
    expect(deps.save).not.toHaveBeenCalled();
  });

  it("fills the amount from the wallet balance (minus reserve) when Max is pressed in supply mode", () => {
    const deps = makeDeps({
      onChainMode: true,
      address: "GAAAAAAA",
      balance: "150",
    });
    const { result } = renderHook(() => useTradeForm(deps));

    act(() => {
      result.current.fillMax();
    });

    expect(result.current.amount).toBe("149.5");
  });

  it("fills a zero max borrow when there is no collateral to borrow against", () => {
    const deps = makeDeps({
      onChainMode: true,
      address: "GAAAAAAA",
      balance: "150",
    });
    const { result } = renderHook(() => useTradeForm(deps));

    act(() => {
      result.current.selectMode("borrow");
    });
    act(() => {
      result.current.fillMax();
    });

    expect(result.current.mode).toBe("borrow");
    expect(result.current.amount).toBe("0");
  });

  it("clears message and tx state when the mode changes or the form resets", async () => {
    const deps = makeDeps();
    const { result } = renderHook(() => useTradeForm(deps));

    await act(async () => {
      await result.current.submit();
    });
    expect(result.current.message).not.toBeNull();

    act(() => {
      result.current.selectMode("borrow");
    });
    expect(result.current.message).toBeNull();
    expect(result.current.mode).toBe("borrow");
  });

  it("projects the typed amount once it parses to a positive number", async () => {
    const { result } = renderHook(() => useTradeForm(makeDeps()));

    expect(result.current.projected).toBeNull();

    act(() => {
      result.current.setAmount("100");
    });

    await waitFor(() => {
      expect(result.current.projected).not.toBeNull();
    });
  });
});
