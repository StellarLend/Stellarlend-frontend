import { describe, expect, it, vi, beforeEach } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  CROSS_ASSET_USD_DECIMALS,
  CROSS_ASSET_USD_SCALE,
  decodeBorrowCapacity,
  decodeCrossHealthFactor,
  decodeCrossPositionSummary,
  readBorrowCapacity,
  readCrossHealthFactor,
  readCrossPosition,
  readCrossPositionSummary,
  usdBaseUnitsToNumber,
} from "./cross-asset";
import * as sorobanRead from "./soroban-read";

vi.mock("./soroban-read", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./soroban-read")>();
  return {
    ...actual,
    simulateRead: vi.fn(),
  };
});

const mockSimulateRead = vi.mocked(sorobanRead.simulateRead);
const TEST_CONTRACT_ID =
  "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
const TEST_USER = Keypair.random().publicKey();

beforeEach(() => {
  mockSimulateRead.mockReset();
});

describe("decodeCrossPositionSummary", () => {
  it("decodes a native map/object with bigint fields", () => {
    const result = decodeCrossPositionSummary({
      total_collateral_usd: 1000n,
      total_debt_usd: 400n,
      health_factor: 20000n,
    });

    expect(result).toEqual({
      totalCollateralUsd: 1000n,
      totalDebtUsd: 400n,
      healthFactor: 20000n,
    });
  });

  it("decodes a JS Map returned by Soroban native decoding", () => {
    const nativeMap = new Map<string, bigint>([
      ["total_collateral_usd", 500_0000000n],
      ["total_debt_usd", 200_0000000n],
      ["health_factor", 25000n],
    ]);

    expect(decodeCrossPositionSummary(nativeMap)).toEqual({
      totalCollateralUsd: 500_0000000n,
      totalDebtUsd: 200_0000000n,
      healthFactor: 25000n,
    });
  });

  it("throws a TypeError naming the missing field on malformed maps", () => {
    expect(() =>
      decodeCrossPositionSummary({
        total_debt_usd: 400n,
        health_factor: 20000n,
      }),
    ).toThrowError(TypeError);
    expect(() =>
      decodeCrossPositionSummary({
        total_debt_usd: 400n,
        health_factor: 20000n,
      }),
    ).toThrow(/total_collateral_usd/);

    expect(() =>
      decodeCrossPositionSummary({
        total_collateral_usd: 1000n,
        health_factor: 20000n,
      }),
    ).toThrow(/total_debt_usd/);

    expect(() =>
      decodeCrossPositionSummary({
        total_collateral_usd: 1000n,
        total_debt_usd: 400n,
      }),
    ).toThrow(/health_factor/);
  });

  it("throws a TypeError naming the field when a value has an invalid type", () => {
    expect(() =>
      decodeCrossPositionSummary({
        total_collateral_usd: 1000n,
        total_debt_usd: "not-a-bigint",
        health_factor: 20000n,
      }),
    ).toThrowError(TypeError);
    expect(() =>
      decodeCrossPositionSummary({
        total_collateral_usd: 1000n,
        total_debt_usd: "not-a-bigint",
        health_factor: 20000n,
      }),
    ).toThrow(/total_debt_usd/);
  });

  it("throws a TypeError when given null, primitive, or array", () => {
    expect(() => decodeCrossPositionSummary(null)).toThrowError(TypeError);
    expect(() => decodeCrossPositionSummary("bad")).toThrowError(TypeError);
    expect(() => decodeCrossPositionSummary([])).toThrowError(TypeError);
  });
});

describe("decodeBorrowCapacity & decodeCrossHealthFactor", () => {
  it("decodes valid bigint, integer, and integer string values", () => {
    expect(decodeBorrowCapacity(150_0000000n)).toBe(150_0000000n);
    expect(decodeBorrowCapacity(500)).toBe(500n);
    expect(decodeBorrowCapacity("9000")).toBe(9000n);
    expect(decodeCrossHealthFactor(20000n)).toBe(20000n);
  });

  it("throws TypeError on invalid values", () => {
    expect(() => decodeBorrowCapacity(null)).toThrowError(TypeError);
    expect(() => decodeBorrowCapacity(12.34)).toThrowError(TypeError);
    expect(() => decodeCrossHealthFactor("abc")).toThrowError(TypeError);
  });
});

