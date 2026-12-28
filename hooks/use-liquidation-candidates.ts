"use client";

import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  scanLiquidationCandidates,
  type LiquidationCandidate,
  type ScanLiquidationCandidatesResult,
} from "@/lib/liquidation";
import { queryKeys } from "@/lib/query-keys";

export type { LiquidationCandidate };

export interface UseLiquidationCandidatesReturn {
  candidates: LiquidationCandidate[];
  latestLedger: number | null;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  refresh: () => void;
}

/** Runs one scan; an aborted scan throws so a partial result is never cached. */
async function runScan(controller: AbortController): Promise<ScanLiquidationCandidatesResult> {
  const result = await scanLiquidationCandidates({ signal: controller.signal });
  if (controller.signal.aborted) throw new Error("Liquidation scan aborted");
  return result;
}

/**
 * Scans recent borrow/repay events to build a ranked table of liquidation
 * candidates. The scan is aborted when the component that calls this hook
 * unmounts, and cached for the lifetime of the page session.
 */
export function useLiquidationCandidates(): UseLiquidationCandidatesReturn {
  const queryClient = useQueryClient();
  const abortRef = useRef<AbortController | null>(null);

  // Abort the in-flight scan when the component unmounts.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const query = useQuery<ScanLiquidationCandidatesResult, Error>({
    queryKey: queryKeys.liquidationCandidates(),
    queryFn: async () => {
      // Cancel any previous scan before starting a new one.
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      return runScan(controller);
    },
    staleTime: Infinity,   // never auto-refetch; user drives refresh manually
    retry: false,
  });

  function refresh() {
    abortRef.current?.abort();
    queryClient.removeQueries({ queryKey: queryKeys.liquidationCandidates() });
    void queryClient.fetchQuery<ScanLiquidationCandidatesResult, Error>({
      queryKey: queryKeys.liquidationCandidates(),
      queryFn: async () => {
        const controller = new AbortController();
        abortRef.current = controller;
        return runScan(controller);
      },
    }).catch(() => {
      // The query state already holds the error; an aborted scan needs no report.
    });
  }

  return {
    candidates: query.data?.candidates ?? [],
    latestLedger: query.data?.latestLedger ?? null,
    isLoading: query.isLoading || query.isFetching,
    isError: query.isError,
    error: query.error,
    refresh,
  };
}
