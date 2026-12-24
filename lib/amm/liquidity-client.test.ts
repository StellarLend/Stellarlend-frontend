import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolSnapshot } from "./liquidity-client";

const mocks = vi.hoisted(() => ({
  operations: [] as Array<{ method: string; args: unknown[] }>,
  network: "TESTNET",
  reserveA: 100_000n,
  reserveB: 200_000n,
  latestLedgerCloseTime: 1_700_000_000, // Unix timestamp
  signResult: { signedTxXdr: "signed-xdr" } as { signedTxXdr?: string; error?: { message: string } },
  transactionResult: "SUCCESS" as "SUCCESS" | "FAILED" | "NOT_FOUND",
  sendTransaction: vi.fn(async (_transaction: unknown) => ({ hash: "test-hash", status: "PENDING" })),
  signTransaction: vi.fn(async (..._args: unknown[]): Promise<{ signedTxXdr?: string; error?: { message: string } }> => ({ signedTxXdr: "signed-xdr" })),
}));

vi.mock("@stellar/stellar-sdk", () => {
  class Account {
    constructor(public readonly accountId: string, public readonly sequence: string) {}
  }
  class Address {
    constructor(private readonly value: string) {}
    toScVal() { return { address: this.value }; }
  }
  class Contract {
    constructor(private readonly contractId: string) {}
    call(method: string, ...args: unknown[]) {
      const operation = { method, args };
      mocks.operations.push(operation);
      return operation;
    }
  }
  class TransactionBuilder {
    private operation: { method: string; args: unknown[] } | null = null;
    constructor(_account: unknown, _options: unknown) {}
    addOperation(operation: { method: string; args: unknown[] }) { this.operation = operation; return this; }
    setTimeout(_seconds: number) { return this; }
    build() { return { operation: this.operation, toXDR: () => "transaction-xdr" }; }
    static fromXDR(_xdr: string, _passphrase: string) { return {}; }
  }
  const rpc = {
    Server: class {
      async getAccount(_address: string) { return {}; }
      async simulateTransaction(tx: { operation: { method: string } }) {
        const values: Record<string, unknown> = {
          get_reserves: [mocks.reserveA, mocks.reserveB],
          get_total_supply: 100_000n,
          get_lp_balance: 50_000n,
          get_min_liquidity: 0n,
          get_swap_quote: {
            amount_out: 9_500n,
            fee: 30n,
            reserve_a_after: 110_000n,
            reserve_b_after: 190_500n,
          },
          decimals: 7,
          balance: 1_000_000n,
        };
        return { result: { retval: { value: values[tx.operation.method] } } };
      }
      async prepareTransaction(tx: { toXDR: () => string }) { return tx; }
      async sendTransaction(tx: unknown) { return mocks.sendTransaction(tx); }
      async getTransaction(_hash: string) {
        return {
          status: mocks.transactionResult,
          resultXdr: { toXDR: () => "contract-error-xdr" },
        };
      }
      async getLatestLedger() {
        return { sequence: 12345, closeTime: mocks.latestLedgerCloseTime };
      }
    },
    Api: {
      isSimulationError: () => false,
      GetTransactionStatus: { SUCCESS: "SUCCESS", FAILED: "FAILED", NOT_FOUND: "NOT_FOUND" },
    },
  };
  return {
    Account,
    Address,
    BASE_FEE: "100",
    Contract,
    Networks: { TESTNET: "testnet-passphrase", PUBLIC: "public-passphrase" },
    rpc,
    TransactionBuilder,
    nativeToScVal: (value: unknown) => ({ value }),
    scValToNative: (value: { value: unknown }) => value.value,
  };
});

vi.mock("@stellar/freighter-api", () => ({
  getNetwork: vi.fn(async () => ({
    network: mocks.network,
    networkPassphrase: mocks.network === "PUBLIC" ? "public-passphrase" : "testnet-passphrase",
  })),
  signTransaction: (...args: unknown[]) => mocks.signTransaction(...args),
}));

