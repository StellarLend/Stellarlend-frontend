import { describe, expect, it } from "vitest";
import { TOKEN_SCALE } from "./events";
import {
  ORACLE_PRICE_DECIMALS as REEXPORTED_ORACLE_PRICE_DECIMALS,
  ORACLE_PRICE_SCALE,
} from "./oracle";
import { ORACLE_PRICE_DECIMALS, STROOP_DECIMALS, STROOP_SCALE } from "./units";

describe("lib/units", () => {
  it("defines STROOP_SCALE as 10n ** BigInt(STROOP_DECIMALS)", () => {
    expect(STROOP_DECIMALS).toBe(7);
    expect(STROOP_SCALE).toBe(10n ** BigInt(STROOP_DECIMALS));
  });

  it("defines ORACLE_PRICE_DECIMALS matching STROOP_DECIMALS", () => {
    expect(ORACLE_PRICE_DECIMALS).toBe(STROOP_DECIMALS);
    expect(REEXPORTED_ORACLE_PRICE_DECIMALS).toBe(ORACLE_PRICE_DECIMALS);
  });

  it("keeps TOKEN_SCALE and ORACLE_PRICE_SCALE re-exports aligned", () => {
    expect(TOKEN_SCALE).toBe(STROOP_SCALE);
    expect(ORACLE_PRICE_SCALE).toBe(STROOP_SCALE);
  });
});
