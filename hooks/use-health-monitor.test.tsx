import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as crossAssetLib from "@/lib/cross-asset";
import * as healthLib from "@/lib/health";
import enMessages from "@/messages/en.json";
import esMessages from "@/messages/es.json";
import { useHealthMonitor } from "./use-health-monitor";

function wrapperFor(locale: "en" | "es") {
  const messages = locale === "es" ? esMessages : enMessages;
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <NextIntlClientProvider locale={locale} messages={messages}>
        {children}
      </NextIntlClientProvider>
    );
  };
}

const renderMonitor = (locale: "en" | "es" = "en") =>
  renderHook(() => useHealthMonitor(USER), { wrapper: wrapperFor(locale) });

vi.mock("@/lib/health", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/health")>();
  return { ...actual, getHealthFactor: vi.fn() };
});

vi.mock("@/lib/cross-asset", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/cross-asset")>();
  return { ...actual, readCrossPositionSummary: vi.fn() };
});

const mockHealth = vi.mocked(healthLib.getHealthFactor);
const mockCrossSummary = vi.mocked(crossAssetLib.readCrossPositionSummary);
const USER = "GTESTUSER";
const at = (n: number) => healthLib.decodeHealthFactor(BigInt(n));

const notified = vi.fn();
class FakeNotification {
  static permission: NotificationPermission = "granted";
  static requestPermission = vi.fn(
    async () => "granted" as NotificationPermission,
  );
  constructor(title: string, options?: NotificationOptions) {
    notified(title, options);
  }
}

function setVisibility(state: "visible" | "hidden", fire = true) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
  if (fire) document.dispatchEvent(new Event("visibilitychange"));
}

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  mockHealth.mockReset();
  mockCrossSummary.mockReset();
  mockCrossSummary.mockRejectedValue(new Error("unconfigured"));
  notified.mockClear();
  FakeNotification.permission = "granted";
  vi.stubGlobal("Notification", FakeNotification);
  setVisibility("visible", false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setVisibility("visible", false);
});

describe("useHealthMonitor polling", () => {
  it("polls on mount and then every 60 seconds", async () => {
    mockHealth.mockResolvedValue(at(20000));
    const { result } = renderMonitor();
    await tick(0);
    expect(mockHealth).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("ok");
    expect(result.current.level).toBe("safe");

    await tick(60_000);
    expect(mockHealth).toHaveBeenCalledTimes(2);
    await tick(60_000);
    expect(mockHealth).toHaveBeenCalledTimes(3);
  });

  it("pauses while the tab is hidden and resumes when visible", async () => {
    mockHealth.mockResolvedValue(at(20000));
    renderMonitor();
    await tick(0);
    expect(mockHealth).toHaveBeenCalledTimes(1);

    setVisibility("hidden");
    await tick(180_000);
    expect(mockHealth).toHaveBeenCalledTimes(1);

    setVisibility("visible");
    await tick(0);
    expect(mockHealth).toHaveBeenCalledTimes(2);
  });

  it("backs off after errors", async () => {
    mockHealth.mockRejectedValue(new Error("rpc down"));
    const { result } = renderMonitor();
    await tick(0);
    expect(mockHealth).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("error");

    await tick(60_000); // normal interval has passed, but backoff is 120s
    expect(mockHealth).toHaveBeenCalledTimes(1);
    await tick(60_000);
    expect(mockHealth).toHaveBeenCalledTimes(2);
  });
});

