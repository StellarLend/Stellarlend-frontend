// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import {
  ApiClientError,
  fetchMarkets,
  fetchPosition,
  fetchProtocol,
} from "./client";
import {
  ApiErrorBodySchema,
  DecimalStringSchema,
  MarketsResponseSchema,
  PositionResponseSchema,
  ProtocolResponseSchema,
} from "./schema";

const VALID_ADDRESS =
  "GA5WUJ54Z23KILLCUOUNAKTPBVZWKMQVO4O6EQ5GHLAERIMLLHNCSKYH";
const VALID_PROTOCOL_PAYLOAD = {
  totalSupply: "100000000000000000000",
  totalBorrow: "40000000000000000000",
  utilizationBps: "4000",
  ledger: 123456,
  fetchedAt: "2026-10-19T12:00:00.000Z",
};
const VALID_POSITION_PAYLOAD = {
  address: VALID_ADDRESS,
  collateral: "2000",
  debt: "500",
  healthFactor: "8000",
  fetchedAt: "2026-10-19T12:00:00.000Z",
};
const README_MARKETS_PAYLOAD = {
  markets: [
    {
      symbol: "XLM",
      name: "Stellar Lumens",
      supplyApy: 3.4,
      borrowApy: 6.1,
      utilizationBps: "4440",
      supplyCap: "0",
      borrowCap: "0",
      oraclePrice: "1200000",
      ltvBps: 7000,
      liqThresholdBps: 8000,
      active: true,
    },
  ],
  fetchedAt: "2026-10-19T12:00:00.000Z",
};

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("API zod schemas", () => {
  it("validates decimal integer strings and rejects non-decimal values", () => {
    expect(DecimalStringSchema.parse("0")).toBe("0");
    expect(DecimalStringSchema.parse("18446744073709551617")).toBe(
      "18446744073709551617",
    );
    expect(DecimalStringSchema.parse("-42")).toBe("-42");

    expect(() => DecimalStringSchema.parse("12.34")).toThrow();
    expect(() => DecimalStringSchema.parse("abc")).toThrow();
    expect(() => DecimalStringSchema.parse("")).toThrow();
    expect(() => DecimalStringSchema.parse(" 100 ")).toThrow();
  });

  it("parses valid protocol, position, and error envelopes", () => {
    expect(ProtocolResponseSchema.parse(VALID_PROTOCOL_PAYLOAD)).toEqual(
      VALID_PROTOCOL_PAYLOAD,
    );
    expect(PositionResponseSchema.parse(VALID_POSITION_PAYLOAD)).toEqual(
      VALID_POSITION_PAYLOAD,
    );
    expect(
      ApiErrorBodySchema.parse({
        error: { code: "UPSTREAM_RPC_ERROR", message: "RPC failed" },
      }),
    ).toEqual({
      error: { code: "UPSTREAM_RPC_ERROR", message: "RPC failed" },
    });
  });

  it("parses the documented markets README example", () => {
    expect(MarketsResponseSchema.parse(README_MARKETS_PAYLOAD)).toEqual(
      README_MARKETS_PAYLOAD,
    );
  });

  it("rejects markets payloads with numeric cap fields", () => {
    const malformed = {
      ...README_MARKETS_PAYLOAD,
      markets: [
        { ...README_MARKETS_PAYLOAD.markets[0], supplyCap: 0 },
      ],
    };

    expect(() => MarketsResponseSchema.parse(malformed)).toThrow();
  });
});

