"use client";

import type { ParamSource } from "@/lib/markets";

export interface SourceBadgeProps {
  /** Provenance of the parameter shown next to the badge ("chain" | "demo"). */
  source?: ParamSource;
  /** Translates the source key (e.g. the market namespace `t`). */
  t: (key: string) => string;
}

/**
 * Small uppercase chip describing where a market parameter came from
 * (on-chain read vs. demo fallback). Pure presentational helper.
 */
export function SourceBadge({ source, t }: SourceBadgeProps) {
  if (!source) return null;
  const isChain = source === "chain";
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-[10px] font-medium tracking-wide uppercase ${
        isChain
          ? "bg-emerald-950/70 text-emerald-400 border border-emerald-800/60"
          : "bg-zinc-800 text-zinc-400"
      }`}
    >
      {t(source)}
    </span>
  );
}

export default SourceBadge;
