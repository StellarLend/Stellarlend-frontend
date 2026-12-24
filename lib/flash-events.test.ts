// @vitest-environment node
import { Address, nativeToScVal } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  FLASH_EVENT_TOPICS,
  decodeFlashEvent,
  deriveFeeBps,
  summarizeFees,
  topicFilter,
  type FlashActivity,
} from "./flash-events";
import eventFixtures from "./events.fixtures.json";

const account = Address.fromString("GA5WUJ54Z23KILLCUOUNAKTPBVZWKMQVO4O6EQ5GHLAERIMLLHNCSKYH");
const contract = Address.fromString("CC4A6A46O2KQA7KEMOFK3TQ4YRSLCJ4ZP26SQWXIKNF4DTEX3BOL2HF6");
const timestamp = BigInt(1_700_000_000);
type FixtureSchema = Record<string, ["symbol", "u32" | "address" | "i128" | "u64"]>;
const commonSchema: FixtureSchema = {
  schema_version: ["symbol", "u32"],
  asset: ["symbol", "address"],
  amount: ["symbol", "i128"],
  timestamp: ["symbol", "u64"],
};

function fixture(eventName: string, data: Record<string, unknown>, schema: FixtureSchema = commonSchema) {
  return {
    id: `${eventName}-fixture`,
    ledger: 123,
    transactionIndex: 4,
    operationIndex: 1,
    ledgerClosedAt: "2023-11-14T22:13:20Z",
    txHash: "a".repeat(64),
    topic: [nativeToScVal(eventName, { type: "symbol" })],
    value: nativeToScVal(data, { type: schema }),
  };
}

function loanActivity(id: string, fee: bigint, amount: bigint): Extract<FlashActivity, { kind: "loan" }> {
  return {
    id,
    kind: "loan",
    initiator: account.toString(),
    receiver: contract.toString(),
    asset: contract.toString(),
    amount,
    fee,
    feeBps: deriveFeeBps(fee, amount),
    ledger: 123,
    transactionIndex: 1,
    operationIndex: 0,
    timestamp: "2024-01-01T00:00:00.000Z",
    txHash: "a".repeat(64),
  };
}

