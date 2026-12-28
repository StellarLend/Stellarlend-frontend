import {
  Address,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { config } from "./config";
import { isContractId, isAccountId } from "./stellar-address";
import { MARKETS, type Market, type MarketIsolation, type MarketSources } from "./markets";
import { simulateRead } from "./soroban-read";
import { STROOP_SCALE } from "./units";

export type OnChainAssetParams = {
  asset: string;
  initialMarginRatio: number;
  liquidationThreshold: number;
  liquidationPenalty: number;
  supplyCap: bigint;
  borrowCap: bigint;
  active: boolean;
};

export type ProtocolMetrics = {
  totalDeposited: bigint;
  totalBorrowed: bigint;
  totalReserves: bigint;
};

export type LiveMarketState = {
  assetParams: Record<string, OnChainAssetParams | null>;
  globalDepositCap: bigint | null;
  globalMinBorrow: bigint | null;
  globalLiquidationThresholdBps: number | null;
  protocolMetrics: ProtocolMetrics | null;
};

/** Convert basis points (e.g. 7550) to percentage number (e.g. 75.5) without precision loss */
export function bpsToPercent(bps: number): number {
  return Math.round(bps * 100) / 10000;
}

/** Decode Soroban Option scVal (None -> null, Some(v) -> native v) */
export function decodeOption<T = unknown>(val: xdr.ScVal | undefined | null): T | null {
  if (!val) return null;
  const raw = scValToNative(val);
  if (raw === null || raw === undefined) return null;
  return raw as T;
}

/** Check if string is a valid Stellar contract or account StrKey */
export function isValidAssetAddress(addr: string | undefined | null): boolean {
  return isContractId(addr) || isAccountId(addr);
}

/**
 * Calculates remaining deposit capacity:
 * - If cap is 0n or null, it represents uncapped (returns null).
 * - Remaining cannot be negative; clamps to 0n.
 */
export function computeDepositCapRemaining(
  cap: bigint | null | undefined,
  currentTotal: bigint | null | undefined
): bigint | null {
  if (cap === null || cap === undefined || cap === BigInt(0)) {
    return null;
  }
  const current = currentTotal ?? BigInt(0);
  if (current >= cap) {
    return BigInt(0);
  }
  return cap - current;
}

/**
 * Simulates a read-only Soroban contract call using the unified simulateRead helper.
 * No signing or fees required.
 */
export async function simulateReadCall<T = unknown>(
  contractId: string,
  method: string,
  args: xdr.ScVal[] = []
): Promise<T | null> {
  if (!contractId || !isValidAssetAddress(contractId)) {
    return null;
  }
  try {
    const { native } = await simulateRead<T>({
      contractId,
      method,
      args,
      rpcUrl: config.rpc,
      passphrase: config.networkPassphrase,
    });
    return native ?? null;
  } catch {
    return null;
  }
}

/**
 * Decode a Soroban Option<IsolationConfig> native value.
 * Returns undefined for None/null/undefined or invalid configs.
 */
export function decodeIsolationConfig(raw: unknown): { ceiling: bigint } | undefined {
  if (raw === null || raw === undefined || typeof raw !== "object") {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  const rawCeiling =
    obj.debt_ceiling ?? obj.debtCeiling ?? obj.ceiling ?? obj.max_debt ?? obj.maxDebt;
  if (rawCeiling === null || rawCeiling === undefined) {
    return undefined;
  }
  try {
    const ceiling = BigInt(rawCeiling.toString());
    if (ceiling < BigInt(0)) return undefined;
    return { ceiling };
  } catch {
    return undefined;
  }
}

/**
 * Compute isolation ceiling utilisation percentage (0–100 integer).
 * Returns 0 when ceiling <= 0n.
 */
export function getIsolationUtilizationPercent(isolation: MarketIsolation): number {
  if (isolation.ceiling <= BigInt(0)) return 0;
  if (isolation.debt <= BigInt(0)) return 0;
  if (isolation.debt >= isolation.ceiling) return 100;
  return Number((isolation.debt * BigInt(100)) / isolation.ceiling);
}

/**
 * Compute remaining isolation debt capacity (ceiling - debt, clamped to 0n).
 */
export function getIsolationRemaining(isolation: MarketIsolation): bigint {
  if (isolation.ceiling <= isolation.debt) return BigInt(0);
  return isolation.ceiling - isolation.debt;
}

/**
 * Returns true if borrowing `amount` base units would exceed the isolation ceiling.
 */
export function exceedsIsolationCeiling(
  isolation: MarketIsolation | undefined | null,
  amount: bigint
): boolean {
  if (!isolation) return false;
  return amount > getIsolationRemaining(isolation);
}

/**
 * Read isolation config (`get_asset_isolation`) and current isolated debt (`get_isolation_debt`)
 * for a single asset. Returns `undefined` if the asset address is missing/invalid or not isolated.
 */
export async function readAssetIsolation(
  asset: string | undefined | null,
  lendingId: string = config.lendingId
): Promise<MarketIsolation | undefined> {
  if (!asset || !isValidAssetAddress(asset) || !lendingId || !isValidAssetAddress(lendingId)) {
    return undefined;
  }
  try {
    const scAddress = Address.fromString(asset).toScVal();
    const [configRes, debtRes] = await Promise.allSettled([
      simulateReadCall<unknown>(lendingId, "get_asset_isolation", [scAddress]),
      simulateReadCall<bigint | number | string>(lendingId, "get_isolation_debt", [scAddress]),
    ]);
    if (configRes.status !== "fulfilled") return undefined;
    const decoded = decodeIsolationConfig(configRes.value);
    if (!decoded) return undefined;

    let debt = BigInt(0);
    if (debtRes.status === "fulfilled" && debtRes.value !== null && debtRes.value !== undefined) {
      try {
        const parsed = BigInt(debtRes.value.toString());
        if (parsed >= BigInt(0)) debt = parsed;
      } catch {
        debt = BigInt(0);
      }
    }

    return { ceiling: decoded.ceiling, debt };
  } catch {
    return undefined;
  }
}

/**
 * Merges on-chain state into a base Market model.
 * Chain-sourced parameters override demo parameters.
 */
export function mergeMarketParams(
  base: Market,
  chainParams: OnChainAssetParams | null | undefined,
  globalDepositCap: bigint | null | undefined,
  globalMinBorrow: bigint | null | undefined,
  globalLiqThresholdBps: number | null | undefined,
  currentDepositBaseUnits?: bigint | null,
  isolation?: MarketIsolation
): Market {
  const sources: MarketSources = {
    ltv: "demo",
    liqThreshold: "demo",
    supplyCap: "demo",
    borrowCap: "demo",
    depositCapRemaining: "demo",
    minBorrow: "demo",
    totalSupply: "demo",
    totalBorrow: "demo",
  };

  const ltvBps = chainParams ? chainParams.initialMarginRatio : Math.round(base.ltv * 10000);
  if (chainParams) sources.ltv = "chain";

  const liqThresholdBps = chainParams
    ? chainParams.liquidationThreshold
    : globalLiqThresholdBps ?? 8000;
  if (chainParams || (globalLiqThresholdBps !== null && globalLiqThresholdBps !== undefined)) {
    sources.liqThreshold = "chain";
  }

  const supplyCap = chainParams ? chainParams.supplyCap : (globalDepositCap ?? BigInt(0));
  if (chainParams || (globalDepositCap !== null && globalDepositCap !== undefined)) {
    sources.supplyCap = "chain";
  }

  const borrowCap = chainParams ? chainParams.borrowCap : BigInt(0);
  if (chainParams) sources.borrowCap = "chain";

  const minBorrow = globalMinBorrow ?? STROOP_SCALE; // 1.0 unit default
  if (globalMinBorrow !== null && globalMinBorrow !== undefined) {
    sources.minBorrow = "chain";
  }

  const effectiveCap = supplyCap > BigInt(0) ? supplyCap : globalDepositCap;
  const depositCapRemaining = computeDepositCapRemaining(
    effectiveCap,
    currentDepositBaseUnits ?? BigInt(Math.round(base.totalSupply * 10 ** base.decimals))
  );
  if (chainParams || (globalDepositCap !== null && globalDepositCap !== undefined)) {
    sources.depositCapRemaining = "chain";
  }

  if (isolation) {
    sources.isolation = "chain";
  }

  return {
    ...base,
    ltv: bpsToPercent(ltvBps) / 100,
    ltvBps,
    liqThresholdBps,
    supplyCap,
    borrowCap,
    depositCapRemaining,
    minBorrow,
    // A market is live when it has a valid on-chain asset contract address.
    // This replaces the hard-coded `live: true` flag in MARKETS so non-XLM
    // markets automatically become live once their address env var is set.
    // Without a configured lending contract there are no chain params, so keep
    // the demo market live (XLM) and leave the others as "Coming soon".
    live: Boolean(
      (chainParams && isValidAssetAddress(config.marketAssets[base.symbol] || base.address)) ||
        (!config.lendingId && base.live)
    ),
    ...(isolation ? { isolation } : {}),
    sources,
  };
}

/**
 * Concurrently reads asset params and global protocol parameters for all markets.
 */
export async function fetchLiveMarketParams(markets: Market[] = MARKETS): Promise<Market[]> {
  const lendingId = config.lendingId;
  if (!lendingId || !isValidAssetAddress(lendingId)) {
    return markets.map((m) => mergeMarketParams(m, null, null, null, null, null));
  }

  try {
    const [globalCapRes, globalMinBorrowRes, globalLiqRes, metricsRes] = await Promise.allSettled([
      simulateReadCall<bigint | number | string>(lendingId, "get_deposit_cap"),
      simulateReadCall<bigint | number | string>(lendingId, "get_min_borrow"),
      simulateReadCall<number>(lendingId, "get_liquidation_threshold_bps"),
      simulateReadCall<ProtocolMetrics>(lendingId, "get_protocol_metrics"),
    ]);

    const globalCap =
      globalCapRes.status === "fulfilled" && globalCapRes.value !== null
        ? BigInt(globalCapRes.value.toString())
        : null;

    const globalMinBorrow =
      globalMinBorrowRes.status === "fulfilled" && globalMinBorrowRes.value !== null
        ? BigInt(globalMinBorrowRes.value.toString())
        : null;

    const globalLiq =
      globalLiqRes.status === "fulfilled" && typeof globalLiqRes.value === "number"
        ? globalLiqRes.value
        : null;

    const metrics = metricsRes.status === "fulfilled" ? metricsRes.value : null;

    const assetCalls = await Promise.allSettled(
      markets.map(async (m) => {
        const address = config.marketAssets[m.symbol] || m.address;
        if (!address || !isValidAssetAddress(address)) {
          return { symbol: m.symbol, params: null, isolation: undefined };
        }
        try {
          const scAddress = Address.fromString(address).toScVal();
          const [rawParamsRes, isolationRes] = await Promise.allSettled([
            simulateReadCall<any>(lendingId, "get_asset_params", [scAddress]),
            readAssetIsolation(address, lendingId),
          ]);
          const rawParams = rawParamsRes.status === "fulfilled" ? rawParamsRes.value : null;
          const isolation = isolationRes.status === "fulfilled" ? isolationRes.value : undefined;
          if (!rawParams) {
            return { symbol: m.symbol, params: null, isolation };
          }
          const assetParams: OnChainAssetParams = {
            asset: rawParams.asset ?? address,
            initialMarginRatio: Number(rawParams.initial_margin_ratio ?? rawParams.initialMarginRatio ?? 7500),
            liquidationThreshold: Number(rawParams.liquidation_threshold ?? rawParams.liquidationThreshold ?? 8000),
            liquidationPenalty: Number(rawParams.liquidation_penalty ?? rawParams.liquidationPenalty ?? 500),
            supplyCap: BigInt(rawParams.supply_cap ?? rawParams.supplyCap ?? 0),
            borrowCap: BigInt(rawParams.borrow_cap ?? rawParams.borrowCap ?? 0),
            active: Boolean(rawParams.active ?? true),
          };
          return { symbol: m.symbol, params: assetParams, isolation };
        } catch {
          return { symbol: m.symbol, params: null, isolation: undefined };
        }
      })
    );

    const assetParamsBySymbol = new Map<string, OnChainAssetParams | null>();
    const isolationBySymbol = new Map<string, MarketIsolation | undefined>();
    for (const res of assetCalls) {
      if (res.status === "fulfilled") {
        assetParamsBySymbol.set(res.value.symbol, res.value.params);
        isolationBySymbol.set(res.value.symbol, res.value.isolation);
      }
    }

    return markets.map((m) => {
      const assetParams = assetParamsBySymbol.get(m.symbol) ?? null;
      const isolation = isolationBySymbol.get(m.symbol);
      return mergeMarketParams(m, assetParams, globalCap, globalMinBorrow, globalLiq, null, isolation);
    });
  } catch {
    return markets.map((m) => mergeMarketParams(m, null, null, null, null, null));
  }
}
