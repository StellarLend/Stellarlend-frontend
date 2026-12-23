"use client";

import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { shortenAddress } from "@/lib/format";
import { accountExplorer, explorer } from "@/lib/config";
import { isBridgeUnderQuorum, type BridgeSnapshot } from "@/lib/bridge";
import type { Field } from "@/lib/governance";

function formatLocaleTokenAmount(raw: bigint, locale: string, decimals = 7): string {
  const negative = raw < 0n;
  const abs = negative ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const fraction = (abs % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  const formatter = new Intl.NumberFormat(locale);
  const wholeStr = formatter.format(whole);
  const decimalSep = formatter.formatToParts(1.1).find((p) => p.type === "decimal")?.value ?? ".";
  return `${negative ? "-" : ""}${wholeStr}${fraction ? `${decimalSep}${fraction}` : ""}`;
}

function Row({ label, children, title }: { label: string; children: ReactNode; title?: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1 text-sm">
      <dt className="text-gray-500">{label}</dt>
      <dd className="break-all text-right font-medium" title={title}>{children}</dd>
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border p-4" aria-label={title}>
      <h2 className="mb-2 text-lg font-semibold">{title}</h2>
      <dl>{children}</dl>
    </section>
  );
}

function Val<T>({
  label,
  f,
  render,
  unavailable,
}: {
  label: string;
  f: Field<T>;
  render: (value: T) => { text: ReactNode; raw?: string };
  unavailable: ReactNode;
}) {
  const { text, raw } = f.ok ? render(f.value) : { text: unavailable };
  return <Row label={label} title={raw}>{text}</Row>;
}

export function BridgeView({
  snapshot,
  contractId,
}: {
  snapshot: BridgeSnapshot | null;
  contractId?: string;
}) {
  const t = useTranslations("bridge");
  const locale = useLocale();
  const numberFormatter = new Intl.NumberFormat(locale);

  if (!snapshot) {
    return (
      <>
        <h1 className="mb-6 text-2xl font-bold">{t("heading")}</h1>
        <p className="text-sm text-gray-500">{t("notConfigured")}</p>
      </>
    );
  }

  const s = snapshot;
  const underQuorum = isBridgeUnderQuorum(s);
  const unavailable = <span className="text-red-600">{t("unavailable")}</span>;

  const addressOf = (v: string | null) =>
    v === null
      ? { text: t("notSet") }
      : {
          text: (
            <a className="underline" href={accountExplorer(v)} target="_blank" rel="noreferrer">
              {shortenAddress(v)}
            </a>
          ),
          raw: v,
        };

  const count = (v: number) => ({
    text: numberFormatter.format(v),
    raw: v.toString(),
  });

  const epochOf = (v: bigint) => ({
    text: numberFormatter.format(v),
    raw: v.toString(),
  });

  const tokens = (v: bigint) => ({
    text: t("tokens", { amount: formatLocaleTokenAmount(v, locale) }),
    raw: v.toString(),
  });

  return (
    <>
      <h1 className="mb-6 text-2xl font-bold">{t("heading")}</h1>
      <div className="space-y-6">
        {contractId && (
          <p className="text-sm text-gray-500">
            {t("contract")}{" "}
            <a className="underline" href={explorer(contractId)} target="_blank" rel="noreferrer">
              {shortenAddress(contractId)}
            </a>
          </p>
        )}

        {underQuorum && s.activeValidatorCount.ok && s.effectiveThreshold.ok && (
          <div
            role="alert"
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200"
          >
            <p className="font-semibold">{t("underQuorum.title")}</p>
            <p className="mt-1">
              {t("underQuorum.description", {
                active: s.activeValidatorCount.value,
                threshold: s.effectiveThreshold.value,
              })}
            </p>
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <Card title={t("cards.quorum")}>
            <Val
              label={t("fields.activeValidators")}
              f={s.activeValidatorCount}
              render={count}
              unavailable={unavailable}
            />
            <Val
              label={t("fields.effectiveThreshold")}
              f={s.effectiveThreshold}
              render={count}
              unavailable={unavailable}
            />
            <Val
              label={t("fields.epoch")}
              f={s.epoch}
              render={epochOf}
              unavailable={unavailable}
            />
          </Card>

          <Card title={t("cards.windows")}>
            <Val
              label={t("fields.inboundWindowRemaining")}
              f={s.inboundWindowRemaining}
              render={tokens}
              unavailable={unavailable}
            />
            <Val
              label={t("fields.outboundWindowRemaining")}
              f={s.outboundWindowRemaining}
              render={tokens}
              unavailable={unavailable}
            />
          </Card>

          <Card title={t("cards.roles")}>
            <Val label={t("fields.admin")} f={s.admin} render={addressOf} unavailable={unavailable} />
            <Val label={t("fields.guardian")} f={s.guardian} render={addressOf} unavailable={unavailable} />
          </Card>

          <Card title={t("cards.escrowed")}>
            {s.escrowed.length === 0 ? (
              <p className="text-sm text-gray-500">{t("noTokensConfigured")}</p>
            ) : (
              s.escrowed.map((entry) => (
                <Val
                  key={entry.address}
                  label={entry.symbol}
                  f={entry.balance}
                  render={tokens}
                  unavailable={unavailable}
                />
              ))
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