describe("API client", () => {
  it("fetches and parses protocol metrics", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(mockJsonResponse(VALID_PROTOCOL_PAYLOAD));

    const result = await fetchProtocol({ fetchImpl });

    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/v1/protocol",
      expect.objectContaining({ method: "GET" }),
    );
    expect(result).toEqual(VALID_PROTOCOL_PAYLOAD);
  });

  it("fetches and parses a user position", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(mockJsonResponse(VALID_POSITION_PAYLOAD));

    const result = await fetchPosition(VALID_ADDRESS, { fetchImpl });

    expect(fetchImpl).toHaveBeenCalledWith(
      `/api/v1/positions/${VALID_ADDRESS}`,
      expect.objectContaining({ method: "GET" }),
    );
    expect(result).toEqual(VALID_POSITION_PAYLOAD);
  });

  it("fetches and parses markets", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(mockJsonResponse(README_MARKETS_PAYLOAD));

    const result = await fetchMarkets({ fetchImpl });

    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/v1/markets",
      expect.objectContaining({ method: "GET" }),
    );
    expect(result).toEqual(README_MARKETS_PAYLOAD);
  });

  it("throws ApiClientError with INVALID_RESPONSE when a markets payload has numeric supplyCap", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      mockJsonResponse({
        ...README_MARKETS_PAYLOAD,
        markets: [
          { ...README_MARKETS_PAYLOAD.markets[0], supplyCap: 0 },
        ],
      }),
    );

    await expect(fetchMarkets({ fetchImpl })).rejects.toMatchObject({
      name: "ApiClientError",
      code: "INVALID_RESPONSE",
      status: 200,
    });
  });

  it("throws ApiClientError with INVALID_RESPONSE when a required field is missing", async () => {
    const { totalBorrow: _omitted, ...missingField } = VALID_PROTOCOL_PAYLOAD;
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(mockJsonResponse(missingField));

    await expect(fetchProtocol({ fetchImpl })).rejects.toMatchObject({
      name: "ApiClientError",
      code: "INVALID_RESPONSE",
      status: 200,
    });
  });

  it("throws ApiClientError with INVALID_RESPONSE when a bigint-as-string field is malformed", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      mockJsonResponse({
        ...VALID_POSITION_PAYLOAD,
        collateral: "12.5",
      }),
    );

    const err = await fetchPosition(VALID_ADDRESS, { fetchImpl }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiClientError);
    expect((err as ApiClientError).code).toBe("INVALID_RESPONSE");
  });

  it("surfaces structured API error codes on non-2xx responses", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      mockJsonResponse(
        {
          error: {
            code: "UPSTREAM_RPC_ERROR",
            message: "Failed to read from Soroban RPC",
          },
        },
        502,
      ),
    );

    await expect(fetchProtocol({ fetchImpl })).rejects.toMatchObject({
      name: "ApiClientError",
      code: "UPSTREAM_RPC_ERROR",
      message: "Failed to read from Soroban RPC",
      status: 502,
    });
  });

  it("parses Retry-After delta-seconds on 429 responses", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { code: "RATE_LIMITED", message: "Too many requests" },
        }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": "5",
          },
        },
      ),
    );

    const err = await fetchProtocol({ fetchImpl }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect((err as ApiClientError).code).toBe("RATE_LIMITED");
    expect((err as ApiClientError).retryAfterSec).toBe(5);
  });

  it("parses Retry-After HTTP-date on 429 responses", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-23T00:00:00.000Z"));
    try {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: { code: "RATE_LIMITED", message: "Too many requests" },
          }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": "Wed, 23 Dec 2026 00:00:12 GMT",
            },
          },
        ),
      );

      const err = await fetchProtocol({ fetchImpl }).catch((e: unknown) => e);
      expect((err as ApiClientError).retryAfterSec).toBe(12);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves retryAfterSec undefined for invalid Retry-After and non-429 errors", async () => {
    const invalid = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: { code: "RATE_LIMITED", message: "slow down" } }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "soon" },
      }),
    );
    const invalidErr = await fetchProtocol({ fetchImpl: invalid }).catch((e: unknown) => e);
    expect((invalidErr as ApiClientError).retryAfterSec).toBeUndefined();

    const non429 = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: { code: "UPSTREAM_RPC_ERROR", message: "fail" } }), {
        status: 502,
        headers: { "Content-Type": "application/json", "Retry-After": "5" },
      }),
    );
    const non429Err = await fetchProtocol({ fetchImpl: non429 }).catch((e: unknown) => e);
    expect((non429Err as ApiClientError).retryAfterSec).toBeUndefined();
  });

  it("throws ApiClientError with TIMEOUT when the request exceeds timeoutMs", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    await expect(
      fetchProtocol({ fetchImpl, timeoutMs: 15 }),
    ).rejects.toMatchObject({
      name: "ApiClientError",
      code: "TIMEOUT",
    });
  });

  it("throws ApiClientError with NETWORK_ERROR when fetch rejects", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(fetchProtocol({ fetchImpl })).rejects.toMatchObject({
      name: "ApiClientError",
      code: "NETWORK_ERROR",
    });
  });
});
