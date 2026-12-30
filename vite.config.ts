import { defineConfig } from "vite";
import { mockApi } from "./e2e/mock-api.ts";
import { precache } from "./src/precache.ts";

const api = "http://localhost:8788";

export default defineConfig(({ mode }) => {
  // When this version was built: History shows it, so a device's version can be told.
  const define = { __BUILT__: JSON.stringify(new Date().toISOString()) };
  return mode === "demo"
    ? { define, plugins: [mockApi()] }
    : {
        define,
        plugins: [precache()],
        // Two pages: the app, and the page a share link opens (src/share).
        build: { rolldownOptions: { input: ["index.html", "share.html"] } },
        // `npm run api` serves the functions and the database on this port. The host header is
        // passed on as it is (the short form would change it), so the API sees the same origin
        // as the page, as it does when hosted, and takes its writes.
        server: { proxy: { "/api": { target: api } } },
      };
});
