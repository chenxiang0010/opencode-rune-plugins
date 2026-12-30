// A card in plain Markdown: what the copy button hands over, readable in an email, a document or a phone.
// It takes the evaluated `root` of a program, so the values are the ones on screen.
const L = require("./lang");
const { pairsOf, seriesOf, isTone } = require("./components");
const { isTable, str, listOf, unbind } = L;

const line = (v) => { v = unbind(v); return (isTable(v) && v.comp ? inline(v) : str(v)).replace(/\s*\r?\n\s*/g, " ").trim(); };
const cell = (v) => line(v).replace(/\|/g, "\\|");
const isMap = (v) => isTable(v) && !Array.isArray(v) && !v.comp && !v.action;
const isKids = (v) => Array.isArray(v) || (isTable(v) && !!v.comp);
const words = (...parts) => parts.map(line).filter(Boolean).join(" · ");
const bullets = (list) => list.filter(Boolean).map((x) => "- " + x).join("\n");
const fence = (code, lang) => { let f = "```"; while (code.indexOf(f) >= 0) f += "`"; return f + (lang || "") + "\n" + code + "\n" + f; };
const bold = (s) => (s ? "**" + s + "**" : "");
function table(head, rows) {
  const n = Math.max(head.length, ...rows.map((r) => r.length), 1);
  const row = (r) => "| " + Array.from({ length: n }, (_, i) => cell(r[i])).join(" | ") + " |";
  return [row(head), "|" + " --- |".repeat(n)].concat(rows.map(row)).join("\n");
}
// What a component inside a cell or a line reads as.
function inline(c) {
  const a = c.args.map(unbind);
  if (c.comp === "Rich") return listOf(a[0]).map((s) => { const v = unbind(s); return Array.isArray(v) ? str(v[0]) : isMap(v) ? str(v.text || v.label) : str(v); }).join("");
  if (/^(Progress|Meter|Ring|Gauge)$/.test(c.comp)) {
    const numeric = typeof a[0] === "number", label = numeric ? "" : a[0];
    const val = numeric ? a[1] : a[2];
    const pct = L.fmtNumber(numeric ? a[0] : L.num(a[1])) + "%", shown = val !== undefined && val !== null && !isTone(val) ? line(val) : pct;
    return label ? line(label) + ": " + shown : shown;
  }
  return isKids(a[0]) ? "" : str(a[0]);
}
// X("Title", …) or X(…): the leading title of a component and what is left.
function titled(args) {
  const a = args.map(unbind);
  return typeof a[0] === "string" && a.length > 1 ? { title: a[0], rest: a.slice(1) } : { title: "", rest: a };
}
const withTitle = (title, body) => [bold(line(title)), body].filter(Boolean).join("\n\n");
const link = (label, url) => (/^https?:\/\//i.test(url) ? "[" + (label || url).replace(/[[\]]/g, "\\$&") + "](" + url.replace(/[()\s]/g, encodeURIComponent).replace(/\(/g, "%28").replace(/\)/g, "%29") + ")" : words(label, url !== label ? url : ""));
const optionOf = (x) => { const v = unbind(x); return isTable(v) && v.comp ? words(v.args[0], v.args[1]) : Array.isArray(v) ? words(v[0], v[1]) : isMap(v) ? words(v.label || v.title || v.name, v.description) : line(v); };
function pairs(data, share) {
  const list = pairsOf(data), total = list.reduce((s, p) => s + Math.max(0, p.value), 0);
  return bullets(list.map((p) => p.label + ": " + (p.raw !== undefined && p.raw !== null ? line(p.raw) : L.fmtNumber(p.value)) + (share && total > 0 ? " (" + Math.round(p.value / total * 100) + "%)" : "")));
}
function chart(args) {
  const { title, rest } = titled(args), d = seriesOf(rest);
  if (!d.series.length) return "";
  return withTitle(title, table([""].concat(d.series.map((s, i) => s.name || (d.series.length > 1 ? String(i + 1) : ""))), d.labels.map((l, i) => [l].concat(d.series.map((s) => (s.values[i] === undefined ? "" : L.fmtNumber(s.values[i])))))));
}
const rowsOf = (list) => listOf(list).map((r) => { const v = unbind(r); return Array.isArray(v) ? v : isMap(v) ? Object.values(v) : [v]; });

const M = {
  Metric: (a) => bullets([metric(a)]),
  Metrics: (a) => { const list = listOf(a[0]).map(unbind); return list.every((v) => isTable(v) && (v.comp === "Metric" || v.comp === "Stat")) ? bullets(list.map((v) => metric(v.args))) : kids(list); },
  Text: (a) => str(a[0]), Title: (a) => "## " + line(a[0]), Heading: (a) => "### " + line(a[0]), Caption: (a) => str(a[0]), Markdown: (a) => str(a[0]),
  Code: (a) => fence(str(a[0]), str(a[1])),
  Quote: (a) => str(a[0]).split("\n").map((l) => "> " + l).join("\n") + (a[1] ? "\n>\n> — " + line(a[1]) : ""),
  Notice: (a) => [bold(line(a[0])), str(a[1])].filter(Boolean).join("\n\n"),
  Tags: (a) => listOf(a[0]).map(line).join(", "),
  KeyValue: (a) => bullets(listOf(a[0]).map(unbind).map((v) => (Array.isArray(v) ? bold(line(v[0])) + ": " + line(v[1]) : isMap(v) ? bold(line(v.label || v.key || v.name)) + ": " + line(v.value) : line(v)))),
  Comparison: (a) => pairs(a[0]),
  List: (a) => { const { title, rest } = titled(a); return withTitle(title, bullets(listOf(rest[0]).map(unbind).map((v) => (isTable(v) && v.comp ? words(...v.args.slice(0, 3)) : line(v))))); },
  Item: (a) => bullets([words(...a.slice(0, 3))]),
  Timeline: (a) => bullets(listOf(a[0]).map(unbind).map((v) => (isTable(v) && v.comp ? words(...v.args.slice(0, 3)) : Array.isArray(v) ? words(...v.slice(0, 3)) : line(v)))),
  Steps: (a) => listOf(a[0]).map((x, i) => (i + 1) + ". " + optionOf(x) + (typeof a[1] === "number" && i < a[1] ? " ✓" : "")).join("\n"),
  Progress: (a) => bullets([inline({ comp: "Progress", args: a })]),
  BarList: (a) => { const { title, rest } = titled(a); return withTitle(title, pairs(rest[0])); },
  ShareBar: (a) => pairs(a[0], true),
  DonutChart: (a) => { const { title, rest } = titled(a); return typeof rest[0] === "number" ? M.Progress(a) : withTitle(title, pairs(rest[0], true)); },
  FunnelChart: (a) => { const { title, rest } = titled(a); return withTitle(title, pairs(rest[0])); },
  Sparkline: (a) => listOf(a[0]).map(line).join(", "),
  LineChart: chart,
  ScatterChart: (a) => { const { title, rest } = titled(a); return withTitle(title, listOf(rest[0]).map(unbind).map((s, i) => { const v = isTable(s) && s.comp ? s.args.map(unbind) : Array.isArray(s) && typeof s[0] === "string" ? s : ["", [s]]; return bullets([(line(v[0]) || String(i + 1)) + ": " + listOf(v[1]).map((p) => "(" + listOf(unbind(p)).map(line).join(", ") + ")").join(" ")]); }).join("\n")); },
  Heatmap: (a) => { const { title, rest } = titled(a); return rest.length >= 3 ? withTitle(title, table([""].concat(listOf(rest[1])), listOf(rest[2]).map((r, i) => [listOf(rest[0])[i]].concat(listOf(unbind(r)))))) : ""; },
  DataTable: (a) => { const { title, rest } = titled(a); return withTitle(title, M.Table(rest)); },
  Table: (a) => {
    const args = a.filter((v, i) => !(i > 0 && isMap(v))), opts = a.slice(1).find(isMap) || {};
    const split = Array.isArray(args[1]);
    const head = split ? listOf(args[0]) : rowsOf(args[0])[0] || [];
    const rows = split ? listOf(args[1]).map(unbind).map((r) => (Array.isArray(r) ? r : isMap(r) ? head.map((k) => r[str(unbind(k))]) : [r])) : rowsOf(args[0]).slice(1);
    return table(head, rows) + (opts.caption ? "\n\n" + line(opts.caption) : "");
  },
  Sources: (a) => { const { title, rest } = titled(a); return withTitle(title, bullets(listOf(rest[0]).map(unbind).map((v) => { const r = isTable(v) && v.comp ? v.args.map(unbind) : Array.isArray(v) ? v : isMap(v) ? [v.title || v.label || v.name, v.url || v.href, v.excerpt || v.description] : [v, v]; const url = str(r[1] || r[0]); return link(line(r[0]), url) + (r[2] ? " — " + line(r[2]) : ""); }))); },
  Link: (a) => link(line(a[0]), str(a[1] || a[0])),
  Image: (a) => { const cap = line(a[1]), src = str(a[0]); return /^data:/i.test(src) ? (cap ? "[" + cap + "]" : "") : "!" + link(cap || "image", src); },
  Video: (a) => { const cap = line(a[1]); return /^data:/i.test(str(a[0])) ? cap : link(cap || "video", str(a[0])); },
  Gallery: (a) => { const { rest } = titled(a); return bullets(listOf(rest[0]).map(unbind).map((v) => (Array.isArray(v) ? link(line(v[1]), str(v[0])) : link("", str(v))))); },
  Rich: (a) => listOf(a.length === 1 ? a[0] : a).map(unbind).map((v) => { const s = Array.isArray(v) ? v.map(unbind) : isMap(v) ? [v.text || v.label || "", v.href || v.url || v.style || ""] : [v]; const url = s.slice(1).map(str).find((x) => /^https?:/i.test(x)); return url ? link(str(s[0]), url) : s.slice(1).some((x) => /^(strong|bold|negrita)$/i.test(str(x))) && str(s[0]).trim() ? str(s[0]).replace(/\S(?:[\s\S]*\S)?/, (m) => bold(m)) : str(s[0]); }).join(""),
  DiffCard: (a) => [bold(line(a[0])), str(a[1]) ? "−\n" + fence(str(a[1])) : "", str(a[2]) ? "+\n" + fence(str(a[2])) : ""].filter(Boolean).join("\n\n"),
  ProductCard: (a) => bullets([words(a[0], a[2], a[3])]),
  Ticker: (a) => bullets([words(a[0], a[1], typeof a[2] === "number" ? (a[2] > 0 ? "+" : "") + L.fmtNumber(a[2]) + "%" : a[2])]),
  Weather: (a) => [bold(words(a[0], typeof a[1] === "number" ? L.fmtNumber(a[1]) + "°" : a[1], a[2])), bullets(listOf(a[3]).map(unbind).map((v) => (Array.isArray(v) ? words(...v) : isMap(v) ? words(...Object.values(v)) : line(v))))].filter(Boolean).join("\n\n"),
  Kanban: (a) => { const { title, rest } = titled(a); const live = listOf(rest[1]).length ? rest[1] : rest[0]; return withTitle(title, listOf(live).map(unbind).map((c) => { const v = Array.isArray(c) ? c : isMap(c) ? [c.title || c.label || c.name, c.cards || c.items] : [c, []]; return bold(line(v[0])) + "\n" + bullets(listOf(v[1]).map(optionOf)); }).join("\n\n")); },
  Choice: (a) => { const { title, rest } = titled(a); return withTitle(title, bullets(listOf(rest[0]).map(optionOf))); },
  Suggestions: () => "", Actions: () => "", Button: () => "", Submit: () => "", Divider: () => "---", Spacer: () => "", Series: () => "",
  Badge: (a) => line(a[0]), Status: (a) => line(a[0]),
  Input: (a, raw) => { const secret = a.some((v) => isMap(v) && String(v.type).toLowerCase() === "password"); return field(a[0], secret ? "" : raw[1]); },
  Select: (a, raw) => field(a[0], raw.find((v) => L.bindingOf(v))),
  Checklist: (a) => { const { title, rest } = titled(a), on = listOf(rest[1]); return withTitle(title, listOf(rest[0]).map((x, i) => "- [" + (on[i] ? "x" : " ") + "] " + optionOf(x)).join("\n")); },
  Tabs: (a) => listOf(a[0]).map((name, i) => withTitle(name, one(listOf(a[1])[i]))).filter(Boolean).join("\n\n"),
  Accordion: (a) => listOf(a[0]).map(unbind).map((v) => (isTable(v) && v.comp ? withTitle(v.args[0], one(v.args[1])) : line(v))).join("\n\n"),
  Wizard: (a) => { const { title, rest } = titled(a); return withTitle(title, listOf(rest[0]).map(unbind).map((v) => (isTable(v) && v.comp ? withTitle(v.args[0], one(v.args[1])) : line(v))).join("\n\n")); },
};
const SAME = { Stat: "Metric", Stats: "Metrics", Callout: "Notice", Alert: "Notice", Chips: "Tags", Facts: "KeyValue", Meter: "Progress", Ring: "Progress", Gauge: "Progress", Donut: "DonutChart", PieChart: "DonutChart", BarChart: "LineChart", ColumnChart: "LineChart", AreaChart: "LineChart", StackedBarChart: "LineChart", DataTable: "Table", Event: "Item", Step: "Item", Options: "Choice", OptionList: "Choice", FollowUps: "Suggestions", TextField: "Input", TextArea: "Input", Segmented: "Select", Radio: "Select", RadioGroup: "Select", MultiSelect: "Select", Slider: "Select", Stepper: "Select", Toggle: "Select", Switch: "Select", Checkbox: "Select", Board: "Kanban", Carousel: "Gallery" };
function field(label, bound) {
  const v = unbind(bound), name = Array.isArray(unbind(label)) ? "" : line(label);
  const shown = v === undefined || v === null || v === "" ? "" : (v === true ? "✓" : v === false ? "✗" : line(v));
  return bullets([name ? name + (shown ? ": " + shown : "") : shown]);
}
function metric(args) {
  const a = args.map(unbind), delta = a[2];
  const change = typeof delta === "number" ? (delta > 0 ? "+" : "") + L.fmtNumber(delta) + "%" : Array.isArray(delta) || isMap(delta) ? "" : line(delta);
  return bold(line(a[0])) + ": " + line(a[1]) + (change ? " (" + change + ")" : "") + (typeof a[3] === "string" && a[3] ? " — " + line(a[3]) : "");
}
function kids(list) { return listOf(unbind(list)).map(one).filter(Boolean).join("\n\n"); }
function one(v) {
  v = unbind(v);
  if (v === undefined || v === null || v === false || v === "") return "";
  if (Array.isArray(v)) return kids(v);
  if (!isTable(v)) return str(v);
  if (!v.comp) return "";
  const fn = M[v.comp] || M[SAME[v.comp]], a = v.args.map(unbind);
  if (fn) { try { return fn(a, v.args); } catch (e) { return ""; } }
  // Anything that only holds others: its title, then what it holds.
  const text = a.filter((x) => typeof x === "string" && x).slice(0, 2), held = a.filter(isKids);
  if (!held.length) return text.map(line).join(" · ");
  return withTitle(text.map(line).join(" · "), held.map(one).filter(Boolean).join("\n\n"));
}
exports.toMarkdown = (root) => {
  if (!root || !root.comp) return "";
  if (root.comp !== "Card" && root.comp !== "Surface") return one(root).trim();
  const a = root.args.map(unbind), text = [];
  let i = 0;
  while (i < a.length && !isKids(a[i]) && !isMap(a[i])) { text.push(typeof a[i] === "string" ? a[i] : ""); i++; }
  return [text[0] ? "### " + line(text[0]) : "", line(text[1] || "")].concat(a.filter(isKids).map(one)).filter(Boolean).join("\n\n").trim();
};