describe("usdBaseUnitsToNumber", () => {
  it("converts contract USD scale (10^7) to display number", () => {
    expect(CROSS_ASSET_USD_DECIMALS).toBe(7);
    expect(CROSS_ASSET_USD_SCALE).toBe(10_000_000n);
    expect(usdBaseUnitsToNumber(1_250_5000000n)).toBeCloseTo(1250.5, 6);
    expect(usdBaseUnitsToNumber(0n)).toBe(0);
  });
});

describe("on-chain readers", () => {
  it("readCrossPositionSummary calls simulateRead with get_cross_position_summary", async () => {
    mockSimulateRead.mockResolvedValueOnce({
      native: {
        total_collateral_usd: 1_000_0000000n,
        total_debt_usd: 400_0000000n,
        health_factor: 20000n,
      },
      scVal: {} as never,
      latestLedger: 123,
    });

    const summary = await readCrossPositionSummary(TEST_USER, {
      contractId: TEST_CONTRACT_ID,
    });

    expect(mockSimulateRead).toHaveBeenCalledWith(
      expect.objectContaining({
        contractId: TEST_CONTRACT_ID,
        method: "get_cross_position_summary",
      }),
    );
    expect(summary).toEqual({
      totalCollateralUsd: 1_000_0000000n,
      totalDebtUsd: 400_0000000n,
      healthFactor: 20000n,
    });
  });

  it("readBorrowCapacity calls simulateRead with get_borrow_capacity", async () => {
    mockSimulateRead.mockResolvedValueOnce({
      native: 350_0000000n,
      scVal: {} as never,
      latestLedger: 123,
    });

    const capacity = await readBorrowCapacity(TEST_USER, {
      contractId: TEST_CONTRACT_ID,
    });

    expect(mockSimulateRead).toHaveBeenCalledWith(
      expect.objectContaining({
        contractId: TEST_CONTRACT_ID,
        method: "get_borrow_capacity",
      }),
    );
    expect(capacity).toBe(350_0000000n);
  });

  it("readCrossHealthFactor calls simulateRead with get_cross_health_factor", async () => {
    mockSimulateRead.mockResolvedValueOnce({
      native: 18500n,
      scVal: {} as never,
      latestLedger: 123,
    });

    const hf = await readCrossHealthFactor(TEST_USER, {
      contractId: TEST_CONTRACT_ID,
    });

    expect(mockSimulateRead).toHaveBeenCalledWith(
      expect.objectContaining({
        contractId: TEST_CONTRACT_ID,
        method: "get_cross_health_factor",
      }),
    );
    expect(hf).toBe(18500n);
  });

  it("readCrossPosition fetches summary and borrow capacity in parallel", async () => {
    mockSimulateRead
      .mockResolvedValueOnce({
        native: {
          total_collateral_usd: 1_000_0000000n,
          total_debt_usd: 400_0000000n,
          health_factor: 20000n,
        },
        scVal: {} as never,
        latestLedger: 123,
      })
      .mockResolvedValueOnce({
        native: 300_0000000n,
        scVal: {} as never,
        latestLedger: 123,
      });

    const data = await readCrossPosition(TEST_USER, {
      contractId: TEST_CONTRACT_ID,
    });

    expect(data).toEqual({
      summary: {
        totalCollateralUsd: 1_000_0000000n,
        totalDebtUsd: 400_0000000n,
        healthFactor: 20000n,
      },
      borrowCapacityUsd: 300_0000000n,
    });
  });

  it("throws when wallet address is blank or contract is unconfigured", async () => {
    await expect(
      readCrossPositionSummary("  ", { contractId: TEST_CONTRACT_ID }),
    ).rejects.toThrowError(TypeError);

    await expect(
      readCrossPositionSummary(TEST_USER, { contractId: "" }),
    ).rejects.toThrow(/not configured/i);
  });
});
