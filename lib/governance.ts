import { Address, Networks, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import { simulateRead } from "@/lib/soroban-read";
import type { InvokeContractArgInput } from "@/lib/multisig/actions";

/** Result of a single read: a value or an "unavailable" marker (failed getter). */
export type Field<T> = { ok: true; value: T } | { ok: false; error: string };

export type ParamDiff = {
  field: string;
  prev: bigint | null;
  next: bigint;
  prevFormatted: string;
  nextFormatted: string;
  direction: "increase" | "decrease" | "unknown";
};

export type AuditLogEntry = {
  sequence: bigint;
  action: string;
  actor: string;
  ledger: number;
  params?: Record<string, bigint | number>;
  diffs?: ParamDiff[];
};

export type GovernanceSnapshot = {
  admin: Field<string | null>;
  guardian: Field<string | null>;
  oracle: Field<string | null>;
  minBorrow: Field<bigint>;
  depositCap: Field<bigint>;
  borrowCap: Field<bigint>;
  closeFactorBps: Field<number>;
  liquidationThresholdBps: Field<number>;
  liquidationIncentiveBps: Field<number>;
  rateParams: Field<Record<string, bigint | number>>;
  maxFlashBps: Field<number>;
  audit: Field<AuditLogEntry[]>;
};

/** Generic read-only contract call: (method, args) -> decoded native value. */
export type ContractReader = (method: string, args?: xdr.ScVal[]) => Promise<unknown>;

export const AUDIT_PAGE_SIZE = 20;

/**
 * Builds a reader that simulates a contract call from a throwaway source
 * account. Nothing is signed or submitted, and no fees are paid.
 */
export function createContractReader(contractId: string, rpcUrl = config.rpc, passphrase = config.networkPassphrase || Networks.TESTNET): ContractReader {
  return async (method, args = []) => {
    const { native } = await simulateRead({
      contractId,
      method,
      args,
      rpcUrl,
      passphrase,
    });
    return native;
  };
}

const settle = async <T,>(promise: Promise<unknown>, map: (raw: unknown) => T): Promise<Field<T>> => {
  const [r] = await Promise.allSettled([promise.then(map)]);
  return r.status === "fulfilled" ? { ok: true, value: r.value } : { ok: false, error: r.reason instanceof Error ? r.reason.message : String(r.reason) };
};

const toAddress = (raw: unknown): string | null => (raw === null || raw === undefined ? null : String(raw));
const toBig = (raw: unknown): bigint => BigInt(raw as bigint | number | string);
const toNum = (raw: unknown): number => Number(raw);

export function decodeRateParams(raw: unknown): Record<string, bigint | number> {
  if (!raw || typeof raw !== "object") throw new Error("Invalid RateParams");
  const out: Record<string, bigint | number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "bigint" || typeof value === "number") out[key] = value;
  }
  return out;
}

export function diffParams(
  prev: Record<string, bigint | number> | null | undefined,
  next: Record<string, bigint | number> | null | undefined,
  locale = "en"
): ParamDiff[] {
  if (!next) return [];
  const diffs: ParamDiff[] = [];
  for (const [key, nextValRaw] of Object.entries(next)) {
    const nextVal = typeof nextValRaw === "bigint" ? nextValRaw : BigInt(Math.round(Number(nextValRaw)));
    const isBps = key.endsWith("_bps");
    const nextFormatted = isBps
      ? new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(Number(nextVal) / 10_000)
      : nextVal.toString();

    if (!prev || !(key in prev) || prev[key] === null || prev[key] === undefined) {
      diffs.push({
        field: key,
        prev: null,
        next: nextVal,
        prevFormatted: "unknown",
        nextFormatted,
        direction: "unknown",
      });
      continue;
    }

    const prevValRaw = prev[key];
    const prevVal = typeof prevValRaw === "bigint" ? prevValRaw : BigInt(Math.round(Number(prevValRaw)));
    if (prevVal === nextVal) {
      continue;
    }

    const prevFormatted = isBps
      ? new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(Number(prevVal) / 10_000)
      : prevVal.toString();

    const direction = nextVal > prevVal ? "increase" : "decrease";
    diffs.push({
      field: key,
      prev: prevVal,
      next: nextVal,
      prevFormatted,
      nextFormatted,
      direction,
    });
  }
  return diffs;
}

export function attachAuditDiffs(entries: AuditLogEntry[], locale = "en"): AuditLogEntry[] {
  for (let i = 0; i < entries.length; i++) {
    const curr = entries[i];
    if (curr.diffs) continue;
    if (curr.params) {
      const prevEntry = entries.slice(i + 1).find((e) => e.params);
      curr.diffs = diffParams(prevEntry?.params ?? null, curr.params, locale);
    }
  }
  return entries;
}

