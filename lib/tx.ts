import {
  rpc,
  TransactionBuilder,
  Operation,
  Account,
  xdr,
} from "@stellar/stellar-sdk";
import { signTransaction } from "@stellar/freighter-api";
import { config } from "./config";
import { decodeContractError } from "./errors/decode";
import {
  getRpcServer,
  pollTransactionStatus as pollSharedTransactionStatus,
} from "./rpc-tx";
import { summariseSimulation, type ConfirmSignReview } from "./sign-review";

export { getRpcServer };

export interface TxSubmitOptions {
  signerAddress: string;
  contractId?: string;
  rpcUrl?: string;
  networkPassphrase?: string;
  freighterSigner?: (
    txXdr: string,
    opts?: { network?: string; networkPassphrase?: string }
  ) => Promise<string | { error?: string; signedTxXdr?: string }>;
  customRpcServer?: rpc.Server;
  verifyCallerRole?: () => Promise<void>;
  pollIntervalMs?: number;
  timeoutMs?: number;
  /** Shows the simulated fee, resources and auth entries before signing. */
  confirmSimulation?: ConfirmSignReview;
}

/**
 * Polls for transaction confirmation using getTransaction until SUCCESS, FAILED, or timeout.
 */
export async function pollTransactionStatus(
  txHash: string,
  rpcServer: rpc.Server = getRpcServer(),
  pollIntervalMs = 1500,
  timeoutMs = 60000
): Promise<rpc.Api.GetTransactionResponse> {
  return pollSharedTransactionStatus(txHash, {
    server: rpcServer,
    intervalMs: pollIntervalMs,
    timeoutMs,
  });
}

/**
 * Executes a Soroban write invocation with pre-signing role verification,
 * simulation, Freighter signing, submission to RPC, and confirmation polling.
 */
export async function executeContractCall(
  functionName: string,
  args: xdr.ScVal[],
  options: TxSubmitOptions
): Promise<{ txHash: string; status: "confirmed"; result?: rpc.Api.GetTransactionResponse }> {
  const contractId = options.contractId || config.lendingId;
  const networkPassphrase =
    options.networkPassphrase ||
    config.networkPassphrase ||
    "Test SDF Network ; September 2015";
  const rpcServer = getRpcServer(options.customRpcServer, options.rpcUrl);
  const freighter = options.freighterSigner || signTransaction;

  if (!contractId) {
    throw new Error("Missing contract ID configuration.");
  }

  // 1. Re-verify caller role before signing if a verifier is provided
  if (options.verifyCallerRole) {
    await options.verifyCallerRole();
  }

  // 2. Fetch current source account sequence
  const accountRes = await rpcServer.getAccount(options.signerAddress).catch(() => ({
    sequence: "1",
  }));

  const sourceAccount = new Account(
    options.signerAddress,
    (accountRes as any).sequence || "1"
  );

  const tx = new TransactionBuilder(sourceAccount, {
    fee: "100",
    networkPassphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contractId,
        function: functionName,
        args,
      })
    )
    .setTimeout(60)
    .build();

  // 3. Simulate transaction
  let simulated = await rpcServer.simulateTransaction(tx);
  if ((simulated as any)?.transactionData && !(simulated as any)?._parsed) {
    simulated = rpc.parseRawSimulation(simulated as any);
  }
  if (!rpc.Api.isSimulationSuccess(simulated)) {
    const errMsg = simulated.error || "Contract simulation failed.";
    const decoded = decodeContractError(errMsg);
    throw new Error(decoded.message || errMsg);
  }

  // 4. Let the user review the simulated fee, resources and auth entries
  if (options.confirmSimulation) {
    const confirmed = await options.confirmSimulation(summariseSimulation(simulated, tx));
    if (!confirmed) throw new Error("Transaction cancelled.");
  }

  // 5. Assemble prepared transaction
  const preparedTx = rpc.assembleTransaction(tx, simulated).build();

  // 6. Request Freighter signature
  let signRes: any;
  try {
    let txXdr: string;
    try {
      txXdr = preparedTx.toXDR();
    } catch {
      txXdr = preparedTx.toEnvelope().toXDR("base64");
    }
    signRes = await freighter(txXdr, {
      networkPassphrase,
    });
  } catch (err) {
    const decoded = decodeContractError(err);
    throw new Error(decoded.message || "Failed to sign transaction with Freighter.");
  }

  if (!signRes || signRes.error) {
    const rawError = signRes?.error || "Transaction signature declined by user.";
    const decoded = decodeContractError(rawError);
    throw new Error(decoded.message || rawError);
  }

  const signedXdr = typeof signRes === "string" ? signRes : signRes.signedTxXdr;
  if (!signedXdr) {
    throw new Error("No signed transaction XDR returned by Freighter.");
  }

  // 7. Submit to network
  // Pass an object with toXdr() to avoid jsdom Uint8Array cross-realm deserialization quirks
  const sendRes = await rpcServer.sendTransaction({
    toXdr: () => signedXdr,
  } as any);

  if (sendRes.status === "ERROR") {
    const errText = sendRes.errorResult?.toXDR("base64") || "Submission rejected";
    const decoded = decodeContractError(errText);
    throw new Error(decoded.message || errText);
  }

  // 8. Poll confirmation
  const confirmedTx = await pollTransactionStatus(
    sendRes.hash,
    rpcServer,
    options.pollIntervalMs,
    options.timeoutMs
  );

  return { txHash: sendRes.hash, status: "confirmed", result: confirmedTx };
}
