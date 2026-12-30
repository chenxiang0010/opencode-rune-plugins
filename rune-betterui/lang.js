// BetterUI language: one statement per line (a statement may span lines while a bracket is open),
// `name = expr`, `$state = expr` (card state) or `@state = expr` (session-shared state).
// Expressions are literals, $state, @state, references, lists, maps, arithmetic, comparisons,
// &&/||/!, ternaries, calls to catalog components, pure helpers and the actions
// set/reset/toggle/push/toggleIn/remove/reply/open/copy/seq. There are no loops, no user
// functions and no host access.

// Limits a program can reach but no real card does. References are shared, so a few lines like
// `b = [a, a]` name a value that doubles each time it is drawn, joined or saved: what counts is a
// value's size written out in full. Past a limit the value is left out and `over` is set.
const MAX_CODE = 200000;
const MAX_NEST = 100;    // brackets, ternaries and signs inside one another in the text
const MAX_CHAIN = 400;   // operators or fields in a row
const MAX_REFS = 200;    // names that go through one another
const MAX_STEPS = 200000;
const MAX_NODES = 20000;
const MAX_DEPTH = 100;
const MAX_TEXT = 200000;

function isTable(v) { return typeof v === "object" && v !== null; }
function str(v) {
  if (v === undefined || v === null) return "";
  if (typeof v === "number") return fmtNumber(v);
  if (Array.isArray(v)) return v.map(str).join(", ");
  if (isTable(v)) return "";
  return String(v);
}
// Local number formats: with both separators the last one is the decimal ("1.240,50" and
// "1,240.50" are both 1240.5); with only a comma it is decimal ("12,5" → 12.5) unless it is a
// thousands-grouped integer ("1,240" → 1240: a first group of 1-3 digits (not "0") followed by
// groups of exactly 3). A lone dot keeps the usual decimal meaning ("1.240" → 1.24).
function num(v) {
  if (typeof v === "string") {
    let s = v.replace(/−/g, "-").replace(/[$€%\s]/g, "");
    if (/^[+-]?[\d.,]+$/.test(s)) {
      let sign = "";
      if (s[0] === "+" || s[0] === "-") { sign = s[0] === "-" ? "-" : ""; s = s.slice(1); }
      if (s.indexOf(",") >= 0 && s.indexOf(".") >= 0) {
        const at = Math.max(s.lastIndexOf(","), s.lastIndexOf("."));
        s = sign + s.slice(0, at).replace(/[^0-9]/g, "") + "." + s.slice(at + 1).replace(/[^0-9]/g, "");
      } else if (s.indexOf(",") >= 0) {
        const parts = s.split(",");
        const miles = parts[0].length >= 1 && parts[0].length <= 3 && parts[0] !== "0" && parts.slice(1).every((p) => p.length === 3);
        s = sign + (miles ? parts.join("") : parts.slice(0, -1).join("") + "." + parts[parts.length - 1]);
      } else s = sign + s;
    } else s = s.replace(/,/g, "");
    v = s;
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
function fmtNumber(n) {
  if (!Number.isFinite(n)) return "0";
  if (Number.isInteger(n)) return String(n);
  return String(Math.round(n * 100) / 100);
}

// ---------------------------------------------------------------- tokens
const TWO = ["==", "!=", "<=", ">=", "&&", "||"];
function tokenize(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\r" || c === "\n") { i++; continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; continue; } // a comment runs to the end of its line
    if (c === "#" && /^[ \t]*$/.test(src.slice(src.lastIndexOf("\n", i - 1) + 1, i))) { while (i < src.length && src[i] !== "\n") i++; continue; } // a whole-line comment
    if (c === '"' || c === "'" || c === "`") {
      const q = c; let s = ""; i++;
      while (i < src.length && src[i] !== q) {
        if (src[i] === "\\" && i + 1 < src.length) {
          const n = src[i + 1];
          s += n === "n" ? "\n" : n === "t" ? "\t" : n;
          i += 2;
        } else { s += src[i]; i++; }
      }
      if (i >= src.length) throw new Error("unterminated string");
      i++; toks.push({ t: "str", v: s }); continue;
    }
    if ((c >= "0" && c <= "9") || (c === "." && src[i + 1] >= "0" && src[i + 1] <= "9")) {
      let j = i; while (j < src.length && /[0-9._]/.test(src[j])) j++;
      toks.push({ t: "num", v: parseFloat(src.slice(i, j).replace(/_/g, "")) }); i = j; continue;
    }
    if (c === "$") {
      let j = i + 1; while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      toks.push({ t: "state", v: src.slice(i + 1, j) }); i = j; continue;
    }
    if (c === "@") {
      let j = i + 1; while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      if (j === i + 1) throw new Error("bad char @");
      toks.push({ t: "shared", v: src.slice(i + 1, j) }); i = j; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i; while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      toks.push({ t: "id", v: src.slice(i, j) }); i = j; continue;
    }
    const two = src.slice(i, i + 2);
    if (TWO.indexOf(two) >= 0) { toks.push({ t: "op", v: two }); i += 2; continue; }
    if ("+-*/%<>()[]{},?:!.".indexOf(c) >= 0) { toks.push({ t: "op", v: c }); i++; continue; }
    throw new Error("bad char " + c);
  }
  toks.push({ t: "eof", v: "" });
  return toks;
}

function parseExpression(src) { return parseTokens(tokenize(src)); }
function parseTokens(toks) {
  let p = 0, nest = 0;
  const deeper = () => { if (++nest > MAX_NEST) throw new Error("nested too deep"); };
  const peek = () => toks[p];
  const isOp = (v) => peek().t === "op" && peek().v === v;
  const eatOp = (v) => { if (isOp(v)) { p++; return true; } return false; };
  const expectOp = (v) => { if (!eatOp(v)) throw new Error("expected " + v); };

  function parseTernary() {
    deeper();
    let e = parseOr();
    if (eatOp("?")) { const a = parseTernary(); expectOp(":"); const b = parseTernary(); e = { k: "?:", c: e, a, b }; }
    nest--;
    return e;
  }
  function bin(next, ops) {
    let l = next(), n = 0;
    while (peek().t === "op" && ops.indexOf(peek().v) >= 0) { if (++n > MAX_CHAIN) throw new Error("too many operators"); const op = peek().v; p++; l = { k: "bin", op, l, r: next() }; }
    return l;
  }
  const parseOr = () => bin(parseAnd, ["||"]);
  const parseAnd = () => bin(parseEq, ["&&"]);
  const parseEq = () => bin(parseCmp, ["==", "!="]);
  const parseCmp = () => bin(parseAdd, ["<", ">", "<=", ">="]);
  const parseAdd = () => bin(parseMul, ["+", "-"]);
  const parseMul = () => bin(parseUnary, ["*", "/", "%"]);
  function parseUnary() {
    if (!isOp("!") && !isOp("-")) return parsePostfix();
    deeper();
    const k = isOp("!") ? "not" : "neg";
    p++;
    const e = { k, x: parseUnary() };
    nest--;
    return e;
  }
  function parsePostfix() {
    let e = parsePrimary(), n = 0;
    for (;;) {
      if (++n > MAX_CHAIN) throw new Error("too many fields");
      if (eatOp(".")) {
        const tk = peek();
        if (tk.t !== "id") throw new Error("expected field");
        p++; e = { k: "get", x: e, key: { k: "lit", v: tk.v } };
      } else if (isOp("[")) {
        p++; const key = parseTernary(); expectOp("]"); e = { k: "get", x: e, key };
      } else return e;
    }
  }
  function list(close) {
    const items = [];
    if (eatOp(close)) return items;
    items.push(parseTernary());
    while (eatOp(",")) { if (isOp(close)) break; items.push(parseTernary()); }
    expectOp(close);
    return items;
  }
  function parsePrimary() {
    const tk = peek();
    if (tk.t === "num" || tk.t === "str") { p++; return { k: "lit", v: tk.v }; }
    if (tk.t === "state") { p++; return { k: "state", name: tk.v }; }
    if (tk.t === "shared") { p++; return { k: "shared", name: tk.v }; }
    if (tk.t === "op" && tk.v === "[") { p++; return { k: "list", items: list("]") }; }
    if (tk.t === "op" && tk.v === "(") { p++; const e = parseTernary(); expectOp(")"); return e; }
    if (tk.t === "op" && tk.v === "{") {
      p++; const entries = [];
      if (!eatOp("}")) {
        for (;;) {
          const kt = peek();
          if (kt.t !== "id" && kt.t !== "str" && kt.t !== "num") throw new Error("expected key");
          p++; expectOp(":");
          entries.push({ key: String(kt.v), value: parseTernary() });
          if (eatOp(",")) { if (eatOp("}")) break; continue; }
          expectOp("}"); break;
        }
      }
      return { k: "map", entries };
    }
    if (tk.t === "id") {
      p++;
      if (tk.v === "true") return { k: "lit", v: true };
      if (tk.v === "false") return { k: "lit", v: false };
      if (tk.v === "null") return { k: "lit", v: null };
      if (isOp("(")) { p++; return { k: "call", name: tk.v, args: list(")") }; }
      return { k: "ref", name: tk.v };
    }
    throw new Error("unexpected token");
  }
  const ast = parseTernary();
  if (peek().t !== "eof") throw new Error("trailing tokens");
  return ast;
}

// ---------------------------------------------------------------- program
// Lines join while a bracket or string stays open, so a long list can span several lines.
function depthOf(s, state) {
  let d = state.d, q = state.q, end = s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === "\\") i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === "`") q = c;
    else if (c === "/" && s[i + 1] === "/") { end = i; break; }
    else if (c === "#" && /^[ \t]*$/.test(s.slice(0, i))) { end = i; break; }
    else if (c === "(" || c === "[" || c === "{") d++;
    else if (c === ")" || c === "]" || c === "}") d--;
  }
  return { d, q, end };
}