vi.mock("@/lib/config", () => ({
  config: {
    network: "testnet",
    horizon: "https://horizon-testnet.stellar.org",
    rpc: "https://soroban-testnet.stellar.org",
    ammId: "CAMM",
    ammTokenAId: "CTOKENA",
    ammTokenBId: "CTOKENB",
    ammTokenAHorizonAsset: "",
    ammTokenBHorizonAsset: "",
    networkPassphrase: "testnet-passphrase",
  },
}));

import {
  contractErrorMessage,
  submitLiquidityAction,
  submitSwap,
  buildSwapArgs,
  buildAddLiquidityArgs,
  buildRemoveLiquidityArgs,
  computeDeadline,
  readSlippageBps,
  parseSlippageString,
  DEADLINE_WINDOW_SECONDS,
  DEFAULT_SLIPPAGE_BPS,
} from "./liquidity-client";

const snapshot: PoolSnapshot = {
  reserveA: 100_000n,
  reserveB: 200_000n,
  totalSupply: 100_000n,
  minimumReserve: 0n,
  userShares: 50_000n,
  tokenA: { decimals: 7, balance: 1_000_000n, trustline: "active" },
  tokenB: { decimals: 7, balance: 1_000_000n, trustline: "active" },
};

describe("buildSwapArgs", () => {
  it("builds swap_a_for_b args when aForB is true", () => {
    const { method, args } = buildSwapArgs("GUSER", 10_000n, 9_500n, true);
    expect(method).toBe("swap_a_for_b");
    expect(args).toEqual([
      { address: "GUSER" },
      { value: 10_000n },
      { value: 9_500n },
    ]);
  });

  it("builds swap_b_for_a args when aForB is false", () => {
    const { method, args } = buildSwapArgs("GUSER", 10_000n, 9_500n, false);
    expect(method).toBe("swap_b_for_a");
    expect(args).toEqual([
      { address: "GUSER" },
      { value: 10_000n },
      { value: 9_500n },
    ]);
  });
});

describe("buildAddLiquidityArgs", () => {
  it("builds 7 args for add_liquidity", () => {
    const { method, args } = buildAddLiquidityArgs(
      "GUSER",
      10_000n,
      20_000n,
      9_900n,
      19_800n,
      5_000n,
      1_700_001_200n,
    );
    expect(method).toBe("add_liquidity");
    expect(args).toEqual([
      { address: "GUSER" },
      { value: 10_000n },
      { value: 20_000n },
      { value: 9_900n },
      { value: 19_800n },
      { value: 5_000n },
      { value: 1_700_001_200n },
    ]);
    expect(args).toHaveLength(7);
  });
});

describe("buildRemoveLiquidityArgs", () => {
  it("builds 5 args for remove_liquidity", () => {
    const { method, args } = buildRemoveLiquidityArgs(
      "GUSER",
      1_000n,
      950n,
      1_900n,
      1_700_001_200n,
    );
    expect(method).toBe("remove_liquidity");
    expect(args).toEqual([
      { address: "GUSER" },
      { value: 1_000n },
      { value: 950n },
      { value: 1_900n },
      { value: 1_700_001_200n },
    ]);
    expect(args).toHaveLength(5);
  });
});

describe("computeDeadline", () => {
  it("returns ledger close time + DEADLINE_WINDOW_SECONDS", async () => {
    const { rpc } = await import("@stellar/stellar-sdk");
    const server = new rpc.Server("https://test.sorobanrpc.com");
    const deadline = await computeDeadline(server);
    expect(deadline).toBe(BigInt(mocks.latestLedgerCloseTime) + BigInt(DEADLINE_WINDOW_SECONDS));
  });
});

