"use client";

import React from "react";
import { formatRelativeTime } from "@/lib/events";
import { useNow } from "@/hooks/use-now";

export interface RelativeTimeProps {
  /** Unix timestamp in seconds. Values <= 0 render as "-". */
  timestampSeconds: number;
  locale?: string;
  /**
   * Current time in milliseconds. Pass this from a single parent-level
   * useNow() call so a list/table shares one interval; when omitted the
   * component refreshes itself every 60 seconds.
   */
  now?: number;
}

/**
 * Relative time label ("2 hours ago") as a machine-readable <time> element,
 * with the absolute date/time available to assistive tech (visually hidden
 * text) and on hover (title), not only on hover.
 */
export function RelativeTime({
  timestampSeconds,
  locale = "en",
  now,
}: RelativeTimeProps) {
  const ownNow = useNow(60_000, now === undefined);
  const effectiveNow = now ?? ownNow;

  if (!timestampSeconds || timestampSeconds <= 0) {
    return <>-</>;
  }

  const date = new Date(timestampSeconds * 1000);
  const absolute = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);

  return (
    <time dateTime={date.toISOString()} title={absolute}>
      {formatRelativeTime(timestampSeconds, locale, effectiveNow)}
      <span className="sr-only">{absolute}</span>
    </time>
  );
}
