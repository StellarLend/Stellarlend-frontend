import { z } from "zod";

/**
 * Shared, versioned response contract for the read-only public API.
 *
 * All i128 values are serialised as decimal strings so consumers never lose
 * precision through JavaScript's number limits.
 */

export const DECIMAL_STRING_REGEX = /^-?\d+$/;

export const DecimalStringSchema = z
  .string()
  .regex(DECIMAL_STRING_REGEX, "Must be a base-10 integer string");

export const ApiErrorCodeSchema = z.enum([
  "INVALID_ADDRESS",
  "CONTRACT_NOT_CONFIGURED",
  "UPSTREAM_RPC_ERROR",
  "UPSTREAM_ERROR",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
  "FORBIDDEN",
  "INVALID_REQUEST",
  "PAYLOAD_TOO_LARGE",
]);

export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export const ApiErrorBodySchema = z.object({
  error: z.object({
    code: ApiErrorCodeSchema,
    message: z.string().min(1),
    requestId: z.string().optional(),
  }),
});

export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;

export const ProtocolResponseSchema = z.object({
  /** Total supplied principal, decimal string. */
  totalSupply: DecimalStringSchema,
  /** Total outstanding borrows, decimal string. */
  totalBorrow: DecimalStringSchema,
  /** Utilization in basis points, decimal string. */
  utilizationBps: DecimalStringSchema,
  /** Ledger sequence of the contract read. */
  ledger: z.number().int().nonnegative(),
  /** ISO-8601 timestamp of the upstream read that populated the cache. */
  fetchedAt: z.iso.datetime(),
});

export type ProtocolResponse = z.infer<typeof ProtocolResponseSchema>;

export const PositionResponseSchema = z.object({
  /** G-address whose position was requested. */
  address: z.string().min(1),
  /** Collateral, decimal string. */
  collateral: DecimalStringSchema,
  /** Outstanding debt, decimal string. */
  debt: DecimalStringSchema,
  /** Health factor scaled by 10_000 (contract sentinel for no debt). */
  healthFactor: DecimalStringSchema,
  /** ISO-8601 timestamp of the upstream read that populated the cache. */
  fetchedAt: z.iso.datetime(),
});

export type PositionResponse = z.infer<typeof PositionResponseSchema>;

export const HealthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  version: z.string().min(1),
  checks: z.object({
    config: z.object({
      ok: z.boolean(),
    }),
    rpc: z.object({
      ok: z.boolean(),
      latestLedger: z.number().int().nonnegative().optional(),
      error: z.string().optional(),
      /** URL of the endpoint that responded (exposed for diagnostics). */
      activeRpcUrl: z.string().optional(),
    }),
  }),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const MarketSnapshotSchema = z.object({
  /** Market ticker symbol sourced from `MARKETS` (e.g. "XLM", "USDC"). */
  symbol: z.string().min(1),
  /** Human-readable asset name. */
  name: z.string().min(1),
  /** Supply APY percentage (e.g. 3.4 for 3.4%). */
  supplyApy: z.number(),
  /** Borrow APY percentage (e.g. 6.1 for 6.1%). */
  borrowApy: z.number(),
  /** Utilization in basis points, decimal string. */
  utilizationBps: DecimalStringSchema,
  /** Supply cap in base units, decimal string ("0" if uncapped). */
  supplyCap: DecimalStringSchema,
  /** Borrow cap in base units, decimal string ("0" if uncapped). */
  borrowCap: DecimalStringSchema,
  /** Oracle price scaled to 7 decimals, decimal string. */
  oraclePrice: DecimalStringSchema,
  /** Loan-to-value ratio in basis points. */
  ltvBps: z.number(),
  /** Liquidation threshold in basis points. */
  liqThresholdBps: z.number(),
  /** Whether the market is active on-chain. */
  active: z.boolean(),
});

export type MarketSnapshot = z.infer<typeof MarketSnapshotSchema>;

export const MarketsResponseSchema = z.object({
  markets: z.array(MarketSnapshotSchema),
  /** ISO-8601 timestamp of the upstream read that populated the cache. */
  fetchedAt: z.iso.datetime(),
});

export type MarketsResponse = z.infer<typeof MarketsResponseSchema>;

export const PROTOCOL_CACHE_CONTROL =
  "public, s-maxage=15, stale-while-revalidate=60";
export const POSITION_CACHE_CONTROL =
  "public, s-maxage=10, stale-while-revalidate=30";
export const MARKETS_CACHE_CONTROL =
  "public, s-maxage=15, stale-while-revalidate=60";
export const ERROR_CACHE_CONTROL = "no-store";
