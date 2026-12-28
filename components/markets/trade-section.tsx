"use client";

/**
 * TradeSection
 *
 * Container for the trade form surface of the markets screen: the desktop
 * inline panel (sm+) and the mobile bottom sheet both render the same
 * TradePanel. Mode / amount / validation / submit state comes from
 * `useTradeForm`, protocol pause reasons from `useProtocolStatus`, and the
 * missing-trustline prompt from wallet balances. The shell only supplies the
 * selected market, wallet accessors and ledger/position data.
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslations } from "next-intl";
import {
  calculateMinReserve,
  needsTrustline,
  type AccountBalancesMap,
  type HorizonAccount,
  type TrustlineErrorKind,
} from "@/lib/horizon";
import { formatNumber, type Locale, type Market, type MarketPositionMap } from "@/lib/markets";
import { computeRisk, toFloat, type Ledger } from "@/lib/demo-ledger";
import type { ProjectedDebtBreakdown, TradeMode } from "@/lib/projection";
import type {
  TradeFormPendingTxs,
  TradeFormSigner,
  TradeFormToastCenter,
} from "@/hooks/use-trade-form";
import type { ConfirmSignReview } from "@/lib/sign-review";
import type { TradeOracleGuard } from "@/hooks/use-oracle-guard";
import { useTradeForm } from "@/hooks/use-trade-form";
import { useProtocolStatus } from "@/components/protocol-status";
import TradePanel from "./trade-panel";
import TradeSheet from "./trade-sheet";

type TradeAction = "supply" | "borrow" | "withdraw" | "repay";

export type TradeSectionTrustlineUi = {
  loadingSymbol: string | null;
  error: { symbol: string; kind: TrustlineErrorKind } | null;
  onAdd: (market: Market) => void;
};

export type TradeSectionProps = {
  market: Market | null;
  locale: Locale;
  address: string | null;
  balance: string | null;
  balances: AccountBalancesMap;
  rawAccount: HorizonAccount | null;
  signTransaction: TradeFormSigner;
  /** Pre-signature review; the shell renders its dialog. */
  confirmSimulation?: ConfirmSignReview;
  onChainMode: boolean;
  /** Markets with the freshest parameters (activeMarkets). */
  markets: Market[];
  positions: MarketPositionMap;
  ledger: Ledger;
  save: (next: Ledger) => void;
  pendingTxs: TradeFormPendingTxs;
  addToast: TradeFormToastCenter["addToast"];
  onClose: () => void;
  refreshPosition: () => Promise<void>;
  projectedDebt: ProjectedDebtBreakdown | null;
  evaluateOracle: (mode: TradeMode) => TradeOracleGuard;
  trustlineUi: TradeSectionTrustlineUi;
};

