// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rpc } from "@stellar/stellar-sdk";
import packageJson from "@/package.json";
import { resetApiCaches } from "./cache";
import { ContractNotConfiguredError, UpstreamRpcError } from "./errors";
import { resetApiRateLimiter } from "./rate-limit";
import type {
  MarketsSnapshot,
  PositionSummary,
  ProtocolMetrics,
} from "./lending";
import {
  ApiErrorBodySchema,
  HealthResponseSchema,
  MarketsResponseSchema,
  PositionResponseSchema,
  ProtocolResponseSchema,
} from "./schema";

const mocks = vi.hoisted(() => ({
  fetchProtocolMetrics: vi.fn(),
  fetchPosition: vi.fn(),
  fetchMarkets: vi.fn(),
}));

vi.mock("@/lib/api/lending", () => ({
  fetchProtocolMetrics: mocks.fetchProtocolMetrics,
  fetchPosition: mocks.fetchPosition,
  fetchMarkets: mocks.fetchMarkets,
}));

import { GET as getProtocol } from "@/app/api/v1/protocol/route";
import { GET as getPosition } from "@/app/api/v1/positions/[address]/route";
import { GET as getMarkets } from "@/app/api/v1/markets/route";
import { GET as getHealth } from "@/app/api/v1/health/route";

const VALID_ADDRESS =
  "GA5WUJ54Z23KILLCUOUNAKTPBVZWKMQVO4O6EQ5GHLAERIMLLHNCSKYH";
const FIXED_FETCHED_AT = "2026-10-19T12:00:00.000Z";

function protocolRequest(ip = "203.0.113.10"): Request {
  return new Request("http://localhost/api/v1/protocol", {
    headers: { "x-forwarded-for": ip },
  });
}

function positionRequest(
  address: string,
  ip = "203.0.113.11",
): Request {
  return new Request(`http://localhost/api/v1/positions/${address}`, {
    headers: { "x-forwarded-for": ip },
  });
}

function marketsRequest(ip = "203.0.113.20"): Request {
  return new Request("http://localhost/api/v1/markets", {
    headers: { "x-forwarded-for": ip },
  });
}

function healthRequest(
  query = "",
  headers: Record<string, string> = { "x-forwarded-for": "203.0.113.30" },
): Request {
  return new Request(`http://localhost/api/v1/health${query}`, { headers });
}

function positionContext(address: string) {
  return { params: Promise.resolve({ address }) };
}

function protocolMetrics(
  overrides: Partial<ProtocolMetrics> = {},
): ProtocolMetrics {
  return {
    totalSupply: 1_000n,
    totalBorrow: 400n,
    utilizationBps: 4_000n,
    ledger: 123,
    fetchedAt: FIXED_FETCHED_AT,
    ...overrides,
  };
}

function positionSummary(
  overrides: Partial<PositionSummary> = {},
): PositionSummary {
  return {
    collateral: 2_000n,
    debt: 500n,
    healthFactor: 8_000n,
    fetchedAt: FIXED_FETCHED_AT,
    ...overrides,
  };
}

