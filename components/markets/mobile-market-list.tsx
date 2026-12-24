"use client";

/**
 * MobileMarketList
 *
 * Presentational stacked market cards for viewports below the sm breakpoint
 * (the sm+ layout uses MarketsTable). Renders the shared localized empty
 * state when no market matches the current filters.
 */

import { useTranslations } from "next-intl";
import { Card } from "@/components/ui";
import { toFloat, type Ledger } from "@/lib/demo-ledger";
import type { Locale, Market } from "@/lib/markets";
import MarketCard from "./market-card";

export type MobileMarketListProps = {
  markets: Market[];
  ledger: Ledger;
  locale: Locale;
  starred: (symbol: string) => boolean;
  onToggleStar: (symbol: string) => void;
  onTrade: (market: Market) => void;
};

export function MobileMarketList({
  markets,
  ledger,
  locale,
  starred,
  onToggleStar,
  onTrade,
}: MobileMarketListProps) {
  const t = useTranslations("market");

  return (
    <div className="space-y-3 sm:hidden">
      {markets.length === 0 ? (
        <Card className="p-6 text-center text-sm mut" role="status">
          {t("controls.noResults")}
        </Card>
      ) : (
        markets.map((m) => {
          const p = ledger[m.symbol];
          const suppliedFloat = p ? toFloat(p.supplied, m.decimals) : 0;
          const borrowedFloat = p ? toFloat(p.borrowed, m.decimals) : 0;
          return (
            <MarketCard
              key={m.symbol}
              market={m}
              locale={locale}
              supplied={p ? suppliedFloat : null}
              borrowed={p ? borrowedFloat : null}
              starred={starred(m.symbol)}
              onStar={(market) => onToggleStar(market.symbol)}
              onTrade={() => onTrade(m)}
            />
          );
        })
      )}
    </div>
  );
}
