import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import {
  claimPartial,
  computeVestedAt,
  decodeGrant,
  decodeVestingSchedule,
  validatePartialClaimAmount,
  type Grant,
} from "./vesting";

describe("lib/vesting", () => {
  const linearGrant: Grant = {
    totalAmount: 1_000_000n,
    claimedAmount: 100_000n,
    startTs: 1_000n,
    cliffSecs: 200n,
    durationSecs: 1_000n,
    revoked: false,
    schedule: { type: "linear" },
  };

  it("returns 0 before cliff for linear grants", () => {
    expect(computeVestedAt(linearGrant, 900n, 0n)).toBe(0n);
    expect(computeVestedAt(linearGrant, 1_000n, 0n)).toBe(0n);
    expect(computeVestedAt(linearGrant, 1_199n, 0n)).toBe(0n);
  });

  it("returns pro-rata amount after cliff and total at start + duration", () => {
    expect(computeVestedAt(linearGrant, 1_200n, 0n)).toBe(200_000n);
    expect(computeVestedAt(linearGrant, 1_500n, 0n)).toBe(500_000n);
    expect(computeVestedAt(linearGrant, 2_000n, 0n)).toBe(1_000_000n);
    expect(computeVestedAt(linearGrant, 5_000n, 0n)).toBe(1_000_000n);
  });

  it("accounts for paused seconds in linear vesting", () => {
    expect(computeVestedAt(linearGrant, 1_500n, 300n)).toBe(200_000n);
    expect(computeVestedAt(linearGrant, 1_500n, 400n)).toBe(0n);
  });

  it("returns cumulative amount of passed milestones", () => {
    const milestoneGrant: Grant = {
      totalAmount: 1_000n,
      claimedAmount: 0n,
      startTs: 100n,
      cliffSecs: 0n,
      durationSecs: 1_000n,
      revoked: false,
      schedule: {
        type: "milestone",
        milestones: [
          { timestamp: 200n, amount: 250n },
          { timestamp: 500n, amount: 400n },
          { timestamp: 900n, amount: 500n },
        ],
      },
    };

    expect(computeVestedAt(milestoneGrant, 150n, 0n)).toBe(0n);
    expect(computeVestedAt(milestoneGrant, 200n, 0n)).toBe(250n);
    expect(computeVestedAt(milestoneGrant, 499n, 0n)).toBe(250n);
    expect(computeVestedAt(milestoneGrant, 500n, 0n)).toBe(650n);
    expect(computeVestedAt(milestoneGrant, 1_000n, 0n)).toBe(1_000n);
  });

  it("satisfies monotonicity and upper bound property with fast-check", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 1_000_000_000n }),
        fc.bigInt({ min: 0n, max: 10_000n }),
        fc.bigInt({ min: 1n, max: 10_000n }),
        fc.bigInt({ min: 0n, max: 5_000n }),
        fc.bigInt({ min: 0n, max: 20_000n }),
        fc.bigInt({ min: 0n, max: 20_000n }),
        (total, startTs, durationSecs, cliffSecs, dt1, dt2) => {
          const safeCliff = cliffSecs <= durationSecs ? cliffSecs : durationSecs;
          const grant: Grant = {
            totalAmount: total,
            claimedAmount: 0n,
            startTs,
            cliffSecs: safeCliff,
            durationSecs,
            revoked: false,
            schedule: { type: "linear" },
          };
          const t1 = startTs + dt1;
          const t2 = t1 + dt2;
          const v1 = computeVestedAt(grant, t1, 0n);
          const v2 = computeVestedAt(grant, t2, 0n);
          expect(v1).toBeGreaterThanOrEqual(0n);
          expect(v1).toBeLessThanOrEqual(total);
          expect(v2).toBeLessThanOrEqual(total);
          expect(v2).toBeGreaterThanOrEqual(v1);
        },
      ),
    );
  });

  it("validates partial claim amounts and rejects before calling signer", async () => {
    expect(validatePartialClaimAmount(0n, 100n)).toBe("invalid");
    expect(validatePartialClaimAmount(-5n, 100n)).toBe("invalid");
    expect(validatePartialClaimAmount(101n, 100n)).toBe("exceeds");
    expect(validatePartialClaimAmount(50n, 100n)).toBeNull();

    const signTransaction = vi.fn(async (xdr: string) => xdr);
    await expect(
      claimPartial({
        contractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
        grantee: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
        amount: 200n,
        claimable: 100n,
        signTransaction,
      }),
    ).rejects.toThrow(/exceeds/i);
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it("decodes linear and milestone schedules from ScVal native shapes", () => {
    expect(decodeVestingSchedule({ Linear: [] })).toEqual({ type: "linear" });
    expect(
      decodeVestingSchedule({
        Milestone: [{ timestamp: "250", amount: "500" }],
      }),
    ).toEqual({
      type: "milestone",
      milestones: [{ timestamp: 250n, amount: 500n }],
    });

    const decoded = decodeGrant({
      total_amount: "1000",
      claimed_amount: "200",
      start_ts: "100",
      cliff_secs: "20",
      duration_secs: "500",
      revoked: false,
      schedule: "Linear",
    });
    expect(decoded.totalAmount).toBe(1000n);
    expect(decoded.claimedAmount).toBe(200n);
    expect(decoded.schedule).toEqual({ type: "linear" });
  });
});
