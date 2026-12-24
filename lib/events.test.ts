// @vitest-environment node
import { Address, nativeToScVal, rpc } from "@stellar/stellar-sdk";
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  LENDING_EVENT_TOPICS,
  decodeLendingEvent,
  formatLendingAmount,
  formatRelativeTime,
  getLendingEvents,
  getTxExplorerUrl,
  topicFilters,
  type RawEventRecord,
} from "./events";
import { FLASH_EVENT_TOPICS } from "./flash-events";
import eventFixtures from "./events.fixtures.json";
import topicSnapshot from "./events.topics.snapshot.json";

const userA = Address.fromString("GA5WUJ54Z23KILLCUOUNAKTPBVZWKMQVO4O6EQ5GHLAERIMLLHNCSKYH");
const userB = Address.fromString("GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const timestamp = BigInt(1_700_000_000);

type FixtureSchema = Record<string, ["symbol", "u32" | "address" | "i128" | "u64"]>;

const depositWithdrawSchema: FixtureSchema = {
  schema_version: ["symbol", "u32"],
  user: ["symbol", "address"],
  amount: ["symbol", "i128"],
  new_balance: ["symbol", "i128"],
  timestamp: ["symbol", "u64"],
};

const borrowRepaySchema: FixtureSchema = {
  schema_version: ["symbol", "u32"],
  user: ["symbol", "address"],
  amount: ["symbol", "i128"],
  new_debt: ["symbol", "i128"],
  timestamp: ["symbol", "u64"],
};

function makeFixture(
  eventName: string,
  data: Record<string, unknown>,
  schema: FixtureSchema,
  overrides?: Partial<RawEventRecord>
): RawEventRecord {
  return {
    id: `${eventName}-fixture-id`,
    ledger: 100500,
    transactionIndex: 2,
    operationIndex: 1,
    ledgerClosedAt: "2023-11-14T22:13:20Z",
    txHash: "f".repeat(64),
    topic: [nativeToScVal(eventName, { type: "symbol" })],
    value: nativeToScVal(data, { type: schema }),
    ...overrides,
  };
}

describe("lib/events", () => {
  describe("decodeLendingEvent", () => {
    it("decodes DepositEvent fixture", () => {
      const event = makeFixture(
        "DepositEvent",
        {
          schema_version: 1,
          user: userA,
          amount: BigInt(50_000_000), // 5.0
          new_balance: BigInt(150_000_000), // 15.0
          timestamp,
        },
        depositWithdrawSchema
      );

      const decoded = decodeLendingEvent(event, userA.toString());
      expect(decoded).not.toBeNull();
      expect(decoded).toEqual({
        id: "DepositEvent-fixture-id",
        kind: "deposit",
        user: userA.toString(),
        amount: BigInt(50_000_000),
        after: BigInt(150_000_000),
        timestamp: 1_700_000_000,
        ledger: 100500,
        txHash: "f".repeat(64),
        transactionIndex: 2,
        operationIndex: 1,
      });
    });

    it("decodes WithdrawEvent fixture", () => {
      const event = makeFixture(
        "WithdrawEvent",
        {
          schema_version: 1,
          user: userA,
          amount: BigInt(20_000_000),
          new_balance: BigInt(130_000_000),
          timestamp,
        },
        depositWithdrawSchema
      );

      const decoded = decodeLendingEvent(event, userA.toString());
      expect(decoded).not.toBeNull();
      expect(decoded).toMatchObject({
        kind: "withdraw",
        user: userA.toString(),
        amount: BigInt(20_000_000),
        after: BigInt(130_000_000),
      });
    });

    it("decodes BorrowEvent fixture", () => {
      const event = makeFixture(
        "BorrowEvent",
        {
          schema_version: 1,
          user: userA,
          amount: BigInt(80_000_000),
          new_debt: BigInt(80_000_000),
          timestamp,
        },
        borrowRepaySchema
      );

      const decoded = decodeLendingEvent(event, userA.toString());
      expect(decoded).not.toBeNull();
      expect(decoded).toMatchObject({
        kind: "borrow",
        user: userA.toString(),
        amount: BigInt(80_000_000),
        after: BigInt(80_000_000),
      });
    });

    it("decodes RepayEvent fixture", () => {
      const event = makeFixture(
        "RepayEvent",
        {
          schema_version: 1,
          user: userA,
          amount: BigInt(30_000_000),
          new_debt: BigInt(50_000_000),
          timestamp,
        },
        borrowRepaySchema
      );

      const decoded = decodeLendingEvent(event, userA.toString());
      expect(decoded).not.toBeNull();
      expect(decoded).toMatchObject({
        kind: "repay",
        user: userA.toString(),
        amount: BigInt(30_000_000),
        after: BigInt(50_000_000),
      });
    });

    it("skips events for other users", () => {
      const event = makeFixture(
        "DepositEvent",
        {
          schema_version: 1,
          user: userB,
          amount: BigInt(10_000_000),
          new_balance: BigInt(10_000_000),
          timestamp,
        },
        depositWithdrawSchema
      );

      const decoded = decodeLendingEvent(event, userA.toString());
      expect(decoded).toBeNull();
    });

    it("skips unknown schema_version and logs warning", () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const event = makeFixture(
        "DepositEvent",
        {
          schema_version: 2,
          user: userA,
          amount: BigInt(10_000_000),
          new_balance: BigInt(10_000_000),
          timestamp,
        },
        depositWithdrawSchema
      );

      const decoded = decodeLendingEvent(event, userA.toString());
      expect(decoded).toBeNull();
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it("preserves very large i128 amounts as bigint", () => {
      const largeAmount = BigInt("123456789012345678901234567890");
      const largeAfter = BigInt("987654321098765432109876543210");

      const event = makeFixture(
        "DepositEvent",
        {
          schema_version: 1,
          user: userA,
          amount: largeAmount,
          new_balance: largeAfter,
          timestamp,
        },
        depositWithdrawSchema
      );

      const decoded = decodeLendingEvent(event, userA.toString());
      expect(decoded).not.toBeNull();
      expect(decoded?.amount).toBe(largeAmount);
      expect(decoded?.after).toBe(largeAfter);
      expect(typeof decoded?.amount).toBe("bigint");
      expect(typeof decoded?.after).toBe("bigint");
    });

    it("decodes current two-segment Deposit event with [sym('Deposit'), addr] topics", () => {
      const decoded = decodeLendingEvent(
        eventFixtures.lending.current.deposit as RawEventRecord,
        eventFixtures.meta.userA
      );
      expect(decoded).toEqual({
        id: "deposit-current-1",
        kind: "deposit",
        user: eventFixtures.meta.userA,
        amount: BigInt(50_000_000),
        after: BigInt(150_000_000),
        timestamp: eventFixtures.meta.timestamp,
        ledger: 100501,
        txHash: "1".repeat(64),
        transactionIndex: 2,
        operationIndex: 1,
      });
    });

    it("decodes all current two-segment base64 lending fixtures", () => {
      const withdraw = decodeLendingEvent(eventFixtures.lending.current.withdraw as RawEventRecord);
      const borrow = decodeLendingEvent(eventFixtures.lending.current.borrow as RawEventRecord);
      const repay = decodeLendingEvent(eventFixtures.lending.current.repay as RawEventRecord);

      expect(withdraw).toMatchObject({
        kind: "withdraw",
        user: eventFixtures.meta.userA,
        amount: BigInt(20_000_000),
        after: BigInt(130_000_000),
      });
      expect(borrow).toMatchObject({
        kind: "borrow",
        user: eventFixtures.meta.userA,
        amount: BigInt(80_000_000),
        after: BigInt(80_000_000),
      });
      expect(repay).toMatchObject({
        kind: "repay",
        user: eventFixtures.meta.userA,
        amount: BigInt(30_000_000),
        after: BigInt(50_000_000),
      });
    });

    it("still decodes legacy base64 DepositEvent and other *Event fixtures", () => {
      const deposit = decodeLendingEvent(
        eventFixtures.lending.legacy.deposit as RawEventRecord,
        eventFixtures.meta.userA
      );
      const withdraw = decodeLendingEvent(eventFixtures.lending.legacy.withdraw as RawEventRecord);
      const borrow = decodeLendingEvent(eventFixtures.lending.legacy.borrow as RawEventRecord);
      const repay = decodeLendingEvent(eventFixtures.lending.legacy.repay as RawEventRecord);

      expect(deposit).toMatchObject({
        id: "deposit-legacy-1",
        kind: "deposit",
        user: eventFixtures.meta.userA,
        amount: BigInt(50_000_000),
        after: BigInt(150_000_000),
      });
      expect(withdraw?.kind).toBe("withdraw");
      expect(borrow?.kind).toBe("borrow");
      expect(repay?.kind).toBe("repay");
    });
  });

  describe("topicFilters", () => {
    it("uses symbol ScVal XDR with wildcard user segment when no user is given", () => {
      const filters = topicFilters();
      const expectedCurrent = LENDING_EVENT_TOPICS.current.map((name) => [
        nativeToScVal(name, { type: "symbol" }).toXDR("base64"),
        "*",
      ]);
      const expectedLegacy = LENDING_EVENT_TOPICS.legacy.map((name) => [
        nativeToScVal(name, { type: "symbol" }).toXDR("base64"),
      ]);

      expect(filters).toEqual([...expectedCurrent, ...expectedLegacy]);
    });

    it("puts the user address XDR in segment 2 when a user address is provided", () => {
      const userAddrXdr = userA.toScVal().toXDR("base64");
      const filters = topicFilters(userA.toString());

      for (const name of LENDING_EVENT_TOPICS.current) {
        const symXdr = nativeToScVal(name, { type: "symbol" }).toXDR("base64");
        expect(filters).toContainEqual([symXdr, userAddrXdr]);
      }
      for (const name of LENDING_EVENT_TOPICS.legacy) {
        const symXdr = nativeToScVal(name, { type: "symbol" }).toXDR("base64");
        expect(filters).toContainEqual([symXdr]);
      }
    });
  });

  describe("event topics snapshot drift check", () => {
    it("matches lib/events.topics.snapshot.json exactly", () => {
      expect({
        lending: {
          current: [...LENDING_EVENT_TOPICS.current],
          legacy: [...LENDING_EVENT_TOPICS.legacy],
        },
        flash: {
          current: [...FLASH_EVENT_TOPICS.current],
          legacy: [...FLASH_EVENT_TOPICS.legacy],
        },
      }).toEqual({
        lending: topicSnapshot.lending,
        flash: topicSnapshot.flash,
      });
    });

    it("detects drift when a topic name is removed", () => {
      const truncated = LENDING_EVENT_TOPICS.current.slice(1);
      expect(truncated).not.toEqual(topicSnapshot.lending.current);
    });
  });

  describe("formatLendingAmount", () => {
    it("formats 7-decimal amounts accurately", () => {
      expect(formatLendingAmount(BigInt(0))).toBe("0");
      expect(formatLendingAmount(BigInt(10_000_000))).toBe("1");
      expect(formatLendingAmount(BigInt(15_000_000))).toBe("1.5");
      expect(formatLendingAmount(BigInt(12_345_678))).toBe("1.2345678");
      expect(formatLendingAmount(BigInt(100_000_000_000_000))).toBe("10,000,000");
    });
  });

  describe("formatRelativeTime", () => {
    it("formats relative time correctly", () => {
      const now = 1_700_000_120 * 1000;
      const formatted = formatRelativeTime(1_700_000_000, "en", now);
      expect(formatted).toBe("2 minutes ago");
    });
  });

  describe("getTxExplorerUrl", () => {
    it("generates correct stellar.expert URL", () => {
      const url = getTxExplorerUrl("abc123hash");
      expect(url).toContain("stellar.expert/explorer/");
      expect(url).toContain("/tx/abc123hash");
    });
  });

  describe("getLendingEvents cursor & retention error handling", () => {
    beforeEach(() => {
      vi.restoreAllMocks();
    });

    it("passes cursor and pagination options to RPC getEvents", async () => {
      const mockGetEvents = vi.spyOn(rpc.Server.prototype, "getEvents").mockResolvedValue({
        events: [],
        cursor: "next-cursor-token",
        latestLedger: 200,
      } as unknown as rpc.Api.GetEventsResponse);
      vi.spyOn(rpc.Server.prototype, "getHealth").mockResolvedValue({
        status: "healthy",
        oldestLedger: 100,
        latestLedger: 200,
        ledgerRetentionWindow: 100,
      } as unknown as rpc.Api.GetHealthResponse);
      vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
        id: "ledger-id",
        protocolVersion: "20",
        sequence: 200,
      } as unknown as rpc.Api.GetLatestLedgerResponse);

      const result = await getLendingEvents({
        contractId: "CC4A6A46O2KQA7KEMOFK3TQ4YRSLCJ4ZP26SQWXIKNF4DTEX3BOL2HF6",
        cursor: "test-cursor-123",
        limit: 10,
        user: userA.toString(),
      });

      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.objectContaining({
          cursor: "test-cursor-123",
          limit: 10,
        })
      );
      const sentRequest = mockGetEvents.mock.calls[0]?.[0];
      const sentTopics = sentRequest?.filters?.flatMap((f) => f.topics ?? []) ?? [];
      const userAddrXdr = userA.toScVal().toXDR("base64");
      expect(sentTopics).toContainEqual([
        nativeToScVal("Deposit", { type: "symbol" }).toXDR("base64"),
        userAddrXdr,
      ]);
      for (const filter of sentRequest?.filters ?? []) {
        expect(filter.topics?.length ?? 0).toBeLessThanOrEqual(5);
      }
      expect(result.cursor).toBe("next-cursor-token");
      expect(result.hasMore).toBe(false);
    });

    it("catches startLedger retention error and retries once with clamped ledger", async () => {
      const mockGetEvents = vi
        .spyOn(rpc.Server.prototype, "getEvents")
        .mockRejectedValueOnce(
          new Error("startLedger must be greater than or equal to oldestLedger: 500")
        )
        .mockResolvedValueOnce({
          events: [],
          cursor: "cursor-after-retry",
          latestLedger: 1000,
        } as unknown as rpc.Api.GetEventsResponse);

      vi.spyOn(rpc.Server.prototype, "getHealth").mockResolvedValue({
        status: "healthy",
        oldestLedger: 500,
        latestLedger: 1000,
        ledgerRetentionWindow: 500,
      } as unknown as rpc.Api.GetHealthResponse);
      vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
        id: "ledger-id",
        protocolVersion: "20",
        sequence: 1000,
      } as unknown as rpc.Api.GetLatestLedgerResponse);

      const result = await getLendingEvents({
        contractId: "CC4A6A46O2KQA7KEMOFK3TQ4YRSLCJ4ZP26SQWXIKNF4DTEX3BOL2HF6",
        startLedger: 100,
        limit: 20,
      });

      expect(mockGetEvents).toHaveBeenCalledTimes(2);
      expect(mockGetEvents).toHaveBeenLastCalledWith(
        expect.objectContaining({
          startLedger: 500,
        })
      );
      expect(result.cursor).toBe("cursor-after-retry");
    });
  });
});
