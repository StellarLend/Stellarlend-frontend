import {
  Address,
  BASE_FEE,
  Contract,
  rpc,
  TransactionBuilder,
  nativeToScVal,
} from "@stellar/stellar-sdk";
import { signTransaction } from "@stellar/freighter-api";
import { config } from "@/lib/config";
import { simulateRead } from "@/lib/soroban-read";
import { getSorobanServer } from "@/lib/rpc";
import { calculateBurnAmounts, calculateMintShares } from "./liquidity-math";
import { minOutFromSlippage } from "./quote";
import { validateFirstDeposit } from "./validate";
import { classifySendResult, pollTransactionStatus } from "@/lib/rpc-tx";
import { summariseSimulation, type ConfirmSignReview } from "@/lib/sign-review";

const NETWORK_PASSPHRASE = config.networkPassphrase;
export const QUOTE_STALE_MS = 30_000;
export const MIN_SLIPPAGE_BPS = 1n; // 0.01%
export const MAX_SLIPPAGE_BPS = 5_000n; // 50%
export const DEFAULT_SLIPPAGE_BPS = 50n; // 0.5%

// 20 minutes in seconds (ledger close time is unix timestamp)
export const DEADLINE_WINDOW_SECONDS = 20 * 60;
export const SLIPPAGE_STORAGE_KEY = "stellarlend:swap:slippage_bps";

export type TokenState = {
  decimals: number;
  balance: bigint;
  trustline: "active" | "missing" | "unknown";
};

export type PoolSnapshot = {
  reserveA: bigint;
  reserveB: bigint;
  totalSupply: bigint;
  minimumReserve: bigint;
  userShares: bigint;
  tokenA: TokenState;
  tokenB: TokenState;
  feeBps?: bigint;
  minSwapIn?: bigint;
  maxImpactBps?: number;
  ledger?: number | null;
  fetchedAt?: number;
};

export type LiquidityAction =
  | { kind: "add"; amountA: bigint; amountB: bigint }
  | { kind: "remove"; shares: bigint };

export type LiquidityActionParams = {
  slippageBps?: bigint;
  deadline?: bigint;
  /** Shows the simulated fee, resources and auth entries before signing. */
  confirmSimulation?: ConfirmSignReview;
};

type HorizonAccount = { balances?: Array<Record<string, unknown>> };

function requireConfiguration(): void {
  const unset = [
    ["AMM pool", config.ammId],
    ["Token A", config.ammTokenAId],
    ["Token B", config.ammTokenBId],
  ].filter(([, id]) => !id).map(([name]) => name);
  if (unset.length) throw new Error(`AMM is not configured. Set ${unset.join(", ")} contract ID${unset.length > 1 ? "s" : ""}.`);
}

function server(): rpc.Server {
  return getSorobanServer();
}

async function readContract<T>(
  serverClient: rpc.Server,
  _sourceAddress: string,
  contractId: string,
  method: string,
  args: ReturnType<typeof nativeToScVal>[] = [],
): Promise<T> {
  const { native } = await simulateRead<T>({
    contractId,
    method,
    args,
    rpcServer: serverClient,
    passphrase: NETWORK_PASSPHRASE,
  });
  return native;
}

function readHorizonTrustline(asset: string, account: HorizonAccount | null): TokenState["trustline"] {
  if (!asset || !account?.balances) return "unknown";
  const separator = asset.indexOf(":");
  if (separator <= 0 || separator === asset.length - 1) return "unknown";
  const code = asset.slice(0, separator);
  const issuer = asset.slice(separator + 1);
  return account.balances.some((balance) => balance.asset_code === code && balance.asset_issuer === issuer)
    ? "active"
    : "missing";
}

