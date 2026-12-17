import { createHash } from "node:crypto";

export interface EdnKeyword {
  readonly $edn: "kw";
  readonly ns?: string;
  readonly name: string;
  readonly autoResolve?: boolean;
}

export interface EdnSymbol {
  readonly $edn: "sym";
  readonly ns?: string;
  readonly name: string;
}

export interface EdnChar {
  readonly $edn: "char";
  readonly value: string;
  readonly literal: string;
}

export interface EdnBigInt {
  readonly $edn: "bigint";
  readonly value: string;
}

export interface EdnBigDecimal {
  readonly $edn: "decimal";
  readonly value: string;
}

export interface EdnRatio {
  readonly $edn: "ratio";
  readonly numerator: string;
  readonly denominator: string;
}

export interface EdnSpecialNumber {
  readonly $edn: "special-number";
  readonly value: "Inf" | "-Inf" | "NaN";
}

export interface EdnVector {
  readonly $edn: "vec";
  readonly items: readonly EdnValue[];
}

export interface EdnList {
  readonly $edn: "list";
  readonly items: readonly EdnValue[];
}

export interface EdnSet {
  readonly $edn: "set";
  readonly items: readonly EdnValue[];
}

export interface EdnMap {
  readonly $edn: "map";
  readonly entries: readonly (readonly [EdnValue, EdnValue])[];
  readonly defaultNs?: string;
}

export interface EdnTagged {
  readonly $edn: "tagged";
  readonly tag: string;
  readonly value: EdnValue;
}

export type EdnValue =
  | null
  | boolean
  | number
  | string
  | EdnKeyword
  | EdnSymbol
  | EdnChar
  | EdnBigInt
  | EdnBigDecimal
  | EdnRatio
  | EdnSpecialNumber
  | EdnVector
  | EdnList
  | EdnSet
  | EdnMap
  | EdnTagged;

export class EdnParseError extends Error {
  readonly offset: number;
  readonly line: number;
  readonly column: number;

  constructor(message: string, offset: number, line: number, column: number) {
    super(`${message} (at line ${line}, col ${column}, offset ${offset})`);
    this.name = "EdnParseError";
    this.offset = offset;
    this.line = line;
    this.column = column;
  }
}

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "," || ch === "\f";
}

function isDelimiter(ch: string): boolean {
  return (
    ch === "" ||
    isWhitespace(ch) ||
    ch === "(" ||
    ch === ")" ||
    ch === "[" ||
    ch === "]" ||
    ch === "{" ||
    ch === "}" ||
    ch === '"' ||
    ch === ";" ||
    ch === "^"
  );
}

const DISCARD_SENTINEL = Symbol("EDN_DISCARD");
type ParseSlot = EdnValue | typeof DISCARD_SENTINEL;

class EdnReader {
  private readonly src: string;
  private pos = 0;
  private line = 1;
  private col = 1;

  constructor(src: string) {
    this.src = src;
  }

  private peek(offset = 0): string {
    return this.src[this.pos + offset] ?? "";
  }

  private advance(): string {
    const ch = this.src[this.pos] ?? "";
    if (ch !== "") {
      this.pos += 1;
      if (ch === "\n") {
        this.line += 1;
        this.col = 1;
      } else {
        this.col += 1;
      }
    }
    return ch;
  }

  private fail(message: string): never {
    throw new EdnParseError(message, this.pos, this.line, this.col);
  }

  private skipWhitespaceAndComments(): void {
    while (this.pos < this.src.length) {
      const ch = this.peek();
      if (isWhitespace(ch)) {
        this.advance();
        continue;
      }
      if (ch === ";") {
        while (this.pos < this.src.length && this.peek() !== "\n") {
          this.advance();
        }
        continue;
      }
      break;
    }
  }

  readAll(): EdnValue[] {
    const forms: EdnValue[] = [];
    while (true) {
      this.skipWhitespaceAndComments();
      if (this.pos >= this.src.length) break;
      const form = this.readForm();
      if (form !== DISCARD_SENTINEL) {
        forms.push(form);
      }
    }
    return forms;
  }

  private readNextNonDiscard(context: string): EdnValue {
    while (true) {
      this.skipWhitespaceAndComments();
      if (this.pos >= this.src.length) {
        this.fail(`Unexpected EOF while reading ${context}`);
      }
      const val = this.readForm();
      if (val !== DISCARD_SENTINEL) {
        return val;
      }
    }
  }

