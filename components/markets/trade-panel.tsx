"use client";

/**
 * TradePanel
 *
 * Presentational trade form shared by the desktop inline panel and the mobile
 * trade sheet: action tabs (with roving keyboard navigation), amount input with
 * a Max button, trustline prompt, submit button, projection preview, and
 * message/tx status feedback. All state lives in `useTradeForm` / the shell.
 */

import { useTranslations } from "next-intl";
import { txExplorer } from "@/lib/config";
import type { TrustlineErrorKind } from "@/lib/horizon";
import type { Market } from "@/lib/markets";
import type {
  ProjectedPosition,
  TradeMode,
} from "@/lib/projection";
import type { LendingTx } from "@/lib/lending-client";
import type { TradeOracleGuard } from "@/hooks/use-oracle-guard";
import { TRADE_ACTIONS } from "@/hooks/use-trade-form";
import {
  TradePreview,
  type RepayBreakdownPreview,
} from "@/components/trade-preview";
import TrustlinePrompt from "@/components/trustline-prompt";

export type TradeActionAvailability = {
  blocked: boolean;
  reason: string | null;
};

export type TradePanelTrustline = {
  /** Whether the selected classic asset is missing a trustline. */
  missing: boolean;
  spendableXlm: number;
  issuer?: string;
  isAdding: boolean;
  error: TrustlineErrorKind | null;
  onAdd: () => void;
};

export type TradePanelProps = {
  market: Market;
  mode: TradeMode;
  onSelectMode: (mode: TradeMode) => void;
  /** Per-action protocol availability for the tab row. */
  getActionAvailability: (action: TradeMode) => TradeActionAvailability;
  amount: string;
  onAmountChange: (value: string) => void;
  onMax: () => void;
  onSubmit: () => void;
  busy: boolean;
  /** Disables the confirm button (protocol pause / trustline / duplicate). */
  submitBlocked: boolean;
  blockedReason: string | null;
  duplicatePending: boolean;
  trustline: TradePanelTrustline;
  risk: {
    collateralUsd: number;
    borrowUsd: number;
    limitUsd: number;
    health: number;
  };
  projected: ProjectedPosition | null;
  repayBreakdown: RepayBreakdownPreview | null;
  oracleGuard: TradeOracleGuard | null;
  oracleGuardId?: string;
  message: { text: string; isError: boolean } | null;
  tx: LendingTx | null;
  txStatusText: string | null;
};

export default function TradePanel({
  market,
  mode,
  onSelectMode,
  getActionAvailability,
  amount,
  onAmountChange,
  onMax,
  onSubmit,
  busy,
  submitBlocked,
  blockedReason,
  duplicatePending,
  trustline,
  risk,
  projected,
  repayBreakdown,
  oracleGuard,
  oracleGuardId,
  message,
  tx,
  txStatusText,
}: TradePanelProps) {
  const t = useTranslations("market");
  const tStatus = useTranslations("protocolStatus");

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-1 text-sm" role="tablist" aria-label={`${market.symbol} ${t("actions")}`}>
        {TRADE_ACTIONS.map((x) => {
          const availability = getActionAvailability(x);
          return (
            <button
              key={x}
              role="tab"
              data-action={x}
              aria-selected={mode === x}
              tabIndex={mode === x ? 0 : -1}
              disabled={availability.blocked}
              title={
                availability.reason
                  ? tStatus("actionBlockedTooltip", { reason: availability.reason })
                  : undefined
              }
              onKeyDown={(event) => {
                const direction =
                  event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                if (!direction) return;

                const tabs = Array.from(
                  event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                    '[role="tab"]:not(:disabled)'
                  ) ?? []
                );
                const currentIndex = tabs.indexOf(event.currentTarget);
                if (currentIndex < 0 || tabs.length < 2) return;

                event.preventDefault();
                const nextTab = tabs[(currentIndex + direction + tabs.length) % tabs.length];
                const nextAction = TRADE_ACTIONS.find(
                  (action) => action === nextTab.dataset.action
                );
                if (!nextAction) return;

                nextTab.focus();
                onSelectMode(nextAction);
              }}
              onClick={() => {
                if (availability.blocked) return;
                onSelectMode(x);
              }}
              className={`rounded-lg py-2 ${
                availability.blocked
                  ? "opacity-40 cursor-not-allowed bg-slate-800 text-slate-500 border border-slate-700"
                  : mode === x
                  ? "btn"
                  : "btn-ghost"
              }`}
            >
              {t(x)}
            </button>
          );
        })}
      </div>
      {blockedReason && (
        <div className="text-xs text-amber-400 bg-amber-950/40 border border-amber-900/60 p-2.5 rounded-lg">
          {tStatus("actionBlockedTooltip", { reason: blockedReason })}
        </div>
      )}
      {trustline.missing && (
        <TrustlinePrompt
          symbol={market.symbol}
          spendableXlm={trustline.spendableXlm}
          issuer={trustline.issuer}
          isAdding={trustline.isAdding}
          error={trustline.error}
          onAdd={trustline.onAdd}
        />
      )}
      <div className="flex items-center gap-2">
        <input
          className="flex-1"
          inputMode="decimal"
          placeholder={t("amountIn", { symbol: market.symbol })}
          value={amount}
          onChange={(e) => onAmountChange(e.target.value)}
          disabled={busy}
          aria-label={t("amountIn", { symbol: market.symbol })}
        />
        <button
          type="button"
          className="btn-ghost rounded-lg px-3 py-2 text-xs font-semibold"
          onClick={onMax}
          disabled={busy}
        >
          {t("debtBreakdown.max")}
        </button>
      </div>
      <button
        className="btn w-full"
        onClick={onSubmit}
        disabled={busy || submitBlocked}
        aria-describedby={oracleGuardId}
        title={
          duplicatePending
            ? t("status.duplicatePending")
            : blockedReason
            ? tStatus("actionBlockedTooltip", { reason: blockedReason })
            : undefined
        }
      >
        {busy ? t("status.pending") : t("confirm", { action: t(mode) })}
      </button>
      <TradePreview
        currentCollateralUsd={risk.collateralUsd}
        currentBorrowUsd={risk.borrowUsd}
        currentLimitUsd={risk.limitUsd}
        currentHealth={risk.health}
        projected={projected}
        repayBreakdown={repayBreakdown}
        oracleGuard={oracleGuard}
        oracleGuardId={oracleGuardId}
      />
      {message && (
        <p
          className={message.isError ? "text-amber-400 text-sm" : "mut text-sm"}
          role={message.isError ? "alert" : "status"}
        >
          {message.text}
        </p>
      )}
      {tx && (
        <div className="text-sm" role="status">
          <p className={tx.status === "failed" ? "text-red-300" : tx.status === "confirmed" ? "text-emerald-400" : "mut"}>
            {txStatusText}
          </p>
          {tx.hash && (
            <a
              className="break-all underline"
              href={txExplorer(tx.hash)}
              target="_blank"
              rel="noreferrer"
            >
              {t("viewTx")}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
