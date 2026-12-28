import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import { GovernanceView } from "./governance-view";
import type { GovernanceSnapshot, UpgradeSnapshot } from "@/lib/governance";

const mockApproveUpgrade = vi.fn().mockResolvedValue({ txHash: "TXHASH1234567890", status: "confirmed" });
vi.mock("@/lib/upgrade", () => ({
  approveUpgrade: (...args: unknown[]) => mockApproveUpgrade(...args),
}));

vi.mock("@/components/wallet", () => ({
  useWallet: () => ({ address: null }),
}));

const ok = <T,>(value: T) => ({ ok: true as const, value });
const snapshot: GovernanceSnapshot = {
  admin: ok("GADMINADMINADMINADMINADMINADMINADMINADMINADMINADMINADMINAD"),
  guardian: ok(null),
  oracle: { ok: false, error: "x" },
  minBorrow: ok(10_000_000n),
  depositCap: ok(1_000_000_000n),
  borrowCap: ok(500n),
  closeFactorBps: ok(5000),
  liquidationThresholdBps: ok(8000),
  liquidationIncentiveBps: ok(500),
  rateParams: ok({ base_rate_bps: 200n }),
  maxFlashBps: ok(900),
  audit: ok([{ sequence: 2n, action: "<b>pause</b>", actor: "GBACTORACTORACTORACTOR", ledger: 20 }]),
};

describe("GovernanceView", () => {
  it("renders English labels, values, not set, unavailable, and audit entry count", () => {
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <GovernanceView snapshot={snapshot} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByRole("heading", { name: "Governance & risk configuration" })).toBeTruthy();
    expect(screen.getByText("Roles")).toBeTruthy();
    expect(screen.getByText("not set")).toBeTruthy();
    expect(screen.getByText("unavailable")).toBeTruthy();
    expect(screen.getByText("80%")).toBeTruthy();
    expect(screen.getByText("9%")).toBeTruthy();
    expect(screen.getByText("1 tokens")).toBeTruthy();
    expect(screen.getByText("<b>pause</b>")).toBeTruthy();
    expect(screen.getByText("1 entry")).toBeTruthy();
  });

  it("renders Spanish heading and localized labels under es provider", () => {
    render(
      <NextIntlClientProvider locale="es" messages={es}>
        <GovernanceView snapshot={snapshot} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByRole("heading", { name: "Gobernanza y configuración de riesgos" })).toBeTruthy();
    expect(screen.getByText("Límites de suministro y préstamo")).toBeTruthy();
    expect(screen.getByText("sin configurar")).toBeTruthy();
    expect(screen.getByText("no disponible")).toBeTruthy();
    expect(screen.getByText("1 entrada")).toBeTruthy();
  });

  it("unknown previous value renders unknown", () => {
    const snapWithDiff: GovernanceSnapshot = {
      ...snapshot,
      audit: ok([
        {
          sequence: 1n,
          action: "update_params",
          actor: "GBACTORACTORACTORACTOR",
          ledger: 10,
          diffs: [
            {
              field: "base_rate_bps",
              prev: null,
              next: 300n,
              prevFormatted: "unknown",
              nextFormatted: "3%",
              direction: "unknown",
            },
          ],
        },
      ]),
    };
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <GovernanceView snapshot={snapWithDiff} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText(/unknown → 3%/)).toBeTruthy();
  });

  it("renders localized not-configured message when snapshot is null", () => {
    const { rerender } = render(
      <NextIntlClientProvider locale="en" messages={en}>
        <GovernanceView snapshot={null} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByRole("heading", { name: "Governance & risk configuration" })).toBeTruthy();
    expect(screen.getByText("Lending contract is not configured.")).toBeTruthy();

    rerender(
      <NextIntlClientProvider locale="es" messages={es}>
        <GovernanceView snapshot={null} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByRole("heading", { name: "Gobernanza y configuración de riesgos" })).toBeTruthy();
    expect(screen.getByText("El contrato de préstamos no está configurado.")).toBeTruthy();
  });

  describe("UpgradePanel", () => {
    const upgradeSnapshot: UpgradeSnapshot = {
      currentVersion: ok(2),
      currentWasmHash: ok("abcdef0123456789"),
      requiredApprovals: ok(2),
      approvers: ok(["GAPPROVER1", "GAPPROVER2"]),
      minUpgradeDelayLedgers: ok(17280),
      proposals: ok([
        {
          id: 1,
          status: "pending",
          approvals: ["GAPPROVER1"],
          cancelled: false,
        },
      ]),
    };

    it("renders 1/2 approvals for a pending proposal", () => {
      render(
        <NextIntlClientProvider locale="en" messages={en}>
          <GovernanceView snapshot={snapshot} upgradeSnapshot={upgradeSnapshot} />
        </NextIntlClientProvider>,
      );
      expect(screen.getByRole("heading", { name: "Upgrades" })).toBeTruthy();
      expect(screen.getByText("1/2 approvals")).toBeTruthy();
      expect(screen.getByTitle("abcdef0123456789")).toBeTruthy();
    });

    it("hides the approve button for a non-approver", () => {
      render(
        <NextIntlClientProvider locale="en" messages={en}>
          <GovernanceView
            snapshot={snapshot}
            upgradeSnapshot={upgradeSnapshot}
            connectedAddress="GNONAPPROVER"
          />
        </NextIntlClientProvider>,
      );
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Approved" })).toBeNull();
    });

    it("shows a disabled button for an approver who already approved", () => {
      render(
        <NextIntlClientProvider locale="en" messages={en}>
          <GovernanceView
            snapshot={snapshot}
            upgradeSnapshot={upgradeSnapshot}
            connectedAddress="GAPPROVER1"
          />
        </NextIntlClientProvider>,
      );
      const btn = screen.getByRole("button", { name: "Approved" }) as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
    });

    it("calls approveUpgrade with the right proposal id and signer", async () => {
      mockApproveUpgrade.mockClear();
      const fakeSigner = vi.fn().mockResolvedValue({ signedTxXdr: "SIGNED" });
      render(
        <NextIntlClientProvider locale="en" messages={en}>
          <GovernanceView
            snapshot={snapshot}
            upgradeSnapshot={upgradeSnapshot}
            contractId="CLENDING123"
            connectedAddress="GAPPROVER2"
            upgradeSigner={fakeSigner}
          />
        </NextIntlClientProvider>,
      );

      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
      await waitFor(() => {
        expect(mockApproveUpgrade).toHaveBeenCalledWith(1, "GAPPROVER2", fakeSigner, {
          contractId: "CLENDING123",
        });
      });
    });
  });

  it("hides propose form when multisig contract is not configured", () => {
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <GovernanceView snapshot={snapshot} multisigContractId="" />
      </NextIntlClientProvider>,
    );
    expect(screen.queryByTestId("param-change-form")).toBeNull();
  });

  it("shows diff old → new and no submit button for non-signer", () => {
    const CONTRACT = "CC4A6A46O2KQA7KEMOFK3TQ4YRSLCJ4ZP26SQWXIKNF4DTEX3BOL2HF6";
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <GovernanceView
          snapshot={snapshot}
          contractId={CONTRACT}
          multisigContractId={CONTRACT}
          signerStatus={false}
        />
      </NextIntlClientProvider>,
    );

    expect(screen.getByTestId("param-change-form")).toBeTruthy();
    const input = screen.getByLabelText("New value");
    fireEvent.change(input, { target: { value: "2000000000" } });
    expect(screen.getByText(/1000000000 → 2000000000/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Submit proposal" })).toBeNull();
  });
});
