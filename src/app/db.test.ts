import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = path.join(import.meta.dirname, "..");

const code = () =>
  readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !file.endsWith(".test.ts"))
    .map((file) => [file.replaceAll("\\", "/"), readFileSync(path.join(src, file), "utf8")]);

describe("the notes kept in the browser", () => {
  it("are read and written only in app/db.ts", () => {
    const elsewhere = code()
      .filter(
        ([file, text]) => file !== "app/db.ts" && /indexedDB|objectStore|transaction\(/.test(text),
      )
      .map(([file]) => file);
    expect(elsewhere).toEqual([]);
  });

  it("are never deleted", () => {
    const deleting = /\.delete\(|\.clear\(|deleteDatabase|deleteObjectStore|deleteIndex/g;
    const text = readFileSync(path.join(src, "app/db.ts"), "utf8");
    expect(text.match(deleting)).toBe(null);
  });
});
