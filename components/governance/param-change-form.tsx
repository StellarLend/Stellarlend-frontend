"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { config } from "@/lib/config";
import {
  buildParamChangeProposal,
  PARAM_CHANGE_SETTERS,
  type GovernanceSnapshot,
  type ParamChangeProposal,
  type ParamChangeSetter,
} from "@/lib/governance";
import { createProposal } from "@/lib/multisig/actions";
import { decodeProposalAction } from "@/lib/multisig/decode";
import { isSigner } from "@/lib/multisig/reads";
import { useWallet } from "@/components/wallet";

function getInitialValue(
  setter: ParamChangeSetter,
  snapshot: GovernanceSnapshot
): string {
  switch (setter) {
    case "set_deposit_cap":
      return snapshot.depositCap.ok ? snapshot.depositCap.value.toString() : "";
    case "set_min_borrow":
      return snapshot.minBorrow.ok ? snapshot.minBorrow.value.toString() : "";
    case "set_liquidation_threshold_bps":
      return snapshot.liquidationThresholdBps.ok
        ? snapshot.liquidationThresholdBps.value.toString()
        : "";
    case "set_close_factor_bps":
      return snapshot.closeFactorBps.ok
        ? snapshot.closeFactorBps.value.toString()
        : "";
    case "set_liquidation_incentive_bps":
      return snapshot.liquidationIncentiveBps.ok
        ? snapshot.liquidationIncentiveBps.value.toString()
        : "";
    case "set_rate_params":
      if (!snapshot.rateParams.ok) return "{}";
      const obj: Record<string, string> = {};
      for (const [k, v] of Object.entries(snapshot.rateParams.value)) {
        obj[k] = v.toString();
      }
      return JSON.stringify(obj, null, 2);
  }
}

