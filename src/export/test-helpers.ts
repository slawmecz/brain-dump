import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

function output(command: string, args: string[]): string {
  return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function found(command: string, args: string[]): string | null {
  try {
    return output(command, args);
  } catch {
    return null;
  }
}

// Info-ZIP's unzip where there is one (Linux, Git for Windows), else bsdtar, the tar of a Mac and
// of Windows 10 and later. GNU tar can't read ZIP files, and in Git Bash Git's own GNU tar comes
// first on the PATH, so Windows' tar is also looked for where Windows keeps it.
const windowsTar =
  process.env.SystemRoot && path.join(process.env.SystemRoot, "System32", "tar.exe");
const tool =
  found("unzip", ["-v"]) !== null
    ? "unzip"
    : (["tar", windowsTar].find((tar) => tar && found(tar, ["--version"])?.includes("bsdtar")) ??
      null);

export interface Unpacked {
  /** In the order the tool lists them. */
  names: string[];
  files: Map<string, Buffer>;
  times: Map<string, Date>;
}

/** Checks an archive and unpacks it with a tool that shares no code with the one that made it. */
export function unpack(bytes: Uint8Array): Unpacked {
  if (!tool) throw new Error("Neither unzip nor bsdtar is installed: ZIP files can't be checked.");
  const dir = mkdtempSync(path.join(tmpdir(), "notatki-test-"));
  try {
    const archive = path.join(dir, "test.zip");
    const out = path.join(dir, "out");
    writeFileSync(archive, bytes);
    mkdirSync(out);
    let names: string[];
    if (tool === "unzip") {
      output("unzip", ["-tq", archive]); // reads every file and checks its CRC
      names = output("unzip", ["-Z1", archive]).split(/\r?\n/).filter(Boolean);
      output("unzip", ["-q", archive, "-d", out]);
    } else {
      names = output(tool, ["-tf", archive]).split(/\r?\n/).filter(Boolean);
      output(tool, ["-xf", archive, "-C", out]); // fails on a wrong CRC
    }
    const files = new Map<string, Buffer>();
    const times = new Map<string, Date>();
    for (const name of names) {
      files.set(name, readFileSync(path.join(out, name)));
      times.set(name, statSync(path.join(out, name)).mtime);
    }
    return { names, files, times };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** RFC 4180, strictly: CRLF ends a record, and quotes only go around whole fields. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  for (;;) {
    let field = "";
    if (text[i] === '"') {
      for (i++; ;) {
        if (i >= text.length) throw new Error("A quote is not closed.");
        const c = text[i++];
        if (c !== '"') field += c;
        else if (text[i] === '"') field += text[i++];
        else break;
      }
    } else {
      while (i < text.length && !",\r\n".includes(text[i])) {
        if (text[i] === '"') throw new Error(`A quote inside a field that is not quoted, at ${i}.`);
        field += text[i++];
      }
    }
    row.push(field);
    if (i >= text.length) return [...rows, row];
    if (text[i] === ",") {
      i++;
    } else if (text.startsWith("\r\n", i)) {
      i += 2;
      rows.push(row);
      row = [];
      if (i >= text.length) return rows;
    } else {
      throw new Error(`A comma or CRLF should be at ${i}.`);
    }
  }
}

const NAME = "[A-Za-z_][\\w.:-]*";
const TEXT = /[^<]+/y;
const TAG = new RegExp(
  `<(/?)(${NAME})((?:\\s+${NAME}\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*(/?)>`,
  "y",
);

/** What makes `xml` not well-formed, for the kinds of XML a workbook holds. */
export function xmlProblems(xml: string): string[] {
  const problems: string[] = [];
  const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  if (!xml.startsWith(declaration)) problems.push("no XML declaration");
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(xml))
    problems.push("a character XML forbids");
  const references = (text: string) => {
    for (const ref of text.match(/&[^;]*;?/g) ?? []) {
      if (!/^&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);$/.test(ref)) problems.push(`bad ${ref}`);
    }
  };
  const open: string[] = [];
  let roots = 0;
  let at = xml.startsWith(declaration) ? declaration.length : 0;
  while (at < xml.length) {
    TEXT.lastIndex = TAG.lastIndex = at;
    const text = TEXT.exec(xml);
    if (text) {
      if (!open.length && text[0].trim()) problems.push("text outside the root element");
      references(text[0]);
      at = TEXT.lastIndex;
      continue;
    }
    const tag = TAG.exec(xml);
    if (!tag) {
      problems.push(`not a tag: ${xml.slice(at, at + 40)}`);
      break;
    }
    const [, close, name, attributes, empty] = tag;
    references(attributes);
    const names = [...attributes.matchAll(new RegExp(`(${NAME})\\s*=`, "g"))].map((m) => m[1]);
    if (new Set(names).size !== names.length) problems.push(`an attribute twice in <${name}>`);
    if (close) {
      if (attributes || empty || open.pop() !== name) problems.push(`a wrong </${name}>`);
    } else {
      if (!open.length) roots++;
      if (!empty) open.push(name);
    }
    at = TAG.lastIndex;
  }
  if (open.length) problems.push(`not closed: ${open.join(", ")}`);
  if (roots !== 1) problems.push(`${roots} root elements`);
  return problems;
}