export async function readPool(address: string): Promise<PoolSnapshot> {
  requireConfiguration();
  const rpcServer = server();
  const user = new Address(address).toScVal();
  const horizonResponse = await fetch(`${config.horizon}/accounts/${address}`);
  let horizonAccount: HorizonAccount | null = null;
  if (horizonResponse.ok) horizonAccount = await horizonResponse.json() as HorizonAccount;
  else if (horizonResponse.status !== 404) throw new Error(`Horizon account lookup failed (${horizonResponse.status}).`);

  let latestLedger: number | null = null;
  try {
    const latest = await rpcServer.getLatestLedger();
    latestLedger = latest.sequence;
  } catch {
    // optional ledger sequence
  }

  const [
    reserves,
    totalSupply,
    userShares,
    minimumReserve,
    feeBpsVal,
    minSwapInVal,
    maxImpactBpsVal,
    decimalsA,
    decimalsB,
    balanceA,
    balanceB,
  ] = await Promise.all([
    readContract<unknown[]>(rpcServer, address, config.ammId, "get_reserves"),
    readContract<bigint>(rpcServer, address, config.ammId, "get_total_supply"),
    readContract<bigint>(rpcServer, address, config.ammId, "get_lp_balance", [user]),
    readContract<bigint>(rpcServer, address, config.ammId, "get_min_liquidity").catch(() => 0n),
    readContract<bigint | number>(rpcServer, address, config.ammId, "get_fee_bps").catch(() => 30n),
    readContract<bigint | number>(rpcServer, address, config.ammId, "get_min_swap_in").catch(() => 0n),
    readContract<number | bigint>(rpcServer, address, config.ammId, "get_max_impact_bps").catch(() => 0xffff_ffff),
    readContract<number | bigint>(rpcServer, address, config.ammTokenAId, "decimals"),
    readContract<number | bigint>(rpcServer, address, config.ammTokenBId, "decimals"),
    readContract<bigint>(rpcServer, address, config.ammTokenAId, "balance", [user]),
    readContract<bigint>(rpcServer, address, config.ammTokenBId, "balance", [user]),
  ]);
  if (!Array.isArray(reserves) || reserves.length !== 2) throw new Error("AMM returned an invalid reserve tuple.");
  const tokenDecimalsA = Number(decimalsA);
  const tokenDecimalsB = Number(decimalsB);
  if (![tokenDecimalsA, tokenDecimalsB].every((decimals) => Number.isInteger(decimals) && decimals >= 0 && decimals <= 18)) {
    throw new Error("A pool token returned invalid decimals.");
  }
  return {
    reserveA: BigInt(reserves[0] as bigint),
    reserveB: BigInt(reserves[1] as bigint),
    totalSupply: BigInt(totalSupply),
    userShares: BigInt(userShares),
    minimumReserve: BigInt(minimumReserve ?? 0n),
    feeBps: BigInt(feeBpsVal ?? 30n),
    minSwapIn: BigInt(minSwapInVal ?? 0n),
    maxImpactBps: Number(maxImpactBpsVal ?? 0xffff_ffff),
    tokenA: {
      decimals: tokenDecimalsA,
      balance: BigInt(balanceA),
      trustline: readHorizonTrustline(config.ammTokenAHorizonAsset, horizonAccount),
    },
    tokenB: {
      decimals: tokenDecimalsB,
      balance: BigInt(balanceB),
      trustline: readHorizonTrustline(config.ammTokenBHorizonAsset, horizonAccount),
    },
    ledger: latestLedger,
    fetchedAt: 1,
  };
}

export type SimulatedSwapQuote = {
  amountOut: bigint;
  fee: bigint;
  reserveAAfter: bigint;
  reserveBAfter: bigint;
};

