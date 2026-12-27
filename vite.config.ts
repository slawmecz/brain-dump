import { defineConfig } from "vite";
import { mockApi } from "./e2e/mock-api.ts";

export default defineConfig(({ mode }) =>
  mode === "demo"
    ? { plugins: [mockApi()] }
    : {
        // `npm run api` serves the functions and the database on this port
        server: { proxy: { "/api": "http://localhost:8788" } },
      },
);
