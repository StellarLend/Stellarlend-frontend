import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  operations: [] as Array<{ method: string; args: unknown[] }>,
  network: "TESTNET" as string,
  networkPassphrase: "testnet-passphrase" as string,
  simulationError: "" as string,
  position: { collateral: 50_000_000n, debt: 20_000_000n, health_factor: 20_000n } as Record<string, unknown>,
  debtPrincipal: 20_000_000n as unknown,
  debtTotal: 21_500_000n as unknown,
  signResult: "signed-xdr" as string,
  transactionResult: "SUCCESS" as "SUCCESS" | "FAILED" | "NOT_FOUND",
  sendTransaction: vi.fn(async (_transaction: unknown) => ({ hash: "test-hash", status: "PENDING" })),
  signTransaction: vi.fn(async (_xdr: string, _opts?: { networkPassphrase?: string; accountToSign?: string }): Promise<string> => mocks.signResult),
}));

vi.mock("@stellar/stellar-sdk", () => {
  class Account {
    constructor(_address: string, _sequence: string) {}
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
        if (mocks.simulationError) return { error: mocks.simulationError };
        if (tx.operation.method === "get_position") return { result: { retval: { value: mocks.position } } };
        if (tx.operation.method === "get_debt_position") return { result: { retval: { value: mocks.debtPrincipal } } };
        if (tx.operation.method === "compute_debt_view") return { result: { retval: { value: mocks.debtTotal } } };
        return { result: { retval: { value: 0n } } };
      }
      async prepareTransaction(tx: { toXDR: () => string }) { return tx; }
      async sendTransaction(tx: unknown) { return mocks.sendTransaction(tx); }
      async getTransaction(_hash: string) {
        return {
          status: mocks.transactionResult,
          resultXdr: { toXDR: () => "contract-error-xdr" },
        };
      }
    },
    Api: {
      isSimulationError: (response: { error?: string }) => Boolean(response.error),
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

vi.mock("@/lib/config", () => ({
  config: {
    network: "testnet",
    rpc: "https://soroban-testnet.stellar.org",
    lendingId: "CC4A6A46O2KQA7KEMOFK3TQ4YRSLCJ4ZP26SQWXIKNF4DTEX3BOL2HF6",
    networkPassphrase: "testnet-passphrase",
  },
}));

// isContractId uses StrKey checksum validation which the stellar-sdk mock does not
// provide.  Stub it to return true for any non-empty string so the
// isOnChainConfigured() guard doesn't block tests.
vi.mock("@/lib/stellar-address", () => ({
  isContractId: (id: string | null | undefined) => Boolean(id),
}));

import {
  HEALTH_FACTOR_NO_DEBT,
  normaliseHealthFactor,
  readDebtBreakdown,
  readMinBorrow,
  readPosition,
  submitLendingAction,
} from "./lending-client";

describe("lending client", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mocks.operations.length = 0;
    mocks.network = "TESTNET";
    mocks.networkPassphrase = "testnet-passphrase";
    mocks.simulationError = "";
    mocks.position = { collateral: 50_000_000n, debt: 20_000_000n, health_factor: 20_000n };
    mocks.debtPrincipal = 20_000_000n;
    mocks.debtTotal = 21_500_000n;
    mocks.signResult = "signed-xdr";
    mocks.signTransaction.mockReset().mockImplementation(async () => mocks.signResult);
    mocks.sendTransaction.mockReset().mockResolvedValue({ hash: "test-hash", status: "PENDING" });
    mocks.transactionResult = "SUCCESS";
  });

  it("decodes a position into exact base-unit bigints", async () => {
    const position = await readPosition("GUSER");
    expect(position).toEqual({ collateral: 50_000_000n, debt: 20_000_000n, healthFactor: 20_000n });
  });

  it("reads debt breakdown from get_debt_position and compute_debt_view", async () => {
    const breakdown = await readDebtBreakdown("GUSER");
    expect(breakdown).toEqual({
      principal: 20_000_000n,
      total: 21_500_000n,
      accrued: 1_500_000n,
    });
    expect(mocks.operations.map((o) => o.method)).toEqual([
      "get_debt_position",
      "compute_debt_view",
    ]);
  });

  it("clamps accrued interest to 0 when total < principal", async () => {
    mocks.debtPrincipal = 25_000_000n;
    mocks.debtTotal = 20_000_000n;
    const breakdown = await readDebtBreakdown("GUSER");
    expect(breakdown).toEqual({
      principal: 25_000_000n,
      total: 20_000_000n,
      accrued: 0n,
    });
  });

  it("decodes the no-debt sentinel into null health", () => {
    expect(normaliseHealthFactor(HEALTH_FACTOR_NO_DEBT)).toBeNull();
    expect(normaliseHealthFactor(20_000n)).toBe(2);
  });

  it("reads the protocol minimum borrow as a bigint", async () => {
    await expect(readMinBorrow("GUSER")).resolves.toBe(0n);
    expect(mocks.operations.at(-1)?.method).toBe("get_min_borrow");
  });

  it("deposits with the caller and exact i128 amount, then signs, submits and confirms", async () => {
    const updates: string[] = [];
    const result = await submitLendingAction(
      "GUSER",
      "deposit",
      10_000_000n,
      { signTransaction: mocks.signTransaction, networkPassphrase: "testnet-passphrase" },
      (tx) => updates.push(tx.status)
    );

    const operation = mocks.operations.find((entry) => entry.method === "deposit");
    expect(operation?.args).toEqual([{ address: "GUSER" }, { value: 10_000_000n }]);
    expect(mocks.signTransaction).toHaveBeenCalledWith("transaction-xdr", { networkPassphrase: "testnet-passphrase", accountToSign: "GUSER" });
    expect(mocks.sendTransaction).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ status: "confirmed", hash: "test-hash", error: null });
    expect(updates).toContain("pending");
  });

  it("does not submit when signer rejects signing", async () => {
    mocks.signTransaction.mockRejectedValueOnce(new Error("User rejected the request"));
    const result = await submitLendingAction(
      "GUSER",
      "borrow",
      10_000_000n,
      { signTransaction: mocks.signTransaction, networkPassphrase: "testnet-passphrase" }
    );
    expect(result.status).toBe("cancelled");
    expect(result.error?.name).toBe("UserRejected");
    expect(mocks.sendTransaction).not.toHaveBeenCalled();
  });

  it("surfaces a simulated contract error with the decoded code", async () => {
    mocks.simulationError = "simulation failed: Error(Contract, #2007)";
    const result = await submitLendingAction(
      "GUSER",
      "borrow",
      10_000_000n,
      { signTransaction: mocks.signTransaction, networkPassphrase: "testnet-passphrase" }
    );
    expect(result.status).toBe("failed");
    expect(result.error).toMatchObject({ code: 2007, name: "InsufficientCollateral" });
    expect(mocks.signTransaction).not.toHaveBeenCalled();
  });

  it("returns cancelled without opening the wallet when the review is declined", async () => {
    const confirmSimulation = vi.fn(async () => false);
    const result = await submitLendingAction(
      "GUSER",
      "deposit",
      10_000_000n,
      {
        signTransaction: mocks.signTransaction,
        networkPassphrase: "testnet-passphrase",
        confirmSimulation,
      }
    );
    expect(confirmSimulation).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ status: "cancelled", hash: null, error: null });
    expect(mocks.signTransaction).not.toHaveBeenCalled();
    expect(mocks.sendTransaction).not.toHaveBeenCalled();
  });

  it("signs when the review is confirmed", async () => {
    const confirmSimulation = vi.fn(async () => true);
    const result = await submitLendingAction(
      "GUSER",
      "deposit",
      10_000_000n,
      {
        signTransaction: mocks.signTransaction,
        networkPassphrase: "testnet-passphrase",
        confirmSimulation,
      }
    );
    expect(confirmSimulation).toHaveBeenCalledTimes(1);
    expect(mocks.signTransaction).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("confirmed");
  });

  it("reports failed transaction status with the decoded contract error", async () => {
    mocks.transactionResult = "FAILED";
    const result = await submitLendingAction(
      "GUSER",
      "repay",
      1_000n,
      { signTransaction: mocks.signTransaction, networkPassphrase: "testnet-passphrase" }
    );
    expect(result.status).toBe("failed");
    expect(result.hash).toBe("test-hash");
  });

  it("rejects non-positive amounts without contacting the wallet", async () => {
    const result = await submitLendingAction(
      "GUSER",
      "deposit",
      0n,
      { signTransaction: mocks.signTransaction, networkPassphrase: "testnet-passphrase" }
    );
    expect(result.status).toBe("failed");
    expect(result.error?.name).toBe("InvalidAmount");
    expect(mocks.signTransaction).not.toHaveBeenCalled();
  });

  it("times out without retrying an uncertain submission", async () => {
    mocks.transactionResult = "NOT_FOUND";
    vi.spyOn(Date, "now").mockReturnValueOnce(0).mockReturnValue(121_000);
    const result = await submitLendingAction(
      "GUSER",
      "withdraw",
      1_000n,
      { signTransaction: mocks.signTransaction, networkPassphrase: "testnet-passphrase" }
    );
    expect(result.status).toBe("timeout");
    expect(result.hash).toBe("test-hash");
    expect(mocks.sendTransaction).toHaveBeenCalledTimes(1);
  });
});

