"use client";

/**
 * RateModelSection
 *
 * Presentational wrapper around the interest-rate chart and simulator shown
 * under the markets list. The snapshot / labels come from `useRateModel`; the
 * simulator overlay state is local to this section and is discarded whenever
 * the snapshot identity changes.
 */

import { useState } from "react";
import { RateChart, type RateChartLabels, type RateChartOverlay } from "@/components/rate-chart";
import { RateSimulator } from "@/components/rate-simulator";
import type { RateModelSnapshot } from "@/lib/rate-model";

export type RateModelSectionProps = {
  snapshot: RateModelSnapshot;
  snapshotKey: string;
  labels: Partial<RateChartLabels>;
};

export function RateModelSection({ snapshot, snapshotKey, labels }: RateModelSectionProps) {
  const [overlay, setOverlay] = useState<{
    snapshotKey: string;
    overlay: RateChartOverlay;
  } | null>(null);

  return (
    <>
      <RateChart
        params={snapshot.params}
        diagnostics={snapshot.diagnostics}
        history={snapshot.history}
        source={snapshot.source}
        labels={labels}
        overlay={overlay?.snapshotKey === snapshotKey ? overlay.overlay : undefined}
      />
      <RateSimulator
        key={snapshotKey}
        params={snapshot.params}
        utilizationBps={snapshot.diagnostics.utilization_bps}
        onOverlayChange={(next) =>
          setOverlay(next ? { snapshotKey, overlay: next } : null)
        }
      />
    </>
  );
}
