"use client";

/**
 * useMarketQueryState
 *
 * Owns the markets list search/sort/"mine only" filter state:
 *   - Seeds from the current URL query (?q=&sort=&mine=1).
 *   - Debounces the free-text search by 150ms before filtering & syncing.
 *   - Persists search, sort and the position filter back into the URL via
 *     router.replace (scroll-preserving).
 */

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  buildMarketQueryString,
  parseMarketQueryParams,
  parseMarketSort,
  type MarketSortKey,
} from "@/lib/markets";

export const MARKET_SEARCH_DEBOUNCE_MS = 150;

export type UseMarketQueryStateReturn = {
  /** Raw search box contents (immediate, not debounced). */
  searchInput: string;
  setSearchInput: (value: string) => void;
  /** Search value used for filtering and URL sync (debounced). */
  debouncedSearch: string;
  /** Active sort key ("default" when no/unknown sort param is present). */
  sortBy: MarketSortKey;
  /** Applies a sort key; unknown values fall back to "default". */
  selectSort: (value: string) => void;
  /** Whether only markets with a position are shown. */
  mineOnly: boolean;
  setMineOnly: (value: boolean) => void;
};

export function useMarketQueryState(): UseMarketQueryStateReturn {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const initialQuery = parseMarketQueryParams(searchParams);

  const [searchInput, setSearchInput] = useState(initialQuery.q);
  const [debouncedSearch, setDebouncedSearch] = useState(initialQuery.q);
  const [sortBy, setSortBy] = useState<MarketSortKey>(initialQuery.sort);
  const [mineOnly, setMineOnly] = useState(initialQuery.mine);

  // Debounce search input by 150ms before filtering & syncing URL
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput);
    }, MARKET_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Persist search, sort, and position filter in URL query (?q=&sort=&mine=1)
  useEffect(() => {
    const nextQs = buildMarketQueryString(
      { q: debouncedSearch, sort: sortBy, mine: mineOnly },
      searchParams
    );
    if (nextQs === searchParams.toString()) return;
    router.replace(nextQs ? `${pathname}?${nextQs}` : pathname, { scroll: false });
  }, [debouncedSearch, sortBy, mineOnly, pathname, router, searchParams]);

  return {
    searchInput,
    setSearchInput,
    debouncedSearch,
    sortBy,
    selectSort: (value: string) => setSortBy(parseMarketSort(value)),
    mineOnly,
    setMineOnly,
  };
}
