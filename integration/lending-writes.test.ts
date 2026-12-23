import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  readPosition,
  submitLendingAction,
  type LendingAction,
  type LendingSigner,
  type LendingTx,
} from "../lib/lending-client";
import { getLendingEvents } from "../lib/events";

function createKeypairSigner(keypair: Keypair): LendingSigner {
  return async (xdr, { networkPassphrase }) => {
    const tx = TransactionBuilder.fromXDR(xdr, networkPassphrase);
    tx.sign(keypair);
    return { signedTxXdr: tx.toXDR() };
  };
}

function assertConfirmed(action: LendingAction, tx: LendingTx): void {
  if (tx.status !== "confirmed") {
    const errorDetail = tx.error
      ? `${tx.error.name} (${tx.error.code ?? "unknown"}): ${tx.error.message}`
      : "none";
    throw new Error(
      `Lending action "${action}" failed with status="${tx.status}" hash="${tx.hash ?? "none"}" error="${errorDetail}"`,
    );
  }
}

describe("Lending Write Path Integration", () => {
  const contractId = process.env.NEXT_PUBLIC_LENDING_CONTRACT_ID || "";
  const rpcUrl = process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || "http://localhost:8000/rpc";
  const writeUserSecret = process.env.TEST_WRITE_USER_SECRET || process.env.TEST_USER_SECRET || "";
  const depositAmount = BigInt(process.env.TEST_DEPOSIT_AMOUNT || "1000000000");
  const borrowAmount = BigInt(process.env.TEST_BORROW_AMOUNT || "100000000");

  let userKeypair: Keypair;
  let userPublicKey: string;
  let signer: LendingSigner;

  beforeAll(() => {
    if (!contractId) {
      throw new Error("NEXT_PUBLIC_LENDING_CONTRACT_ID must be set for integration tests.");
    }
    if (!writeUserSecret) {
      throw new Error("TEST_WRITE_USER_SECRET (or TEST_USER_SECRET) must be set for write integration tests.");
    }
    userKeypair = Keypair.fromSecret(writeUserSecret);
    userPublicKey = userKeypair.publicKey();
    signer = createKeypairSigner(userKeypair);
  });

  afterAll(async () => {
    // Best-effort cleanup so the suite can be rerun against the same Quickstart.
    try {
      const pos = await readPosition(userPublicKey);
      if (pos.debt > 0n) {
        await submitLendingAction(userPublicKey, "repay", pos.debt, undefined, { signer });
      }
      const afterRepay = await readPosition(userPublicKey);
      if (afterRepay.collateral > 0n) {
        await submitLendingAction(userPublicKey, "withdraw", afterRepay.collateral, undefined, { signer });
      }
    } catch (err) {
      console.warn("Cleanup after lending-writes integration test failed:", err);
    }
  });

  it("1. deposits 100 XLM, updates position, and emits a matching deposit event", async () => {
    const before = await readPosition(userPublicKey);
    const tx = await submitLendingAction(userPublicKey, "deposit", depositAmount, undefined, { signer });
    assertConfirmed("deposit", tx);

    const after = await readPosition(userPublicKey);
    expect(after.collateral - before.collateral).toBe(depositAmount);
    expect(after.debt).toBe(before.debt);

    const page = await getLendingEvents({ user: userPublicKey, contractId, rpcUrl });
    const match = page.events.find(
      (ev) => ev.kind === "deposit" && ev.amount === depositAmount && ev.user === userPublicKey,
    );
    expect(match).toBeDefined();
  });

  it("2. borrows within limit, updates debt, and emits a matching borrow event", async () => {
    const before = await readPosition(userPublicKey);
    const tx = await submitLendingAction(userPublicKey, "borrow", borrowAmount, undefined, { signer });
    assertConfirmed("borrow", tx);

    const after = await readPosition(userPublicKey);
    expect(after.debt - before.debt).toBe(borrowAmount);

    const page = await getLendingEvents({ user: userPublicKey, contractId, rpcUrl });
    const match = page.events.find(
      (ev) => ev.kind === "borrow" && ev.amount === borrowAmount && ev.user === userPublicKey,
    );
    expect(match).toBeDefined();
  });

  it("3. repays borrowed debt, clears debt, and emits a matching repay event", async () => {
    const before = await readPosition(userPublicKey);
    const tx = await submitLendingAction(userPublicKey, "repay", borrowAmount, undefined, { signer });
    assertConfirmed("repay", tx);

    const after = await readPosition(userPublicKey);
    expect(before.debt - after.debt).toBe(borrowAmount);
    expect(after.debt).toBe(0n);

    const page = await getLendingEvents({ user: userPublicKey, contractId, rpcUrl });
    const match = page.events.find(
      (ev) => ev.kind === "repay" && ev.amount === borrowAmount && ev.user === userPublicKey,
    );
    expect(match).toBeDefined();
  });

  it("4. withdraws collateral, returns position to zero, and emits a matching withdraw event", async () => {
    const before = await readPosition(userPublicKey);
    const tx = await submitLendingAction(userPublicKey, "withdraw", depositAmount, undefined, { signer });
    assertConfirmed("withdraw", tx);

    const after = await readPosition(userPublicKey);
    expect(before.collateral - after.collateral).toBe(depositAmount);
    expect(after.collateral).toBe(0n);
    expect(after.debt).toBe(0n);

    const page = await getLendingEvents({ user: userPublicKey, contractId, rpcUrl });
    const match = page.events.find(
      (ev) => ev.kind === "withdraw" && ev.amount === depositAmount && ev.user === userPublicKey,
    );
    expect(match).toBeDefined();
  });
});