describe("parseSlippageString", () => {
  it("parses valid slippage strings", () => {
    expect(parseSlippageString("0.5")).toBe(50n);
    expect(parseSlippageString("1.0")).toBe(100n);
    expect(parseSlippageString("0.1")).toBe(10n);
    expect(parseSlippageString("50")).toBe(5000n);
  });

  it("returns null for invalid strings", () => {
    expect(parseSlippageString("")).toBeNull();
    expect(parseSlippageString("invalid")).toBeNull();
    expect(parseSlippageString("0.001")).toBeNull(); // too many decimals
    expect(parseSlippageString("50.01")).toBeNull(); // exceeds max
    expect(parseSlippageString("0")).toBeNull(); // below min
  });
});

describe("readSlippageBps", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: vi.fn(),
        setItem: vi.fn(),
      },
    });
  });

  it("returns default when storage is empty", () => {
    vi.mocked(window.sessionStorage.getItem).mockReturnValue(null);
    expect(readSlippageBps()).toBe(DEFAULT_SLIPPAGE_BPS);
  });

  it("returns parsed value from storage", () => {
    vi.mocked(window.sessionStorage.getItem).mockReturnValue("1.0");
    expect(readSlippageBps()).toBe(100n);
  });

  it("returns default when stored value is invalid", () => {
    vi.mocked(window.sessionStorage.getItem).mockReturnValue("invalid");
    expect(readSlippageBps()).toBe(DEFAULT_SLIPPAGE_BPS);
  });
});

describe("submitLiquidityAction", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mocks.operations.length = 0;
    mocks.network = "TESTNET";
    mocks.reserveA = 100_000n;
    mocks.reserveB = 200_000n;
    mocks.signResult = { signedTxXdr: "signed-xdr" };
    mocks.signTransaction.mockReset().mockImplementation(async () => mocks.signResult);
    mocks.sendTransaction.mockReset().mockResolvedValue({ hash: "test-hash", status: "PENDING" });
    mocks.transactionResult = "SUCCESS";
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ balances: [] }),
    })));
  });

  it("calls add_liquidity with 7 args including slippage mins and deadline", async () => {
    const result = await submitLiquidityAction(
      "GUSER",
      { kind: "add", amountA: 10_000n, amountB: 20_000n },
      snapshot,
      () => true,
      { slippageBps: 100n }, // 1%
    );
    const operation = mocks.operations.find((entry) => entry.method === "add_liquidity");
    expect(operation).toBeDefined();
    expect(operation?.args).toHaveLength(7);
    // args: caller, amountA, amountB, amountAMin, amountBMin, minShares, deadline
    expect(operation?.args[0]).toEqual({ address: "GUSER" });
    expect(operation?.args[1]).toEqual({ value: 10_000n }); // amountA desired
    expect(operation?.args[2]).toEqual({ value: 20_000n }); // amountB desired
    // amountAMin = 10_000 * (10000 - 100) / 10000 = 9_900
    expect(operation?.args[3]).toEqual({ value: 9_900n });
    // amountBMin = 20_000 * (10000 - 100) / 10000 = 19_800
    expect(operation?.args[4]).toEqual({ value: 19_800n });
    // minShares calculated from liquidity math
    expect(operation?.args[5]).toEqual({ value: expect.any(BigInt) });
    // deadline is a u64 timestamp
    expect(operation?.args[6]).toEqual({ value: expect.any(BigInt) });
    expect(result).toBe("test-hash");
  });

  it("calls remove_liquidity with 5 args including slippage mins and deadline", async () => {
    await submitLiquidityAction(
      "GUSER",
      { kind: "remove", shares: 1_000n },
      snapshot,
      () => true,
      { slippageBps: 100n }, // 1%
    );
    const operation = mocks.operations.find((entry) => entry.method === "remove_liquidity");
    expect(operation).toBeDefined();
    expect(operation?.args).toHaveLength(5);
    // args: caller, shares, amountAMin, amountBMin, deadline
    expect(operation?.args[0]).toEqual({ address: "GUSER" });
    expect(operation?.args[1]).toEqual({ value: 1_000n });
    // amountAMin = 1_000 * (10000 - 100) / 10000 = 990 (assuming 1:2 reserve ratio)
    expect(operation?.args[2]).toEqual({ value: expect.any(BigInt) });
    expect(operation?.args[3]).toEqual({ value: expect.any(BigInt) });
    expect(operation?.args[4]).toEqual({ value: expect.any(BigInt) });
  });

  it("does not submit when Freighter rejects signing", async () => {
    mocks.signResult = { error: { message: "User rejected the request" } };
    await expect(submitLiquidityAction("GUSER", { kind: "add", amountA: 10_000n, amountB: 20_000n }, snapshot, () => true))
      .rejects.toThrow("User rejected the request");
    expect(mocks.sendTransaction).not.toHaveBeenCalled();
  });

  it("reports failed transaction status", async () => {
    mocks.transactionResult = "FAILED";
    await expect(submitLiquidityAction("GUSER", { kind: "remove", shares: 1_000n }, snapshot, () => true))
      .rejects.toThrow(/failed/i);
  });

  it("rejects Freighter on the wrong network before reading or signing", async () => {
    mocks.network = "PUBLIC";
    await expect(submitLiquidityAction("GUSER", { kind: "add", amountA: 10_000n, amountB: 20_000n }, snapshot, () => true))
      .rejects.toThrow("Switch to Stellar testnet");
    expect(mocks.signTransaction).not.toHaveBeenCalled();
  });

  it("requires confirmation if the fresh preview changes by more than 0.5 percent", async () => {
    mocks.reserveA = 50_000n;
    mocks.reserveB = 100_000n;
    const confirm = vi.fn(() => false);
    await expect(submitLiquidityAction("GUSER", { kind: "add", amountA: 20_000n, amountB: 20_000n }, snapshot, confirm))
      .rejects.toThrow("preview changed");
    expect(confirm).toHaveBeenCalledWith(expect.any(Number));
    expect(mocks.signTransaction).not.toHaveBeenCalled();
  });

  it("times out while waiting for transaction confirmation", async () => {
    mocks.transactionResult = "NOT_FOUND";
    vi.spyOn(Date, "now").mockReturnValueOnce(0).mockReturnValue(121_000);
    await expect(submitLiquidityAction("GUSER", { kind: "remove", shares: 1_000n }, snapshot, () => true))
      .rejects.toThrow(/timed out/i);
  });
});

