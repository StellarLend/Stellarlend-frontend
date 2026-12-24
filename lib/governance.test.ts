import { scValToNative } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  buildParamChangeProposal,
  decodeHexHash,
  decodeUpgradeStatus,
  diffParams,
  getGovernanceSnapshot,
  getUpgradeSnapshot,
  type ContractReader,
} from "./governance";
import { decodeProposalAction } from "./multisig/decode";

const ADMIN = "GADMINADMINADMINADMINADMINADMINADMINADMINADMINADMINADMINAD";
const responses: Record<string, unknown> = {
  get_admin: ADMIN,
  get_guardian: null,
  get_oracle: "GORACLE",
  get_min_borrow: 10_000_000n,
  get_deposit_cap: 1_000_000_000_000n,
  get_borrow_cap: 500n,
  get_close_factor: 5000,
  get_liquidation_threshold: 8000,
  get_liquidation_incentive: 500,
  get_rate_params: { base_rate_bps: 200n, kink_bps: 8000n, slope: 3n, label: "x" },
  get_max_flash_bps: 900,
  get_governance_audit_entries: [
    { sequence: 1n, action: "set_admin", actor: "GA", ledger: 10 },
    { sequence: 3n, action: "<b>x</b>", actor: "GB", ledger: 30 },
    { sequence: 2n, action: "pause", actor: "GC", ledger: 20 },
  ],
};

const reader = (overrides: Record<string, () => unknown> = {}): ContractReader => async (method) => {
  if (overrides[method]) return overrides[method]();
  return responses[method];
};

