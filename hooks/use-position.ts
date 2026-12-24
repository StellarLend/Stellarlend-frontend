"use client";

/**
 * usePosition
 *
 * Owns the lending position shown on the markets screen:
 *   - Demo mode (no wallet / contract not configured) keeps a null position.
 *   - On-chain mode reads the position and debt breakdown from the lending
 *     contract, surfaces load errors and exposes `refreshPosition`.
 *   - Ticks a client-side elapsed-seconds estimate between refreshes so
 *     accrued interest can be projected without hammering the RPC.
 */

import { useCallback, useEffect, useState } from "react";
import {
  isOnChainConfigured,
  readDebtBreakdown,
  readPosition,
  type DebtBreakdown,
  type LendingPosition,
} from "@/lib/lending-client";

export type UsePositionParams = {
  /** Connected wallet address (null = demo mode). */
  address: string | null;
  /** False when the app must fall back to the demo ledger. */
  enabled?: boolean;
  /** Localized "position failed to load" message. */
  errorText: string;
};

export type UsePositionReturn = {
  position: LendingPosition | null;
  debtBreakdown: DebtBreakdown | null;
  /** Wall-clock ms of the last successful debt breakdown sync (null = n/a). */
  debtSyncedAt: number | null;
  /** Seconds since debtSyncedAt, ticking every 5s (0 in demo mode). */
  elapsedSeconds: number;
  positionError: string;
  loadingPosition: boolean;
  refreshPosition: () => Promise<void>;
};

export function usePosition({
  address,
  enabled = true,
  errorText,
}: UsePositionParams): UsePositionReturn {
  const configured = isOnChainConfigured();
  const [position, setPosition] = useState<LendingPosition | null>(null);
  const [debtBreakdown, setDebtBreakdown] = useState<DebtBreakdown | null>(null);
  const [debtSyncedAt, setDebtSyncedAt] = useState<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [positionError, setPositionError] = useState("");
  const [loadingPosition, setLoadingPosition] = useState(false);

  const refreshPosition = useCallback(async () => {
    if (!address || !configured || !enabled) {
      setPosition(null);
      setDebtBreakdown(null);
      setDebtSyncedAt(null);
      setElapsedSeconds(0);
      setPositionError("");
      return;
    }
    setLoadingPosition(true);
    setPositionError("");
    try {
      const [pos, breakdown] = await Promise.all([
        readPosition(address),
        readDebtBreakdown(address).catch(() => null),
      ]);
      setPosition(pos);
      setDebtBreakdown(breakdown);
      setDebtSyncedAt(breakdown ? Date.now() : null);
      setElapsedSeconds(0);
    } catch {
      setPosition(null);
      setDebtBreakdown(null);
      setDebtSyncedAt(null);
      setElapsedSeconds(0);
      setPositionError(errorText);
    } finally {
      setLoadingPosition(false);
    }
  }, [address, configured, enabled, errorText]);

  // Refresh the on-chain position on connect and wallet reconnection.
  useEffect(() => {
    void refreshPosition();
  }, [refreshPosition]);

  // Tick client-side accrued interest estimate between position refreshes.
  useEffect(() => {
    if (!address || !configured || !debtBreakdown || debtBreakdown.total <= 0n || debtSyncedAt === null) {
      return;
    }
    const timer = setInterval(() => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - debtSyncedAt) / 1000)));
    }, 5_000);
    return () => clearInterval(timer);
  }, [address, configured, debtBreakdown, debtSyncedAt]);

  return {
    position,
    debtBreakdown,
    debtSyncedAt,
    elapsedSeconds,
    positionError,
    loadingPosition,
    refreshPosition,
  };
}
