"use client";

import { useLocale, useTranslations } from "next-intl";
import { formatCurrency, formatNumber, formatPercent, type Locale } from "@/lib/markets";
import { formatTokenDisplay } from "@/lib/format";
import type { ProjectedPosition } from "@/lib/projection";
import type { TradeOracleGuard } from "@/hooks/use-oracle-guard";

export interface RepayBreakdownPreview {
  currentPrincipal: bigint;
  currentAccrued: bigint;
  remainingPrincipal: bigint;
  remainingAccrued: bigint;
  decimals: number;
  symbol: string;
  isEstimate?: boolean;
}

export interface TradePreviewProps {
  currentCollateralUsd: number;
  currentBorrowUsd: number;
  currentLimitUsd: number;
  currentHealth: number;
  projected: ProjectedPosition | null;
  repayBreakdown?: RepayBreakdownPreview | null;
  oracleGuard?: TradeOracleGuard | null;
  oracleGuardId?: string;
  isolationNotice?: string | null;
}

export function TradePreview({
  currentCollateralUsd,
  currentBorrowUsd,
  currentLimitUsd,
  currentHealth,
  projected,
  repayBreakdown,
  oracleGuard,
  oracleGuardId,
  isolationNotice,
}: TradePreviewProps) {
  const locale = useLocale() as Locale;
  const t = useTranslations("market");

  const hasOracleNotice = Boolean(
    oracleGuard?.reason && (oracleGuard.blocked || oracleGuard.warning)
  );
  const hasIsolationNotice = Boolean(isolationNotice);

  if (!projected && !hasOracleNotice && !hasIsolationNotice) {
    return null;
  }

  const currentLimitPercent =
    currentLimitUsd > 0
      ? Math.min(100, Math.max(0, (currentBorrowUsd / currentLimitUsd) * 100))
      : currentBorrowUsd > 0
      ? 100
      : 0;

  const formatHf = (hf: number): string => {
    if (!isFinite(hf) || hf === Infinity) {
      return "∞";
    }
    return formatNumber(hf, locale, 2);
  };

  const getHfTone = (hf: number) => {
    if (hf < 1.0) return "text-red-500 font-bold";
    if (hf < 1.2) return "text-amber-400 font-medium";
    return "text-emerald-400 font-medium";
  };

  const getLimitTone = (percent: number) => {
    if (percent >= 100) return "text-red-500 font-bold";
    if (percent >= 80) return "text-amber-400 font-medium";
    return "text-emerald-400 font-medium";
  };

  return (
    <div className="space-y-3 rounded-lg border border-[var(--line)] bg-[#080d1a] p-3 text-xs" data-testid="trade-preview">
      {projected && (
        <>
          <div className="font-semibold text-mut">{t("preview.title")}</div>

          <div className="space-y-2">
            {/* Borrow limit used */}
            <div className="flex items-center justify-between">
              <span className="mut">{t("preview.borrowLimitUsed")}</span>
              <div className="flex items-center gap-1.5 font-mono">
                <span className={getLimitTone(currentLimitPercent)}>
                  {formatPercent(currentLimitPercent, locale)}
                </span>
                <span className="mut">→</span>
                <span className={getLimitTone(projected.borrowLimitUsedPercent)}>
                  {formatPercent(projected.borrowLimitUsedPercent, locale)}
                </span>
              </div>
            </div>

            {/* Health Factor */}
            <div className="flex items-center justify-between">
              <span className="mut">{t("preview.healthFactor")}</span>
              <div className="flex items-center gap-1.5 font-mono">
                <span className={getHfTone(currentHealth)}>
                  {formatHf(currentHealth)}
                </span>
                <span className="mut">→</span>
                <span className={getHfTone(projected.health)}>
                  {formatHf(projected.health)}
                </span>
              </div>
            </div>

            {/* Collateral */}
            <div className="flex items-center justify-between">
              <span className="mut">{t("preview.collateral")}</span>
              <div className="flex items-center gap-1.5 font-mono">
                <span>{formatCurrency(currentCollateralUsd, locale)}</span>
                <span className="mut">→</span>
                <span>{formatCurrency(projected.collateralUsd, locale)}</span>
              </div>
            </div>

            {/* Debt */}
            <div className="flex items-center justify-between">
              <span className="mut">{t("preview.debt")}</span>
              <div className="flex items-center gap-1.5 font-mono">
                <span>{formatCurrency(currentBorrowUsd, locale)}</span>
                <span className="mut">→</span>
                <span>{formatCurrency(projected.borrowUsd, locale)}</span>
              </div>
            </div>

            {repayBreakdown && (
              <>
                <div className="flex items-center justify-between" data-testid="preview-remaining-principal">
                  <span className="mut">{t("preview.remainingPrincipal")}</span>
                  <div className="flex items-center gap-1.5 font-mono">
                    <span>
                      {formatTokenDisplay(
                        repayBreakdown.currentPrincipal,
                        repayBreakdown.decimals,
                        repayBreakdown.symbol,
                        4,
                        locale,
                      )}
                    </span>
                    <span className="mut">→</span>
                    <span>
                      {formatTokenDisplay(
                        repayBreakdown.remainingPrincipal,
                        repayBreakdown.decimals,
                        repayBreakdown.symbol,
                        4,
                        locale,
                      )}
                    </span>
                  </div>
                </div>
                <div className="flex items-center justify-between" data-testid="preview-remaining-interest">
                  <span className="mut">
                    {repayBreakdown.isEstimate
                      ? t("preview.remainingInterestEst")
                      : t("preview.remainingInterest")}
                  </span>
                  <div className="flex items-center gap-1.5 font-mono">
                    <span>
                      {formatTokenDisplay(
                        repayBreakdown.currentAccrued,
                        repayBreakdown.decimals,
                        repayBreakdown.symbol,
                        4,
                        locale,
                      )}
                    </span>
                    <span className="mut">→</span>
                    <span>
                      {formatTokenDisplay(
                        repayBreakdown.remainingAccrued,
                        repayBreakdown.decimals,
                        repayBreakdown.symbol,
                        4,
                        locale,
                      )}
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Warning banner when HF < 1.2 and >= 1.0 */}
          {projected.isWarning && !projected.isUnsafe && (
            <div
              role="alert"
              className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-amber-300"
            >
              {t("preview.warningLiquidation")}
            </div>
          )}

          {/* Danger alert when HF < 1.0 */}
          {projected.isUnsafe && (
            <div
              role="alert"
              className="rounded border border-red-500/40 bg-red-500/10 p-2 text-red-300"
            >
              {t("preview.dangerLiquidation")}
            </div>
          )}
        </>
      )}

      {/* Oracle guard notice (blocking for borrow/withdraw, warning for supply/repay) */}
      {hasOracleNotice && oracleGuard?.reason && (
        <div
          id={oracleGuardId}
          role={oracleGuard.blocked ? "alert" : "status"}
          data-testid="oracle-guard-notice"
          className={
            oracleGuard.blocked
              ? "rounded border border-red-500/40 bg-red-500/10 p-2 text-red-300 space-y-1"
              : "rounded border border-amber-500/40 bg-amber-500/10 p-2 text-amber-300 space-y-1"
          }
        >
          <p>
            {oracleGuard.warning ? `${t("oracle.guard.warningPrefix")} ` : ""}
            {t(`oracle.guard.${oracleGuard.reason}`)}
          </p>
          <a
            href="#oracle-panel"
            className="inline-block underline hover:opacity-80"
          >
            {t("oracle.guard.viewOracle")}
          </a>
        </div>
      )}

      {/* Isolation ceiling pre-trade block */}
      {hasIsolationNotice && (
        <div
          role="alert"
          data-testid="isolation-ceiling-notice"
          className="rounded border border-red-500/40 bg-red-500/10 p-2 text-red-300"
        >
          {isolationNotice}
        </div>
      )}
    </div>
  );
}