export async function simulateSwapQuote(
  sourceAddress: string,
  amountIn: bigint,
  feeBps: bigint,
  aForB: boolean,
): Promise<SimulatedSwapQuote> {
  requireConfiguration();
  const rpcServer = server();
  const args = [
    nativeToScVal(amountIn, { type: "i128" }),
    nativeToScVal(feeBps, { type: "i128" }),
    nativeToScVal(aForB, { type: "bool" }),
  ];

  type RawQuote = {
    amount_out?: bigint;
    fee?: bigint;
    reserve_a_after?: bigint;
    reserve_b_after?: bigint;
    amountOut?: bigint;
    reserveAAfter?: bigint;
    reserveBAfter?: bigint;
  };

  const raw = await readContract<RawQuote>(
    rpcServer,
    sourceAddress,
    config.ammId,
    "get_swap_quote",
    args,
  );

  return {
    amountOut: BigInt(raw.amount_out ?? raw.amountOut ?? 0n),
    fee: BigInt(raw.fee ?? 0n),
    reserveAAfter: BigInt(raw.reserve_a_after ?? raw.reserveAAfter ?? 0n),
    reserveBAfter: BigInt(raw.reserve_b_after ?? raw.reserveBAfter ?? 0n),
  };
}

function validateAction(snapshot: PoolSnapshot, action: LiquidityAction): string | null {
  if (action.kind === "add") {
    if (action.amountA <= 0n || action.amountB <= 0n) return "Enter positive amounts for both pool tokens.";
    if (action.amountA > snapshot.tokenA.balance) return "Insufficient Token A balance for this deposit.";
    if (action.amountB > snapshot.tokenB.balance) return "Insufficient Token B balance for this deposit.";
    const preview = calculateMintShares(snapshot.totalSupply, action.amountA, action.amountB, snapshot.reserveA, snapshot.reserveB);
    if (!preview.ok) return contractErrorMessage(preview.error);
    const depositIssues = validateFirstDeposit({
      totalSupply: snapshot.totalSupply,
      amountA: action.amountA,
      amountB: action.amountB,
      reserveA: snapshot.reserveA,
      reserveB: snapshot.reserveB,
      minLiquidity: snapshot.minimumReserve,
    });
    if (depositIssues.includes("below_min_liquidity")) {
      return "First deposit must mint more LP shares than the minimum liquidity.";
    }
    return null;
  }

  if (action.shares <= 0n) return "Enter a positive amount of LP shares.";
  if (action.shares > snapshot.userShares) return "Insufficient LP balance for this withdrawal.";
  const preview = calculateBurnAmounts(action.shares, snapshot.totalSupply, snapshot.reserveA, snapshot.reserveB);
  if (!preview.ok) return contractErrorMessage(preview.error);
  if (snapshot.reserveA - preview.value.amountA < snapshot.minimumReserve
    || snapshot.reserveB - preview.value.amountB < snapshot.minimumReserve) {
    return "This withdrawal would leave a pool reserve below its minimum liquidity floor.";
  }
  return null;
}

function previewAmounts(snapshot: PoolSnapshot, action: LiquidityAction): bigint[] | null {
  if (action.kind === "add") {
    const preview = calculateMintShares(snapshot.totalSupply, action.amountA, action.amountB, snapshot.reserveA, snapshot.reserveB);
    return preview.ok ? [preview.value.shares] : null;
  }
  const preview = calculateBurnAmounts(action.shares, snapshot.totalSupply, snapshot.reserveA, snapshot.reserveB);
  return preview.ok ? [preview.value.amountA, preview.value.amountB] : null;
}

export function previewMovementPercent(previous: PoolSnapshot, current: PoolSnapshot, action: LiquidityAction): number {
  const before = previewAmounts(previous, action);
  const after = previewAmounts(current, action);
  if (before === null || after === null) return before === after ? 0 : 100;
  return Math.max(...before.map((oldAmount, index) => {
    const newAmount = after[index];
    if (oldAmount === 0n) return newAmount === 0n ? 0 : 100;
    const difference = oldAmount > newAmount ? oldAmount - newAmount : newAmount - oldAmount;
    return Number(difference * 1_000_000n / oldAmount) / 10_000;
  }));
}

