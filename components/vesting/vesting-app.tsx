"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useWallet } from "@/components/wallet/wallet-context";
import { config } from "@/lib/config";
import {
  claimAll,
  claimPartial,
  computeClaimable,
  computeVestedAt,
  readVestingState,
  validatePartialClaimAmount,
  type VestingState,
} from "@/lib/vesting";

function formatBigIntAmount(amount: bigint): string {
  return amount.toString();
}

function formatTimestamp(ts: bigint): string {
  const ms = Number(ts) * 1000;
  if (!Number.isFinite(ms)) return ts.toString();
  return new Date(ms).toISOString().slice(0, 10);
}

export function VestingApp() {
  const t = useTranslations("vesting");
  const { address, signTransaction, connect } = useWallet();
  const isConfigured = Boolean(config.vestingId);

  const [state, setState] = useState<VestingState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [partialAmountInput, setPartialAmountInput] = useState("");
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimSuccessHash, setClaimSuccessHash] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const loadState = useCallback(async () => {
    if (!isConfigured || !address) return;
    setLoading(true);
    setError(null);
    try {
      const next = await readVestingState(address, { contractId: config.vestingId });
      setState(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("loadError"));
    } finally {
      setLoading(false);
    }
  }, [isConfigured, address, t]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const handleClaimAll = async () => {
    if (!address || !state || state.isPaused || state.claimableTotal <= 0n) return;
    setClaimError(null);
    setClaimSuccessHash(null);
    setIsSubmitting(true);
    try {
      const result = await claimAll({
        contractId: config.vestingId,
        grantee: address,
        signTransaction,
      });
      setClaimSuccessHash(result.hash);
      await loadState();
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : t("claimError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClaimPartial = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!address || !state || state.isPaused) return;
    setClaimError(null);
    setClaimSuccessHash(null);

    const trimmed = partialAmountInput.trim();
    if (!/^\d+$/.test(trimmed)) {
      setClaimError(t("partialInvalid"));
      return;
    }

    const amount = BigInt(trimmed);
    const validation = validatePartialClaimAmount(amount, state.claimableTotal);
    if (validation === "invalid") {
      setClaimError(t("partialInvalid"));
      return;
    }
    if (validation === "exceeds") {
      setClaimError(t("partialExceeds"));
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await claimPartial({
        contractId: config.vestingId,
        grantee: address,
        amount,
        claimable: state.claimableTotal,
        signTransaction,
      });
      setClaimSuccessHash(result.hash);
      setPartialAmountInput("");
      await loadState();
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : t("claimError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isConfigured) {
    return (
      <section className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <div
          role="status"
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-6 text-sm text-amber-100"
        >
          <p className="font-semibold">{t("notConfiguredTitle")}</p>
          <p className="mt-2 mut">{t("notConfiguredBody")}</p>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-4xl space-y-8">
      <header className="space-y-2">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-sm mut">{t("subtitle")}</p>
      </header>

      {!address ? (
        <div className="rounded-lg border border-[var(--line)] p-6 text-sm space-y-4">
          <p className="mut">{t("connectPrompt")}</p>
          <button
            type="button"
            onClick={() => void connect()}
            className="rounded-md bg-[var(--acc)] px-4 py-2 font-medium text-black hover:opacity-90"
          >
            {t("connectButton")}
          </button>
        </div>
      ) : (
        <>
          {state?.isPaused && (
            <div
              role="alert"
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100"
            >
              {t("pausedBanner")}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200"
            >
              {error}
            </div>
          )}

          {loading && !state && (
            <p className="text-sm mut">{t("loading")}</p>
          )}

          {state && (
            <>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-lg border border-[var(--line)] p-4">
                  <div className="text-xs uppercase mut">{t("totalVested")}</div>
                  <div className="mt-1 font-mono text-xl font-semibold">
                    {formatBigIntAmount(state.onChainVestedAt)}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--line)] p-4">
                  <div className="text-xs uppercase mut">{t("claimableTotal")}</div>
                  <div className="mt-1 font-mono text-xl font-semibold">
                    {formatBigIntAmount(state.claimableTotal)}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--line)] p-4">
                  <div className="text-xs uppercase mut">{t("pausedDuration")}</div>
                  <div className="mt-1 font-mono text-xl font-semibold">
                    {formatBigIntAmount(state.totalPausedSecs)}
                  </div>
                </div>
              </div>

              {!state.vestedMatchesChain && (
                <div
                  role="status"
                  className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100"
                >
                  {t("mismatchWarning")}
                </div>
              )}

              <div className="space-y-4 rounded-lg border border-[var(--line)] p-6">
                <h2 className="text-lg font-semibold">{t("claimSectionTitle")}</h2>
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    disabled={state.isPaused || state.claimableTotal <= 0n || isSubmitting}
                    onClick={() => void handleClaimAll()}
                    className="rounded-md bg-[var(--acc)] px-4 py-2 text-sm font-semibold text-black disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {t("claimAllButton")}
                  </button>
                </div>

                <form onSubmit={(e) => void handleClaimPartial(e)} className="flex flex-wrap items-end gap-3">
                  <div className="flex flex-col gap-1">
                    <label htmlFor="vesting-partial-amount" className="text-xs mut">
                      {t("partialAmountLabel")}
                    </label>
                    <input
                      id="vesting-partial-amount"
                      type="text"
                      inputMode="numeric"
                      value={partialAmountInput}
                      onChange={(e) => setPartialAmountInput(e.target.value)}
                      disabled={state.isPaused || isSubmitting}
                      placeholder={t("partialAmountPlaceholder")}
                      className="rounded-md border border-[var(--line)] bg-transparent px-3 py-2 font-mono text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={state.isPaused || state.claimableTotal <= 0n || isSubmitting}
                    className="rounded-md border border-[var(--line)] px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {t("claimPartialButton")}
                  </button>
                </form>

                {claimError && (
                  <p role="alert" className="text-xs text-red-300">
                    {claimError}
                  </p>
                )}
                {claimSuccessHash && (
                  <p role="status" className="break-all font-mono text-xs text-emerald-300">
                    {t("claimSuccess", { hash: claimSuccessHash })}
                  </p>
                )}
              </div>

              <div className="space-y-4">
                <h2 className="text-lg font-semibold">{t("grantsTitle")}</h2>
                {state.grants.length === 0 ? (
                  <p className="text-sm mut">{t("noGrants")}</p>
                ) : (
                  <ul className="space-y-4">
                    {state.grants.map((grant, idx) => {
                      const vested = computeVestedAt(grant, state.asOfTs, state.totalPausedSecs);
                      const claimable = computeClaimable(grant, state.asOfTs, state.totalPausedSecs);
                      const pct =
                        grant.totalAmount > 0n
                          ? Number((vested * 100n) / grant.totalAmount)
                          : 0;
                      const clampedPct = Math.max(0, Math.min(100, pct));

                      return (
                        <li
                          key={idx}
                          className="space-y-3 rounded-lg border border-[var(--line)] p-5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium">
                              {grant.schedule.type === "linear"
                                ? t("scheduleLinear")
                                : t("scheduleMilestone")}
                            </span>
                            <span className="text-xs mut">
                              {grant.revoked ? t("statusRevoked") : t("statusActive")}
                            </span>
                          </div>

                          <div
                            role="progressbar"
                            aria-valuenow={clampedPct}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label={t("progressLabel", { percent: clampedPct })}
                            className="h-2 w-full overflow-hidden rounded-full bg-zinc-800"
                          >
                            <div
                              className="h-full bg-[var(--acc)] transition-all"
                              style={{ width: `${clampedPct}%` }}
                            />
                          </div>

                          <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
                            <div>
                              <dt className="mut">{t("grantTotal")}</dt>
                              <dd className="font-mono">{formatBigIntAmount(grant.totalAmount)}</dd>
                            </div>
                            <div>
                              <dt className="mut">{t("grantVested")}</dt>
                              <dd className="font-mono">{formatBigIntAmount(vested)}</dd>
                            </div>
                            <div>
                              <dt className="mut">{t("grantClaimed")}</dt>
                              <dd className="font-mono">{formatBigIntAmount(grant.claimedAmount)}</dd>
                            </div>
                            <div>
                              <dt className="mut">{t("grantClaimable")}</dt>
                              <dd className="font-mono">{formatBigIntAmount(claimable)}</dd>
                            </div>
                            <div>
                              <dt className="mut">{t("grantStart")}</dt>
                              <dd className="font-mono">{formatTimestamp(grant.startTs)}</dd>
                            </div>
                          </dl>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
