"use client";

import { Button, Card } from "@/components/ui";
import { useTranslations } from "next-intl";
import { formatCurrency, formatNumber, formatPercent, type Locale, type Market } from "@/lib/markets";
import { getIsolationUtilizationPercent } from "@/lib/market-params";
import { toFloat } from "@/lib/demo-ledger";

type MarketCardProps = {
  market: Market;
  locale?: Locale;
  supplied?: number | null;
  borrowed?: number | null;
  starred?: boolean;
  onStar?: (market: Market) => void;
  onTrade: (market: Market) => void;
};

/** Compact mobile card for a single market (the sm+ layout uses the table in markets-app). */
export default function MarketCard({
  market,
  locale = "en" as Locale,
  supplied,
  borrowed,
  starred = false,
  onStar,
  onTrade,
}: MarketCardProps) {
  const t = useTranslations("market");
  const isolation = market.isolation;
  const isolationPercent = isolation ? getIsolationUtilizationPercent(isolation) : 0;

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <b>{market.symbol}</b> <span className="mut">{market.name}</span>
            {isolation && (
              <span
                data-testid="isolation-badge"
                className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300"
              >
                {t("isolation.badge")}
              </span>
            )}
          </div>
          <div className="text-sm">{formatCurrency(market.price, locale)}</div>
        </div>
        <div className="flex items-center gap-2">
          {onStar && (
            <button
              type="button"
              aria-pressed={starred}
              aria-label={
                starred
                  ? t("watchlist.unstarAriaLabel", { symbol: market.symbol })
                  : t("watchlist.starAriaLabel", { symbol: market.symbol })
              }
              onClick={() => onStar(market)}
              className={`rounded p-1 text-lg leading-none transition-colors ${
                starred
                  ? "text-yellow-400 hover:text-yellow-300"
                  : "text-zinc-500 hover:text-yellow-400"
              }`}
            >
              {starred ? "★" : "☆"}
            </button>
          )}
          <Button variant="ghost" aria-label={t("tradeAriaLabel", { symbol: market.symbol })} onClick={() => onTrade(market)}>
            {t("trade")}
          </Button>
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
        <div>
          <dt className="mut">{t("supplyApy")}</dt>
          <dd className="text-emerald-400">{formatPercent(market.supplyApy, locale)}</dd>
        </div>
        <div>
          <dt className="mut">{t("borrowApy")}</dt>
          <dd>{formatPercent(market.borrowApy, locale)}</dd>
        </div>
        {supplied != null && (
          <div>
            <dt className="mut">{t("supplied")}</dt>
            <dd>{formatNumber(supplied, locale, 4)}</dd>
          </div>
        )}
        {borrowed != null && (
          <div>
            <dt className="mut">{t("borrowed")}</dt>
            <dd>{formatNumber(borrowed, locale, 4)}</dd>
          </div>
        )}
      </dl>
      {isolation && (
        <div className="mt-3 space-y-1 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="mut">{t("isolation.ceiling")}</span>
            <span className="font-mono text-[11px]">
              {t("isolation.usageText", {
                percent: formatNumber(isolationPercent, locale, 0),
                debt: formatNumber(toFloat(isolation.debt, market.decimals), locale, 2),
                ceiling: formatNumber(toFloat(isolation.ceiling, market.decimals), locale, 2),
                symbol: market.symbol,
              })}
            </span>
          </div>
          <div
            role="progressbar"
            aria-valuenow={isolationPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={t("isolation.utilizationAria", { percent: isolationPercent })}
            className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800"
          >
            <div
              className={`h-full rounded-full transition-all ${
                isolationPercent >= 90
                  ? "bg-red-500"
                  : isolationPercent >= 70
                  ? "bg-amber-400"
                  : "bg-emerald-400"
              }`}
              style={{ width: `${isolationPercent}%` }}
            />
          </div>
        </div>
      )}
    </Card>
  );
}
