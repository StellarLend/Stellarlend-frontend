import { describe, expect, it } from "vitest";
import { getBridgeSnapshot, isBridgeUnderQuorum } from "./bridge";

const ADMIN = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const GUARDIAN = "GBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAW";

describe("getBridgeSnapshot", () => {
  it("decodes all bridge read fields and detects under-quorum", async () => {
    const reader = async (method: string) => {
      switch (method) {
        case "active_validator_count":
          return 2;
        case "effective_threshold":
          return 3;
        case "get_epoch":
          return 7n;
        case "get_inbound_window_remaining":
          return 50_000_000n;
        case "get_outbound_window_remaining":
          return 25_000_000n;
        case "get_guardian":
          return GUARDIAN;
        case "get_admin":
          return ADMIN;
        default:
          throw new Error(`Unexpected method: ${method}`);
      }
    };

    const snap = await getBridgeSnapshot(reader, []);

    expect(snap.activeValidatorCount).toEqual({ ok: true, value: 2 });
    expect(snap.effectiveThreshold).toEqual({ ok: true, value: 3 });
    expect(snap.epoch).toEqual({ ok: true, value: 7n });
    expect(snap.inboundWindowRemaining).toEqual({ ok: true, value: 50_000_000n });
    expect(snap.outboundWindowRemaining).toEqual({ ok: true, value: 25_000_000n });
    expect(snap.guardian).toEqual({ ok: true, value: GUARDIAN });
    expect(snap.admin).toEqual({ ok: true, value: ADMIN });
    expect(snap.escrowed).toEqual([]);
    expect(isBridgeUnderQuorum(snap)).toBe(true);
  });

  it("returns ok: false only for a rejected get_epoch read", async () => {
    const reader = async (method: string) => {
      switch (method) {
        case "active_validator_count":
          return 3;
        case "effective_threshold":
          return 3;
        case "get_epoch":
          throw new Error("RPC failure");
        case "get_inbound_window_remaining":
          return 100n;
        case "get_outbound_window_remaining":
          return 200n;
        case "get_guardian":
          return null;
        case "get_admin":
          return ADMIN;
        default:
          throw new Error(`Unexpected method: ${method}`);
      }
    };

    const snap = await getBridgeSnapshot(reader, []);

    expect(snap.epoch).toEqual({ ok: false, error: "RPC failure" });
    expect(snap.activeValidatorCount).toEqual({ ok: true, value: 3 });
    expect(snap.effectiveThreshold).toEqual({ ok: true, value: 3 });
    expect(snap.inboundWindowRemaining).toEqual({ ok: true, value: 100n });
    expect(snap.outboundWindowRemaining).toEqual({ ok: true, value: 200n });
    expect(snap.guardian).toEqual({ ok: true, value: null });
    expect(snap.admin).toEqual({ ok: true, value: ADMIN });
    expect(isBridgeUnderQuorum(snap)).toBe(false);
  });
});
