import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HealthChipProps } from "@/components/health-chip";
import type { useHealthMonitor } from "@/hooks/use-health-monitor";
import { decodeHealthFactor } from "@/lib/health";
import { HealthIndicator } from "./health-indicator";

const mocks = vi.hoisted(() => ({
  address: null as string | null,
  useHealthMonitor: vi.fn(),
  mountCount: 0,
}));

vi.mock("@/components/wallet", () => ({
  useWallet: () => ({ address: mocks.address }),
}));

vi.mock("@/hooks/use-health-monitor", () => ({
  useHealthMonitor: mocks.useHealthMonitor,
}));

vi.mock("@/components/health-chip", async () => {
  const React = await import("react");

  return {
    HealthChip: (props: HealthChipProps) => {
      React.useEffect(() => {
        mocks.mountCount += 1;
      }, []);

      return React.createElement(
        "div",
        {
          "data-testid": "health-chip",
          "data-health": props.health?.value ?? "",
          "data-level": props.level ?? "",
          "data-status": props.status,
          "data-warning-threshold": props.thresholds.warning,
          "data-danger-threshold": props.thresholds.danger,
          "data-notifications-enabled": String(props.notifications.enabled),
        },
        props.health?.value?.toFixed(2) ?? props.status,
      );
    },
  };
});

type Monitor = ReturnType<typeof useHealthMonitor>;

function createMonitor(): Monitor {
  return {
    health: decodeHealthFactor(20_000n),
    level: "safe",
    status: "ok",
    thresholds: { warning: 1.5, danger: 1.2 },
    setThresholds: vi.fn(() => null),
    notifications: {
      permission: "granted",
      enabled: true,
      enable: vi.fn(),
      disable: vi.fn(),
    },
  };
}

describe("HealthIndicator", () => {
  beforeEach(() => {
    mocks.address = null;
    mocks.mountCount = 0;
    mocks.useHealthMonitor.mockReset();
  });

  it("renders nothing when disconnected", () => {
    const { container } = render(<HealthIndicator />);

    expect(container.firstChild).toBeNull();
    expect(mocks.useHealthMonitor).not.toHaveBeenCalled();
  });

  it("renders HealthChip with the monitor values when connected", () => {
    const monitor = createMonitor();
    mocks.address = "GACCOUNT_A";
    mocks.useHealthMonitor.mockReturnValue(monitor);

    render(<HealthIndicator />);

    const chip = screen.getByTestId("health-chip");
    expect(chip).toHaveAttribute("data-health", "2");
    expect(chip).toHaveAttribute("data-level", "safe");
    expect(chip).toHaveAttribute("data-status", "ok");
    expect(chip).toHaveAttribute("data-warning-threshold", "1.5");
    expect(chip).toHaveAttribute("data-danger-threshold", "1.2");
    expect(chip).toHaveAttribute("data-notifications-enabled", "true");
    expect(mocks.useHealthMonitor).toHaveBeenCalledWith("GACCOUNT_A");
  });

  it("remounts the chip and monitors the new address on account switch", () => {
    const monitor = createMonitor();
    mocks.address = "GACCOUNT_A";
    mocks.useHealthMonitor.mockReturnValue(monitor);

    const { rerender } = render(<HealthIndicator />);
    expect(mocks.mountCount).toBe(1);

    mocks.address = "GACCOUNT_B";
    rerender(<HealthIndicator />);

    expect(mocks.useHealthMonitor).toHaveBeenLastCalledWith("GACCOUNT_B");
    expect(mocks.mountCount).toBe(2);
  });
});
