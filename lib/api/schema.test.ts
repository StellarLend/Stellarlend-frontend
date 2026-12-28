// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  ApiErrorBodySchema,
  ApiErrorCodeSchema,
  DecimalStringSchema,
  ERROR_CACHE_CONTROL,
  MARKETS_CACHE_CONTROL,
  POSITION_CACHE_CONTROL,
  PositionResponseSchema,
  PROTOCOL_CACHE_CONTROL,
  ProtocolResponseSchema,
  type PositionResponse,
  type ProtocolResponse,
} from "./schema";

const protocolResponse: ProtocolResponse = {
  totalSupply: "1234567890123456789012345678901234567890",
  totalBorrow: "25",
  utilizationBps: "2",
  ledger: 123,
  fetchedAt: "2026-01-02T03:04:05.000Z",
};

const positionResponse: PositionResponse = {
  address: "GABC",
  collateral: "1000",
  debt: "125",
  healthFactor: "80000",
  fetchedAt: "2026-01-02T03:04:05.000Z",
};

describe("DecimalStringSchema", () => {
  it.each(["0", "-12", "1234567890123456789012345678901234567890"])(
    "accepts the integer string %s",
    (value) => {
      expect(DecimalStringSchema.safeParse(value).success).toBe(true);
    },
  );

  it.each(["1.5", "1e5", " 1", ""])("rejects %j", (value) => {
    const result = DecimalStringSchema.safeParse(value);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].path).toEqual([]);
    }
  });
});

describe("ApiErrorCodeSchema and ApiErrorBodySchema", () => {
  it("accepts a known code and valid error body", () => {
    expect(ApiErrorCodeSchema.safeParse("INTERNAL_ERROR").success).toBe(true);
    expect(
      ApiErrorBodySchema.safeParse({
        error: {
          code: "INTERNAL_ERROR",
          message: "Request failed",
          requestId: "req-123",
        },
      }).success,
    ).toBe(true);
  });

  it("rejects an unknown error code at its field path", () => {
    const result = ApiErrorBodySchema.safeParse({
      error: { code: "UNKNOWN_ERROR", message: "Request failed" },
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].path).toEqual(["error", "code"]);
    }
  });
});

describe("ProtocolResponseSchema", () => {
  it("accepts a valid response", () => {
    expect(ProtocolResponseSchema.safeParse(protocolResponse).success).toBe(true);
  });

  it("rejects a missing field", () => {
    const { totalSupply: _totalSupply, ...response } = protocolResponse;
    const result = ProtocolResponseSchema.safeParse(response);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].path).toEqual(["totalSupply"]);
    }
  });

  it("rejects a numeric amount", () => {
    const result = ProtocolResponseSchema.safeParse({
      ...protocolResponse,
      totalSupply: 123,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].path).toEqual(["totalSupply"]);
    }
  });
});

describe("PositionResponseSchema", () => {
  it("accepts a valid response", () => {
    expect(PositionResponseSchema.safeParse(positionResponse).success).toBe(true);
  });

  it("rejects a missing field", () => {
    const { debt: _debt, ...response } = positionResponse;
    const result = PositionResponseSchema.safeParse(response);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].path).toEqual(["debt"]);
    }
  });

  it("rejects a numeric amount", () => {
    const result = PositionResponseSchema.safeParse({
      ...positionResponse,
      collateral: 1000,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].path).toEqual(["collateral"]);
    }
  });
});

describe("cache-control constants", () => {
  it("uses shared-cache directives for successful API responses", () => {
    expect(PROTOCOL_CACHE_CONTROL).toContain("s-maxage");
    expect(POSITION_CACHE_CONTROL).toContain("s-maxage");
    expect(MARKETS_CACHE_CONTROL).toContain("s-maxage");
  });

  it("disables caching for error responses", () => {
    expect(ERROR_CACHE_CONTROL).toContain("no-store");
  });
});