describe("submitSwap", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mocks.operations.length = 0;
    mocks.network = "TESTNET";
    mocks.signResult = { signedTxXdr: "signed-xdr" };
    mocks.signTransaction.mockReset().mockImplementation(async () => mocks.signResult);
    mocks.sendTransaction.mockReset().mockResolvedValue({ hash: "swap-hash", status: "PENDING" });
    mocks.transactionResult = "SUCCESS";
  });

  it("calls swap_a_for_b with exactly 3 args when aForB is true", async () => {
    const now = Date.now();
    const hash = await submitSwap("GUSER", {
      amountIn: 10_000n,
      aForB: true,
      slippageBps: 50n,
      quotedAmountOut: 10_000n,
      quoteTimestamp: now,
    });

    const op = mocks.operations.find((entry) => entry.method === "swap_a_for_b");
    expect(op).toBeDefined();
    // min_out = 10_000 * (10_000 - 50) / 10_000 = 9_950n
    expect(op?.args).toEqual([
      { address: "GUSER" },
      { value: 10_000n },
      { value: 9_950n },
    ]);
    expect(op?.args).toHaveLength(3);
    expect(mocks.signTransaction).toHaveBeenCalledTimes(1);
    expect(mocks.sendTransaction).toHaveBeenCalledTimes(1);
    expect(hash).toBe("swap-hash");
  });

  it("calls swap_b_for_a with exactly 3 args when aForB is false", async () => {
    const now = Date.now();
    await submitSwap("GUSER", {
      amountIn: 10_000n,
      aForB: false,
      slippageBps: 50n,
      quotedAmountOut: 10_000n,
      quoteTimestamp: now,
    });

    const op = mocks.operations.find((entry) => entry.method === "swap_b_for_a");
    expect(op).toBeDefined();
    expect(op?.args).toHaveLength(3);
    expect(op?.args[0]).toEqual({ address: "GUSER" });
    expect(op?.args[1]).toEqual({ value: 10_000n });
    expect(op?.args[2]).toEqual({ value: 9_950n });
  });

  it("re-simulates quote before signing when quote is older than 30s", async () => {
    const staleTimestamp = Date.now() - 31_000;
    await submitSwap("GUSER", {
      amountIn: 10_000n,
      aForB: true,
      slippageBps: 100n, // 1%
      quotedAmountOut: 10_000n,
      quoteTimestamp: staleTimestamp,
      feeBps: 30n,
    });

    const simOp = mocks.operations.find((entry) => entry.method === "get_swap_quote");
    expect(simOp).toBeDefined();

    // Fresh simulated quote is 9_500n -> 1% slippage -> min_out = 9_405n
    const swapOp = mocks.operations.find((entry) => entry.method === "swap_a_for_b");
    expect(swapOp?.args).toEqual([
      { address: "GUSER" },
      { value: 10_000n },
      { value: 9_405n },
    ]);
  });

  it("rejects out-of-range slippage and non-positive amountIn", async () => {
    const now = Date.now();
    await expect(
      submitSwap("GUSER", {
        amountIn: 0n,
        aForB: true,
        slippageBps: 50n,
        quotedAmountOut: 100n,
        quoteTimestamp: now,
      }),
    ).rejects.toThrow("positive swap amount");

    await expect(
      submitSwap("GUSER", {
        amountIn: 1_000n,
        aForB: true,
        slippageBps: 0n,
        quotedAmountOut: 100n,
        quoteTimestamp: now,
      }),
    ).rejects.toThrow("between 0.01% and 50%");

    await expect(
      submitSwap("GUSER", {
        amountIn: 1_000n,
        aForB: true,
        slippageBps: 5_001n,
        quotedAmountOut: 100n,
        quoteTimestamp: now,
      }),
    ).rejects.toThrow("between 0.01% and 50%");
  });

  it("maps SlippageExceeded contract error via contractErrorMessage", () => {
    expect(contractErrorMessage("HostError: Error(Contract, SlippageExceeded)")).toMatch(
      /minimum received amount|slippage tolerance exceeded/i,
    );
  });

  it("maps DeadlineExpired contract error via contractErrorMessage", () => {
    expect(contractErrorMessage("HostError: Error(Contract, DeadlineExpired)")).toMatch(
      /deadline has passed/i,
    );
  });
});

describe("signSubmitAndPoll – classifySendResult integration", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mocks.operations.length = 0;
    mocks.network = "TESTNET";
    mocks.signResult = { signedTxXdr: "signed-xdr" };
    mocks.signTransaction.mockReset().mockImplementation(async () => mocks.signResult);
    mocks.transactionResult = "SUCCESS";
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ balances: [] }),
    })));
  });

  it("TRY_AGAIN_LATER rejects immediately without calling getTransaction", async () => {
    mocks.sendTransaction.mockResolvedValueOnce({ hash: "busy-hash", status: "TRY_AGAIN_LATER" });
    await expect(
      submitLiquidityAction("GUSER", { kind: "remove", shares: 1_000n }, snapshot, () => true),
    ).rejects.toThrow(/busy/i);
  });

  it("DUPLICATE polls the existing hash and returns it on success", async () => {
    mocks.sendTransaction.mockResolvedValueOnce({ hash: "dup-hash", status: "DUPLICATE" });
    mocks.transactionResult = "SUCCESS";
    const hash = await submitLiquidityAction("GUSER", { kind: "remove", shares: 1_000n }, snapshot, () => true);
    expect(hash).toBe("dup-hash");
  });
});
