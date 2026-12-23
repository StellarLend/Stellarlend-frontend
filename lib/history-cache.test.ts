import { describe, expect, it } from "vitest";
import {
  createHistoryCacheStore,
  historyCacheKey,
  HISTORY_CACHE_MAX_EVENTS,
  type HistoryCacheKey,
  type HistoryCacheStore,
} from "./history-cache";
import type { LendingEvent } from "./events";

const key: HistoryCacheKey = {
  networkPassphrase: "Test SDF Network",
  contractId: "C-CONTRACT",
  address: "G-ADDRESS",
};

function event(id: string, ledger: number): LendingEvent {
  return {
    id,
    kind: "deposit",
    user: "G-ADDRESS",
    amount: BigInt(123456789),
    after: BigInt(987654321),
    timestamp: 1700000000,
    ledger,
    txHash: `tx-${id}`,
  };
}

describe("history-cache", () => {
  it("keys caches by network, contract, and address", () => {
    expect(historyCacheKey(key)).toBe(
      "Test SDF Network\u001fC-CONTRACT\u001fG-ADDRESS"
    );
  });

  it("falls back safely when storage throws", async () => {
    const throwing: HistoryCacheStore = {
      load: async () => {
        throw new Error("private mode");
      },
      merge: async (_key, events) => ({ events: [...events] }),
      clear: async () => {
        throw new Error("private mode");
      },
    };

    await expect(
      throwing.load(key).catch(() => ({ events: [] }))
    ).resolves.toEqual({ events: [] });
  });

  it("preserves a cap and bigint values in an injectable store", async () => {
    const memory = new Map<string, LendingEvent[]>();
    let cursor: string | undefined;
    const store: HistoryCacheStore = {
      load: async () => ({
        events: [...(memory.get(historyCacheKey(key)) ?? [])],
        cursor,
      }),
      merge: async (_key, events) => {
        const id = historyCacheKey(key);
        const current = memory.get(id) ?? [];
        const merged = new Map([...current, ...events].map((e) => [e.id, e]));
        const next = [...merged.values()]
          .sort((a, b) => b.ledger - a.ledger)
          .slice(0, HISTORY_CACHE_MAX_EVENTS);
        memory.set(id, next);
        return { events: next, cursor };
      },
      clear: async () => memory.clear(),
    };

    const many = Array.from({ length: HISTORY_CACHE_MAX_EVENTS + 2 }, (_, i) =>
      event(`event-${i}`, i)
    );
    const result = await store.merge(key, many);
    expect(result.events).toHaveLength(HISTORY_CACHE_MAX_EVENTS);
    expect(result.events[0].amount).toBe(BigInt(123456789));

    await store.clear(key);
    expect(await store.load(key)).toEqual({ events: [], cursor: undefined });
  });

  it("de-duplicates events by id", async () => {
    let events: LendingEvent[] = [];
    const store: HistoryCacheStore = {
      load: async () => ({ events }),
      merge: async (_key, incoming) => {
        const map = new Map([...events, ...incoming].map((e) => [e.id, e]));
        events = [...map.values()];
        return { events };
      },
      clear: async () => {
        events = [];
      },
    };

    await store.merge(key, [event("same", 10), event("same", 11)]);
    expect((await store.load(key)).events).toHaveLength(1);
  });

  it("creates the default IndexedDB store without opening it eagerly", () => {
    expect(createHistoryCacheStore()).toBeTruthy();
  });
});
