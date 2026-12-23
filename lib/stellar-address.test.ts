// @vitest-environment node
import { describe, expect, it } from "vitest";
import { StrKey } from "@stellar/stellar-sdk";
import {
  isAccountId,
  isContractId,
  isMuxedAccount,
  isValidContractAddress,
  isValidGAddress,
} from "./stellar-address";

// ---------------------------------------------------------------------------
// Deterministic test fixtures derived from StrKey so checksums are always correct
// ---------------------------------------------------------------------------

const G_BYTES = Buffer.from(
  "aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899",
  "hex",
);
const G_ADDRESS = StrKey.encodeEd25519PublicKey(G_BYTES); // GCVLXTG5537QAEJCGNCFKZTXRCM2VO6M3XXP6AAREIZUIVLGO6EJS4B5

const C_BYTES = Buffer.from(
  "1122334455667788990011223344556677889900112233445566778899001122",
  "hex",
);
const C_ADDRESS = StrKey.encodeContract(C_BYTES); // CAISEM2EKVTHPCEZAAISEM2EKVTHPCEZAAISEM2EKVTHPCEZAAISFELM

// Muxed: encodeMed25519PublicKey takes a 40-byte buffer (8 id bytes + 32 key bytes)
const M_BYTES = Buffer.alloc(40, 0xab);
const M_ADDRESS = StrKey.encodeMed25519PublicKey(M_BYTES);

// Bad-checksum G: flip the last character
const badChecksumG = G_ADDRESS.slice(0, -1) + (G_ADDRESS.endsWith("5") ? "4" : "5");

// Bad-checksum C: flip the last character
const badChecksumC = C_ADDRESS.slice(0, -1) + (C_ADDRESS.endsWith("M") ? "N" : "M");

// ---------------------------------------------------------------------------
// isAccountId
// ---------------------------------------------------------------------------

describe("isAccountId", () => {
  it("accepts a valid G-address", () => {
    expect(isAccountId(G_ADDRESS)).toBe(true);
  });

  it("rejects a valid C-address", () => {
    expect(isAccountId(C_ADDRESS)).toBe(false);
  });

  it("rejects a muxed M-address", () => {
    expect(isAccountId(M_ADDRESS)).toBe(false);
  });

  it("rejects a G-address with a bad checksum (last char altered)", () => {
    expect(isAccountId(badChecksumG)).toBe(false);
  });

  it("rejects a lowercase G-address", () => {
    expect(isAccountId(G_ADDRESS.toLowerCase())).toBe(false);
  });

  it("returns false for empty string", () => {
    expect(isAccountId("")).toBe(false);
  });

  it("returns false for undefined", () => {
    expect(isAccountId(undefined)).toBe(false);
  });

  it("returns false for null", () => {
    expect(isAccountId(null)).toBe(false);
  });

  it("returns false for random junk", () => {
    expect(isAccountId("not-an-address")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// isContractId
// ---------------------------------------------------------------------------

describe("isContractId", () => {
  it("accepts a valid C-address", () => {
    expect(isContractId(C_ADDRESS)).toBe(true);
  });

  it("rejects a valid G-address", () => {
    expect(isContractId(G_ADDRESS)).toBe(false);
  });

  it("rejects a muxed M-address", () => {
    expect(isContractId(M_ADDRESS)).toBe(false);
  });

  it("rejects a C-address with a bad checksum (last char altered)", () => {
    expect(isContractId(badChecksumC)).toBe(false);
  });

  it("rejects a lowercase C-address", () => {
    expect(isContractId(C_ADDRESS.toLowerCase())).toBe(false);
  });

  it("returns false for empty string", () => {
    expect(isContractId("")).toBe(false);
  });

  it("returns false for undefined", () => {
    expect(isContractId(undefined)).toBe(false);
  });

  it("returns false for null", () => {
    expect(isContractId(null)).toBe(false);
  });

  it("returns false for random junk", () => {
    expect(isContractId("not-an-address")).toBe(false);
  });

  it("rejects CAAAA… (all-A body, bad checksum)", () => {
    expect(isContractId("CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// isMuxedAccount
// ---------------------------------------------------------------------------

describe("isMuxedAccount", () => {
  it("accepts a valid M-address", () => {
    expect(isMuxedAccount(M_ADDRESS)).toBe(true);
  });

  it("rejects a G-address", () => {
    expect(isMuxedAccount(G_ADDRESS)).toBe(false);
  });

  it("rejects a C-address", () => {
    expect(isMuxedAccount(C_ADDRESS)).toBe(false);
  });

  it("returns false for empty string", () => {
    expect(isMuxedAccount("")).toBe(false);
  });

  it("returns false for undefined", () => {
    expect(isMuxedAccount(undefined)).toBe(false);
  });

  it("returns false for null", () => {
    expect(isMuxedAccount(null)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Backward-compat re-exports
// ---------------------------------------------------------------------------

describe("backward-compat re-exports", () => {
  it("isValidGAddress delegates to isAccountId", () => {
    expect(isValidGAddress(G_ADDRESS)).toBe(true);
    expect(isValidGAddress(badChecksumG)).toBe(false);
    expect(isValidGAddress(undefined)).toBe(false);
  });

  it("isValidContractAddress delegates to isContractId", () => {
    expect(isValidContractAddress(C_ADDRESS)).toBe(true);
    expect(isValidContractAddress(badChecksumC)).toBe(false);
    expect(isValidContractAddress(undefined)).toBe(false);
  });
});
