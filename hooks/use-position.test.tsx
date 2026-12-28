/**
 * Tests for hooks/use-position.ts
 *
 * Covers demo mode (null position without wallet / disabled), the on-chain
 * position + debt breakdown read, and the localized error surfaced when the
 * read fails.
 */

import React from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePosition } from "./use-position";

const readPosition = vi.fn();
const readDebtBreakdown = vi.fn();
const readAssetPosition = vi.fn();

vi.mock("@/lib/lending-client", () => ({
  isOnChainConfigured: () => true,
  readPosition: (...args: unknown[]) => readPosition(...args),
  readDebtBreakdown: (...args: unknown[]) => readDebtBreakdown(...args),
  readAssetPosition: (...args: unknown[]) => readAssetPosition(...args),
}));

const ADDRESS = "GAAAAAAA";
const POSITION = {
  collateral: 100n,
  debt: 40n,
  healthFactor: 10_000n,
};
const BREAKDOWN = { principal: 39n, accrued: 1n, total: 40n };

beforeEach(() => {
  readPosition.mockReset();
  readDebtBreakdown.mockReset();
  readAssetPosition.mockReset();
  readAssetPosition.mockResolvedValue({ collateral: 0n, debt: 0n });
});

describe("usePosition", () => {
  it("stays empty in demo mode (no wallet connected)", async () => {
    readPosition.mockResolvedValue(POSITION);
    const { result } = renderHook(() =>
      usePosition({ address: null, enabled: true, errorText: "position failed" })
    );

    await waitFor(() => {
      expect(result.current.loadingPosition).toBe(false);
    });
    expect(result.current.position).toBeNull();
    expect(result.current.debtBreakdown).toBeNull();
    expect(result.current.positionError).toBe("");
    expect(readPosition).not.toHaveBeenCalled();
  });

  it("stays empty when on-chain mode is disabled for this screen", async () => {
    readPosition.mockResolvedValue(POSITION);
    const { result } = renderHook(() =>
      usePosition({ address: ADDRESS, enabled: false, errorText: "position failed" })
    );

    await waitFor(() => {
      expect(result.current.loadingPosition).toBe(false);
    });
    expect(result.current.position).toBeNull();
    expect(readPosition).not.toHaveBeenCalled();
  });

  it("reads the on-chain position and debt breakdown for a connected wallet", async () => {
    readPosition.mockResolvedValue(POSITION);
    readDebtBreakdown.mockResolvedValue(BREAKDOWN);
    const { result } = renderHook(() =>
      usePosition({ address: ADDRESS, enabled: true, errorText: "position failed" })
    );

    await waitFor(() => {
      expect(result.current.position).toEqual(POSITION);
    });
    expect(result.current.debtBreakdown).toEqual(BREAKDOWN);
    expect(result.current.positionError).toBe("");
    expect(typeof result.current.refreshPosition).toBe("function");
  });

  it("tolerates a debt breakdown read failure", async () => {
    readPosition.mockResolvedValue(POSITION);
    readDebtBreakdown.mockRejectedValue(new Error("no debt"));
    const { result } = renderHook(() =>
      usePosition({ address: ADDRESS, enabled: true, errorText: "position failed" })
    );

    await waitFor(() => {
      expect(result.current.position).toEqual(POSITION);
    });
    expect(result.current.debtBreakdown).toBeNull();
  });

  it("surfaces the localized error and clears state when the position read fails", async () => {
    readPosition.mockRejectedValue(new Error("rpc down"));
    readDebtBreakdown.mockResolvedValue(BREAKDOWN);
    const { result } = renderHook(() =>
      usePosition({ address: ADDRESS, enabled: true, errorText: "position failed" })
    );

    await waitFor(() => {
      expect(result.current.positionError).toBe("position failed");
    });
    expect(result.current.position).toBeNull();
    expect(result.current.debtBreakdown).toBeNull();
    expect(result.current.loadingPosition).toBe(false);
  });
});