export function TradeSection({
  market,
  locale,
  address,
  balance,
  balances,
  rawAccount,
  signTransaction,
  confirmSimulation,
  onChainMode,
  markets,
  positions,
  ledger,
  save,
  pendingTxs,
  addToast,
  onClose,
  refreshPosition,
  projectedDebt,
  evaluateOracle,
  trustlineUi,
}: TradeSectionProps) {
  const t = useTranslations("market");
  const tStatus = useTranslations("protocolStatus");
  const { status: protocolStatus, isActionAllowed } = useProtocolStatus();
  const isDemoMode = !address;

  // Classic assets need a trustline before they can be held, supplied or repaid.
  // The shared pure helper matches the selected asset against the Horizon
  // balances map via getAssetKey.
  const missingTrustline = Boolean(address) && needsTrustline(market, balances);
  const nativeDetail = balances["native"];
  const nativeBalanceXlm = nativeDetail ? Number(nativeDetail.balance) : 0;
  const nativeSellingXlm = nativeDetail ? Number(nativeDetail.sellingLiabilities ?? "0") : 0;
  // Prefer the exact Horizon reserve; fall back to the reserve already excluded from `available`.
  const minReserveXlm = rawAccount
    ? calculateMinReserve(rawAccount)
    : Math.max(
        0,
        nativeBalanceXlm - nativeSellingXlm - (nativeDetail ? Number(nativeDetail.available) : 0)
      );
  const spendableXlm = nativeBalanceXlm - nativeSellingXlm - minReserveXlm;

  const tradeForm = useTradeForm({
    locale,
    translate: (key: string, values?: Record<string, unknown>) =>
      values ? t(key, values as Parameters<typeof t>[1]) : t(key),
    market,
    markets,
    positions,
    ledger,
    onChainMode,
    address,
    balance,
    balances,
    minReserveXlm,
    projectedDebt,
    evaluateOracle,
    trustlineMissing: missingTrustline,
    signTransaction,
    confirmSimulation,
    save,
    pendingTxs,
    addToast,
    onConfirmed: refreshPosition,
  });

  // A newly selected market starts with a clean message/tx state; closing the
  // sheet also clears the typed amount. Keyed on the symbol: price refreshes
  // replace the market object and must not clear a pending transaction.
  const marketSymbol = market?.symbol;
  const setAmount = tradeForm.setAmount;
  const resetForm = tradeForm.reset;
  useEffect(() => {
    if (!marketSymbol) {
      setAmount("");
      return;
    }
    resetForm();
  }, [marketSymbol, setAmount, resetForm]);

  const oracleGuard = tradeForm.oracleGuard;
  const oracleReasonId = oracleGuard.reason ? "oracle-guard-reason" : undefined;
  const tradeMode = tradeForm.mode;
  const trustlineBlocksAction =
    missingTrustline && (tradeMode === "supply" || tradeMode === "repay");

  const getBlockedReason = useCallback(
    (action: TradeAction) => {
      if (!protocolStatus || protocolStatus.kind === "unknown") return null;
      if (protocolStatus.emergency === "Shutdown") return tStatus("reasonShutdown");
      if (protocolStatus.emergency === "Recovery" && (action === "supply" || action === "borrow")) {
        return tStatus("reasonRecovery");
      }
      if (protocolStatus.paused.All) return tStatus("reasonPaused");
      const pauseKey =
        action === "supply"
          ? "Supply"
          : action === "borrow"
          ? "Borrow"
          : action === "withdraw"
          ? "Withdraw"
          : "Repay";
      if (protocolStatus.paused[pauseKey]) return tStatus("reasonPaused");
      return null;
    },
    [protocolStatus, tStatus]
  );

  const getActionAvailability = useCallback(
    (action: TradeAction) => ({
      blocked: !isDemoMode && !isActionAllowed(action),
      reason: !isDemoMode ? getBlockedReason(action) : null,
    }),
    [isDemoMode, isActionAllowed, getBlockedReason]
  );

  const currentBlockedReason = !isDemoMode ? getBlockedReason(tradeMode) : null;
  const currentBlocked = !isDemoMode && !isActionAllowed(tradeMode);
  // Duplicate guard: block re-submission while the same action+asset is pending.
  const duplicatePending = useMemo(() => {
    if (!market || !onChainMode) return false;
    const lendingAction = tradeMode === "supply" ? "deposit" : tradeMode;
    return pendingTxs.isDuplicate(lendingAction, market.symbol);
  }, [market, onChainMode, tradeMode, pendingTxs]);

  const risk = useMemo(() => computeRisk(ledger, markets), [ledger, markets]);

  // Scroll the inline (sm+) panel into view when a market is selected.
  const panelRef = useRef<HTMLElement | null>(null);
  const selectedSymbol = market?.symbol;
  useEffect(() => {
    if (!selectedSymbol) return;
    if (typeof window === "undefined") return;
    if (
      typeof window.matchMedia === "function" &&
      window.matchMedia("(min-width: 640px)").matches
    ) {
      panelRef.current?.scrollIntoView({ block: "nearest" });
      panelRef.current?.querySelector("h2")?.focus();
    }
  }, [selectedSymbol]);

  if (!market) return null;

  const tradePanelNode = (
    <TradePanel
      market={market}
      mode={tradeForm.mode}
      onSelectMode={tradeForm.selectMode}
      getActionAvailability={getActionAvailability}
      amount={tradeForm.amount}
      onAmountChange={tradeForm.setAmount}
      onMax={tradeForm.fillMax}
      onSubmit={tradeForm.submit}
      busy={tradeForm.busy}
      submitBlocked={
        currentBlocked || trustlineBlocksAction || duplicatePending || Boolean(oracleGuard.blocked)
      }
      blockedReason={currentBlockedReason}
      duplicatePending={duplicatePending}
      trustline={{
        missing: missingTrustline,
        spendableXlm,
        issuer: market.asset !== "native" ? market.asset.issuer : undefined,
        isAdding: trustlineUi.loadingSymbol === market.symbol,
        error: trustlineUi.error?.symbol === market.symbol ? trustlineUi.error.kind : null,
        onAdd: () => trustlineUi.onAdd(market),
      }}
      risk={{
        collateralUsd: risk.collateralUsd,
        borrowUsd: risk.borrowUsd,
        limitUsd: risk.limitUsd,
        health: risk.health,
      }}
      projected={tradeForm.projected}
      repayBreakdown={tradeForm.repayBreakdownPreview}
      oracleGuard={oracleGuard}
      oracleGuardId={oracleReasonId}
      message={tradeForm.message}
      tx={tradeForm.tx}
      txStatusText={tradeForm.txStatusText}
    />
  );

  return (
    <>
      {/* sm+: inline trade panel */}
      <section
        ref={panelRef}
        aria-labelledby={`trade-heading-${market.symbol}`}
        className="card hidden max-w-md space-y-4 p-6 sm:block"
      >
        <div className="flex items-center justify-between">
          <h2 id={`trade-heading-${market.symbol}`} tabIndex={-1} className="text-xl font-semibold">
            {market.symbol}
          </h2>
          {market.depositCapRemaining !== null && market.depositCapRemaining !== undefined && (
            <span className="rounded bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300">
              {t("remainingCapacity", {
                amount: formatNumber(
                  toFloat(market.depositCapRemaining, market.decimals),
                  locale,
                  2
                ),
                symbol: market.symbol,
              })}
            </span>
          )}
        </div>
        {tradePanelNode}
      </section>
      {/* Mobile: bottom sheet */}
      <TradeSheet open title={market.symbol} subtitle={market.name} onClose={onClose}>
        {tradePanelNode}
      </TradeSheet>
    </>
  );
}
