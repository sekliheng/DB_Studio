/**
 * MongoDB values as text. Documents cross the wire as Extended JSON (`{ "$oid": … }`); people read
 * and type shell syntax (`ObjectId("…")`, unquoted keys, trailing commas, comments).
 */

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const str = (v: Json): string => {
  if (typeof v !== 'string' && typeof v !== 'number') throw new Error('Expected a string');
  return String(v);
};

const isoDate = (v: Json | undefined): string => {
  const d = v === undefined ? new Date() : new Date(v as string | number);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid date: ${String(v)}`);
  return d.toISOString();
};

/** Shell constructors → Extended JSON. */
const CALLS: Record<string, (args: Json[]) => Json> = {
  ObjectId: ([v]) => {
    const hex = str(v ?? '');
    if (!/^[0-9a-f]{24}$/i.test(hex)) throw new Error(`Invalid ObjectId: ${hex}`);
    return { $oid: hex };
  },
  ISODate: ([v]) => ({ $date: isoDate(v) }),
  Date: ([v]) => ({ $date: isoDate(v) }),
  NumberLong: ([v]) => ({ $numberLong: str(v ?? 0) }),
  Long: ([v]) => ({ $numberLong: str(v ?? 0) }),
  NumberInt: ([v]) => ({ $numberInt: str(v ?? 0) }),
  Int32: ([v]) => ({ $numberInt: str(v ?? 0) }),
  Double: ([v]) => ({ $numberDouble: str(v ?? 0) }),
  NumberDecimal: ([v]) => ({ $numberDecimal: str(v ?? 0) }),
  Decimal128: ([v]) => ({ $numberDecimal: str(v ?? 0) }),
  UUID: ([v]) => ({ $uuid: str(v ?? '') }),
  BinData: ([sub, b64]) => ({
    $binary: { base64: str(b64 ?? ''), subType: Number(sub).toString(16).padStart(2, '0') },
  }),
  Timestamp: ([t, i]) => ({ $timestamp: { t: Number(t), i: Number(i) } }),
  MinKey: () => ({ $minKey: 1 }),
  MaxKey: () => ({ $maxKey: 1 }),
};

class Parser {
  #i = 0;
  constructor(private readonly s: string) {}

  fail(message: string): never {
    const line = this.s.slice(0, this.#i).split('\n').length;
    throw new Error(`${message} (line ${line})`);
  }

  ws(): void {
    for (;;) {
      const m = /^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)/.exec(this.s.slice(this.#i, this.#i + 4096));
      if (!m) return;
      this.#i += m[0].length;
    }
  }

  eat(c: string): boolean {
    this.ws();
    if (this.s[this.#i] !== c) return false;
    this.#i++;
    return true;
  }

  expect(c: string): void {
    if (!this.eat(c)) this.fail(`Expected "${c}"`);
  }

  end(): void {
    this.eat(';');
    this.ws();
    if (this.#i < this.s.length) this.fail(`Unexpected "${this.s[this.#i]}"`);
  }

  word(): string | undefined {
    this.ws();
    const m = /^[A-Za-z_$][\w$]*/.exec(this.s.slice(this.#i, this.#i + 256));
    if (m) this.#i += m[0].length;
    return m?.[0];
  }

  string(): string {
    const quote = this.s[this.#i++];
    let out = '';
    for (;;) {
      const c = this.s[this.#i++];
      if (c === undefined) this.fail('Unfinished string');
      if (c === quote) return out;
      if (c !== '\\') {
        out += c;
        continue;
      }
      const e = this.s[this.#i++];
      if (e === 'u') {
        const hex = this.s.slice(this.#i, this.#i + 4);
        if (!/^[0-9a-f]{4}$/i.test(hex)) this.fail('Invalid \\u escape');
        out += String.fromCharCode(parseInt(hex, 16));
        this.#i += 4;
      } else out += { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' }[e ?? ''] ?? e ?? '';
    }
  }

  list(close: string): Json[] {
    const out: Json[] = [];
    while (!this.eat(close)) {
      out.push(this.value());
      if (!this.eat(',')) {
        this.expect(close);
        break;
      }
    }
    return out;
  }

  object(): Json {
    const out: { [k: string]: Json } = {};
    while (!this.eat('}')) {
      this.ws();
      const c = this.s[this.#i];
      const key =
        c === '"' || c === "'"
          ? this.string()
          : (/^[\w$.]+/.exec(this.s.slice(this.#i, this.#i + 256))?.[0] ??
            this.fail('Expected a field name'));
      if (c !== '"' && c !== "'") this.#i += key.length;
      this.expect(':');
      // defineProperty: a field named __proto__ must stay data.
      Object.defineProperty(out, key, {
        value: this.value(),
        enumerable: true,
        configurable: true,
        writable: true,
      });
      if (!this.eat(',')) {
        this.expect('}');
        break;
      }
    }
    return out;
  }

  value(): Json {
    this.ws();
    const c = this.s[this.#i];
    if (c === undefined) this.fail('Unexpected end');
    if (c === '"' || c === "'") return this.string();
    if (this.eat('{')) return this.object();
    if (this.eat('[')) return this.list(']');
    if (c === '/') return this.regex();
    const num = /^[+-]?(?:\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)/i.exec(
      this.s.slice(this.#i, this.#i + 64),
    );
    if (num) {
      this.#i += num[0].length;
      const n = Number(num[0]);
      return Number.isInteger(n) && !Number.isSafeInteger(n) && /^[+-]?\d+$/.test(num[0])
        ? { $numberLong: num[0] }
        : n;
    }
    let w = this.word();
    if (w === 'new') w = this.word();
    if (w === 'null' || w === 'undefined') return null;
    if (w === 'true' || w === 'false') return w === 'true';
    if (w === 'NaN' || w === 'Infinity') return { $numberDouble: w };
    const call = w ? CALLS[w] : undefined;
    if (!w || !call || !Object.hasOwn(CALLS, w)) return this.fail(`Unexpected "${w ?? c}"`);
    this.expect('(');
    const args = this.list(')');
    try {
      return call(args);
    } catch (err) {
      return this.fail((err as Error).message);
    }
  }

  regex(): Json {
    const m = /^\/((?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n])+)\/([a-z]*)/.exec(this.s.slice(this.#i));
    if (!m) return this.fail('Invalid regular expression');
    this.#i += m[0].length;
    return { $regularExpression: { pattern: m[1]!, options: [...m[2]!].sort().join('') } };
  }
}

/** Parse shell-style text to Extended JSON. Throws an Error with the line of the mistake. */
export function parseMongo(text: string): unknown {
  const p = new Parser(text);
  const v = p.value();
  p.end();
  return v;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** An Extended JSON wrapper as its shell constructor, or undefined for a plain object. */
export function mongoScalar(v: unknown): { type: string; text: string } | undefined {
  if (!isObj(v)) return undefined;
  const keys = Object.keys(v);
  const k = keys[0];
  if (keys.length !== 1 || !k?.startsWith('$')) return undefined;
  const x = v[k];
  const s = JSON.stringify(String(x));
  switch (k) {
    case '$oid':
      return { type: 'ObjectId', text: `ObjectId(${s})` };
    case '$date':
      return typeof x === 'string'
        ? { type: 'Date', text: `ISODate(${s})` }
        : { type: 'Date', text: `Date(${String((x as { $numberLong?: string }).$numberLong)})` };
    case '$numberLong':
      return { type: 'Long', text: `NumberLong(${s})` };
    case '$numberInt':
      return { type: 'Int32', text: `NumberInt(${s})` };
    case '$numberDouble':
      return { type: 'Double', text: `Double(${s})` };
    case '$numberDecimal':
      return { type: 'Decimal128', text: `NumberDecimal(${s})` };
    case '$uuid':
      return { type: 'UUID', text: `UUID(${s})` };
    case '$binary': {
      const b = x as { base64: string; subType: string };
      return {
        type: 'Binary',
        text: `BinData(${parseInt(b.subType, 16)}, ${JSON.stringify(b.base64)})`,
      };
    }
    case '$timestamp': {
      const ts = x as { t: number; i: number };
      return { type: 'Timestamp', text: `Timestamp(${ts.t}, ${ts.i})` };
    }
    case '$regularExpression': {
      const r = x as { pattern: string; options: string };
      // A pattern with a bare slash or line break cannot be written as a literal.
      const literal = r.pattern && !/(^|[^\\])\/|\n/.test(r.pattern);
      return {
        type: 'Regex',
        text: literal ? `/${r.pattern}/${r.options}` : JSON.stringify(v),
      };
    }
    case '$minKey':
      return { type: 'MinKey', text: 'MinKey()' };
    case '$maxKey':
      return { type: 'MaxKey', text: 'MaxKey()' };
    default:
      return undefined;
  }
}

/** Extended JSON as shell-style text; `indent` 0 gives one line. */
export function formatMongo(v: unknown, indent = 2, depth = 0): string {
  const scalar = mongoScalar(v);
  if (scalar) return scalar.text;
  const [nl, pad, end] = indent
    ? ['\n', ' '.repeat(indent * (depth + 1)), ' '.repeat(indent * depth)]
    : [' ', '', ''];
  const wrap = (open: string, parts: string[], close: string) =>
    parts.length
      ? `${open}${nl}${parts.map((p) => pad + p).join(`,${nl}`)}${nl}${end}${close}`
      : open + close;
  if (Array.isArray(v))
    return wrap(
      '[',
      v.map((x) => formatMongo(x, indent, depth + 1)),
      ']',
    );
  if (isObj(v))
    return wrap(
      '{',
      Object.entries(v).map(
        ([k, x]) =>
          `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${formatMongo(x, indent, depth + 1)}`,
      ),
      '}',
    );
  return JSON.stringify(v ?? null);
}

/** Type name of a value, for the tree view and schema analysis. */
export function mongoType(v: unknown): string {
  if (v === null || v === undefined) return 'Null';
  if (Array.isArray(v)) return 'Array';
  if (isObj(v)) return mongoScalar(v)?.type ?? 'Object';
  return { string: 'String', number: 'Number', boolean: 'Boolean' }[typeof v as string] ?? 'Null';
}