export function decodeAuditEntries(raw: unknown): AuditLogEntry[] {
  if (!Array.isArray(raw)) throw new Error("Invalid audit log");
  const entries: AuditLogEntry[] = raw
    .map((e) => {
      const entry: AuditLogEntry = {
        sequence: toBig(e.sequence),
        action: String(e.action),
        actor: String(e.actor),
        ledger: toNum(e.ledger),
      };
      if (e.params && typeof e.params === "object") {
        entry.params = decodeRateParams(e.params);
      }
      if (Array.isArray(e.diffs)) {
        entry.diffs = e.diffs;
      }
      return entry;
    })
    .sort((a, b) => (a.sequence < b.sequence ? 1 : a.sequence > b.sequence ? -1 : 0));
  return attachAuditDiffs(entries);
}

export type UpgradeStatus =
  | "pending"
  | "approved"
  | "executed"
  | "cancelled"
  | "expired"
  | "unknown";

export type UpgradeProposal = {
  id: number;
  status: UpgradeStatus;
  approvals: string[];
  cancelled: boolean;
};

export type UpgradeSnapshot = {
  currentVersion: Field<number>;
  currentWasmHash: Field<string>;
  requiredApprovals: Field<number>;
  approvers: Field<string[]>;
  minUpgradeDelayLedgers: Field<number>;
  proposals: Field<UpgradeProposal[]>;
};

export const MAX_UPGRADE_PROPOSAL_PROBE = 20;

export function decodeHexHash(raw: unknown): string {
  if (raw instanceof Uint8Array) {
    return Array.from(raw, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  if (typeof raw === "string") {
    return raw.replace(/^0x/i, "").toLowerCase();
  }
  if (Array.isArray(raw) && raw.every((v) => typeof v === "number")) {
    return raw.map((b) => (b & 0xff).toString(16).padStart(2, "0")).join("");
  }
  throw new Error("Invalid WASM hash");
}

export function decodeUpgradeStatus(raw: unknown): UpgradeStatus {
  let key: string | null = null;
  if (typeof raw === "string") {
    key = raw.toLowerCase();
  } else if (Array.isArray(raw) && raw.length > 0 && typeof raw[0] === "string") {
    key = raw[0].toLowerCase();
  } else if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.tag === "string") {
      key = obj.tag.toLowerCase();
    } else if (typeof obj.status === "string") {
      key = obj.status.toLowerCase();
    } else {
      const firstKey = Object.keys(obj)[0];
      if (firstKey) key = firstKey.toLowerCase();
    }
  }

  switch (key) {
    case "pending":
    case "proposed":
      return "pending";
    case "approved":
    case "ready":
      return "approved";
    case "executed":
      return "executed";
    case "cancelled":
    case "canceled":
      return "cancelled";
    case "expired":
      return "expired";
    default:
      return "unknown";
  }
}

export function decodeUpgradeApprovals(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new Error("Invalid approvals list");
  return raw.map(String);
}

/**
 * Reads contract upgrade state and discovers proposals by probing IDs from 1
 * until `upgrade_status(proposal_id)` errors (bounded by `maxProposals`).
 */
export async function getUpgradeSnapshot(
  read: ContractReader,
  maxProposals = MAX_UPGRADE_PROPOSAL_PROBE,
): Promise<UpgradeSnapshot> {
  const [currentVersion, currentWasmHash, requiredApprovals, approvers, minUpgradeDelayLedgers] =
    await Promise.all([
      settle(read("current_version"), toNum),
      settle(read("current_wasm_hash"), decodeHexHash),
      settle(read("get_required_approvals"), toNum),
      settle(read("get_upgrade_approvers"), decodeUpgradeApprovals),
      settle(read("get_min_upgrade_delay_ledgers"), toNum),
    ]);

  const proposals: UpgradeProposal[] = [];
  for (let id = 1; id <= maxProposals; id++) {
    const idArg = [nativeToScVal(id, { type: "u64" })];
    let rawStatus: unknown;
    try {
      rawStatus = await read("upgrade_status", idArg);
    } catch {
      break;
    }

    const [approvalsRes, cancelledRes] = await Promise.all([
      settle(read("get_proposal_approvals", idArg), decodeUpgradeApprovals),
      settle(read("is_upgrade_proposal_cancelled", idArg), Boolean),
    ]);

    const status = decodeUpgradeStatus(rawStatus);
    const cancelled = cancelledRes.ok ? cancelledRes.value : status === "cancelled";
    proposals.push({
      id,
      status: cancelled ? "cancelled" : status,
      approvals: approvalsRes.ok ? approvalsRes.value : [],
      cancelled,
    });
  }

  return {
    currentVersion,
    currentWasmHash,
    requiredApprovals,
    approvers,
    minUpgradeDelayLedgers,
    proposals: { ok: true, value: proposals },
  };
}

