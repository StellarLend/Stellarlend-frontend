"use client";

import React from "react";
import { useLocale, useTranslations } from "next-intl";
import { SolvencyPanel, defaultSolvencyPanelLabels } from "@/components/solvency-panel";
import { Button, Card } from "@/components/ui";
import { ProtocolStats } from "@/components/protocol-stats";
import { type Locale } from "@/lib/markets";
import type { SerializedProtocolMetrics } from "@/lib/protocol";
import type { SerializedSolvency } from "@/lib/home-data";
import {
  readProtocolSolvency,
  type BadDebtWriteOffEvent,
  type SolvencyMetrics,
} from "@/lib/solvency";

export interface HomePageProps {
  initialMetrics?: SerializedProtocolMetrics | null;
  initialSolvency?: SerializedSolvency | null;
}

function reviveSolvency(initialSolvency: SerializedSolvency): {
  metrics: SolvencyMetrics;
  writeOffs: BadDebtWriteOffEvent[];
} {
  return {
    metrics: {
      ...initialSolvency.metrics,
      insuranceFund: BigInt(initialSolvency.metrics.insuranceFund),
      insuranceShareBps: BigInt(initialSolvency.metrics.insuranceShareBps),
      badDebt: BigInt(initialSolvency.metrics.badDebt),
      totalSupply: BigInt(initialSolvency.metrics.totalSupply),
    },
    writeOffs: initialSolvency.writeOffs.map((event) => ({
      ...event,
      amount: BigInt(event.amount),
      insuranceUsed: BigInt(event.insuranceUsed),
      reserveUsed: BigInt(event.reserveUsed),
      socialized: BigInt(event.socialized),
    })),
  };
}

export function HomePage({ initialMetrics = null, initialSolvency = null }: HomePageProps) {
  const locale = useLocale() as Locale;
  const t = useTranslations("home");
  const [solvency, setSolvency] = React.useState<SolvencyMetrics | null>(() =>
    initialSolvency ? reviveSolvency(initialSolvency).metrics : null,
  );
  const [writeOffs, setWriteOffs] = React.useState<BadDebtWriteOffEvent[]>(() =>
    initialSolvency ? reviveSolvency(initialSolvency).writeOffs : [],
  );
  const hasInitialSolvency = initialSolvency !== null;

  React.useEffect(() => {
    if (hasInitialSolvency) return;
    let active = true;

    void (async () => {
      const result = await readProtocolSolvency();
      if (!active) return;
      setSolvency(result.metrics);
      setWriteOffs(result.writeOffs);
    })();

    return () => {
      active = false;
    };
  }, [hasInitialSolvency]);

  const marketsHref = locale === "es" ? "/es/markets" : "/markets";
  const docsHref = locale === "es" ? "/es/docs" : "/docs";

  return (
    <div className="space-y-16">
      <section className="pt-8 text-center">
        <p className="mb-4 inline-block rounded-full border border-[var(--line)] px-3 py-1 text-xs mut">{t("eyebrow")}</p>
        <h1 className="mx-auto max-w-3xl text-4xl font-extrabold leading-tight sm:text-6xl">
          {t("title", { brand: t("brand") })}
        </h1>
        <p className="mx-auto mt-5 max-w-xl mut">{t("subtitle")}</p>
        <div className="mt-8 flex justify-center gap-3">
          <Button href={marketsHref} variant="primary">{t("launchApp")}</Button>
          <Button href={docsHref} variant="ghost">{t("readDocs")}</Button>
        </div>
      </section>

      <ProtocolStats initialMetrics={initialMetrics} />

      <SolvencyPanel
        metrics={solvency}
        writeOffs={writeOffs}
        compact
        labels={{
          ...defaultSolvencyPanelLabels,
          title: t("solvencyTitle"),
          insuranceFund: t("insuranceFund"),
          insuranceShare: t("insuranceShare"),
          badDebt: t("badDebt"),
          coverage: t("coverage"),
          writeOffHistory: t("writeOffHistory"),
          noWriteOffHistory: t("noWriteOffHistory"),
          socialized: t("socialized"),
        }}
      />

      <section className="grid gap-4 sm:grid-cols-2">
        {t.raw("features").map((feature: { title: string; description: string }) => (
          <Card key={feature.title} className="p-6">
            <h3 className="font-semibold">{feature.title}</h3>
            <p className="mut mt-2 text-sm">{feature.description}</p>
          </Card>
        ))}
      </section>

      <p className="text-center text-xs mut">{t("note")}</p>
    </div>
  );
}
