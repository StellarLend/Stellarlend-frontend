// @vitest-environment jsdom
import React from "react";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import { BridgeView } from "./bridge-view";
import type { BridgeSnapshot } from "@/lib/bridge";

function renderWithIntl(node: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      {node}
    </NextIntlClientProvider>
  );
}

const healthySnapshot: BridgeSnapshot = {
  activeValidatorCount: { ok: true, value: 3 },
  effectiveThreshold: { ok: true, value: 3 },
  epoch: { ok: true, value: 12n },
  inboundWindowRemaining: { ok: true, value: 100_000_000n },
  outboundWindowRemaining: { ok: true, value: 50_000_000n },
  guardian: { ok: true, value: null },
  admin: { ok: true, value: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF" },
  escrowed: [],
};

describe("BridgeView", () => {
  it("renders the not-configured empty state when snapshot is null", () => {
    renderWithIntl(<BridgeView snapshot={null} />);
    expect(screen.getByText(en.bridge.notConfigured)).toBeTruthy();
  });

  it("renders the under-quorum warning when active validators (2) < threshold (3)", () => {
    renderWithIntl(
      <BridgeView
        snapshot={{
          ...healthySnapshot,
          activeValidatorCount: { ok: true, value: 2 },
          effectiveThreshold: { ok: true, value: 3 },
        }}
      />
    );
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Under quorum");
    expect(alert.textContent).toContain("2");
    expect(alert.textContent).toContain("3");
  });

  it("shows 'unavailable' only for a rejected get_epoch read", () => {
    renderWithIntl(
      <BridgeView
        snapshot={{
          ...healthySnapshot,
          epoch: { ok: false, error: "RPC timeout" },
        }}
      />
    );
    expect(screen.getAllByText("unavailable")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