/**
 * Reads every governance getter concurrently (fixed number of calls, audit
 * log fetched in a single call). One failing read only marks that field.
 */
export async function getGovernanceSnapshot(read: ContractReader, auditLimit = AUDIT_PAGE_SIZE): Promise<GovernanceSnapshot> {
  const [admin, guardian, oracle, minBorrow, depositCap, borrowCap, closeFactorBps, liquidationThresholdBps, liquidationIncentiveBps, rateParams, maxFlashBps, audit] =
    await Promise.all([
      settle(read("get_admin"), toAddress),
      settle(read("get_guardian"), toAddress),
      settle(read("get_oracle"), toAddress),
      settle(read("get_min_borrow"), toBig),
      settle(read("get_deposit_cap"), toBig),
      settle(read("get_borrow_cap"), toBig),
      settle(read("get_close_factor"), toNum),
      settle(read("get_liquidation_threshold"), toNum),
      settle(read("get_liquidation_incentive"), toNum),
      settle(read("get_rate_params"), decodeRateParams),
      settle(read("get_max_flash_bps"), toNum),
      settle(read("get_governance_audit_entries", [nativeToScVal(auditLimit, { type: "u32" })]), decodeAuditEntries),
    ]);
  return { admin, guardian, oracle, minBorrow, depositCap, borrowCap, closeFactorBps, liquidationThresholdBps, liquidationIncentiveBps, rateParams, maxFlashBps, audit };
}

export const PARAM_CHANGE_SETTERS = [
  "set_rate_params",
  "set_deposit_cap",
  "set_min_borrow",
  "set_liquidation_threshold_bps",
  "set_close_factor_bps",
  "set_liquidation_incentive_bps",
] as const;

export type ParamChangeSetter = (typeof PARAM_CHANGE_SETTERS)[number];

export type ParamChangeProposal = {
  target: string;
  method: ParamChangeSetter;
  args: InvokeContractArgInput[];
  scValArgs: xdr.ScVal[];
  actionScVal: xdr.ScVal;
  diff: ParamDiff[];
};

const BPS_MIN = 0;
const BPS_MAX = 10_000;

function toUtf8Bytes(str: string): Uint8Array {
  return new Uint8Array(new TextEncoder().encode(str));
}

function assertValidBps(value: number, label: string): number {
  if (!Number.isInteger(value) || value < BPS_MIN || value > BPS_MAX) {
    throw new Error(`${label} must be an integer between ${BPS_MIN} and ${BPS_MAX} bps.`);
  }
  return value;
}

function parseNonNegativeBigInt(raw: bigint | number | string, label: string): bigint {
  let val: bigint;
  if (typeof raw === "bigint") {
    val = raw;
  } else if (typeof raw === "number") {
    if (!Number.isInteger(raw)) {
      throw new Error(`${label} must be a non-negative integer.`);
    }
    val = BigInt(raw);
  } else {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new Error(`${label} must be a non-negative integer.`);
    }
    val = BigInt(trimmed);
  }
  if (val < 0n) {
    throw new Error(`${label} must be >= 0.`);
  }
  return val;
}

function getCurrentLtvBps(current: Partial<GovernanceSnapshot> & { ltvBps?: number }): number | null {
  if (typeof current.ltvBps === "number" && Number.isFinite(current.ltvBps)) {
    return current.ltvBps;
  }
  if (current.rateParams?.ok && "ltv_bps" in current.rateParams.value) {
    const v = Number(current.rateParams.value.ltv_bps);
    if (Number.isFinite(v)) return v;
  }
  return null;
}

/**
 * Validates risk-parameter inputs against contract bounds, computes a before/after
 * diff using `diffParams`, and encodes the exact Soroban InvokeContract payload.
 */
