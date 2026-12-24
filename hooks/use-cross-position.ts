"use client";

import { useContext, useState } from "react";
import { QueryClientContext, useQuery } from "@tanstack/react-query";
import { createQueryClient } from "@/components/query-provider";
import { config } from "@/lib/config";
import {
  readCrossPosition,
  type CrossPositionData,
  type ReadCrossAssetOptions,
} from "@/lib/cross-asset";
import { qk } from "@/lib/query-keys";
import { isContractId } from "@/lib/stellar-address";

export const CROSS_POSITION_STALE_MS = 30_000;

export function useCrossPosition(
  address: string | null | undefined,
  options?: ReadCrossAssetOptions,
) {
  const existingClient = useContext(QueryClientContext);
  const [fallbackClient] = useState(() =>
    existingClient ? null : createQueryClient(),
  );
  const queryClient = existingClient ?? fallbackClient ?? undefined;

  const trimmedAddress = address?.trim() || "";
  const contractId = options?.contractId ?? config.lendingId;
  const enabled = Boolean(trimmedAddress && isContractId(contractId));

  return useQuery<CrossPositionData, Error>(
    {
      queryKey: qk.crossPosition(trimmedAddress || null),
      queryFn: () => readCrossPosition(trimmedAddress, options),
      enabled,
      staleTime: CROSS_POSITION_STALE_MS,
      retry: false,
    },
    queryClient,
  );
}
