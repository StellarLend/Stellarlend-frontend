import { config } from "@/lib/config";
import { simulateRead } from "@/lib/soroban-read";

export interface ProtocolMetrics {
  totalSupply: bigint;
  totalBorrow: bigint;
  utilizationBps: number;
  ledger: number;
}

/** Wire-safe form for passing metrics from a server component to a client component. */
export interface SerializedProtocolMetrics {
  totalSupply: string;
  totalBorrow: string;
  utilizationBps: string;
  ledger: number;
}

export interface GetProtocolMetricsOptions {
  contractId?: string;
  rpcUrl?: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 8_000;
let lastLoggedError: string | null = null;

function logRpcErrorOnce(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message !== lastLoggedError) {
    lastLoggedError = message;
    console.error("[ProtocolMetrics] Failed to fetch protocol metrics from RPC:", message);
  }
}

/**
 * Fetch get_protocol_metrics from the deployed lending contract.
 * Uses the shared throwaway source account for read-only Soroban simulation.
 * Returns null if contractId is unset or simulation fails/times out, logging the error once.
 */
export async function getProtocolMetrics(
  options?: GetProtocolMetricsOptions
): Promise<ProtocolMetrics | null> {
  const contractId = options?.contractId ?? config.lendingId;
  const rpcUrl = options?.rpcUrl ?? config.rpc;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (!contractId || !rpcUrl) {
    return null;
  }

  try {
    const { native } = await simulateRead<Record<string, unknown>>({
      contractId,
      method: "get_protocol_metrics",
      rpcUrl,
      passphrase:
        config.networkPassphrase || "Test SDF Network ; September 2015",
      timeoutMs,
    });
    return decodeProtocolMetricsScVal(native);
  } catch (err: unknown) {
    logRpcErrorOnce(err);
    return null;
  }
}

/**
 * Decodes the native Map or object parsed from get_protocol_metrics ScVal.
 * Keeps totalSupply and totalBorrow as bigint (no Number() truncation).
 * Handles zero supply safely (utilization 0).
 */
export function decodeProtocolMetricsScVal(native: unknown): ProtocolMetrics {
  if (!native || typeof native !== "object") {
    throw new Error("Invalid metrics object received from ScVal");
  }

  const map = native as Record<string, unknown>;

  const rawSupply = map.total_supply ?? map.totalSupply ?? 0n;
  const rawBorrow = map.total_borrow ?? map.totalBorrow ?? 0n;
  const rawUtilizationBps = map.utilization_bps ?? map.utilizationBps ?? 0;
  const rawLedger = map.ledger ?? 0;

  const totalSupply = typeof rawSupply === "bigint" ? rawSupply : BigInt(String(rawSupply));
  const totalBorrow = typeof rawBorrow === "bigint" ? rawBorrow : BigInt(String(rawBorrow));

  let utilizationBps = Number(rawUtilizationBps);
  if (totalSupply === 0n) {
    utilizationBps = 0;
  }

  const ledger = Number(rawLedger);

  return {
    totalSupply,
    totalBorrow,
    utilizationBps,
    ledger,
  };
}
