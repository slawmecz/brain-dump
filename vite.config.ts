import { defineConfig } from "vite";
import { mockApi } from "./e2e/mock-api.ts";
import { precache } from "./src/precache.ts";

export default defineConfig(({ mode }) =>
  mode === "demo"
    ? { plugins: [mockApi()] }
    : {
        plugins: [precache()],
        // `npm run api` serves the functions and the database on this port
        server: { proxy: { "/api": "http://localhost:8788" } },
      },
);
