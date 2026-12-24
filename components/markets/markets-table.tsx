"use client";

/**
 * MarketsTable
 *
 * Presentational desktop (sm+) markets table. Renders the filtered and sorted
 * market list with watchlist stars, price/source badges, live parameter
 * columns (LTV, liquidation threshold, capacity), wallet balances with
 * trustline prompts, and the per-market trade action. All state lives in the
 * markets-app shell and its hooks.
 */

import { useTranslations } from "next-intl";
import { Button, Card } from "@/components/ui";
import { toFloat } from "@/lib/demo-ledger";
import { DECIMALS } from "@/lib/amount";
import { bpsToPercent, getIsolationUtilizationPercent } from "@/lib/market-params";
import {
  formatCurrency,
  formatNumber,
  formatPercent,
  type Locale,
  type Market,
  type MarketPositionMap,
} from "@/lib/markets";
import type { LendingPosition } from "@/lib/lending-client";
import { SourceBadge } from "./source-badge";

export type MarketsTableTrustline = {
  /** Symbol currently submitting an add-trustline transaction (null = idle). */
  loadingSymbol: string | null;
  onAdd: (market: Market) => void;
};

export type MarketsTableProps = {
  markets: Market[];
  /** Merged demo + on-chain positions keyed by symbol. */
  positions: MarketPositionMap;
  locale: Locale;
  /** True while live market params are loading (skeletons the param columns). */
  loadingParams: boolean;
  wallet: {
    address: string | null;
    isUnfunded: boolean;
    balances: Record<string, { available?: string } | undefined>;
  };
  onChainMode: boolean;
  position: LendingPosition | null;
  isStarred: (symbol: string) => boolean;
  onToggleStar: (symbol: string) => void;
  onTrade: (market: Market) => void;
  trustline: MarketsTableTrustline;
};

