"use client";
/**
 * MarketsApp — composition shell for the /markets screen.
 *
 * Data lives in focused hooks (use-market-query-state, use-market-params,
 * use-position, use-trade-form via TradeSection, use-rate-model,
 * use-demo-ledger, use-oracle-guard, use-watchlist, use-trustline-prompts)
 * and UI in components/markets/ (MarketsTable, PositionSummary,
 * MarketsControls, MobileMarketList, RateModelSection, TradeSection with
 * TradePanel/TradeSheet, MarketCard, SourceBadge). This file wires wallet
 * context, the shared position/market data flow and the page layout.
 */

import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  filterAndSortMarkets,
  type Locale,
  type Market,
  type MarketPositionMap,
} from "@/lib/markets";
import { computeRisk, type Ledger } from "@/lib/demo-ledger";
import { Button, Card } from "@/components/ui";
import { useWallet } from "./wallet";
import { config, explorer } from "@/lib/config";
import { isOnChainConfigured } from "@/lib/lending-client";
import { projectAccruedInterest } from "@/lib/projection";
import { OnboardingChecklist } from "./onboarding-checklist";
import OraclePanel from "./oracle-panel";
import { PortfolioRisk } from "./portfolio-risk";
import { useOracleGuard } from "@/hooks/use-oracle-guard";
import { useSignReview } from "@/hooks/use-sign-review";
import { useMarketParams } from "@/hooks/use-market-params";
import { useMarketQueryState } from "@/hooks/use-market-query-state";
import { usePosition } from "@/hooks/use-position";
import { useDemoLedger } from "@/hooks/use-demo-ledger";
import { useRateModel } from "@/hooks/use-rate-model";
import { useTrustlinePrompts } from "@/hooks/use-trustline-prompts";
import MarketsTable from "./markets/markets-table";
import { MarketsControls } from "./markets/markets-controls";
import { MobileMarketList } from "./markets/mobile-market-list";
import { PositionSummary } from "./markets/position-summary";
import { RateModelSection } from "./markets/rate-model-section";
import { TradeSection } from "./markets/trade-section";
import { useWatchlist } from "@/hooks/use-watchlist";
import { useTxCenter } from "./tx-center";

export default function MarketsApp() {
  return <MarketsAppInner />;
}

