/**
 * Canonical Stellar address validators backed by StrKey checksum verification.
 *
 * All six previous ad-hoc implementations are consolidated here.  Callers that
 * still use the old names (isValidGAddress, isValidContractAddress) can import
 * the re-exports below for one release before switching to the new names.
 */

import { StrKey } from "@stellar/stellar-sdk";

/**
 * Returns true only for a valid Ed25519 public key (G… address).
 * Muxed addresses (M…) return false.
 * Empty/undefined/null input returns false.
 */
export function isAccountId(address: string | null | undefined): boolean {
  if (!address || typeof address !== "string") return false;
  const trimmed = address.trim();
  if (!trimmed) return false;
  try {
    return StrKey.isValidEd25519PublicKey(trimmed);
  } catch {
    return false;
  }
}

/**
 * Returns true only for a valid Soroban contract StrKey (C… address, 56 chars,
 * valid checksum).  G-addresses, M-addresses and bad checksums all return false.
 * Empty/undefined/null input returns false.
 */
export function isContractId(address: string | null | undefined): boolean {
  if (!address || typeof address !== "string") return false;
  const trimmed = address.trim();
  if (!trimmed) return false;
  try {
    return StrKey.isValidContract(trimmed);
  } catch {
    return false;
  }
}

/**
 * Returns true only for a valid muxed account StrKey (M… address).
 * Empty/undefined/null input returns false.
 */
export function isMuxedAccount(address: string | null | undefined): boolean {
  if (!address || typeof address !== "string") return false;
  const trimmed = address.trim();
  if (!trimmed) return false;
  try {
    return StrKey.isValidMed25519PublicKey(trimmed);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Backward-compatible re-exports (kept for one release to avoid churn)
// ---------------------------------------------------------------------------

/** @deprecated Use isAccountId from "@/lib/stellar-address" */
export const isValidGAddress = isAccountId;

/** @deprecated Use isContractId from "@/lib/stellar-address" */
export const isValidContractAddress = isContractId;
