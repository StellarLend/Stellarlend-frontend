"use client";

/**
 * useDemoLedger
 *
 * Owns the demo (no-wallet) positions ledger for the markets screen:
 *   - Loads the per-wallet ledger from localStorage on mount/address change.
 *   - Persists updates through `save` (state + storage in one step).
 *   - Syncs across tabs via the storage event and degrades gracefully on
 *     malformed payloads.
 *   - Surfaces the "storage was reset" notice flag and `hasSupplied` for the
 *     onboarding checklist.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  loadLedger,
  saveLedger,
  storageKey,
  type Ledger,
} from "@/lib/demo-ledger";

export type UseDemoLedgerReturn = {
  ledger: Ledger;
  /** Persists the next ledger (state + localStorage). */
  save: (next: Ledger) => void;
  hasSupplied: boolean;
  /** True after the stored ledger was found corrupt and reset. */
  resetNotice: boolean;
  clearResetNotice: () => void;
};

export function useDemoLedger(address: string | null): UseDemoLedgerReturn {
  const [ledger, setLedger] = useState<Ledger>({});
  const [resetNotice, setResetNotice] = useState(false);

  // Load positions from storage (per-wallet key)
  useEffect(() => {
    const { ledger: loaded, reset } = loadLedger(address);
    // Syncing from localStorage (an external store) when the wallet changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLedger(loaded);
    if (reset) setResetNotice(true);
  }, [address]);

  // Cross-tab sync via the storage event
  useEffect(() => {
    const key = storageKey(address);
    function onStorage(e: StorageEvent) {
      if (e.key !== key) return;
      if (e.newValue === null) {
        setLedger({});
        return;
      }
      try {
        const { ledger: reloaded } = loadLedger(address);
        setLedger(reloaded);
      } catch {
        // ignore malformed events from other tabs
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [address]);

  const save = useCallback(
    (next: Ledger) => {
      setLedger(next);
      saveLedger(address, next);
    },
    [address]
  );

  const hasSupplied = useMemo(() => {
    return Object.values(ledger).some((entry) => entry && entry.supplied > BigInt(0));
  }, [ledger]);

  const clearResetNotice = useCallback(() => setResetNotice(false), []);

  return { ledger, save, hasSupplied, resetNotice, clearResetNotice };
}
