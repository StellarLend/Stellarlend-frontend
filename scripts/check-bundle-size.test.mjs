import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  aggregateRouteSizes,
  collectRouteFiles,
  evaluateBudgets,
  formatTable,
  getBudgetForRoute,
  gzipSize,
  loadBudgets,
  normalizeRoute,
} from "./check-bundle-size.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const checker = join(here, "check-bundle-size.mjs");
const fixtureRoot = join(here, "fixtures", "bundle-size");
const fixtureBuildDir = join(fixtureRoot, "build");
const passBudgets = join(fixtureRoot, "budgets-pass.json");
const failBudgets = join(fixtureRoot, "budgets-fail.json");

const readJson = (filePath) => JSON.parse(readFileSync(filePath, "utf8"));
const fixtureAppManifest = readJson(join(fixtureBuildDir, "app-build-manifest.json"));
const fixtureBuildManifest = readJson(join(fixtureBuildDir, "build-manifest.json"));

function runChecker(args) {
  try {
    const stdout = execFileSync(process.execPath, [checker, ...args], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    return { exitCode: 0, output: stdout };
  } catch (error) {
    return {
      exitCode: error.status,
      output: `${error.stdout ?? ""}${error.stderr ?? ""}`,
    };
  }
}

describe("check-bundle-size", () => {
  it("normalizes app-router page keys into budget route names", () => {
    assert.equal(normalizeRoute("/[locale]/markets/page"), "/[locale]/markets");
    assert.equal(normalizeRoute("markets"), "/markets");
    assert.equal(normalizeRoute("/[locale]/"), "/[locale]");
    assert.equal(normalizeRoute("/page"), "/");
  });

  it("collects unique route files and includes shared root/polyfill chunks", () => {
    const routes = collectRouteFiles(fixtureAppManifest, fixtureBuildManifest);
    const markets = routes.get("/[locale]/markets");
    assert.ok(markets, "expected /[locale]/markets route from fixture manifests");
    assert.deepEqual(markets, [
      "static/chunks/main.js",
      "static/chunks/markets.js",
      "static/chunks/polyfills.js",
      "static/chunks/shared.js",
    ]);
    // shared.js appears in both manifests for this route but must be counted once.
    assert.equal(new Set(markets).size, markets.length);
  });

  it("aggregates gzipped first-load JS sizes from fixture manifests", () => {
    const rows = aggregateRouteSizes({
      buildDir: fixtureBuildDir,
      appBuildManifest: fixtureAppManifest,
      buildManifest: fixtureBuildManifest,
    });
    const byRoute = new Map(rows.map((row) => [row.route, row]));

    assert.equal(byRoute.has("/[locale]/markets"), true);
    assert.equal(byRoute.has("/[locale]"), true);

    const markets = byRoute.get("/[locale]/markets");
    const expectedMarketsBytes = [
      "static/chunks/main.js",
      "static/chunks/markets.js",
      "static/chunks/polyfills.js",
      "static/chunks/shared.js",
    ].reduce(
      (total, file) => total + gzipSize(readFileSync(join(fixtureBuildDir, file))),
      0
    );
    assertEquals(markets.bytes, expectedMarketsBytes);
    assertEquals(markets.files.length, 4);

    const home = byRoute.get("/[locale]");
    assert.ok(home.bytes > 0);
    assert.equal(home.files.includes("static/chunks/home.js"), true);
  });

  it("uses per-route budgets when present and falls back to the global default", () => {
    const budgets = loadBudgets(passBudgets);
    assertEquals(getBudgetForRoute("/[locale]/markets", budgets), 500000);
    assertEquals(getBudgetForRoute("/[locale]", budgets), budgets.globalDefault);

    const sizes = [
      { route: "/[locale]/markets", files: [], bytes: 600000 },
      { route: "/[locale]", files: [], bytes: 100 },
    ];
    const rows = evaluateBudgets(sizes, budgets);
    assertEquals(rows[0].over, true);
    assertEquals(rows[0].delta, 100000);
    assertEquals(rows[1].over, false);
    assertEquals(rows[1].delta, 100 - budgets.globalDefault);
  });

  it("formats the results as a table with route, size, budget and delta", () => {
    const table = formatTable([
      { route: "/[locale]/markets", bytes: 12345, budget: 20000, delta: -7655, over: false },
      { route: "/[locale]", bytes: 25000, budget: 20000, delta: 5000, over: true },
    ]);
    assert.match(table, /Route\s+Size \(gzip\)\s+Budget\s+Delta\s+Status/);
    assert.match(table, /\/\[locale\]\/markets/);
    assert.match(table, /PASS/);
    assert.match(table, /\/\[locale\]\s+.*\+.*OVER/);
  });

  it("exits 0 when every route is within budget", () => {
    const { exitCode, output } = runChecker([
      "--build-dir",
      fixtureBuildDir,
      "--budgets",
      passBudgets,
    ]);
    assertEquals(exitCode, 0);
    assert.match(output, /\/\[locale\]\/markets/);
    assert.match(output, /PASS/);
    assert.doesNotMatch(output, /OVER/);
  });

  it("exits non-zero and reports the overrun when a route exceeds its budget", () => {
    const { exitCode, output } = runChecker([
      "--build-dir",
      fixtureBuildDir,
      "--budgets",
      failBudgets,
    ]);
    assertEquals(exitCode, 1);
    assert.match(output, /\/\[locale\]\/markets/);
    assert.match(output, /OVER/);
    assert.match(output, /exceeded the first-load JS budget/);
  });

  it("fails clearly when build manifests are missing", () => {
    const { exitCode, output } = runChecker([
      "--build-dir",
      join(fixtureRoot, "does-not-exist"),
      "--budgets",
      passBudgets,
    ]);
    assertEquals(exitCode, 1);
    assert.match(output, /App build manifest not found/);
  });
});

function assertEquals(actual, expected) {
  assert.deepEqual(actual, expected);
}
