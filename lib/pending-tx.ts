/**
 * Persistent pending-transaction store.
 *
 * Writes one record per submitted transaction to localStorage immediately
 * after a Soroban hash is returned and before polling starts.  On reload, any
 * record still in "pending" status can be resumed.
 *
 * Storage layout (v1):
 *   Key:   stellarlend-pending-tx:v1:<network>:<address>
 *   Value: { v: 1, txs: PendingTxEntry[] }
 *
 * Safety rules:
 *  - Storage unavailable or corrupt → no crash; feature silently degrades.
 *  - Different networks and addresses never share entries.
 *  - Entries older than PRUNE_AGE_MS (24 h) are pruned on every write/read.
 *  - A duplicate is defined as: same address + same action + same asset with
 *    any entry still in "pending" status.
 */

import type { LendingAction, LendingTxStatus } from "@/lib/lending-client";

// ─── constants ────────────────────────────────────────────────────────────────

export const PENDING_TX_VERSION = 1 as const;
export const PRUNE_AGE_MS = 24 * 60 * 60 * 1_000; // 24 hours
/** A polling lock whose heartbeat is older than this is considered stale. */
export const POLL_LOCK_STALE_MS = 10_000;

// ─── types ────────────────────────────────────────────────────────────────────

export type PendingTxKind =
  | LendingAction
  | "swap"
  | "addLiquidity"
  | "removeLiquidity"
  | "approveProposal"
  | "executeProposal"
  | "liquidate"
  | "setPause";

export type PendingTxEntry = {
  /** Transaction hash returned by sendTransaction. */
  hash: string;
  action: PendingTxKind;
  /** Asset symbol (e.g. "XLM"). */
  asset: string;
  /** Raw amount in base units as a decimal string (bigint-serialisable). */
  amount: string;
  /** Unix timestamp (ms) when sendTransaction returned the hash. */
  submittedAt: number;
  status: LendingTxStatus;
  /** Error message if status is "failed" or "timeout". */
  errorMessage?: string;
  /** Unix timestamp (ms) of the last status change, used to merge cross-tab updates. */
  updatedAt?: number;
  /** Identifier of the tab currently polling this hash (polling lock owner). */
  pollingTab?: string;
  /** Unix timestamp (ms) of the last heartbeat from the polling tab. */
  pollingHeartbeatAt?: number;
};

type StoredV1 = { v: 1; txs: PendingTxEntry[] };

const TAB_ID_RANDOM = () => Math.random().toString(36).slice(2, 10);

/**
 * Generate a unique identifier for a polling tab.  Uses `crypto.randomUUID`
 * when available and falls back to a timestamp + random suffix.
 */
export function createTabId(): string {
  let suffix: string;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    suffix = crypto.randomUUID();
  } else {
    suffix = TAB_ID_RANDOM();
  }
  return `tab-${Date.now().toString(36)}-${suffix}`;
}

// ─── storage key ─────────────────────────────────────────────────────────────

export function pendingTxStorageKey(network: string, address: string): string {
  return `stellarlend-pending-tx:v1:${network}:${address}`;
}

// ─── schema validation ────────────────────────────────────────────────────────

function isEntry(x: unknown): x is PendingTxEntry {
  if (typeof x !== "object" || x === null) return false;
  const e = x as Record<string, unknown>;
  return (
    typeof e.hash === "string" && e.hash.length > 0 &&
    typeof e.action === "string" &&
    typeof e.asset === "string" &&
    typeof e.amount === "string" &&
    typeof e.submittedAt === "number" &&
    typeof e.status === "string"
  );
}

function isStoredV1(data: unknown): data is StoredV1 {
  if (typeof data !== "object" || data === null) return false;
  const d = data as Record<string, unknown>;
  return d.v === 1 && Array.isArray(d.txs);
}

// ─── pruning ─────────────────────────────────────────────────────────────────

function prune(entries: PendingTxEntry[], now = Date.now()): PendingTxEntry[] {
  return entries.filter((e) => now - e.submittedAt < PRUNE_AGE_MS);
}

// ─── merge / status precedence ───────────────────────────────────────────────

function isTerminalStatus(status: LendingTxStatus): boolean {
  return status !== "pending";
}

function entryTimestamp(entry: PendingTxEntry): number {
  return entry.updatedAt ?? entry.submittedAt;
}

