import {
  Address,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { config, getExpectedNetworkPassphrase } from "./config";
import { getRpcServer, pollTransactionStatus } from "./rpc-tx";

export interface VestingMilestone {
  timestamp: bigint;
  amount: bigint;
}

export type VestingSchedule =
  | { type: "linear" }
  | { type: "milestone"; milestones: VestingMilestone[] };

export interface Grant {
  totalAmount: bigint;
  claimedAmount: bigint;
  startTs: bigint;
  cliffSecs: bigint;
  durationSecs: bigint;
  revoked: boolean;
  schedule: VestingSchedule;
}

export interface VestingState {
  grants: Grant[];
  claimableTotal: bigint;
  onChainVestedAt: bigint;
  computedVestedAt: bigint;
  vestedMatchesChain: boolean;
  isPaused: boolean;
  totalPausedSecs: bigint;
  asOfTs: bigint;
}

export interface ClaimExecutionOptions {
  contractId?: string;
  grantee: string;
  signTransaction: (xdr: string) => Promise<string>;
  server?: rpc.Server;
  networkPassphrase?: string;
  timeoutMs?: number;
  intervalMs?: number;
}

export interface ClaimPartialExecutionOptions extends ClaimExecutionOptions {
  amount: bigint;
  claimable: bigint;
}

export interface ClaimResult {
  hash: string;
  status: rpc.Api.GetTransactionStatus;
}

const ZERO_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

function toBigInt(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(Math.trunc(value));
  if (typeof value === "string" && value.trim() !== "") return BigInt(value.trim());
  return 0n;
}

/**
 * Exact BigInt port of `Grant::vested_at(now, paused_secs)` from the vesting contract.
 *
 * - Before `startTs` (or before effective elapsed reaches `cliffSecs` on linear grants): returns `0n`.
 * - Linear schedule: pro-rata `totalAmount * elapsed / durationSecs`, capped at `totalAmount`.
 * - Milestone schedule: cumulative sum of milestones with `timestamp <= startTs + elapsed`, capped at `totalAmount`.
 * - Revoked grants stop vesting at `claimedAmount`.
 */
export function computeVestedAt(grant: Grant, nowTs: bigint, pausedSecs: bigint = 0n): bigint {
  if (grant.revoked) {
    return grant.claimedAmount <= grant.totalAmount ? grant.claimedAmount : grant.totalAmount;
  }
  if (nowTs <= grant.startTs) {
    return 0n;
  }

  const rawElapsed = nowTs - grant.startTs;
  const safePaused = pausedSecs > 0n ? pausedSecs : 0n;
  const elapsed = rawElapsed > safePaused ? rawElapsed - safePaused : 0n;

  if (grant.schedule.type === "linear") {
    if (grant.durationSecs <= 0n) return 0n;
    if (elapsed < grant.cliffSecs) return 0n;
    if (elapsed >= grant.durationSecs) return grant.totalAmount;
    const vested = (grant.totalAmount * elapsed) / grant.durationSecs;
    return vested > grant.totalAmount ? grant.totalAmount : vested;
  }

  const effectiveTs = grant.startTs + elapsed;
  let cumulative = 0n;
  for (const milestone of grant.schedule.milestones) {
    if (effectiveTs >= milestone.timestamp) {
      cumulative += milestone.amount;
    }
  }
  return cumulative > grant.totalAmount ? grant.totalAmount : cumulative;
}

export function computeTotalVestedAt(
  grants: readonly Grant[],
  nowTs: bigint,
  pausedSecs: bigint = 0n,
): bigint {
  return grants.reduce((sum, grant) => sum + computeVestedAt(grant, nowTs, pausedSecs), 0n);
}

export function computeClaimable(grant: Grant, nowTs: bigint, pausedSecs: bigint = 0n): bigint {
  const vested = computeVestedAt(grant, nowTs, pausedSecs);
  return vested > grant.claimedAmount ? vested - grant.claimedAmount : 0n;
}

export function validatePartialClaimAmount(amount: bigint, claimable: bigint): "invalid" | "exceeds" | null {
  if (amount <= 0n) return "invalid";
  if (amount > claimable) return "exceeds";
  return null;
}

export function decodeVestingSchedule(raw: unknown): VestingSchedule {
  if (!raw) return { type: "linear" };
  if (typeof raw === "string") {
    return raw.toLowerCase() === "milestone"
      ? { type: "milestone", milestones: [] }
      : { type: "linear" };
  }
  if (Array.isArray(raw)) {
    const tag = String(raw[0] ?? "Linear").toLowerCase();
    if (tag === "milestone") {
      const items = Array.isArray(raw[1]) ? raw[1] : [];
      return {
        type: "milestone",
        milestones: items.map((m) => decodeMilestone(m)),
      };
    }
    return { type: "linear" };
  }
  if (typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if ("Milestone" in obj || "milestone" in obj) {
      const inner = obj.Milestone ?? obj.milestone;
      const items = Array.isArray(inner) ? inner : [];
      return {
        type: "milestone",
        milestones: items.map((m) => decodeMilestone(m)),
      };
    }
    if (Array.isArray(obj.milestones)) {
      return {
        type: "milestone",
        milestones: obj.milestones.map((m) => decodeMilestone(m)),
      };
    }
  }
  return { type: "linear" };
}

function decodeMilestone(raw: unknown): VestingMilestone {
  if (Array.isArray(raw)) {
    return {
      timestamp: toBigInt(raw[0]),
      amount: toBigInt(raw[1]),
    };
  }
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    return {
      timestamp: toBigInt(obj.timestamp ?? obj.ts ?? obj.unlock_ts),
      amount: toBigInt(obj.amount ?? obj.vested_amount),
    };
  }
  return { timestamp: 0n, amount: 0n };
}