function MarketsAppInner() {
  const { addToast, record, isDuplicate } = useTxCenter();
  const pendingTxs = useMemo(() => ({ record, isDuplicate }), [record, isDuplicate]);
  const {
    address,
    balance,
    balances,
    rawAccount,
    isUnfunded,
    error,
    openPicker,
    addTrustline,
    accountStatus,
    isFunding,
    fundError,
    fundAccount,
    signTransaction,
  } = useWallet();
  const locale = useLocale() as Locale;
  const t = useTranslations("market");

  const { searchInput, setSearchInput, debouncedSearch, sortBy, selectSort, mineOnly, setMineOnly } =
    useMarketQueryState();
  const { markets, loadingParams } = useMarketParams();
  const { watchlist, isStarred, toggle: toggleStar } = useWatchlist(address);
  const { ledger, save, hasSupplied, resetNotice, clearResetNotice } = useDemoLedger(address);
  const { prices: oraclePrices, timeSource, isLoading: isLoadingOracle, evaluate: evaluateOracle } =
    useOracleGuard();
  const { snapshot: rateSnapshot, snapshotKey: rateSnapshotKey, labels: rateChartLabels } =
    useRateModel();

  const configured = isOnChainConfigured();
  const onChainMode = Boolean(address && configured);

  const {
    position,
    assetPositions,
    debtBreakdown,
    elapsedSeconds,
    positionError,
    loadingPosition,
    refreshPosition,
  } = usePosition({ address, enabled: true, errorText: t("status.positionError") });

  const [sel, setSel] = useState<Market | null>(null);
  const [demoNotice, setDemoNotice] = useState<string | null>(null);
  // Shows the simulated fee, resources and auth entries before every signature.
  const { confirm: confirmSignReview, dialog: signReviewDialog } = useSignReview();
  const trustline = useTrustlinePrompts({
    addTrustline,
    translate: (key: string) => t(key),
  });

  // Oracle prices replace demo prices per market when a matching record exists.
  const activeMarkets = useMemo<Market[]>(() => {
    return markets.map((m) => {
      const matchingRecord =
        (m.contractId && oraclePrices[m.contractId]) ||
        (m.symbol === "USDC" && config.tokenId && oraclePrices[config.tokenId]) ||
        Object.values(oraclePrices).find(
          (op) => op.symbol.toLowerCase() === m.symbol.toLowerCase()
        );

      if (matchingRecord && matchingRecord.priceNumber !== null) {
        return {
          ...m,
          price: matchingRecord.priceNumber,
          priceSource: "oracle" as const,
        };
      }

      return {
        ...m,
        priceSource: "demo" as const,
      };
    });
  }, [oraclePrices, markets]);

  // Demo ledger positions, overlaid with the on-chain position for live markets.
  const marketPositions = useMemo<MarketPositionMap>(() => {
    const map: MarketPositionMap = { ...ledger };
    if (onChainMode && position) {
      for (const m of activeMarkets) {
        if (m.live) {
          if (m.asset === "native") {
            // Native XLM: use the aggregate position from the lending contract.
            map[m.symbol] = {
              supplied: position.collateral,
              borrowed: position.debt,
            };
          } else {
            // Non-native markets: use per-asset positions when available.
            const ap = assetPositions[m.symbol];
            if (ap) {
              map[m.symbol] = {
                supplied: ap.collateral,
                borrowed: ap.debt,
              };
            }
          }
        }
      }
    }
    return map;
  }, [ledger, onChainMode, position, assetPositions, activeMarkets]);

  const visibleMarkets = useMemo(
    () => {
      const filtered = filterAndSortMarkets(
        activeMarkets,
        { q: debouncedSearch, sort: sortBy, mine: mineOnly },
        marketPositions
      );
      // Starred markets float to the top
      if (watchlist.length === 0) return filtered;
      const starred = filtered.filter((m) => watchlist.includes(m.symbol));
      const rest = filtered.filter((m) => !watchlist.includes(m.symbol));
      return [...starred, ...rest];
    },
    [activeMarkets, debouncedSearch, sortBy, mineOnly, marketPositions, watchlist]
  );

  // Keep the selected market in sync when live params / prices update
  useEffect(() => {
    if (!sel) return;
    const updated = activeMarkets.find((m) => m.symbol === sel.symbol);
    if (updated && updated !== sel) setSel(updated);
  }, [activeMarkets, sel]);

  // Tick client-side accrued interest estimate between position refreshes.
  const projectedDebt = useMemo(() => {
    if (!debtBreakdown) return null;
    return projectAccruedInterest(
      debtBreakdown.principal,
      debtBreakdown.total,
      rateSnapshot.diagnostics.applied_rate_bps,
      elapsedSeconds,
    );
  }, [debtBreakdown, rateSnapshot.diagnostics.applied_rate_bps, elapsedSeconds]);

  const risk = useMemo(() => computeRisk(ledger, activeMarkets), [ledger, activeMarkets]);

  // Classic assets need a trustline before they can be held, supplied or repaid.

  function resetDemo() {
    save({});
    setDemoNotice(t("status.demoReset"));
    clearResetNotice();
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="mut mt-1 text-sm">{t("subtitle")}</p>
      </div>

      <OnboardingChecklist hasSupplied={hasSupplied} />

      {resetNotice && (
        <Card className="p-4 text-sm text-amber-400" role="alert">
          {t("status.storageReset")}
        </Card>
      )}

      <PositionSummary
        address={address}
        balance={balance}
        walletError={error}
        positionError={positionError}
        loadingPosition={loadingPosition}
        fundError={fundError}
        onChainMode={onChainMode}
        showFundButton={Boolean(address) && config.network === "testnet" && accountStatus === "unfunded"}
        isFunding={isFunding}
        onFund={fundAccount}
        onConnect={openPicker}
        position={position}
        projectedDebt={projectedDebt}
        risk={{ collateralUsd: risk.collateralUsd, borrowUsd: risk.borrowUsd, health: risk.health }}
        locale={locale}
      />

      <PortfolioRisk
        ledger={marketPositions as Ledger}
        markets={activeMarkets}
        address={address}
      />

      <MarketsControls
        searchInput={searchInput}
        onSearchChange={setSearchInput}
        sortBy={sortBy}
        onSortChange={selectSort}
        mineOnly={mineOnly}
        onMineOnlyChange={setMineOnly}
      />

      <MobileMarketList
        markets={visibleMarkets}
        ledger={ledger}
        locale={locale}
        starred={isStarred}
        onToggleStar={toggleStar}
        onTrade={setSel}
      />

      {trustline.banner && (
        <Card
          className={`p-4 text-sm ${trustline.banner.type === "error" ? "text-red-400" : "text-emerald-400"}`}
          role="alert"
        >
          {trustline.banner.text}
        </Card>
      )}

      {demoNotice && (
        <Card className="p-4 text-sm" role="status">
          {demoNotice}
        </Card>
      )}

      <MarketsTable
        markets={visibleMarkets}
        positions={marketPositions}
        locale={locale}
        loadingParams={loadingParams}
        wallet={{ address, isUnfunded, balances }}
        onChainMode={onChainMode}
        position={position}
        isStarred={isStarred}
        onToggleStar={toggleStar}
        onTrade={setSel}
        trustline={{ loadingSymbol: trustline.loadingSymbol, onAdd: trustline.add }}
      />

      <OraclePanel
        prices={oraclePrices}
        timeSource={timeSource}
        isLoading={isLoadingOracle}
      />

      <TradeSection
        market={sel}
        locale={locale}
        address={address}
        balance={balance}
        balances={balances}
        rawAccount={rawAccount}
        signTransaction={signTransaction}
        confirmSimulation={confirmSignReview}
        onChainMode={onChainMode}
        markets={activeMarkets}
        positions={marketPositions}
        ledger={ledger}
        save={save}
        pendingTxs={pendingTxs}
        addToast={addToast}
        onClose={() => setSel(null)}
        refreshPosition={refreshPosition}
        projectedDebt={projectedDebt}
        evaluateOracle={evaluateOracle}
        trustlineUi={{ loadingSymbol: trustline.loadingSymbol, error: trustline.error, onAdd: trustline.add }}
      />

      <RateModelSection
        snapshot={rateSnapshot}
        snapshotKey={rateSnapshotKey}
        labels={rateChartLabels}
      />

      <div className="flex items-center justify-between text-xs mut">
        <p>
          {t("contract")}:{" "}
          {config.lendingId ? (
            <a
              className="break-all underline"
              href={explorer(config.lendingId)}
              target="_blank"
              rel="noreferrer"
            >
              {config.lendingId}
            </a>
          ) : (
            t("notDeployed")
          )}
        </p>
        <Button variant="ghost" size="sm" className="text-xs" onClick={resetDemo}>
          {t("resetDemo")}
        </Button>
      </div>

      {signReviewDialog}
    </div>
  );
}