// A statement that only lacks a bracket, which is how a model most often slips: `Choice([Option("A")]`,
// `steps = ["a", "b"], 0)`. Brackets are added where they can only go, and what comes out has to parse;
// a quote left open or anything in doubt is null, and the card says that a part is missing.
const CLOSER = { "(": ")", "[": "]", "{": "}" };
const LISTS = ["Steps", "Timeline", "KeyValue", "Table", "List", "Checklist", "Sources", "Suggestions", "Choice", "Actions", "Tabs", "Accordion"];
function mend(name, src) {
  let toks;
  try { toks = tokenize(src).slice(0, -1); } catch (e) { return null; }
  const out = [], open = [], op = (v) => ({ t: "op", v });
  // What a bracket holds directly. One left open earlier takes in what came after it, so its items are of
  // more than one kind (`["a", "b", ["c", "d"]`): there the missing bracket could be anywhere.
  const kindOf = (tk) => tk.t === "op" ? tk.v : tk.t === "shared" ? "state" : tk.t;
  const sure = (o) => o.close === "]" ? o.kinds.size < 2 : o.close === ")" ? !o.parts : false;
  let doubt = false, added = false, mixed = false;
  const shut = () => { const o = open.pop(); if (!sure(o)) doubt = true; added = true; out.push(op(o.close)); };
  const ends = (i) => toks.slice(i).every((x) => x.t === "op" && (x.v === ")" || x.v === "]" || x.v === "}"));
  let bare = false; // a comma outside every bracket
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i], next = toks[i + 1], prev = out[out.length - 1];
    if (tk.t === "id" && /^[A-Z]/.test(tk.v) && next && next.t === "op" && next.v === "(" && prev && prev.t === "op") {
      // A component is never an argument of an action, nor directly of another one like it: that one was not closed.
      if (prev.v === ",") {
        out.pop();
        while (open.length && open[open.length - 1].call && (open[open.length - 1].call === tk.v || /^[a-z]/.test(open[open.length - 1].call))) shut();
        out.push(prev);
      } else if (prev.v === ")") out.push(op(","));
    }
    const top = open[open.length - 1], before = out[out.length - 1];
    if (top && before.t === "op" && (before.v === "," || before.v === "[" || before.v === "(")) {
      top.kinds.add(kindOf(tk));
      if (tk.t === "id" && /^[A-Z]/.test(tk.v)) top.parts = true;
    }
    if (tk.t === "op" && CLOSER[tk.v]) open.push({ kinds: new Set(), parts: false, close: CLOSER[tk.v], call: tk.v === "(" && prev && prev.t === "id" ? prev.v : "" });
    else if (tk.t === "op" && (tk.v === ")" || tk.v === "]" || tk.v === "}")) {
      if (!open.some((o) => o.close === tk.v)) {
        if (open.length || i < toks.length - 1) return null;
        if (!bare) break; // one too many at the end
        const lost = LISTS.find((c) => c.toLowerCase() === name.toLowerCase());
        if (!lost) return null;
        out.unshift({ t: "id", v: lost }, op("("));
      }
      if (open.length && open[open.length - 1].close !== tk.v && !ends(i)) return null;
      while (open.length && open[open.length - 1].close !== tk.v) shut();
      const o = open.pop();
      if (o && !sure(o) && o.close === "]" && ends(i)) mixed = true; // its own bracket may have been the lost one
    } else if (tk.t === "op" && tk.v === "," && !open.length) bare = true;
    out.push(tk);
  }
  while (open.length) shut();
  if (doubt || (added && mixed)) return null;
  out.push({ t: "eof", v: "" });
  try {
    const ast = parseTokens(out);
    walkAst(ast, (n) => { if (n.k === "call" && overfull(n)) doubt = true; });
    return doubt ? null : ast;
  } catch (e) { return null; }
}
// An action or helper holding what was meant for the component around it: `Metric("Sales", money(48210, "+12%")`.
const SINGLE = ["reply", "copy", "open", "compact", "pct", "upper", "lower", "str", "num", "floor", "ceil", "abs", "len"];
function overfull(n) {
  if (SINGLE.indexOf(n.name) >= 0) return n.args.length > 1;
  const cur = n.args[1];
  return n.name === "money" && (n.args.length > 2 || (!!cur && cur.k === "lit" && (cur.v === null || /\d/.test(String(cur.v)))));
}

