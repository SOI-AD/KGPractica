/**
 * The formula language of `viz:lab@1` (ADR-0040) and `viz:picture@1` (ADR-0055): arithmetic over named numbers and a fixed list
 * of functions, read by our own parser and never by `eval`. Rust checks every course formula with
 * the same rules (`formula.rs`); both are tested against `test-fixtures/formula-vectors.json`.
 */
type Values = ReadonlyMap<string, number>;
/** A formula ready to work out. `null` means it has no value, such as a division by zero. */
export type Formula = (values: Values) => number | null;

const MAX_LENGTH = 200;
const MAX_DEPTH = 40;
const TOKEN =
  /\s*(?:((?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)|([a-z][a-z0-9_]*)|(<=|>=|==|!=|[<>+\-*/%^(),]))/y;

const truth = (b: boolean) => (b ? 1 : 0);

const FUNCTIONS = new Map<string, [min: number, max: number, run: (a: number[]) => number]>([
  ["abs", [1, 1, ([x = NaN]) => Math.abs(x)]],
  ["round", [1, 1, ([x = NaN]) => Math.floor(x + 0.5)]],
  ["floor", [1, 1, ([x = NaN]) => Math.floor(x)]],
  ["ceil", [1, 1, ([x = NaN]) => Math.ceil(x)]],
  ["sqrt", [1, 1, ([x = NaN]) => Math.sqrt(x)]],
  ["exp", [1, 1, ([x = NaN]) => Math.exp(x)]],
  ["ln", [1, 1, ([x = NaN]) => Math.log(x)]],
  ["log10", [1, 1, ([x = NaN]) => Math.log10(x)]],
  ["sin", [1, 1, ([x = NaN]) => Math.sin(x)]],
  ["cos", [1, 1, ([x = NaN]) => Math.cos(x)]],
  ["tan", [1, 1, ([x = NaN]) => Math.tan(x)]],
  ["not", [1, 1, ([x = NaN]) => truth(x === 0)]],
  // An easy start and end between 0 and 1.
  [
    "smooth",
    [
      1,
      1,
      ([x = NaN]) => {
        const t = Math.max(0, Math.min(1, x));
        return t * t * (3 - 2 * t);
      },
    ],
  ],
  // Looks random and is always the same for the same number.
  [
    "noise",
    [
      1,
      1,
      ([x = NaN]) => {
        const n = Math.sin(x * 12.9898 + 78.233) * 43758.5453;
        return n - Math.floor(n);
      },
    ],
  ],
  // The value at a place in a list, counted from 0. Past the end, the last one.
  [
    "pick",
    [
      2,
      33,
      ([x = NaN, ...list]) => list[Math.floor(Math.max(0, Math.min(list.length - 1, x)))] ?? NaN,
    ],
  ],
  ["min", [1, 8, (a) => Math.min(...a)]],
  ["max", [1, 8, (a) => Math.max(...a)]],
  ["and", [1, 8, (a) => truth(a.every((x) => x !== 0))]],
  ["or", [1, 8, (a) => truth(a.some((x) => x !== 0))]],
]);

const OPERATORS: Record<string, (a: number, b: number) => number> = {
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => a / b,
  "%": (a, b) => a % b,
  "^": (a, b) => a ** b,
  "<": (a, b) => truth(a < b),
  "<=": (a, b) => truth(a <= b),
  ">": (a, b) => truth(a > b),
  ">=": (a, b) => truth(a >= b),
  "==": (a, b) => truth(a === b),
  "!=": (a, b) => truth(a !== b),
};

const finite = (n: number) => (Number.isFinite(n) ? n : null);

/** Reads a formula that may use the `known` names; `null` when it is not a valid one. */
export function parseFormula(text: string, known: ReadonlySet<string>): Formula | null {
  if (text.length > MAX_LENGTH) return null;
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  const source = text.trimEnd();
  while (TOKEN.lastIndex < source.length) {
    const match = TOKEN.exec(source);
    if (!match) return null;
    tokens.push(match[1] ?? match[2] ?? match[3] ?? "");
  }
  let at = 0;
  let depth = 0;
  const fail = (): never => {
    throw new SyntaxError("not a formula");
  };
  const take = (...symbols: string[]) => {
    const token = tokens[at];
    if (token === undefined || !symbols.includes(token)) return null;
    at += 1;
    return token;
  };
  const binary = (symbol: string, a: Formula, b: Formula): Formula => {
    const run = OPERATORS[symbol] ?? fail();
    return (v) => {
      const x = a(v);
      const y = b(v);
      return x === null || y === null ? null : finite(run(x, y));
    };
  };

  const comparison = (): Formula => {
    const left = sum();
    const symbol = take("<=", ">=", "==", "!=", "<", ">");
    return symbol ? binary(symbol, left, sum()) : left;
  };
  const sum = (): Formula => {
    let left = product();
    for (let s = take("+", "-"); s; s = take("+", "-")) left = binary(s, left, product());
    return left;
  };
  const product = (): Formula => {
    let left = unary();
    for (let s = take("*", "/", "%"); s; s = take("*", "/", "%")) left = binary(s, left, unary());
    return left;
  };
  const unary = (): Formula => {
    depth += 1;
    if (depth > MAX_DEPTH) fail();
    let result: Formula;
    if (take("-")) {
      const inner = unary();
      result = (v) => {
        const x = inner(v);
        return x === null ? null : -x;
      };
    } else {
      const base = atom();
      result = take("^") ? binary("^", base, unary()) : base;
    }
    depth -= 1;
    return result;
  };
  const atom = (): Formula => {
    if (take("(")) {
      const inner = comparison();
      if (!take(")")) fail();
      return inner;
    }
    const token = tokens[at] ?? fail();
    at += 1;
    if (/^[\d.]/.test(token)) {
      const value = finite(Number(token));
      return () => value;
    }
    if (!/^[a-z]/.test(token)) return fail();
    if (!take("(")) {
      if (!known.has(token)) return fail();
      return (v) => v.get(token) ?? null;
    }
    const args = [comparison()];
    while (take(",")) args.push(comparison());
    if (!take(")")) fail();
    if (token === "if") {
      const [test, yes, no] = args;
      if (!test || !yes || !no || args.length > 3) return fail();
      // Only the chosen branch is worked out, so `if` can guard a division.
      return (v) => {
        const x = test(v);
        return x === null ? null : x === 0 ? no(v) : yes(v);
      };
    }
    const [min, max, run] = FUNCTIONS.get(token) ?? fail();
    if (args.length < min || args.length > max) return fail();
    return (v) => {
      const values = args.map((a) => a(v));
      return values.every((x) => x !== null) ? finite(run(values)) : null;
    };
  };

  try {
    const result = comparison();
    return at === tokens.length ? result : null;
  } catch {
    return null;
  }
}
