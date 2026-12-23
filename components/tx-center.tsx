"use client";

import React, { createContext, useCallback, useContext } from "react";
import { useWallet } from "@/components/wallet";
import { TxToastsProvider, TxToastRegion, useTxToasts, type TxToastEntry } from "@/components/tx-toasts";
import { usePendingTxs, type SettledEntry, type UsePendingTxsReturn } from "@/hooks/use-pending-txs";
import type { LendingTx } from "@/lib/lending-client";
import type { PendingTxEntry, PendingTxKind } from "@/lib/pending-tx";

export type TxCenterContextValue = {
  toasts: TxToastEntry[];
  addToast: (params: {
    id?: string;
    action: PendingTxKind;
    symbol: string;
    tx: LendingTx;
  }) => string;
  dismiss: (id: string) => void;
  entries: PendingTxEntry[];
  record: UsePendingTxsReturn["record"];
  isDuplicate: UsePendingTxsReturn["isDuplicate"];
  remove: UsePendingTxsReturn["remove"];
  track: (params: {
    hash: string;
    action: PendingTxKind;
    symbol: string;
    amount?: string;
  }) => string;
};

const TxCenterCtx = createContext<TxCenterContextValue | null>(null);

function TxCenterInner({ children }: { children: React.ReactNode }) {
  const { address } = useWallet();
  const { toasts, addToast, dismiss } = useTxToasts();

  const handleSettled = useCallback(
    (entry: SettledEntry) => {
      addToast({
        id: `tx-hash-${entry.hash}`,
        action: entry.action,
        symbol: entry.asset,
        tx: {
          status: entry.status,
          hash: entry.hash,
          error: entry.errorMessage
            ? {
                name: "ContractError",
                code: 0,
                message: entry.errorMessage,
                raw: entry.errorMessage,
              }
            : null,
        },
      });
    },
    [addToast],
  );

  const { entries, record, isDuplicate, remove } = usePendingTxs({
    address,
    onSettled: handleSettled,
  });

  const track = useCallback(
    ({
      hash,
      action,
      symbol,
      amount = "0",
    }: {
      hash: string;
      action: PendingTxKind;
      symbol: string;
      amount?: string;
    }): string => {
      const toastId = addToast({
        id: `tx-hash-${hash}`,
        action,
        symbol,
        tx: { status: "pending", hash, error: null },
      });
      record({
        hash,
        action,
        asset: symbol,
        amount,
        submittedAt: Date.now(),
        status: "pending",
      });
      return toastId;
    },
    [addToast, record],
  );

  return (
    <TxCenterCtx.Provider
      value={{
        toasts,
        addToast,
        dismiss,
        entries,
        record,
        isDuplicate,
        remove,
        track,
      }}
    >
      {children}
      <TxToastRegion />
    </TxCenterCtx.Provider>
  );
}

/**
 * App-wide transaction status centre provider.
 * Mount once inside WalletProvider in app/[locale]/layout.tsx.
 */
export function TxCenterProvider({ children }: { children: React.ReactNode }) {
  return (
    <TxToastsProvider>
      <TxCenterInner>{children}</TxCenterInner>
    </TxToastsProvider>
  );
}

export function useTxCenter(): TxCenterContextValue {
  const ctx = useContext(TxCenterCtx);
  if (!ctx) throw new Error("useTxCenter must be used inside TxCenterProvider");
  return ctx;
}
