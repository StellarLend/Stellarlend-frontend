import {
  Address,
  Contract,
  Keypair,
  Operation,
  TimeoutInfinite,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const RPC_URL = process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || "http://localhost:8000/rpc";
const HORIZON_URL = process.env.NEXT_PUBLIC_HORIZON_URL || "http://localhost:8000";
const NETWORK_PASSPHRASE =
  process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE || "Standalone Network ; February 2017";

const WASM_PATH =
  process.env.LENDING_WASM_PATH ||
  path.resolve(process.cwd(), "contracts", "stellar_lend_lending.wasm");

async function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForRpcReady(server: rpc.Server, timeoutMs = 60000) {
  const start = Date.now();
  console.log(`Checking RPC health at ${RPC_URL}...`);
  while (Date.now() - start < timeoutMs) {
    try {
      const health = await server.getHealth();
      if (health.status === "healthy") {
        console.log("Soroban RPC is healthy!");
        return;
      }
    } catch {
      // Retry
    }
    await wait(2000);
  }
  throw new Error(`Timeout waiting for RPC at ${RPC_URL}`);
}

// Quickstart reports Soroban RPC healthy before its Friendbot is up, so early
// requests get 502s. Retry until Friendbot answers or the timeout expires.
async function fundKeypair(publicKey: string, timeoutMs = 120000) {
  console.log(`Funding account ${publicKey} via Friendbot...`);
  const friendbotUrl = `${HORIZON_URL}/friendbot?addr=${encodeURIComponent(publicKey)}`;
  const start = Date.now();
  let lastError = "";
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(friendbotUrl);
      if (res.ok) {
        console.log(`Funded ${publicKey}`);
        return;
      }
      lastError = `${res.status} ${await res.text()}`;
      // A 4xx other than 429 will not succeed on retry.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) break;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await wait(3000);
  }
  throw new Error(`Friendbot funding failed for ${publicKey}: ${lastError}`);
}

type SignableTx = Parameters<rpc.Server["sendTransaction"]>[0] & { sign: (kp: Keypair) => void };

// Submit a prepared transaction and wait for a final status. sendTransaction can
// return ERROR / TRY_AGAIN_LATER without the hash ever landing, so polling
// getTransaction blindly would hang until the job timeout.
async function submitAndWait(
  server: rpc.Server,
  tx: SignableTx,
  label: string,
  timeoutMs = 60000
): Promise<rpc.Api.GetTransactionResponse> {
  let sent = await server.sendTransaction(tx);
  for (let attempt = 0; sent.status === "TRY_AGAIN_LATER" && attempt < 10; attempt++) {
    await wait(2000);
    sent = await server.sendTransaction(tx);
  }
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
    const detail = sent.errorResult ? sent.errorResult.toXDR("base64") : "";
    throw new Error(`${label}: sendTransaction returned ${sent.status} ${detail}`);
  }
  const start = Date.now();
  let status = await server.getTransaction(sent.hash);
  while (status.status === "NOT_FOUND") {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`${label}: transaction ${sent.hash} not found after ${timeoutMs}ms`);
    }
    await wait(1000);
    status = await server.getTransaction(sent.hash);
  }
  console.log(`${label}: ${status.status}`);
  return status;
}

async function fundKeypairIfNeeded(server: rpc.Server, publicKey: string, timeoutMs = 120000) {
  try {
    await server.getAccount(publicKey);
    console.log(`Account ${publicKey} is already funded.`);
    return;
  } catch {
    // Account does not exist yet; fund via Friendbot.
  }
  await fundKeypair(publicKey, timeoutMs);
}