export function contractErrorMessage(message: string): string {
  const readable: Array<[string, number | null, string]> = [
    ["SlippageExceeded", null, "Swap output fell below your minimum received amount (slippage tolerance exceeded)."],
    ["PriceImpactExceeded", null, "Price impact exceeds the pool's safety threshold."],
    ["AmountBelowMinSwapIn", null, "Input amount is below the pool's minimum swap requirement."],
    ["ZeroOutput", null, "Output amount rounds to zero; swap cannot proceed."],
    ["EmptyPool", null, "The pool has no liquidity available for this swap."],
    ["NonPositiveAmount", null, "Enter a positive swap amount."],
    ["InsufficientLiquidityMinted", 9, "This deposit is too small to mint any LP shares."],
    ["InsufficientLpBalance", 14, "You do not have enough LP shares for this withdrawal."],
    ["BelowMinLiquidity", 17, "This withdrawal would leave the pool below its minimum reserve floor."],
    ["ReentrantFlashSwap", 6, "The pool is temporarily locked by an active flash swap."],
    ["ZeroReserve", 13, "The pool has an empty reserve and cannot calculate a share preview."],
    ["InvalidBurnAmount", 12, "Enter a positive amount of LP shares."],
    ["BurnExceedsSupply", 11, "The requested LP shares exceed the pool's total supply."],
    ["DeadlineExpired", null, "The transaction deadline has passed. Please try again."],
  ];
  for (const [name, code, messageText] of readable) {
    if (message.includes(name) || (code !== null && new RegExp(`Error\\(Contract,\\s*#?${code}\\)`).test(message))) {
      return messageText;
    }
  }
  if (/user rejected|rejected the request|declined|cancelled|canceled/i.test(message)) return "Transaction cancelled in Freighter.";
  return message || "The transaction failed. Please try again.";
}

/**
 * Builds arguments for swap_a_for_b or swap_b_for_a contract calls.
 * The pool contract exposes separate methods for each direction with exactly 3 arguments.
 */
export function buildSwapArgs(
  address: string,
  amountIn: bigint,
  minOut: bigint,
  aForB: boolean,
): { method: string; args: ReturnType<typeof nativeToScVal>[] } {
  return {
    method: aForB ? "swap_a_for_b" : "swap_b_for_a",
    args: [
      new Address(address).toScVal(),
      nativeToScVal(amountIn, { type: "i128" }),
      nativeToScVal(minOut, { type: "i128" }),
    ],
  };
}

/**
 * Computes a deadline as ledger close time + window.
 * Uses getLatestLedger from RPC to avoid browser clock skew.
 */
export async function computeDeadline(rpcServer: rpc.Server): Promise<bigint> {
  const latest = await rpcServer.getLatestLedger();
  // Ledger close time is in seconds since epoch
  const closeTime = BigInt(latest.closeTime ?? Math.floor(Date.now() / 1000));
  return closeTime + BigInt(DEADLINE_WINDOW_SECONDS);
}

/**
 * Builds arguments for add_liquidity contract call.
 * Contract signature: add_liquidity(caller, amount_a_desired, amount_b_desired, amount_a_min, amount_b_min, min_shares, deadline)
 */
export function buildAddLiquidityArgs(
  address: string,
  amountADesired: bigint,
  amountBDesired: bigint,
  amountAMin: bigint,
  amountBMin: bigint,
  minShares: bigint,
  deadline: bigint,
): { method: string; args: ReturnType<typeof nativeToScVal>[] } {
  return {
    method: "add_liquidity",
    args: [
      new Address(address).toScVal(),
      nativeToScVal(amountADesired, { type: "i128" }),
      nativeToScVal(amountBDesired, { type: "i128" }),
      nativeToScVal(amountAMin, { type: "i128" }),
      nativeToScVal(amountBMin, { type: "i128" }),
      nativeToScVal(minShares, { type: "i128" }),
      nativeToScVal(deadline, { type: "u64" }),
    ],
  };
}

/**
 * Builds arguments for remove_liquidity contract call.
 * Contract signature: remove_liquidity(caller, shares, amount_a_min, amount_b_min, deadline)
 */
