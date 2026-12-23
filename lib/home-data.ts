import { protocolCache, PROTOCOL_TTL } from "@/lib/api/cache";
import { fetchProtocolMetrics, type ProtocolMetrics } from "@/lib/api/lending";
import type { SerializedProtocolMetrics } from "@/lib/protocol";
import {
  readProtocolSolvency,
  type BadDebtWriteOffEvent,
  type SolvencyMetrics,
} from "@/lib/solvency";

export type SerializedSolvencyMetrics = Omit<
  SolvencyMetrics,
  "insuranceFund" | "insuranceShareBps" | "badDebt" | "totalSupply"
> & {
  insuranceFund: string;
  insuranceShareBps: string;
  badDebt: string;
  totalSupply: string;
};

export type SerializedBadDebtWriteOffEvent = Omit<
  BadDebtWriteOffEvent,
  "amount" | "insuranceUsed" | "reserveUsed" | "socialized"
> & {
  amount: string;
  insuranceUsed: string;
  reserveUsed: string;
  socialized: string;
};

export interface SerializedSolvency {
  metrics: SerializedSolvencyMetrics;
  writeOffs: SerializedBadDebtWriteOffEvent[];
}

export interface HomeInitialData {
  initialMetrics: SerializedProtocolMetrics | null;
  initialSolvency: SerializedSolvency | null;
}

/** Keep the server render short so a slow RPC never blocks first paint. */
export const HOME_DATA_TIMEOUT_MS = 1_500;

export function serializeProtocolMetrics(metrics: ProtocolMetrics): SerializedProtocolMetrics {
  return {
    totalSupply: metrics.totalSupply.toString(),
    totalBorrow: metrics.totalBorrow.toString(),
    utilizationBps: metrics.utilizationBps.toString(),
    ledger: metrics.ledger,
  };
}

export function serializeSolvency(data: {
  metrics: SolvencyMetrics;
  writeOffs: BadDebtWriteOffEvent[];
}): SerializedSolvency {
  return {
    metrics: {
      ...data.metrics,
      insuranceFund: data.metrics.insuranceFund.toString(),
      insuranceShareBps: data.metrics.insuranceShareBps.toString(),
      badDebt: data.metrics.badDebt.toString(),
      totalSupply: data.metrics.totalSupply.toString(),
    },
    writeOffs: data.writeOffs.map((event) => ({
      ...event,
      amount: event.amount.toString(),
      insuranceUsed: event.insuranceUsed.toString(),
      reserveUsed: event.reserveUsed.toString(),
      socialized: event.socialized.toString(),
    })),
  };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function loadHomeInitialData(
  timeoutMs: number = HOME_DATA_TIMEOUT_MS,
): Promise<HomeInitialData> {
  const [protocol, solvency] = await Promise.all([
    withTimeout(
      protocolCache
        .getOrLoadWithMeta("protocol", PROTOCOL_TTL, fetchProtocolMetrics)
        .then((result) => result.value),
      timeoutMs,
    ),
    withTimeout(readProtocolSolvency(), timeoutMs),
  ]);

  return {
    initialMetrics: protocol ? serializeProtocolMetrics(protocol) : null,
    initialSolvency: solvency ? serializeSolvency(solvency) : null,
  };
}
