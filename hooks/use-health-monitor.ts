"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { readCrossPositionSummary } from "@/lib/cross-asset";
import {
  classifyHealth,
  decodeHealthFactor,
  getHealthFactor,
  isNotifyEnabled,
  loadThresholds,
  rankLevel,
  readLastLevel,
  saveThresholds,
  setNotifyEnabled,
  validateThresholds,
  writeLastLevel,
  type HealthFactor,
  type HealthLevel,
  type Thresholds,
} from "@/lib/health";

export const POLL_INTERVAL_MS = 60_000;
export const MAX_BACKOFF_MS = 5 * 60_000;

export type MonitorStatus = "idle" | "loading" | "ok" | "error";
export type NotificationPermissionState = NotificationPermission | "unsupported";

function currentPermission(): NotificationPermissionState {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

export function useHealthMonitor(user: string) {
  const locale = useLocale();
  const tNotification = useTranslations("market.healthNotification");
  const tStatus = useTranslations("market.healthStatus");

  const [health, setHealth] = useState<HealthFactor | null>(null);
  const [status, setStatus] = useState<MonitorStatus>("loading");
  const [thresholds, setThresholdsState] = useState<Thresholds>(() =>
    loadThresholds(user),
  );
  const [permission, setPermission] = useState<NotificationPermissionState>(() =>
    currentPermission(),
  );
  const [notifyOn, setNotifyOn] = useState<boolean>(() => isNotifyEnabled());

  const thresholdsRef = useRef(thresholds);
  const notifyRef = useRef(notifyOn);
  const notifyCopyRef = useRef({ locale, tNotification, tStatus });
  useEffect(() => {
    thresholdsRef.current = thresholds;
  }, [thresholds]);
  useEffect(() => {
    notifyRef.current = notifyOn;
  }, [notifyOn]);
  useEffect(() => {
    notifyCopyRef.current = { locale, tNotification, tStatus };
  }, [locale, tNotification, tStatus]);

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function clear() {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    }

    function schedule() {
      clear();
      if (cancelled || document.visibilityState === "hidden") return;
      const delay =
        failures === 0
          ? POLL_INTERVAL_MS
          : Math.min(POLL_INTERVAL_MS * 2 ** failures, MAX_BACKOFF_MS);
      timer = setTimeout(() => void poll(), delay);
    }

    function maybeNotify(next: HealthFactor, level: HealthLevel) {
      const previous = readLastLevel(user);
      writeLastLevel(user, level);
      if (
        previous &&
        rankLevel(level) > rankLevel(previous) &&
        notifyRef.current &&
        currentPermission() === "granted"
      ) {
        try {
          const {
            locale: currentLocale,
            tNotification: tNotif,
            tStatus: tStat,
          } = notifyCopyRef.current;

          let formattedValue: string;
          if (next.status === "no-debt") {
            formattedValue = tStat("noDebt");
          } else if (next.status === "very-safe") {
            formattedValue = tStat("verySafe");
          } else if (next.value === null || !Number.isFinite(next.value)) {
            formattedValue = tStat("unavailable");
          } else {
            const truncated = Math.trunc(next.value * 100) / 100;
            formattedValue = new Intl.NumberFormat(currentLocale, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }).format(truncated);
          }

          const levelLabels: Record<HealthLevel, string> = {
            safe: tStat("levels.safe"),
            warning: tStat("levels.warning"),
            danger: tStat("levels.danger"),
            liquidatable: tStat("levels.liquidatable"),
          };

          new Notification(tNotif("title"), {
            body: tNotif("body", {
              value: formattedValue,
              level: levelLabels[level],
            }),
            tag: `stellarlend-health-${user}`,
          });
        } catch {
          // notifications can throw on some mobile browsers: ignore
        }
      }
    }

    async function poll() {
      if (inFlight || cancelled) return;
      inFlight = true;
      try {
        let next: HealthFactor | null = null;
        try {
          const summary = await readCrossPositionSummary(user);
          if (summary.totalDebtUsd > 0n) {
            next = decodeHealthFactor(summary.healthFactor);
          }
        } catch {
          // Cross-asset view may be unavailable or contract unconfigured;
          // fall back to single-asset getHealthFactor below.
        }
        if (next === null) {
          next = await getHealthFactor(user);
        }
        if (cancelled) return;
        failures = 0;
        setHealth(next);
        setStatus("ok");
        maybeNotify(next, classifyHealth(next, thresholdsRef.current));
      } catch {
        if (cancelled) return;
        failures += 1;
        setStatus("error");
      } finally {
        inFlight = false;
        schedule();
      }
    }

    function onVisibilityChange() {
      clear();
      if (document.visibilityState === "visible") void poll();
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    if (document.visibilityState === "visible") void poll();

    return () => {
      cancelled = true;
      clear();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [user]);

  const setThresholds = useCallback(
    (next: Thresholds): string | null => {
      const error = validateThresholds(next);
      if (error) return error;
      saveThresholds(user, next);
      setThresholdsState(next);
      return null;
    },
    [user],
  );

  const enable = useCallback(async () => {
    if (typeof Notification === "undefined") {
      setPermission("unsupported");
      return;
    }
    const result = await Notification.requestPermission();
    setPermission(result);
    if (result === "granted") {
      setNotifyEnabled(true);
      setNotifyOn(true);
    }
  }, []);

  const disable = useCallback(() => {
    setNotifyEnabled(false);
    setNotifyOn(false);
  }, []);

  const level = health ? classifyHealth(health, thresholds) : null;

  return {
    health,
    level,
    status,
    thresholds,
    setThresholds,
    notifications: {
      permission,
      enabled: notifyOn && permission === "granted",
      enable,
      disable,
    },
  };
}