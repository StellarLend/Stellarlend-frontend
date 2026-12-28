"use client";

import { useEffect, useId, useRef } from "react";
import { useTranslations } from "next-intl";
import {
  formatReviewArgument,
  formatSignReviewFee,
  type SignReviewSummary,
} from "@/lib/sign-review";

export type SignReviewDialogProps = {
  summary: SignReviewSummary;
  onConfirm: () => void;
  onCancel: () => void;
};

const FOCUSABLE =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export function SignReviewDialog({ summary, onConfirm, onCancel }: SignReviewDialogProps) {
  const t = useTranslations("signReview");
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    confirmRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus();
    };
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="max-h-full w-full max-w-lg overflow-y-auto rounded-lg border border-slate-600 bg-slate-900 p-4 text-sm text-slate-100 shadow-xl"
      >
        <h2 id={titleId} className="text-base font-semibold">
          {t("title")}
        </h2>
        <p id={descriptionId} className="mt-1 text-xs text-slate-400">
          {t("description")}
        </p>

        <dl className="mt-3 space-y-1">
          <div>
            <dt className="text-xs text-slate-400">{t("contract")}</dt>
            <dd className="break-all font-mono text-xs">{summary.contract}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-400">{t("method")}</dt>
            <dd className="font-mono text-xs">{summary.method}</dd>
          </div>
        </dl>

        <h3 className="mt-4 text-xs font-semibold text-slate-300">{t("arguments")}</h3>
        {summary.args.length === 0 ? (
          <p className="text-xs text-slate-400">{t("noArguments")}</p>
        ) : (
          <ol className="mt-1 space-y-1">
            {summary.args.map((arg, index) => (
              <li key={index} className="break-all font-mono text-xs">
                {formatReviewArgument(arg)}
              </li>
            ))}
          </ol>
        )}

        <h3 className="mt-4 text-xs font-semibold text-slate-300">{t("fee")}</h3>
        <p
          className={
            summary.highFee
              ? "text-sm font-semibold text-amber-400"
              : "text-sm font-semibold text-slate-100"
          }
        >
          {summary.totalFeeDisplay}
        </p>
        <p className="text-xs text-slate-400">
          {t("feeBreakdown", {
            base: formatSignReviewFee(summary.baseFee),
            resource: formatSignReviewFee(summary.resourceFee),
          })}
        </p>
        {summary.highFee && (
          <p role="status" className="text-xs text-amber-400">
            {t("highFee")}
          </p>
        )}

        <h3 className="mt-4 text-xs font-semibold text-slate-300">{t("resources")}</h3>
        <dl className="space-y-1 text-xs">
          <div className="flex justify-between gap-2">
            <dt className="text-slate-400">{t("instructions")}</dt>
            <dd className="font-mono">{summary.instructions.toLocaleString("en-US")}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-400">{t("readBytes")}</dt>
            <dd className="font-mono">{summary.readBytes.toLocaleString("en-US")}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-400">{t("writeBytes")}</dt>
            <dd className="font-mono">{summary.writeBytes.toLocaleString("en-US")}</dd>
          </div>
        </dl>

        <h3 className="mt-4 text-xs font-semibold text-slate-300">{t("authEntries")}</h3>
        {summary.authEntries.length === 0 ? (
          <p className="text-xs text-slate-400">{t("noAuthEntries")}</p>
        ) : (
          <ul className="mt-1 space-y-1 text-xs">
            {summary.authEntries.map((entry, index) => (
              <li key={index} className="break-all">
                {t("authEntry", {
                  address: entry.address,
                  method: entry.method,
                  contract: entry.contract,
                })}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="cursor-pointer rounded border border-slate-600 px-3 py-1.5 text-xs"
          >
            {t("cancel")}
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            className="cursor-pointer rounded bg-slate-700 px-3 py-1.5 text-xs font-semibold hover:bg-slate-600"
          >
            {t("confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}
