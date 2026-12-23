"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useWallet } from "@/components/wallet";
import { useTxCenter } from "@/components/tx-center";
import { MatchPoolRatioButton, SharePresets } from "@/components/amm/liquidity-controls";
import {
  contractErrorMessage,
  readPool,
  submitLiquidityAction,
  type PoolSnapshot,
  readSlippageBps,
  parseSlippageString,
  DEFAULT_SLIPPAGE_BPS,
  SLIPPAGE_STORAGE_KEY,
  MIN_SLIPPAGE_BPS,
  MAX_SLIPPAGE_BPS,
} from "@/lib/amm/liquidity-client";
import {
  calculateBurnAmounts,
  calculateMintShares,
  formatTokenAmount,
  parseTokenAmount,
} from "@/lib/amm/liquidity-math";
import { validateFirstDeposit, type DepositIssue } from "@/lib/amm/validate";
import { config, explorer } from "@/lib/config";

type Tab = "add" | "remove";

export default function LiquidityPanel() {
  const t = useTranslations("amm");
  const { address, openPicker } = useWallet();
  const { track, addToast } = useTxCenter();
  const [snapshot, setSnapshot] = useState<PoolSnapshot | null>(null);
  const [tab, setTab] = useState<Tab>("add");
  const [amountA, setAmountA] = useState("");
  const [amountB, setAmountB] = useState("");
  const [shares, setShares] = useState("");
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  
  // Slippage tolerance (shared with swap panel)
  const [slippageStr, setSlippageStr] = useState<string>(() => {
    if (typeof window === "undefined") return "0.5";
    try {
      const saved = window.sessionStorage.getItem(SLIPPAGE_STORAGE_KEY);
      if (saved) return saved;
    } catch {
      // Ignore storage access errors
    }
    return "0.5";
  });

  const refresh = useCallback(async () => {
    if (!address) {
      setSnapshot(null);
      return;
    }
    setLoading(true);
    try {
      setSnapshot(await readPool(address));
    } catch (error) {
      setSnapshot(null);
      setMessage(contractErrorMessage(error instanceof Error ? error.message : String(error)));
      setIsError(true);
    } finally {
      setLoading(false);
    }
  }, [address]);

  useEffect(() => { void refresh(); }, [refresh]);

  // Parse and persist slippage (shared with swap panel)
  const slippageParse = useMemo(() => parseSlippageString(slippageStr), [slippageStr]);
  const slippageBps = slippageParse ?? DEFAULT_SLIPPAGE_BPS;
  const slippageError = slippageParse === null ? "Invalid slippage value" : null;

  useEffect(() => {
    if (slippageParse !== null) {
      try {
        window.sessionStorage.setItem(SLIPPAGE_STORAGE_KEY, slippageStr.trim());
      } catch {
        // Ignore storage access errors
      }
    }
  }, [slippageParse, slippageStr]);

  const amountABase = useMemo(
    () => (snapshot ? parseTokenAmount(amountA, snapshot.tokenA.decimals) : null),
    [amountA, snapshot],
  );
  const amountBBase = useMemo(
    () => (snapshot ? parseTokenAmount(amountB, snapshot.tokenB.decimals) : null),
    [amountB, snapshot],
  );
  const sharesBase = useMemo(() => (/^\d+$/.test(shares) ? BigInt(shares) : null), [shares]);
  const addPreview = useMemo(
    () =>
      snapshot && amountABase !== null && amountBBase !== null
        ? calculateMintShares(snapshot.totalSupply, amountABase, amountBBase, snapshot.reserveA, snapshot.reserveB)
        : null,
    [snapshot, amountABase, amountBBase],
  );
  const firstDepositIssues: DepositIssue[] = useMemo(() => {
    if (!snapshot || snapshot.totalSupply !== 0n || amountABase === null || amountBBase === null) {
      return [];
    }
    return validateFirstDeposit({
      totalSupply: snapshot.totalSupply,
      amountA: amountABase,
      amountB: amountBBase,
      reserveA: snapshot.reserveA,
      reserveB: snapshot.reserveB,
      minLiquidity: snapshot.minimumReserve,
    });
  }, [snapshot, amountABase, amountBBase]);
  const removePreview = useMemo(
    () =>
      snapshot && sharesBase !== null
        ? calculateBurnAmounts(sharesBase, snapshot.totalSupply, snapshot.reserveA, snapshot.reserveB)
        : null,
    [snapshot, sharesBase],
  );
  const unusedExcess = useMemo(() => {
    if (!snapshot || !addPreview?.ok || snapshot.totalSupply === 0n) return { a: 0n, b: 0n };
    const requiredForShares = (minted: bigint, reserve: bigint) =>
      (minted * reserve + snapshot.totalSupply - 1n) / snapshot.totalSupply;
    return {
      a: amountABase! - requiredForShares(addPreview.value.shares, snapshot.reserveA),
      b: amountBBase! - requiredForShares(addPreview.value.shares, snapshot.reserveB),
    };
  }, [snapshot, addPreview, amountABase, amountBBase]);
  const resultingSharePercent = useMemo(() => {
    if (!snapshot || !addPreview?.ok) return null;
    const resultingSupply = snapshot.totalSupply + addPreview.value.shares + addPreview.value.lockedShares;
    return resultingSupply === 0n
      ? 0
      : Number(((snapshot.userShares + addPreview.value.shares) * 1_000_000n) / resultingSupply) / 10_000;
  }, [snapshot, addPreview]);
  const sufficientBalances = Boolean(
    snapshot &&
      amountABase !== null &&
      amountBBase !== null &&
      amountABase > 0n &&
      amountBBase > 0n &&
      snapshot.tokenA.balance >= amountABase &&
      snapshot.tokenB.balance >= amountBBase,
  );
  const sufficientLpBalance = Boolean(
    snapshot && sharesBase !== null && sharesBase > 0n && sharesBase <= snapshot.userShares,
  );
  const aboveMinimumFloor = Boolean(
    snapshot &&
      sharesBase !== null &&
      removePreview?.ok &&
      snapshot.reserveA - removePreview.value.amountA >= snapshot.minimumReserve &&
      snapshot.reserveB - removePreview.value.amountB >= snapshot.minimumReserve,
  );
  
  // Calculate minimum amounts for preview (with slippage tolerance)
  const addMinAmountA = useMemo(() => {
    if (!snapshot || amountABase === null || amountABase <= 0n) return null;
    return (amountABase * (10_000n - slippageBps)) / 10_000n;
  }, [snapshot, amountABase, slippageBps]);
  
  const addMinAmountB = useMemo(() => {
    if (!snapshot || amountBBase === null || amountBBase <= 0n) return null;
    return (amountBBase * (10_000n - slippageBps)) / 10_000n;
  }, [snapshot, amountBBase, slippageBps]);
  
  const addMinShares = useMemo(() => {
    if (!addPreview?.ok) return null;
    return addPreview.value.shares;
  }, [addPreview]);
  
  const removeMinAmountA = useMemo(() => {
    if (!removePreview?.ok) return null;
    return (removePreview.value.amountA * (10_000n - slippageBps)) / 10_000n;
  }, [removePreview, slippageBps]);
  
  const removeMinAmountB = useMemo(() => {
    if (!removePreview?.ok) return null;
    return (removePreview.value.amountB * (10_000n - slippageBps)) / 10_000n;
  }, [removePreview, slippageBps]);

  const configured = Boolean(config.ammId && config.ammTokenAId && config.ammTokenBId);

  function showMessage(text: string, error = false) {
    setMessage(text);
    setIsError(error);
  }

  async function act() {
    if (!snapshot || !address || pending) return;
    setPending(true);
    showMessage(t("preparingTx"));
    try {
      const action =
        tab === "add"
          ? { kind: "add" as const, amountA: amountABase!, amountB: amountBBase! }
          : { kind: "remove" as const, shares: sharesBase! };
      const hash = await submitLiquidityAction(
        address,
        action,
        snapshot,
        (difference) =>
          window.confirm(
            `Pool conditions changed and your preview moved by ${difference.toFixed(2)}%. Continue with the refreshed quote?`,
          ),
        { slippageBps },
      const kind = tab === "add" ? "addLiquidity" : "removeLiquidity";
      const kind = tab === "add" ? "addLiquidity" : "removeLiquidity";
      );
      track({
        hash,
        action: kind,
        symbol: "LP",
        amount: tab === "add" ? amountABase!.toString() : sharesBase!.toString(),
      });
      showMessage(t("txConfirmed", { hash }));
      await refresh();
      setAmountA("");
      setAmountB("");
      setShares("");
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      const text = contractErrorMessage(raw);
      const isCancelled = text.toLowerCase().includes("cancel");
      addToast({
        action: tab === "add" ? "addLiquidity" : "removeLiquidity",
        symbol: "LP",
        tx: {
          status: isCancelled ? "cancelled" : "failed",
          hash: null,
          error: isCancelled ? null : { name: "ContractError", code: 0, message: text, raw },
        },
      });
      showMessage(text, !isCancelled);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <p className="mb-2 text-sm font-semibold uppercase tracking-[.2em] text-[var(--acc)]">{t("badge")}</p>
        <h1 className="text-3xl font-bold sm:text-4xl">{t("liquidityTitle")}</h1>
        <p className="mut mt-2 max-w-2xl">{t("liquiditySubtitle")}</p>
      </div>

      {!configured && (
        <div className="card border-amber-500/40 p-4 text-sm text-amber-200" role="status">
          {t("notConfiguredDeployment")}
        </div>
      )}

      <div className="card grid gap-5 p-5 sm:grid-cols-2">
        <div>
          <div className="mut text-sm">{t("connectedWallet")}</div>
          {address ? (
            <div className="mt-1 break-all font-mono text-sm">{address}</div>
          ) : (
            <button className="btn mt-3" onClick={openPicker}>
              {t("connectFreighter")}
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <PoolStat
            label={t("reserveA")}
            value={snapshot ? formatTokenAmount(snapshot.reserveA, snapshot.tokenA.decimals) : "—"}
          />
          <PoolStat
            label={t("reserveB")}
            value={snapshot ? formatTokenAmount(snapshot.reserveB, snapshot.tokenB.decimals) : "—"}
          />
          <PoolStat label={t("lpTotalSupply")} value={snapshot?.totalSupply.toString() ?? "—"} />
          <PoolStat label={t("yourLpBalance")} value={snapshot?.userShares.toString() ?? "—"} />
        </div>
      </div>

      {snapshot && (
        <div className="grid gap-3 sm:grid-cols-2">
          <TokenBalance label={t("tokenA")} token={snapshot.tokenA} />
          <TokenBalance label={t("tokenB")} token={snapshot.tokenB} />
        </div>
      )}

      <div className="card max-w-3xl overflow-hidden">
        <div className="grid grid-cols-2 border-b border-[var(--line)]">
          {(["add", "remove"] as const).map((nextTab) => (
            <button
              key={nextTab}
              className={`py-4 font-semibold capitalize ${
                tab === nextTab ? "bg-white/5 text-[var(--acc)]" : "mut"
              }`}
              aria-pressed={tab === nextTab}
              onClick={() => {
                setTab(nextTab);
                showMessage("");
              }}
            >
              {nextTab === "add" ? t("addLiquidity") : t("removeLiquidity")}
            </button>
          ))}
        </div>
        {/* Slippage Tolerance (shared with swap panel) */}
        <div className="p-5 sm:p-7 border-b border-[var(--line)]">
          <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
            <label htmlFor="liquidity-slippage">{t("slippageTolerance")}</label>
            <div className="flex items-center space-x-1">
              {["0.1", "0.5", "1.0"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setSlippageStr(preset)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition cursor-pointer ${
                    slippageStr.trim() === preset
                      ? "bg-indigo-600/30 border-indigo-500 text-indigo-300"
                      : "bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  {preset}%
                </button>
              ))}
            </div>
          </div>
          <div className="relative">
            <input
              id="liquidity-slippage"
              type="text"
              inputMode="decimal"
              value={slippageStr}
              onChange={(e) => setSlippageStr(e.target.value)}
              placeholder="0.5"
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2 text-sm font-mono text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
            />
            <span className="absolute right-3 top-2 text-xs text-slate-400">%</span>
          </div>
          {slippageError && (
            <p className="text-xs text-rose-400 mt-1" role="alert">
              {slippageError}
            </p>
          )}
        </div>
        <div className="space-y-5 p-5 sm:p-7">
          {tab === "add" ? (
            <>
              <AmountInput
                label={t("tokenAAmount")}
                value={amountA}
                decimals={snapshot?.tokenA.decimals}
                onChange={setAmountA}
              />
              <AmountInput
                label={t("tokenBAmount")}
                value={amountB}
                decimals={snapshot?.tokenB.decimals}
                onChange={setAmountB}
              />
              {snapshot && (
                <MatchPoolRatioButton
                  amountA={amountA}
                  decimalsA={snapshot.tokenA.decimals}
                  decimalsB={snapshot.tokenB.decimals}
                  reserveA={snapshot.reserveA}
                  reserveB={snapshot.reserveB}
                  onMatch={setAmountB}
                />
              )}
              {Boolean(snapshot?.totalSupply === 0n) && (
                <p className="rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 text-sm text-amber-200">
                  {t("firstDepositorNotice")}
                </p>
              )}
              {Boolean(snapshot && amountABase !== null && amountABase > snapshot.tokenA.balance) && (
                <p className="text-sm text-amber-200">{t("insufficientBalanceA")}</p>
              )}
              {Boolean(snapshot && amountBBase !== null && amountBBase > snapshot.tokenB.balance) && (
                <p className="text-sm text-amber-200">{t("insufficientBalanceB")}</p>
              )}
              {addPreview && !addPreview.ok && (
                <p className="text-sm text-amber-200">{contractErrorMessage(addPreview.error)}</p>
              )}
              {firstDepositIssues.map((issue) => (
                <p key={issue} className="text-sm text-amber-200" role="alert">
                  {t(`depositGuards.${issue}`)}
                </p>
              ))}
              {addPreview?.ok && snapshot && (
                <div className="rounded-xl bg-white/[.03] p-4 text-sm">
                  <PreviewRow label={t("lpSharesMinted")} value={addPreview.value.shares.toString()} />
                  <PreviewRow
                    label={t("poolShareAfterDeposit")}
                    value={`${resultingSharePercent?.toFixed(4) ?? "0"}%`}
                  />
                  {addMinAmountA !== null && (
                    <PreviewRow
                      label={t("minTokenAReceived", { slippage: (Number(slippageBps) / 100).toFixed(2) })}
                      value={formatTokenAmount(addMinAmountA, snapshot.tokenA.decimals)}
                    />
                  )}
                  {addMinAmountB !== null && (
                    <PreviewRow
                      label={t("minTokenBReceived", { slippage: (Number(slippageBps) / 100).toFixed(2) })}
                      value={formatTokenAmount(addMinAmountB, snapshot.tokenB.decimals)}
                    />
                  )}
                  {addMinShares !== null && (
                    <PreviewRow
                      label={t("minLpSharesMinted")}
                      value={addMinShares.toString()}
                    />
                  )}
                  {Boolean(snapshot.totalSupply > 0n) && (
                    <>
                      <PreviewRow
                        label={t("tokenAExcess")}
                        value={formatTokenAmount(unusedExcess.a, snapshot.tokenA.decimals)}
                      />
                      <PreviewRow
                        label={t("tokenBExcess")}
                        value={formatTokenAmount(unusedExcess.b, snapshot.tokenB.decimals)}
                      />
                    </>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div>
                <label className="mb-2 block text-sm font-medium" htmlFor="lp-shares">
                  {t("lpSharesToBurn")}
                </label>
                <input
                  id="lp-shares"
                  inputMode="numeric"
                  placeholder="0"
                  value={shares}
                  onChange={(event) => setShares(event.target.value)}
                />
              </div>
              <SharePresets balance={snapshot?.userShares ?? 0n} onSelect={setShares} />
              {removePreview && !removePreview.ok && (
                <p className="text-sm text-amber-200">{contractErrorMessage(removePreview.error)}</p>
              )}
              {removePreview?.ok && snapshot && (
                <div className="rounded-xl bg-white/[.03] p-4 text-sm">
                  <PreviewRow
                    label={t("tokenAReturned")}
                    value={formatTokenAmount(removePreview.value.amountA, snapshot.tokenA.decimals)}
                  />
                  <PreviewRow
                    label={t("tokenBReturned")}
                    value={formatTokenAmount(removePreview.value.amountB, snapshot.tokenB.decimals)}
                  />
                  {removeMinAmountA !== null && (
                    <PreviewRow
                      label={t("minTokenAReturned", { slippage: (Number(slippageBps) / 100).toFixed(2) })}
                      value={formatTokenAmount(removeMinAmountA, snapshot.tokenA.decimals)}
                    />
                  )}
                  {removeMinAmountB !== null && (
                    <PreviewRow
                      label={t("minTokenBReturned", { slippage: (Number(slippageBps) / 100).toFixed(2) })}
                      value={formatTokenAmount(removeMinAmountB, snapshot.tokenB.decimals)}
                    />
                  )}
                  {Boolean(sharesBase !== null && !sufficientLpBalance) && (
                    <p className="mt-3 text-amber-200">{t("lpBalanceLower")}</p>
                  )}
                  {Boolean(sharesBase !== null && sufficientLpBalance && !aboveMinimumFloor) && (
                    <p className="mt-3 text-amber-200">{t("minimumFloorWarning")}</p>
                  )}
                </div>
              )}
            </>
          )}

          <button
            className="btn w-full"
            disabled={
              pending ||
              loading ||
              !address ||
              !snapshot ||
              !configured ||
              (tab === "add"
                : !removePreview?.ok || !sufficientLpBalance || !aboveMinimumFloor) ||
              slippageError !== null
                ? !addPreview?.ok || !sufficientBalances || firstDepositIssues.length > 0
            }
            onClick={() => void act()}
          >
            {pending ? t("txPending") : tab === "add" ? t("confirmDeposit") : t("confirmWithdrawal")}
          </button>
          {Boolean(loading || !address) && (
            <p className="mut text-center text-sm">{loading ? t("loadingPoolState") : t("connectPrompt")}</p>
          )}
          {message && (
            <p className={`break-all text-sm ${isError ? "text-red-300" : "mut"}`} role="status">
              {message}
            </p>
          )}
          {config.ammId && (
            <p className="mut break-all text-xs">
              <span>{t("ammContract")}{" "}</span>
              <a className="underline" target="_blank" rel="noreferrer" href={explorer(config.ammId)}>
                {config.ammId}
              </a>
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function AmountInput({
  label,
  value,
  decimals,
  onChange,
}: {
  label: string;
  value: string;
  decimals?: number;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("amm");
  return (
    <div>
      <label className="mb-2 block text-sm font-medium">{label}</label>
      <input
        inputMode="decimal"
        placeholder={decimals === undefined ? "0" : t("upToDecimals", { decimals })}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
      />
    </div>
  );
}

function TokenBalance({ label, token }: { label: string; token: PoolSnapshot["tokenA"] }) {
  const t = useTranslations("amm");
  const trustlineLabel =
    token.trustline === "active"
      ? t("trustlineActive")
      : token.trustline === "missing"
      ? t("trustlineMissing")
      : t("trustlineUnavailable");
  return (
    <div className="card flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
      <div>
        <b>{label}</b>
        <div className="mut mt-1">
          {t("sorobanBalance", { balance: formatTokenAmount(token.balance, token.decimals) })}
        </div>
      </div>
      <div className="text-right">
        <div className="mut">{t("horizonTrustline")}</div>
        <div>{trustlineLabel}</div>
      </div>
    </div>
  );
}

function PoolStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="mut">{label}</div>
      <div className="mt-1 break-all font-semibold">{value}</div>
    </div>
  );
}

function PreviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-1">
      <span className="mut">{label}</span>
      <b className="text-right">{value}</b>
    </div>
  );
}