describe("getGovernanceSnapshot", () => {
  it("decodes every getter", async () => {
    const s = await getGovernanceSnapshot(reader());
    expect(s.admin).toEqual({ ok: true, value: ADMIN });
    expect(s.minBorrow).toEqual({ ok: true, value: 10_000_000n });
    expect(s.maxFlashBps).toEqual({ ok: true, value: 900 });
    expect(s.liquidationThresholdBps).toEqual({ ok: true, value: 8000 });
  });
  it("decodes RateParams struct (numeric fields only)", async () => {
    const s = await getGovernanceSnapshot(reader());
    expect(s.rateParams).toEqual({ ok: true, value: { base_rate_bps: 200n, kink_bps: 8000n, slope: 3n } });
  });
  it("treats Option::None as null", async () => {
    const s = await getGovernanceSnapshot(reader());
    expect(s.guardian).toEqual({ ok: true, value: null });
  });
  it("isolates a failing getter", async () => {
    const s = await getGovernanceSnapshot(reader({ get_deposit_cap: () => { throw new Error("boom"); } }));
    expect(s.depositCap.ok).toBe(false);
    expect(s.admin.ok).toBe(true);
  });
  it("sorts audit entries newest first and makes one audit call", async () => {
    let auditCalls = 0;
    const s = await getGovernanceSnapshot(reader({ get_governance_audit_entries: () => { auditCalls++; return responses.get_governance_audit_entries; } }));
    expect(auditCalls).toBe(1);
    expect(s.audit.ok && s.audit.value.map((e) => e.sequence)).toEqual([3n, 2n, 1n]);
  });

  describe("diffParams", () => {
    it("diffParams ignores unchanged", () => {
      const prev = { base_rate_bps: 200n, kink_bps: 8000n, slope: 3n };
      const next = { base_rate_bps: 200n, kink_bps: 8500n, slope: 3n };
      const diffs = diffParams(prev, next);
      expect(diffs).toEqual([
        {
          field: "kink_bps",
          prev: 8000n,
          next: 8500n,
          prevFormatted: "80%",
          nextFormatted: "85%",
          direction: "increase",
        },
      ]);
    });

    it("unknown previous value renders unknown", () => {
      const next = { base_rate_bps: 300n };
      const diffs = diffParams(null, next);
      expect(diffs).toEqual([
        {
          field: "base_rate_bps",
          prev: null,
          next: 300n,
          prevFormatted: "unknown",
          nextFormatted: "3%",
          direction: "unknown",
        },
      ]);
    });
  });

  describe("getUpgradeSnapshot", () => {
    it("decodes version, wasm hash, approvers, delay, and discovers proposals until error", async () => {
      const upgradeReader: ContractReader = async (method, args) => {
        switch (method) {
          case "current_version":
            return 2;
          case "current_wasm_hash":
            return new Uint8Array([0xab, 0xcd, 0xef]);
          case "get_required_approvals":
            return 2;
          case "get_upgrade_approvers":
            return ["GAPPROVER1", "GAPPROVER2"];
          case "get_min_upgrade_delay_ledgers":
            return 17280;
          case "upgrade_status":
            const args0Native = args && args.length > 0 ? args[0] : null;
            if (args0Native !== null && String(scValToNative(args0Native)) === "1") {
              return { Pending: true };
            }
            throw new Error("Proposal not found");
          case "get_proposal_approvals":
            return ["GAPPROVER1"];
          case "is_upgrade_proposal_cancelled":
            return false;
          default:
            throw new Error(`Unexpected method: ${method}`);
        }
      };

      const snap = await getUpgradeSnapshot(upgradeReader);
      expect(snap.currentVersion).toEqual({ ok: true, value: 2 });
      expect(snap.currentWasmHash).toEqual({ ok: true, value: "abcdef" });
      expect(snap.requiredApprovals).toEqual({ ok: true, value: 2 });
      expect(snap.approvers).toEqual({ ok: true, value: ["GAPPROVER1", "GAPPROVER2"] });
      expect(snap.minUpgradeDelayLedgers).toEqual({ ok: true, value: 17280 });
      expect(snap.proposals).toEqual({
        ok: true,
        value: [{ id: 1, status: "pending", approvals: ["GAPPROVER1"], cancelled: false }],
      });
    });

    it("decodes upgrade status variants and hex hashes", () => {
      expect(decodeUpgradeStatus("Pending")).toBe("pending");
      expect(decodeUpgradeStatus({ Approved: [] })).toBe("approved");
      expect(decodeUpgradeStatus({ tag: "Executed" })).toBe("executed");
      expect(decodeUpgradeStatus("Canceled")).toBe("cancelled");
      expect(decodeUpgradeStatus("SomethingElse")).toBe("unknown");
      expect(decodeHexHash("0xDEADBEEF")).toBe("deadbeef");
    });
  });

  describe("buildParamChangeProposal", () => {
    const CONTRACT = "CC4A6A46O2KQA7KEMOFK3TQ4YRSLCJ4ZP26SQWXIKNF4DTEX3BOL2HF6";

    it("rejects set_liquidation_threshold_bps below current LTV", () => {
      expect(() =>
        buildParamChangeProposal(
          "set_liquidation_threshold_bps",
          {
            liquidationThresholdBps: { ok: true, value: 8000 },
            ltvBps: 7500,
          },
          { liquidation_threshold_bps: 7000 },
          CONTRACT
        )
      ).toThrow(/must be greater than current LTV/);
    });

    it("builds valid set_deposit_cap args that decode back to the same values", () => {
      const proposal = buildParamChangeProposal(
        "set_deposit_cap",
        { depositCap: { ok: true, value: 1_000_000n } },
        { deposit_cap: 2_500_000n },
        CONTRACT
      );

      expect(proposal.target).toBe(CONTRACT);
      expect(proposal.method).toBe("set_deposit_cap");
      expect(proposal.diff).toEqual([
        {
          field: "deposit_cap",
          prev: 1_000_000n,
          next: 2_500_000n,
          prevFormatted: "1000000",
          nextFormatted: "2500000",
          direction: "increase",
        },
      ]);

      const decoded = decodeProposalAction(proposal.actionScVal);
      expect(decoded.kind).toBe("InvokeContract");
      if (decoded.kind === "InvokeContract") {
        expect(decoded.contract).toBe(CONTRACT);
        expect(decoded.functionName).toBe("set_deposit_cap");
        expect(decoded.args).toHaveLength(1);
        expect(decoded.args[0].value).toBe(2_500_000n);
      }
    });
  });
});