  private readForm(): ParseSlot {
    this.skipWhitespaceAndComments();
    if (this.pos >= this.src.length) {
      this.fail("Unexpected EOF");
    }

    const ch = this.peek();
    switch (ch) {
      case '"':
        return this.readString();
      case "[":
        return this.readVector();
      case "(":
        return this.readList();
      case "{":
        return this.readMap();
      case "#":
        return this.readDispatch();
      case "\\":
        return this.readChar();
      case ":":
        return this.readKeyword();
      case "^":
        return this.readMetadata();
      case "'": {
        // Rare Clojure quote inside EDN fixtures -> represent as tagged #quote
        this.advance();
        const inner = this.readNextNonDiscard("quoted form");
        return { $edn: "tagged", tag: "quote", value: inner };
      }
      case ")":
      case "]":
      case "}":
        this.fail(`Unmatched closing delimiter '${ch}'`);
      default:
        return this.readAtom();
    }
  }

  private readMetadata(): EdnValue {
    this.advance(); // consume '^'
    // Read and discard metadata form (keyword, symbol, string, or map), then return the target form
    this.readNextNonDiscard("metadata");
    return this.readNextNonDiscard("metadata target");
  }

  private readString(): string {
    this.advance(); // opening '"'
    let out = "";
    while (this.pos < this.src.length) {
      const ch = this.advance();
      if (ch === '"') return out;
      if (ch === "\\") {
        if (this.pos >= this.src.length) this.fail("Unterminated escape sequence in string");
        const esc = this.advance();
        switch (esc) {
          case '"':
            out += '"';
            break;
          case "\\":
            out += "\\";
            break;
          case "n":
            out += "\n";
            break;
          case "r":
            out += "\r";
            break;
          case "t":
            out += "\t";
            break;
          case "b":
            out += "\b";
            break;
          case "f":
            out += "\f";
            break;
          case "u": {
            const hex = this.src.slice(this.pos, this.pos + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
              this.fail(`Invalid unicode escape \\u${hex}`);
            }
            for (let i = 0; i < 4; i += 1) this.advance();
            out += String.fromCharCode(Number.parseInt(hex, 16));
            break;
          }
          default:
            out += esc;
            break;
        }
      } else {
        out += ch;
      }
    }
    this.fail("Unterminated string literal");
  }

  private readChar(): EdnChar {
    this.advance(); // '\'
    if (this.pos >= this.src.length) this.fail("Unexpected EOF in character literal");
    const start = this.pos;
    let token = this.advance();
    while (this.pos < this.src.length && !isDelimiter(this.peek())) {
      token += this.advance();
    }
    const literal = "\\" + token;
    if (token.length === 1) {
      return { $edn: "char", value: token, literal };
    }
    switch (token) {
      case "newline":
        return { $edn: "char", value: "\n", literal };
      case "space":
        return { $edn: "char", value: " ", literal };
      case "tab":
        return { $edn: "char", value: "\t", literal };
      case "return":
        return { $edn: "char", value: "\r", literal };
      case "formfeed":
        return { $edn: "char", value: "\f", literal };
      case "backspace":
        return { $edn: "char", value: "\b", literal };
      default:
        if (/^u[0-9a-fA-F]{4}$/.test(token)) {
          return {
            $edn: "char",
            value: String.fromCharCode(Number.parseInt(token.slice(1), 16)),
            literal,
          };
        }
        throw new EdnParseError(`Unsupported character literal ${literal}`, start, this.line, this.col);
    }
  }

  private readVector(): EdnVector {
    this.advance(); // '['
    const items: EdnValue[] = [];
    while (true) {
      this.skipWhitespaceAndComments();
      if (this.pos >= this.src.length) this.fail("Unterminated vector '['");
      if (this.peek() === "]") {
        this.advance();
        return { $edn: "vec", items };
      }
      const item = this.readForm();
      if (item !== DISCARD_SENTINEL) items.push(item);
    }
  }

  private readList(): EdnList {
    this.advance(); // '('
    const items: EdnValue[] = [];
    while (true) {
      this.skipWhitespaceAndComments();
      if (this.pos >= this.src.length) this.fail("Unterminated list '('");
      if (this.peek() === ")") {
        this.advance();
        return { $edn: "list", items };
      }
      const item = this.readForm();
      if (item !== DISCARD_SENTINEL) items.push(item);
    }
  }

