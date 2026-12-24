import { defineConfig, devices } from "@playwright/test";

/**
 * See https://playwright.dev/docs/test-configuration.
 */
const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.PLAYWRIGHT_TEST_BASE_URL || `http://localhost:${PORT}`;
const ONCHAIN_PORT = process.env.ONCHAIN_PORT || 3001;
const ONCHAIN_BASE_URL =
  process.env.PLAYWRIGHT_ONCHAIN_BASE_URL || `http://localhost:${ONCHAIN_PORT}`;
// Valid StrKey contract ID used only for E2E builds with mocked Soroban RPC.
const ONCHAIN_TEST_CONTRACT_ID = "CC4A6A46O2KQA7KEMOFK3TQ4YRSLCJ4ZP26SQWXIKNF4DTEX3BOL2HF6";
const ONCHAIN_DIST_DIR = ".next-onchain";
const ONCHAIN_SPEC_PATTERN = /onchain-.*\.spec\.ts/;

export default defineConfig({
  testDir: "./e2e",
  /* Maximum time one test can run for. */
  timeout: 30 * 1000,
  expect: {
    timeout: 5000,
  },
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI if needed, or keep concurrency reasonable */
  workers: process.env.CI ? 1 : undefined,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
  ],
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: BASE_URL,

    /* Collect trace on failure. */
    trace: "retain-on-failure",

    /* Record video or screenshot on failure */
    screenshot: "only-on-failure",
  },

  /* Configure projects for major browsers - Chromium only as specified */
  projects: [
    {
      name: "chromium",
      testIgnore: ONCHAIN_SPEC_PATTERN,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "onchain",
      testMatch: ONCHAIN_SPEC_PATTERN,
      use: {
        ...devices["Desktop Chrome"],
        baseURL: ONCHAIN_BASE_URL,
      },
    },
  ],

  /* Run local build servers before starting the tests */
  webServer: [
    {
      command: process.platform === "win32" ? `npx.cmd next start -p ${PORT}` : `npx next start -p ${PORT}`,
      url: BASE_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 120 * 1000,
    },
    {
      command:
        process.platform === "win32"
          ? `npx.cmd next build && npx.cmd next start -p ${ONCHAIN_PORT}`
          : `npx next build && npx next start -p ${ONCHAIN_PORT}`,
      url: ONCHAIN_BASE_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 240 * 1000,
      env: {
        ...process.env,
        NEXT_DIST_DIR: ONCHAIN_DIST_DIR,
        NEXT_PUBLIC_LENDING_CONTRACT_ID: ONCHAIN_TEST_CONTRACT_ID,
      },
    },
  ],
});
