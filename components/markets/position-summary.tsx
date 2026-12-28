"use client";

/**
 * PositionSummary
 *
 * Presentational summary card for the markets screen: wallet / demo-mode line,
 * fund + connect actions, health chip, and collateral / borrowed / health
 * stats (with the on-chain debt breakdown when available). The shell supplies
 * the demo-vs-on-chain position inputs and the risk aggregates; formatting
 * stays here so demo and on-chain modes render exactly as before.
 */

import { useTranslations } from "next-intl";
import { Button, Card, Stat } from "@/components/ui";
import { HealthIndicator } from "@/components/health-indicator";
import { DECIMALS } from "@/lib/demo-ledger";
import { normaliseHealthFactor, type LendingPosition } from "@/lib/lending-client";
import { formatTokenDisplay } from "@/lib/format";
import { formatCurrency, formatNumber, type Locale } from "@/lib/markets";
import type { ProjectedDebtBreakdown } from "@/lib/projection";

export type PositionSummaryRisk = {
  collateralUsd: number;
  borrowUsd: number;
  health: number;
};

export type PositionSummaryProps = {
  address: string | null;
  balance: string | null;
  walletError: string | null;
  positionError: string;
  loadingPosition: boolean;
  fundError: string | null;
  onChainMode: boolean;
  /** Whether the Friendbot funding button applies (testnet unfunded account). */
  showFundButton: boolean;
  isFunding: boolean;
  onFund: () => void;
  onConnect: () => void;
  /** On-chain position (demo mode passes null and relies on `risk`). */
  position: LendingPosition | null;
  projectedDebt: ProjectedDebtBreakdown | null;
  risk: PositionSummaryRisk;
  locale: Locale;
};

export function PositionSummary({
  address,
  balance,
  walletError,
  positionError,
  loadingPosition,
  fundError,
  onChainMode,
  showFundButton,
  isFunding,
  onFund,
  onConnect,
  position,
  projectedDebt,
  risk,
  locale,
}: PositionSummaryProps) {
  const t = useTranslations("market");
  const tw = useTranslations("wallet");

  const health = onChainMode
    ? position
      ? normaliseHealthFactor(position.healthFactor)
      : null
    : risk.health;
  const collateralText = onChainMode
    ? position
      ? formatTokenDisplay(position.collateral, DECIMALS, "XLM", 4, locale)
      : "-"
    : formatCurrency(risk.collateralUsd, locale);
  const borrowedText = onChainMode
    ? projectedDebt
      ? formatTokenDisplay(projectedDebt.total, DECIMALS, "XLM", 4, locale)
      : position
      ? formatTokenDisplay(position.debt, DECIMALS, "XLM", 4, locale)
      : "-"
    : formatCurrency(risk.borrowUsd, locale);

  return (
    <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="min-w-0 text-sm">
        <div className="mut">{t("wallet")}</div>
        {address ? (
          <div className="min-w-0">
            <span className="block truncate font-mono">
              {address.slice(0, 8)}...{address.slice(-6)}
            </span>
            <span className="mut"> - {balance ?? "..."} XLM</span>
          </div>
        ) : (
          <div>{t("demoMode")}</div>
        )}
        {onChainMode && <div className="mut text-xs">{t("onchainMode")}</div>}
        {address && !onChainMode && <div className="mut text-xs">{t("status.demoFallback")}</div>}
        {walletError && <div className="mt-1 text-amber-400">{walletError}</div>}
        {positionError && <div className="mt-1 text-amber-400">{positionError}</div>}
        {loadingPosition && <div className="mut text-xs">{t("status.loadingPosition")}</div>}
        {fundError && <div className="mt-1 text-red-400">{fundError}</div>}
      </div>
      {showFundButton && (
        <button
          className="btn text-xs py-1.5 px-3 bg-amber-500 hover:bg-amber-600 text-black font-semibold rounded"
          onClick={onFund}
          disabled={isFunding}
        >
          {isFunding ? tw("funding") : tw("fundWithFriendbot")}
        </button>
      )}
      {!address && (
        <Button variant="primary" className="w-full sm:w-auto" onClick={onConnect}>
          {t("connectFreighter")}
        </Button>
      )}
      <HealthIndicator />
      <div className="grid w-full grid-cols-3 gap-3 text-sm sm:w-auto sm:gap-6">
        <Stat k={t("collateral")} v={collateralText} />
        <div>
          <Stat k={t("borrowed")} v={borrowedText} />
          {onChainMode && projectedDebt && projectedDebt.total > 0n && (
            <div className="mt-1 space-y-0.5 text-xs mut" data-testid="debt-breakdown">
              <div>
                {t("debtBreakdown.principal")}:{" "}
                <span className="font-mono">
                  {formatTokenDisplay(projectedDebt.principal, DECIMALS, "XLM", 4, locale)}
                </span>
              </div>
              <div>
                {t("debtBreakdown.accruedInterest")}:{" "}
                <span className="font-mono">
                  {formatTokenDisplay(projectedDebt.accrued, DECIMALS, "XLM", 4, locale)}
                </span>
              </div>
            </div>
          )}
        </div>
        <Stat
          k={t("health")}
          v={health === Infinity || health === null ? t("nA") : formatNumber(health, locale)}
          tone={health !== null && health < 1.2 ? "danger" : "positive"}
        />
      </div>
    </Card>
  );
}