describe("useHealthMonitor notifications", () => {
  it("notifies once per worsening crossing and again after recovery", async () => {
    healthLib.setNotifyEnabled(true);
    mockHealth
      .mockResolvedValueOnce(at(20000)) // safe
      .mockResolvedValueOnce(at(14000)) // -> warning
      .mockResolvedValueOnce(at(14000)) // still warning
      .mockResolvedValueOnce(at(20000)) // recovered
      .mockResolvedValueOnce(at(14000)); // -> warning again

    renderMonitor();
    await tick(0);
    expect(notified).not.toHaveBeenCalled();

    await tick(60_000);
    expect(notified).toHaveBeenCalledTimes(1);
    await tick(60_000);
    expect(notified).toHaveBeenCalledTimes(1);
    await tick(60_000);
    expect(notified).toHaveBeenCalledTimes(1);
    await tick(60_000);
    expect(notified).toHaveBeenCalledTimes(2);
  });

  it("does not notify when the user has not opted in", async () => {
    mockHealth
      .mockResolvedValueOnce(at(20000))
      .mockResolvedValueOnce(at(14000));
    renderMonitor();
    await tick(0);
    await tick(60_000);
    expect(notified).not.toHaveBeenCalled();
  });

  it("does not notify when permission is denied", async () => {
    FakeNotification.permission = "denied";
    healthLib.setNotifyEnabled(true);
    mockHealth
      .mockResolvedValueOnce(at(20000))
      .mockResolvedValueOnce(at(14000));
    renderMonitor();
    await tick(0);
    await tick(60_000);
    expect(notified).not.toHaveBeenCalled();
  });

  it("does not duplicate when another tab already recorded the level", async () => {
    healthLib.setNotifyEnabled(true);
    healthLib.writeLastLevel(USER, "warning"); // another tab got there first
    mockHealth.mockResolvedValue(at(14000));
    renderMonitor();
    await tick(0);
    expect(notified).not.toHaveBeenCalled();
  });

  it("does not notify on first poll", async () => {
    healthLib.setNotifyEnabled(true);
    mockHealth.mockResolvedValueOnce(at(11000)); // danger on first poll
    renderMonitor();
    await tick(0);
    expect(notified).not.toHaveBeenCalled();
  });

  it("notifies when level moves safe->warning", async () => {
    healthLib.setNotifyEnabled(true);
    mockHealth
      .mockResolvedValueOnce(at(20000)) // safe
      .mockResolvedValueOnce(at(14000)); // warning
    renderMonitor();
    await tick(0);
    expect(notified).not.toHaveBeenCalled();

    await tick(60_000);
    expect(notified).toHaveBeenCalledTimes(1);
  });

  it("localizes notification title, body, level, and number in Spanish", async () => {
    healthLib.setNotifyEnabled(true);
    mockHealth
      .mockResolvedValueOnce(at(20000)) // safe
      .mockResolvedValueOnce(at(14000)); // warning (1.40)

    renderMonitor("es");
    await tick(0);
    expect(notified).not.toHaveBeenCalled();

    await tick(60_000);
    expect(notified).toHaveBeenCalledTimes(1);
    const [title, options] = notified.mock.calls[0] as [
      string,
      NotificationOptions,
    ];
    expect(title).toBe(esMessages.market.healthNotification.title);
    expect(options.body).toContain(esMessages.market.healthStatus.levels.warning);
    expect(options.body).toContain(
      new Intl.NumberFormat("es", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(1.4),
    );
    expect(options.tag).toBe(`stellarlend-health-${USER}`);
  });

  it("rejects danger >= warning and does not save thresholds", async () => {
    mockHealth.mockResolvedValue(at(20000));
    const { result } = renderMonitor();
    await tick(0);

    const before = result.current.thresholds;
    const error = result.current.setThresholds({ warning: 1.2, danger: 1.5 });
    expect(error).toBe(healthLib.validateThresholds({ warning: 1.2, danger: 1.5 }));
    expect(error).toBeTruthy();
    expect(result.current.thresholds).toEqual(before);
  });
});

describe("useHealthMonitor cross-asset preference", () => {
  it("prefers aggregate cross-asset health factor when totalDebtUsd > 0", async () => {
    mockCrossSummary.mockResolvedValue({
      totalCollateralUsd: 1_000_0000000n,
      totalDebtUsd: 400_0000000n,
      healthFactor: 11500n, // 1.15 -> danger
    });
    mockHealth.mockResolvedValue(at(25000)); // 2.50 -> safe (should not be used)

    const { result } = renderMonitor();
    await tick(0);

    expect(mockCrossSummary).toHaveBeenCalledWith(USER);
    expect(mockHealth).not.toHaveBeenCalled();
    expect(result.current.status).toBe("ok");
    expect(result.current.health).toEqual({ value: 1.15, status: "ok" });
    expect(result.current.level).toBe("danger");
  });

  it("falls back to single-asset getHealthFactor when cross-asset totalDebtUsd is 0", async () => {
    mockCrossSummary.mockResolvedValue({
      totalCollateralUsd: 1_000_0000000n,
      totalDebtUsd: 0n,
      healthFactor: 100_000_000n,
    });
    mockHealth.mockResolvedValue(at(13500)); // 1.35 -> warning

    const { result } = renderMonitor();
    await tick(0);

    expect(mockCrossSummary).toHaveBeenCalledWith(USER);
    expect(mockHealth).toHaveBeenCalledWith(USER);
    expect(result.current.status).toBe("ok");
    expect(result.current.health).toEqual({ value: 1.35, status: "ok" });
    expect(result.current.level).toBe("warning");
  });
});