const STMT = /^(\$|@)?([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*([\s\S]+)$/;
const STARTS = /^\s*[$@]?[A-Za-z_][A-Za-z0-9_]*\s*=(?!=)/;
const MAX_RETRIES = 40;

// Reads a program into its statements and the parts that could not be read, as { line, name, text }.
// A bracket or quote left open would swallow every line after it: when a statement can't be read,
// reading goes on at the next line that starts one. While it streams the last line is not finished.
// Comments (`//` or `#` at the start of a line) are cut before they can open a quote or a bracket.
function readStatements(code, streaming) {
  const stmts = [], broken = [];
  const src = String(code || "");
  if (src.length > MAX_CODE) return { stmts, broken };
  const lines = src.split("\n");
  // Past a few broken statements any line that starts one ends the one before: reading stays linear.
  let retries = 0, i = 0;
  while (i < lines.length) {
    let end = i, st = depthOf(lines[i], { d: 0, q: null });
    while ((st.d > 0 || st.q) && end + 1 < lines.length && !(retries > MAX_RETRIES && STARTS.test(lines[end + 1]))) { end++; st = depthOf(lines[end], st); }
    const open = st.d > 0 || !!st.q, last = end === lines.length - 1;
    const text = ((end > i ? lines.slice(i, end).join("\n") + "\n" : "") + lines[end].slice(0, st.end)).trim().replace(/;$/, "").trim();
    if (!text || text.indexOf("//") === 0 || text[0] === "#") { i = end + 1; continue; }
    const m = STMT.exec(text);
    let ast = null;
    if (m) { try { ast = parseExpression(m[3]); } catch (e) { /* unfinished or broken: left out, the rest still renders */ } }
    if (ast) { stmts.push({ state: m[1] === "$", shared: m[1] === "@", name: m[2], ast, complete: !open && !(streaming && last) }); i = end + 1; continue; }
    if (streaming && last) break;
    let next = i + 1;
    if (end > i) { retries++; while (next <= end && !STARTS.test(lines[next])) next++; }
    const own = m ? STMT.exec(lines.slice(i, next).join("\n").trim().replace(/;$/, "")) : null;
    ast = own ? mend(own[2], own[3]) : null;
    if (ast) { stmts.push({ state: own[1] === "$", shared: own[1] === "@", name: own[2], ast, complete: true }); i = next; continue; }
    // Words that are no statement at all are only passed over.
    if (m || /[=(]/.test(lines[i])) broken.push({ line: i + 1, name: m ? m[2] : "", text: lines[i].trim().slice(0, 80) });
    i = next;
  }
  return { stmts, broken };
}
function parseProgram(code, streaming) { return readStatements(code, streaming).stmts; }

// Where a program that starts at `from` ends: the "-->" that closes its comment, not one inside quotes
// (`Text("A --> B")`), or -1.
function closeOf(text, from) {
  const first = text.indexOf("-->", from);
  if (first < 0) return -1;
  if (/(^|\n)[ \t]*$/.test(text.slice(from, first))) return first;
  let st = { d: 0, q: null };
  for (const line of text.slice(from, first).split("\n")) st = depthOf(line, st);
  if (!st.q) return first;
  const own = /\n[ \t]*-->/g;
  own.lastIndex = first;
  const m = own.exec(text), other = text.indexOf("<!--", first);
  return m && (other < 0 || m.index < other) ? m.index + m[0].length - 3 : first;
}

// ---------------------------------------------------------------- evaluation
const ACTIONS = ["set", "reset", "toggle", "reply", "open", "copy", "push", "seq", "toggleIn", "remove"];

// A value's size and depth written out in full: a list named twice counts twice. `seen` keeps what
// each object came to, so measuring stays linear however much is shared.
function weigh(v, seen) {
  if (typeof v === "string") return { n: 1 + (v.length >> 6), d: 0 };
  if (!isTable(v) || (v.action && v.action.k === "call")) return { n: 1, d: 0 };
  const known = seen.get(v);
  if (known) return known;
  let n = 1, d = 0;
  const add = (x) => { const w = weigh(x, seen); n += w.n; if (w.d > d) d = w.d; };
  if (Array.isArray(v)) for (const x of v) add(x); else for (const k of Object.keys(v)) add(v[k]);
  const out = { n: n > MAX_NODES ? Infinity : n, d: d + 1 };
  seen.set(v, out);
  return out;
}
function fits(v, seen) { if (!isTable(v)) return true; const w = weigh(v, seen || new Map()); return w.n <= MAX_NODES && w.d <= MAX_DEPTH; }

function listOf(v) { return Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]; }

const HELPERS = {
  round: (a) => { const d = Math.max(0, Math.min(6, num(a[1]))); const f = Math.pow(10, d); return Math.round(num(a[0]) * f) / f; },
  fixed: (a) => num(a[0]).toFixed(Math.max(0, Math.min(6, num(a[1] === undefined ? 2 : a[1])))),
  floor: (a) => Math.floor(num(a[0])),
  ceil: (a) => Math.ceil(num(a[0])),
  abs: (a) => Math.abs(num(a[0])),
  min: (a) => Math.min(...(a.length === 1 ? listOf(a[0]) : a).map(num)),
  max: (a) => Math.max(...(a.length === 1 ? listOf(a[0]) : a).map(num)),
  sum: (a) => (a.length === 1 ? listOf(a[0]) : a).reduce((s, x) => s + num(isTable(x) && !Array.isArray(x) ? x.value : x), 0),
  avg: (a) => { const l = (a.length === 1 ? listOf(a[0]) : a); return l.length ? l.reduce((s, x) => s + num(x), 0) / l.length : 0; },
  len: (a) => Array.isArray(a[0]) ? a[0].length : str(a[0]).length,
  count: (a) => listOf(a[0]).filter((x) => a.length > 1 ? x == a[1] : !!x).length,
  join: (a) => {
    const items = listOf(a[0]), sep = a[1] === undefined ? ", " : str(a[1]);
    if (items.length * sep.length > MAX_TEXT) return null;
    return items.map(str).join(sep);
  },
  upper: (a) => str(a[0]).toUpperCase(),
  lower: (a) => str(a[0]).toLowerCase(),
  contains: (a) => Array.isArray(a[0]) ? a[0].indexOf(a[1]) >= 0 : str(a[0]).indexOf(str(a[1])) >= 0,
  str: (a) => str(a[0]),
  num: (a) => num(a[0]),
  pct: (a) => fmtNumber(Math.round(num(a[0]) * 10) / 10) + "%",
  money: (a) => {
    const n = num(a[0]); const cur = a[1] === undefined ? "$" : str(a[1]);
    const s = Math.abs(n).toFixed(Math.abs(n) >= 100 || Number.isInteger(n) ? 0 : 2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (n < 0 ? "-" : "") + (cur.length <= 1 ? cur + s : s + " " + cur);
  },
  compact: (a) => {
    const n = num(a[0]), x = Math.abs(n);
    const f = (v, s) => (Math.round(v * 10) / 10) + s;
    return x >= 1e9 ? f(n / 1e9, "B") : x >= 1e6 ? f(n / 1e6, "M") : x >= 1e3 ? f(n / 1e3, "K") : fmtNumber(n);
  },
  plural: (a) => num(a[0]) === 1 ? str(a[1]) : str(a[2] === undefined ? a[1] + "s" : a[2]),
  pick: (a) => isTable(a[0]) ? a[0][str(a[1])] : null,
  keys: (a) => isTable(a[0]) && !Array.isArray(a[0]) ? Object.keys(a[0]) : [],
  filter: (a) => listOf(a[0]).filter((x) => !!x),
  checked: (a) => { const l = listOf(a[0]), m = listOf(a[1]); return l.filter((_, i) => !!m[i]); },
  range: (a) => { const n = Math.max(0, Math.min(200, Math.floor(num(a[0])))); const out = []; for (let i = 0; i < n; i++) out.push(i); return out; },
};

// Arguments that keep their AST so a component can write to state: the bindings ($var) of
// inputs and every action argument.
function overrun(ctx) { ctx.over = true; throw new Error("the program is too large"); }
function evalAst(ast, ctx, stack) {
  if (!ast) return null;
  if (++ctx.steps > MAX_STEPS) overrun(ctx);
  switch (ast.k) {
    case "lit": return ast.v;
    case "state": return ctx.getState(ast.name);
    case "shared": return ctx.getShared ? ctx.getShared(ast.name) : (ctx.getState ? ctx.getState(ast.name) : null);
    case "ref": { const v = ctx.resolve(ast.name, stack); return v === undefined ? null : v; }
    case "list": return ast.items.map((x) => evalAst(x, ctx, stack));
    case "map": { const o = {}; for (const e of ast.entries) o[e.key] = evalAst(e.value, ctx, stack); return o; }
    case "get": {
      const x = evalAst(ast.x, ctx, stack), key = evalAst(ast.key, ctx, stack);
      if (Array.isArray(x)) return x[Math.floor(num(key)) < 0 ? x.length + Math.floor(num(key)) : Math.floor(num(key))];
      if (isTable(x)) return x[str(key)];
      return null;
    }
    case "not": return !evalAst(ast.x, ctx, stack);
    case "neg": return -num(evalAst(ast.x, ctx, stack));
    case "?:": return evalAst(ast.c, ctx, stack) ? evalAst(ast.a, ctx, stack) : evalAst(ast.b, ctx, stack);
    case "bin": {
      if (ast.op === "&&") { const l = evalAst(ast.l, ctx, stack); return l ? evalAst(ast.r, ctx, stack) : l; }
      if (ast.op === "||") { const l = evalAst(ast.l, ctx, stack); return l ? l : evalAst(ast.r, ctx, stack); }
      const l = evalAst(ast.l, ctx, stack), r = evalAst(ast.r, ctx, stack);
      switch (ast.op) {
        case "+": {
          if (typeof l !== "string" && typeof r !== "string") return num(l) + num(r);
          if (!fits(l) || !fits(r)) overrun(ctx);
          const s = str(l) + str(r);
          if (s.length > MAX_TEXT) overrun(ctx);
          return s;
        }
        case "-": return num(l) - num(r);
        case "*": return num(l) * num(r);
        case "/": { const d = num(r); return d === 0 ? 0 : num(l) / d; }
        case "%": { const d = num(r); return d === 0 ? 0 : num(l) % d; }
        case "==": return l == r;
        case "!=": return l != r;
        case "<": return l < r;
        case ">": return l > r;
        case "<=": return l <= r;
        case ">=": return l >= r;
      }
      return null;
    }
    case "call": {
      if (ACTIONS.indexOf(ast.name) >= 0) return { action: ast };
      const h = HELPERS[ast.name];
      if (h && ast.name[0] === ast.name[0].toLowerCase()) {
        try {
          const args = ast.args.map((x) => evalAst(x, ctx, stack));
          if (!args.every((x) => fits(x))) overrun(ctx);
          return h(args);
        } catch (e) { return null; }
      }
      const args = ast.args.map((x) => {
        if (x && x.k === "state") return { bind: x.name, scope: "block", value: ctx.getState(x.name) };
        if (x && x.k === "shared") return { bind: "@" + x.name, scope: "session", value: ctx.getShared ? ctx.getShared(x.name) : (ctx.getState ? ctx.getState(x.name) : null) };
        return evalAst(x, ctx, stack);
      });
      return { comp: ast.name, args };
    }
  }
  return null;
}

// An argument written as `$var` reaches a component as `{ bind, scope: "block", value }` and one
// written as `@var` as `{ bind: "@var", scope: "session", value }`; elsewhere it is a value.
// `bindingOf` keeps the historical contract (the name to hand to `h.setVar` / `h.setShared`
// routing): "@nombre" for session state, "nombre" for block state. `bindingScopeOf` and
// `bindingNameOf` (name without sigil) are there for components that need the distinction.
function unbind(v) { return isTable(v) && typeof v.bind === "string" ? v.value : v; }
function bindingOf(v) { return isTable(v) && typeof v.bind === "string" ? v.bind : null; }
function bindingScopeOf(v) {
  if (!isTable(v) || typeof v.bind !== "string") return null;
  if (v.scope === "session" || v.scope === "block") return v.scope;
  return v.bind[0] === "@" ? "session" : "block";
}
function bindingNameOf(v) { const b = bindingOf(v); return b ? b.replace(/^[@$]/, "") : null; }

// Walk an AST tree (plain data, no cycles in parser output).
function walkAst(node, fn) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { for (const x of node) walkAst(x, fn); return; }
  fn(node);
  for (const k of Object.keys(node)) walkAst(node[k], fn);
}

// The stable card id: Card("…", …, {id: "viaje"}) — a literal `id` in a direct map argument of a
// Card/Surface call. Read statically, so block identity can be decided before anything renders.
function findCardId(node) {
  let found = null;
  walkAst(node, (n) => {
    if (found || n.k !== "call" || (n.name !== "Card" && n.name !== "Surface") || !Array.isArray(n.args)) return;
    for (let i = n.args.length - 1; i >= 0; i--) {
      const a = n.args[i];
      if (!a || a.k !== "map") continue;
      const e = a.entries.find((x) => x.key === "id");
      if (e && e.value && e.value.k === "lit" && e.value.v !== null && e.value.v !== undefined && String(e.value.v) !== "") { found = String(e.value.v); return; }
    }
  });
  return found;
}
function cardIdOf(stmts) {
  for (const s of stmts || []) { const id = findCardId(s && s.ast); if (id) return id; }
  return null;
}
function stableCardId(code) {
  try { return cardIdOf(parseProgram(code)); } catch (e) { return null; }
}

// Fallback session store for callers that evaluate without init's shared API: keyed by the
// block's sessionId ("local" when there is none), plain data only. init.js passes its own API
// (persisted in the Store); this keeps direct evaluateProgram calls working the same way.
const fallbackShared = new Map();
function fallbackSharedFor(block) {
  const key = block && block.sessionId ? String(block.sessionId) : "local";
  let bag = fallbackShared.get(key);
  if (!bag) {
    bag = { vars: {}, initials: {} };
    fallbackShared.set(key, bag);
    while (fallbackShared.size > 160) fallbackShared.delete(fallbackShared.keys().next().value);
  }
  return bag;
}

function evaluateProgram(stmts, block, shared) {
  const asts = {};
  for (const s of stmts) if (!s.state && !s.shared) asts[s.name] = s.ast;
  // Which @names this program uses (for setVar routing) and declares (for bare reset()).
  // Plain data on the block — never functions or contexts (see the note at the end).
  if (block && typeof block === "object") {
    if (!block.sharedNames || typeof block.sharedNames !== "object") block.sharedNames = {};
    if (!block.sharedDecls || typeof block.sharedDecls !== "object") block.sharedDecls = {};
  }
  if (block && block.scanned !== stmts) {
    for (const s of stmts) {
      walkAst(s && s.ast, (n) => { if (n.k === "shared" && n.name) block.sharedNames[n.name] = true; });
      if (s.shared) block.sharedDecls[s.name] = true;
    }
    block.scanned = stmts;
  }
  const hasOwn = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
  const hasApi = !!(shared && typeof shared.get === "function");
  const getShared = (name) => {
    if (hasApi) {
      const v = shared.get(name);
      if (v !== undefined) return v;
      if (block && block.vars && hasOwn(block.vars, "@" + name)) return block.vars["@" + name];
      return null;
    }
    if (block && block.sharedVars && hasOwn(block.sharedVars, name)) return block.sharedVars[name];
    if (block && block.vars && hasOwn(block.vars, "@" + name)) return block.vars["@" + name];
    const bag = fallbackSharedFor(block);
    return hasOwn(bag.vars, name) ? bag.vars[name] : null;
  };
  const hasShared = (name) => {
    if (hasApi) {
      if (typeof shared.has === "function") return !!shared.has(name);
      if (shared.get(name) !== undefined) return true;
      return !!(block && block.vars && hasOwn(block.vars, "@" + name));
    }
    if (block && block.sharedVars && hasOwn(block.sharedVars, name)) return true;
    if (block && block.vars && hasOwn(block.vars, "@" + name)) return true;
    return hasOwn(fallbackSharedFor(block).vars, name);
  };
  const setShared = (name, value) => {
    if (hasApi) { if (typeof shared.set === "function") shared.set(name, value); return; }
    if (block && typeof block === "object") {
      if (!block.sharedVars || typeof block.sharedVars !== "object") block.sharedVars = {};
      block.sharedVars[name] = value;
    }
    fallbackSharedFor(block).vars[name] = value;
  };
  const setSharedInitial = (name, value) => {
    if (hasApi) { if (typeof shared.setInitial === "function") shared.setInitial(name, value); return; }
    if (block && typeof block === "object") {
      if (!block.sharedInitials || typeof block.sharedInitials !== "object") block.sharedInitials = {};
      if (!hasOwn(block.sharedInitials, name)) block.sharedInitials[name] = value;
    }
    const bag = fallbackSharedFor(block);
    if (!hasOwn(bag.initials, name)) bag.initials[name] = value;
  };
  const getSharedInitial = (name) => {
    if (hasApi && typeof shared.getInitial === "function") return shared.getInitial(name);
    if (block && block.sharedInitials && hasOwn(block.sharedInitials, name)) return block.sharedInitials[name];
    const bag = fallbackSharedFor(block);
    return hasOwn(bag.initials, name) ? bag.initials[name] : undefined;
  };
  const cache = new Map();
  const sizes = new Map();
  const ctx = {
    steps: 0,
    over: false,
    getState: (name) => {
      const v = block.vars[name] !== undefined ? block.vars[name] : block.initials[name];
      return v === undefined ? null : v;
    },
    getShared,
    setShared,
    hasShared,
    getSharedInitial,
    resolve: null,
  };
  ctx.resolve = (name, stack) => {
    if (cache.has(name)) return cache.get(name);
    const ast = asts[name];
    if (!ast) return undefined;
    if (stack && stack.indexOf(name) >= 0) return undefined; // a cycle: left out
    if (stack && stack.length >= MAX_REFS) { ctx.over = true; return undefined; }
    let v;
    try { v = evalAst(ast, ctx, (stack || []).concat(name)); } catch (e) { v = undefined; }
    if (!fits(v, sizes)) { ctx.over = true; v = undefined; }
    cache.set(name, v);
    return v;
  };
  // Declarations in program order: $state as before, @shared the same way but in the session
  // store. The first card to declare a shared name wins: later cards keep the session value
  // (and its initial) instead of overwriting it with their own declaration.
  for (const s of stmts) {
    if (s.shared) {
      if (!s.complete) continue;
      if (!hasShared(s.name)) {
        try {
          const v = evalAst(s.ast, ctx, []);
          if (!fits(v, sizes)) { ctx.over = true; continue; }
          setShared(s.name, v);
          setSharedInitial(s.name, v);
        } catch (e) { }
      } else if (getSharedInitial(s.name) === undefined) {
        setSharedInitial(s.name, getShared(s.name));
      }
      continue;
    }
    if (!s.state) continue;
    if (block.initials[s.name] === undefined && s.complete) {
      try { const v = evalAst(s.ast, ctx, []); if (fits(v, sizes)) block.initials[s.name] = v; else ctx.over = true; } catch (e) { }
    }
    if (block.vars[s.name] === undefined && block.initials[s.name] !== undefined) block.vars[s.name] = block.initials[s.name];
  }
  const env = {};
  for (const name of Object.keys(asts)) { const v = ctx.resolve(name, []); if (v !== undefined) env[name] = v; }
  ctx.steps = 0; // an action evaluated later starts with a full allowance
  // ctx is NOT stored on the block: ctx.resolve closes over ctx itself, and assigning that cycle
  // onto block makes the host refuse the render ("Object assignment result contains a circular value").
  return { env, ctx, over: ctx.over };
}

module.exports = {
  isTable, str, num, fmtNumber, listOf, unbind, bindingOf, bindingScopeOf, bindingNameOf,
  tokenize, parseExpression, parseProgram, readStatements, closeOf, evalAst, evaluateProgram, ACTIONS, HELPERS,
  walkAst, cardIdOf, stableCardId, fits, MAX_CODE,
};
