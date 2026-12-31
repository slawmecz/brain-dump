import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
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

  it("opens every address of the app from the cache, but not the pages of their own", () => {
    const template = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
    const listeners: Record<string, (event: object) => void> = {};
    const self = {
      location: { origin: "https://notes.test" },
      addEventListener: (type: string, listener: (event: object) => void) =>
        (listeners[type] = listener),
    };
    const caches = { match: () => Promise.resolve(undefined) };
    runInNewContext(serviceWorker(template, dist), { self, caches, URL, fetch: () => null });
    const fromCache = (path: string) => {
      let answered = false;
      const request = { method: "GET", url: `https://notes.test${path}`, mode: "navigate" };
      listeners.fetch({ request, respondWith: () => (answered = true) });
      return answered;
    };
    expect(fromCache("/")).toBe(true);
    expect(fromCache("/anything")).toBe(true);
    expect(fromCache("/privacy")).toBe(false);
    expect(fromCache("/prywatnosc")).toBe(false);
    expect(fromCache("/share")).toBe(false);
  });

  /** The worker as the build makes it, with the windows of the app open around it. */
  async function installed() {
    const template = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
    const listeners: Record<string, (event: object) => void> = {};
    const worker = { started: 0, windows: [] as { id: string }[] };
    const self = {
      location: { origin: "https://notes.test" },
      addEventListener: (type: string, listener: (event: object) => void) =>
        (listeners[type] = listener),
      skipWaiting: () => (worker.started += 1),
      clients: { matchAll: () => Promise.resolve(worker.windows) },
    };
    const caches = { open: () => Promise.resolve({ addAll: () => Promise.resolve() }) };
    const Request = class {
      constructor(readonly url: string) {}
    };
    runInNewContext(serviceWorker(template, dist), { self, caches, URL, Request });
    let done: Promise<unknown> = Promise.resolve();
    const waitUntil = (promise: Promise<unknown>) => (done = promise);
    listeners.install({ waitUntil });
    await done;
    const message = async (data: string, source = { id: "a" }) => {
      listeners.message({ data, source, waitUntil });
      await done;
    };
    return { worker, message };
  }

  it("starts a new version at once only when asked to refresh", async () => {
    const { worker, message } = await installed();
    await message("something else");
    expect(worker.started).toBe(0);
    await message("refresh");
    expect(worker.started).toBe(1);
  });

  it("starts a new version unseen only for the app's one window", async () => {
    const { worker, message } = await installed();
    worker.windows = [{ id: "a" }, { id: "b" }];
    await message("quiet");
    expect(worker.started).toBe(0);
    worker.windows = [{ id: "b" }];
    await message("quiet");
    expect(worker.started).toBe(0);
    worker.windows = [{ id: "a" }];
    await message("quiet");
    expect(worker.started).toBe(1);
  });

  /** Builds of the worker, each started on its own, over one browser's caches. */
  function browser() {
    const template = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
    // A browser's caches, which keep the order they were made in.
    const stored = new Map<string, Map<string, string>>();
    const open = async (name: string) => {
      const files = stored.get(name) ?? new Map<string, string>();
      stored.set(name, files);
      return {
        addAll: async (requests: { url: string }[]) =>
          requests.forEach((r) => files.set(r.url, `${r.url} of ${name}`)),
        match: async (url: string) => (files.has(url) ? new Response(files.get(url)) : undefined),
        put: async (url: string, response: Response) => void files.set(url, await response.text()),
      };
    };
    const caches = {
      open,
      keys: async () => [...stored.keys()],
      delete: async (name: string) => stored.delete(name),
      match: async (url: string) => {
        for (const files of stored.values())
          if (files.has(url)) return new Response(files.get(url));
      },
    };
    const Request = class {
      constructor(readonly url: string) {}
    };
    const version = (chunk: string) => {
      const listeners: Record<string, (event: object) => void> = {};
      const self = {
        location: { origin: "https://notes.test" },
        addEventListener: (type: string, listener: (event: object) => void) =>
          (listeners[type] = listener),
        clients: { claim: async () => {} },
      };
      const files = { ...dist, [`assets/${chunk}.js`]: chunk };
      runInNewContext(serviceWorker(template, files), { self, caches, URL, Request, Response });
      const run = async (type: string) => {
        let done: Promise<unknown> = Promise.resolve();
        listeners[type]({ waitUntil: (promise: Promise<unknown>) => (done = promise) });
        await done;
      };
      const get = async (path: string) => {
        let answer: Promise<Response | undefined> = Promise.resolve(undefined);
        const request = { method: "GET", url: `https://notes.test${path}`, mode: "cors" };
        listeners.fetch({ request, respondWith: (promise: typeof answer) => (answer = promise) });
        return (await answer)?.text();
      };
      return { install: () => run("install"), start: () => run("activate"), get };
    };
    /** The versions whose files are kept, each by the one file only it has. */
    const kept = () =>
      [...stored.values()].flatMap((files) =>
        [...files.keys()].filter((url) => url.startsWith("/assets/modern-")),
      );
    return { stored, version, kept };
  }

  it("keeps the files of the version that ran until now for a window still open on it", async () => {
    const { version, kept } = browser();
    const first = version("modern-1");
    await first.install();
    await first.start();
    const second = version("modern-2");
    await second.install();
    await second.start();
    expect(kept()).toEqual(["/assets/modern-1.js", "/assets/modern-2.js"]);
    expect(await second.get("/assets/modern-1.js")).toMatch(/^\/assets\/modern-1.js of notatki-/);
    const third = version("modern-3");
    await third.install();
    await third.start();
    expect(kept()).toEqual(["/assets/modern-2.js", "/assets/modern-3.js"]);
  });

  it("leaves the files of a newer version alone while they download", async () => {
    const { version, kept } = browser();
    const first = version("modern-1");
    await first.install();
    await first.start();
    const second = version("modern-2");
    await second.install();
    // A newer version downloads while "Refresh" starts the one that waited.
    const third = version("modern-3");
    await third.install();
    await second.start();
    expect(kept()).toEqual(["/assets/modern-1.js", "/assets/modern-2.js", "/assets/modern-3.js"]);
    await third.start();
    expect(kept()).toEqual(["/assets/modern-2.js", "/assets/modern-3.js"]);
  });

  it("keeps all older files the first time, and fetches its own again when they went", async () => {
    const { stored, version, kept } = browser();
    // Left by a worker from before versions were noted.
    stored.set("notatki-old", new Map([["/assets/modern-0.js", "old"]]));
    const first = version("modern-1");
    await first.install();
    // Taken by an older version that started while this one downloaded.
    stored.delete([...stored.keys()].pop()!);
    await first.start();
    expect(kept()).toEqual(["/assets/modern-0.js", "/assets/modern-1.js"]);
  });
});
