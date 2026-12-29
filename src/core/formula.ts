/**
 * A small arithmetic language for computed columns, e.g. "5 * day", "p - k",
 * "litry / km * 100" or "round(godziny / dni, 0.5)". Names refer to other
 * columns of the same row; an empty input makes the result empty too.
 */

export type Expr =
  | { kind: "num"; value: number }
  | { kind: "name"; name: string }
  | { kind: "neg"; arg: Expr }
  | { kind: "op"; op: "+" | "-" | "*" | "/"; left: Expr; right: Expr }
  | { kind: "call"; fn: string; args: Expr[] };

export class FormulaError extends Error {}

const FUNCTIONS: Record<string, (args: number[]) => number | null> = {
  round: ([x, step = 1]) => (step > 0 ? Number((Math.round(x / step) * step).toFixed(10)) : null),
  min: (args) => Math.min(...args),
  max: (args) => Math.max(...args),
  abs: ([x]) => Math.abs(x),
};

type Token = { type: "num" | "name" | "sym"; text: string };

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  const re = /\s*(?:(\d+(?:[.,]\d+)?)|([a-z_][a-z0-9_]*)|([-+*/(),]))/giy;
  let m: RegExpExecArray | null;
  while (re.lastIndex < src.length && (m = re.exec(src))) {
    if (m[1]) tokens.push({ type: "num", text: m[1].replace(",", ".") });
    else if (m[2]) tokens.push({ type: "name", text: m[2] });
    else tokens.push({ type: "sym", text: m[3] });
  }
  if (src.slice(re.lastIndex).trim()) {
    throw new FormulaError(`Unexpected text: "${src.slice(re.lastIndex).trim()}"`);
  }
  return tokens;
}

export function parseFormula(src: string): Expr {
  const tokens = tokenize(src);
  let pos = 0;

  const peek = () => tokens[pos];
  const take = (text?: string) => {
    const token = tokens[pos];
    if (!token || (text && token.text !== text)) {
      throw new FormulaError(text ? `Expected "${text}"` : "Unexpected end of formula");
    }
    pos++;
    return token;
  };

  function sum(): Expr {
    let left = product();
    while (peek()?.text === "+" || peek()?.text === "-") {
      const op = take().text as "+" | "-";
      left = { kind: "op", op, left, right: product() };
    }
    return left;
  }

  function product(): Expr {
    let left = unary();
    while (peek()?.text === "*" || peek()?.text === "/") {
      const op = take().text as "*" | "/";
      left = { kind: "op", op, left, right: unary() };
    }
    return left;
  }

  function unary(): Expr {
    if (peek()?.text === "-") {
      take();
      return { kind: "neg", arg: unary() };
    }
    return atom();
  }

  function atom(): Expr {
    const token = take();
    if (token.type === "num") return { kind: "num", value: Number(token.text) };
    if (token.type === "name") {
      if (peek()?.text !== "(") return { kind: "name", name: token.text };
      if (!Object.hasOwn(FUNCTIONS, token.text)) {
        throw new FormulaError(`Unknown function: ${token.text}`);
      }
      take("(");
      const args: Expr[] = [];
      if (peek()?.text !== ")") {
        args.push(sum());
        while (peek()?.text === ",") {
          take();
          args.push(sum());
        }
      }
      take(")");
      return { kind: "call", fn: token.text, args };
    }
    if (token.text === "(") {
      const inner = sum();
      take(")");
      return inner;
    }
    throw new FormulaError(`Unexpected "${token.text}"`);
  }

  if (!tokens.length) throw new FormulaError("Empty formula");
  const expr = sum();
  if (pos < tokens.length) throw new FormulaError(`Unexpected "${tokens[pos].text}"`);
  return expr;
}

export function formulaNames(expr: Expr): string[] {
  switch (expr.kind) {
    case "num":
      return [];
    case "name":
      return [expr.name];
    case "neg":
      return formulaNames(expr.arg);
    case "op":
      return [...formulaNames(expr.left), ...formulaNames(expr.right)];
    case "call":
      return expr.args.flatMap(formulaNames);
  }
}

export function evaluate(expr: Expr, lookup: (name: string) => number | null): number | null {
  switch (expr.kind) {
    case "num":
      return expr.value;
    case "name":
      return lookup(expr.name);
    case "neg": {
      const value = evaluate(expr.arg, lookup);
      return value === null ? null : -value;
    }
    case "op": {
      const a = evaluate(expr.left, lookup);
      const b = evaluate(expr.right, lookup);
      if (a === null || b === null) return null;
      if (expr.op === "+") return a + b;
      if (expr.op === "-") return a - b;
      if (expr.op === "*") return a * b;
      return b === 0 ? null : a / b;
    }
    case "call": {
      const args = expr.args.map((arg) => evaluate(arg, lookup));
      if (args.some((a) => a === null)) return null;
      const result = FUNCTIONS[expr.fn](args as number[]);
      return result === null || Number.isFinite(result) ? result : null;
    }
  }
}

const cache = new Map<string, Expr>();

/** Parses once and remembers; throws FormulaError for a broken formula. */
export function compile(src: string): Expr {
  let expr = cache.get(src);
  if (!expr) {
    expr = parseFormula(src);
    cache.set(src, expr);
  }
  return expr;
}
