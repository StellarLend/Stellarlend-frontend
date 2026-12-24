"use client";

/**
 * useMarketParams
 *
 * Loads market parameter data for the markets screen:
 *   - Starts from the static demo MARKETS list so the table renders instantly.
 *   - Concurrently fetches live on-chain params (LTV, thresholds, caps,
 *     isolation config) and swaps them in when they resolve.
 *   - Exposes `loadingParams` so the table can skeleton the param columns.
 */

import { useEffect, useState } from "react";
import { MARKETS, type Market } from "@/lib/markets";
import { fetchLiveMarketParams } from "@/lib/market-params";

export type UseMarketParamsReturn = {
  /** Markets with the freshest parameters available (demo or on-chain). */
  markets: Market[];
  /** True until the live parameter fetch settles. */
  loadingParams: boolean;
};

export function useMarketParams(): UseMarketParamsReturn {
  const [markets, setMarkets] = useState<Market[]>(MARKETS);
  const [loadingParams, setLoadingParams] = useState(true);

  // Concurrently fetch live market params (LTV, thresholds, caps) without
  // blocking table rendering.
  useEffect(() => {
    let active = true;
    fetchLiveMarketParams(MARKETS)
      .then((live) => {
        if (active) setMarkets(live);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingParams(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return { markets, loadingParams };
}
