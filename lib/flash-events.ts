import {
  Account,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import { formatTokenAmount } from "./format";

export { formatTokenAmount };

export const FLASH_EVENT_TOPICS = {
  current: ["FlashLoan", "FlashRepy"] as const,
  legacy: ["FlashLoanEvent", "FlashLoanRepaidEvent"] as const,
} as const;

const FLASH_LOAN_TOPICS = new Set<string>([
  FLASH_EVENT_TOPICS.current[0],
  FLASH_EVENT_TOPICS.legacy[0],
]);

const FLASH_REPAY_TOPICS = new Set<string>([
  FLASH_EVENT_TOPICS.current[1],
  FLASH_EVENT_TOPICS.legacy[1],
]);

const EVENT_SCHEMA_VERSION = 1;
const EVENT_PAGE_SIZE = 100;
const RECENT_LEDGER_WINDOW = 10_000;
const SIMULATION_SOURCE = "GA5WUJ54Z23KILLCUOUNAKTPBVZWKMQVO4O6EQ5GHLAERIMLLHNCSKYH";

export type FlashActivity =
  | {
      id: string;
      kind: "loan";
      initiator: string;
      receiver: string;
      asset: string;
      amount: bigint;
      fee: bigint;
      feeBps: string | null;
      ledger: number;
      transactionIndex: number;
      operationIndex: number;
      timestamp: string;
      txHash: string;
    }
  | {
      id: string;
      kind: "repayment";
      payer: string;
      asset: string;
      amount: bigint;
      ledger: number;
      transactionIndex: number;
      operationIndex: number;
      timestamp: string;
      txHash: string;
    };

export type FlashEventRecord = Omit<
  Pick<
    Awaited<ReturnType<rpc.Server["getEvents"]>>["events"][number],
    "id" | "ledger" | "transactionIndex" | "operationIndex" | "ledgerClosedAt" | "txHash" | "topic" | "value"
  >,
  "topic" | "value"
> & {
  topic: (xdr.ScVal | string)[];
  value: xdr.ScVal | string;
};

export type FlashEventsPage = {
  events: FlashActivity[];
  cursor: string;
  hasMore: boolean;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function asBigInt(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return BigInt(value);
  return null;
}

function asAddress(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function eventTimestamp(value: unknown, fallback: string): string | null {
  const seconds = asBigInt(value);
  const date = seconds === null ? new Date(fallback) : new Date(Number(seconds) * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function deriveFeeBps(fee: bigint, amount: bigint): string | null {
  if (amount <= BigInt(0) || fee < BigInt(0)) return null;
  const hundredths = (fee * BigInt(1_000_000)) / amount;
  const whole = hundredths / BigInt(100);
  const fraction = (hundredths % BigInt(100)).toString().padStart(2, "0");
  return fraction === "00" ? whole.toString() : `${whole}.${fraction}`;
}

export type FeeSummary = {
  count: number;
  eventCount: number;
  observedCount: number;
  median: string | null;
  max: string | null;
  medianBps: string | null;
  maxBps: string | null;
};

function bpsToHundredths(value: string): number {
  const [whole = "0", fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

function hundredthsToBps(value: number): string {
  const whole = Math.floor(value / 100);
  const fraction = String(value % 100).padStart(2, "0");
  return fraction === "00" ? String(whole) : `${whole}.${fraction}`;
}

export function summarizeFees(activity: readonly FlashActivity[]): FeeSummary {
  const observed = activity.flatMap((event) => {
    if (event.kind !== "loan") return [];
    const bps = deriveFeeBps(event.fee, event.amount);
    return bps === null ? [] : [bps];
  });
  const count = activity.length;

  if (observed.length === 0) {
    return {
      count,
      eventCount: count,
      observedCount: 0,
      median: null,
      max: null,
      medianBps: null,
      maxBps: null,
    };
  }

  const sorted = observed.map(bpsToHundredths).sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const medianHundredths =
    sorted.length % 2 === 1
      ? sorted[middle]
      : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
  const median = hundredthsToBps(medianHundredths);
  const max = hundredthsToBps(sorted[sorted.length - 1]);

  return {
    count,
    eventCount: count,
    observedCount: observed.length,
    median,
    max,
    medianBps: median,
    maxBps: max,
  };
}

function parseScVal(value: xdr.ScVal | string | undefined): xdr.ScVal | null {
  if (!value) return null;
  if (typeof value === "string") {
    try {
      return xdr.ScVal.fromXDR(value, "base64");
    } catch {
      return null;
    }
  }
  return value;
}

function extractTopicAddress(value: xdr.ScVal | string | undefined): string | null {
  const scVal = parseScVal(value);
  if (!scVal) return null;
  try {
    return asAddress(scValToNative(scVal));
  } catch {
    return null;
  }
}

export function decodeFlashEvent(event: FlashEventRecord): FlashActivity | null {
  try {
    const topic0 = parseScVal(event.topic[0]);
    const eventName = topic0 ? scValToNative(topic0) : null;
    if (typeof eventName !== "string") return null;

    const valueScVal = parseScVal(event.value);
    if (!valueScVal) return null;

    const data = asRecord(scValToNative(valueScVal));
    if (!data) return null;

    if (
      data.schema_version !== undefined &&
      data.schema_version !== null &&
      Number(data.schema_version) !== EVENT_SCHEMA_VERSION
    ) {
      return null;
    }

    const amount = asBigInt(data.amount);
    const timestamp = eventTimestamp(data.timestamp, event.ledgerClosedAt);
    if (amount === null || amount < BigInt(0) || !timestamp) return null;

    if (FLASH_LOAN_TOPICS.has(eventName)) {
      const initiator = extractTopicAddress(event.topic[1]) ?? asAddress(data.initiator);
      const receiver = extractTopicAddress(event.topic[2]) ?? asAddress(data.receiver);
      const asset = extractTopicAddress(event.topic[3]) ?? asAddress(data.asset);
      const fee = asBigInt(data.fee);
      if (!initiator || !receiver || !asset || fee === null || fee < BigInt(0)) return null;
      return {
        id: event.id,
        kind: "loan",
        initiator,
        receiver,
        asset,
        amount,
        fee,
        feeBps: deriveFeeBps(fee, amount),
        ledger: event.ledger,
        transactionIndex: event.transactionIndex,
        operationIndex: event.operationIndex,
        timestamp,
        txHash: event.txHash,
      };
    }

    if (FLASH_REPAY_TOPICS.has(eventName)) {
      const payer = extractTopicAddress(event.topic[1]) ?? asAddress(data.payer);
      const asset = extractTopicAddress(event.topic[2]) ?? asAddress(data.asset);
      if (!payer || !asset) return null;
      return {
        id: event.id,
        kind: "repayment",
        payer,
        asset,
        amount,
        ledger: event.ledger,
        transactionIndex: event.transactionIndex,
        operationIndex: event.operationIndex,
        timestamp,
        txHash: event.txHash,
      };
    }
  } catch {
    return null;
  }

  return null;
}

function getServer(): rpc.Server {
  if (!config.lendingId) {
    throw new Error("Set NEXT_PUBLIC_LENDING_CONTRACT_ID to load flash-loan activity.");
  }
  return new rpc.Server(config.rpc);
}

function symbolTopicXdr(name: string): string {
  return nativeToScVal(name, { type: "symbol" }).toXDR("base64");
}

export function topicFilter(): string[][] {
  // Contract events publish the event name as a Symbol topic followed by #[topic] address segments.
  // Keep legacy one-segment *Event filters alongside so the deployed testnet build continues working.
  return [
    [symbolTopicXdr(FLASH_EVENT_TOPICS.current[0]), "*", "*", "*"],
    [symbolTopicXdr(FLASH_EVENT_TOPICS.current[1]), "*", "*"],
    ...FLASH_EVENT_TOPICS.legacy.map((name) => [symbolTopicXdr(name)]),
  ];
}

export async function fetchFlashEvents(cursor?: string): Promise<FlashEventsPage> {
  const server = getServer();
  const filters = [{ type: "contract" as const, contractIds: [config.lendingId], topics: topicFilter() }];
  const request = cursor
    ? { filters, cursor, limit: EVENT_PAGE_SIZE }
    : await (async () => {
        const [health, latest] = await Promise.all([server.getHealth(), server.getLatestLedger()]);
        const startLedger = Math.max(health.oldestLedger, latest.sequence - RECENT_LEDGER_WINDOW);
        return { filters, startLedger, endLedger: latest.sequence, limit: EVENT_PAGE_SIZE };
      })();
  const response = await server.getEvents(request);
  const events = response.events
    .map(decodeFlashEvent)
    .filter((event): event is FlashActivity => event !== null);

  return {
    events,
    cursor: response.cursor,
    hasMore: response.events.length === EVENT_PAGE_SIZE,
  };
}

async function readContract(method: string, ...args: xdr.ScVal[]) {
  const server = getServer();
  const networkPassphrase = (await server.getNetwork()).passphrase;
  const transaction = new TransactionBuilder(new Account(SIMULATION_SOURCE, "0"), {
    fee: "100",
    networkPassphrase,
  })
    .addOperation(new Contract(config.lendingId).call(method, ...args))
    .setTimeout(30)
    .build();
  const result = await server.simulateTransaction(transaction);

  if (rpc.Api.isSimulationError(result)) {
    throw new Error(`Could not read ${method}: ${result.error}`);
  }
  if (!result.result) {
    throw new Error(`Could not read ${method}: the RPC returned no result.`);
  }
  return scValToNative(result.result.retval);
}

export async function fetchFlashLoanParams(): Promise<{ maxFlashBps: bigint; paused: boolean }> {
  const [maxFlashBpsValue, pausedValue] = await Promise.all([
    readContract("get_max_flash_bps"),
    readContract("get_pause_state", nativeToScVal(["FlashLoan"], { type: ["symbol"] })),
  ]);
  const maxFlashBps = asBigInt(maxFlashBpsValue);
  if (maxFlashBps === null || maxFlashBps < BigInt(0) || maxFlashBps > BigInt(10_000)) {
    throw new Error("The lending contract returned an invalid maximum flash-loan utilization.");
  }
  if (typeof pausedValue !== "boolean") {
    throw new Error("The lending contract returned an invalid flash-loan pause state.");
  }
  return { maxFlashBps, paused: pausedValue };
}

export function formatUtilization(bps: bigint): string {
  const whole = bps / BigInt(100);
  const fraction = (bps % BigInt(100)).toString().padStart(2, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}%` : `${whole}%`;
}
