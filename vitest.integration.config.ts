import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const { default: react } = await import("@vitejs/plugin-react");
  return {
    plugins: [react()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL(".", import.meta.url)),
      },
    },
    test: {
      environment: "node",
      // lib/config.ts only accepts http://localhost RPC/Horizon URLs in development;
      // the Quickstart network the integration tests target is served over plain http.
      env: { NODE_ENV: "development" as const },
      globals: true,
      testTimeout: 60000,
      include: ["integration/**/*.test.ts"],
    },
  };
});
