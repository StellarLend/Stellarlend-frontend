import type { LendingEvent } from "@/lib/events";

export const HISTORY_CACHE_DB_NAME = "stellarlend-history";
export const HISTORY_CACHE_STORE_NAME = "lending-events";
export const HISTORY_CACHE_DB_VERSION = 1;
export const HISTORY_CACHE_MAX_EVENTS = 5_000;

export type HistoryCacheKey = {
  networkPassphrase: string;
  contractId: string;
  address: string;
};

export type HistoryCacheMetadata = {
  cursor?: string;
  highestLedger?: number;
  oldestRpcLedger?: number;
  latestRpcLedger?: number;
};

export type HistoryCacheSnapshot = HistoryCacheMetadata & {
  events: LendingEvent[];
};

export type HistoryCacheStore = {
  load: (key: HistoryCacheKey) => Promise<HistoryCacheSnapshot>;
  merge: (
    key: HistoryCacheKey,
    events: readonly LendingEvent[],
    metadata?: HistoryCacheMetadata
  ) => Promise<HistoryCacheSnapshot>;
  clear: (key: HistoryCacheKey) => Promise<void>;
};

type StoredLendingEvent = Omit<LendingEvent, "amount" | "after"> & {
  amount: string;
  after: string;
};

type StoredSnapshot = HistoryCacheMetadata & {
  v: typeof HISTORY_CACHE_DB_VERSION;
  events: StoredLendingEvent[];
};

export function historyCacheKey(options: HistoryCacheKey): string {
  return [
    options.networkPassphrase,
    options.contractId,
    options.address,
  ].join("\u001f");
}

function serializeEvent(event: LendingEvent): StoredLendingEvent {
  return {
    ...event,
    amount: event.amount.toString(),
    after: event.after.toString(),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function deserializeEvent(value: unknown): LendingEvent | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== "string" ||
    typeof value.user !== "string" ||
    typeof value.kind !== "string" ||
    !["deposit", "withdraw", "borrow", "repay"].includes(value.kind) ||
    typeof value.amount !== "string" ||
    typeof value.after !== "string" ||
    typeof value.timestamp !== "number" ||
    typeof value.ledger !== "number" ||
    typeof value.txHash !== "string"
  ) {
    return null;
  }

  try {
    return {
      id: value.id,
      kind: value.kind as LendingEvent["kind"],
      user: value.user,
      amount: BigInt(value.amount),
      after: BigInt(value.after),
      timestamp: value.timestamp,
      ledger: value.ledger,
      txHash: value.txHash,
      transactionIndex:
        typeof value.transactionIndex === "number" ? value.transactionIndex : undefined,
      operationIndex:
        typeof value.operationIndex === "number" ? value.operationIndex : undefined,
    };
  } catch {
    return null;
  }
}

function sortEvents(events: readonly LendingEvent[]): LendingEvent[] {
  return [...events].sort(
    (a, b) =>
      b.ledger - a.ledger ||
      (b.transactionIndex ?? 0) - (a.transactionIndex ?? 0) ||
      (b.operationIndex ?? 0) - (a.operationIndex ?? 0)
  );
}

function mergeEvents(
  current: readonly LendingEvent[],
  incoming: readonly LendingEvent[]
): LendingEvent[] {
  const map = new Map(current.map((event) => [event.id, event]));
  for (const event of incoming) map.set(event.id, event);

  const merged = sortEvents([...map.values()]);
  if (merged.length <= HISTORY_CACHE_MAX_EVENTS) return merged;
  return merged.slice(0, HISTORY_CACHE_MAX_EVENTS);
}

function finiteLedger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let opened = false;
    const request = factory.open(HISTORY_CACHE_DB_NAME, HISTORY_CACHE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(HISTORY_CACHE_STORE_NAME)) {
        db.createObjectStore(HISTORY_CACHE_STORE_NAME, { keyPath: "key" });
      }
    };
    request.onsuccess = () => {
      opened = true;
      resolve(request.result);
    };
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open IndexedDB"));
    request.onblocked = () => {
      if (!opened) reject(new Error("IndexedDB open was blocked"));
    };
  });
}

