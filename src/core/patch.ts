/** One JSON Patch operation (RFC 6902): add, replace, remove or move. */
export interface PatchOp {
  op: "add" | "replace" | "remove" | "move";
  path: string;
  from?: string;
  value?: unknown;
}

export class PatchError extends Error {}

type Container = Record<string, unknown> | unknown[];

// These keys lead out of the document into the objects JavaScript itself is built from.
const FORBIDDEN = ["__proto__", "constructor", "prototype"];

function keysOf(path: string): string[] {
  if (!path.startsWith("/")) throw new PatchError(`"${path}" must start with /`);
  const keys = path
    .slice(1)
    .split("/")
    .map((key) => key.replace(/~1/g, "/").replace(/~0/g, "~"));
  if (keys.some((key) => FORBIDDEN.includes(key))) throw new PatchError(`${path}: not allowed`);
  return keys;
}

/** The container that holds the last key of `path`, and that key. */
function locate(doc: unknown, path: string): [Container, string] {
  const keys = keysOf(path);
  const last = keys.pop()!;
  let node = doc;
  for (const key of keys) {
    node = node && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined;
    if (!node || typeof node !== "object") throw new PatchError(`${path}: no such place`);
  }
  if (!node || typeof node !== "object") throw new PatchError(`${path}: no such place`);
  return [node as Container, last];
}

function index(list: unknown[], key: string, adding: boolean, path: string): number {
  const i = key === "-" && adding ? list.length : Number(key);
  const max = adding ? list.length : list.length - 1;
  if (!/^\d+$/.test(key) && !(key === "-" && adding)) throw new PatchError(`${path}: bad index`);
  if (i > max) throw new PatchError(`${path}: index out of range`);
  return i;
}

function take(doc: unknown, path: string): unknown {
  const [parent, key] = locate(doc, path);
  if (Array.isArray(parent)) return parent.splice(index(parent, key, false, path), 1)[0];
  if (!Object.hasOwn(parent, key)) throw new PatchError(`${path}: nothing there`);
  const value = parent[key];
  delete parent[key];
  return value;
}

function put(doc: unknown, path: string, value: unknown, replace: boolean) {
  const [parent, key] = locate(doc, path);
  if (Array.isArray(parent)) {
    const i = index(parent, key, !replace, path);
    if (replace) parent[i] = value;
    else parent.splice(i, 0, value);
  } else {
    if (replace && !Object.hasOwn(parent, key)) throw new PatchError(`${path}: nothing to replace`);
    parent[key] = value;
  }
}

/** Applies the operations to a copy of `doc`; `doc` itself is left as it was. */
export function applyPatch<T>(doc: T, ops: PatchOp[]): T {
  const copy = structuredClone(doc);
  for (const { op, path, from, value } of ops) {
    if (path === "") throw new PatchError("The whole document can't be replaced");
    if (op === "remove") take(copy, path);
    else if (op === "move") put(copy, path, take(copy, from ?? ""), false);
    else if (value === undefined) throw new PatchError(`${path}: ${op} needs a value`);
    else put(copy, path, structuredClone(value), op === "replace");
  }
  return copy;
}
