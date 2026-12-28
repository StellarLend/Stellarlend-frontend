"use client";

import React, { useState } from "react";
import { useTranslations } from "next-intl";
import {
  useLiquidationCandidates,
  type LiquidationCandidate,
} from "@/hooks/use-liquidation-candidates";
import { fromBaseUnits } from "@/lib/amount";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function healthLabel(hf: bigint): string {
  // Contract scale: 10 000 = 1.0
  return (Number(hf) / 10_000).toFixed(4);
}

function shortAddress(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// Row
// ---------------------------------------------------------------------------

function CandidateRow({
  candidate,
  onSelect,
}: {
  candidate: LiquidationCandidate;
  onSelect: (address: string) => void;
}) {
  const t = useTranslations("liquidate.candidates");

  const isUnhealthy = candidate.liquidatable;
  const rowClass = isUnhealthy
    ? "bg-red-900/20 hover:bg-red-900/30 border-red-700/40"
    : "hover:bg-[var(--line)/10] border-transparent";

  return (
    <tr
      className={`border-b ${rowClass} transition-colors`}
      data-testid="candidate-row"
      data-liquidatable={isUnhealthy ? "true" : "false"}
    >
      <td className="px-3 py-2 font-mono text-xs">
        <span title={candidate.address}>{shortAddress(candidate.address)}</span>
      </td>
      <td
        className={`px-3 py-2 text-right font-mono text-xs tabular-nums ${
          isUnhealthy ? "text-red-400 font-semibold" : ""
        }`}
      >
        {candidate.error
          ? "—"
          : candidate.healthFactor !== null
            ? healthLabel(candidate.healthFactor)
            : "—"}
      </td>
      <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">
        {candidate.error || candidate.debtAmount === null
          ? "—"
          : fromBaseUnits(candidate.debtAmount)}
      </td>
      <td className="px-3 py-2 text-center">
        {isUnhealthy && (
          <span className="rounded-full bg-red-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-400">
            {t("liquidatable")}
          </span>
        )}
      </td>
      <td className="px-3 py-2 text-right">
        <button
          type="button"
          onClick={() => onSelect(candidate.address)}
          className="rounded-md border border-[var(--line)] px-2 py-1 text-xs font-medium hover:bg-[var(--acc)] hover:text-white hover:border-[var(--acc)] transition-colors"
          aria-label={t("selectAriaLabel", { address: candidate.address })}
        >
          {t("select")}
        </button>
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export interface LiquidationCandidatesProps {
  /** Called when the user selects a row — fills the borrower input. */
  onSelect: (address: string) => void;
}

export default function LiquidationCandidates({
  onSelect,
}: LiquidationCandidatesProps) {
  const t = useTranslations("liquidate.candidates");
  const { candidates, latestLedger, isLoading, isError, error, refresh } =
    useLiquidationCandidates();

  const [hideHealthy, setHideHealthy] = useState(false);

  const visible = hideHealthy
    ? candidates.filter((c) => c.liquidatable || c.error)
    : candidates;

  return (
    <section
      className="rounded-xl border border-[var(--line)] p-4 space-y-3"
      aria-labelledby="candidates-heading"
    >
      {/* Header row */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2
            id="candidates-heading"
            className="text-sm font-semibold"
          >
            {t("heading")}
          </h2>
          {latestLedger !== null && !isLoading && (
            <p className="text-xs mut mt-0.5">
              {t("scannedThrough", { ledger: latestLedger })}
            </p>
          )}
        </div>

        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs cursor-pointer select-none">
            <input
              type="checkbox"
              checked={hideHealthy}
              onChange={(e) => setHideHealthy(e.target.checked)}
              className="accent-[var(--acc)]"
            />
            {t("hideHealthy")}
          </label>
          <button
            type="button"
            onClick={refresh}
            disabled={isLoading}
            className="rounded-lg border border-[var(--line)] px-3 py-1.5 text-xs font-medium disabled:opacity-50 hover:bg-[var(--line)/20]"
            aria-label={t("refreshAriaLabel")}
          >
            {isLoading ? t("scanning") : t("refresh")}
          </button>
        </div>
      </div>

      {/* Loading state */}
      {isLoading && candidates.length === 0 && (
        <p role="status" className="text-sm mut text-center py-4">
          {t("scanning")}
        </p>
      )}

      {/* Error state */}
      {isError && !isLoading && (
        <p role="alert" className="text-sm text-red-400 text-center py-2">
          {t("scanError")}: {error?.message ?? ""}
        </p>
      )}

      {/* Empty state */}
      {!isLoading && !isError && candidates.length === 0 && (
        <p className="text-sm mut text-center py-4">{t("empty")}</p>
      )}

      {/* Table */}
      {visible.length > 0 && (
        <div className="overflow-x-auto -mx-1">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-[var(--line)]">
                <th className="px-3 py-1.5 text-left text-xs font-medium mut">
                  {t("colAddress")}
                </th>
                <th className="px-3 py-1.5 text-right text-xs font-medium mut">
                  {t("colHealth")}
                </th>
                <th className="px-3 py-1.5 text-right text-xs font-medium mut">
                  {t("colDebt")}
                </th>
                <th className="px-3 py-1.5 text-center text-xs font-medium mut">
                  {t("colStatus")}
                </th>
                <th className="px-3 py-1.5 text-right text-xs font-medium mut" />
              </tr>
            </thead>
            <tbody>
              {visible.map((c) => (
                <CandidateRow key={c.address} candidate={c} onSelect={onSelect} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Partial load indicator while fetching more */}
      {isLoading && candidates.length > 0 && (
        <p role="status" className="text-xs mut text-center pt-1">
          {t("scanning")}
        </p>
      )}
    </section>
  );
}