export function buildParamChangeProposal(
  setter: ParamChangeSetter,
  current: Partial<GovernanceSnapshot> & { ltvBps?: number },
  next: Record<string, bigint | number | string>,
  target: string = config.lendingId,
  locale = "en"
): ParamChangeProposal {
  let prevMap: Record<string, bigint | number> | null = null;
  let nextMap: Record<string, bigint | number> = {};
  let args: InvokeContractArgInput[] = [];
  let scValArgs: xdr.ScVal[] = [];

  switch (setter) {
    case "set_deposit_cap": {
      const nextCap = parseNonNegativeBigInt(next.deposit_cap ?? next.value ?? "", "deposit_cap");
      prevMap = current.depositCap?.ok ? { deposit_cap: current.depositCap.value } : null;
      nextMap = { deposit_cap: nextCap };
      args = [{ type: "amount", value: nextCap.toString(), decimals: 0 }];
      scValArgs = [nativeToScVal(nextCap, { type: "i128" })];
      break;
    }
    case "set_min_borrow": {
      const nextMin = parseNonNegativeBigInt(next.min_borrow ?? next.value ?? "", "min_borrow");
      prevMap = current.minBorrow?.ok ? { min_borrow: current.minBorrow.value } : null;
      nextMap = { min_borrow: nextMin };
      args = [{ type: "amount", value: nextMin.toString(), decimals: 0 }];
      scValArgs = [nativeToScVal(nextMin, { type: "i128" })];
      break;
    }
    case "set_liquidation_threshold_bps": {
      const rawVal = next.liquidation_threshold_bps ?? next.value;
      const numVal = typeof rawVal === "bigint" ? Number(rawVal) : Number(rawVal);
      const valid = assertValidBps(numVal, "liquidation_threshold_bps");
      const currentLtv = getCurrentLtvBps(current);
      if (currentLtv !== null && valid <= currentLtv) {
        throw new Error(
          `liquidation_threshold_bps (${valid}) must be greater than current LTV (${currentLtv} bps).`
        );
      }
      prevMap = current.liquidationThresholdBps?.ok
        ? { liquidation_threshold_bps: current.liquidationThresholdBps.value }
        : null;
      nextMap = { liquidation_threshold_bps: valid };
      args = [{ type: "u32", value: valid }];
      scValArgs = [xdr.ScVal.scvU32(valid)];
      break;
    }
    case "set_close_factor_bps": {
      const rawVal = next.close_factor_bps ?? next.value;
      const numVal = typeof rawVal === "bigint" ? Number(rawVal) : Number(rawVal);
      const valid = assertValidBps(numVal, "close_factor_bps");
      prevMap = current.closeFactorBps?.ok ? { close_factor_bps: current.closeFactorBps.value } : null;
      nextMap = { close_factor_bps: valid };
      args = [{ type: "u32", value: valid }];
      scValArgs = [xdr.ScVal.scvU32(valid)];
      break;
    }
    case "set_liquidation_incentive_bps": {
      const rawVal = next.liquidation_incentive_bps ?? next.value;
      const numVal = typeof rawVal === "bigint" ? Number(rawVal) : Number(rawVal);
      const valid = assertValidBps(numVal, "liquidation_incentive_bps");
      prevMap = current.liquidationIncentiveBps?.ok
        ? { liquidation_incentive_bps: current.liquidationIncentiveBps.value }
        : null;
      nextMap = { liquidation_incentive_bps: valid };
      args = [{ type: "u32", value: valid }];
      scValArgs = [xdr.ScVal.scvU32(valid)];
      break;
    }
    case "set_rate_params": {
      const entries = Object.entries(next);
      if (entries.length === 0) {
        throw new Error("set_rate_params requires at least one parameter.");
      }
      const normalized: Record<string, bigint | number> = {};
      for (const [k, raw] of entries) {
        if (k.endsWith("_bps")) {
          const n = typeof raw === "bigint" ? Number(raw) : Number(raw);
          normalized[k] = assertValidBps(n, k);
        } else {
          normalized[k] = parseNonNegativeBigInt(raw, k);
        }
      }
      prevMap = current.rateParams?.ok ? current.rateParams.value : null;
      nextMap = normalized;
      scValArgs = [nativeToScVal(normalized)];
      break;
    }
    default:
      throw new Error(`Unsupported setter: ${String(setter)}`);
  }

  const diff = diffParams(prevMap, nextMap, locale);

  const targetScVal = target
    ? new Address(target).toScVal()
    : xdr.ScVal.scvVoid();

  const actionScVal = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol(toUtf8Bytes("InvokeContract") as any),
    targetScVal,
    xdr.ScVal.scvSymbol(toUtf8Bytes(setter) as any),
    xdr.ScVal.scvVec(scValArgs),
  ]);

  return {
    target,
    method: setter,
    args,
    scValArgs,
    actionScVal,
    diff,
  };
}
