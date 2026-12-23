"use client";

import { useEffect, useState } from "react";

/**
 * Returns the current time in milliseconds, re-rendering the caller every
 * `intervalMs` so relative-time labels stay fresh. Pass `enabled: false`
 * when a parent already owns the interval (e.g. one timer for a whole
 * table) and passes `now` down as a prop.
 */
export function useNow(intervalMs: number = 60_000, enabled: boolean = true): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!enabled) return;
    const interval = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(interval);
  }, [intervalMs, enabled]);

  return now;
}