export default function MarketsTable({
  markets,
  positions,
  locale,
  loadingParams,
  wallet,
  onChainMode,
  position,
  isStarred,
  onToggleStar,
  onTrade,
  trustline,
}: MarketsTableProps) {
  const t = useTranslations("market");
  const badgeT = (key: string) => t(key);
  const { address, isUnfunded, balances } = wallet;

  return (
    <Card className="hidden overflow-x-auto sm:block">
      <table aria-label={t("title")} className="w-full min-w-[640px] text-left text-sm">
        <thead className="mut">
          <tr className="border-b border-[var(--line)]">
            {[
              "★",
              t("asset"),
              t("price"),
              t("supplyApy"),
              t("borrowApy"),
              t("ltv"),
              t("liquidationThreshold"),
              t("capacity"),
              t("totalSupplied"),
              t("yourPosition"),
              t("wallet"),
              t("trade"),
            ].map((h) => (
              <th key={String(h)} scope="col" className="p-4 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {markets.length === 0 ? (
            <tr>
              <td colSpan={12} className="p-6 text-center text-sm mut" role="status">
                {t("controls.noResults")}
              </td>
            </tr>
          ) : (
            markets.map((m) => {
              const rawP = positions[m.symbol];
              const p = rawP ?? null;
              const suppliedFloat = p ? toFloat(BigInt(p.supplied), m.decimals) : 0;
              const borrowedFloat = p ? toFloat(BigInt(p.borrowed), m.decimals) : 0;
              const live = Boolean(m.live);
              const onchainRow = live && onChainMode && position
                ? `+${formatNumber(toFloat(position.collateral, DECIMALS), locale, 4)} / -${formatNumber(toFloat(position.debt, DECIMALS), locale, 4)}`
                : null;
              const isOracle = m.priceSource === "oracle";
              const ltvDisplay = m.ltvBps !== undefined ? bpsToPercent(m.ltvBps) : m.ltv * 100;
              const liqThresholdDisplay = m.liqThresholdBps !== undefined ? bpsToPercent(m.liqThresholdBps) : 80;
              const capBigInt = m.supplyCap ?? BigInt(0);
              const isUncapped = capBigInt === BigInt(0);
              const capFloat = isUncapped ? null : toFloat(capBigInt, m.decimals);
              const capacityPercent =
                capFloat && capFloat > 0 ? Math.min(100, Math.round((m.totalSupply / capFloat) * 100)) : 0;
              return (
                <tr key={m.symbol} className="border-b border-[var(--line)] last:border-0">
                  <td className="p-4">
                    <button
                      type="button"
                      aria-pressed={isStarred(m.symbol)}
                      aria-label={
                        isStarred(m.symbol)
                          ? t("watchlist.unstarAriaLabel", { symbol: m.symbol })
                          : t("watchlist.starAriaLabel", { symbol: m.symbol })
                      }
                      onClick={() => onToggleStar(m.symbol)}
                      className={`rounded p-1 text-lg leading-none transition-colors ${
                        isStarred(m.symbol)
                          ? "text-yellow-400 hover:text-yellow-300"
                          : "text-zinc-500 hover:text-yellow-400"
                      }`}
                    >
                      {isStarred(m.symbol) ? "★" : "☆"}
                    </button>
                  </td>
                  <td className="p-4">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <b>{m.symbol}</b> <span className="mut">{m.name}</span>
                      {m.isolation && (
                        <span
                          data-testid={`isolation-badge-${m.symbol}`}
                          className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300"
                        >
                          {t("isolation.badge")}
                        </span>
                      )}
                    </div>
                    {m.isolation && (() => {
                      const pct = getIsolationUtilizationPercent(m.isolation);
                      return (
                        <div className="mt-1.5 max-w-[180px] space-y-0.5">
                          <div className="text-[10px] font-mono mut">
                            {t("isolation.usageText", {
                              percent: formatNumber(pct, locale, 0),
                              debt: formatNumber(toFloat(m.isolation.debt, m.decimals), locale, 2),
                              ceiling: formatNumber(toFloat(m.isolation.ceiling, m.decimals), locale, 2),
                              symbol: m.symbol,
                            })}
                          </div>
                          <div
                            role="progressbar"
                            aria-valuenow={pct}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label={t("isolation.utilizationAria", { percent: pct })}
                            className="h-1 w-full overflow-hidden rounded-full bg-zinc-800"
                          >
                            <div
                              className={`h-full rounded-full ${
                                pct >= 90 ? "bg-red-500" : pct >= 70 ? "bg-amber-400" : "bg-emerald-400"
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })()}
                  </td>
                  <td className="p-4">
                    <div className="flex items-center gap-1.5">
                      <span>{formatCurrency(m.price, locale)}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.2 rounded font-medium border ${
                          isOracle
                            ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                            : "bg-zinc-500/10 text-zinc-400 border-zinc-500/30"
                        }`}
                      >
                        {isOracle ? t("oracle.oracleSource") : t("oracle.demoSource")}
                      </span>
                    </div>
                  </td>
                  <td className="p-4 text-emerald-400">{formatPercent(m.supplyApy, locale)}</td>
                  <td className="p-4">{formatPercent(m.borrowApy, locale)}</td>
                  <td className="p-4">
                    {loadingParams ? (
                      <span className="inline-block h-4 w-12 animate-pulse rounded bg-zinc-800" />
                    ) : (
                      <span className="inline-flex items-center gap-1.5">
                        <span>{formatPercent(ltvDisplay, locale)}</span>
                        <SourceBadge source={m.sources?.ltv} t={badgeT} />
                      </span>
                    )}
                  </td>
                  <td className="p-4">
                    {loadingParams ? (
                      <span className="inline-block h-4 w-12 animate-pulse rounded bg-zinc-800" />
                    ) : (
                      <span className="inline-flex items-center gap-1.5">
                        <span>{formatPercent(liqThresholdDisplay, locale)}</span>
                        <SourceBadge source={m.sources?.liqThreshold} t={badgeT} />
                      </span>
                    )}
                  </td>
                  <td className="p-4">
                    {loadingParams ? (
                      <span className="inline-block h-4 w-24 animate-pulse rounded bg-zinc-800" />
                    ) : isUncapped ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="mut">{t("uncapped")}</span>
                        <SourceBadge source={m.sources?.supplyCap} t={badgeT} />
                      </span>
                    ) : (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span>{capacityPercent}%</span>
                          <SourceBadge source={m.sources?.supplyCap} t={badgeT} />
                        </div>
                        <div className="h-1.5 w-24 overflow-hidden rounded-full bg-zinc-800">
                          <div
                            className={`h-full rounded-full ${capacityPercent > 90 ? "bg-rose-500" : "bg-emerald-500"}`}
                            style={{ width: `${capacityPercent}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </td>
                  <td className="p-4">{formatNumber(m.totalSupply, locale, 0)}</td>
                  <td className="p-4 mut">
                    {live
                      ? onChainMode
                        ? onchainRow ?? "-"
                        : p
                          ? `+${formatNumber(suppliedFloat, locale, 4)} / -${formatNumber(borrowedFloat, locale, 4)}`
                          : "-"
                      : "-"}
                  </td>
                  <td className="p-4" data-testid={`wallet-balance-${m.symbol}`}>
                    {!address ? (
                      <span className="mut">-</span>
                    ) : isUnfunded ? (
                      <span className="mut text-xs">{t("unfunded")}</span>
                    ) : m.asset === "native" ? (
                      <span>
                        {balances["native"]
                          ? `${formatNumber(Number(balances["native"]?.available), locale, 2)} XLM`
                          : "0.00 XLM"}
                      </span>
                    ) : (() => {
                      const key = `${m.asset.code}:${m.asset.issuer}`;
                      const detail = balances[key] || balances[m.asset.code];
                      if (detail) {
                        return (
                          <span>
                            {formatNumber(Number(detail.available), locale, 2)} {m.symbol}
                          </span>
                        );
                      }
                      const isLoading = trustline.loadingSymbol === m.symbol;
                      return (
                        <button
                          className="btn-ghost text-xs px-2 py-1 text-emerald-400 hover:text-emerald-300 border border-emerald-500/30 rounded"
                          onClick={() => trustline.onAdd(m)}
                          disabled={isLoading}
                          aria-label={t("addTrustline")}
                        >
                          {isLoading ? t("addingTrustline") : t("addTrustline")}
                        </button>
                      );
                    })()}
                  </td>
                  <td className="p-4 text-right">
                    {live ? (
                      <Button variant="ghost" aria-label={`${t("trade")} ${m.symbol}`} onClick={() => onTrade(m)}>
                        {t("trade")}
                      </Button>
                    ) : (
                      <span className="mut">{t("comingSoon")}</span>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </Card>
  );
}
