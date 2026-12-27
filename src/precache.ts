import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/**
 * Fills in public/sw.js with the files the app needs to start without internet, and a version
 * that changes with any file of the build. `files` maps paths in dist to their contents.
 */
export function serviceWorker(template: string, files: Record<string, string | Uint8Array>) {
  const built = Object.keys(files)
    .filter((file) => file !== "sw.js")
    .sort();
  // _headers counts too: the cached page keeps the headers it was served with.
  const hashes = built.map((file) => `${file} ${sha256(files[file])}`);
  const version = sha256([`sw.js ${sha256(template)}`, ...hashes].join("\n")).slice(0, 12);
  // Cloudflare doesn't serve its own files (_headers), and it redirects /index.html to /: a
  // redirected response can't answer a navigation.
  const urls = built
    .filter((file) => !file.startsWith("_"))
    .map((file) => (file === "index.html" ? "/" : `/${file}`))
    .sort();
  return fill(fill(template, '"%VERSION%"', version), '["%FILES%"]', urls);
}

function fill(template: string, mark: string, value: unknown): string {
  if (!template.includes(mark)) throw new Error(`public/sw.js has no ${mark}`);
  return template.replace(mark, () => JSON.stringify(value));
}

/** Writes dist/sw.js once the build, public files included, is on disk. */
export function precache(): Plugin {
  let outDir = "";
  return {
    name: "precache",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      const files: Record<string, Buffer> = {};
      for (const name of readdirSync(outDir, { recursive: true, encoding: "utf8" })) {
        const file = path.join(outDir, name);
        if (statSync(file).isFile()) files[name.split(path.sep).join("/")] = readFileSync(file);
      }
      const sw = path.join(outDir, "sw.js");
      writeFileSync(sw, serviceWorker(readFileSync(sw, "utf8"), files));
    },
  };
}