export function buildRemoveLiquidityArgs(
  address: string,
  shares: bigint,
  amountAMin: bigint,
  amountBMin: bigint,
  deadline: bigint,
): { method: string; args: ReturnType<typeof nativeToScVal>[] } {
  return {
    method: "remove_liquidity",
    args: [
      new Address(address).toScVal(),
      nativeToScVal(shares, { type: "i128" }),
      nativeToScVal(amountAMin, { type: "i128" }),
      nativeToScVal(amountBMin, { type: "i128" }),
      nativeToScVal(deadline, { type: "u64" }),
    ],
  };
}

/**
 * Reads the slippage tolerance from session storage (shared with swap panel).
 */
export function readSlippageBps(): bigint {
  if (typeof window === "undefined") return DEFAULT_SLIPPAGE_BPS;
  try {
    const saved = window.sessionStorage.getItem(SLIPPAGE_STORAGE_KEY);
    if (saved) {
      const parsed = parseSlippageString(saved);
      if (parsed !== null) return parsed;
    }
  } catch {
    // Ignore storage access errors
  }
  return DEFAULT_SLIPPAGE_BPS;
}

/**
 * Parses a slippage string (e.g., "0.5") to basis points (e.g., 50n).
 * Returns null if invalid.
 */
export function parseSlippageString(str: string): bigint | null {
  const trimmed = str.trim();
  if (!trimmed) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [whole, frac = ""] = trimmed.split(".");
  const bps = BigInt(whole) * 100n + BigInt(frac.padEnd(2, "0"));
  if (bps < MIN_SLIPPAGE_BPS || bps > MAX_SLIPPAGE_BPS) return null;
  return bps;
}

function ensureCorrectNetwork(network: string | undefined, passphrase: string | undefined): void {
  const expected = config.network === "mainnet" ? "PUBLIC" : config.network.toUpperCase();
  const expectedPassphrase = config.networkPassphrase;
  if (!network || network.toUpperCase() !== expected || passphrase !== expectedPassphrase) {
    throw new Error(`Freighter is on ${network ?? "an unknown network"}. Switch to Stellar ${expected.toLowerCase()} before signing.`);
  }
}

async function signSubmitAndPoll(
  address: string,
  method: string,
  args: ReturnType<typeof nativeToScVal>[],
  confirmSimulation?: ConfirmSignReview,
): Promise<string> {
  const freighter = await import("@stellar/freighter-api");
  const rpcServer = server();
  const account = await rpcServer.getAccount(address);
  const transaction = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(config.ammId).call(method, ...args))
    .setTimeout(30)
    .build();
  const simulation = await rpcServer.simulateTransaction(transaction);
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(contractErrorMessage(simulation.error));
  }
  if (confirmSimulation) {
    const confirmed = await confirmSimulation(summariseSimulation(simulation, transaction));
    if (!confirmed) throw new Error("Transaction cancelled.");
  }
  const prepared = await rpcServer.prepareTransaction(transaction);
  const signed = await freighter.signTransaction(prepared.toXDR(), { networkPassphrase: NETWORK_PASSPHRASE });
  if (signed.error) throw new Error(signed.error.message);
  const signedTx = TransactionBuilder.fromXDR(signed.signedTxXdr, NETWORK_PASSPHRASE);
  const submitted = await rpcServer.sendTransaction(signedTx);
  const sendResult = classifySendResult(submitted);
  if (sendResult.kind === "busy") {
    throw new Error(sendResult.message);
  }
  if (sendResult.kind === "error") {
    throw new Error(sendResult.message);
  }

  await pollTransactionStatus(sendResult.hash, {
    server: rpcServer,
    timeoutMs: 120_000,
    intervalMs: 2_000,
  });
  return sendResult.hash;
}

