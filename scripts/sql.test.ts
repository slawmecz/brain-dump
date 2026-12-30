import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.join(import.meta.dirname, "..");

/** The files that hold SQL, with the comments of the migrations left out. */
function sources(): [string, string][] {
  const code = (dir: string) =>
    readdirSync(path.join(root, dir))
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .map((f) => `${dir}/${f}`);
  const files = [...code("server"), ...code("scripts")];
  for (const f of readdirSync(path.join(root, "migrations"))) files.push(`migrations/${f}`);
  return files.map((file) => {
    const text = readFileSync(path.join(root, file), "utf8");
    return [file, file.endsWith(".sql") ? text.replace(/--.*$/gm, "") : text];
  });
}

const matches = (pattern: RegExp) =>
  sources().flatMap(([file, text]) => [...text.matchAll(pattern)].map((m) => `${file}: ${m[0]}`));

describe("the code", () => {
  it("never deletes, replaces or rewrites notes", () => {
    // Of the triggers, only those that count what an account keeps may be made anew.
    const forbidden =
      /DELETE\s+FROM\s+(cells|history|layouts)\b|DROP\s+TABLE|DROP\s+TRIGGER\s+(?!(history|layouts)_stored(_grow)?;)|REPLACE\s+INTO|INSERT\s+OR\s+REPLACE|UPDATE\s+(cells|layouts)\b/gi;
    expect(matches(forbidden)).toEqual([]);
  });

  it("changes the history in one place, where a version grows", () => {
    expect(matches(/UPDATE\s+history\b/gi)).toEqual(["server/sync.ts: UPDATE history"]);
  });
});