function marketsSnapshot(
  overrides: Partial<MarketsSnapshot> = {},
): MarketsSnapshot {
  return {
    markets: [
      {
        symbol: "XLM",
        name: "Stellar Lumens",
        supplyApy: 3.4,
        borrowApy: 6.1,
        utilizationBps: 4_440n,
        supplyCap: 2n ** 54n + 1n,
        borrowCap: 2n ** 53n + 7n,
        oraclePrice: 1_200_000n,
        ltvBps: 7_000,
        liqThresholdBps: 8_000,
        active: true,
      },
    ],
    fetchedAt: FIXED_FETCHED_AT,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetApiCaches();
  resetApiRateLimiter();
  mocks.fetchProtocolMetrics.mockResolvedValue(protocolMetrics());
  mocks.fetchPosition.mockResolvedValue(positionSummary());
  mocks.fetchMarkets.mockResolvedValue(marketsSnapshot());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("GET /api/v1/protocol", () => {
  it("returns the documented shape with string-encoded i128 values", async () => {
    const response = await getProtocol(protocolRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("s-maxage=15");
    expect(response.headers.get("Cache-Control")).toContain(
      "stale-while-revalidate=60",
    );
    expect(response.headers.get("X-Cache")).toBeNull();
    const parsed = ProtocolResponseSchema.parse(await response.json());
    expect(parsed).toEqual({
      totalSupply: "1000",
      totalBorrow: "400",
      utilizationBps: "4000",
      ledger: 123,
      fetchedAt: FIXED_FETCHED_AT,
    });
  });

  it("serialises values above 2^53 without precision loss", async () => {
    const totalSupply = 2n ** 54n + 1n;
    const totalBorrow = 2n ** 60n + 3n;
    const utilizationBps = 2n ** 53n + 7n;

    mocks.fetchProtocolMetrics.mockResolvedValueOnce(
      protocolMetrics({ totalSupply, totalBorrow, utilizationBps }),
    );

    const body = ProtocolResponseSchema.parse(
      await (await getProtocol(protocolRequest())).json(),
    );

    expect(body.totalSupply).toBe(totalSupply.toString());
    expect(body.totalBorrow).toBe(totalBorrow.toString());
    expect(body.utilizationBps).toBe(utilizationBps.toString());
  });

  it("collapses 100 concurrent requests into one upstream read", async () => {
    let resolveMetrics!: (value: ProtocolMetrics) => void;
    mocks.fetchProtocolMetrics.mockReturnValueOnce(
      new Promise<ProtocolMetrics>((resolve) => {
        resolveMetrics = resolve;
      }),
    );

    const requests = Array.from({ length: 100 }, (_, index) =>
      getProtocol(protocolRequest(`10.0.0.${index + 1}`)),
    );

    await Promise.resolve();
    expect(mocks.fetchProtocolMetrics).toHaveBeenCalledTimes(1);

    resolveMetrics(protocolMetrics());
    const responses = await Promise.all(requests);

    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect(mocks.fetchProtocolMetrics).toHaveBeenCalledTimes(1);
  });

  it("serves a cached value within the TTL", async () => {
    await getProtocol(protocolRequest("203.0.113.12"));
    await getProtocol(protocolRequest("203.0.113.13"));

    expect(mocks.fetchProtocolMetrics).toHaveBeenCalledTimes(1);
  });

  it("returns 502 when the upstream RPC fails", async () => {
    mocks.fetchProtocolMetrics.mockRejectedValueOnce(
      new UpstreamRpcError("simulation failed"),
    );

    const response = await getProtocol(protocolRequest("203.0.113.14"));

    expect(response.status).toBe(502);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = ApiErrorBodySchema.parse(await response.json());
    expect(body).toEqual({
      error: {
        code: "UPSTREAM_RPC_ERROR",
        message: "Failed to read from Soroban RPC",
        requestId: expect.any(String),
      },
    });
  });

  it("serves stale protocol data with an explicit cache header after refresh failure", async () => {
    await getProtocol(protocolRequest("203.0.113.26"));
    mocks.fetchProtocolMetrics.mockRejectedValueOnce(
      new UpstreamRpcError("temporary failure"),
    );

    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 16_000);
    const response = await getProtocol(protocolRequest("203.0.113.27"));

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Cache")).toBe("stale");
    expect(ProtocolResponseSchema.parse(await response.json())).toEqual({
      totalSupply: "1000",
      totalBorrow: "400",
      utilizationBps: "4000",
      ledger: 123,
      fetchedAt: FIXED_FETCHED_AT,
    });
  });

  it("returns 429 with Retry-After after the rate limit is exhausted", async () => {
    const ip = "203.0.113.16";
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    for (let index = 0; index < 120; index += 1) {
      const response = await getProtocol(protocolRequest(ip));
      expect(response.status).toBe(200);
    }

    const blocked = await getProtocol(protocolRequest(ip));

    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Cache-Control")).toBe("no-store");
    expect(blocked.headers.get("Retry-After")).toBe("1");
    const body = ApiErrorBodySchema.parse(await blocked.json());
    expect(body).toEqual({
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests",
        requestId: expect.any(String),
      },
    });
  });
});

describe("GET /api/v1/positions/[address]", () => {
  it("returns a position with string-encoded i128 values", async () => {
    const response = await getPosition(
      positionRequest(VALID_ADDRESS),
      positionContext(VALID_ADDRESS),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("s-maxage=10");
    const body = PositionResponseSchema.parse(await response.json());
    expect(body).toEqual({
      address: VALID_ADDRESS,
      collateral: "2000",
      debt: "500",
      healthFactor: "8000",
      fetchedAt: FIXED_FETCHED_AT,
    });
  });

  it("returns 400 for an invalid Stellar address", async () => {
    const response = await getPosition(
      positionRequest("not-an-address"),
      positionContext("not-an-address"),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = ApiErrorBodySchema.parse(await response.json());
    expect(body).toEqual({
      error: {
        code: "INVALID_ADDRESS",
        message: "Invalid Stellar address",
        requestId: expect.any(String),
      },
    });
    expect(mocks.fetchPosition).not.toHaveBeenCalled();
  });

  it("returns 503 when the lending contract is not configured", async () => {
    mocks.fetchPosition.mockRejectedValueOnce(
      new ContractNotConfiguredError(),
    );

    const response = await getPosition(
      positionRequest(VALID_ADDRESS, "203.0.113.15"),
      positionContext(VALID_ADDRESS),
    );

    expect(response.status).toBe(503);
    const body = ApiErrorBodySchema.parse(await response.json());
    expect(body).toEqual({
      error: {
        code: "CONTRACT_NOT_CONFIGURED",
        message: "Lending contract is not configured",
        requestId: expect.any(String),
      },
    });
  });
});

describe("GET /api/v1/markets", () => {
  it("markets route returns string-encoded bigints", async () => {
    const response = await getMarkets(marketsRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("s-maxage=15");
    expect(response.headers.get("Cache-Control")).toContain(
      "stale-while-revalidate=60",
    );
    const body = MarketsResponseSchema.parse(await response.json());
    expect(body).toEqual({
      markets: [
        {
          symbol: "XLM",
          name: "Stellar Lumens",
          supplyApy: 3.4,
          borrowApy: 6.1,
          utilizationBps: "4440",
          supplyCap: (2n ** 54n + 1n).toString(),
          borrowCap: (2n ** 53n + 7n).toString(),
          oraclePrice: "1200000",
          ltvBps: 7_000,
          liqThresholdBps: 8_000,
          active: true,
        },
      ],
      fetchedAt: FIXED_FETCHED_AT,
    });
  });

  it("markets route returns 502 UPSTREAM_ERROR when the response body fails schema validation", async () => {
    mocks.fetchMarkets.mockResolvedValueOnce({
      ...marketsSnapshot(),
      fetchedAt: "not-a-timestamp",
    });

    const response = await getMarkets(marketsRequest("203.0.113.28"));

    expect(response.status).toBe(502);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = ApiErrorBodySchema.parse(await response.json());
    expect(body.error.code).toBe("UPSTREAM_ERROR");
  });

  it("markets route collapses concurrent requests into one upstream read", async () => {
    let resolveMarkets!: (value: MarketsSnapshot) => void;
    mocks.fetchMarkets.mockReturnValueOnce(
      new Promise<MarketsSnapshot>((resolve) => {
        resolveMarkets = resolve;
      }),
    );

    const requests = Array.from({ length: 50 }, (_, index) =>
      getMarkets(marketsRequest(`10.0.1.${index + 1}`)),
    );

    await Promise.resolve();
    expect(mocks.fetchMarkets).toHaveBeenCalledTimes(1);

    resolveMarkets(marketsSnapshot());
    const responses = await Promise.all(requests);

    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect(mocks.fetchMarkets).toHaveBeenCalledTimes(1);
  });

  it("markets route serves cached value within TTL", async () => {
    await getMarkets(marketsRequest("203.0.113.21"));
    await getMarkets(marketsRequest("203.0.113.22"));

    expect(mocks.fetchMarkets).toHaveBeenCalledTimes(1);
  });

  it("markets route 429s after bucket exhausted", async () => {
    const ip = "203.0.113.23";
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    for (let index = 0; index < 120; index += 1) {
      const response = await getMarkets(marketsRequest(ip));
      expect(response.status).toBe(200);
    }

    const blocked = await getMarkets(marketsRequest(ip));

    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Cache-Control")).toBe("no-store");
    expect(blocked.headers.get("Retry-After")).toBe("1");
    await expect(blocked.json()).resolves.toEqual({
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests",
        requestId: expect.any(String),
      },
    });
  });

  it("markets route maps upstream failure to 502", async () => {
    mocks.fetchMarkets.mockRejectedValueOnce(
      new UpstreamRpcError("simulation failed"),
    );

    const response = await getMarkets(marketsRequest("203.0.113.24"));

    expect(response.status).toBe(502);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "UPSTREAM_RPC_ERROR",
        message: "Failed to read from Soroban RPC",
        requestId: expect.any(String),
      },
    });
  });

  it("markets route returns 503 when the lending contract is not configured", async () => {
    mocks.fetchMarkets.mockRejectedValueOnce(new ContractNotConfiguredError());

    const response = await getMarkets(marketsRequest("203.0.113.25"));

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "CONTRACT_NOT_CONFIGURED",
        message: "Lending contract is not configured",
        requestId: expect.any(String),
      },
    });
  });

  it("304 still counts against rate limit", async () => {
    mocks.fetchProtocolMetrics.mockResolvedValue(protocolMetrics());
    const ip = "203.0.113.99";
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);

    const initial = await getProtocol(protocolRequest(ip));
    expect(initial.status).toBe(200);
    const etag = initial.headers.get("ETag");
    expect(etag).toBeTruthy();

    const conditionalReq = new Request("http://localhost/api/v1/protocol", {
      headers: {
        "x-forwarded-for": ip,
        "if-none-match": etag!,
      },
    });

    // Exhaust remaining tokens in bucket (120 req/min limit)
    let checkedHeaders = false;
    for (let i = 0; i < 120; i++) {
      const res = await getProtocol(conditionalReq);
      if (res.status === 429) break;
      expect(res.status).toBe(304);
      if (!checkedHeaders) {
        expect(res.headers.get("X-RateLimit-Limit")).toBe("120");
        expect(res.headers.get("X-RateLimit-Remaining")).toBe("118");
        expect(res.headers.get("X-RateLimit-Reset")).toBeTruthy();
        checkedHeaders = true;
      }
    }
    expect(checkedHeaders).toBe(true);

    const blocked = await getProtocol(conditionalReq);
    expect(blocked.status).toBe(429);
  });
});

