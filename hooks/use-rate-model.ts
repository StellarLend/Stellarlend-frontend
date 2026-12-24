"use client";

/**
 * useRateModel
 *
 * Owns the interest-rate model snapshot shown on the markets screen:
 *   - Starts from the demo snapshot so the chart renders instantly.
 *   - Fetches live on-chain params / diagnostics / utilization history when a
 *     lending contract is configured, falling back to the demo snapshot.
 *   - Resolves localized RateChart label overrides from the market namespace.
 */

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import {
  buildDemoRateModelSnapshot,
  fetchRateModelSnapshot,
  type RateModelSnapshot,
} from "@/lib/rate-model";
import { defaultRateChartLabels, type RateChartLabels } from "@/components/rate-chart";
import { config } from "@/lib/config";

export type UseRateModelReturn = {
  snapshot: RateModelSnapshot;
  /** Stable identity of the current snapshot (used to reset the simulator). */
  snapshotKey: string;
  /** Localized label overrides for RateChart. */
  labels: Partial<RateChartLabels>;
};

export function useRateModel(): UseRateModelReturn {
  const t = useTranslations("market");
  const [snapshot, setSnapshot] = useState<RateModelSnapshot>(() =>
    buildDemoRateModelSnapshot()
  );

  useEffect(() => {
    if (!config.lendingId) return;
    let active = true;
    fetchRateModelSnapshot()
      .then((live) => {
        if (active) setSnapshot(live);
      })
      .catch(() => {
        if (active) setSnapshot(buildDemoRateModelSnapshot());
      });
    return () => {
      active = false;
    };
  }, []);

  const labels = useMemo<Partial<RateChartLabels>>(() => {
    const keys = Object.keys(defaultRateChartLabels) as Array<keyof RateChartLabels>;
    const resolved: Partial<RateChartLabels> = {};
    for (const key of keys) {
      const messageKey = `rateModel.${key}`;
      if (typeof t.has === "function" && t.has(messageKey)) {
        // Do not interpolate template placeholders in RateChartLabels here;
        // RateChart interpolates dynamic values itself via t.raw or defaults.
        const rawVal = typeof t.raw === "function" ? t.raw(messageKey) : undefined;
        if (typeof rawVal === "string") {
          resolved[key] = rawVal;
        }
      }
    }
    return resolved;
  }, [t]);

  const snapshotKey = [
    snapshot.source,
    ...Object.values(snapshot.params).map((value) => value.toString()),
    snapshot.diagnostics.utilization_bps.toString(),
  ].join(":");

  return { snapshot, snapshotKey, labels };
}