export function ParamChangeForm({
  snapshot,
  contractId = config.lendingId,
  multisigContractId = config.multisigId,
  signerStatus,
}: {
  snapshot: GovernanceSnapshot;
  contractId?: string;
  multisigContractId?: string;
  /** Optional override for testing signer gating without RPC calls. */
  signerStatus?: boolean;
}) {
  const t = useTranslations("governance.propose");
  const locale = useLocale();
  const wallet = useWallet();

  const [setter, setSetter] = useState<ParamChangeSetter>("set_deposit_cap");
  const [rawInput, setRawInput] = useState<string>(() =>
    getInitialValue("set_deposit_cap", snapshot)
  );
  const [isUserSigner, setIsUserSigner] = useState<boolean>(
    signerStatus ?? false
  );
  const [checkingSigner, setCheckingSigner] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdProposalId, setCreatedProposalId] = useState<number | null>(
    null
  );
  const [createdTxHash, setCreatedTxHash] = useState<string | null>(null);

  useEffect(() => {
    setRawInput(getInitialValue(setter, snapshot));
    setSubmitError(null);
    setCreatedProposalId(null);
    setCreatedTxHash(null);
  }, [setter, snapshot]);

  useEffect(() => {
    if (signerStatus !== undefined) {
      setIsUserSigner(signerStatus);
      return;
    }
    if (!multisigContractId || !wallet.address) {
      setIsUserSigner(false);
      return;
    }
    let cancelled = false;
    setCheckingSigner(true);
    isSigner(wallet.address, multisigContractId)
      .then((res: boolean) => {
        if (!cancelled) setIsUserSigner(res);
      })
      .catch(() => {
        if (!cancelled) setIsUserSigner(false);
      })
      .finally(() => {
        if (!cancelled) setCheckingSigner(false);
      });
    return () => {
      cancelled = true;
    };
  }, [multisigContractId, signerStatus, wallet.address]);

  const { proposal, validationError } = useMemo<{
    proposal: ParamChangeProposal | null;
    validationError: string | null;
  }>(() => {
    try {
      let next: Record<string, bigint | number | string>;
      if (setter === "set_rate_params") {
        const parsed = JSON.parse(rawInput || "{}");
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return { proposal: null, validationError: t("invalidJson") };
        }
        next = parsed as Record<string, bigint | number | string>;
      } else {
        const fieldKey =
          setter === "set_deposit_cap"
            ? "deposit_cap"
            : setter === "set_min_borrow"
              ? "min_borrow"
              : setter === "set_liquidation_threshold_bps"
                ? "liquidation_threshold_bps"
                : setter === "set_close_factor_bps"
                  ? "close_factor_bps"
                  : "liquidation_incentive_bps";
        next = { [fieldKey]: rawInput };
      }

      const built = buildParamChangeProposal(
        setter,
        snapshot,
        next,
        contractId || "",
        locale
      );
      return { proposal: built, validationError: null };
    } catch (err) {
      return {
        proposal: null,
        validationError: err instanceof Error ? err.message : String(err),
      };
    }
  }, [contractId, locale, rawInput, setter, snapshot, t]);

  const decodedPreview = useMemo(() => {
    if (!proposal) return null;
    return decodeProposalAction(proposal.actionScVal);
  }, [proposal]);

  // Hide the form entirely when multisig contract is not configured.
  if (!multisigContractId) {
    return null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!proposal || !isUserSigner || !wallet.address) return;
    setSubmitting(true);
    setSubmitError(null);
    setCreatedProposalId(null);
    setCreatedTxHash(null);
    try {
      const res = await createProposal(
        "InvokeContract",
        {
          contract: proposal.target,
          functionName: proposal.method,
          args: proposal.args,
        },
        {
          signerAddress: wallet.address,
          contractId: multisigContractId,
        }
      );
      setCreatedProposalId(res.proposalId);
      setCreatedTxHash(res.txHash);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      className="rounded-xl border p-4"
      aria-label={t("title")}
      data-testid="param-change-form"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{t("title")}</h2>
          <p className="text-sm text-gray-500">{t("subtitle")}</p>
        </div>
        {!isUserSigner && (
          <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-600">
            {checkingSigner ? t("checkingSigner") : t("readOnlyBadge")}
          </span>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">{t("setterLabel")}</span>
            <select
              value={setter}
              onChange={(e) => setSetter(e.target.value as ParamChangeSetter)}
              className="w-full rounded-md border px-3 py-2 text-sm"
            >
              {PARAM_CHANGE_SETTERS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium">{t("valueLabel")}</span>
            {setter === "set_rate_params" ? (
              <textarea
                value={rawInput}
                onChange={(e) => setRawInput(e.target.value)}
                rows={4}
                className="w-full rounded-md border px-3 py-2 font-mono text-xs"
                aria-label={t("valueLabel")}
              />
            ) : (
              <input
                type="text"
                inputMode="numeric"
                value={rawInput}
                onChange={(e) => setRawInput(e.target.value)}
                className="w-full rounded-md border px-3 py-2 font-mono text-sm"
                aria-label={t("valueLabel")}
              />
            )}
          </label>
        </div>

        {validationError && (
          <p className="text-sm text-red-600" role="alert">
            {validationError}
          </p>
        )}

        {proposal && (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border bg-gray-50 p-3 text-sm">
              <h3 className="mb-2 font-medium">{t("diffTitle")}</h3>
              {proposal.diff.length === 0 ? (
                <p className="text-xs text-gray-500">{t("noChanges")}</p>
              ) : (
                <ul className="space-y-1">
                  {proposal.diff.map((d) => (
                    <li
                      key={d.field}
                      className="flex flex-wrap items-center gap-1.5 text-xs"
                    >
                      <span className="font-mono text-gray-600">{d.field}:</span>
                      <span>
                        {d.prevFormatted} → {d.nextFormatted}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-lg border bg-gray-50 p-3 text-sm">
              <h3 className="mb-2 font-medium">{t("previewTitle")}</h3>
              {decodedPreview ? (
                <div className="space-y-1 text-xs">
                  <p className="break-all font-mono text-gray-700">
                    {decodedPreview.summary}
                  </p>
                  {decodedPreview.kind === "InvokeContract" && (
                    <p className="text-gray-500">
                      {t("methodLabel")}:{" "}
                      <span className="font-mono">
                        {decodedPreview.functionName}
                      </span>
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-gray-500">{t("previewUnavailable")}</p>
              )}
            </div>
          </div>
        )}

        {submitError && (
          <p className="text-sm text-red-600" role="alert">
            {submitError}
          </p>
        )}

        {createdTxHash && (
          <div
            className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800"
            role="status"
          >
            <p>{t("submitted")}</p>
            <Link
              href={
                createdProposalId !== null
                  ? `/${locale}/multisig/${createdProposalId}`
                  : `/${locale}/multisig`
              }
              className="mt-1 inline-block font-medium underline"
            >
              {createdProposalId !== null
                ? t("viewProposal", { id: createdProposalId })
                : t("viewMultisig")}
            </Link>
          </div>
        )}

        {isUserSigner ? (
          <button
            type="submit"
            disabled={!proposal || submitting || Boolean(validationError)}
            className="rounded-md bg-black px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {submitting ? t("submitting") : t("submit")}
          </button>
        ) : (
          <p className="text-xs text-gray-500">{t("nonSignerNotice")}</p>
        )}
      </form>
    </section>
  );
}