describe("X-RateLimit headers", () => {
  it("reports the limit and decrements remaining across requests", async () => {
    const ip = "203.0.113.40";
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);

    await getProtocol(protocolRequest(ip));
    await getProtocol(protocolRequest(ip));
    const third = await getProtocol(protocolRequest(ip));

    expect(third.headers.get("X-RateLimit-Limit")).toBe("120");
    expect(third.headers.get("X-RateLimit-Remaining")).toBe("117");
    expect(third.headers.get("X-RateLimit-Reset")).toBe("2");
  });

  it("includes headers on a 304 conditional response", async () => {
    const ip = "203.0.113.41";
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    const initial = await getProtocol(protocolRequest(ip));
    const etag = initial.headers.get("ETag");
    expect(etag).toBeTruthy();
    expect(initial.headers.get("X-RateLimit-Limit")).toBe("120");
    expect(initial.headers.get("X-RateLimit-Remaining")).toBe("119");

    const conditional = new Request("http://localhost/api/v1/protocol", {
      headers: { "x-forwarded-for": ip, "if-none-match": etag! },
    });
    const notModified = await getProtocol(conditional);

    expect(notModified.status).toBe(304);
    expect(notModified.headers.get("X-RateLimit-Limit")).toBe("120");
    expect(notModified.headers.get("X-RateLimit-Remaining")).toBe("118");
    expect(notModified.headers.get("X-RateLimit-Reset")).toBeTruthy();
  });

  it("includes headers on 4xx and 5xx responses", async () => {
    const invalid = await getPosition(
      positionRequest("not-an-address", "203.0.113.42"),
      positionContext("not-an-address"),
    );
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get("X-RateLimit-Limit")).toBe("120");
    expect(invalid.headers.get("X-RateLimit-Remaining")).toBe("119");

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.fetchMarkets.mockRejectedValueOnce(
      new UpstreamRpcError("simulation failed"),
    );
    const failed = await getMarkets(marketsRequest("203.0.113.43"));
    expect(failed.status).toBe(502);
    expect(failed.headers.get("X-RateLimit-Limit")).toBe("120");
    expect(failed.headers.get("X-RateLimit-Remaining")).toBe("119");
    consoleSpy.mockRestore();
  });

  it("reports the lower limit for the unknown-IP bucket", async () => {
    const response = await getMarkets(
      new Request("http://localhost/api/v1/markets"),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-RateLimit-Limit")).toBe("30");
    expect(response.headers.get("X-RateLimit-Remaining")).toBe("29");
  });
});

