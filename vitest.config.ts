import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "app", include: ["src/**/*.test.ts", "scripts/**/*.test.ts"] } },
      {
        // The API runs in the same runtime as on Cloudflare, with a local D1 database.
        plugins: [
          cloudflareTest(async () => ({
            wrangler: { configPath: "./wrangler.jsonc" },
            miniflare: {
              bindings: {
                TEST_MIGRATIONS: await readD1Migrations(
                  path.join(import.meta.dirname, "migrations"),
                ),
              },
            },
          })),
        ],
        test: {
          name: "server",
          include: ["server/**/*.test.ts"],
          setupFiles: ["./server/test-setup.ts"],
          // The Claude SDK is hundreds of small files; bundled once, the tests start fast.
          deps: { optimizer: { ssr: { enabled: true, include: ["@anthropic-ai/sdk"] } } },
        },
      },
    ],
  },
});