async function readSnapshot(db: IDBDatabase, key: string): Promise<HistoryCacheSnapshot> {
  const tx = db.transaction(HISTORY_CACHE_STORE_NAME, "readonly");
  const request = tx.objectStore(HISTORY_CACHE_STORE_NAME).get(key);
  const raw = await requestToPromise(request);
  if (!isRecord(raw) || raw.v !== HISTORY_CACHE_DB_VERSION || !Array.isArray(raw.events)) {
    return { events: [] };
  }

  const events = raw.events
    .map(deserializeEvent)
    .filter((event): event is LendingEvent => event !== null);

  return {
    events: mergeEvents([], events),
    cursor: typeof raw.cursor === "string" ? raw.cursor : undefined,
    highestLedger: finiteLedger(raw.highestLedger),
    oldestRpcLedger: finiteLedger(raw.oldestRpcLedger),
    latestRpcLedger: finiteLedger(raw.latestRpcLedger),
  };
}

async function writeSnapshot(
  db: IDBDatabase,
  key: string,
  snapshot: StoredSnapshot
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(HISTORY_CACHE_STORE_NAME, "readwrite");
    tx.objectStore(HISTORY_CACHE_STORE_NAME).put({ key, ...snapshot });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not write IndexedDB"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export function createHistoryCacheStore(
  injectedFactory?: IDBFactory
): HistoryCacheStore {
  const getFactory = (): IDBFactory => {
    if (injectedFactory) return injectedFactory;
    if (typeof indexedDB === "undefined") {
      throw new Error("IndexedDB is unavailable");
    }
    return indexedDB;
  };

  const load = async (keyOptions: HistoryCacheKey): Promise<HistoryCacheSnapshot> => {
    try {
      const db = await openDatabase(getFactory());
      try {
        return await readSnapshot(db, historyCacheKey(keyOptions));
      } finally {
        db.close();
      }
    } catch {
      return { events: [] };
    }
  };

  const merge = async (
    keyOptions: HistoryCacheKey,
    incoming: readonly LendingEvent[],
    metadata: HistoryCacheMetadata = {}
  ): Promise<HistoryCacheSnapshot> => {
    try {
      const db = await openDatabase(getFactory());
      try {
        const key = historyCacheKey(keyOptions);
        const existing = await readSnapshot(db, key);
        const events = mergeEvents(existing.events, incoming);
        const highestLedger =
          incoming.length > 0
            ? Math.max(
                metadata.highestLedger ?? 0,
                existing.highestLedger ?? 0,
                ...incoming.map((event) => event.ledger)
              )
            : metadata.highestLedger ?? existing.highestLedger;
        const snapshot: StoredSnapshot = {
          v: HISTORY_CACHE_DB_VERSION,
          events: events.map(serializeEvent),
          cursor: metadata.cursor ?? existing.cursor,
          highestLedger,
          oldestRpcLedger:
            metadata.oldestRpcLedger !== undefined
              ? metadata.oldestRpcLedger
              : existing.oldestRpcLedger,
          latestRpcLedger:
            metadata.latestRpcLedger !== undefined
              ? metadata.latestRpcLedger
              : existing.latestRpcLedger,
        };
        await writeSnapshot(db, key, snapshot);
        return {
          events,
          cursor: snapshot.cursor,
          highestLedger: snapshot.highestLedger,
          oldestRpcLedger: snapshot.oldestRpcLedger,
          latestRpcLedger: snapshot.latestRpcLedger,
        };
      } finally {
        db.close();
      }
    } catch {
      return {
        events: mergeEvents([], incoming),
        cursor: metadata.cursor,
        highestLedger: metadata.highestLedger,
        oldestRpcLedger: metadata.oldestRpcLedger,
        latestRpcLedger: metadata.latestRpcLedger,
      };
    }
  };

  const clear = async (keyOptions: HistoryCacheKey): Promise<void> => {
    try {
      const db = await openDatabase(getFactory());
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(HISTORY_CACHE_STORE_NAME, "readwrite");
          tx.objectStore(HISTORY_CACHE_STORE_NAME).delete(historyCacheKey(keyOptions));
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error("Could not clear IndexedDB"));
          tx.onabort = () => reject(tx.error ?? new Error("IndexedDB clear aborted"));
        });
      } finally {
        db.close();
      }
    } catch {
      // Storage unavailable/private mode: the UI remains RPC-only.
    }
  };

  return { load, merge, clear };
}

export const historyCache = createHistoryCacheStore();
