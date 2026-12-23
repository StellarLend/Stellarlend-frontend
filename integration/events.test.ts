import { describe, it, expect, beforeAll } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { getLendingEvents } from "../lib/events";
import { fetchFlashEvents } from "../lib/flash-events";
import { getProtocolStatus } from "../lib/protocol-status";
import { set_pause } from "../lib/contract-client";

describe("Events and Protocol Status Integration", () => {
  const contractId = process.env.NEXT_PUBLIC_LENDING_CONTRACT_ID || "";
  const rpcUrl = process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || "http://localhost:8000/rpc";
  const userPublicKey = process.env.TEST_USER_PUBLIC_KEY || "";
  const adminSecret = process.env.TEST_ADMIN_SECRET || "";
  const expectedDeposit = BigInt(process.env.TEST_DEPOSIT_AMOUNT || "1000000000");

  beforeAll(() => {
    if (!contractId) {
      throw new Error("NEXT_PUBLIC_LENDING_CONTRACT_ID must be set for integration tests.");
    }
  });

  it("1. getLendingEvents returns the seeded deposit event for the user", async () => {
    const page = await getLendingEvents({
      user: userPublicKey,
      contractId,
      rpcUrl,
    });
    expect(page).toBeDefined();
    expect(Array.isArray(page.events)).toBe(true);
    const depositEvent = page.events.find(
      (ev) => ev.kind === "deposit" && ev.user === userPublicKey && ev.amount >= expectedDeposit,
    );
    expect(depositEvent).toBeDefined();
  });

  it("2. fetchFlashEvents returns a valid page shape against Quickstart", async () => {
    const page = await fetchFlashEvents();
    expect(page).toBeDefined();
    expect(Array.isArray(page.events)).toBe(true);
    expect(typeof page.cursor).toBe("string");
    expect(typeof page.hasMore).toBe("boolean");
  });

  it("3. getProtocolStatus reflects a pause set via set_pause and restores afterwards", async () => {
    if (!adminSecret) {
      console.warn("TEST_ADMIN_SECRET not set, skipping live getProtocolStatus pause test");
      return;
    }

    const adminKeypair = Keypair.fromSecret(adminSecret);

    const initial = await getProtocolStatus();
    expect(initial.kind).toBe("ok");
    if (initial.kind === "ok") {
      expect(initial.paused.All).toBe(false);
    }

    try {
      await set_pause(adminKeypair, "All", true, contractId, rpcUrl);
      const paused = await getProtocolStatus();
      expect(paused.kind).toBe("ok");
      if (paused.kind === "ok") {
        expect(paused.paused.All).toBe(true);
      }
    } finally {
      await set_pause(adminKeypair, "All", false, contractId, rpcUrl);
    }

    const restored = await getProtocolStatus();
    expect(restored.kind).toBe("ok");
    if (restored.kind === "ok") {
      expect(restored.paused.All).toBe(false);
    }
  });
});