  private readSet(): EdnSet {
    this.advance(); // '{' (after '#')
    const items: EdnValue[] = [];
    while (true) {
      this.skipWhitespaceAndComments();
      if (this.pos >= this.src.length) this.fail("Unterminated set '#{'");
      if (this.peek() === "}") {
        this.advance();
        return { $edn: "set", items };
      }
      const item = this.readForm();
      if (item !== DISCARD_SENTINEL) items.push(item);
    }
  }

  private readMap(defaultNs?: string): EdnMap {
    this.advance(); // '{'
    const entries: Array<[EdnValue, EdnValue]> = [];
    while (true) {
      this.skipWhitespaceAndComments();
      if (this.pos >= this.src.length) this.fail("Unterminated map '{'");
      if (this.peek() === "}") {
        this.advance();
        return defaultNs !== undefined
          ? { $edn: "map", entries, defaultNs }
          : { $edn: "map", entries };
      }
      const keySlot = this.readForm();
      if (keySlot === DISCARD_SENTINEL) continue;
      const val = this.readNextNonDiscard("map value");
      const expandedKey = defaultNs !== undefined ? applyDefaultNamespace(keySlot, defaultNs) : keySlot;
      entries.push([expandedKey, val]);
    }
  }

  private readDispatch(): ParseSlot {
    this.advance(); // '#'
    if (this.pos >= this.src.length) this.fail("Unexpected EOF after '#'");
    const next = this.peek();
    if (next === "_") {
      this.advance(); // '_'
      // Discard the next non-discard form (handles nested `#_ #_ a b`)
      this.readNextNonDiscard("discarded form");
      return DISCARD_SENTINEL;
    }
    if (next === "{") {
      return this.readSet();
    }
    if (next === ":") {
      return this.readNamespacedMap();
    }
    if (next === '"') {
      const pattern = this.readString();
      return { $edn: "tagged", tag: "regex", value: pattern };
    }
    if (next === "#") {
      this.advance(); // second '#'
      const sym = this.readToken();
      if (sym === "Inf" || sym === "-Inf" || sym === "NaN") {
        return { $edn: "special-number", value: sym };
      }
      this.fail(`Unknown symbolic number ##${sym}`);
    }
    const tag = this.readToken();
    if (tag.length === 0) {
      this.fail("Expected tag symbol after '#'");
    }
    const value = this.readNextNonDiscard(`tagged literal #${tag}`);
    return { $edn: "tagged", tag, value };
  }

  private readNamespacedMap(): EdnMap {
    this.advance(); // ':'
    let auto = false;
    if (this.peek() === ":") {
      auto = true;
      this.advance();
    }
    let nsToken = "";
    while (this.pos < this.src.length && !isDelimiter(this.peek())) {
      nsToken += this.advance();
    }
    this.skipWhitespaceAndComments();
    if (this.peek() !== "{") {
      this.fail(`Expected '{' for namespaced map #:${auto ? ":" : ""}${nsToken}`);
    }
    const defaultNs = auto ? (nsToken ? `:${nsToken}` : ":") : nsToken;
    return this.readMap(defaultNs);
  }

  private readKeyword(): EdnKeyword {
    this.advance(); // ':'
    let autoResolve = false;
    if (this.peek() === ":") {
      autoResolve = true;
      this.advance();
    }
    const token = this.readToken();
    if (token.length === 0) this.fail("Empty keyword");
    if (token === "/") {
      return autoResolve ? { $edn: "kw", name: "/", autoResolve: true } : { $edn: "kw", name: "/" };
    }
    const slash = token.indexOf("/");
    if (slash > 0 && slash < token.length - 1) {
      const ns = token.slice(0, slash);
      const name = token.slice(slash + 1);
      return autoResolve ? { $edn: "kw", ns, name, autoResolve: true } : { $edn: "kw", ns, name };
    }
    return autoResolve ? { $edn: "kw", name: token, autoResolve: true } : { $edn: "kw", name: token };
  }

  private readToken(): string {
    let tok = "";
    while (this.pos < this.src.length && !isDelimiter(this.peek())) {
      tok += this.advance();
    }
    return tok;
  }