/**
 * Pick the winning version of a single entry.  A terminal status
 * (`confirmed`/`failed`/`timeout`/`cancelled`) always beats `pending`; two
 * entries with the same precedence are resolved by the newest timestamp
 * (ties favour `b`).
 */
function pickEntry(a: PendingTxEntry, b: PendingTxEntry): PendingTxEntry {
  const aTerminal = isTerminalStatus(a.status);
  const bTerminal = isTerminalStatus(b.status);
  let winner: PendingTxEntry;
  let loser: PendingTxEntry;
  if (aTerminal !== bTerminal) {
    winner = aTerminal ? a : b;
    loser = aTerminal ? b : a;
  } else {
    const aTime = entryTimestamp(a);
    const bTime = entryTimestamp(b);
    if (aTime > bTime) {
      winner = a;
      loser = b;
    } else {
      winner = b;
      loser = a;
    }
  }
  // Don't drop a live polling lock just because a stale snapshot omitted it.
  if (
    winner.status === "pending" &&
    winner.pollingTab === undefined &&
    loser.pollingTab !== undefined
  ) {
    return {
      ...winner,
      pollingTab: loser.pollingTab,
      pollingHeartbeatAt: loser.pollingHeartbeatAt,
    };
  }
  return winner;
}

/**
 * Merge two entry lists by hash, keeping the newest status per hash.
 * `confirmed`/`failed` (and other terminal states) beat `pending`.
 */
export function mergePendingTxs(
  a: PendingTxEntry[],
  b: PendingTxEntry[],
): PendingTxEntry[] {
  const byHash = new Map<string, PendingTxEntry>();
  for (const entry of a) {
    byHash.set(entry.hash, entry);
  }
  for (const entry of b) {
    const existing = byHash.get(entry.hash);
    byHash.set(entry.hash, existing ? pickEntry(existing, entry) : entry);
  }
  return Array.from(byHash.values());
}

// ─── safe localStorage helpers ───────────────────────────────────────────────

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Quota exceeded or storage unavailable — degrade silently.
  }
}

function safeRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore.
  }
}

function writePendingTxsRaw(
  network: string,
  address: string,
  entries: PendingTxEntry[],
  now = Date.now(),
): void {
  const key = pendingTxStorageKey(network, address);
  const pruned = prune(entries, now);
  if (pruned.length === 0) {
    safeRemove(key);
    return;
  }
  const payload: StoredV1 = { v: PENDING_TX_VERSION, txs: pruned };
  safeSet(key, JSON.stringify(payload));
}

// ─── public API ──────────────────────────────────────────────────────────────

/**
 * Load all entries for the given network+address combination, pruning stale
 * entries.  Returns an empty array when storage is unavailable or corrupt.
 */
export function loadPendingTxs(
  network: string,
  address: string,
  now = Date.now(),
): PendingTxEntry[] {
  const key = pendingTxStorageKey(network, address);
  const raw = safeGet(key);
  if (raw === null) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Corrupt JSON — clear the slot and start fresh.
    safeRemove(key);
    return [];
  }

  if (!isStoredV1(parsed)) {
    safeRemove(key);
    return [];
  }

  // Filter out malformed entries before pruning.
  const valid = parsed.txs.filter(isEntry);
  return prune(valid, now);
}

/**
 * Persist entries for a network+address combination, merging with whatever is
 * already in storage so a stale array from another tab cannot overwrite newer
 * statuses.  Entries older than 24 h are pruned before writing.  Passing an
 * empty array clears the slot.
 */
export function savePendingTxs(
  network: string,
  address: string,
  entries: PendingTxEntry[],
  now = Date.now(),
): void {
  if (entries.length === 0) {
    writePendingTxsRaw(network, address, [], now);
    return;
  }
  const existing = loadPendingTxs(network, address, now);
  const merged = mergePendingTxs(existing, entries);
  writePendingTxsRaw(network, address, merged, now);
}

/**
 * Write a single new entry.  If an entry with the same hash already exists the
 * newest status wins (terminal statuses beat pending).
 */
export function upsertPendingTx(
  network: string,
  address: string,
  entry: PendingTxEntry,
  now = Date.now(),
): void {
  savePendingTxs(network, address, [entry], now);
}

