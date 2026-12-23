#!/usr/bin/env node
/**
 * First-load JS bundle budget checker.
 *
 * Reads the manifests emitted by `next build` (`.next/app-build-manifest.json`
 * and `.next/build-manifest.json`), computes the gzipped size of the JS files
 * needed for each route's first load, and compares each route against the
 * budgets in `bundle-budgets.json`.
 *
 * Usage:
 *   node scripts/check-bundle-size.mjs
 *   node scripts/check-bundle-size.mjs --build-dir .next --budgets bundle-budgets.json
 *
 * Exit codes:
 *   0 - every route is within budget
 *   1 - at least one route is over budget (or manifests/budgets are invalid)
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

export const DEFAULT_BUILD_DIR = ".next";
export const DEFAULT_BUDGETS_FILE = "bundle-budgets.json";

/**
 * Normalize a route key from Next's manifests into the route form used by
 * `bundle-budgets.json` (for example `/[locale]/markets`).
 *
 * Next's app-build-manifest keys app-router pages with a `/page` suffix.
 */
export function normalizeRoute(route) {
  let normalized = String(route).trim();
  if (!normalized.startsWith("/")) normalized = `/${normalized}`;
  normalized = normalized.replace(/\/page$/, "") || "/";
  if (normalized.length > 1) normalized = normalized.replace(/\/+$/, "");
  return normalized;
}

/**
 * Build a map of route -> unique sorted chunk file paths from the Next build
 * manifests. Shared root/polyfill files are included in every route because
 * they are part of the route's first load.
 */
export function collectRouteFiles(appBuildManifest, buildManifest) {
  const appPages = appBuildManifest?.pages ?? {};
  const buildPages = buildManifest?.pages ?? {};
  const sharedFiles = [
    ...(Array.isArray(buildManifest?.rootMainFiles) ? buildManifest.rootMainFiles : []),
    ...(Array.isArray(buildManifest?.polyfillFiles) ? buildManifest.polyfillFiles : []),
  ];

  const routes = new Map();
  const routeKeys = new Set([...Object.keys(appPages), ...Object.keys(buildPages)]);

  for (const key of routeKeys) {
    const route = normalizeRoute(key);
    const files = routes.get(route) ?? new Set();
    for (const file of appPages[key] ?? []) files.add(file);
    for (const file of buildPages[key] ?? []) files.add(file);
    for (const file of sharedFiles) files.add(file);
    routes.set(route, files);
  }

  const result = new Map();
  for (const [route, files] of routes) {
    // A route without any files contributes nothing (for example an empty
    // manifest entry) - keep it so the table still lists it.
    result.set(route, [...files].sort());
  }
  return result;
}

/** Gzip size in bytes for a single chunk. */
export function gzipSize(buffer) {
  return gzipSync(buffer, { level: 9 }).length;
}

/**
 * Aggregate gzipped first-load JS sizes for every route.
 *
 * @param {object} options
 * @param {string} options.buildDir directory containing the Next manifests
 * @param {object} options.appBuildManifest parsed app-build-manifest.json
 * @param {object} options.buildManifest parsed build-manifest.json
 * @param {(path: string) => Buffer} [options.readFile] injectable file reader
 * @returns {{ route: string, files: string[], bytes: number }[]}
 */
export function aggregateRouteSizes({
  buildDir,
  appBuildManifest,
  buildManifest,
  readFile = (filePath) => readFileSync(filePath),
}) {
  const routeFiles = collectRouteFiles(appBuildManifest, buildManifest);
  const gzipCache = new Map();

  const sizeOf = (file) => {
    if (gzipCache.has(file)) return gzipCache.get(file);
    const fullPath = isAbsolute(file) ? file : join(buildDir, file);
    if (!existsSync(fullPath)) {
      throw new Error(`Bundle chunk not found: ${fullPath}`);
    }
    const size = gzipSize(readFile(fullPath));
    gzipCache.set(file, size);
    return size;
  };

  const rows = [];
  for (const [route, files] of routeFiles) {
    const bytes = files.reduce((total, file) => total + sizeOf(file), 0);
    rows.push({ route, files, bytes });
  }

  rows.sort((left, right) => left.route.localeCompare(right.route));
  return rows;
}

