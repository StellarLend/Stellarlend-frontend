/**
 * Summarise a Soroban simulation for the pre-signature review step.
 *
 * All values come from the simulation response and the transaction that was
 * simulated. Nothing here performs a network call.
 */

import { Address, scValToNative, xdr, type rpc, type Transaction } from "@stellar/stellar-sdk";
import { formatTokenDisplay } from "@/lib/format";

export const STROOPS_PER_XLM = 10_000_000n;
/** Fees at or above 1 XLM are flagged as unusually high in the review. */
export const FEE_HIGHLIGHT_THRESHOLD_STROOPS = STROOPS_PER_XLM;

export type SignReviewAuthEntry = {
  address: string;
  method: string;
  contract: string;
};

export type SignReviewSummary = {
  contract: string;
  method: string;
  args: unknown[];
  baseFee: bigint;
  resourceFee: bigint;
  totalFee: bigint;
  totalFeeDisplay: string;
  highFee: boolean;
  instructions: number;
  readBytes: number;
  writeBytes: number;
  authEntries: SignReviewAuthEntry[];
};

/** Injected into write helpers so the user can confirm or cancel before signing. */
export type ConfirmSignReview = (summary: SignReviewSummary) => Promise<boolean>;

/** Format a stroop fee for display, e.g. 52441n => "0.0052441 XLM". */
export function formatSignReviewFee(stroops: bigint): string {
  return formatTokenDisplay(stroops, 7, "XLM", 7);
}

/** Format one decoded contract argument for display. */
export function formatReviewArgument(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "bigint" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) return value.map((entry) => formatReviewArgument(entry)).join(", ");
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function toBigInt(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return BigInt(value.trim());
  return 0n;
}

function toCount(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.trunc(value));
  if (typeof value === "bigint") return Math.max(0, Number(value));
  return 0;
}

type SimulatedResources = {
  instructions?: unknown;
  diskReadBytes?: unknown;
  readBytes?: unknown;
  writeBytes?: unknown;
};

function readResources(sim: rpc.Api.SimulateTransactionSuccessResponse) {
  try {
    const data = sim.transactionData?.build();
    const resources = data?.resources as SimulatedResources | undefined;
    return {
      instructions: toCount(resources?.instructions),
      readBytes: toCount(resources?.diskReadBytes ?? resources?.readBytes),
      writeBytes: toCount(resources?.writeBytes),
    };
  } catch {
    return { instructions: 0, readBytes: 0, writeBytes: 0 };
  }
}

type SimulatedOperation = {
  func?: { invokeContract?: { contractAddress?: unknown; functionName?: unknown; args?: unknown[] } };
};

function readContract(tx: Transaction | undefined): string {
  try {
    const invocation = (tx?.operations?.[0] as SimulatedOperation | undefined)?.func?.invokeContract;
    if (!invocation?.contractAddress) return "";
    return Address.fromScAddress(invocation.contractAddress as xdr.ScAddress).toString();
  } catch {
    return "";
  }
}

function readMethod(tx: Transaction | undefined): string {
  try {
    const invocation = (tx?.operations?.[0] as SimulatedOperation | undefined)?.func?.invokeContract;
    const name = invocation?.functionName;
    if (name === undefined || name === null) return "";
    return typeof name === "string" ? name : String(name);
  } catch {
    return "";
  }
}

function readArgs(tx: Transaction | undefined): unknown[] {
  try {
    const invocation = (tx?.operations?.[0] as SimulatedOperation | undefined)?.func?.invokeContract;
    return (invocation?.args ?? []).map((arg) => scValToNative(arg as xdr.ScVal));
  } catch {
    return [];
  }
}

function readAuthAddress(entry: unknown, sourceAddress: string): string {
  try {
    const credentials = (entry as xdr.SorobanAuthorizationEntry | undefined)?.credentials as
      | { type?: string; address?: { address?: unknown } }
      | undefined;
    const scAddress = credentials?.address?.address;
    if (!scAddress) return sourceAddress;
    return Address.fromScAddress(scAddress as xdr.ScAddress).toString();
  } catch {
    return sourceAddress;
  }
}

function readAuthCall(entry: unknown): { method: string; contract: string } {
  try {
    const root = (entry as xdr.SorobanAuthorizationEntry | undefined)?.rootInvocation;
    const fn = root?.function as
      | { contractFn?: { contractAddress?: unknown; functionName?: unknown } }
      | undefined;
    const contractFn = fn?.contractFn;
    if (!contractFn) return { method: "", contract: "" };
    const name = contractFn.functionName;
    return {
      method: name === undefined || name === null ? "" : String(name),
      contract: contractFn.contractAddress
        ? Address.fromScAddress(contractFn.contractAddress as xdr.ScAddress).toString()
        : "",
    };
  } catch {
    return { method: "", contract: "" };
  }
}

function readAuthEntries(
  sim: rpc.Api.SimulateTransactionSuccessResponse,
  sourceAddress: string,
): SignReviewAuthEntry[] {
  const entries = sim.result?.auth ?? [];
  return entries.map((entry) => {
    const call = readAuthCall(entry);
    return {
      address: readAuthAddress(entry, sourceAddress),
      method: call.method,
      contract: call.contract,
    };
  });
}

function readSourceAddress(tx: Transaction | undefined): string {
  try {
    return tx?.source ?? "";
  } catch {
    return "";
  }
}

/**
 * Extract the fee, resource usage and authorization entries from a successful
 * simulation so the UI can show them before the wallet opens.
 */
export function summariseSimulation(
  sim: rpc.Api.SimulateTransactionSuccessResponse,
  tx: Transaction,
): SignReviewSummary {
  const baseFee = toBigInt(tx?.fee);
  const resourceFee = toBigInt(sim?.minResourceFee);
  const totalFee = baseFee + resourceFee;
  const resources = readResources(sim);

  return {
    contract: readContract(tx),
    method: readMethod(tx),
    args: readArgs(tx),
    baseFee,
    resourceFee,
    totalFee,
    totalFeeDisplay: formatSignReviewFee(totalFee),
    highFee: totalFee >= FEE_HIGHLIGHT_THRESHOLD_STROOPS,
    instructions: resources.instructions,
    readBytes: resources.readBytes,
    writeBytes: resources.writeBytes,
    authEntries: readAuthEntries(sim, readSourceAddress(tx)),
  };
}