/**
 * Update status (and optionally errorMessage) for an entry identified by hash.
 * No-ops silently if the entry is not found.  Terminal updates release the
 * polling lock so another tab may take over.
 */
export function updatePendingTxStatus(
  network: string,
  address: string,
  hash: string,
  status: LendingTxStatus,
  errorMessage?: string,
  now = Date.now(),
): void {
  const existing = loadPendingTxs(network, address, now);
  let found = false;
  const updated = existing.map((e) => {
    if (e.hash !== hash) return e;
    found = true;
    const next: PendingTxEntry = {
      ...e,
      status,
      updatedAt: now,
      ...(errorMessage !== undefined ? { errorMessage } : {}),
    };
    if (isTerminalStatus(status)) {
      delete next.pollingTab;
      delete next.pollingHeartbeatAt;
    }
    return next;
  });
  if (!found) return;
  savePendingTxs(network, address, updated, now);
}

/**
 * Remove a single entry by hash.  Removal bypasses merge-on-write so the entry
 * is actually deleted.
 */
export function removePendingTx(
  network: string,
  address: string,
  hash: string,
  now = Date.now(),
): void {
  const existing = loadPendingTxs(network, address, now);
  writePendingTxsRaw(
    network,
    address,
    existing.filter((e) => e.hash !== hash),
    now,
  );
}

// ─── polling lock ────────────────────────────────────────────────────────────

function replaceEntry(
  entries: PendingTxEntry[],
  updated: PendingTxEntry,
): PendingTxEntry[] {
  return entries.map((e) => (e.hash === updated.hash ? updated : e));
}

/**
 * Try to take the polling lock for `hash` on behalf of `tabId`.
 *
 * Returns `true` when this tab now owns the lock (including when re-acquiring
 * its own lock or taking over a stale lock older than POLL_LOCK_STALE_MS).
 * Returns `false` when another tab holds a fresh lock or the entry is unknown.
 */
export function acquirePollingLock(
  network: string,
  address: string,
  hash: string,
  tabId: string,
  now = Date.now(),
): boolean {
  const existing = loadPendingTxs(network, address, now);
  const entry = existing.find((e) => e.hash === hash);
  if (!entry) return false;

  const owner = entry.pollingTab;
  const heartbeat = entry.pollingHeartbeatAt ?? 0;
  const isStale = now - heartbeat >= POLL_LOCK_STALE_MS;
  if (owner && owner !== tabId && !isStale) return false;

  const locked: PendingTxEntry = {
    ...entry,
    pollingTab: tabId,
    pollingHeartbeatAt: now,
  };
  writePendingTxsRaw(network, address, replaceEntry(existing, locked), now);
  return true;
}

/**
 * Refresh the heartbeat timestamp for a lock owned by `tabId`.
 */
export function refreshPollingLock(
  network: string,
  address: string,
  hash: string,
  tabId: string,
  now = Date.now(),
): boolean {
  const existing = loadPendingTxs(network, address, now);
  const entry = existing.find((e) => e.hash === hash);
  if (!entry || entry.pollingTab !== tabId) return false;

  const refreshed: PendingTxEntry = { ...entry, pollingHeartbeatAt: now };
  writePendingTxsRaw(network, address, replaceEntry(existing, refreshed), now);
  return true;
}

/**
 * Release the polling lock if it is owned by `tabId`.
 */
export function releasePollingLock(
  network: string,
  address: string,
  hash: string,
  tabId: string,
  now = Date.now(),
): void {
  const existing = loadPendingTxs(network, address, now);
  const entry = existing.find((e) => e.hash === hash);
  if (!entry || entry.pollingTab !== tabId) return;

  const released: PendingTxEntry = { ...entry };
  delete released.pollingTab;
  delete released.pollingHeartbeatAt;
  writePendingTxsRaw(network, address, replaceEntry(existing, released), now);
}

/**
 * Returns true when there is already a pending entry for the same
 * address + action + asset combination — used to block duplicate submissions.
 */
export function hasDuplicatePending(
  network: string,
  address: string,
  action: PendingTxKind,
  asset: string,
  now = Date.now(),
): boolean {
  const entries = loadPendingTxs(network, address, now);
  return entries.some(
    (e) => e.status === "pending" && e.action === action && e.asset === asset,
  );
}