describe("GET /api/v1/health", () => {
  it("returns shallow liveness without calling RPC", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "");
    const rpcSpy = vi.spyOn(rpc.Server.prototype, "getLatestLedger");

    const response = await getHealth(healthRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("x-request-id")).toBeTruthy();
    expect(rpcSpy).not.toHaveBeenCalled();
    const body = HealthResponseSchema.parse(await response.json());
    expect(body).toEqual({
      status: "ok",
      version: packageJson.version,
      checks: {
        config: { ok: true },
        rpc: { ok: true },
      },
    });
  });

  it("uses VERCEL_GIT_COMMIT_SHA as version when present", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "abc1234");

    const response = await getHealth(healthRequest());
    const body = HealthResponseSchema.parse(await response.json());

    expect(body.version).toBe("abc1234");
  });

  it("returns 200 with the latest ledger in deep mode", async () => {
    const rpcSpy = vi
      .spyOn(rpc.Server.prototype, "getLatestLedger")
      .mockResolvedValue({
        id: "ledger-id",
        protocolVersion: "20",
        sequence: 123,
      } as unknown as rpc.Api.GetLatestLedgerResponse);

    const response = await getHealth(healthRequest("?deep=1"));

    expect(rpcSpy).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-RateLimit-Limit")).toBe("120");
    expect(response.headers.get("X-RateLimit-Remaining")).toBe("119");
    const body = HealthResponseSchema.parse(await response.json());
    expect(body.status).toBe("ok");
    expect(body.checks.rpc).toEqual({ ok: true, latestLedger: 123 });
  });

  it("returns 503 with the error class and no stack when deep RPC fails", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockRejectedValueOnce(
      new Error("rpc down"),
    );

    const response = await getHealth(healthRequest("?deep=1"));

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("x-request-id")).toBeTruthy();
    const body = HealthResponseSchema.parse(await response.json());
    expect(body.status).toBe("degraded");
    expect(body.checks.rpc).toEqual({ ok: false, error: "Error" });
    expect(JSON.stringify(body)).not.toContain("stack");
    expect(JSON.stringify(body)).not.toContain("rpc down");
    consoleSpy.mockRestore();
  });

  it("returns 503 when the deep RPC probe times out", async () => {
    vi.useFakeTimers();
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockReturnValueOnce(
        new Promise(() => {}),
      );

      const pending = getHealth(healthRequest("?deep=1"));
      await vi.advanceTimersByTimeAsync(2000);
      const response = await pending;

      expect(response.status).toBe(503);
      const body = HealthResponseSchema.parse(await response.json());
      expect(body.checks.rpc).toEqual({ ok: false, error: "TimeoutError" });
    } finally {
      consoleSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("rate-limits deep mode but not shallow mode", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
      id: "ledger-id",
      protocolVersion: "20",
      sequence: 123,
    } as unknown as rpc.Api.GetLatestLedgerResponse);

    for (let index = 0; index < 30; index += 1) {
      const response = await getHealth(healthRequest("?deep=1", {}));
      expect(response.status).toBe(200);
    }

    const blocked = await getHealth(healthRequest("?deep=1", {}));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("X-RateLimit-Limit")).toBe("30");
    expect(blocked.headers.get("X-RateLimit-Remaining")).toBe("0");
    expect(blocked.headers.get("Retry-After")).toBeTruthy();

    const shallow = await getHealth(healthRequest("", {}));
    expect(shallow.status).toBe(200);
    expect(shallow.headers.get("Cache-Control")).toBe("no-store");
  });
});
