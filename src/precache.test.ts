import { describe, expect, it } from "vitest";
import { serviceWorker } from "./precache";

const template = '"%VERSION%"\n["%FILES%"]';

const dist = {
  "index.html": '<script src="/assets/index-a1.js"></script>',
  "assets/index-a1.js": "render()",
  "assets/index-b2.css": "body {}",
  "manifest.webmanifest": "{}",
  "icons/icon-192.png": new Uint8Array([137, 80, 78, 71]),
  "robots.txt": "User-agent: *",
  "sw.js": template,
  _headers: "/*",
};

function build(files: Record<string, string | Uint8Array>) {
  const [version, urls] = serviceWorker(template, files)
    .split("\n")
    .map((line) => JSON.parse(line));
  return { version: version as string, urls: urls as string[] };
}

describe("service worker", () => {
  it("caches every built file but the worker and Cloudflare's settings", () => {
    expect(build(dist).urls).toEqual([
      "/",
      "/assets/index-a1.js",
      "/assets/index-b2.css",
      "/icons/icon-192.png",
      "/manifest.webmanifest",
      "/robots.txt",
    ]);
  });

  it("gets a new version when any file changes, and only then", () => {
    const { version } = build(dist);
    expect(version).toMatch(/^[0-9a-f]{12}$/);
    expect(build(Object.fromEntries(Object.entries(dist).reverse())).version).toBe(version);
    expect(build({ ...dist, "icons/icon-192.png": new Uint8Array([0]) }).version).not.toBe(version);
    expect(build({ ...dist, "assets/index-c3.js": "render()" }).version).not.toBe(version);
  });

  it("gets a new version when only the headers change", () => {
    const before = build(dist);
    const after = build({ ...dist, _headers: "/*\n  Referrer-Policy: strict-origin" });
    expect(after.version).not.toBe(before.version);
    expect(after.urls).toEqual(before.urls);
  });

  it("fails the build when the template has no place for the list", () => {
    expect(() => serviceWorker('"%VERSION%"', dist)).toThrow('public/sw.js has no ["%FILES%"]');
  });
});
