"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { signTransaction } from "@stellar/freighter-api";
import { formatDuration, shortenAddress } from "@/lib/format";
import type { UpgradeProposal, UpgradeSnapshot } from "@/lib/governance";
import { approveUpgrade, type UpgradeSigner } from "@/lib/upgrade";

const AVG_LEDGER_SECONDS = 5;

function CopyHexHash({ hash }: { hash: string }) {
  const t = useTranslations("governance.upgrades");
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  };

  return (
    <span className="inline-flex items-center gap-2 font-mono text-xs">
      <span className="break-all" title={hash}>
        {hash}
      </span>
      <button
        type="button"
        onClick={handleCopy}
        className="rounded border px-2 py-0.5 font-sans text-xs hover:bg-gray-100"
      >
        {copied ? t("copied") : t("copy")}
      </button>
    </span>
  );
}

export function UpgradePanel({
  snapshot,
  contractId,
  connectedAddress,
  signer = signTransaction,
}: {
  snapshot: UpgradeSnapshot;
  contractId?: string;
  connectedAddress?: string | null;
  signer?: UpgradeSigner;
}) {
  const t = useTranslations("governance.upgrades");
  const tg = useTranslations("governance");
  const locale = useLocale();
  const numberFormatter = new Intl.NumberFormat(locale);

  const [pendingId, setPendingId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ id: number; ok: boolean; message: string } | null>(null);
  const [localApprovals, setLocalApprovals] = useState<Record<number, string[]>>({});

  const unavailable = <span className="text-red-600">{tg("unavailable")}</span>;
  const approvers = snapshot.approvers.ok ? snapshot.approvers.value : [];
  const required = snapshot.requiredApprovals.ok ? snapshot.requiredApprovals.value : 0;
  const isApprover = Boolean(connectedAddress && approvers.includes(connectedAddress));

  const delayLedgers = snapshot.minUpgradeDelayLedgers.ok ? snapshot.minUpgradeDelayLedgers.value : null;
  const delayTime = delayLedgers !== null ? formatDuration(delayLedgers * AVG_LEDGER_SECONDS) : null;

  const handleApprove = async (proposal: UpgradeProposal) => {
    if (!connectedAddress) return;
    setPendingId(proposal.id);
    setFeedback(null);
    try {
      const res = await approveUpgrade(proposal.id, connectedAddress, signer, {
        contractId,
      });
      setLocalApprovals((prev) => ({
        ...prev,
        [proposal.id]: Array.from(new Set([...(prev[proposal.id] ?? proposal.approvals), connectedAddress])),
      }));
      setFeedback({
        id: proposal.id,
        ok: true,
        message: t("approveSuccess", { hash: shortenAddress(res.txHash) }),
      });
    } catch (err) {
      setFeedback({
        id: proposal.id,
        ok: false,
        message: t("approveError", { error: err instanceof Error ? err.message : String(err) }),
      });
    } finally {
      setPendingId(null);
    }
  };

  return (
    <section className="rounded-xl border p-4" aria-label={t("title")}>
      <h2 className="mb-3 text-lg font-semibold">{t("title")}</h2>

      <dl className="mb-4 space-y-1 text-sm">
        <div className="flex items-start justify-between gap-4 py-1">
          <dt className="text-gray-500">{t("currentVersion")}</dt>
          <dd className="font-medium">
            {snapshot.currentVersion.ok
              ? `v${numberFormatter.format(snapshot.currentVersion.value)}`
              : unavailable}
          </dd>
        </div>
        <div className="flex items-start justify-between gap-4 py-1">
          <dt className="text-gray-500">{t("currentWasmHash")}</dt>
          <dd className="text-right font-medium">
            {snapshot.currentWasmHash.ok ? (
              <CopyHexHash hash={snapshot.currentWasmHash.value} />
            ) : (
              unavailable
            )}
          </dd>
        </div>
        <div className="flex items-start justify-between gap-4 py-1">
          <dt className="text-gray-500">{t("requiredApprovals")}</dt>
          <dd className="font-medium">
            {snapshot.requiredApprovals.ok
              ? `${numberFormatter.format(snapshot.requiredApprovals.value)} / ${numberFormatter.format(approvers.length)}`
              : unavailable}
          </dd>
        </div>
        <div className="flex items-start justify-between gap-4 py-1">
          <dt className="text-gray-500">{t("approvers")}</dt>
          <dd className="text-right font-medium">
            {snapshot.approvers.ok ? (
              approvers.length === 0 ? (
                tg("notSet")
              ) : (
                <ul className="space-y-0.5">
                  {approvers.map((addr) => (
                    <li key={addr} className="font-mono text-xs" title={addr}>
                      {shortenAddress(addr)}
                    </li>
                  ))}
                </ul>
              )
            ) : (
              unavailable
            )}
          </dd>
        </div>
        <div className="flex items-start justify-between gap-4 py-1">
          <dt className="text-gray-500">{t("minDelay")}</dt>
          <dd className="text-right font-medium">
            {delayLedgers !== null && delayTime !== null
              ? t("minDelayValue", { ledgers: numberFormatter.format(delayLedgers), time: delayTime })
              : unavailable}
          </dd>
        </div>
      </dl>

      {delayLedgers !== null && delayTime !== null && (
        <p className="mb-4 text-xs text-gray-500">
          {t("minDelayDescription", { ledgers: numberFormatter.format(delayLedgers), time: delayTime })}
        </p>
      )}

      <h3 className="mb-2 text-sm font-semibold">{t("proposalsTitle")}</h3>
      {!snapshot.proposals.ok ? (
        <p className="text-sm text-red-600">{tg("unavailable")}</p>
      ) : snapshot.proposals.value.length === 0 ? (
        <p className="text-sm text-gray-500">{t("noProposals")}</p>
      ) : (
        <ul className="space-y-3">
          {snapshot.proposals.value.map((proposal) => {
            const approvals = localApprovals[proposal.id] ?? proposal.approvals;
            const hasApproved = Boolean(connectedAddress && approvals.includes(connectedAddress));
            const statusLabel = t(`status.${proposal.status}`);
            const isActionableStatus = proposal.status === "pending" || proposal.status === "approved";

            return (
              <li key={proposal.id} className="rounded-lg border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-medium">
                    {t("proposalId", { id: numberFormatter.format(proposal.id) })}
                  </div>
                  <span className="rounded bg-gray-100 px-2 py-0.5 text-xs font-medium">
                    {statusLabel}
                  </span>
                </div>

                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
                  <span>
                    {t("approvalsProgress", {
                      count: approvals.length,
                      required: required || approvals.length,
                    })}
                  </span>

                  {isApprover && isActionableStatus && (
                    hasApproved ? (
                      <button
                        type="button"
                        disabled
                        className="cursor-not-allowed rounded border px-3 py-1 text-xs text-gray-400"
                      >
                        {t("alreadyApproved")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleApprove(proposal)}
                        disabled={pendingId === proposal.id}
                        className="rounded border px-3 py-1 text-xs font-medium hover:bg-gray-100 disabled:opacity-50"
                      >
                        {pendingId === proposal.id ? t("approving") : t("approve")}
                      </button>
                    )
                  )}
                </div>

                {feedback && feedback.id === proposal.id && (
                  <p className={`mt-2 text-xs ${feedback.ok ? "text-green-700" : "text-red-600"}`}>
                    {feedback.message}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