async function main() {
  const server = new rpc.Server(RPC_URL, { allowHttp: true });
  await waitForRpcReady(server);

  const adminKeypair = process.env.TEST_ADMIN_SECRET
    ? Keypair.fromSecret(process.env.TEST_ADMIN_SECRET)
    : Keypair.random();
  const userKeypair = process.env.TEST_USER_SECRET
    ? Keypair.fromSecret(process.env.TEST_USER_SECRET)
    : Keypair.random();
  const writeUserKeypair = process.env.TEST_WRITE_USER_SECRET
    ? Keypair.fromSecret(process.env.TEST_WRITE_USER_SECRET)
    : Keypair.random();

  console.log(`Admin Public:      ${adminKeypair.publicKey()}`);
  console.log(`User Public:       ${userKeypair.publicKey()}`);
  console.log(`Write User Public: ${writeUserKeypair.publicKey()}`);

  await fundKeypairIfNeeded(server, adminKeypair.publicKey());
  await fundKeypairIfNeeded(server, userKeypair.publicKey());
  await fundKeypairIfNeeded(server, writeUserKeypair.publicKey());
  await wait(1500);

  let contractId = process.env.NEXT_PUBLIC_LENDING_CONTRACT_ID;
  const reusedContract = Boolean(contractId);

  if (!contractId) {
    console.log(`Reading WASM from ${WASM_PATH}...`);
    let wasmBytes: Buffer;
    try {
      wasmBytes = await fs.readFile(WASM_PATH);
    } catch (err: unknown) {
      throw new Error(
        `Could not read WASM file at ${WASM_PATH}. Set LENDING_WASM_PATH or build the contract first: ${err}`
      );
    }

    const adminAccount = await server.getAccount(adminKeypair.publicKey());

    console.log("Installing WASM code...");
    const installOp = Operation.uploadContractWasm({ wasm: wasmBytes });
    let installTx = new TransactionBuilder(adminAccount, {
      fee: "1000000",
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(installOp)
      .setTimeout(TimeoutInfinite)
      .build();

    installTx = await server.prepareTransaction(installTx);
    installTx.sign(adminKeypair);
    const txStatus = await submitAndWait(server, installTx, "Upload WASM");
    if (txStatus.status !== "SUCCESS") {
      throw new Error(`WASM upload failed with status: ${txStatus.status}`);
    }

    // The upload returns the WASM hash as bytes (a Uint8Array, not a Buffer). The
    // hash is just SHA-256 of the WASM, so fall back to computing it locally.
    const wasmHashVal = txStatus.returnValue ? scValToNative(txStatus.returnValue) : null;
    const wasmHash: Buffer =
      wasmHashVal instanceof Uint8Array && wasmHashVal.length === 32
        ? Buffer.from(wasmHashVal)
        : createHash("sha256").update(wasmBytes).digest();

    console.log(`Installed WASM.`);

    console.log("Creating contract instance...");
    const adminAccForDeploy = await server.getAccount(adminKeypair.publicKey());
    const createOp = Operation.createCustomContract({
      address: new Address(adminKeypair.publicKey()),
      wasmHash,
    });

    let createTx = new TransactionBuilder(adminAccForDeploy, {
      fee: "1000000",
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(createOp)
      .setTimeout(TimeoutInfinite)
      .build();

    createTx = await server.prepareTransaction(createTx);
    createTx.sign(adminKeypair);
    const deployStatus = await submitAndWait(server, createTx, "Create contract");
    if (deployStatus.status !== "SUCCESS") {
      throw new Error(`Contract deployment failed: ${deployStatus.status}`);
    }

    const returnAddress = deployStatus.returnValue ? scValToNative(deployStatus.returnValue) : null;
    contractId = typeof returnAddress === "string" ? returnAddress : Address.fromScVal(deployStatus.returnValue!).toString();
    console.log(`Deployed Lending Contract ID: ${contractId}`);
  }

  console.log(`Initializing contract ${contractId}...`);
  const contract = new Contract(contractId!);

  try {
    const adminAccount = await server.getAccount(adminKeypair.publicKey());
    let initTx = new TransactionBuilder(adminAccount, {
      fee: "100000",
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(
        contract.call("initialize", new Address(adminKeypair.publicKey()).toScVal())
      )
      .setTimeout(TimeoutInfinite)
      .build();

    initTx = await server.prepareTransaction(initTx);
    initTx.sign(adminKeypair);
    const initStatus = await submitAndWait(server, initTx, "Initialize");
    console.log(`Initialized contract. Status: ${initStatus.status}`);
  } catch (err: unknown) {
    if (reusedContract) {
      console.log(`Skipping initialize for reused contract ${contractId}: ${err instanceof Error ? err.message : String(err)}`);
    } else {
      throw err;
    }
  }

  const depositAmount = BigInt(process.env.TEST_DEPOSIT_AMOUNT || "1000000000");
  const borrowAmount = BigInt(process.env.TEST_BORROW_AMOUNT || "100000000");

  // Seed a deposit for the read-only/liquidity user (idempotent if reused and already deposited).
  console.log(`Depositing ${depositAmount} for user ${userKeypair.publicKey()}...`);
  try {
    const userAccount = await server.getAccount(userKeypair.publicKey());
    let depositTx = new TransactionBuilder(userAccount, {
      fee: "100000",
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(
        contract.call(
          "deposit",
          new Address(userKeypair.publicKey()).toScVal(),
          nativeToScVal(depositAmount, { type: "i128" })
        )
      )
      .setTimeout(TimeoutInfinite)
      .build();

    depositTx = await server.prepareTransaction(depositTx);
    depositTx.sign(userKeypair);
    const depStatus = await submitAndWait(server, depositTx, "Deposit");
    console.log(`Deposit completed with status: ${depStatus.status}`);
  } catch (err: unknown) {
    if (reusedContract) {
      console.log(`Skipping deposit for reused contract ${contractId}: ${err instanceof Error ? err.message : String(err)}`);
    } else {
      throw err;
    }
  }

  const envContent = [
    `NEXT_PUBLIC_LENDING_CONTRACT_ID=${contractId}`,
    `NEXT_PUBLIC_SOROBAN_RPC_URL=${RPC_URL}`,
    `NEXT_PUBLIC_HORIZON_URL=${HORIZON_URL}`,
    `NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE="${NETWORK_PASSPHRASE}"`,
    `TEST_ADMIN_PUBLIC_KEY=${adminKeypair.publicKey()}`,
    `TEST_ADMIN_SECRET=${adminKeypair.secret()}`,
    `TEST_USER_PUBLIC_KEY=${userKeypair.publicKey()}`,
    `TEST_USER_SECRET=${userKeypair.secret()}`,
    `TEST_WRITE_USER_PUBLIC_KEY=${writeUserKeypair.publicKey()}`,
    `TEST_WRITE_USER_SECRET=${writeUserKeypair.secret()}`,
    `TEST_DEPOSIT_AMOUNT=${depositAmount}`,
    `TEST_BORROW_AMOUNT=${borrowAmount}`,
  ].join("\n");

  const envPath = path.resolve(process.cwd(), ".env.integration");
  await fs.writeFile(envPath, envContent, "utf8");
  console.log(`Integration test environment configuration written to ${envPath}`);
}

main().catch((err) => {
  console.error("Integration setup failed:", err);
  process.exit(1);
});
