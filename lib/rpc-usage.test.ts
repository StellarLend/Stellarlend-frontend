/**
 * Structural guard: no file in lib/ (except lib/rpc.ts itself and test files)
 * should construct `new rpc.Server(` directly.
 *
 * All callers must go through getSorobanServer() from lib/rpc.ts so that
 * fallover-aware routing (withRpcFailover) is applied automatically.
 *
 * If this test fails, migrate the offending call site to use getSorobanServer().
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";

const libDir = join(__dirname, ".");

/** Recursively collect all .ts files under a directory. */
function collectTs(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...collectTs(full));
    } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

describe("rpc-usage: no direct new rpc.Server( outside lib/rpc.ts", () => {
  it("lib/**/*.ts files must not contain 'new rpc.Server('", () => {
    const files = collectTs(libDir);
    const violations: string[] = [];

    for (const file of files) {
      const rel = relative(libDir, file);

      // Allow lib/rpc.ts itself — that is where getSorobanServer is defined
      // and where withRpcFailover creates servers per URL.
      if (rel === "rpc.ts") continue;

      // Skip test files — they may construct mock servers directly.
      if (rel.endsWith(".test.ts") || rel.endsWith(".test.tsx")) continue;

      const src = readFileSync(file, "utf8");
      if (src.includes("new rpc.Server(")) {
        violations.push(rel);
      }
    }

    if (violations.length > 0) {
      throw new Error(
        `The following lib/ files construct new rpc.Server() directly.\n` +
          `Migrate them to use getSorobanServer() from lib/rpc.ts:\n\n` +
          violations.map((v) => `  lib/${v}`).join("\n")
      );
    }

    expect(violations).toHaveLength(0);
  });
});