  private readAtom(): EdnValue {
    const token = this.readToken();
    if (token.length === 0) this.fail("Unexpected empty atom");
    if (token === "nil") return null;
    if (token === "true") return true;
    if (token === "false") return false;

    // BigInt: 123N
    if (/^[+-]?\d+N$/.test(token)) {
      return { $edn: "bigint", value: token.slice(0, -1) };
    }
    // BigDecimal: 123.45M or 123M
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?M$/.test(token)) {
      return { $edn: "decimal", value: token.slice(0, -1) };
    }
    // Ratio: 1/2
    if (/^[+-]?\d+\/\d+$/.test(token)) {
      const [numerator, denominator] = token.split("/");
      return { $edn: "ratio", numerator, denominator };
    }
    // Hex integer: 0x...
    if (/^[+-]?0[xX][0-9a-fA-F]+$/.test(token)) {
      const neg = token.startsWith("-");
      const raw = token.replace(/^[+-]?0[xX]/, "");
      const parsed = Number.parseInt(raw, 16);
      return neg ? -parsed : parsed;
    }
    // Standard integer or float
    if (/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(token)) {
      const n = Number(token);
      if (Number.isFinite(n)) return n;
    }
    // Leading-zero octal/integer fallback (e.g., 007)
    if (/^[+-]?\d+$/.test(token)) {
      const n = Number(token);
      if (Number.isFinite(n)) return n;
    }

    // Symbol
    if (token === "/") {
      return { $edn: "sym", name: "/" };
    }
    const slash = token.indexOf("/");
    if (slash > 0 && slash < token.length - 1) {
      return { $edn: "sym", ns: token.slice(0, slash), name: token.slice(slash + 1) };
    }
    return { $edn: "sym", name: token };
  }
}

function applyDefaultNamespace(key: EdnValue, defaultNs: string): EdnValue {
  if (!isEdnNode(key)) return key;
  if (key.$edn === "kw") {
    if (key.ns === "_") {
      const { ns: _ignored, ...rest } = key;
      return rest;
    }
    if (key.ns === undefined) {
      return { ...key, ns: defaultNs };
    }
    return key;
  }
  if (key.$edn === "sym") {
    if (key.ns === "_") {
      return { $edn: "sym", name: key.name };
    }
    if (key.ns === undefined) {
      return { $edn: "sym", ns: defaultNs, name: key.name };
    }
    return key;
  }
  return key;
}

export function isEdnNode(value: EdnValue): value is Exclude<EdnValue, null | boolean | number | string> {
  return typeof value === "object" && value !== null && "$edn" in value;
}

export function parseEdnAll(input: string): EdnValue[] {
  const cleaned = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  return new EdnReader(cleaned).readAll();
}

export function parseEdn(input: string): EdnValue {
  const forms = parseEdnAll(input);
  if (forms.length === 0) {
    throw new EdnParseError("No EDN forms found", 0, 1, 1);
  }
  if (forms.length > 1) {
    throw new EdnParseError(`Expected single EDN form, found ${forms.length}`, 0, 1, 1);
  }
  return forms[0];
}

export function formatEdnKeyword(kw: EdnKeyword): string {
  const prefix = kw.autoResolve ? "::" : ":";
  return kw.ns ? `${prefix}${kw.ns}/${kw.name}` : `${prefix}${kw.name}`;
}

export function formatEdnSymbol(sym: EdnSymbol): string {
  return sym.ns ? `${sym.ns}/${sym.name}` : sym.name;
}

export function ednKeyToString(key: EdnValue): string {
  if (typeof key === "string") return key;
  if (typeof key === "number" || typeof key === "boolean") return String(key);
  if (key === null) return "nil";
  if (key.$edn === "kw") return formatEdnKeyword(key);
  if (key.$edn === "sym") return formatEdnSymbol(key);
  return JSON.stringify(canonicalizeEdn(key));
}

export function canonicalizeEdn(value: EdnValue): unknown {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return Object.is(value, -0) ? 0 : value;
  }
  switch (value.$edn) {
    case "kw":
      return {
        $edn: "kw",
        ...(value.autoResolve ? { autoResolve: true } : {}),
        ...(value.ns !== undefined ? { ns: value.ns } : {}),
        name: value.name,
      };
    case "sym":
      return {
        $edn: "sym",
        ...(value.ns !== undefined ? { ns: value.ns } : {}),
        name: value.name,
      };
    case "char":
      return { $edn: "char", value: value.value };
    case "bigint":
      return { $edn: "bigint", value: value.value };
    case "decimal":
      return { $edn: "decimal", value: value.value };
    case "ratio":
      return { $edn: "ratio", numerator: value.numerator, denominator: value.denominator };
    case "special-number":
      return { $edn: "special-number", value: value.value };
    case "vec":
      return { $edn: "vec", items: value.items.map(canonicalizeEdn) };
    case "list":
      return { $edn: "list", items: value.items.map(canonicalizeEdn) };
    case "set": {
      const items = value.items
        .map((item) => {
          const canon = canonicalizeEdn(item);
          return { key: JSON.stringify(canon), canon };
        })
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map((x) => x.canon);
      return { $edn: "set", items };
    }
    case "map": {
      const entries = value.entries
        .map(([k, v]) => {
          const ck = canonicalizeEdn(k);
          const cv = canonicalizeEdn(v);
          return { sortKey: JSON.stringify(ck), pair: [ck, cv] as const };
        })
        .sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0))
        .map((x) => x.pair);
      return { $edn: "map", entries };
    }
    case "tagged":
      return { $edn: "tagged", tag: value.tag, value: canonicalizeEdn(value.value) };
  }
}

