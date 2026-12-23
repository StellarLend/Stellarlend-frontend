import { Address } from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import { createContractReader, type ContractReader, type Field } from "@/lib/governance";

export type BridgeTokenConfig = {
  symbol: string;
  address: string;
};

export type BridgeEscrowedBalance = {
  symbol: string;
  address: string;
  balance: Field<bigint>;
};

export type BridgeSnapshot = {
  activeValidatorCount: Field<number>;
  effectiveThreshold: Field<number>;
  epoch: Field<bigint>;
  inboundWindowRemaining: Field<bigint>;
  outboundWindowRemaining: Field<bigint>;
  guardian: Field<string | null>;
  admin: Field<string | null>;
  escrowed: BridgeEscrowedBalance[];
};

const settle = async <T,>(promise: Promise<unknown>, map: (raw: unknown) => T): Promise<Field<T>> => {
  const [r] = await Promise.allSettled([promise.then(map)]);
  return r.status === "fulfilled"
    ? { ok: true, value: r.value }
    : { ok: false, error: r.reason instanceof Error ? r.reason.message : String(r.reason) };
};

const toAddress = (raw: unknown): string | null =>
  raw === null || raw === undefined ? null : String(raw);

const toBig = (raw: unknown): bigint => BigInt(raw as bigint | number | string);

const toNum = (raw: unknown): number => {
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error("Invalid numeric value");
  return n;
};

export function getConfiguredBridgeTokens(
  marketAssets: Record<string, string> = config.marketAssets
): BridgeTokenConfig[] {
  return Object.entries(marketAssets)
    .filter(([, address]) => Boolean(address && address.trim()))
    .map(([symbol, address]) => ({ symbol, address: address.trim() }));
}

export function isBridgeUnderQuorum(snapshot: BridgeSnapshot): boolean {
  return (
    snapshot.activeValidatorCount.ok &&
    snapshot.effectiveThreshold.ok &&
    snapshot.activeValidatorCount.value < snapshot.effectiveThreshold.value
  );
}

export { createContractReader };

/**
 * Reads every bridge health getter concurrently. One failing read only marks
 * that individual field as unavailable so the rest of the page still renders.
 * Strictly read-only; no write methods are exposed.
 */
export async function getBridgeSnapshot(
  read: ContractReader,
  tokens: BridgeTokenConfig[] = getConfiguredBridgeTokens()
): Promise<BridgeSnapshot> {
  const [
    activeValidatorCount,
    effectiveThreshold,
    epoch,
    inboundWindowRemaining,
    outboundWindowRemaining,
    guardian,
    admin,
    escrowed,
  ] = await Promise.all([
    settle(read("active_validator_count"), toNum),
    settle(read("effective_threshold"), toNum),
    settle(read("get_epoch"), toBig),
    settle(read("get_inbound_window_remaining"), toBig),
    settle(read("get_outbound_window_remaining"), toBig),
    settle(read("get_guardian"), toAddress),
    settle(read("get_admin"), toAddress),
    Promise.all(
      tokens.map(async ({ symbol, address }) => {
        const balance = await settle(
          Promise.resolve().then(() =>
            read("get_escrowed", [Address.fromString(address).toScVal()])
          ),
          toBig
        );
        return { symbol, address, balance };
      })
    ),
  ]);

  return {
    activeValidatorCount,
    effectiveThreshold,
    epoch,
    inboundWindowRemaining,
    outboundWindowRemaining,
    guardian,
    admin,
    escrowed,
  };
}