export async function submitLiquidityAction(
  address: string,
  action: LiquidityAction,
  previousSnapshot: PoolSnapshot,
  confirmPreviewChange: (differencePercent: number) => boolean,
  params: LiquidityActionParams = {},
): Promise<string> {
  requireConfiguration();
  const freighter = await import("@stellar/freighter-api");
  const network = await freighter.getNetwork();
  if (network.error) throw new Error(network.error.message);
  ensureCorrectNetwork(network.network, network.networkPassphrase);

  const current = await readPool(address);
  const movement = previewMovementPercent(previousSnapshot, current, action);
  if (movement > 0.5 && !confirmPreviewChange(movement)) throw new Error("Transaction cancelled because the preview changed.");
  const validation = validateAction(current, action);
  if (validation) throw new Error(validation);

  const rpcServer = server();
  const deadline = params.deadline ?? (await computeDeadline(rpcServer));
  const slippageBps = params.slippageBps ?? readSlippageBps();

  if (action.kind === "add") {
    // Calculate minimum amounts based on slippage tolerance
    const amountAMin = (action.amountA * (10_000n - slippageBps)) / 10_000n;
    const amountBMin = (action.amountB * (10_000n - slippageBps)) / 10_000n;
    
    // Calculate minimum shares from liquidity math
    const preview = calculateMintShares(current.totalSupply, action.amountA, action.amountB, current.reserveA, current.reserveB);
    if (!preview.ok) throw new Error(contractErrorMessage(preview.error));
    const minShares = preview.value.shares;

    const { method, args } = buildAddLiquidityArgs(
      address,
      action.amountA,
      action.amountB,
      amountAMin,
      amountBMin,
      minShares,
      deadline,
    );
    return signSubmitAndPoll(address, method, args, params.confirmSimulation);
  } else {
    // Calculate minimum output amounts for removal based on slippage tolerance
    const preview = calculateBurnAmounts(action.shares, current.totalSupply, current.reserveA, current.reserveB);
    if (!preview.ok) throw new Error(contractErrorMessage(preview.error));
    const amountAMin = (preview.value.amountA * (10_000n - slippageBps)) / 10_000n;
    const amountBMin = (preview.value.amountB * (10_000n - slippageBps)) / 10_000n;

    const { method, args } = buildRemoveLiquidityArgs(
      address,
      action.shares,
      amountAMin,
      amountBMin,
      deadline,
    );
    return signSubmitAndPoll(address, method, args, params.confirmSimulation);
  }
}

export type SwapParams = {
  amountIn: bigint;
  aForB: boolean;
  slippageBps?: bigint;
  quotedAmountOut: bigint;
  quoteTimestamp: number;
  feeBps?: bigint;
  /** Shows the simulated fee, resources and auth entries before signing. */
  confirmSimulation?: ConfirmSignReview;
};

export async function submitSwap(
  address: string,
  params: SwapParams,
): Promise<string> {
  requireConfiguration();
  if (params.amountIn <= 0n) {
    throw new Error("Enter a positive swap amount.");
  }
  const slippageBps = params.slippageBps ?? DEFAULT_SLIPPAGE_BPS;
  if (slippageBps < MIN_SLIPPAGE_BPS || slippageBps > MAX_SLIPPAGE_BPS) {
    throw new Error("Slippage tolerance must be between 0.01% and 50%.");
  }

  const freighter = await import("@stellar/freighter-api");
  const network = await freighter.getNetwork();
  if (network.error) throw new Error(network.error.message);
  ensureCorrectNetwork(network.network, network.networkPassphrase);

  let effectiveAmountOut = params.quotedAmountOut;
  if (Date.now() - params.quoteTimestamp > QUOTE_STALE_MS) {
    const freshQuote = await simulateSwapQuote(
      address,
      params.amountIn,
      params.feeBps ?? 30n,
      params.aForB,
    );
    effectiveAmountOut = freshQuote.amountOut;
  }

  const minOut = minOutFromSlippage(effectiveAmountOut, slippageBps);
  const { method, args } = buildSwapArgs(address, params.amountIn, minOut, params.aForB);

  return signSubmitAndPoll(address, method, args, params.confirmSimulation);
}