export function canonicalEdnString(forms: readonly EdnValue[]): string {
  return JSON.stringify(forms.map(canonicalizeEdn));
}

export function canonicalEdnHash(forms: readonly EdnValue[]): string {
  return createHash("sha256").update(canonicalEdnString(forms)).digest("hex");
}

export interface EdnDiff {
  path: string;
  expected: string;
  actual: string;
}

function diffCanonicalNodes(expected: unknown, actual: unknown, path: string, diffs: EdnDiff[], maxDiffs: number): void {
  if (diffs.length >= maxDiffs) return;
  if (expected === actual) return;
  if (typeof expected !== typeof actual || expected === null || actual === null) {
    diffs.push({
      path,
      expected: JSON.stringify(expected),
      actual: JSON.stringify(actual),
    });
    return;
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    const len = Math.max(expected.length, actual.length);
    for (let i = 0; i < len && diffs.length < maxDiffs; i += 1) {
      if (i >= expected.length) {
        diffs.push({ path: `${path}[${i}]`, expected: "<missing>", actual: JSON.stringify(actual[i]) });
      } else if (i >= actual.length) {
        diffs.push({ path: `${path}[${i}]`, expected: JSON.stringify(expected[i]), actual: "<missing>" });
      } else {
        diffCanonicalNodes(expected[i], actual[i], `${path}[${i}]`, diffs, maxDiffs);
      }
    }
    return;
  }
  if (typeof expected === "object" && typeof actual === "object" && !Array.isArray(expected) && !Array.isArray(actual)) {
    const eObj = expected as Record<string, unknown>;
    const aObj = actual as Record<string, unknown>;
    const keys = new Set([...Object.keys(eObj), ...Object.keys(aObj)]);
    for (const k of [...keys].sort()) {
      if (diffs.length >= maxDiffs) break;
      if (!(k in eObj)) {
        diffs.push({ path: `${path}.${k}`, expected: "<missing>", actual: JSON.stringify(aObj[k]) });
      } else if (!(k in aObj)) {
        diffs.push({ path: `${path}.${k}`, expected: JSON.stringify(eObj[k]), actual: "<missing>" });
      } else {
        diffCanonicalNodes(eObj[k], aObj[k], `${path}.${k}`, diffs, maxDiffs);
      }
    }
    return;
  }
  diffs.push({
    path,
    expected: JSON.stringify(expected),
    actual: JSON.stringify(actual),
  });
}

export function diffCanonicalEdn(
  expectedForms: readonly EdnValue[],
  actualForms: readonly EdnValue[],
  maxDiffs = 25,
): EdnDiff[] {
  const diffs: EdnDiff[] = [];
  diffCanonicalNodes(
    expectedForms.map(canonicalizeEdn),
    actualForms.map(canonicalizeEdn),
    "$forms",
    diffs,
    maxDiffs,
  );
  return diffs;
}

