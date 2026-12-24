/**
 * Shared base-unit scale constants for Stellar stroops and Soroban oracle prices.
 */

/** Decimal places for Stellar stroops / default Soroban token base units. */
export const STROOP_DECIMALS = 7;

/** Base-unit scale factor for Stellar stroops (10^7). */
export const STROOP_SCALE = 10n ** 7n;

/** Decimal places for on-chain oracle prices (10^7, matching STROOP_DECIMALS). */
export const ORACLE_PRICE_DECIMALS = STROOP_DECIMALS;
