import {
  Account,
  Address,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import { decodeContractError } from "@/lib/errors/decode";
import { getRpcServer, pollTransactionStatus } from "@/lib/rpc-tx";

export type UpgradeSigner = (
  txXdr: string,
  opts?: { network?: string; networkPassphrase?: string },
) => Promise<string | { error?: string; signedTxXdr?: string }>;

export interface ApproveUpgradeOptions {
  contractId?: string;
  rpcUrl?: string;
  networkPassphrase?: string;
  customRpcServer?: rpc.Server;
  intervalMs?: number;
  timeoutMs?: number;
}

/**
 * Builds, simulates, signs via the connected wallet signer, submits, and polls
 * confirmation for `upgrade_approve(caller, proposal_id)`.
 */
export async function approveUpgrade(
  proposalId: number | bigint,
  caller: string,
  signer: UpgradeSigner,
  options: ApproveUpgradeOptions = {},
): Promise<{ txHash: string; status: "confirmed"; result?: rpc.Api.GetTransactionResponse }> {
  const contractId = options.contractId || config.lendingId;
  if (!contractId) {
    throw new Error("Missing lending contract ID configuration.");
  }

  const networkPassphrase =
    options.networkPassphrase ||
    config.networkPassphrase ||
    "Test SDF Network ; September 2015";
  const rpcServer = getRpcServer(options.customRpcServer, options.rpcUrl);

  const accountRes = await rpcServer.getAccount(caller).catch(() => ({
    sequence: "1",
  }));
  const sourceAccount = new Account(caller, (accountRes as { sequence?: string }).sequence || "1");

  const tx = new TransactionBuilder(sourceAccount, {
    fee: "100",
    networkPassphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contractId,
        function: "upgrade_approve",
        args: [
          new Address(caller).toScVal(),
          nativeToScVal(BigInt(proposalId), { type: "u64" }),
        ],
      }),
    )
    .setTimeout(60)
    .build();

  let simulated = await rpcServer.simulateTransaction(tx);
  if ((simulated as { transactionData?: unknown; _parsed?: unknown })?.transactionData && !(simulated as { _parsed?: unknown })?._parsed) {
    simulated = rpc.parseRawSimulation(simulated as unknown as rpc.Api.RawSimulateTransactionResponse);
  }
  if (!rpc.Api.isSimulationSuccess(simulated)) {
    const errMsg = simulated.error || "Contract simulation failed.";
    const decoded = decodeContractError(errMsg);
    throw new Error(decoded.message || errMsg);
  }

  const preparedTx = rpc.assembleTransaction(tx, simulated).build();
  const signRes = await signer(preparedTx.toXDR(), { networkPassphrase });

  if (!signRes || (typeof signRes === "object" && signRes.error)) {
    const rawError = (typeof signRes === "object" && signRes.error) || "Transaction signature declined.";
    const decoded = decodeContractError(rawError);
    throw new Error(decoded.message || rawError);
  }

  const signedXdr = typeof signRes === "string" ? signRes : signRes.signedTxXdr;
  if (!signedXdr) {
    throw new Error("No signed transaction XDR returned by wallet.");
  }

  const sendRes = await rpcServer.sendTransaction({
    toXdr: () => signedXdr,
  } as unknown as Parameters<rpc.Server["sendTransaction"]>[0]);

  if (sendRes.status === "ERROR") {
    const errText = sendRes.errorResult?.toXDR("base64") || "Submission rejected";
    const decoded = decodeContractError(errText);
    throw new Error(decoded.message || errText);
  }

  const result = await pollTransactionStatus(sendRes.hash, {
    server: rpcServer,
    intervalMs: options.intervalMs,
    timeoutMs: options.timeoutMs,
  });

  return { txHash: sendRes.hash, status: "confirmed", result };
}
