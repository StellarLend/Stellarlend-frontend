import { beforeEach, describe, expect, it, vi } from "vitest";

const { getOrLoadWithMeta, fetchProtocolMetrics, readProtocolSolvency } = vi.hoisted(() => ({
  getOrLoadWithMeta: vi.fn(),
  fetchProtocolMetrics: vi.fn(),
  readProtocolSolvency: vi.fn(),
}));

vi.mock("@/lib/api/cache", () => ({
  protocolCache: { getOrLoadWithMeta },
  PROTOCOL_TTL: 15_000,
}));

vi.mock("@/lib/api/lending", () => ({
  fetchProtocolMetrics,
}));

vi.mock("@/lib/solvency", () => ({
  readProtocolSolvency,
}));

import { loadHomeInitialData } from "./home-data";

describe("loadHomeInitialData", () => {
  beforeEach(() => {
    getOrLoadWithMeta.mockReset();
    fetchProtocolMetrics.mockReset();
    readProtocolSolvency.mockReset();
  });

  it("loads cached protocol metrics and solvency as wire-safe strings", async () => {
    getOrLoadWithMeta.mockResolvedValue({
      value: {
        totalSupply: 50_000_0000000n,
        totalBorrow: 12_500_0000000n,
        utilizationBps: 2500n,
        ledger: 1234567,
        fetchedAt: "2026-12-19T00:00:00.000Z",
      },
      isStale: false,
    });
    readProtocolSolvency.mockResolvedValue({
      metrics: {
        insuranceFund: 1_0000000n,
        insuranceShareBps: 2500n,
        badDebt: 0n,
        totalSupply: 50_000_0000000n,
        coverageRatio: 1,
        coverageLabel: "Fully covered",
        insuranceFundDisplay: "$1.000000",
        badDebtDisplay: "$0.000000",
        insuranceShareDisplay: "25.00%",
      },
      writeOffs: [
        {
          amount: 10n,
          insuranceUsed: 4n,
          reserveUsed: 3n,
          socialized: 3n,
          timestamp: "2026-12-18T00:00:00.000Z",
        },
      ],
    });

    const result = await loadHomeInitialData(100);

    expect(getOrLoadWithMeta).toHaveBeenCalledWith("protocol", 15_000, fetchProtocolMetrics);
    expect(result.initialMetrics).toEqual({
      totalSupply: "500000000000",
      totalBorrow: "125000000000",
      utilizationBps: "2500",
      ledger: 1234567,
    });
    expect(result.initialSolvency?.metrics.insuranceFund).toBe("10000000");
    expect(result.initialSolvency?.metrics.insuranceShareDisplay).toBe("25.00%");
    expect(result.initialSolvency?.writeOffs[0]).toMatchObject({
      amount: "10",
      insuranceUsed: "4",
      reserveUsed: "3",
      socialized: "3",
    });
    expect(() => JSON.stringify(result)).not.toThrow();
  });

  it("returns null props when server loading times out", async () => {
    getOrLoadWithMeta.mockReturnValue(new Promise(() => {}));
    readProtocolSolvency.mockReturnValue(new Promise(() => {}));

    const result = await loadHomeInitialData(10);

    expect(result).toEqual({ initialMetrics: null, initialSolvency: null });
  });

  it("returns null props when server loading fails", async () => {
    getOrLoadWithMeta.mockRejectedValue(new Error("RPC down"));
    readProtocolSolvency.mockRejectedValue(new Error("RPC down"));

    const result = await loadHomeInitialData(100);

    expect(result).toEqual({ initialMetrics: null, initialSolvency: null });
  });
});