describe("flash-loan event decoding", () => {
  it("decodes the XDR disbursement event and derives the observed fee rate", () => {
    const event = fixture(
      "FlashLoanEvent",
      {
        schema_version: 1,
        initiator: account,
        receiver: contract,
        asset: contract,
        amount: BigInt(100_000_000),
        fee: BigInt(50_000),
        timestamp,
      },
      {
        ...commonSchema,
        initiator: ["symbol", "address"],
        receiver: ["symbol", "address"],
        fee: ["symbol", "i128"],
      },
    );

    expect(decodeFlashEvent(event)).toMatchObject({
      kind: "loan",
      initiator: account.toString(),
      receiver: contract.toString(),
      asset: contract.toString(),
      amount: BigInt(100_000_000),
      fee: BigInt(50_000),
      feeBps: "5",
      ledger: 123,
      txHash: "a".repeat(64),
      timestamp: new Date(Number(timestamp) * 1000).toISOString(),
    });
  });

  it("decodes the XDR repayment event", () => {
    const event = fixture(
      "FlashLoanRepaidEvent",
      {
        schema_version: 1,
        payer: contract,
        asset: contract,
        amount: BigInt(100_050_000),
        timestamp,
      },
      {
        ...commonSchema,
        payer: ["symbol", "address"],
      },
    );

    expect(decodeFlashEvent(event)).toMatchObject({
      kind: "repayment",
      payer: contract.toString(),
      asset: contract.toString(),
      amount: BigInt(100_050_000),
    });
  });

  it("guards zero amounts and keeps fee derivation precise for large bigint values", () => {
    expect(deriveFeeBps(BigInt(0), BigInt(0))).toBeNull();
    expect(deriveFeeBps(BigInt(1), BigInt(0))).toBeNull();
    expect(deriveFeeBps(BigInt("500000000000000000000"), BigInt(10) ** BigInt(24))).toBe("5");
  });

  it("skips malformed, unknown-topic, and unsupported-schema events", () => {
    const base = fixture(
      "FlashLoanEvent",
      {
        schema_version: 1,
        initiator: account,
        receiver: contract,
        asset: contract,
        amount: BigInt(100),
        fee: BigInt(1),
        timestamp,
      },
      {
        ...commonSchema,
        initiator: ["symbol", "address"],
        receiver: ["symbol", "address"],
        fee: ["symbol", "i128"],
      },
    );
    const unknownSchema = fixture(
      "FlashLoanEvent",
      {
        schema_version: 2,
        initiator: account,
        receiver: contract,
        asset: contract,
        amount: BigInt(100),
        fee: BigInt(1),
        timestamp,
      },
      {
        ...commonSchema,
        initiator: ["symbol", "address"],
        receiver: ["symbol", "address"],
        fee: ["symbol", "i128"],
      },
    );
    const unknownTopic = {
      ...base,
      topic: [nativeToScVal("UnknownEvent", { type: "symbol" })],
    };
    const malformed = { ...base, value: nativeToScVal("not an event struct") };

    expect(decodeFlashEvent(base)).not.toBeNull();
    expect(decodeFlashEvent(unknownSchema)).toBeNull();
    expect(decodeFlashEvent(unknownTopic)).toBeNull();
    expect(decodeFlashEvent(malformed)).toBeNull();
  });

  it("decodes current FlashLoan base64 fixture reading initiator, receiver, and asset from topics", () => {
    const decoded = decodeFlashEvent(eventFixtures.flash.current.loan);
    expect(decoded).toMatchObject({
      id: "flash-loan-current-1",
      kind: "loan",
      initiator: eventFixtures.meta.userA,
      receiver: eventFixtures.meta.receiver,
      asset: eventFixtures.meta.asset,
      amount: BigInt(100_000_000),
      fee: BigInt(50_000),
      feeBps: "5",
      ledger: 100601,
      txHash: "5".repeat(64),
      timestamp: new Date(eventFixtures.meta.timestamp * 1000).toISOString(),
    });
  });

  it("decodes current FlashRepy base64 fixture reading payer and asset from topics", () => {
    const decoded = decodeFlashEvent(eventFixtures.flash.current.repayment);
    expect(decoded).toMatchObject({
      id: "flash-repy-current-1",
      kind: "repayment",
      payer: eventFixtures.meta.receiver,
      asset: eventFixtures.meta.asset,
      amount: BigInt(100_050_000),
      ledger: 100602,
      txHash: "6".repeat(64),
      timestamp: new Date(eventFixtures.meta.timestamp * 1000).toISOString(),
    });
  });

  it("still decodes legacy FlashLoanEvent and FlashLoanRepaidEvent base64 fixtures", () => {
    expect(decodeFlashEvent(eventFixtures.flash.legacy.loan)).toMatchObject({
      id: "flash-loan-legacy-1",
      kind: "loan",
      initiator: eventFixtures.meta.userA,
      receiver: eventFixtures.meta.receiver,
      asset: eventFixtures.meta.asset,
      amount: BigInt(100_000_000),
      fee: BigInt(50_000),
    });
    expect(decodeFlashEvent(eventFixtures.flash.legacy.repayment)).toMatchObject({
      id: "flash-repaid-legacy-1",
      kind: "repayment",
      payer: eventFixtures.meta.receiver,
      asset: eventFixtures.meta.asset,
      amount: BigInt(100_050_000),
    });
  });

  it("builds multi-segment topicFilter for current FlashLoan/FlashRepy and legacy *Event names", () => {
    expect(topicFilter()).toEqual([
      [nativeToScVal(FLASH_EVENT_TOPICS.current[0], { type: "symbol" }).toXDR("base64"), "*", "*", "*"],
      [nativeToScVal(FLASH_EVENT_TOPICS.current[1], { type: "symbol" }).toXDR("base64"), "*", "*"],
      [nativeToScVal(FLASH_EVENT_TOPICS.legacy[0], { type: "symbol" }).toXDR("base64")],
      [nativeToScVal(FLASH_EVENT_TOPICS.legacy[1], { type: "symbol" }).toXDR("base64")],
    ]);
  });
});

describe("summarizeFees", () => {
  it("median ignores null fees", () => {
    const summary = summarizeFees([
      loanActivity("low", BigInt(50_000), BigInt(100_000_000)),
      { ...loanActivity("null", BigInt(1), BigInt(0)), feeBps: null },
      loanActivity("high", BigInt(150_000), BigInt(100_000_000)),
    ]);

    expect(summary.count).toBe(3);
    expect(summary.observedCount).toBe(2);
    expect(summary.median).toBe("10");
    expect(summary.max).toBe("15");
  });

  it("averages an even number of observations and keeps decimal precision", () => {
    const summary = summarizeFees([
      loanActivity("one", BigInt(51_500), BigInt(100_000_000)),
      loanActivity("two", BigInt(62_500), BigInt(100_000_000)),
      loanActivity("three", BigInt(100_000), BigInt(100_000_000)),
      loanActivity("four", BigInt(250_000), BigInt(100_000_000)),
    ]);

    expect(summary.median).toBe("8.13");
    expect(summary.max).toBe("25");
  });

  it("reports no observations instead of a zero fee", () => {
    const summary = summarizeFees([{ ...loanActivity("null", BigInt(1), BigInt(0)), feeBps: null }]);

    expect(summary.count).toBe(1);
    expect(summary.observedCount).toBe(0);
    expect(summary.median).toBeNull();
    expect(summary.max).toBeNull();
  });
});
