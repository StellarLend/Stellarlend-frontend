export const queryKeys = {
  account: (address: string | null | undefined) => ["account", address] as const,
  accountBalance: (address: string | null | undefined) => ["account", address, "balance"] as const,
  contract: (fn: string, ...args: unknown[]) => ["contract", fn, ...args] as const,
  position: (address: string) => ["liquidation", "position", address] as const,
  liquidationParams: () => ["liquidation", "params"] as const,
  crossPosition: (address: string | null | undefined) => ["cross-position", address] as const,
  liquidationCandidates: () => ["liquidation", "candidates"] as const,
};

export const qk = queryKeys;
