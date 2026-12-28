"use client";

/**
 * useTradeForm
 *
 * Owns the trade form state of the markets screen:
 *   - The active trade mode (supply / borrow / withdraw / repay) and switching.
 *   - The amount input plus locale-aware parsing and localized validation
 *     messages (empty, invalid format, negative, too many decimals, too large).
 *   - The projected position / repay breakdown preview for the typed amount.
 *   - Submit for both paths: on-chain submitLendingAction / submitAssetAction (with pending-tx
 *     duplicate guard and toast tracking) and the demo ledger fallback.
 *   - The Max button computation for the selected market and mode.
 */

import { useCallback, useMemo, useState } from "react";
import { config } from "@/lib/config";
import { toBaseUnits, type AmountError } from "@/lib/amount";
import { normaliseAmountInput } from "@/lib/amount-input";
import {
  canBorrow,
  canWithdraw,
  toFloat,
  type Ledger,
} from "@/lib/demo-ledger";
import {
  exceedsIsolationCeiling,
  getIsolationRemaining,
} from "@/lib/market-params";
import {
  formatNumber,
  type Locale,
  type Market,
  type MarketPositionMap,
} from "@/lib/markets";
import {
  maxAmount,
  projectPosition,
  projectRepayBreakdown,
  type ProjectedDebtBreakdown,
  type ProjectedPosition,
  type TradeMode,
} from "@/lib/projection";
import {
  submitAssetAction,
  submitLendingAction,
  type LendingTx,
} from "@/lib/lending-client";
import type { ConfirmSignReview } from "@/lib/sign-review";
import type { PendingTxEntry, PendingTxKind } from "@/lib/pending-tx";
import type { TradeOracleGuard } from "./use-oracle-guard";
import type { RepayBreakdownPreview } from "@/components/trade-preview";

export const TRADE_ACTIONS: readonly TradeMode[] = [
  "supply",
  "borrow",
  "withdraw",
  "repay",
] as const;

export type TradeFormMessage = { text: string; isError: boolean } | null;

export type TradeFormSigner = (
  xdr: string,
  options?: { networkPassphrase?: string }
) => Promise<string>;

export type TradeFormPendingTxs = {
  isDuplicate: (action: PendingTxKind, symbol: string) => boolean;
  record: (entry: PendingTxEntry) => void;
};

export type TradeFormToastCenter = {
  addToast: (params: {
    id?: string;
    action: PendingTxKind;
    symbol: string;
    tx: LendingTx;
  }) => string;
};

export type TradeFormDeps = {
  locale: Locale;
  /** Translation function for the "market" namespace. */
  translate: (key: string, values?: Record<string, unknown>) => string;
  /** Currently selected market (null closes the trade form). */
  market: Market | null;
  /** Markets with freshest params (used for projections and caps). */
  markets: Market[];
  /** Merged demo + on-chain positions keyed by symbol. */
  positions: MarketPositionMap;
  /** Demo ledger (source of truth for demo submits). */
  ledger: Ledger;
  onChainMode: boolean;
  address: string | null;
  balance: string | null;
  balances: Record<string, { available?: string } | undefined>;
  minReserveXlm: number;
  projectedDebt: ProjectedDebtBreakdown | null;
  /** Evaluates oracle guard state for a trade mode (blocks borrow/withdraw). */
  evaluateOracle: (mode: TradeMode) => TradeOracleGuard;
  /** True when the selected classic asset is missing a trustline. */
  trustlineMissing: boolean;
  signTransaction: TradeFormSigner;
  /** Shows the simulated fee, resources and auth entries before signing. */
  confirmSimulation?: ConfirmSignReview;
  /** Persists the next demo ledger. */
  save: (next: Ledger) => void;
  pendingTxs: TradeFormPendingTxs;
  addToast: TradeFormToastCenter["addToast"];
  /** Called after a confirmed on-chain action (e.g. refresh the position). */
  onConfirmed?: () => void | Promise<void>;
};

export type UseTradeFormReturn = {
  mode: TradeMode;
  selectMode: (mode: TradeMode) => void;
  amount: string;
  setAmount: (value: string) => void;
  message: TradeFormMessage;
  tx: LendingTx | null;
  busy: boolean;
  submit: () => Promise<void>;
  fillMax: () => void;
  projected: ProjectedPosition | null;
  repayBreakdownPreview: RepayBreakdownPreview | null;
  /** Oracle guard evaluation for the active mode (rendered by TradePreview). */
  oracleGuard: TradeOracleGuard;
  txStatusText: string | null;
  /** Shows an arbitrary localized message (e.g. "demo data reset"). */
  notify: (text: string, isError: boolean) => void;
  /** Clears message/tx state when a new market is opened or the sheet closes. */
  reset: () => void;
};

function inputErrorText(
  error: AmountError,
  decimals: number,
  translate: (key: string, values?: Record<string, unknown>) => string
): string {
  const msgs: Record<string, string> = {
    empty: translate("status.positiveAmount"),
    "invalid-format": translate("status.invalidFormat"),
    negative: translate("status.negative"),
    "too-many-decimals": translate("status.tooManyDecimals", { decimals }),
    "too-large": translate("status.tooLarge"),
  };
  return msgs[error] ?? translate("status.invalidFormat");
}