/** Load and validate a budgets file. */
export function loadBudgets(budgetFilePath) {
  if (!existsSync(budgetFilePath)) {
    throw new Error(`Budgets file not found: ${budgetFilePath}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(budgetFilePath, "utf8"));
  } catch (error) {
    throw new Error(`Invalid JSON in budgets file ${budgetFilePath}: ${error.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Budgets file must contain a JSON object");
  }
  if (typeof parsed.globalDefault !== "number" || !Number.isFinite(parsed.globalDefault) || parsed.globalDefault <= 0) {
    throw new Error("Budgets file must define a positive numeric `globalDefault` (bytes)");
  }
  if (parsed.routes !== undefined) {
    if (!parsed.routes || typeof parsed.routes !== "object" || Array.isArray(parsed.routes)) {
      throw new Error("Budgets file `routes` must be an object mapping route -> bytes");
    }
    for (const [route, budget] of Object.entries(parsed.routes)) {
      if (typeof budget !== "number" || !Number.isFinite(budget) || budget <= 0) {
        throw new Error(`Invalid budget for route ${route}: expected positive number of bytes`);
      }
    }
  }
  return {
    globalDefault: parsed.globalDefault,
    routes: parsed.routes ?? {},
  };
}

/** Resolve the budget for a normalized route (per-route override, else default). */
export function getBudgetForRoute(route, budgets) {
  const normalized = normalizeRoute(route);
  if (Object.prototype.hasOwnProperty.call(budgets.routes, normalized)) {
    return budgets.routes[normalized];
  }
  // Also accept routes configured without a leading slash.
  const withoutSlash = normalized.replace(/^\//, "");
  if (Object.prototype.hasOwnProperty.call(budgets.routes, withoutSlash)) {
    return budgets.routes[withoutSlash];
  }
  return budgets.globalDefault;
}

/** Compare aggregated sizes against budgets. */
export function evaluateBudgets(sizes, budgets) {
  return sizes.map(({ route, files, bytes }) => {
    const budget = getBudgetForRoute(route, budgets);
    const delta = bytes - budget;
    return { route, files, bytes, budget, delta, over: delta > 0 };
  });
}

function formatBytes(bytes) {
  const sign = bytes < 0 ? "-" : "";
  const absolute = Math.abs(bytes);
  return `${sign}${(absolute / 1024).toFixed(1)} kB`;
}

/** Render the results as a fixed-width table: route, size, budget and delta. */
export function formatTable(rows) {
  const header = ["Route", "Size (gzip)", "Budget", "Delta", "Status"];
  const body = rows.map((row) => [
    row.route,
    formatBytes(row.bytes),
    formatBytes(row.budget),
    `${row.delta > 0 ? "+" : ""}${formatBytes(row.delta)}`,
    row.over ? "OVER" : "PASS",
  ]);
  const widths = header.map((column, index) =>
    Math.max(column.length, ...body.map((cells) => cells[index].length))
  );
  const formatRow = (cells) =>
    cells
      .map((cell, index) =>
        index === cells.length - 1 ? cell : cell.padEnd(widths[index])
      )
      .join("  ")
      .trimEnd();
  return [formatRow(header), widths.map((width) => "-".repeat(width)).join("  "), ...body.map(formatRow)].join("\n");
}

function parseArgs(argv) {
  const options = { buildDir: DEFAULT_BUILD_DIR, budgets: DEFAULT_BUDGETS_FILE };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--build-dir") {
      options.buildDir = argv[index + 1];
      index += 1;
    } else if (arg.startsWith("--build-dir=")) {
      options.buildDir = arg.slice("--build-dir=".length);
    } else if (arg === "--budgets") {
      options.budgets = argv[index + 1];
      index += 1;
    } else if (arg.startsWith("--budgets=")) {
      options.budgets = arg.slice("--budgets=".length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!options.buildDir) throw new Error("--build-dir requires a value");
  if (!options.budgets) throw new Error("--budgets requires a value");
  return options;
}

/** Programmatic entry point. Returns the process exit code (0 or 1). */
export function runCheckBundleSize({ buildDir, budgets }) {
  const appManifestPath = join(buildDir, "app-build-manifest.json");
  const buildManifestPath = join(buildDir, "build-manifest.json");

  if (!existsSync(appManifestPath)) {
    throw new Error(
      `App build manifest not found at ${appManifestPath}. Run \`npm run build\` before checking bundle sizes.`
    );
  }
  const appBuildManifest = JSON.parse(readFileSync(appManifestPath, "utf8"));
  const buildManifest = existsSync(buildManifestPath)
    ? JSON.parse(readFileSync(buildManifestPath, "utf8"))
    : { pages: {}, rootMainFiles: [], polyfillFiles: [] };

  const budgetsConfig = loadBudgets(budgets);
  const sizes = aggregateRouteSizes({ buildDir, appBuildManifest, buildManifest });
  const rows = evaluateBudgets(sizes, budgetsConfig);
  console.log(formatTable(rows));

  const overBudget = rows.filter((row) => row.over);
  if (overBudget.length > 0) {
    console.error(
      `\n${overBudget.length} route(s) exceeded the first-load JS budget: ${overBudget
        .map((row) => row.route)
        .join(", ")}`
    );
    return 1;
  }
  return 0;
}

function main() {
  try {
    const options = parseArgs(process.argv.slice(2));
    process.exitCode = runCheckBundleSize({
      buildDir: resolve(options.buildDir),
      budgets: resolve(options.budgets),
    });
  } catch (error) {
    console.error(`check-bundle-size: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  main();
}