export function decodeGrant(raw: unknown): Grant {
  const obj = (raw ?? {}) as Record<string, unknown>;
  return {
    totalAmount: toBigInt(obj.total_amount ?? obj.totalAmount),
    claimedAmount: toBigInt(obj.claimed_amount ?? obj.claimedAmount),
    startTs: toBigInt(obj.start_ts ?? obj.startTs),
    cliffSecs: toBigInt(obj.cliff_secs ?? obj.cliffSecs),
    durationSecs: toBigInt(obj.duration_secs ?? obj.durationSecs),
    revoked: Boolean(obj.revoked),
    schedule: decodeVestingSchedule(obj.schedule),
  };
}

async function simulateRead(
  server: rpc.Server,
  contractId: string,
  networkPassphrase: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<unknown> {
  const account = await server.getAccount(ZERO_SOURCE);
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(sim.error || `Simulation failed for ${method}`);
  }
  if (!sim.result?.retval) {
    return null;
  }
  return scValToNative(sim.result.retval);
}

export async function readVestingState(
  grantee: string,
  options: {
    contractId?: string;
    server?: rpc.Server;
    networkPassphrase?: string;
    nowTs?: bigint;
  } = {},
): Promise<VestingState> {
  const contractId = options.contractId ?? config.vestingId;
  if (!contractId) {
    throw new Error("Vesting contract ID is not configured.");
  }
  const server = getRpcServer(options.server);
  const networkPassphrase = options.networkPassphrase ?? getExpectedNetworkPassphrase();
  const asOfTs = options.nowTs ?? BigInt(Math.floor(Date.now() / 1000));
  const granteeArg = new Address(grantee).toScVal();

  const [rawGrants, rawClaimableTotal, rawVestedAt, rawIsPaused, rawPausedSecs] =
    await Promise.all([
      simulateRead(server, contractId, networkPassphrase, "get_grants", [granteeArg]),
      simulateRead(server, contractId, networkPassphrase, "claimable_total", [granteeArg]),
      simulateRead(server, contractId, networkPassphrase, "vested_at", [
        granteeArg,
        nativeToScVal(asOfTs, { type: "u64" }),
      ]),
      simulateRead(server, contractId, networkPassphrase, "is_paused"),
      simulateRead(server, contractId, networkPassphrase, "total_paused_secs"),
    ]);

  const grants = Array.isArray(rawGrants) ? rawGrants.map(decodeGrant) : [];
  const totalPausedSecs = toBigInt(rawPausedSecs);
  const onChainVestedAt = toBigInt(rawVestedAt);
  const computedVestedAt = computeTotalVestedAt(grants, asOfTs, totalPausedSecs);

  return {
    grants,
    claimableTotal: toBigInt(rawClaimableTotal),
    onChainVestedAt,
    computedVestedAt,
    vestedMatchesChain: onChainVestedAt === computedVestedAt,
    isPaused: Boolean(rawIsPaused),
    totalPausedSecs,
    asOfTs,
  };
}

async function submitVestingCall(
  method: "claim" | "claim_partial",
  args: xdr.ScVal[],
  options: ClaimExecutionOptions,
): Promise<ClaimResult> {
  const contractId = options.contractId ?? config.vestingId;
  if (!contractId) {
    throw new Error("Vesting contract ID is not configured.");
  }
  const server = getRpcServer(options.server);
  const networkPassphrase = options.networkPassphrase ?? getExpectedNetworkPassphrase();
  const account = await server.getAccount(options.grantee);
  const contract = new Contract(contractId);

  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const prepared = await server.prepareTransaction(tx);
  const signedXdr = await options.signTransaction(prepared.toXDR());
  const signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
  const sent = await server.sendTransaction(signedTx);

  if (sent.status === "ERROR") {
    throw new Error(`Failed to submit ${method} transaction.`);
  }

  const finalTx = await pollTransactionStatus(sent.hash, {
    server,
    timeoutMs: options.timeoutMs,
    intervalMs: options.intervalMs,
  });

  return {
    hash: sent.hash,
    status: finalTx.status,
  };
}

export async function claimAll(options: ClaimExecutionOptions): Promise<ClaimResult> {
  const granteeArg = new Address(options.grantee).toScVal();
  return submitVestingCall("claim", [granteeArg], options);
}

export async function claimPartial(options: ClaimPartialExecutionOptions): Promise<ClaimResult> {
  const validationError = validatePartialClaimAmount(options.amount, options.claimable);
  if (validationError === "invalid") {
    throw new Error("Partial claim amount must be greater than zero.");
  }
  if (validationError === "exceeds") {
    throw new Error("Partial claim amount exceeds claimable balance.");
  }

  const granteeArg = new Address(options.grantee).toScVal();
  const amountArg = nativeToScVal(options.amount, { type: "i128" });
  return submitVestingCall("claim_partial", [granteeArg, amountArg], options);
}