export function useTradeForm(deps: TradeFormDeps): UseTradeFormReturn {
  const {
    locale,
    translate,
    market,
    markets,
    positions,
    ledger,
    onChainMode,
    address,
    balance,
    balances,
    minReserveXlm,
    projectedDebt,
    evaluateOracle,
    trustlineMissing,
    signTransaction,
    confirmSimulation,
    save,
    pendingTxs,
    addToast,
    onConfirmed,
  } = deps;

  const [mode, setMode] = useState<TradeMode>("supply");
  const [amt, setAmt] = useState("");
  const [msg, setMsg] = useState<TradeFormMessage>(null);
  const [tx, setTx] = useState<LendingTx | null>(null);

  const busy = tx?.status === "pending";
  const oracleGuard = useMemo(() => evaluateOracle(mode), [evaluateOracle, mode]);
  const oracleBlocked = Boolean(oracleGuard.blocked);
  const trustlineBlocksAction =
    trustlineMissing && (mode === "supply" || mode === "repay");

  const selectMode = useCallback((next: TradeMode) => {
    setMode(next);
    setMsg(null);
    setTx(null);
  }, []);

  const reset = useCallback(() => {
    setMsg(null);
    setTx(null);
  }, []);

  const projected = useMemo(() => {
    if (!market) return null;
    const normalized = normaliseAmountInput(amt, locale);
    return projectPosition(
      positions as Ledger,
      markets,
      market,
      mode,
      normalized ?? amt.trim()
    );
  }, [market, amt, locale, positions, markets, mode]);

  const repayBreakdownPreview = useMemo(() => {
    if (!market || mode !== "repay" || !projected) return null;
    const normalized = normaliseAmountInput(amt, locale);
    const parsed = toBaseUnits(normalized ?? amt.trim(), market.decimals);
    if (!parsed.ok || parsed.value <= 0n) return null;
    const currentPrincipal =
      onChainMode && market.live && projectedDebt
        ? projectedDebt.principal
        : (positions[market.symbol]?.borrowed as bigint | undefined) ?? 0n;
    const currentAccrued =
      onChainMode && market.live && projectedDebt ? projectedDebt.accrued : 0n;
    const split = projectRepayBreakdown(currentPrincipal, currentAccrued, parsed.value);
    return {
      currentPrincipal,
      currentAccrued,
      remainingPrincipal: split.remainingPrincipal,
      remainingAccrued: split.remainingAccrued,
      decimals: market.decimals,
      symbol: market.symbol,
      isEstimate: onChainMode && Boolean(market.live) && Boolean(projectedDebt),
    };
  }, [market, mode, projected, amt, locale, onChainMode, projectedDebt, positions]);

  const submit = useCallback(async () => {
    if (!market || busy || oracleBlocked) return;
    // A missing classic-asset trustline makes supply/repay fail on-chain; block it.
    if (trustlineBlocksAction) return;
    // Accept locale-formatted input (e.g. "1.234,5" in Spanish), then parse
    // strictly into base units.
    const normalized = normaliseAmountInput(amt, locale);
    const parsed = toBaseUnits(normalized ?? amt.trim(), market.decimals);
    if (!parsed.ok) {
      setMsg({ text: inputErrorText(parsed.error, market.decimals, translate), isError: true });
      return;
    }
    const n = parsed.value;
    if (n <= BigInt(0)) {
      setMsg({ text: translate("status.positiveAmount"), isError: true });
      return;
    }

    if (onChainMode && market.live && address) {
      setMsg(null);
      const action = mode === "supply" ? "deposit" : mode;

      // Block duplicate: same action + asset already pending.
      if (pendingTxs.isDuplicate(action as PendingTxKind, market.symbol)) {
        setMsg({ text: translate("status.duplicatePending"), isError: true });
        return;
      }

      const toastId = addToast({
        action: action as PendingTxKind,
        symbol: market.symbol,
        tx: { status: "pending", hash: null, error: null },
      });
      setTx({ status: "pending", hash: null, error: null });
      const signOptions = {
        signTransaction,
        networkPassphrase: config.networkPassphrase,
        confirmSimulation,
      };
      const onUpdate = (updatedTx: LendingTx) => {
        setTx(updatedTx);
        addToast({ id: toastId, action: action as PendingTxKind, symbol: market.symbol, tx: updatedTx });
        // Persist to localStorage as soon as the hash is available.
        if (updatedTx.hash && updatedTx.status === "pending") {
          pendingTxs.record({
            hash: updatedTx.hash,
            action: action as PendingTxKind,
            asset: market.symbol,
            amount: n.toString(),
            submittedAt: Date.now(),
            status: "pending",
          });
        }
      };

      // Native XLM uses the single-asset entrypoints; all other live markets
      // use the per-asset entrypoints (*_asset) with the SAC contract address.
      const assetAddress = config.marketAssets[market.symbol];
      const isNativeMarket = market.asset === "native";
      const result = isNativeMarket || !assetAddress
        ? await submitLendingAction(address, action, n, signOptions, onUpdate)
        : await submitAssetAction(address, action, assetAddress, n, signOptions, onUpdate);
      if (result.status === "confirmed") {
        setAmt("");
        await onConfirmed?.();
      }
      return;
    }

    // Demo ledger path (no wallet, or contract not configured).
    const rawCur = ledger && typeof ledger === "object" ? ledger[market.symbol] : undefined;
    const cur =
      rawCur && typeof rawCur === "object" && typeof rawCur.supplied === "bigint" && typeof rawCur.borrowed === "bigint"
        ? rawCur
        : { supplied: BigInt(0), borrowed: BigInt(0) };
    const next = { ...cur };

    if (mode === "supply") {
      // Validate supply against remaining deposit capacity
      if (market.depositCapRemaining !== null && market.depositCapRemaining !== undefined && n > market.depositCapRemaining) {
        setMsg({ text: translate("status.depositCapExceeded"), isError: true });
        return;
      }
      next.supplied = cur.supplied + n;
    } else if (mode === "withdraw") {
      if (n > cur.supplied) {
        setMsg({ text: translate("status.exceedsSupply"), isError: true });
        return;
      }
      if (!canWithdraw(ledger, market.symbol, n, markets)) {
        setMsg({ text: translate("status.underCollateralised"), isError: true });
        return;
      }
      next.supplied = cur.supplied - n;
    } else if (mode === "borrow") {
      // Validate borrow against minimum borrow limit
      if (market.minBorrow !== null && market.minBorrow !== undefined && n < market.minBorrow) {
        setMsg({ text: translate("status.belowMinimumBorrow"), isError: true });
        return;
      }
      if (exceedsIsolationCeiling(market.isolation, n)) {
        const remaining = getIsolationRemaining(market.isolation!);
        setMsg({
          text: translate("status.isolationCeilingExceeded", {
            remaining: formatNumber(toFloat(remaining, market.decimals), locale, market.decimals),
            symbol: market.symbol,
          }),
          isError: true,
        });
        return;
      }
      if (!canBorrow(ledger, market.symbol, n, markets)) {
        setMsg({ text: translate("status.exceedsBorrowLimit"), isError: true });
        return;
      }
      next.borrowed = cur.borrowed + n;
    } else if (mode === "repay") {
      if (n > cur.borrowed) {
        setMsg({ text: translate("status.exceedsBorrowed"), isError: true });
        return;
      }
      next.borrowed = cur.borrowed - n;
    }

    save({ ...ledger, [market.symbol]: next });
    setMsg({
      text: translate("status.recorded", {
        action: translate(mode),
        amount: formatNumber(toFloat(n, market.decimals), locale, market.decimals),
        symbol: market.symbol,
      }),
      isError: false,
    });
    setAmt("");
  }, [
    market,
    busy,
    oracleBlocked,
    trustlineBlocksAction,
    amt,
    locale,
    onChainMode,
    address,
    mode,
    pendingTxs,
    addToast,
    signTransaction,
    confirmSimulation,
    ledger,
    markets,
    save,
    translate,
    onConfirmed,
  ]);

  const fillMax = useCallback(() => {
    if (!market) return;
    const walletBal =
      market.symbol === "XLM"
        ? balance
        : balances[market.symbol]?.available ?? null;
    const computed = maxAmount({
      mode,
      symbol: market.symbol,
      ledger: positions as Ledger,
      markets,
      walletBalance: walletBal,
      xlmReserve: minReserveXlm > 0 ? minReserveXlm : 2.0,
      debtTotal:
        mode === "repay" && onChainMode && market.live && projectedDebt
          ? projectedDebt.total
          : undefined,
      repayBufferBps: mode === "repay" && onChainMode && market.live ? 10 : 0,
    });
    if (computed !== null) {
      setAmt(computed);
    }
  }, [market, mode, balance, balances, positions, markets, minReserveXlm, onChainMode, projectedDebt]);

  const txStatusText = useMemo(() => {
    if (!tx || tx.status === "pending") return null;
    if (tx.status === "confirmed") {
      return translate("status.confirmed");
    }
    if (tx.status === "cancelled") {
      return translate("status.cancelled");
    }
    if (tx.status === "timeout") {
      return translate("status.timedOut");
    }
    const detail = tx.error?.message ?? translate("status.failed");
    return tx.error?.hint ? `${detail} ${tx.error.hint}` : detail;
  }, [tx, translate]);

  const notify = useCallback((text: string, isError: boolean) => {
    setMsg({ text, isError });
  }, []);

  return {
    mode,
    selectMode,
    amount: amt,
    setAmount: setAmt,
    message: msg,
    tx,
    busy,
    submit,
    fillMax,
    projected,
    repayBreakdownPreview,
    oracleGuard,
    txStatusText,
    reset,
    notify,
  };
}
