import { describe, expect, it } from "vitest";
import {
  Account,
  Address,
  Networks,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  xdr,
  type rpc,
} from "@stellar/stellar-sdk";
import {
  FEE_HIGHLIGHT_THRESHOLD_STROOPS,
  formatReviewArgument,
  formatSignReviewFee,
  summariseSimulation,
} from "./sign-review";

const CONTRACT_ID = "CBAVZSICA7ECGQXSZT23DB6ZUL3HPHG47F2SIY3DI3J5AWCA2G5YPMGD";
const USER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** Build a transaction identical in shape to the one the write helpers simulate. */
function buildTransaction(fee = "100") {
  return new TransactionBuilder(new Account(USER, "1"), {
    fee,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: CONTRACT_ID,
        function: "deposit",
        args: [new Address(USER).toScVal(), nativeToScVal(10_000_000n, { type: "i128" })],
      }),
    )
    .setTimeout(30)
    .build();
}

function buildAuthEntry() {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(USER).toScAddress(),
        nonce: 1n,
        signatureExpirationLedger: 42,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(CONTRACT_ID).toScAddress(),
          functionName: "deposit",
          args: [],
        }),
      ),
      subInvocations: [],
    }),
  });
}

function buildSimulation(minResourceFee: string): rpc.Api.SimulateTransactionSuccessResponse {
  return {
    _parsed: true,
    id: "1",
    latestLedger: 100,
    events: [],
    minResourceFee,
    transactionData: new SorobanDataBuilder().setResources(1200, 200, 100),
    result: { auth: [buildAuthEntry()], retval: xdr.ScVal.scvVoid() },
  } as unknown as rpc.Api.SimulateTransactionSuccessResponse;
}

describe("summariseSimulation", () => {
  it("shows the contract, method, decoded arguments and total fee in XLM", () => {
    const tx = buildTransaction();
    const summary = summariseSimulation(buildSimulation("52341"), tx);

    expect(summary.contract).toBe(CONTRACT_ID);
    expect(summary.method).toBe("deposit");
    expect(summary.args).toEqual([USER, 10_000_000n]);
    expect(summary.baseFee).toBe(100n);
    expect(summary.resourceFee).toBe(52_341n);
    expect(summary.totalFee).toBe(52_441n);
    expect(summary.totalFeeDisplay).toBe("0.0052441 XLM");
    expect(summary.highFee).toBe(false);
  });

  it("reads the CPU instructions, read bytes and write bytes from the simulation", () => {
    const summary = summariseSimulation(buildSimulation("52341"), buildTransaction());

    expect(summary.instructions).toBe(1200);
    expect(summary.readBytes).toBe(200);
    expect(summary.writeBytes).toBe(100);
  });

  it("lists the invoker address and authorised function", () => {
    const summary = summariseSimulation(buildSimulation("52341"), buildTransaction());

    expect(summary.authEntries).toEqual([
      { address: USER, method: "deposit", contract: CONTRACT_ID },
    ]);
  });

  it("flags a fee at or above 1 XLM", () => {
    const below = summariseSimulation(buildSimulation("9999800"), buildTransaction());
    const above = summariseSimulation(buildSimulation("9999900"), buildTransaction());

    expect(below.highFee).toBe(false);
    expect(above.highFee).toBe(true);
    expect(above.totalFee).toBe(FEE_HIGHLIGHT_THRESHOLD_STROOPS);
  });

  it("does not fail when the simulation has no resources or auth entries", () => {
    const sim = {
      _parsed: true,
      id: "1",
      latestLedger: 100,
      events: [],
      minResourceFee: "0",
    } as unknown as rpc.Api.SimulateTransactionSuccessResponse;

    const summary = summariseSimulation(sim, buildTransaction());

    expect(summary.instructions).toBe(0);
    expect(summary.authEntries).toEqual([]);
    expect(summary.totalFee).toBe(100n);
  });
});

describe("formatSignReviewFee", () => {
  it("formats stroops as XLM at full precision", () => {
    expect(formatSignReviewFee(0n)).toBe("0 XLM");
    expect(formatSignReviewFee(100n)).toBe("0.00001 XLM");
    expect(formatSignReviewFee(10_000_000n)).toBe("1 XLM");
  });
});

describe("formatReviewArgument", () => {
  it("renders scalars, addresses and arrays", () => {
    expect(formatReviewArgument(USER)).toBe(USER);
    expect(formatReviewArgument(42n)).toBe("42");
    expect(formatReviewArgument(false)).toBe("false");
    expect(formatReviewArgument([1, "a"])).toBe("1, a");
    expect(formatReviewArgument(null)).toBe("—");
  });
});