export function toCamelCaseProperty(raw: string): string {
  const cleaned = raw
    .replace(/^:+/, "")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim();
  if (!cleaned) return "field";
  const parts = cleaned.split(/\s+/);
  const joined = parts
    .map((part, idx) => {
      const lower = part.toLowerCase();
      return idx === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join("");
  return /^[a-z]/.test(joined) ? joined : `prop${joined.charAt(0).toUpperCase()}${joined.slice(1)}`;
}

export function toPascalCaseApiName(raw: string): string {
  const cleaned = raw
    .replace(/^:+/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim();
  if (!cleaned) return "EdnRecord";
  const parts = cleaned.split(/\s+/);
  const joined = parts
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join("");
  return /^[A-Z]/.test(joined) ? joined : `Obj${joined}`;
}

export interface EdnKeyEntry {
  readonly ednKey: string;
  readonly keyKind: "keyword" | "string" | "symbol" | "other";
  readonly namespace?: string;
  readonly localName: string;
  readonly osdkProperty: string;
  readonly occurrences: number;
}

export interface EdnTaggedOccurrence {
  readonly path: string;
  readonly tag: string;
  readonly value: unknown;
}

export interface EdnStructureStats {
  readonly formCount: number;
  readonly topLevelKind: string;
  readonly namespacedMapCount: number;
  readonly taggedLiteralCount: number;
  readonly keys: readonly EdnKeyEntry[];
  readonly taggedValues: readonly EdnTaggedOccurrence[];
}

export function inspectEdnStructure(forms: readonly EdnValue[]): EdnStructureStats {
  let namespacedMapCount = 0;
  const keyMap = new Map<string, { entry: Omit<EdnKeyEntry, "occurrences">; occurrences: number }>();
  const taggedValues: EdnTaggedOccurrence[] = [];

  function walk(node: EdnValue, path: string): void {
    if (!isEdnNode(node)) return;
    switch (node.$edn) {
      case "vec":
      case "list":
      case "set":
        node.items.forEach((item, idx) => walk(item, `${path}[${idx}]`));
        break;
      case "map":
        if (node.defaultNs !== undefined) namespacedMapCount += 1;
        node.entries.forEach(([k, v], idx) => {
          const ednKey = ednKeyToString(k);
          const existing = keyMap.get(ednKey);
          if (existing) {
            existing.occurrences += 1;
          } else {
            let keyKind: EdnKeyEntry["keyKind"] = "other";
            let namespace: string | undefined;
            let localName = ednKey;
            if (isEdnNode(k) && k.$edn === "kw") {
              keyKind = "keyword";
              namespace = k.ns;
              localName = k.name;
            } else if (isEdnNode(k) && k.$edn === "sym") {
              keyKind = "symbol";
              namespace = k.ns;
              localName = k.name;
            } else if (typeof k === "string") {
              keyKind = "string";
              localName = k;
            }
            const propBase = namespace ? `${namespace}.${localName}` : localName;
            keyMap.set(ednKey, {
              entry: {
                ednKey,
                keyKind,
                ...(namespace !== undefined ? { namespace } : {}),
                localName,
                osdkProperty: toCamelCaseProperty(propBase),
              },
              occurrences: 1,
            });
          }
          walk(k, `${path}.$key[${idx}]`);
          walk(v, `${path}.${ednKey}`);
        });
        break;
      case "tagged":
        taggedValues.push({
          path,
          tag: node.tag,
          value: ednToPlainJson(node.value),
        });
        walk(node.value, `${path}#${node.tag}`);
        break;
      default:
        break;
    }
  }

  forms.forEach((f, idx) => walk(f, `$[${idx}]`));

  let topLevelKind = "empty";
  if (forms.length === 1) {
    const f = forms[0];
    if (!isEdnNode(f)) topLevelKind = "scalar";
    else topLevelKind = f.$edn;
  } else if (forms.length > 1) {
    topLevelKind = "multi";
  }

  const keys = [...keyMap.values()]
    .map(({ entry, occurrences }) => ({ ...entry, occurrences }))
    .sort((a, b) => (a.ednKey < b.ednKey ? -1 : a.ednKey > b.ednKey ? 1 : 0));

  return {
    formCount: forms.length,
    topLevelKind,
    namespacedMapCount,
    taggedLiteralCount: taggedValues.length,
    keys,
    taggedValues,
  };
}

export function ednToPlainJson(value: EdnValue): unknown {
  if (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string") {
    return value;
  }
  switch (value.$edn) {
    case "kw":
      return formatEdnKeyword(value);
    case "sym":
      return formatEdnSymbol(value);
    case "char":
      return value.value;
    case "bigint":
      return value.value;
    case "decimal":
      return value.value;
    case "ratio":
      return `${value.numerator}/${value.denominator}`;
    case "special-number":
      return value.value;
    case "vec":
    case "list":
    case "set":
      return value.items.map(ednToPlainJson);
    case "map": {
      const obj: Record<string, unknown> = {};
      for (const [k, v] of value.entries) {
        obj[ednKeyToString(k)] = ednToPlainJson(v);
      }
      return obj;
    }
    case "tagged":
      return {
        $tag: value.tag,
        value: ednToPlainJson(value.value),
      };
  }
}
