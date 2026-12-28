"use client";

/**
 * useTrustlinePrompts
 *
 * Owns the add-trustline interaction shared by the markets table and the trade
 * panel: pending symbol, localized success/error banner text, and the
 * classified error kind rendered by TrustlinePrompt.
 */

import { useCallback, useState } from "react";
import { classifyTrustlineError, type TrustlineErrorKind } from "@/lib/horizon";
import type { Market } from "@/lib/markets";
import { TRUSTLINE_ERROR_MESSAGE_KEYS } from "@/components/trustline-prompt";

export type TrustlineBanner = { type: "success" | "error"; text: string } | null;

export type UseTrustlinePromptsParams = {
  /** Wallet addTrustline signer. */
  addTrustline: (asset: { code: string; issuer: string }) => Promise<{ hash: string }>;
  /** Translation function for the "market" namespace. */
  translate: (key: string) => string;
};

export type UseTrustlinePromptsReturn = {
  /** Symbol currently submitting a trustline transaction (null = idle). */
  loadingSymbol: string | null;
  /** Banner shown under the market list. */
  banner: TrustlineBanner;
  /** Classified failure for the last attempt (rendered by TrustlinePrompt). */
  error: { symbol: string; kind: TrustlineErrorKind } | null;
  /** Adds the classic-asset trustline for the given market (native is a no-op). */
  add: (market: Market) => Promise<void>;
};

export function useTrustlinePrompts({
  addTrustline,
  translate,
}: UseTrustlinePromptsParams): UseTrustlinePromptsReturn {
  const [loadingSymbol, setLoadingSymbol] = useState<string | null>(null);
  const [banner, setBanner] = useState<TrustlineBanner>(null);
  const [error, setError] = useState<{ symbol: string; kind: TrustlineErrorKind } | null>(null);

  const add = useCallback(
    async (market: Market) => {
      if (market.asset === "native") return;
      setLoadingSymbol(market.symbol);
      setBanner(null);
      setError(null);
      try {
        await addTrustline(market.asset);
        setBanner({ type: "success", text: translate("trustlineAdded") });
      } catch (err) {
        const kind = classifyTrustlineError(err);
        setError({ symbol: market.symbol, kind });
        setBanner({ type: "error", text: translate(TRUSTLINE_ERROR_MESSAGE_KEYS[kind]) });
      } finally {
        setLoadingSymbol(null);
      }
    },
    [addTrustline, translate]
  );

  return { loadingSymbol, banner, error, add };
}
