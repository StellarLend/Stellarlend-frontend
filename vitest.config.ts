import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL(".", import.meta.url)),
      },
    },
    test: {
      server: { deps: { inline: ["next-intl"] } },
      environment: "jsdom",
      globals: true,
      setupFiles: ["./vitest.setup.ts"],
      include: ["lib/**/*.test.ts", "hooks/**/*.test.{ts,tsx}", "components/**/*.test.tsx", "app/**/*.test.{ts,tsx}", "middleware.test.ts"],
      coverage: {
        provider: "v8",
        reporter: ["text", "lcov"],
        reportsDirectory: "./coverage",
        include: ["lib/**", "hooks/**", "components/**", "app/**"],
        exclude: [
          "**/*.test.{ts,tsx}",
          "**/*.d.ts",
          "**/tests/fixtures/**",
        ],
        // Thresholds set ~4 points below the measured baseline (see PR description).
        // lib/** is held to a higher bar than components/**.
        thresholds: {
          statements: 60,
          branches: 51,
          functions: 58,
          lines: 60,
          "lib/**": {
            statements: 62,
            branches: 54,
            functions: 62,
            lines: 62,
          },
          "components/**": {
            statements: 57,
            branches: 45,
            functions: 52,
            lines: 57,
          },
        },
    },
  },
});