describe("submitLendingAction – classifySendResult integration", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mocks.operations.length = 0;
    mocks.simulationError = "";
    mocks.signResult = "signed-xdr";
    mocks.signTransaction.mockReset().mockImplementation(async () => mocks.signResult);
    mocks.transactionResult = "SUCCESS";
  });

  it("TRY_AGAIN_LATER returns failed immediately without polling getTransaction", async () => {
    mocks.sendTransaction.mockResolvedValueOnce({ hash: "busy-hash", status: "TRY_AGAIN_LATER" });
    const result = await submitLendingAction(
      "GUSER",
      "deposit",
      10_000_000n,
      { signTransaction: mocks.signTransaction, networkPassphrase: "testnet-passphrase" },
    );
    expect(result.status).toBe("failed");
    // getTransaction must NOT have been called
    // (the mock server's getTransaction would return SUCCESS, so if it were called the status would be "confirmed")
    expect(result.hash).toBeNull();
  });

  it("DUPLICATE polls the existing hash and confirms successfully", async () => {
    mocks.sendTransaction.mockResolvedValueOnce({ hash: "dup-hash", status: "DUPLICATE" });
    mocks.transactionResult = "SUCCESS";
    const result = await submitLendingAction(
      "GUSER",
      "deposit",
      10_000_000n,
      { signTransaction: mocks.signTransaction, networkPassphrase: "testnet-passphrase" },
    );
    expect(result.status).toBe("confirmed");
    expect(result.hash).toBe("dup-hash");
  });
});
