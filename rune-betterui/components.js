// The catalog: each component name maps to a builder that returns native ui.* nodes.
// `h` is the render context the plugin hands over (ui, colors, images, state and actions).

const L = require("./lang");
const charts = require("./charts");
const { P, THEMES, withTheme, alpha } = require("./palette");
const { isTable, str, num, listOf, unbind, bindingOf } = L;

// ---------------------------------------------------------------- styles (frozen once)
const S = Object.freeze({
  title: Object.freeze({ size: 20, weight: "semibold", color: "text-strong", lineHeight: 26, wrap: true }),
  heading: Object.freeze({ size: 13, weight: "semibold", color: "text-strong", wrap: true }),
  subtitle: Object.freeze({ size: 13, color: "text-weak", lineHeight: 18, wrap: true }),
  body: Object.freeze({ size: 13.5, color: "text-base", lineHeight: 20, wrap: true }),
  strong: Object.freeze({ size: 13.5, weight: "medium", color: "text-strong", lineHeight: 20, wrap: true }),
  muted: Object.freeze({ size: 12, color: "text-weak", lineHeight: 16, wrap: true }),
  caption: Object.freeze({ size: 11.5, color: "text-weak", lineHeight: 15, wrap: true }),
  eyebrow: Object.freeze({ size: 11, weight: "semibold", color: "text-weak", tracking: 0.6 }),
  label: Object.freeze({ size: 12, weight: "medium", color: "text-base" }),
  axis: Object.freeze({ size: 10.5, color: "text-weak", tabular: true, mono: true, noWrap: true }),
  big: Object.freeze({ size: 26, weight: "semibold", color: "text-strong", tabular: true, mono: true, lineHeight: 30 }),
  // Apple scale (SPEC-apple): verdict, metric figure, notes/sources and domain.
  verdictTitle: Object.freeze({ size: 16, weight: "semibold", color: "text-strong", wrap: true }),
  verdictBody: Object.freeze({ size: 13.5, color: "text-base", lineHeight: 20, wrap: true }),
});

// Tones: what a model may write → the host's semantic tokens. `fg` fills and draws, `ink` is for words.
const TONE_ALIAS = {
  success: "success", done: "success", ok: "success", pass: "success", good: "success", positive: "success", green: "success", live: "success", complete: "success", completed: "success",
  warning: "warning", warn: "warning", pending: "warning", review: "warning", hold: "warning", amber: "warning", yellow: "warning", draft: "warning", todo: "warning", caution: "warning",
  danger: "danger", error: "danger", fail: "danger", failed: "danger", risk: "danger", blocked: "danger", bad: "danger", negative: "danger", red: "danger", critical: "danger",
  info: "info", note: "info", neutral: "neutral", default: "neutral", muted: "neutral", gray: "neutral", grey: "neutral",
  accent: "accent", primary: "accent", brand: "accent", highlight: "accent", recommended: "accent", new: "accent",
};
const TONES = {};
for (const [k, fg, bg, icon] of [["success", "success", "successSoft", "circle-check"], ["warning", "warning", "warningSoft", "warning"],
  ["danger", "danger", "dangerSoft", "circle-exclamation"], ["info", "info", "infoSoft", "info"], ["accent", "primary", "primarySoft", "info"]]) {
  Object.defineProperty(TONES, k, { enumerable: true, get: () => ({ fg: P[fg], ink: P[fg + "Ink"], bg: P[bg], icon }) });
}
Object.defineProperty(TONES, "neutral", { enumerable: true, get: () => ({ fg: "text-weak", ink: "text-weak", bg: P.tile, icon: "info" }) });
function toneOf(v, fallback) { return TONES[TONE_ALIAS[str(v).toLowerCase()] || fallback || "neutral"]; }
function isTone(v) { return typeof v === "string" && TONE_ALIAS[v.toLowerCase()] !== undefined; }

// Series colors, in order: the accent, then the app's avatar hues.
const SERIES = { get length() { return P.series.length; } };
for (let i = 0; i < 9; i++) Object.defineProperty(SERIES, i, { get: () => P.series[i % P.series.length] });
const AVATARS = { get length() { return P.avatars.length; } };
for (let i = 0; i < 8; i++) Object.defineProperty(AVATARS, i, { get: () => P.avatars[i % P.avatars.length] });
const MAX_TABLE_ROWS = 200;

// Official icon names only (OpenCode Desktop's theme icons). Anything else falls back to none.
const ICONS = new Set(("align-right appearance archive arrow-down-to-line arrow-left arrow-right arrow-up arrow-up-right brain branch bullet-list check " +
  "check-small checklist chevron-down chevron-left chevron-right circle-ban-sign circle-check circle-check-bold circle-exclamation circle-x circle-xmark " +
  "close cloud-upload code code-lines comment console copy cube dash dot-grid download edit enter expand extensions eye file-document file-tree " +
  "flask folder fork github glasses globe graduation-cap grid-plus help info keyboard link lock magnifying-glass mcp menu minus models monitor " +
  "notifications open-file outline-brain outline-browser-annotate outline-code-brackets outline-globe outline-photo outline-quote outline-sliders " +
  "outline-share outline-text outline-trash outline-video outline-wave-audio pencil-line photo plus prompt providers refresh reset review server " +
  "settings-gear share shield sidebar sliders speech-bubble square-arrow-top-right status stop task terminal text-wrap trash warning waveform " +
  "window-analytics workspace").split(" "));
const ICON_ALIAS = {
  check: "circle-check", done: "circle-check", ok: "circle-check", error: "circle-exclamation", alert: "warning", search: "magnifying-glass",
  settings: "settings-gear", gear: "settings-gear", chart: "window-analytics", analytics: "window-analytics", stats: "window-analytics",
  image: "photo", picture: "photo", video: "outline-video", audio: "outline-wave-audio", music: "outline-wave-audio", doc: "file-document",
  document: "file-document", file: "file-document", chat: "speech-bubble", message: "speech-bubble", idea: "outline-brain", ai: "outline-brain",
  user: "glasses", people: "glasses", money: "dash", web: "globe", url: "link", external: "square-arrow-top-right", delete: "trash", add: "plus",
  security: "shield", secure: "shield", time: "status", clock: "status", calendar: "checklist", list: "bullet-list", tasks: "checklist", todo: "checklist",
  learn: "graduation-cap", test: "flask", lab: "flask", box: "cube", package: "cube", git: "branch", star: "circle-check-bold", lightning: "flask",
  code: "outline-code-brackets", run: "terminal", rocket: "cloud-upload", release: "cloud-upload", ship: "cloud-upload", launch: "cloud-upload",
  bolt: "waveform", perf: "waveform", speed: "waveform", fast: "waveform", bug: "circle-exclamation", heart: "circle-check-bold", home: "workspace", deploy: "cloud-upload", upload: "cloud-upload", edit: "pencil-line", write: "pencil-line",
};
function iconName(v) {
  const n = str(v).trim().toLowerCase();
  if (!n) return null;
  if (ICONS.has(n)) return n;
  return ICON_ALIAS[n] || null;
}

function group(n) { return L.fmtNumber(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
function hash(s) { let h = 0; s = str(s); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }

// Rows of [label, value] from the shapes a model writes: pairs, {label,value} maps or plain items.
function pairsOf(data) {
  if (isTable(data) && !Array.isArray(data)) return Object.keys(data).map((k) => ({ label: k, value: num(data[k]), raw: data[k] }));
  const out = [];
  for (const it of listOf(data)) {
    const v = unbind(it);
    if (Array.isArray(v)) out.push({ label: str(v[0]), value: num(v[1]), raw: v[1], extra: v[2] });
    else if (isTable(v) && !v.comp) out.push({ label: str(v.label !== undefined ? v.label : v.name !== undefined ? v.name : v.x), value: num(v.value !== undefined ? v.value : v.y), raw: v.value, extra: v.color || v.tone || v.note });
    else if (v !== null && v !== undefined && !isTable(v)) out.push({ label: str(v), value: 0, raw: null });
  }
  return out;
}

// { labels, series:[{name, values}] } from: pairs, LineChart(labels, series), {labels, series},
// or rows like [["Mon", 3, 5], ...] with a `names` list.
function seriesOf(a) {
  const d0 = unbind(a[0]), d1 = unbind(a[1]);
  if (isTable(d0) && !Array.isArray(d0) && Array.isArray(d0.series)) return normSeries(listOf(d0.labels).map(str), d0.series, d0);
  if (Array.isArray(d0) && Array.isArray(d1) && d0.every((x) => !Array.isArray(x) && !isTable(x))) {
    if (d1.length && (Array.isArray(d1[0]) || isTable(d1[0]))) return normSeries(d0.map(str), d1, a[2]);
    return normSeries(d0.map(str), [{ name: "", values: d1 }], a[2]);
  }
  const rows = listOf(d0);
  if (rows.length && Array.isArray(rows[0]) && rows[0].length > 2) {
    const names = listOf(unbind(a[1])).map(str);
    const k = rows[0].length - 1;
    const series = [];
    for (let j = 0; j < k; j++) series.push({ name: names[j] || "", values: rows.map((r) => num(r[j + 1])) });
    return { labels: rows.map((r) => str(r[0])), series };
  }
  const p = pairsOf(d0);
  return { labels: p.map((x) => x.label), series: [{ name: "", values: p.map((x) => x.value) }], opts: isTable(d1) && !Array.isArray(d1) ? d1 : {} };
}
function normSeries(labels, list, opts) {
  const series = listOf(list).map((s, i) => {
    const v = unbind(s);
    if (Array.isArray(v)) return typeof v[0] === "string" && Array.isArray(v[1]) ? { name: v[0], values: v[1].map(num) } : { name: "", values: v.map(num) };
    if (isTable(v) && v.comp === "Series") return { name: str(unbind(v.args[0])), values: listOf(unbind(v.args[1])).map(num), color: unbind(v.args[2]) };
    if (isTable(v)) return { name: str(v.name || v.label || ""), values: listOf(v.values || v.data).map(num), color: v.color };
    return { name: "", values: [] };
  });
  return { labels, series, opts: isTable(opts) && !Array.isArray(opts) ? opts : {} };
}

function create(h) {
  const ui = h.ui;
  const t = (k, vars) => h.t(k, vars);
  const text = (v, style, extra) => {
    let props = extra ? Object.assign({}, style, extra) : style;
    // Over a photo the host's quiet greys get lost: same hierarchy, one step lighter.
    if (P.photo && props && (props.color === "text-weak" || props.color === "text-weaker")) props = Object.assign({}, props, { color: P.quiet });
    if (props && (props.noWrap || props.truncate) && props.wrap) {
      const p = Object.assign({}, props);
      delete p.wrap;
      return ui.text(str(v), p);
    }
    return ui.text(str(v), props || {});
  };

  // A child value → nodes. Lists flatten; plain values become body text.
  function node(v, path) {
    v = unbind(v);
    if (v === undefined || v === null || v === false || v === "") return null;
    if (isTable(v) && typeof v.comp === "string") return comp(v, path);
    if (Array.isArray(v)) {
      const kids = kidsOf(v, path);
      return kids.length ? ui.col({ key: path, gap: 10, w: "full" }, kids) : null;
    }
    if (isTable(v)) return null; // an action or a map is not drawn
    return text(v, S.body, { key: path, selectable: true });
  }
  function kidsOf(list, path) {
    const out = [];
    listOf(unbind(list)).forEach((x, i) => { const n = node(x, path + "." + i); if (n) out.push(n); });
    return out;
  }
  function col(key, gap, kids, extra) { return ui.col(Object.assign({ key, gap, w: "full" }, extra || {}), kids); }
  // One surface at most: inside a pane (a {card: true} card, the expand dialog) a component's own box
  // goes away and its content sits straight on the pane, set apart by space and hairlines.
  let inPane = false;
  function shell(props) {
    if (!inPane) return props;
    const p = Object.assign({}, props);
    for (const k of ["radius", "border", "fill", "pad", "px", "py", "clip"]) delete p[k];
    return p;
  }
  // Every ui.image goes through here: what a memo draws has to follow the image's own state.
  function image(props, fallback) {
    if (props.src && h.sawImage) h.sawImage(props.src);
    return fallback === undefined ? ui.image(props) : ui.image(props, fallback);
  }
  // Over Minimal Pond's photo wallpaper every picture sits in a narrow opaque matte of the exact
  // colour below (MEDIA_MATTE, shared with the video player): the window shader leaves the matte
  // untouched and reads it as the frame of content that must stay opaque (minimal-pond/shader.js
  // mp_matte). Without the photo theme the picture keeps its usual bare frame.
  function mediaMatte(key, node, radius) {
    if (!P.photo) return node;
    return ui.frame({ key: key + ".matte", direction: "col", w: "full", px: 6, py: 6, radius: radius + 6, fill: MEDIA_MATTE }, [node]);
  }
  function fade(extra) { return Object.assign({ enter: "fade", exit: "fade" }, extra || {}); }

  // Discreet copy actions (Code / DiffCard / DataTable CSV): same ghost-muted small iconButton
  // as the card row in init.js.
  function copyButton(key, label, payload) {
    return ui.iconButton({ key, icon: "copy", label, help: label, variant: "ghost-muted", size: "small", onPress: () => h.copy(payload) });
  }

  // Split a leading title (and subtitle) off a component's args: X("Title", "Sub", [kids]) or X([kids]).
  function titled(a) {
    let i = 0; const out = { title: null, subtitle: null, rest: a };
    if (typeof a[0] === "string" && a.length > 1) { out.title = a[0]; i = 1; if (typeof a[1] === "string" && a.length > 2) { out.subtitle = a[1]; i = 2; } }
    out.rest = a.slice(i);
    return out;
  }

  // Loose icon, no tile box (Apple flat, SPEC-apple §1/§3): hints at the tone only by its color.
  // badgeNode stays a pill: chips/pills keep their fill (§5), unlike this header/lead icon.
  function iconTile(name, key, tone) {
    const ic = iconName(name);
    if (!ic) return null;
    const tn = tone ? toneOf(tone, "accent") : TONES.accent;
    return ui.icon(ic, { key, size: 18, color: tn.fg });
  }

  function header(title, subtitle, icon, badge, key) {
    const kids = [];
    const tile = icon ? iconTile(icon, key + ".i") : null;
    if (tile) kids.push(tile);
    const words = [text(title, S.title, { key: key + ".t" })];
    if (subtitle) words.push(text(subtitle, S.subtitle, { key: key + ".s" }));
    kids.push(ui.col({ key: key + ".w", gap: 2, grow: 1, shrink: true }, words));
    if (badge) kids.push(badgeNode(badge, null, key + ".b"));
    return ui.row({ key, gap: 12, align: "center", w: "full" }, kids);
  }

  function badgeNode(label, tone, key) {
    const tn = toneOf(tone, isTone(label) ? undefined : "neutral");
    return ui.box({ key, radius: 999, px: 8, h: 20, fill: tn.bg, center: true }, [ui.text(str(label), { size: 11, weight: "medium", color: tn.fg === "text-weak" ? "text-base" : tn.ink, noWrap: true })]);
  }

  function avatar(name, key, size) {
    const s = size || 28;
    const words = str(name).trim().split(/\s+/);
    const letters = ((words[0] || "?")[0] + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase();
    return ui.box({ key, w: s, h: s, radius: s / 2, fill: AVATARS[hash(name) % AVATARS.length], center: true },
      [ui.text(letters, { size: Math.round(s * 0.4), weight: "semibold", color: P.avatarInk })]);
  }

  function bar(pct, key, color, height) {
    const p = Math.max(0, Math.min(100, num(pct)));
    const hh = height || 6;
    const kids = [ui.box({ key: key + ".f", h: hh, radius: hh / 2, fill: color || P.primary, grow: Math.max(p, 0.0001), layout: true })];
    if (p < 100) kids.push(ui.box({ key: key + ".r", h: hh, grow: 100 - p, layout: true }));
    return ui.row({ key, h: hh, radius: hh / 2, fill: P.track, w: "full", clip: hh / 2 }, kids);
  }

  function legend(items, key) {
    return ui.row({ key, gap: 14, wrap: true, w: "full" }, items.map((it, i) => ui.row({ key: key + "." + i, gap: 6, align: "center" }, [
      ui.box({ key: key + ".d" + i, w: 8, h: 8, radius: 4, fill: it.color }),
      text(it.label, S.muted, { key: key + ".l" + i }),
      it.value !== undefined ? text(it.value, { size: 12, weight: "medium", color: "text-base", tabular: true, mono: true }, { key: key + ".v" + i }) : null,
    ].filter(Boolean))));
  }

  // What a chart says, for somebody who can't see it: its title and its values.
  function spoken(title, parts) {
    const s = [title ? str(title) : t("chart")].concat(parts).filter(Boolean).join(". ");
    return s.length > 400 ? s.slice(0, 399) + "…" : s;
  }
  const saidPairs = (items) => items.map((p) => p.label + " " + (typeof p.raw === "string" ? p.raw : L.fmtNumber(p.value))).join(", ");
  const saidSeries = (d) => d.series.map((s) => (s.name ? s.name + ": " : "") + s.values.map((v, i) => ((d.labels[i] || "") + " " + L.fmtNumber(v)).trim()).join(", "));
  const saidTrend = (values) => t("trend") + ": " + values.map((v) => L.fmtNumber(num(v))).join(", ");
  function chartImage(svg, w, hgt, key, label) {
    const id = h.svg(svg);
    if (!id) return ui.box({ key, w: "full", aspect: w / hgt, radius: 8, fill: P.tile });
    return ui.box({ key, w: "full", aspect: w / hgt }, [image({ key: key + ".img", image: id, w: "full", h: "full", fit: "contain", label: label || t("chart") })]);
  }

  function fmtAxis(v) {
    const x = Math.abs(v);
    if (x >= 1e9) return (Math.round(v / 1e8) / 10) + "B";
    if (x >= 1e6) return (Math.round(v / 1e5) / 10) + "M";
    if (x >= 1e3) return (Math.round(v / 100) / 10) + "K";
    return L.fmtNumber(v);
  }

  function xLabels(labels, key, centered) {
    if (!labels.length) return null;
    const every = Math.max(1, Math.ceil(labels.length / 8));
    if (centered) {
      return ui.row({ key, w: "full" }, labels.map((l, i) => text(i % every === 0 ? l : "", S.axis, { key: key + "." + i, grow: 1, w: 0, shrink: true, textAlign: "center", truncate: true })));
    }
    const shown = labels.filter((_, i) => i % every === 0 || i === labels.length - 1);
    return ui.row({ key, w: "full", justify: "between" }, shown.map((l, i) => text(l, S.axis, { key: key + "." + i })));
  }

  // The y axis (top and bottom values) beside the plot, the x labels under it, inset by the axis.
  function plot(r, path, xl, label) {
    const yAxis = ui.col({ key: path + ".y", w: 34, h: "full", justify: "between", align: "end" }, [
      text(fmtAxis(r.hi), S.axis, { key: path + ".y0", textAlign: "end" }),
      text(fmtAxis((r.hi + r.lo) / 2), S.axis, { key: path + ".ym", textAlign: "end" }),
      text(fmtAxis(r.lo), S.axis, { key: path + ".y1", textAlign: "end" }),
    ]);
    return col(path + ".p", 6, [
      ui.row({ key: path + ".pr", gap: 8, w: "full", align: "stretch" }, [yAxis, ui.col({ key: path + ".c", grow: 1, w: 0, shrink: true }, [chartImage(r.svg, r.w, r.h, path + ".svg", label)])]),
      xl ? ui.row({ key: path + ".xr", w: "full", pl: 42 }, [xl]) : null,
    ].filter(Boolean));
  }

  // A requested series color (tone name, palette key or hex) wins over the series palette.
  function seriesPaint(s, i) {
    const fallback = SERIES[i % SERIES.length];
    const req = s.color !== undefined && s.color !== null ? str(unbind(s.color)).trim() : "";
    if (!req) return { token: fallback, color: h.color(fallback) };
    if (req[0] === "#") return { token: req, color: h.color(req) };
    if (typeof P[req] === "string") return { token: P[req], color: h.color(P[req]) };
    if (isTone(req)) {
      const fg = toneOf(req, "accent").fg;
      return { token: fg === "text-weak" ? fallback : fg, color: h.color(fg) };
    }
    return { token: fallback, color: h.color(toneOf(req, "accent").fg) };
  }
  function paintSeries(list) {
    list.forEach((s, i) => { const p = seriesPaint(s, i); s.color = p.color; s.token = p.token; });
  }

  function lineLike(a, path, area) {
    const hasTitle = typeof a[0] === "string" && a.length > 1;
    const data = hasTitle ? a.slice(1) : a;
    const d = seriesOf(data);
    if (!d.series.length || !d.series[0].values.length) return null;
    paintSeries(d.series);
    const r = charts.lineChart({ series: d.series, area, grid: h.color(P.line), bg: P.chartBg, smooth: d.opts.smooth !== false, zeroBase: area || !!d.opts.zero });
    const kids = [];
    if (hasTitle) kids.push(text(a[0], S.heading, { key: path + ".t" }));
    if (d.series.length > 1 || d.series[0].name) kids.push(legend(d.series.map((s, i) => ({ label: s.name || t("altSeries", { n: i + 1 }), color: s.token })), path + ".lg"));
    kids.push(plot(r, path, xLabels(d.labels, path + ".x", false), spoken(hasTitle ? a[0] : "", saidSeries(d))));
    return col(path, 10, kids);
  }

  function barChart(a, path) {
    const hasTitle = typeof a[0] === "string" && a.length > 1;
    const data = hasTitle ? a.slice(1) : a;
    const d = seriesOf(data);
    if (!d.series.length || !d.series[0].values.length) return null;
    paintSeries(d.series);
    const hl = d.opts.highlight !== undefined ? d.labels.indexOf(str(d.opts.highlight)) : undefined;
    const r = charts.barChart({ series: d.series, grid: h.color(P.line), bg: P.chartBg, highlight: hl >= 0 ? hl : undefined });
    const kids = [];
    if (hasTitle) kids.push(text(a[0], S.heading, { key: path + ".t" }));
    if (d.series.length > 1) kids.push(legend(d.series.map((s, i) => ({ label: s.name || t("altSeries", { n: i + 1 }), color: s.token })), path + ".lg"));
    kids.push(plot(r, path, xLabels(d.labels, path + ".x", true), spoken(hasTitle ? a[0] : "", saidSeries(d))));
    return col(path, 10, kids);
  }

  function donutChart(a, path) {
    const hasTitle = typeof a[0] === "string" && a.length > 1;
    const items = pairsOf(hasTitle ? a[1] : a[0]);
    const center = hasTitle ? a[2] : a[1];
    if (!items.length) return null;
    const total = items.reduce((s, x) => s + Math.max(0, x.value), 0);
    items.forEach((it, i) => { it.token = it.extra && isTone(it.extra) ? toneOf(it.extra).fg : SERIES[i % SERIES.length]; it.color = h.color(it.token); });
    const svg = charts.donut({ items, track: h.color(P.track) });
    const id = h.svg(svg);
    const ring = ui.box({ key: path + ".r", w: 132, h: 132 }, [
      id ? image({ key: path + ".img", image: id, w: 132, h: 132, fit: "contain", label: spoken(hasTitle ? a[0] : "", [saidPairs(items)]) }) : null,
      ui.col({ key: path + ".m", w: 132, h: 132, center: true, gap: 0, pin: { left: 0, top: 0 } }, [
        ui.text(center !== undefined && center !== null ? str(unbind(center)) : group(total), { size: 20, weight: "semibold", color: "text-strong", tabular: true, mono: true }),
        ui.text(center !== undefined && center !== null ? "" : t("total"), S.caption),
      ]),
    ].filter(Boolean));
    const rows = items.map((it, i) => ui.row({ key: path + ".l" + i, gap: 8, align: "center", w: "full" }, [
      ui.box({ key: path + ".d" + i, w: 8, h: 8, radius: 4, fill: it.token }),
      text(it.label, S.body, { key: path + ".n" + i, grow: 1, truncate: true }),
      text(it.raw !== undefined && it.raw !== null && typeof it.raw === "string" ? it.raw : L.fmtNumber(it.value), { size: 13, weight: "medium", color: "text-strong", tabular: true, mono: true }, { key: path + ".v" + i }),
      text(total > 0 ? Math.round(it.value / total * 100) + "%" : "", S.muted, { key: path + ".p" + i, w: 36, textAlign: "end" }),
    ]));
    const kids = [];
    if (hasTitle) kids.push(text(a[0], S.heading, { key: path + ".t" }));
    kids.push(ui.row({ key: path + ".b", gap: 20, align: "center", w: "full", wrap: true }, [ring, ui.col({ key: path + ".ls", gap: 8, grow: 1, minW: 160 }, rows)]));
    return col(path, 10, kids);
  }

  function stackedChart(a, path) {
    const hasTitle = typeof a[0] === "string" && a.length > 1;
    const data = hasTitle ? a.slice(1) : a;
    const d = seriesOf(data);
    if (!d.series.length || !d.series[0].values.length) return null;
    paintSeries(d.series);
    const hlRaw = d.opts.highlight;
    const hl = hlRaw === undefined ? undefined : typeof hlRaw === "number" ? hlRaw : d.labels.indexOf(str(hlRaw));
    const r = charts.stackedBarChart({ series: d.series, grid: h.color(P.line), bg: P.chartBg, highlight: hl !== undefined && hl >= 0 ? hl : undefined });
    const kids = [];
    if (hasTitle) kids.push(text(a[0], S.heading, { key: path + ".t" }));
    if (d.series.length > 1 || d.series[0].name) kids.push(legend(d.series.map((s, i) => ({ label: s.name || t("altSeries", { n: i + 1 }), color: s.token })), path + ".lg"));
    kids.push(plot(r, path, xLabels(d.labels, path + ".x", true), spoken(hasTitle ? a[0] : "", saidSeries(d))));
    return col(path, 10, kids);
  }

  function scatterChartComp(a, path) {
    const hasTitle = typeof a[0] === "string" && a.length > 1;
    const data = hasTitle ? a.slice(1) : a;
    let opts = {};
    const tail = unbind(data[1]);
    if (data.length > 1 && isTable(tail) && !Array.isArray(tail) && !tail.comp) opts = tail;
    const isPoint = (p) => { const v = unbind(p); return Array.isArray(v) && v.length >= 2 && !Array.isArray(unbind(v[0])) && !Array.isArray(unbind(v[1])) && !isTable(unbind(v[0])) && !isTable(unbind(v[1])); };
    const raw = listOf(unbind(data[0]));
    let series;
    if (raw.length && raw.every(isPoint)) series = [{ name: "", points: raw, color: opts.color }];
    else series = raw.map((x) => {
      const v = unbind(x);
      if (isTable(v) && v.comp === "Series") return { name: str(unbind(v.args[0])), points: listOf(unbind(v.args[1])), color: unbind(v.args[2]) };
      if (Array.isArray(v) && typeof unbind(v[0]) === "string" && Array.isArray(v[1])) return { name: str(v[0]), points: v[1], color: v[2] };
      if (Array.isArray(v)) return { name: "", points: [v], color: undefined };
      if (isTable(v)) return { name: str(v.name || v.label || ""), points: listOf(v.points || v.data || v.values), color: v.color };
      return { name: "", points: [], color: undefined };
    });
    series = series.map((s) => ({
      name: s.name, color: s.color,
      points: listOf(s.points).map((p) => {
        const v = unbind(p);
        if (Array.isArray(v)) return [num(v[0]), num(v[1])];
        if (isTable(v)) return [num(v.x !== undefined ? v.x : v[0]), num(v.y !== undefined ? v.y : v.value)];
        return [num(v), 0];
      }),
    }));
    if (!series.length || !series.some((s) => s.points.length)) return null;
    paintSeries(series);
    const r = charts.scatterChart({ series, grid: h.color(P.line), bg: P.chartBg, zeroBase: !!opts.zero });
    const kids = [];
    if (hasTitle) kids.push(text(a[0], S.heading, { key: path + ".t" }));
    if (series.length > 1 || series[0].name) kids.push(legend(series.map((s, i) => ({ label: s.name || t("altSeries", { n: i + 1 }), color: s.token })), path + ".lg"));
    const xl = ui.row({ key: path + ".x", w: "full", justify: "between" }, [
      text(fmtAxis(r.loX), S.axis, { key: path + ".x0" }),
      text(fmtAxis((r.loX + r.hiX) / 2), S.axis, { key: path + ".xm" }),
      text(fmtAxis(r.hiX), S.axis, { key: path + ".x1" }),
    ]);
    kids.push(plot(r, path, xl, spoken(hasTitle ? a[0] : "", series.map((s) => (s.name ? s.name + ": " : "") + s.points.map((p) => "(" + p.map(L.fmtNumber).join(", ") + ")").join(" ")))));
    return col(path, 10, kids);
  }

  function funnelChartComp(a, path) {
    const hasTitle = typeof a[0] === "string" && a.length > 1;
    const items = pairsOf(hasTitle ? a[1] : a[0]);
    if (!items.length) return null;
    items.forEach((it, i) => {
      const req = it.extra !== undefined && it.extra !== null ? str(unbind(it.extra)).trim() : "";
      let token = SERIES[i % SERIES.length];
      if (req && req[0] === "#") token = req;
      else if (req && typeof P[req] === "string") token = P[req];
      else if (it.extra && isTone(it.extra)) { const fg = toneOf(it.extra).fg; if (fg !== "text-weak") token = fg; }
      it.token = token;
      it.color = h.color(token);
    });
    const r = charts.funnel({ items });
    const first = items[0].value;
    const rows = items.map((it, i) => ui.row({ key: path + ".l" + i, gap: 8, align: "center", w: "full" }, [
      ui.box({ key: path + ".d" + i, w: 8, h: 8, radius: 4, fill: it.token }),
      text(it.label, S.body, { key: path + ".n" + i, grow: 1, truncate: true }),
      text(it.raw !== undefined && it.raw !== null && typeof it.raw === "string" ? it.raw : L.fmtNumber(it.value), { size: 13, weight: "medium", color: "text-strong", tabular: true, mono: true }, { key: path + ".v" + i }),
      text(first > 0 ? Math.round(Math.max(0, it.value) / first * 100) + "%" : "", S.muted, { key: path + ".p" + i, w: 36, textAlign: "end" }),
    ]));
    const kids = [];
    if (hasTitle) kids.push(text(a[0], S.heading, { key: path + ".t" }));
    kids.push(chartImage(r.svg, r.w, r.h, path + ".svg", spoken(hasTitle ? a[0] : "", [saidPairs(items)])));
    kids.push(col(path + ".rows", 6, rows));
    return col(path, 10, kids);
  }

  function heatmapChartComp(a, path) {
    const hasTitle = typeof a[0] === "string" && a.length > 1;
    const rest = (hasTitle ? a.slice(1) : a).slice();
    let opts = {};
    const tail = unbind(rest[rest.length - 1]);
    if (rest.length > 1 && isTable(tail) && !Array.isArray(tail) && !tail.comp) { opts = tail; rest.pop(); }
    const isMatrix = (v) => { v = unbind(v); return Array.isArray(v) && v.length > 0 && v.every((r) => Array.isArray(unbind(r))); };
    let rowLabels = null, colLabels = null, matrix = null;
    if (rest.length === 1 && isMatrix(rest[0])) matrix = unbind(rest[0]);
    else if (rest.length === 2 && isMatrix(rest[1]) && !isMatrix(rest[0])) { rowLabels = listOf(unbind(rest[0])).map(str); matrix = unbind(rest[1]); }
    else { rowLabels = listOf(unbind(rest[0])).map(str); colLabels = listOf(unbind(rest[1])).map(str); matrix = listOf(unbind(rest[2])); }
    matrix = listOf(matrix).map((r) => {
      const v = unbind(r);
      return Array.isArray(v) ? v.map((c) => { const cv = unbind(c); return cv === undefined || cv === null || cv === "" ? null : num(cv); }) : [];
    });
    if (!matrix.length || !matrix.some((r) => r.length)) return null;
    if (!rowLabels) rowLabels = matrix.map((_, i) => String(i + 1));
    if (!colLabels) colLabels = [];
    while (matrix.length < rowLabels.length) matrix.push([]);
    while (rowLabels.length < matrix.length) rowLabels.push(String(rowLabels.length + 1));
    const nC = Math.max(colLabels.length, ...matrix.map((r) => r.length), 1);
    while (colLabels.length < nC) colLabels.push(String(colLabels.length + 1));
    const paintOf = (v, fallback) => {
      const req = v !== undefined && v !== null ? str(unbind(v)).trim() : "";
      if (!req) return h.color(fallback);
      if (req[0] === "#") return h.color(req);
      if (typeof P[req] === "string") return h.color(P[req]);
      if (isTone(req)) return h.color(toneOf(req, "accent").fg);
      return h.color(fallback);
    };
    const r = charts.heatmap({
      rows: rowLabels, cols: colLabels, values: matrix,
      loColor: paintOf(opts.colorLo !== undefined ? opts.colorLo : opts.low !== undefined ? opts.low : opts.from, P.primarySoft),
      hiColor: paintOf(opts.colorHi !== undefined ? opts.colorHi : opts.high !== undefined ? opts.high : opts.to, P.primary),
      grid: h.color(P.line), track: h.color(P.track),
      min: opts.min !== undefined ? num(opts.min) : undefined,
      max: opts.max !== undefined ? num(opts.max) : undefined,
      cellH: opts.cellH !== undefined ? num(opts.cellH) : undefined,
    });
    const inset = 72;
    const kids = [];
    if (hasTitle) kids.push(text(a[0], S.heading, { key: path + ".t" }));
    kids.push(ui.row({ key: path + ".ch", w: "full", pl: inset, gap: 0 }, colLabels.map((l, i) =>
      text(l, S.axis, { key: path + ".c" + i, grow: 1, w: 0, shrink: true, textAlign: "center", truncate: true }))));
    const yLabels = ui.col({ key: path + ".rl", w: 64, h: "full", justify: "between", align: "end" },
      rowLabels.map((l, i) => text(l, S.axis, { key: path + ".r" + i, textAlign: "end", truncate: true })));
    kids.push(ui.row({ key: path + ".mr", w: "full", gap: 8, align: "stretch" }, [
      yLabels,
      ui.col({ key: path + ".c", grow: 1, w: 0, shrink: true }, [chartImage(r.svg, r.w, r.h, path + ".svg", spoken(hasTitle ? a[0] : "", rowLabels.map((l, i) => l + ": " + colLabels.map((c, j) => (matrix[i][j] === undefined || matrix[i][j] === null ? "" : c + " " + L.fmtNumber(matrix[i][j]))).filter(Boolean).join(", "))))]),
    ]));
    kids.push(ui.row({ key: path + ".lg", w: "full", pl: inset, justify: "between" }, [
      text(fmtAxis(r.lo), S.caption, { key: path + ".l0" }),
      text(fmtAxis(r.hi), S.caption, { key: path + ".l1" }),
    ]));
    return col(path, 8, kids);
  }

  // ---------------------------------------------------------------- interaction helpers
  // A card counts as answered for locking only in "once" mode: reply(text, "multi") keeps it open.
  const answered = (block) => (block === h.block && h.locked ? !!h.locked() : !!(block.answered && block.answered.mode !== "multi"));
  // reset() is how a locked card is reopened, so a button that resets stays pressable.
  // Except on a read-only card (a saved or imported one), which never reopens.
  function resets(action) {
    if (h.readOnly && h.readOnly()) return false;
    const call = action && action.action;
    if (!call) return false;
    if (call.name === "reset") return true;
    return call.name === "seq" && call.args.some((x) => x && x.k === "call" && x.name === "reset");
  }
  function chosen(block, label) { return block.answered && block.answered.choice === str(label); }

  function pressable(key, kids, onPress, extra) {
    // No fill/border by default: options sit in the chat column, separated by the
    // stack gap (and a hover/press tint only). A chosen option opts back into
    // fill P.primarySoft + border P.primary via `extra` at the call site.
    // On a pane they line up with the rest of the content, told apart by hairlines.
    const quiet = inPane && !(extra && extra.fill);
    const ruled = quiet && !/\.0$/.test(key);
    return ui.frame(Object.assign({
      key, direction: "row", gap: 12, align: "center", w: "full", px: quiet ? 2 : 14, py: 12, radius: quiet ? undefined : 12,
      borderSides: ruled ? [1, 0, 0, 0] : undefined,
      hover: P.hover, press: P.press, hoverGroup: true,
      role: "button", focusable: true, onPress, pressScale: 0.985,
    }, extra || {}), kids);
  }

  // Text segmented control, built once as AGENTS.md asks: 26 pt high, radius 8/6, gap 2, surface-2/surface-3.
  function segmented(items, value, onPick, key, disabled) {
    return ui.row({ key, h: 26, radius: 8, fill: P.tile, pad: 2, gap: 2, align: "center" }, items.map((it, i) => {
      const on = str(it) === str(value);
      return ui.box({
        key: key + "." + i, h: 22, px: 10, radius: 6, center: true, fill: on ? P.track : undefined,
        hover: on ? undefined : P.hover, role: "tab", selected: on, focusable: !disabled, disabled: !!disabled,
        onPress: () => onPick(str(it)), layout: true,
      }, [ui.text(str(it), { size: 12, weight: on ? "medium" : "regular", color: on ? "text-strong" : P.quiet, noWrap: true })]);
    }));
  }

  // One editor per place and variable: another program of the same card can put a field of another
  // variable in the same place.
  function editorFor(block, key, initial, bind) {
    const id = bind ? key + "|" + bind : key;
    let ed = block.editors[id];
    if (!ed) {
      const first = initial === undefined || initial === null ? "" : str(initial);
      ed = h.createEditor(first);
      // The host keeps a plugin's n-th editor, text included, when the plugin loads again.
      try { if (ed.Text() !== first) ed.SetText(first); } catch (e) { }
      block.editors[id] = ed;
      const info = block.fields[id] = { bind: bind || null, initial: first, quiet: null };
      try {
        ed.Changed.Connect((txt) => {
          const quiet = info.quiet;
          info.quiet = null;
          if (isLocked() || quiet === txt) return;
          if (bind && str(h.valueOf(bind)) === txt) return; // set from its variable, not typed
          block.localState[key] = Object.assign({}, block.localState[key] || {}, { touched: true });
          if (bind) h.setVar(bind, txt, id);
          else h.changed(block);
        });
      } catch (e) { }
    }
    if (h.sawEditor) h.sawEditor(ed);
    return ed;
  }

  // The native field paints an app background, which a photo wallpaper shows through at full
  // strength. Over a photo the field goes bare inside a solid tile.
  function fieldNode(props) {
    if (!P.photo) return ui.field(props);
    return ui.frame({ key: props.key + ".w", w: "full", direction: "col", radius: 8, fill: P.tile, border: props.invalid ? P.danger : P.lineStrong, px: 10, py: 5 },
      [ui.field(Object.assign({}, props, { variant: "bare" }))]);
  }
  function fieldLabel(label, key) { return label ? text(label, S.label, { key }) : null; }

  // ---------------------------------------------------------------- form helpers (W3)
  // Locked card: W2 exposes h.locked(); until then the answered flag says the same.
  function isLocked() {
    try { return h.locked ? !!h.locked() : !!(h.block && h.block.answered); }
    catch (e) { return !!(h.block && h.block.answered); }
  }
  function loc(path, k) { try { return h.local ? h.local(path, k) : undefined; } catch (e) { return undefined; } }
  function setLoc(path, k, v) {
    try {
      if (h.setLocal) h.setLocal(path, k, v);
      else if (h.block && h.block.localState) {
        h.block.localState[path] = Object.assign({}, h.block.localState[path] || {}, { [k]: v });
        if (h.changed) h.changed(h.block, true);
      }
    } catch (e) { }
  }
  function liveList(bind, path, snapshot) {
    try {
      if (bind) { if (h.block && h.block.vars && h.block.vars[bind] !== undefined) return listOf(h.block.vars[bind]).map(str); }
      else { const l = loc(path, "sel"); if (l !== undefined && l !== null) return listOf(l).map(str); }
    } catch (e) { }
    return listOf(snapshot).map(str);
  }
  function isOptsMap(v) {
    if (isTable(v) && typeof v.bind === "string") return false;
    const u = unbind(v);
    return isTable(u) && !Array.isArray(u) && !u.comp && typeof u.bind !== "string" && !u.action;
  }
  // A trailing plain map is the options bag (required/type/min/max/minLen/maxLen, multi, …).
  function peelOpts(a) {
    const list = Array.isArray(a) ? a.slice() : [];
    if (list.length && isOptsMap(list[list.length - 1])) return { args: list.slice(0, -1), opts: unbind(list[list.length - 1]), hasOpts: true };
    return { args: list, opts: null, hasOpts: false };
  }
  function valOpts(raw) {
    if (!isOptsMap(raw)) return null;
    return {
      required: raw.required === true || raw.required === "true" || raw.required === 1,
      type: str(raw.type || "").toLowerCase() || null,
      min: raw.min, max: raw.max,
      minLen: raw.minLen !== undefined && raw.minLen !== null ? num(raw.minLen) : undefined,
      maxLen: raw.maxLen !== undefined && raw.maxLen !== null ? num(raw.maxLen) : undefined,
    };
  }
  function hasValRules(o) {
    return !!o && (o.required || !!o.type || (o.min !== undefined && o.min !== null) || (o.max !== undefined && o.max !== null) || o.minLen !== undefined || o.maxLen !== undefined);
  }
  // Strict number for validation, with the locale rule W2 applies in num(): the last of "." and ","
  // is the decimal separator; a lone comma is decimal unless it groups thousands ("1,240" → 1240).
  function parseStrictNumber(v) {
    if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
    let s = str(v).trim().replace(/[\s$€£%]/g, "");
    if (!s || !/^[+-]?[\d.,]+$/.test(s)) return NaN;
    const hasDot = s.indexOf(".") >= 0, hasComma = s.indexOf(",") >= 0;
    if (hasDot && hasComma) {
      if (s.lastIndexOf(".") > s.lastIndexOf(",")) s = s.replace(/,/g, "");
      else s = s.replace(/\./g, "").replace(/,/g, ".");
    } else if (hasComma) {
      s = /^[+-]?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(/,/g, ".");
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }
  function hhmmMinutes(s) {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(str(s).trim());
    return m ? num(m[1]) * 60 + num(m[2]) : NaN;
  }
  function validateValue(raw, opts) {
    if (!opts) return "";
    const s = raw === undefined || raw === null ? "" : str(raw);
    const trimmed = s.trim();
    if (opts.required && !trimmed) return t("errRequired");
    if (!trimmed) return "";
    const type = opts.type || "";
    if (type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return t("errEmail");
    if (type === "url" && (/\s/.test(trimmed) || !(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || /^[\w-]+(\.[\w-]+)+([/?#]\S*)?$/.test(trimmed)))) return t("errUrl");
    if (type === "number" && !Number.isFinite(parseStrictNumber(trimmed))) return t("errNumber");
    if (type === "hhmm" && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(trimmed)) return t("errHhmm");
    const len = type === "password" ? s.length : trimmed.length;
    if (opts.minLen !== undefined && len < opts.minLen) return t("errMinLen", { n: opts.minLen });
    if (opts.maxLen !== undefined && len > opts.maxLen) return t("errMaxLen", { n: opts.maxLen });
    const hasMin = opts.min !== undefined && opts.min !== null, hasMax = opts.max !== undefined && opts.max !== null;
    if (hasMin || hasMax) {
      let val = null, lo = null, hi = null, numeric = true;
      if (type === "number") { val = parseStrictNumber(trimmed); lo = hasMin ? parseStrictNumber(opts.min) : null; hi = hasMax ? parseStrictNumber(opts.max) : null; }
      else if (type === "hhmm") { val = hhmmMinutes(trimmed); lo = hasMin ? (typeof opts.min === "number" ? opts.min : hhmmMinutes(opts.min)) : null; hi = hasMax ? (typeof opts.max === "number" ? opts.max : hhmmMinutes(opts.max)) : null; }
      else if (typeof opts.min === "number" || typeof opts.max === "number") { val = parseStrictNumber(trimmed); lo = hasMin ? parseStrictNumber(opts.min) : null; hi = hasMax ? parseStrictNumber(opts.max) : null; }
      else numeric = false;
      if (numeric) {
        if (Number.isFinite(val) && Number.isFinite(lo) && val < lo) return t("errMin", { n: L.fmtNumber(lo) });
        if (Number.isFinite(val) && Number.isFinite(hi) && val > hi) return t("errMax", { n: L.fmtNumber(hi) });
      } else {
        if (hasMin && trimmed < str(opts.min)) return t("errMin", { n: str(opts.min) });
        if (hasMax && trimmed > str(opts.max)) return t("errMax", { n: str(opts.max) });
      }
    }
    return "";
  }
  // Fields with validation opts register themselves here (and in every enclosing Form/Wizard
  // context), so a Submit or a wizard button can re-check the live values when pressed.
  // Outside a Form a Submit checks every field of the card: `fields` are the ones drawn last, so a
  // field that is no longer shown stops counting. `loose` holds what each such Submit was drawn with.
  let fields = new Map();
  let drawing = new Map();
  let loose = [];
  const formStack = [];
  function regField(path, opts, get, custom) {
    if (!opts && !custom) return null;
    const entry = { path, opts: opts || {}, get: get || null, custom: custom || null, required: !!(opts && opts.required) };
    drawing.set(path, entry);
    for (const fc of formStack) fc.fields.set(path, entry);
    return entry;
  }
  function entryError(e) {
    try { return e.custom ? str(e.custom()) : validateValue(e.get ? e.get() : "", e.opts); }
    catch (err) { return ""; }
  }
  function effectiveFields(ctx) {
    const out = new Map();
    if (ctx && ctx.prev) for (const [k, v] of ctx.prev) out.set(k, v);
    if (ctx) for (const [k, v] of ctx.fields) out.set(k, v);
    return out;
  }
  function scopeBad(ctx) {
    const entries = ctx ? [...effectiveFields(ctx).values()] : [...fields.values()];
    let any = false, required = false;
    for (const e of entries) if (entryError(e)) { any = true; if (e.required) required = true; }
    return { any, required, entries };
  }
  function markTouched(entries) { for (const e of entries) setLoc(e.path, "touched", true); }
  function markAttempt(ctx) {
    setLoc(ctx.path, "submitTry", true);
    markTouched([...effectiveFields(ctx).values()]);
  }
  function attemptShown(path, ctxPaths) {
    if (loc(path, "touched")) return true;
    return (ctxPaths || []).some((p) => !!loc(p, "submitTry"));
  }
  function errNode(msg, key) {
    return msg ? text(msg, { size: 11, color: P.dangerInk, lineHeight: 14 }, { key }) : null;
  }
  function optionOf(x) {
    const v = unbind(x);
    if (isTable(v) && v.comp) {
      const ar = v.args.map(unbind);
      return { label: str(ar[0]), desc: ar[1] ? str(ar[1]) : "", icon: ar[2] !== undefined ? ar[2] : null, actionRaw: v.args[3] };
    }
    if (Array.isArray(v)) return { label: str(v[0]), desc: v[1] ? str(v[1]) : "", icon: v[2] !== undefined ? v[2] : null, actionRaw: undefined };
    return { label: str(v), desc: "", icon: null, actionRaw: undefined };
  }

  // ---------------------------------------------------------------- the catalog
  const C = {};

  // Layout ------------------------------------------------------------------
  C.Surface = (a, path) => {
    // Card(..., {theme: "neon-eva", id: "viaje", card: true}): a trailing options map is
    // consumed here, never drawn. `card: true` puts the whole card on one surface.
    const args = (a || []).slice();
    let themeName = null;
    let cardBox = false;
    const tail = unbind(args[args.length - 1]);
    if (args.length > 1 && isTable(tail) && !Array.isArray(tail) && !tail.comp) {
      args.pop();
      if (tail.theme !== undefined && tail.theme !== null) themeName = str(unbind(tail.theme));
      const cardOpt = unbind(tail.card);
      if (cardOpt === true || cardOpt === 1 || str(cardOpt).toLowerCase() === "true") cardBox = true;
    }
    const buildCard = () => {
      const tl = titled(args);
      let icon = null, badge = null;
      // Card(title, subtitle, icon, badge, [kids]): an unknown icon name is dropped, never shown as text.
      if (tl.rest.length > 1 && typeof unbind(tl.rest[0]) === "string") icon = unbind(tl.rest.shift());
      if (tl.rest.length > 1 && typeof unbind(tl.rest[0]) === "string") badge = unbind(tl.rest.shift());
      // The expand dialog is already a surface.
      const pane = !h.flat && cardBox;
      const before = inPane;
      inPane = pane || !!h.flat;
      const kids = [];
      try {
        if (tl.title) kids.push(header(tl.title, tl.subtitle, icon, badge, path + ".h"));
        for (const x of tl.rest) kids.push(...kidsOf(x, path + ".k" + kids.length));
      } finally { inPane = before; }
      if (h.block.answered && h.block.answered.text) {
        kids.push(ui.row({ key: path + ".sent", gap: 6, align: "center", w: "full", enter: "fade slide-up" }, [
          ui.icon("circle-check", { size: 14, color: P.success }),
          ui.text(t("sent", { text: h.block.answered.text }), { size: 12, color: "text-weak", truncate: true, grow: 1, shrink: true }),
          h.block.answered.undo ? button(path + ".undo", t("change"), { variant: "ghost", small: true, onPress: () => h.undoAnswer(h.block) }) : null,
        ].filter(Boolean)));
      }
      if (h.streaming) kids.push(ui.shimmer(t("building"), { key: path + ".stream", size: 12, color: "text-weaker" }));
      if (pane) {
        return ui.frame({
          key: path, direction: "col", w: "full", maxW: 760, minW: 0, fill: P.panel, border: P.panelLine, radius: 18, px: 20, py: 18, gap: 18,
          enter: h.motion ? "fade slide-up" : "none", layout: h.motion,
        }, kids);
      }
      // Flat by default (SPEC-apple §1): no gradient/border/radius/pad/fill — the content
      // flows in the chat column, set off from the agent's preceding text by one hairline.
      if (kids.length && !h.flat) kids.unshift(ui.divider({ key: path + ".div", w: "full", color: P.line }));
      return ui.frame({
        key: path, direction: "col", w: "full", maxW: 760, minW: 0, gap: 18,
        enter: h.motion ? "fade slide-up" : "none", layout: h.motion,
      }, kids);
    };
    const themeKey = themeName ? themeName.trim().toLowerCase().replace(/_/g, "-") : null;
    const theme = themeKey ? THEMES[themeKey] : null;
    // A theme of the opposite mode to the host falls back to the host's own theme (the text
    // styles read host tokens, so they would be unreadable on a theme of the other mode).
    if (theme && theme.dark === P.dark) return withTheme(themeKey, buildCard);
    return buildCard();
  };
  C.Card = C.Surface;
  C.Header = (a, path) => header(a[0], a[1], a[2], a[3], path);
  C.Section = (a, path) => {
    const tl = titled(a);
    const kids = [];
    if (tl.title) kids.push(ui.col({ key: path + ".h", gap: 2 }, [text(tl.title, S.heading), tl.subtitle ? text(tl.subtitle, S.muted) : null].filter(Boolean)));
    for (const x of tl.rest) kids.push(...kidsOf(x, path + ".k" + kids.length));
    return col(path, 8, kids, fade());
  };
  C.Group = (a, path) => col(path, 10, kidsOf(a[0], path));
  C.Stack = C.Group;
  C.Row = (a, path) => ui.row({ key: path, gap: 8, w: "full", align: "center", wrap: true }, kidsOf(a[0], path));
  C.Columns = (a, path) => {
    const items = listOf(unbind(a[0]));
    return ui.row({ key: path, gap: 14, w: "full", cols: Math.max(1, Math.min(4, items.length)) },
      items.map((x, i) => ui.col({ key: path + ".c" + i, gap: 10, w: "full", shrink: true }, [node(x, path + "." + i)].filter(Boolean))));
  };
  C.Grid = (a, path) => {
    const items = kidsOf(a[0], path);
    const cols = Math.max(1, Math.min(4, num(unbind(a[1])) || 2));
    const rows = [];
    for (let i = 0; i < items.length; i += cols) {
      const cells = items.slice(i, i + cols).map((n, j) => ui.col({ key: path + ".c" + (i + j), w: "full", shrink: true }, [n]));
      while (cells.length < cols) cells.push(ui.box({ key: path + ".e" + (i + cells.length), w: "full" }));
      rows.push(ui.row({ key: path + ".r" + i, gap: 10, w: "full", cols }, cells));
    }
    return col(path, 10, rows);
  };
  C.Divider = (a, path) => ui.divider({ key: path });
  C.Spacer = (a, path) => ui.box({ key: path, h: Math.max(2, Math.min(48, num(a[0]) || 8)) });

  C.Tabs = (a, path) => {
    const labels = listOf(unbind(a[0])).map(str);
    const contents = listOf(unbind(a[1]));
    const bind = bindingOf(a[2]);
    const cur = bind ? str(unbind(a[2])) || labels[0] : (h.local(path, "tab") || labels[0]);
    const idx = Math.max(0, labels.indexOf(cur));
    const pick = (v) => { if (bind) h.setVar(bind, v); else h.setLocal(path, "tab", v); };
    const pickByEvent = (ev) => {
      const raw = ev && ev.value !== undefined && ev.value !== null ? str(ev.value) : "";
      const i = /^\d+$/.test(raw) ? Number(raw) : labels.indexOf(raw);
      if (i >= 0 && i < labels.length) pick(labels[i]);
    };
    let bar = null;
    if (labels.length && typeof ui.tabs === "function") {
      try {
        bar = ui.tabs({
          key: path + ".bar", w: "full", value: String(idx),
          items: labels.map((label, i) => ({ id: String(i), label })),
          onChange: pickByEvent,
        });
      } catch (e) { h.warn("tabs", e); bar = null; }
    }
    if (!bar) bar = ui.row({ key: path + ".bar", w: "full", scrollX: true }, [segmented(labels, labels[idx], pick, path + ".seg")]);
    return col(path, 12, [
      bar,
      ui.col({ key: path + ".p" + idx, w: "full", gap: 10, enter: h.motion ? "fade slide-up" : "none" }, kidsOf(contents[idx], path + ".p" + idx)),
    ]);
  };
  C.Accordion = (a, path) => {
    const panels = listOf(unbind(a[0]));
    return ui.frame({ key: path, w: "full", direction: "col" }, panels.map((p, i) => {
      const v = unbind(p);
      const pa = isTable(v) && v.comp ? v.args.map(unbind) : [str(v), null];
      return disclosure(pa[0], pa[1], pa[2], path + "." + i, i > 0);
    }));
  };
  function disclosure(title, content, subtitle, key, ruled) {
    const open = !!h.local(key, "open");
    const setOpen = (ev) => {
      const next = ev && typeof ev.open === "boolean" ? ev.open : !open;
      h.setLocal(key, "open", next);
    };
    let node = null;
    if (typeof ui.collapsible === "function") {
      try {
        const titleText = subtitle ? str(title) + " · " + str(subtitle) : str(title);
        const body = open ? kidsOf(content, key + ".b") : [];
        node = ui.collapsible({
          key, w: "full", title: titleText, open, arrow: "end", ghost: true, onToggle: setOpen,
        }, body);
      } catch (e) { h.warn("collapsible", e); node = null; }
    }
    if (!node) {
      const kids = [
        ui.row({ key: key + ".h", w: "full", px: 14, py: 12, gap: 10, align: "center", hover: P.hover, focusable: true, role: "button",
          onPress: () => h.setLocal(key, "open", !open) }, [
          ui.col({ key: key + ".w", grow: 1, gap: 2, shrink: true }, [text(title, S.strong), subtitle ? text(subtitle, S.muted) : null].filter(Boolean)),
          ui.box({ key: key + ".chev", rotate: open ? 90 : 0, layout: true }, [ui.icon("chevron-right", { size: 14, color: "icon-weak" })]),
        ]),
      ];
      if (open) kids.push(ui.col({ key: key + ".b", w: "full", px: 14, pb: 14, gap: 10, enter: h.motion ? "fade slide-down" : "none" }, kidsOf(content, key + ".b")));
      node = ui.frame({ key, w: "full", direction: "col" }, kids);
    }
    if (!ruled) return node;
    return ui.frame({ key: key + ".rule", w: "full", direction: "col", borderSides: [1, 0, 0, 0], border: P.line }, [node]);
  }
  C.Disclosure = (a, path) => ui.frame({ key: path + ".f", w: "full", direction: "col" }, [disclosure(unbind(a[0]), a[1], unbind(a[2]), path, false)]);
  C.Panel = (a, path) => C.Disclosure(a, path);

  // Content -----------------------------------------------------------------
  C.Text = (a, path) => {
    const style = str(unbind(a[1])).toLowerCase();
    const st = S[style] || S.body;
    return text(unbind(a[0]), st, { key: path, selectable: true });
  };
  C.Title = (a, path) => text(unbind(a[0]), S.title, { key: path });
  C.Heading = (a, path) => text(unbind(a[0]), S.heading, { key: path });
  C.Caption = (a, path) => text(unbind(a[0]), S.muted, { key: path });
  C.Markdown = (a, path) => {
    const props = {
      key: path, source: str(unbind(a[0])), size: 13.5, streaming: !!h.streaming, w: "full",
      onLink: (ev) => { const href = ev && ev.href ? str(ev.href) : ""; if (href) h.copy(href); },
    };
    try { return ui.markdown(props); } catch (e) {
      h.warn("markdown", e);
      delete props.onLink;
      return ui.markdown(props);
    }
  };
  C.Code = (a, path) => {
    const content = str(unbind(a[0]));
    const kids = [];
    if (content) kids.push(ui.row({ key: path + ".tools", gap: 6, align: "center", w: "full", justify: "end" }, [copyButton(path + ".copy", t("copy"), content)]));
    kids.push(ui.code({ key: path + ".c", content, language: str(unbind(a[1]) || ""), maxLines: 18, w: "full" }));
    return ui.frame({ key: path, w: "full", direction: "col", gap: 6, radius: 10, border: P.line, fill: P.tile, px: 12, py: 10 }, kids);
  };
  C.Quote = (a, path) => ui.frame({ key: path, direction: "col", w: "full", minW: 0, shrink: true, borderSides: [0, 0, 0, 3], border: P.primary, pl: 12, py: 2, gap: 4 }, [
    text(unbind(a[0]), { size: 14, color: "text-strong", lineHeight: 21, wrap: true, shrink: true, w: "full" }),
    a[1] ? text("— " + str(unbind(a[1])), S.muted, { w: "full", shrink: true }) : null,
  ].filter(Boolean));
  C.Notice = (a, path) => {
    const ar = a.map(unbind);
    const tn = toneOf(ar[2] !== undefined ? ar[2] : (ar[1] !== undefined && isTone(ar[1]) && ar.length === 2 ? ar[1] : "info"), "info");
    const body = ar.length === 2 && isTone(ar[1]) ? null : ar[1];
    // Apple verdict (SPEC-apple §3), as C.Quote: a left bar in the tone color, no fill/radius.
    // The tone icon is optional here — the bar already carries the tone, so it is omitted.
    return ui.frame({ key: path, direction: "col", w: "full", minW: 0, shrink: true, borderSides: [0, 0, 0, 3], border: tn.fg, pl: 12, py: 2, gap: 4, enter: "fade" }, [
      text(ar[0], S.verdictTitle, { w: "full", shrink: true }),
      body ? text(body, S.verdictBody, { w: "full", shrink: true }) : null,
    ].filter(Boolean));
  };
  C.Callout = C.Notice;
  C.Alert = C.Notice;
  C.Badge = (a, path) => badgeNode(unbind(a[0]), unbind(a[1]), path);
  C.Status = (a, path) => {
    const tn = toneOf(unbind(a[1]) !== undefined ? unbind(a[1]) : unbind(a[0]), "neutral");
    return ui.row({ key: path, gap: 6, align: "center" }, [
      ui.box({ key: path + ".d", w: 7, h: 7, radius: 4, fill: tn.fg === "text-weak" ? "icon-weak" : tn.fg, loop: /work|run|build|deploy|load|sync|progress/i.test(str(unbind(a[1])) + " " + str(unbind(a[0]))) ? "blink:1.2:0.35" : undefined }),
      text(unbind(a[0]), { size: 12.5, weight: "medium", color: "text-base" }),
    ]);
  };
  C.Tags = (a, path) => ui.row({ key: path, gap: 6, wrap: true, w: "full" }, listOf(unbind(a[0])).map((x, i) => {
    const v = unbind(x);
    return isTable(v) && v.comp ? comp(v, path + "." + i) : badgeNode(v, unbind(a[1]), path + "." + i);
  }));
  C.Chips = C.Tags;
  C.Avatar = (a, path) => {
    const name = unbind(a[0]);
    if (a[1] === undefined) return avatar(name, path, 32);
    return ui.row({ key: path, gap: 10, align: "center" }, [avatar(name, path + ".a", 32), ui.col({ key: path + ".w", gap: 1 }, [text(name, S.strong), text(unbind(a[1]), S.muted)])]);
  };
  C.Image = (a, path) => {
    const src = str(unbind(a[0]));
    if (!/^(https?:|data:image\/)/i.test(src)) return null;
    const cap = unbind(a[1]);
    return col(path, 6, [
      mediaMatte(path, ui.box({ key: path + ".b", w: "full", radius: 14, clip: 14, layout: true, focusable: true, role: "button", onPress: () => h.setLocal(path, "big", !h.local(path, "big")) }, [
        image({ key: path + ".img", src, w: "full", maxH: h.local(path, "big") ? 900 : 320, radius: 14, fit: h.local(path, "big") ? "contain" : "cover", placeholder: P.tile, label: cap ? str(cap) : t("altImage") },
          ui.box({ w: "full", h: 160, radius: 14, fill: P.tile, center: true }, [ui.icon("photo", { size: 20, color: "icon-weaker" })])),
      ]), 14),
      cap ? text(cap, S.muted, { key: path + ".c" }) : null,
    ].filter(Boolean));
  };
  C.Gallery = (a, path) => {
    const srcs = listOf(unbind(a[0])).map((x) => (Array.isArray(x) ? x : [x])).filter((x) => /^(https?:|data:image\/)/i.test(str(x[0])));
    const cols = Math.max(2, Math.min(4, num(unbind(a[1])) || (srcs.length >= 6 ? 3 : 2)));
    const open = h.local(path, "open");
    const tiles = srcs.map((s, i) => mediaMatte(path + ".m" + i, ui.box({ key: path + "." + i, w: "full", aspect: 1, radius: 12, clip: 12, focusable: true, role: "button",
      outline: open === i ? P.primary : undefined, outlineWidth: open === i ? 2 : undefined, onPress: () => h.setLocal(path, "open", open === i ? null : i) },
      [image({ key: path + ".i" + i, src: str(s[0]), w: "full", h: "full", radius: 12, fit: "cover", placeholder: P.tile, label: str(s[1] || t("altImage")) })]), 12));
    const big = typeof open === "number" && srcs[open] ? mediaMatte(path + ".mb" + open, ui.box({ key: path + ".big" + open, w: "full", radius: 14, clip: 14, enter: h.motion ? "fade scale" : "none" }, [
      image({ key: path + ".bi", src: str(srcs[open][0]), w: "full", maxH: 640, fit: "contain", placeholder: P.tile, label: str(srcs[open][1] || t("altImage")) }),
    ]), 14) : null;
    return col(path + ".g", 10, [big, C.Grid([tiles, cols], path)].filter(Boolean));
  };
  // Inline only: a link never opens a browser or a panel. It shows its host and copies the URL.
  C.Link = (a, path) => {
    const label = str(unbind(a[0])), url = str(unbind(a[1]) || label);
    const ok = /^https?:\/\//i.test(url);
    const host = ok ? url.replace(/^https?:\/\//i, "").split("/")[0] : "";
    return ui.row({ key: path, gap: 6, align: "center", px: 8, h: 26, radius: 8, fill: P.tile, hover: P.hover, focusable: true, role: "button",
      help: url, onPress: () => h.copy(url) }, [
      ui.icon(ok ? "link" : "copy", { size: 12, color: P.primaryInk }),
      ui.text(label, { size: 12.5, color: P.primaryInk, weight: "medium", noWrap: true }),
      host && host !== label ? ui.text(host, { size: 11.5, color: "text-weaker", noWrap: true }) : null,
    ].filter(Boolean));
  };

  // A value that is a sentence gets a column of its own beside the labels and reads from the left; short ones stay at the end.
  const KV_LONG = 36;
  const inkOf = (tone) => { const tn = toneOf(tone); return tn.fg === "text-weak" ? "text-base" : tn.ink; };
  C.KeyValue = (a, path) => {
    const rows = listOf(unbind(a[0])).map((r) => {
      const v = unbind(r);
      const val = unbind(Array.isArray(v) ? v[1] : isTable(v) ? v.value : "");
      return { k: Array.isArray(v) ? v[0] : isTable(v) ? (v.label || v.key || v.name) : v, val, tone: Array.isArray(v) ? v[2] : isTable(v) ? v.tone : undefined, node: isTable(val) && !!val.comp };
    });
    const long = (r) => !r.node && str(r.val).length > KV_LONG;
    const wide = rows.some(long);
    return ui.frame({ key: path, w: "full", direction: "col" }, rows.map((r, i) => {
      const value = r.node ? comp(r.val, path + ".v" + i) :
        r.tone && !long(r) ? badgeNode(r.val, r.tone, path + ".v" + i) :
        text(r.val, { size: 13.5, weight: "medium", color: r.tone ? inkOf(r.tone) : "text-strong", lineHeight: 20, textAlign: wide ? "start" : "end", wrap: true }, { key: path + ".v" + i, selectable: true, shrink: true });
      const fr = { key: path + "." + i, direction: "row", w: "full", py: 9, gap: wide ? 16 : 12, align: wide ? "start" : "center" };
      if (i > 0) { fr.borderSides = [1, 0, 0, 0]; fr.border = P.line; }
      const label = (o) => text(r.k, { size: 12.5, color: "text-weak", lineHeight: 20, wrap: true }, Object.assign({ key: path + ".k" + i, shrink: true }, o));
      return ui.frame(fr, wide ? [
        ui.col({ key: path + ".kc" + i, grow: 2, w: 0, minW: 0, shrink: true }, [label({ w: "full" })]),
        ui.col({ key: path + ".vc" + i, grow: 5, w: 0, minW: 0, shrink: true, align: "start" }, [value]),
      ] : [label({ grow: 1 }), value]);
    }));
  };
  C.Facts = C.KeyValue;

  C.List = (a, path) => {
    const tl = titled(a);
    const items = listOf(unbind(tl.rest[0]));
    const body = ui.frame({ key: path + ".f", w: "full", direction: "col" }, items.map((x, i) => {
      const v = unbind(x);
      const n = isTable(v) && v.comp ? comp(v, path + "." + i, { ruled: i > 0, inList: true }) : listRow([str(v)], path + "." + i, i > 0);
      return n;
    }).filter(Boolean));
    return tl.title ? col(path, 8, [text(tl.title, S.heading), body]) : body;
  };
  function listRow(args, key, ruled, action) {
    const ar = args.map(unbind);
    const [title, subtitle, trailing, lead] = ar;
    const kids = [];
    if (lead) {
      const ic = iconName(lead);
      const ls = str(lead);
      const lead_ = ic ? iconTile(lead, key + ".i") : /^https?:/i.test(ls) ? image({ key: key + ".im", src: ls, w: 32, h: 32, radius: 8, fit: "cover", placeholder: P.tile })
        : /[A-Z]|\s/.test(ls) ? avatar(lead, key + ".a", 30) : null;
      if (lead_) kids.push(lead_);
    }
    kids.push(ui.col({ key: key + ".w", gap: 2, grow: 1, shrink: true }, [text(title, S.strong, { truncate: true }), subtitle ? text(subtitle, S.muted, { maxLines: 2 }) : null].filter(Boolean)));
    if (trailing !== undefined && trailing !== null && trailing !== "") {
      kids.push(isTable(trailing) && trailing.comp ? comp(trailing, key + ".tr") : isTone(trailing) ? badgeNode(trailing, trailing, key + ".tr") : text(trailing, { size: 13, weight: "medium", color: "text-base", tabular: true, mono: true, noWrap: true }, { key: key + ".tr" }));
    }
    if (action) kids.push(ui.icon("chevron-right", { size: 14, color: "icon-weaker" }));
    const fr = { key, direction: "row", w: "full", px: inPane ? 2 : 14, py: 11, gap: 12, align: "center" };
    if (ruled) { fr.borderSides = [1, 0, 0, 0]; fr.border = P.line; }
    if (action) { fr.hover = P.hover; fr.press = P.press; fr.focusable = true; fr.role = "button"; fr.onPress = action; }
    return ui.frame(fr, kids);
  }
  C.Item = (a, path, o) => {
    const act = a[4] !== undefined ? a[4] : null;
    const onPress = act !== null ? () => h.run(h.block, act, str(unbind(a[0]))) : null;
    const n = listRow([a[0], a[1], a[2], a[3]], path, o && o.ruled, onPress);
    return o && o.inList ? n : ui.frame({ key: path + ".f", w: "full", direction: "col" }, [n]);
  };

  C.Timeline = (a, path) => {
    const items = listOf(unbind(a[0]));
    return ui.col({ key: path, w: "full" }, items.map((x, i) => {
      const v = unbind(x);
      const ar = isTable(v) && v.comp ? v.args.map(unbind) : Array.isArray(v) ? v : [str(v)];
      const [title, time, desc, tone] = ar;
      const tn = toneOf(tone, "accent");
      const last = i === items.length - 1;
      return ui.row({ key: path + "." + i, gap: 12, w: "full", align: "stretch" }, [
        ui.col({ key: path + ".g" + i, w: 12, align: "center" }, [
          ui.box({ key: path + ".dw" + i, w: 10, h: 20, center: true }, [ui.box({ key: path + ".d" + i, w: 10, h: 10, radius: 5, fill: tone ? tn.fg : P.track, border: tone ? undefined : P.lineStrong, borderWidth: 2 })]),
          last ? null : ui.col({ key: path + ".lw" + i, grow: 1, minH: 14, w: "full", align: "center" }, [ui.box({ key: path + ".l" + i, w: 2, grow: 1, fill: P.line, radius: 1 })]),
        ].filter(Boolean)),
        ui.col({ key: path + ".w" + i, gap: 2, grow: 1, shrink: true, pb: last ? 0 : 18 }, [
          ui.row({ key: path + ".h" + i, gap: 8, align: "center", w: "full" }, [text(title, S.strong, { key: path + ".tt" + i, grow: 1, shrink: true }), time ? text(time, S.caption, { key: path + ".ti" + i }) : null].filter(Boolean)),
          desc ? text(desc, S.muted, { key: path + ".ds" + i }) : null,
        ].filter(Boolean)),
      ]);
    }));
  };

  C.Steps = (a, path) => {
    const items = listOf(unbind(a[0]));
    const cur = a[1] === undefined || unbind(a[1]) === null ? -1 : num(unbind(a[1]));
    return ui.col({ key: path, gap: 0, w: "full" }, items.map((x, i) => {
      const v = unbind(x);
      const ar = isTable(v) && v.comp ? v.args.map(unbind) : Array.isArray(v) ? v : [str(v)];
      const done = cur >= 0 && i < cur, now = i === cur;
      const dot = done ? ui.box({ key: path + ".n" + i, w: 22, h: 22, radius: 11, fill: P.solid, center: true }, [ui.icon("check-small", { size: 14, color: P.onPrimary })])
        : ui.box({ key: path + ".n" + i, w: 22, h: 22, radius: 11, fill: now ? P.primarySoft : P.tile, border: now ? P.primary : undefined, borderWidth: now ? 1.5 : undefined, center: true },
          [ui.text(String(i + 1), { size: 11, weight: "semibold", color: now ? P.primaryInk : "text-weak", tabular: true, mono: true })]);
      const last = i === items.length - 1;
      return ui.row({ key: path + "." + i, gap: 12, w: "full", align: "stretch" }, [
        ui.col({ key: path + ".g" + i, align: "center", w: 22 }, [dot, last ? null : ui.col({ key: path + ".lw" + i, grow: 1, minH: 20, w: "full", align: "center", py: 4 }, [ui.box({ key: path + ".l" + i, w: 2, grow: 1, fill: done ? P.primary : P.line, radius: 1 })])].filter(Boolean)),
        ui.col({ key: path + ".w" + i, gap: 2, grow: 1, shrink: true, pt: 1, pb: last ? 0 : 20 }, [
          text(ar[0], { size: 13.5, weight: now ? "semibold" : "medium", color: done ? "text-weak" : "text-strong" }, { key: path + ".tt" + i }),
          ar[1] ? text(ar[1], S.muted, { key: path + ".ds" + i }) : null,
        ].filter(Boolean)),
      ]);
    }));
  };

  // Data --------------------------------------------------------------------
  // A rise is good news unless the card says otherwise (`good`: "down", "up" or "none"). For things
  // one would rather have less of, and without a word from the card, the colour takes no side.
  const LESS = /\b(costs?|costes?|costos?|gastos?|expenses?|spend(ing)?|prices?|precios?|errors?|errores|fail(ures?|ed)|fallos?|bugs?|latenc(y|ia)|churn|bajas|deuda|debt|p[eé]rdidas?|loss(es)?|tiempo|time|espera|wait|riesgos?|risks?|consumo|usage|uso|cpu|ram|memoria|memory)\b/i;
  function goodOf(opts, label) {
    const g = str(opts && opts.good).toLowerCase();
    return g === "down" || g === "up" || g === "none" ? g : LESS.test(str(label)) ? "none" : "up";
  }
  function deltaChip(d, key, goodWhen) {
    const s = str(d).trim();
    if (!s) return null;
    const neg = /^[-−▼↓]/.test(s) || (typeof d === "number" && d < 0);
    const pos = /^[+▲↑]/.test(s) || (typeof d === "number" && d > 0);
    const good = goodWhen === "none" ? false : goodWhen === "down" ? neg : pos, bad = goodWhen === "none" ? false : goodWhen === "down" ? pos : neg;
    const tn = good ? TONES.success : bad ? TONES.danger : TONES.neutral;
    const label = typeof d === "number" ? (d > 0 ? "+" : "") + L.fmtNumber(d) + "%" : s.replace(/^-/, "−");
    return ui.text(label, { key, size: 12, weight: "semibold", color: tn.ink, tabular: true });
  }
  function metricText(v) {
    return typeof v === "number" && Math.abs(v) >= 1000 ? group(v) : str(v);
  }
  function metricSize(s, per) {
    const len = str(s).length;
    if (len >= 12 || (per >= 4 && len >= 9)) return { size: 20, lineHeight: 25 };
    if (len >= 8 || (per >= 3 && len >= 7)) return { size: 24, lineHeight: 29 };
    return { size: 30, lineHeight: 34 };
  }
  function metricValue(v, key, style, per) {
    const s = metricText(v);
    const n = typeof v === "number" ? v : num((s.match(/-?[\d.,]+/) || ["0"])[0]);
    const sz = metricSize(s, per || 0);
    return ui.metric(Object.assign({ key, value: n, text: s }, style || { size: sz.size, weight: "semibold", color: "text-strong", tabular: true, lineHeight: sz.lineHeight }));
  }
  // Whether a trend goes the wrong way.
  function falls(trend, good) {
    const by = num(trend[trend.length - 1]) - num(trend[0]);
    return good === "none" ? false : good === "down" ? by > 0 : by < 0;
  }
  function metricItem(a, path, per) {
    const isOpts = (v) => isTable(v) && !Array.isArray(v) && !v.comp && !v.action;
    const opts = a.map(unbind).find(isOpts) || {}, ar = a.map(unbind).filter((v) => !isOpts(v)), good = goodOf(opts, ar[0]);
    const delta = ar[2];
    const trend = Array.isArray(ar[3]) ? ar[3] : Array.isArray(ar[2]) ? ar[2] : null;
    const note = typeof ar[3] === "string" ? ar[3] : null;
    const valueRow = [metricValue(ar[1], path + ".v", null, per)];
    if (delta !== undefined && delta !== null && !Array.isArray(delta)) valueRow.push(deltaChip(delta, path + ".d", good));
    const kids = [
      text(ar[0], S.eyebrow, { key: path + ".l", wrap: true, shrink: true }),
      ui.row({ key: path + ".r", gap: 8, align: "center", wrap: true, w: "full" }, valueRow.filter(Boolean)),
    ];
    if (note) kids.push(text(note, S.caption, { key: path + ".n", wrap: true, shrink: true }));
    if (trend && trend.length > 1) {
      const svg = charts.sparkline({ values: trend.map(num), color: h.color(falls(trend, good) ? P.danger : P.primary), bg: P.chartBg });
      const id = h.svg(svg);
      if (id) kids.push(image({ key: path + ".sp", image: id, w: 120, h: 36, fit: "contain", label: saidTrend(trend) }));
    }
    return ui.col({ key: path, gap: 4, grow: 1, shrink: true, minW: 0 }, kids);
  }
  C.Metric = (a, path) => metricItem(a, path, 0);
  C.Stat = C.Metric;
  C.Metrics = (a, path) => {
    const isMetric = (v) => isTable(v) && (v.comp === "Metric" || v.comp === "Stat");
    const argsOf = (v) => (Array.isArray(v.args) ? v.args : []);
    // Draw non-Metric children first so the ones that render nothing do not take a column.
    const entries = listOf(unbind(a[0])).map((x, i) => {
      const v = unbind(x);
      return isMetric(v) ? { i, m: v } : { i, n: node(x, path + "." + i) };
    }).filter((e) => e.m || e.n);
    const maxLen = entries.reduce((m, e) => (e.m ? Math.max(m, metricText(unbind(argsOf(e.m)[1])).length) : m), 0);
    // Avoid squeezing 3-4 wide monospace values onto one row where ui.metric overlaps neighbors.
    let per = entries.length <= 4 ? entries.length : entries.length === 6 ? 3 : 4;
    if (per >= 4 && maxLen >= 8) per = 2;
    else if (per === 3 && maxLen >= 11) per = 2;
    const nodes = entries.map((e) => (e.m ? metricItem(argsOf(e.m), path + "." + e.i, per) : e.n)).filter(Boolean);
    const rows = [];
    for (let i = 0; i < nodes.length; i += per) {
      const cells = nodes.slice(i, i + per);
      while (cells.length < per) cells.push(ui.box({ key: path + ".e" + (i + cells.length), grow: 1, w: 0 }));
      rows.push(ui.row({ key: path + ".r" + i, gap: 24, w: "full", align: "start", wrap: true }, cells));
    }
    return col(path, 20, rows);
  };
  C.Stats = C.Metrics;

  C.Progress = (a, path) => {
    const ar = a.map(unbind);
    const numeric = typeof ar[0] === "number";
    const label = numeric ? "" : str(ar[0]);
    const pct = numeric ? ar[0] : num(ar[1]);
    const val = (numeric ? ar[1] : ar[2]);
    const tone = numeric ? ar[2] : ar[3];
    const tn = tone ? toneOf(tone, "accent") : TONES.accent;
    const kids = [];
    kids.push(ui.row({ key: path + ".r", w: "full", gap: 8, align: "center" }, [
      label ? text(label, { size: 12.5, color: "text-base", weight: "medium" }, { key: path + ".l", grow: 1, shrink: true, truncate: true }) : ui.spacer({ key: path + ".sp" }),
      text(val !== undefined && val !== null && !isTone(val) ? str(val) : Math.round(Math.max(0, Math.min(100, pct))) + "%", { size: 12, color: "text-weak", tabular: true, mono: true }, { key: path + ".v" }),
    ]));
    kids.push(bar(pct, path + ".bar", tn.fg === "text-weak" ? P.primary : tn.fg, 6));
    return col(path, 6, kids);
  };
  C.Meter = C.Progress;

  function ring(a, path, size) {
    const ar = a.map(unbind);
    const numeric = typeof ar[0] === "number";
    const label = numeric ? "" : str(ar[0]);
    const pct = Math.max(0, Math.min(100, numeric ? ar[0] : num(ar[1])));
    const val = numeric ? ar[1] : ar[2];
    const tone = numeric ? ar[2] : ar[3];
    const sz = size || 64;
    const tn = tone ? toneOf(tone, "accent") : TONES.accent;
    return ui.col({ key: path, gap: 6, align: "center" }, [
      ui.box({ key: path + ".b", w: sz, h: sz }, [
        ui.progressCircle({ key: path + ".c", percentage: pct, appearance: "indicator", size: sz, strokeWidth: 3, progress: tn.fg === "text-weak" ? P.primary : tn.fg, track: P.track }),
        ui.box({ key: path + ".m", w: sz, h: sz, center: true }, [ui.text(val !== undefined && val !== null && !isTone(val) ? str(val) : Math.round(pct) + "%", { size: Math.round(sz * 0.22), weight: "semibold", color: "text-strong", tabular: true, mono: true })]),
      ]),
      label ? text(label, S.muted, { key: path + ".l", textAlign: "center" }) : null,
    ].filter(Boolean));
  }
  C.Ring = (a, path) => ring(a, path, 64);
  C.Donut = (a, path) => {
    const ar = a.map(unbind);
    if (Array.isArray(ar[0]) || Array.isArray(ar[1]) || (isTable(ar[0]) && !ar[0].comp)) return donutChart(a, path);
    return ring(a, path, 72);
  };
  C.DonutChart = (a, path) => donutChart(a, path);
  C.PieChart = C.DonutChart;
  C.Gauge = (a, path) => {
    const ar = a.map(unbind);
    const numeric = typeof ar[0] === "number";
    const label = numeric ? "" : str(ar[0]);
    const pct = Math.max(0, Math.min(100, numeric ? ar[0] : num(ar[1])));
    const val = numeric ? ar[1] : ar[2];
    const tone = numeric ? ar[2] : ar[3];
    const tn = tone ? toneOf(tone, "accent") : pct >= 85 ? TONES.danger : pct >= 65 ? TONES.warning : TONES.accent;
    const id = h.svg(charts.gauge({ value: pct / 100, color: h.color(tn.fg === "text-weak" ? P.primary : tn.fg), track: h.color(P.track) }));
    return ui.col({ key: path, gap: 2, align: "center" }, [
      ui.box({ key: path + ".b", w: 160, h: 120 }, [
        id ? image({ key: path + ".img", image: id, w: 160, h: 120, fit: "contain", label: (label ? label + " " : "") + Math.round(pct) + "%" }) : null,
        ui.col({ key: path + ".m", w: 160, h: 120, center: true, pt: 14 }, [
          ui.text(val !== undefined && val !== null && !isTone(val) ? str(val) : Math.round(pct) + "%", { size: 24, weight: "semibold", color: "text-strong", tabular: true, mono: true }),
        ]),
      ].filter(Boolean)),
      label ? text(label, S.muted, { key: path + ".l" }) : null,
    ].filter(Boolean));
  };

  C.BarList = (a, path) => {
    const hasTitle = typeof unbind(a[0]) === "string";
    const pairs = pairsOf(unbind(hasTitle ? a[1] : a[0]));
    const top = Math.max(0, ...pairs.map((p) => p.value));
    const max = top > 0 ? top : 1;
    const rows = pairs.map((p, i) => col(path + "." + i, 5, [
      ui.row({ key: path + ".h" + i, w: "full", gap: 8 }, [
        text(p.label, { size: 12.5, color: "text-weak" }, { key: path + ".l" + i, grow: 1, shrink: true, truncate: true }),
        text(typeof p.raw === "string" ? p.raw : Math.abs(p.value) >= 1000 ? group(p.value) : L.fmtNumber(p.value), { size: 14, weight: "semibold", color: "text-strong", tabular: true }, { key: path + ".v" + i }),
      ]),
      bar(p.value / max * 100, path + ".b" + i, i === 0 ? P.primary : SERIES[0], 4),
    ]));
    return col(path, 10, (hasTitle ? [text(unbind(a[0]), S.heading, { key: path + ".t" })] : []).concat(rows));
  };
  C.ShareBar = (a, path) => {
    const pairs = pairsOf(unbind(a[0]));
    const total = Math.max(1e-9, pairs.reduce((s, p) => s + Math.max(0, p.value), 0));
    const items = pairs.map((p, i) => ({ label: p.label, value: Math.round(p.value / total * 100) + "%", color: SERIES[i % SERIES.length], share: p.value / total * 100 }));
    return col(path, 8, [
      ui.row({ key: path + ".bar", h: 10, w: "full", gap: 2, radius: 5, clip: 5 }, items.map((it, i) => ui.box({ key: path + ".s" + i, h: 10, fill: it.color, grow: Math.max(it.share, 0.0001), layout: true }))),
      legend(items, path + ".lg"),
    ]);
  };
  C.BarChart = (a, path) => barChart(a.map((x) => unbind(x)), path);
  C.ColumnChart = C.BarChart;
  C.LineChart = (a, path) => lineLike(a.map((x) => unbind(x)), path, false);
  C.AreaChart = (a, path) => lineLike(a.map((x) => unbind(x)), path, true);
  C.StackedBarChart = (a, path) => stackedChart(a.map((x) => unbind(x)), path);
  C.ScatterChart = (a, path) => scatterChartComp(a.map((x) => unbind(x)), path);
  C.FunnelChart = (a, path) => funnelChartComp(a.map((x) => unbind(x)), path);
  C.Heatmap = (a, path) => heatmapChartComp(a.map((x) => unbind(x)), path);
  C.Sparkline = (a, path) => {
    const vals = listOf(unbind(a[0])).map(num);
    if (vals.length < 2) return null;
    const id = h.svg(charts.sparkline({ values: vals, color: h.color(toneOf(unbind(a[1]), "accent").fg === "text-weak" ? P.primary : toneOf(unbind(a[1]), "accent").fg), bg: P.chartBg }));
    return id ? image({ key: path, image: id, w: 120, h: 36, fit: "contain", label: saidTrend(vals) }) : null;
  };

  // Table shell: one opaque surface, so a table reads the same over any wallpaper. Narrow tables fill
  // the card (no scroll container); wide tables scroll behind a 24 pt soft trailing fade, matching the
  // Desktop Markdown table treatment in opencode v2.7.0 (PR #76767, TableFade::Pt24).
  const TABLE_FADE = 24;
  // A row's side padding. In a wide table the last column ends before the fade, which never covers it.
  function rowPad(ncols) {
    if (inPane) return { px: 2 };
    return ncols > 4 ? { pl: 14, pr: TABLE_FADE + 2 } : { px: 14 };
  }
  function tableShell(path, table, ncols) {
    if (ncols <= 4) return ui.frame(shell({ key: path, w: "full", radius: 12, border: P.line, fill: P.panel, clip: 12 }), [table]);
    const scroll = ui.frame(shell({ key: path + ".scroll", w: "full", scrollX: true }), [table]);
    if (inPane) return ui.frame(shell({ key: path, w: "full" }), [scroll]);
    // The fade is pinned to the card viewport, not the scrolling content; angle 90 is left-to-right.
    const fade = ui.frame({ key: path + ".fade", w: TABLE_FADE, pin: { right: 0, top: 0, bottom: 0 },
      gradient: [alpha(P.panel, 0), alpha(P.panel, 1)], angle: 90, raise: true }, []);
    return ui.frame({ key: path, w: "full", radius: 12, border: P.line, fill: P.panel, clip: 12, direction: "box" }, [scroll, fade]);
  }
  // "$0,11" / "1.240,50" / "12%" -> number, or null when the cell is not numeric.
  function cellNumber(v) {
    let raw = unbind(v);
    if (isTable(raw) && raw.comp && Array.isArray(raw.args)) raw = unbind(raw.args[0]); // Badge("€9", …)
    const txt = str(raw).trim();
    if (!/^[\s$€£+\-−]*[\d.,]+\s*(%|[KMB]|ms|s|x)?$/.test(txt)) return null;
    let n = txt.replace(/−/g, "-").replace(/[^\d.,\-]/g, "");
    const neg = n.startsWith("-"); n = n.replace(/-/g, "");
    if (n.includes(",") && n.includes(".")) n = n.lastIndexOf(",") > n.lastIndexOf(".") ? n.replace(/\./g, "").replace(",", ".") : n.replace(/,/g, "");
    else if (n.includes(",")) n = /^\d{1,3}(,\d{3})+$/.test(n) && !/^0,/.test(n) ? n.replace(/,/g, "") : n.replace(",", ".");
    else if ((n.match(/\./g) || []).length > 1) n = n.replace(/\./g, "");
    const x = parseFloat(n) * ({ K: 1e3, M: 1e6, B: 1e9 }[txt.slice(-1)] || 1);
    return isFinite(x) ? (neg ? -x : x) : null;
  }
  // Placeholders are excluded from the numeric denominator, as in the host's table_fmt.rs (PR #76767).
  const TABLE_PLACEHOLDER = /^(?:—|–|n\/a|na|not run|skipped|tbd|never|none|\s*)$/i;
  function numericColumn(rows, c) {
    let seen = false;
    for (let i = 1; i < rows.length; i++) {
      const v = rows[i] && rows[i][c];
      if (v === undefined || v === null || TABLE_PLACEHOLDER.test(str(unbind(v)).trim())) continue;
      if (cellNumber(v) === null) return false;
      seen = true;
    }
    return seen;
  }
  // Table(columns, rows, {striped, compact, caption, total, highlight}?). highlight: "min" | "max" (best
  // value per column) or "rowmin" | "rowmax" (best value per row, e.g. the cheapest provider).
  C.Table = (a, path) => {
    const ar = a.map(unbind);
    let opts = {};
    for (let i = 1; i < ar.length; i++) if (isTable(ar[i]) && !Array.isArray(ar[i]) && !ar[i].comp) { opts = ar[i]; ar.splice(i, 1); break; }
    let rows;
    if (Array.isArray(ar[0]) && Array.isArray(ar[1]) && ar[0].every((x) => !Array.isArray(x)) && (ar[1].length === 0 || Array.isArray(ar[1][0]) || isTable(ar[1][0]))) {
      const head = ar[0].map(str);
      rows = [head].concat(ar[1].map((r) => Array.isArray(r) ? r : head.map((k) => isTable(r) ? r[k] : "")));
    } else rows = listOf(ar[0]).map((r) => Array.isArray(r) ? r : isTable(r) ? Object.values(r) : [r]);
    if (!rows.length) return null;
    const ncols = Math.max(...rows.map((r) => r.length));
    const numericCol = [];
    for (let c = 0; c < ncols; c++) numericCol[c] = numericColumn(rows, c);
    const striped = opts.striped === true, compact = opts.compact === true, total = opts.total === true;
    const hl = ["min", "max", "rowmin", "rowmax"].includes(String(opts.highlight || "").toLowerCase()) ? String(opts.highlight).toLowerCase() : "";
    // Best cell per column / per row (numeric cells only; the first column is the label).
    const best = new Set();
    if (hl) {
      const data = rows.slice(1, total && rows.length > 2 ? -1 : undefined);
      const pick = (cells) => {
        const vals = cells.map(([ri, c]) => [ri, c, cellNumber(data[ri - 1][c])]).filter((x) => x[2] !== null);
        if (vals.length < 2) return;
        const target = (hl.endsWith("max") ? Math.max : Math.min)(...vals.map((x) => x[2]));
        vals.forEach((x) => { if (x[2] === target) best.add(x[0] + "." + x[1]); });
      };
      if (hl.startsWith("row")) data.forEach((r, i) => pick(Array.from({ length: ncols - 1 }, (_, k) => [i + 1, k + 1])));
      else for (let c = 1; c < ncols; c++) pick(data.map((r, i) => [i + 1, c]));
    }
    const bodyCount = total && rows.length > 2 ? rows.length - 2 : rows.length - 1;
    const hiddenRows = Math.max(0, bodyCount - MAX_TABLE_ROWS);
    let shownRows = rows;
    if (hiddenRows > 0) {
      const totalRow = total && rows.length > 2 ? rows[rows.length - 1] : null;
      shownRows = [rows[0]].concat(rows.slice(1, 1 + MAX_TABLE_ROWS), totalRow ? [totalRow] : []);
    }
    // Content-aware column sizing (the host's Optimal solver, PR #76767): compact numeric columns,
    // wider label/prose columns, and a wide table scrolls only when its real minimums exceed the card.
    const cellGap = 12;
    const colMin = (c) => c === 0 ? 96 : numericCol[c] ? 68 : ncols > 4 ? 112 : 84;
    const minW = ncols > 4
      ? Array.from({ length: ncols }, (_, c) => colMin(c)).reduce((s, x) => s + x, 0) + 14 + TABLE_FADE + 2 + (ncols - 1) * cellGap
      : undefined;
    const growOf = (c) => c === 0 ? 2 : numericCol[c] ? 0.7 : 1.4;
    const py = compact ? 6 : 10;
    const body = shownRows.map((r, ri) => {
      const cells = [];
      const isTotal = total && ri === shownRows.length - 1 && ri > 0;
      for (let c = 0; c < ncols; c++) {
        const v = unbind(r[c]);
        const cellKey = path + ".c" + ri + "." + c;
        const isBest = best.has(ri + "." + c);
        const atomic = numericCol[c] && ri > 0;
        const ink = isBest ? P.primaryInk : (c === 0 || isTotal) ? "text-strong" : "text-base";
        const weight = (c === 0 || isBest || isTotal) ? "semibold" : "regular";
        const cell = isTable(v) && v.comp ? comp(v, cellKey + ".c") : text(v, ri === 0
          ? { size: 11.5, weight: "medium", color: "text-weak", wrap: true, shrink: true }
          : atomic
            ? { size: compact ? 12.5 : 13, color: ink, weight, tabular: true, noWrap: true, shrink: true }
            : { size: compact ? 12.5 : 13, color: ink, weight, wrap: true, shrink: true },
          { key: cellKey + ".t", textAlign: numericCol[c] ? "end" : "start", w: "full", ...(atomic ? { noWrap: true } : { wrap: true }), shrink: true, selectable: ri > 0 });
        cells.push(ui.row({ key: cellKey, grow: growOf(c), w: 0, minW: colMin(c), shrink: true, justify: numericCol[c] ? "end" : "start", align: "center" }, [cell]));
      }
      const fr = { key: path + ".r" + ri, direction: "row", w: "full", ...rowPad(ncols), py: ri === 0 ? (compact ? 6 : 9) : py, gap: 12, align: "center" };
      if (ri === 0) { fr.borderSides = [0, 0, 1, 0]; fr.border = P.lineStrong; }
      else {
        fr.borderSides = [ri > 1 ? 1 : 0, 0, 0, 0]; fr.border = P.line; fr.hover = P.hover;
        if (striped && ri % 2 === 0) fr.fill = P.tile;
        if (isTotal) { fr.borderSides = [1, 0, 0, 0]; fr.fill = P.tile; }
      }
      return ui.frame(fr, cells);
    });
    if (hiddenRows > 0) body.push(ui.frame({ key: path + ".more", direction: "row", w: "full", ...rowPad(ncols), py, gap: 12, align: "center", borderSides: [1, 0, 0, 0], border: P.line }, [text(t("moreRows", { n: hiddenRows }), S.muted, { key: path + ".more.t" })]));
    const table = ui.frame({ key: path + ".t", w: "full", minW, direction: "col" }, body);
    const box = tableShell(path + (opts.caption ? ".box" : ""), table, ncols);
    if (!opts.caption) return box;
    return col(path, 6, [box, text(str(opts.caption), S.caption, { key: path + ".cap" })]);
  };
  C.Comparison = (a, path) => C.KeyValue([pairsOf(unbind(a[0])).map((p) => [p.label, p.raw !== undefined && p.raw !== null ? p.raw : p.value])], path);

  // Actions and forms ---------------------------------------------------------
  // Our own buttons: a solid accent for the main action (a gradient in themes that set primary2), glass for the rest.
  function button(key, label, opts) {
    const o = opts || {};
    const v = o.variant || "secondary";
    const primary = v === "primary" || o.active;
    const danger = v === "danger";
    const ink = primary ? P.onPrimary : danger ? P.dangerInk : "text-strong";
    const ic = o.icon ? iconName(o.icon) : null;
    const fr = {
      key, direction: "row", gap: 6, align: "center", justify: "center", h: o.small ? 28 : 34, px: o.small ? 10 : 14, radius: o.small ? 8 : 10,
      role: "button", focusable: !o.disabled, disabled: !!o.disabled, opacity: o.disabled && !o.active ? 0.45 : 1,
      pressScale: 0.97, hoverTransition: 0.12, onPress: o.disabled && !o.keepPress ? undefined : o.onPress,
    };
    if (primary) { if (P.primary2 === P.primary) fr.fill = P.solid; else { fr.gradient = [P.solid, P.solid2]; fr.angle = 90; fr.shadow = "raised"; } }
    else if (danger) { fr.fill = P.dangerSoft; fr.hover = P.dangerSoft; }
    else if (v === "ghost") { fr.hover = P.hover; fr.press = P.press; }
    else { fr.fill = P.tile; fr.border = P.line; fr.hover = P.hover; fr.press = P.press; }
    return ui.frame(fr, [
      ic ? ui.icon(ic, { size: 14, color: ink }) : null,
      ui.text(str(label), { size: o.small ? 12 : 13, weight: "medium", color: ink, noWrap: true }),
    ].filter(Boolean));
  }
  C.Button = (a, path) => {
    const ar = a.map(unbind);
    const label = str(ar[0]);
    const action = a[1] !== undefined ? a[1] : label;
    const variant = str(ar[2] || "secondary").toLowerCase();
    const replies = h.isReply(action);
    const done = replies && answered(h.block);
    return button(path, label, {
      variant: variant === "submit" ? "primary" : variant === "destructive" ? "danger" : variant, icon: ar[3],
      disabled: !resets(action) && (done || isLocked()), active: done && chosen(h.block, label),
      onPress: () => { if (!resets(action) && (isLocked() || (h.isReply(action) && answered(h.block)))) return; h.run(h.block, action, label); },
    });
  };
  C.Submit = (a, path) => {
    const ar = a.map(unbind);
    const label = str(ar[0] || t("send"));
    const action = a[1] !== undefined ? a[1] : label;
    for (const fc of formStack) fc.sawSubmit = true;
    const ctx = formStack.length ? formStack[formStack.length - 1] : null;
    const bad = scopeBad(ctx);
    if (!ctx) loose.push(bad.required);
    const done = h.isReply(action) && answered(h.block);
    const lockedNow = isLocked();
    // Inside a Form: disabled while a required field is empty/invalid. The press handler stays
    // (keepPress) so a press with errors can still mark every field and send nothing.
    return button(path, label, {
      variant: "primary", icon: ar[2],
      disabled: done || lockedNow || bad.required, keepPress: !!ctx && bad.required && !lockedNow && !done,
      active: done && chosen(h.block, label),
      onPress: () => {
        if (isLocked() || (h.isReply(action) && answered(h.block))) return;
        const nowBad = scopeBad(ctx);
        if (nowBad.any) {
          if (ctx && ctx.isForm !== false) markAttempt(ctx);
          else markTouched(nowBad.entries);
          return;
        }
        h.run(h.block, action, label);
      },
    });
  };
  C.Actions = (a, path) => ui.row({ key: path, gap: 8, w: "full", wrap: true, align: "center", enter: "fade" }, kidsOf(a[0], path));

  // Choice cards: ChatGPT's "pick one" list. Strings or Option(title, desc, icon, action).
  function optionCards(list, path, title) {
    const items = listOf(unbind(list));
    const block = h.block;
    const kids = items.map((x, i) => {
      const v = unbind(x);
      const ar = isTable(v) && v.comp ? v.args.map(unbind) : Array.isArray(v) ? v : [str(v)];
      const rawAction = isTable(v) && v.comp ? v.args[3] : undefined;
      const label = str(ar[0]);
      const action = rawAction !== undefined ? rawAction : label;
      const isPicked = chosen(block, label);
      const locked = isLocked();
      const lead = ar[2] ? iconTile(ar[2], path + ".i" + i, isPicked ? P.primary : undefined) : null;
      const trail = isPicked
        ? ui.icon("circle-check-bold", { size: 18, color: P.primary })
        : ui.box({ key: path + ".a" + i, revealOnHover: !locked && !inPane }, [ui.icon("arrow-right", { size: 14, color: "icon-weak" })]);
      return pressable(path + "." + i, [
        lead,
        ui.col({ key: path + ".w" + i, gap: 2, grow: 1, shrink: true }, [
          text(label, { size: 13.5, weight: "medium", color: "text-strong" }),
          ar[1] ? text(ar[1], S.muted) : null,
        ].filter(Boolean)),
        locked && !isPicked ? null : trail,
      ].filter(Boolean), locked ? undefined : () => h.run(block, action, label), {
        border: isPicked ? P.primary : inPane ? (i > 0 ? P.line : undefined) : undefined, fill: isPicked ? P.primarySoft : undefined,
        opacity: locked && !isPicked ? 0.7 : 1, disabled: locked, layout: true,
      });
    });
    if (title) kids.unshift(text(title, S.heading, { key: path + ".t" }));
    return col(path, inPane ? 0 : 8, kids);
  }
  function multiChoice(a, path) {
    // Choice(título?, [opciones], {multi: true}): toggleable cards + an «Enviar» button that
    // sends the picked labels joined by ", ". An optional $lista stores the picks too.
    let title = null, bind = null, bindArg = null;
    const items = [];
    for (const x of a) {
      if (bindingOf(x)) { bind = bindingOf(x); bindArg = x; }
      else if (Array.isArray(unbind(x)) && !items.length) items.push(...unbind(x));
      else if (title === null && typeof unbind(x) === "string") title = str(unbind(x));
    }
    const opts = items.map(optionOf).filter((o) => o.label !== "");
    const selSnap = bind ? listOf(unbind(bindArg)).map(str) : listOf(loc(path, "sel") || []).map(str);
    const getSel = () => liveList(bind, path, selSnap);
    const toggle = (label) => {
      if (isLocked()) return;
      setLoc(path, "touched", true);
      const cur = getSel();
      const next = cur.indexOf(label) >= 0 ? cur.filter((v) => v !== label) : cur.concat([label]);
      if (bind) h.setVar(bind, next); else setLoc(path, "sel", next);
    };
    const lockedNow = isLocked();
    const cards = opts.map((o, i) => {
      const picked = selSnap.indexOf(o.label) >= 0;
      const lead = o.icon ? iconTile(o.icon, path + ".i" + i, picked ? P.primary : undefined) : null;
      const trail = picked
        ? ui.icon("circle-check-bold", { size: 18, color: P.primary })
        : ui.box({ key: path + ".a" + i, revealOnHover: !lockedNow && !inPane }, [ui.icon("arrow-right", { size: 14, color: "icon-weak" })]);
      return pressable(path + "." + i, [
        lead,
        ui.col({ key: path + ".w" + i, gap: 2, grow: 1, shrink: true }, [
          text(o.label, { size: 13.5, weight: "medium", color: "text-strong" }),
          o.desc ? text(o.desc, S.muted) : null,
        ].filter(Boolean)),
        trail,
      ].filter(Boolean), lockedNow ? undefined : () => toggle(o.label), {
        border: picked ? P.primary : inPane ? (i > 0 ? P.line : undefined) : undefined, fill: picked ? P.primarySoft : undefined,
        opacity: lockedNow && !picked ? 0.7 : 1, disabled: lockedNow, layout: true,
      });
    });
    const send = button(path + ".send", t("send"), {
      variant: "primary", disabled: selSnap.length === 0 || lockedNow, keepPress: !lockedNow,
      onPress: () => {
        if (isLocked()) return;
        const cur = getSel();
        const picked = opts.map((o) => o.label).filter((l) => cur.indexOf(l) >= 0);
        if (!picked.length) return;
        const msg = picked.join(", ");
        h.run(h.block, msg, msg);
      },
    });
    const kids = [];
    if (title) kids.push(text(title, S.heading, { key: path + ".t" }));
    return col(path, 8, kids.concat(cards, [send]));
  }
  C.Choice = (a, path) => {
    const peeled = peelOpts(a);
    const co = peeled.opts || {};
    if (co.multi === true || co.multi === "true" || co.multi === 1) return multiChoice(peeled.args, path);
    const aa = peeled.args;
    const hasTitle = typeof unbind(aa[0]) === "string" && aa.length > 1;
    return optionCards(hasTitle ? aa[1] : aa[0], path, hasTitle ? str(unbind(aa[0])) : null);
  };
  C.Options = C.Choice;
  C.OptionList = C.Choice;
  C.Option = (a, path) => optionCards([{ comp: "Option", args: a }], path, null);

  // Suggested follow-ups: quiet pills that send their text.
  C.Suggestions = (a, path) => {
    const items = listOf(unbind(a[0])).map(str).filter(Boolean);
    const block = h.block;
    return ui.row({ key: path, gap: 8, wrap: true, w: "full" }, items.map((s, i) => {
      const picked = chosen(block, s);
      const locked = isLocked();
      return ui.frame({
        key: path + "." + i, direction: "row", gap: 6, align: "center", px: 12, h: 30, radius: 999,
        border: picked ? P.primary : P.lineStrong, fill: picked ? P.primarySoft : P.photo ? P.tile : undefined,
        hover: locked ? undefined : P.hover, press: locked ? undefined : P.press,
        focusable: !locked, role: "button", disabled: locked, opacity: locked && !picked ? 0.7 : 1, pressScale: 0.97,
        onPress: locked ? undefined : () => h.run(block, s, s),
      }, [
        ui.icon(picked ? "check-small" : "arrow-up-right", { size: 13, color: picked ? P.primary : "icon-weak" }),
        ui.text(s, { size: 12.5, color: picked || P.photo ? "text-strong" : "text-base", noWrap: true }),
      ]);
    }));
  };
  C.FollowUps = C.Suggestions;

  C.Segmented = (a, path) => {
    const ar = a.map(unbind);
    const hasLabel = typeof ar[0] === "string" && Array.isArray(ar[1]);
    const opts = listOf(hasLabel ? ar[1] : ar[0]).map(str);
    const bindArg = hasLabel ? a[2] : a[1];
    const bind = bindingOf(bindArg);
    const val = bind ? str(unbind(bindArg)) : (h.local(path, "v") || (h.block.answered ? h.block.answered.choice : ""));
    const pick = (v) => {
      if (isLocked()) return;
      setLoc(path, "touched", true);
      if (bind) h.setVar(bind, v); else { h.setLocal(path, "v", v); h.run(h.block, v, v); }
    };
    const seg = segmented(opts, val, pick, path + ".s", isLocked());
    const line = ui.row({ key: path + ".r", w: "full" }, [seg]);
    return hasLabel ? col(path, 6, [fieldLabel(ar[0], path + ".l"), line]) : ui.row({ key: path, w: "full" }, [seg]);
  };

  C.Form = (a, path) => {
    const tl = titled(a);
    const ctx = { path, fields: new Map(), prev: null, sawSubmit: false, isForm: true };
    const buildPass = () => {
      const kids = [];
      if (tl.title) kids.push(ui.col({ key: path + ".h", gap: 2 }, [text(tl.title, S.heading), tl.subtitle ? text(tl.subtitle, S.muted) : null].filter(Boolean)));
      for (const x of tl.rest) kids.push(...kidsOf(x, path + ".k" + kids.length));
      return kids;
    };
    formStack.push(ctx);
    let kids;
    try { kids = buildPass(); } finally { formStack.pop(); }
    // A Submit may sit before its fields: only then render again, now knowing every field, so
    // its disabled state is right on the first paint. Editors and local state are reused.
    if (ctx.sawSubmit && ctx.fields.size) {
      ctx.prev = new Map(ctx.fields);
      ctx.fields = new Map();
      formStack.push(ctx);
      try { kids = buildPass(); } finally { formStack.pop(); }
    }
    return col(path, 12, kids);
  };

  function inputArgs(a) {
    // Input("Label", $var, "Placeholder", {required: true, type: "email", …}) | Input("Placeholder") | Input($var, "Placeholder")
    const peeled = peelOpts(a);
    const o = valOpts(peeled.opts);
    let label = null, bind = null, placeholder = "", initial = "";
    const rest = [];
    for (const x of peeled.args) { if (bindingOf(x)) { bind = bindingOf(x); initial = unbind(x); } else rest.push(unbind(x)); }
    if (bind) { label = rest[0] !== undefined ? str(rest[0]) : null; placeholder = rest[1] !== undefined ? str(rest[1]) : ""; }
    else if (rest.length >= 2) { label = str(rest[0]); placeholder = str(rest[1]); }
    else placeholder = str(rest[0] || "");
    return { label, bind, placeholder, initial, opts: o };
  }
  function input(a, path, multiline) {
    const o = inputArgs(a);
    const opts = o.opts;
    const ed = editorFor(h.block, path, o.initial, o.bind);
    const getVal = () => { try { return ed && ed.Text ? ed.Text() : str(o.initial); } catch (e) { return str(o.initial); } };
    const secret = !!opts && opts.type === "password";
    if (secret && h.secret) h.secret(o.bind || path);
    const ctxPaths = formStack.map((fc) => fc.path);
    if (hasValRules(opts)) regField(path, opts, getVal);
    const err = opts ? validateValue(getVal(), opts) : "";
    const showErr = err && attemptShown(path, ctxPaths) ? err : "";
    const lockedNow = isLocked();
    const field = fieldNode({
      key: path + ".f", editor: ed, w: "full", placeholder: o.placeholder, multiline: multiline || undefined, minH: multiline ? 72 : undefined,
      invalid: showErr ? true : undefined,
      secure: opts && opts.type === "password" ? true : undefined,
      icon: opts && opts.type === "search" ? "magnifying-glass" : undefined,
      clearable: opts && opts.type === "search" ? true : undefined,
      disabled: lockedNow || undefined,
      onSubmit: o.bind ? undefined : (ev) => {
        if (isLocked()) return;
        const v = (ev && ev.text) || ed.Text();
        if (opts && validateValue(v, opts)) { setLoc(path, "touched", true); return; }
        if (str(v).trim()) { ed.SetText(""); h.run(h.block, str(v), secret ? "••••" : str(v)); }
      },
    });
    const errN = showErr ? errNode(showErr, path + ".e") : null;
    if (o.label || errN) return col(path, 6, [o.label ? fieldLabel(o.label, path + ".l") : null, field, errN].filter(Boolean));
    return ui.box({ key: path, w: "full" }, [field]);
  }
  C.Input = (a, path) => input(a, path, false);
  C.TextField = C.Input;
  C.TextArea = (a, path) => input(a, path, true);

  C.Select = (a, path) => {
    const peeled = peelOpts(a);
    const vopts = valOpts(peeled.opts);
    let label = null, bind = null, cur = "", opts = [], bindArg = null;
    for (const x of peeled.args) {
      if (bindingOf(x)) { bind = bindingOf(x); bindArg = x; cur = str(unbind(x)); }
      else if (Array.isArray(unbind(x))) opts = unbind(x).map((o) => Array.isArray(o) ? { value: str(o[1] !== undefined ? o[1] : o[0]), label: str(o[0]) } : { value: str(o), label: str(o) });
      else if (label === null) label = str(unbind(x));
    }
    if (!bind) cur = h.local(path, "v") || "";
    const getVal = () => {
      if (!bind) return loc(path, "v") || "";
      try { if (h.block && h.block.vars && h.block.vars[bind] !== undefined) return str(h.block.vars[bind]); } catch (e) { }
      return str(unbind(bindArg));
    };
    const ctxPaths = formStack.map((fc) => fc.path);
    if (hasValRules(vopts)) regField(path, vopts, getVal);
    const err = vopts ? validateValue(getVal(), vopts) : "";
    const showErr = err && attemptShown(path, ctxPaths) ? err : "";
    const sel = ui.select({
      key: path + ".s", value: cur, options: opts, placeholder: t("choose"), w: "full",
      disabled: isLocked() || undefined,
      onChange: (ev) => {
        if (isLocked()) return;
        const v = ev && ev.value; if (v === undefined) return;
        setLoc(path, "touched", true);
        if (bind) h.setVar(bind, v); else { h.setLocal(path, "v", v); h.run(h.block, str(v), str(v)); }
      },
    });
    const errN = showErr ? errNode(showErr, path + ".e") : null;
    if (label || errN) return col(path, 6, [label ? fieldLabel(label, path + ".l") : null, sel, errN].filter(Boolean));
    return ui.box({ key: path, w: "full" }, [sel]);
  };

  function switchNode(key, on, onChange, disabled) {
    return ui.row({ key, w: 38, h: 22, radius: 11, pad: 2, fill: on ? P.primary : P.track, justify: on ? "end" : "start", align: "center",
      role: "switch", selected: on, focusable: !disabled, disabled: disabled || undefined, opacity: disabled ? 0.55 : undefined,
      onPress: disabled ? undefined : () => onChange(!on), hoverTransition: 0.15 }, [
      ui.box({ key: key + ".k", w: 18, h: 18, radius: 9, fill: P.knob, shadow: "raised", layout: true }),
    ]);
  }
  function tick(key, on, round) {
    return ui.box({ key, w: 18, h: 18, radius: round ? 9 : 5, center: true, mt: 1,
      fill: on && !round ? P.solid : undefined, border: on ? P.primary : P.lineStrong, borderWidth: 1.5 }, [
      on ? (round ? ui.box({ key: key + ".d", w: 8, h: 8, radius: 4, fill: P.primary }) : ui.icon("check-small", { size: 14, color: P.onPrimary })) : null,
    ].filter(Boolean));
  }
  function tickRow(key, label, desc, on, round, onPress, disabled) {
    return ui.row({ key, w: "full", gap: 10, align: "start", py: 3, focusable: !disabled, disabled: disabled || undefined, opacity: disabled ? 0.55 : undefined, role: round ? "radio" : "checkbox", selected: on, onPress: disabled ? undefined : onPress }, [
      tick(key + ".b", on, round),
      ui.col({ key: key + ".w", gap: 1, grow: 1, shrink: true }, [
        text(label, { size: 13.5, color: "text-strong", lineHeight: 20 }), desc ? text(desc, S.muted) : null,
      ].filter(Boolean)),
    ]);
  }
  C.Toggle = (a, path) => {
    const label = str(unbind(a[0]));
    const bind = bindingOf(a[1]);
    const on = bind ? !!unbind(a[1]) : (h.local(path, "on") !== undefined ? !!h.local(path, "on") : unbind(a[1]) === true);
    const desc = unbind(a[2]);
    return ui.row({ key: path, w: "full", gap: 12, align: "center" }, [
      ui.col({ key: path + ".w", grow: 1, gap: 2, shrink: true }, [text(label, { size: 13.5, color: "text-strong" }), desc ? text(desc, S.muted) : null].filter(Boolean)),
      switchNode(path + ".s", on, (v) => {
        if (isLocked()) return;
        setLoc(path, "touched", true);
        if (bind) h.setVar(bind, v); else h.setLocal(path, "on", v);
      }, isLocked()),
    ]);
  };
  C.Switch = C.Toggle;

  C.Checkbox = (a, path) => {
    const bind = bindingOf(a[1]);
    const on = bind ? !!unbind(a[1]) : !!h.local(path, "on");
    return tickRow(path, str(unbind(a[0])), unbind(a[2]) ? str(unbind(a[2])) : null, on, false, () => {
      if (isLocked()) return;
      setLoc(path, "touched", true);
      if (bind) h.setVar(bind, !on); else h.setLocal(path, "on", !on);
    }, isLocked());
  };

  C.Radio = (a, path) => {
    let label = null, bind = null, cur = "", opts = [];
    for (const x of a) {
      if (bindingOf(x)) { bind = bindingOf(x); cur = str(unbind(x)); }
      else if (Array.isArray(unbind(x))) opts = unbind(x);
      else if (label === null) label = str(unbind(x));
    }
    if (!bind) cur = h.local(path, "v") || "";
    const lockedNow = isLocked();
    const rows = opts.map((o, i) => {
      const ar = Array.isArray(o) ? o.map(unbind) : [str(unbind(o))];
      return tickRow(path + "." + i, str(ar[0]), ar[1] ? str(ar[1]) : null, cur === str(ar[0]), true, () => {
        if (isLocked()) return;
        setLoc(path, "touched", true);
        if (bind) h.setVar(bind, str(ar[0])); else h.setLocal(path, "v", str(ar[0]));
      }, lockedNow);
    });
    return col(path, 6, [label ? fieldLabel(label, path + ".l") : null].concat(rows).filter(Boolean));
  };
  C.RadioGroup = C.Radio;

  C.Checklist = (a, path) => {
    const hasTitle = typeof unbind(a[0]) === "string";
    const items = listOf(unbind(hasTitle ? a[1] : a[0]));
    const bindArg = hasTitle ? a[2] : a[1];
    const bind = bindingOf(bindArg);
    const state = bind ? listOf(unbind(bindArg)) : (h.local(path, "c") || []);
    const done = items.filter((_, i) => !!state[i]).length;
    const toggle = (i, v) => {
      if (isLocked()) return;
      setLoc(path, "touched", true);
      const next = items.map((_, j) => !!state[j]); next[i] = v;
      if (bind) h.setVar(bind, next); else h.setLocal(path, "c", next);
    };
    const lockedNow = isLocked();
    const rows = items.map((x, i) => {
      const v = unbind(x);
      const ar = Array.isArray(v) ? v.map(unbind) : [str(v)];
      return tickRow(path + "." + i, str(ar[0]), ar[1] ? str(ar[1]) : null, !!state[i], false, () => toggle(i, !state[i]), lockedNow);
    });
    const head = ui.row({ key: path + ".h", w: "full", gap: 8, align: "center" }, [
      hasTitle ? text(unbind(a[0]), S.heading, { grow: 1, shrink: true }) : ui.spacer({ key: path + ".sp" }),
      text(t("ofTotal", { done, total: items.length }), { size: 12, color: "text-weak", tabular: true, mono: true }),
    ]);
    return col(path, 10, [head, bar(items.length ? done / items.length * 100 : 0, path + ".bar", done === items.length && items.length ? P.success : P.primary, 4)].concat([col(path + ".l", 8, rows)]));
  };

  C.Stepper = (a, path) => {
    // Stepper("Personas", $n, 1, 8[, step][, {required: true, min, max}])
    const peeled = peelOpts(a);
    const args = peeled.args;
    const rawOpts = valOpts(peeled.opts);
    const label = str(unbind(args[0]));
    const bind = bindingOf(args[1]);
    const posMin = args[2] !== undefined ? num(unbind(args[2])) : undefined;
    const posMax = args[3] !== undefined ? num(unbind(args[3])) : undefined;
    const min = posMin !== undefined ? posMin : (rawOpts && rawOpts.min !== undefined && rawOpts.min !== null ? num(rawOpts.min) : -Infinity);
    const max = posMax !== undefined ? posMax : (rawOpts && rawOpts.max !== undefined && rawOpts.max !== null ? num(rawOpts.max) : Infinity);
    const step = args[4] !== undefined ? num(unbind(args[4])) || 1 : 1;
    const cur = bind ? num(unbind(args[1])) : (loc(path, "n") !== undefined ? num(loc(path, "n")) : num(unbind(args[1])));
    const lockedNow = isLocked();
    const effOpts = rawOpts ? Object.assign({}, rawOpts, {
      type: rawOpts.type || "number",
      min: rawOpts.min !== undefined && rawOpts.min !== null ? rawOpts.min : posMin,
      max: rawOpts.max !== undefined && rawOpts.max !== null ? rawOpts.max : posMax,
    }) : null;
    const getVal = () => {
      if (bind) {
        try { if (h.block && h.block.vars && h.block.vars[bind] !== undefined) return h.block.vars[bind]; } catch (e) { }
        return unbind(args[1]);
      }
      return loc(path, "n") !== undefined ? loc(path, "n") : unbind(args[1]);
    };
    const ctxPaths = formStack.map((fc) => fc.path);
    if (hasValRules(effOpts)) regField(path, effOpts, getVal);
    const err = effOpts ? validateValue(getVal(), effOpts) : "";
    const showErr = err && attemptShown(path, ctxPaths) ? err : "";
    const set = (v) => {
      if (isLocked()) return;
      setLoc(path, "touched", true);
      const n = Math.max(min, Math.min(max, Math.round(v * 1000) / 1000));
      if (bind) h.setVar(bind, n); else h.setLocal(path, "n", n);
    };
    const row = ui.row({ key: path, w: "full", gap: 12, align: "center" }, [
      text(label, { size: 13.5, color: "text-strong" }, { key: path + ".l", grow: 1, shrink: true }),
      ui.row({ key: path + ".c", gap: 2, align: "center", radius: 8, fill: P.tile, pad: 2 }, [
        ui.iconButton({ key: path + ".m", icon: "minus", label: t("altStepperDec"), size: "small", disabled: lockedNow || cur <= min, onPress: () => set(cur - step) }),
        ui.metric({ key: path + ".v", value: cur, text: L.fmtNumber(cur), size: 13, weight: "semibold", color: "text-strong", minW: 28 }),
        ui.iconButton({ key: path + ".p", icon: "plus", label: t("altStepperInc"), size: "small", disabled: lockedNow || cur >= max, onPress: () => set(cur + step) }),
      ]),
    ]);
    return showErr ? col(path + ".w", 6, [row, errNode(showErr, path + ".e")]) : row;
  };

  C.Slider = (a, path) => {
    // Slider("Label", $var, min?, max?, step?, {showValue: true, size: "small"|"normal"|"large"}?)
    // ui.slider is controlled: dragging updates a transient local value so the thumb moves,
    // and the bound $var/@var is written only when the host reports committed.
    const peeled = peelOpts(a);
    const opts = peeled.opts || {};
    let label = null, bind = null, bindArg = null;
    const rest = [];
    for (const x of peeled.args) {
      if (!bind && bindingOf(x)) { bind = bindingOf(x); bindArg = x; }
      else rest.push(unbind(x));
    }
    const numLike = (v) => typeof v === "number" || (typeof v === "string" && /^\s*[+-]?[\d.,]+\s*$/.test(v));
    const nums = [];
    for (const v of rest) {
      if (numLike(v)) nums.push(num(v));
      else if (label === null && v !== undefined && v !== null && str(v) !== "") label = str(v);
    }
    const loRaw = nums[0] !== undefined ? nums[0] : (opts.min !== undefined && opts.min !== null ? num(opts.min) : 0);
    const hiRaw = nums[1] !== undefined ? nums[1] : (opts.max !== undefined && opts.max !== null ? num(opts.max) : 100);
    const min = Math.min(loRaw, hiRaw), max = Math.max(loRaw, hiRaw);
    const stepRaw = nums[2] !== undefined ? nums[2] : (opts.step !== undefined && opts.step !== null ? num(opts.step) : 1);
    const step = stepRaw > 0 ? stepRaw : 1;
    const showValue = opts.showValue !== false;
    const lockedNow = isLocked();
    const drag = loc(path, "drag");
    const stored = drag !== undefined && drag !== null ? num(drag)
      : bind ? num(unbind(bindArg))
      : (loc(path, "v") !== undefined && loc(path, "v") !== null ? num(loc(path, "v")) : min);
    const cur = Math.max(min, Math.min(max, stored));
    const onChange = (ev) => {
      if (isLocked()) return;
      const raw = ev && ev.numberValue !== undefined && ev.numberValue !== null ? num(ev.numberValue)
        : ev && ev.value !== undefined && ev.value !== null ? num(ev.value) : NaN;
      if (!Number.isFinite(raw)) return;
      const n = Math.max(min, Math.min(max, raw));
      if (!(ev && ev.committed === true)) { setLoc(path, "drag", n); return; }
      setLoc(path, "drag", null);
      setLoc(path, "touched", true);
      if (bind) h.setVar(bind, n); else setLoc(path, "v", n);
    };
    const fallback = () => (bind && typeof C.Stepper === "function" ? C.Stepper([label || "", bindArg, min, max, step], path) : null);
    if (typeof ui.slider !== "function") return fallback();
    const props = { key: path, w: "full", value: cur, min, max, step, showValue, disabled: lockedNow || undefined, onChange };
    if (label) props.label = label;
    if (opts.size === "small" || opts.size === "normal" || opts.size === "large") props.size = opts.size;
    try { return ui.slider(props); } catch (e) { h.warn("slider", e); return fallback(); }
  };

  C.MultiSelect = (a, path) => {
    // MultiSelect("Extras", ["a", "b", "c"], $lista, {min: 1, max: 2}): checkboxes that store
    // the chosen VALUES in $lista, summarized below as chips.
    const peeled = peelOpts(a);
    const mopts = peeled.opts || {};
    let label = null, bind = null, bindArg = null, rawOpts = [];
    for (const x of peeled.args) {
      if (bindingOf(x)) { bind = bindingOf(x); bindArg = x; }
      else if (Array.isArray(unbind(x))) rawOpts = unbind(x);
      else if (label === null) label = str(unbind(x));
    }
    // Plain options store themselves; pair-shaped ones ([label, value], as in Select) store
    // the value in $lista and show the label.
    const options = rawOpts.map((x) => {
      const v = unbind(x);
      if (Array.isArray(v)) return { label: str(v[0]), value: str(v[1] !== undefined ? v[1] : v[0]), desc: v[2] !== undefined && v[2] !== null ? str(unbind(v[2])) : "" };
      const o = optionOf(x);
      return { label: o.label, value: o.label, desc: o.desc };
    }).filter((o) => o.value !== "");
    const min = mopts.min !== undefined && mopts.min !== null ? Math.max(0, Math.floor(num(mopts.min))) : 0;
    const max = mopts.max !== undefined && mopts.max !== null ? Math.max(0, Math.floor(num(mopts.max))) : undefined;
    const selSnap = bind ? listOf(unbind(bindArg)).map(str) : listOf(loc(path, "sel") || []).map(str);
    const getSel = () => liveList(bind, path, selSnap);
    const ctxPaths = formStack.map((fc) => fc.path);
    if (min > 0) {
      regField(path, { required: true }, getSel, () => (getSel().length < min ? t(min === 1 ? "minPickOne" : "minPick", { n: min }) : ""));
    }
    const lockedNow = isLocked();
    const toggleVal = (value) => {
      if (isLocked()) return;
      setLoc(path, "touched", true);
      const cur = getSel();
      let next;
      if (cur.indexOf(value) >= 0) next = cur.filter((v) => v !== value);
      else {
        if (max !== undefined && cur.length >= max) return;
        next = cur.concat([value]);
      }
      if (bind) h.setVar(bind, next); else setLoc(path, "sel", next);
    };
    const rows = options.map((o, i) => tickRow(path + "." + i, o.label, o.desc || null, selSnap.indexOf(o.value) >= 0, false, () => toggleVal(o.value), lockedNow));
    const chosenOpts = options.filter((o) => selSnap.indexOf(o.value) >= 0);
    const chips = chosenOpts.length ? ui.row({ key: path + ".chips", gap: 6, wrap: true, w: "full" }, chosenOpts.map((o, i) => badgeNode(o.label, null, path + ".chip" + i))) : null;
    const err = min > 0 && getSel().length < min ? t(min === 1 ? "minPickOne" : "minPick", { n: min }) : "";
    const showErr = err && attemptShown(path, ctxPaths) ? err : "";
    const kids = [label ? fieldLabel(label, path + ".l") : null].concat(rows, [chips, showErr ? errNode(showErr, path + ".e") : null]).filter(Boolean);
    return col(path, 8, kids);
  };

  function wizardStep(x) {
    const v = unbind(x);
    let title = "", desc = null, children = null;
    const take = (cand) => {
      if (cand === undefined || cand === null) return;
      const u = unbind(cand);
      if (Array.isArray(u) || (isTable(u) && u.comp)) children = cand;
      else if (!desc) desc = str(u);
    };
    if (isTable(v) && v.comp === "Step") { title = str(unbind(v.args[0])); take(v.args[1]); take(v.args[2]); }
    else if (Array.isArray(v)) { title = str(v[0]); take(v[1]); take(v[2]); }
    else if (isTable(v)) { title = str(v.title || v.label || ""); children = v.children || v.kids || v.body || null; desc = v.subtitle || v.description || null; }
    else title = str(v);
    return { title, desc, children };
  }
  C.Wizard = (a, path) => {
    // Wizard("Título", [Step("Paso", [hijos]), …], $paso, acciónFinal): steps header, only the
    // current step is drawn, Anterior/Siguiente, and the last button runs acciónFinal.
    // $paso is a 0-based step index; Step("Paso") without children stays as it was (C.Step).
    let title = null, i = 0;
    if (typeof unbind(a[0]) === "string" && a.length > 1 && (Array.isArray(unbind(a[1])) || (isTable(unbind(a[1])) && unbind(a[1]).comp))) { title = str(unbind(a[0])); i = 1; }
    const steps = listOf(unbind(a[i])).map(wizardStep);
    if (!steps.length) return null;
    let bind = null, bindArg = null, finalAction = undefined;
    for (let j = i + 1; j < a.length; j++) {
      if (bindingOf(a[j]) && !bind) { bind = bindingOf(a[j]); bindArg = a[j]; }
      else finalAction = a[j];
    }
    let idx = Math.floor(num(bind ? unbind(bindArg) : (loc(path, "step") !== undefined ? loc(path, "step") : 0)));
    if (!Number.isFinite(idx)) idx = 0;
    idx = Math.max(0, Math.min(steps.length - 1, idx));
    const setStep = (n) => { if (bind) h.setVar(bind, n); else setLoc(path, "step", n); };
    const step = steps[idx];
    const wctx = { path, fields: new Map(), prev: null, sawSubmit: false, isForm: false };
    formStack.push(wctx);
    let stepKids = [];
    try { stepKids = kidsOf(step.children, path + ".s" + idx); }
    finally { formStack.pop(); }
    const lockedNow = isLocked();
    const headerSteps = ui.row({ key: path + ".steps", gap: 8, align: "center", wrap: true, w: "full" }, steps.map((s, si) => {
      const done = si < idx, now = si === idx;
      const dot = done
        ? ui.box({ key: path + ".n" + si, w: 22, h: 22, radius: 11, fill: P.solid, center: true }, [ui.icon("check-small", { size: 14, color: P.onPrimary })])
        : ui.box({ key: path + ".n" + si, w: 22, h: 22, radius: 11, fill: now ? P.primarySoft : P.tile, border: now ? P.primary : undefined, borderWidth: now ? 1.5 : undefined, center: true },
          [ui.text(String(si + 1), { size: 11, weight: "semibold", color: now ? P.primaryInk : "text-weak", tabular: true, mono: true })]);
      return ui.row({ key: path + ".st" + si, gap: 6, align: "center" }, [
        dot,
        ui.text(s.title, { size: 12.5, weight: now ? "semibold" : "medium", color: done ? "text-weak" : "text-strong", noWrap: true }),
        si < steps.length - 1 ? ui.box({ key: path + ".ln" + si, w: 18, h: 2, radius: 1, fill: done ? P.primary : P.line }) : null,
      ].filter(Boolean));
    }));
    const validateStep = () => {
      const bad = [...wctx.fields.values()].filter((e) => entryError(e));
      if (bad.length) { markTouched([...wctx.fields.values()]); return false; }
      return true;
    };
    const prevBtn = idx > 0 ? button(path + ".prev", t("previous"), {
      variant: "ghost", disabled: lockedNow,
      onPress: () => { if (isLocked()) return; setStep(idx - 1); },
    }) : null;
    const last = idx === steps.length - 1;
    const nextBtn = button(path + ".next", last ? t("send") : t("next"), {
      variant: "primary", disabled: lockedNow,
      onPress: () => {
        if (isLocked()) return;
        if (!validateStep()) return;
        if (!last) setStep(idx + 1);
        else if (finalAction !== undefined) h.run(h.block, finalAction, undefined);
      },
    });
    const nav = ui.row({ key: path + ".nav", gap: 8, align: "center", w: "full" }, [
      prevBtn, ui.box({ key: path + ".navsp", grow: 1 }), nextBtn,
    ].filter(Boolean));
    const kids = [];
    if (title) kids.push(text(title, S.heading, { key: path + ".t" }));
    kids.push(headerSteps);
    if (step.desc) kids.push(text(step.desc, S.muted, { key: path + ".d" }));
    kids.push(...stepKids, nav);
    return col(path, 12, kids);
  };

  // ---------------------------------------------------------------- new components (0.4, W5)
  // Shared helpers for the catalog entries in this section (w5-prefixed to avoid clashes).

  function w5Fold(s) {
    return str(s).toLowerCase()
      .replace(/[àáâäãå]/g, "a").replace(/[èéêë]/g, "e").replace(/[ìíîï]/g, "i")
      .replace(/[òóôöõ]/g, "o").replace(/[ùúûü]/g, "u").replace(/ñ/g, "n").replace(/ç/g, "c");
  }
  function w5Url(s) { return /^https?:\/\//i.test(str(s)); }
  // Video src and poster. The host reads http(s) URLs, plugin-relative files and workspace files for
  // a video (d.ts UiVideoProps.src); a poster also goes through Images.Load, which adds data: URLs.
  // Never let a program reach the signed-in server (/api/...), another scheme, a UNC path, or climb
  // out with "..": the path is decoded and folded the way a server or a file system may read it.
  function w5Folded(p) {
    const out = [];
    for (const seg of p.split("/")) {
      if (seg === "" || seg === ".") continue;
      if (seg === "..") return null;
      out.push(seg);
    }
    return out;
  }
  function w5MediaSrc(value, poster) {
    const raw = str(value).trim();
    if (!raw || /[\u0000-\u001f\u007f]/.test(raw)) return "";
    if (/^https?:\/\//i.test(raw)) return raw;
    if (poster && /^data:image\//i.test(raw)) return raw;
    let dec = raw;
    for (let i = 0; i < 3; i++) {
      try { const next = decodeURIComponent(dec); if (next === dec) break; dec = next; } catch (e) { break; }
    }
    const norm = dec.replace(/\\/g, "/");
    const folded = w5Folded(norm);
    if (norm.slice(0, 2) === "//" || !folded || !folded.length) return "";
    const head = folded[0].toLowerCase().replace(/^[\s.]+|[\s.]+$/g, "");
    const leading = norm[0] === "/";
    if (leading && head === "api") return "";
    const drive = /^[A-Za-z]:[\\/]/.test(raw);
    if (drive) {
      if (poster) return "";
      const rest = norm.slice(2).split("/").slice(1);
      return rest.some((seg) => seg === "" || seg === "..") ? "" : raw;
    }
    if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(norm) || norm.indexOf(":") >= 0) return "";
    if (poster) {
      if (leading) return ""; // Images.Load reads any leading "/" from the server
      return norm.split("/").some((seg) => seg === "" || seg === "..") ? "" : raw;
    }
    const parts = norm.split("/").slice(leading ? 1 : 0);
    if (!parts.length || parts.some((seg) => seg === "" || seg === "..")) return "";
    return raw;
  }
  function w5Host(s) {
    const hst = str(s).replace(/^https?:\/\//i, "").split("/")[0].split("?")[0].split("#")[0];
    return hst.replace(/^www\./i, "");
  }
  function w5Ext(name) {
    const m = /\.([A-Za-z0-9]+)(?:[?#].*)?$/.exec(str(name).trim());
    return m ? m[1].toLowerCase() : "";
  }
  function w5Opts(a, i) {
    const v = a[i] !== undefined ? unbind(a[i]) : null;
    return isTable(v) && !Array.isArray(v) && !v.comp && !v.action ? v : {};
  }
  function w5CellRaw(v) {
    const r = unbind(v);
    if (isTable(r) && r.comp) return r.args && r.args.length ? unbind(r.args[0]) : "";
    return r;
  }
  function w5CellText(v) {
    const r = w5CellRaw(v);
    return r === undefined || r === null ? "" : str(r);
  }
  // CSV for DataTable's "Copy CSV": RFC-style quoting (quote when the cell holds , " or a
  // newline, double inner quotes), CRLF rows, header included. Missing cells are empty.
  function csvCell(v) {
    const s = w5CellText(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function csvOf(head, rows) {
    const line = (r) => {
      const cells = [];
      for (let c = 0; c < head.length; c++) cells.push(csvCell(c < r.length ? r[c] : ""));
      return cells.join(",");
    };
    return [line(head)].concat(listOf(rows).map(line)).join("\r\n");
  }
  // Plain unified diff for DiffCard's copy action, from the common prefix/suffix already
  // computed for the badges: context lines prefixed with a space, removals "-", additions "+".
  function unifiedDiffText(file, bl, al, pre, suf) {
    const name = file || "changes";
    const lines = ["--- a/" + name, "+++ b/" + name, "@@ -1," + bl.length + " +1," + al.length + " @@"];
    for (let i = 0; i < pre; i++) lines.push(" " + bl[i]);
    for (let i = pre; i < bl.length - suf; i++) lines.push("-" + bl[i]);
    for (let i = pre; i < al.length - suf; i++) lines.push("+" + al[i]);
    for (let i = 0; i < suf; i++) lines.push(" " + bl[bl.length - suf + i]);
    return lines.join("\n");
  }
  function w5Temp(v) {
    if (typeof v === "number") return L.fmtNumber(v) + "°";
    const s = str(v).trim();
    if (!s) return "";
    if (s.indexOf("°") >= 0) return s;
    return /^[+-]?[\d.,]+$/.test(s) ? s + "°" : s;
  }
  function w5BoardOf(list) {
    const cardText = (x) => {
      const xv = unbind(x);
      if (Array.isArray(xv)) return str(xv[0]);
      if (isTable(xv) && xv.comp) return str(xv.args && xv.args.length ? unbind(xv.args[0]) : "");
      if (isTable(xv)) return str(xv.title || xv.label || xv.name || xv.text || "");
      return str(xv);
    };
    return listOf(list).map((c, ci) => {
      const v = unbind(c);
      if (Array.isArray(v)) return [str(v[0]), listOf(v[1]).map(cardText)];
      if (isTable(v) && !v.comp) return [str(v.title || v.label || v.name || t("columnN", { n: ci + 1 })), listOf(v.cards || v.items || v.entries).map(cardText)];
      return [str(v), []];
    });
  }
  function w5RichStyle(seg, word) {
    const own = str(word).trim(), low = own.toLowerCase();
    if (!low) return;
    if (w5Url(low) || /^www\./i.test(low)) { seg.href = own; seg.color = P.primaryInk; seg.underline = true; }
    else if (low === "strong" || low === "bold" || low === "negrita") seg.bold = true;
    else if (low === "em" || low === "italic" || low === "cursiva") seg.italic = true;
    else if (low === "code" || low === "mono" || low === "codigo" || low === "código") seg.mono = true;
    else if (low === "link" || low === "enlace" || low === "url") { seg.color = P.primaryInk; seg.underline = true; }
    else if (low === "strike" || low === "tachado") seg.strike = true;
    else if (low === "small" || low === "pequeno" || low === "pequeño") seg.size = 11.5;
    else if (isTone(low)) seg.color = toneOf(low, "neutral").ink;
    else if (/^\d+(\.\d+)?$/.test(low)) { const n = num(low); if (n >= 6 && n <= 72) seg.size = n; }
  }
  function w5WeatherIcon(state) {
    const s = w5Fold(state);
    if (/tormenta|storm|trueno/.test(s)) return "⛈";
    if (/nieve|snow|granizo/.test(s)) return "❄";
    if (/lluvia|rain|llovizna/.test(s)) return "🌧";
    if (/niebla|fog|neblina/.test(s)) return "🌫";
    if (/nublado|cloud|nube/.test(s)) return "☁";
    if (/viento|wind/.test(s)) return "🌬";
    if (/sol|despejado|clear|sun|soleado/.test(s)) return "☀";
    return "";
  }

  // Sources([["Título", "https://…", "extracto?"], …]): pressable source rows; pressing copies the URL (like Link).
  C.Sources = (a, path) => {
    let title = null, listArg = a[0];
    if (typeof unbind(a[0]) === "string" && a.length > 1 && Array.isArray(unbind(a[1]))) { title = str(unbind(a[0])); listArg = a[1]; }
    const items = listOf(unbind(listArg));
    if (!items.length) return null;
    const rows = items.map((x, i) => {
      const v = unbind(x);
      let t = "", url = "", ex = "";
      if (Array.isArray(v)) { t = str(v[0]); url = v[1] !== undefined ? str(v[1]) : t; ex = str(v[2] || ""); }
      else if (isTable(v) && v.comp) { const ar = v.args.map(unbind); t = str(ar[0]); url = ar[1] !== undefined ? str(ar[1]) : t; ex = str(ar[2] || ""); }
      else if (isTable(v)) { url = str(v.url || v.href || ""); t = str(v.title || v.label || v.name || url); ex = str(v.excerpt || v.snippet || v.description || v.summary || ""); }
      else { t = str(v); url = t; }
      const ok = w5Url(url);
      const host = ok ? w5Host(url) : "";
      if (!t) t = host || url;
      const fr = {
        key: path + ".r" + i, direction: "row", w: "full", gap: 8, align: "center", px: inPane ? 2 : 8, py: 9,
        hover: P.hover, press: P.press, hoverGroup: true, focusable: true, role: "button", pressScale: 0.99, help: url || undefined,
        onPress: () => h.copy(url || t),
      };
      if (i > 0) { fr.borderSides = [1, 0, 0, 0]; fr.border = P.line; }
      return ui.frame(fr, [
        text(String(i + 1), { size: 11, weight: "semibold", color: "text-weaker", tabular: true, mono: true }, { key: path + ".i" + i, w: 18, textAlign: "end", noWrap: true }),
        ui.col({ key: path + ".w" + i, gap: 2, grow: 1, shrink: true }, [
          ui.row({ key: path + ".l" + i, w: "full", gap: 6, align: "center" }, [
            text(t, { size: 12.5, weight: "medium", color: "text-strong", lineHeight: 17 }, { key: path + ".t" + i, grow: 1, shrink: true, truncate: true }),
            host ? text(host, { size: 11, color: "text-weaker", mono: true }, { key: path + ".d" + i, noWrap: true }) : null,
          ].filter(Boolean)),
          ex ? text(ex, S.muted, { key: path + ".x" + i, maxLines: 2 }) : null,
        ].filter(Boolean)),
        ui.icon("copy", { size: 13, color: "icon-weaker", hoverGroupColor: "icon-weak", revealOnHover: true, key: path + ".c" + i }),
      ]);
    });
    const body = ui.frame({ key: path + ".f", w: "full", direction: "col" }, rows);
    return title ? col(path, 8, [text(title, S.heading, { key: path + ".h" }), body]) : body;
  };

  // Rich([[texto], [negrita, "strong"], [enlace, "https://…"], …]) over ui.rich.
  // Segment styles: strong/bold/negrita, em/italic/cursiva, code/mono, link/enlace, strike,
  // a tone name (success, danger…), a size number, or a URL (link). Maps {text, bold, italic, mono, href, color, style} also work.
  C.Rich = (a, path) => {
    const raw = a.length === 1 ? listOf(unbind(a[0])) : a;
    const segs = raw.map((x) => {
      const v = unbind(x);
      if (v === undefined || v === null || v === false) return null;
      if (typeof v === "string" || typeof v === "number") return str(v);
      if (Array.isArray(v)) {
        const seg = { text: str(v[0] !== undefined ? v[0] : "") };
        for (let j = 1; j < v.length; j++) w5RichStyle(seg, unbind(v[j]));
        return seg;
      }
      if (isTable(v) && v.comp) return str(v.args && v.args.length ? unbind(v.args[0]) : "");
      if (isTable(v)) {
        const seg = { text: str(v.text !== undefined ? v.text : v.label !== undefined ? v.label : v.value !== undefined ? v.value : "") };
        if (v.bold || v.strong) seg.bold = true;
        if (v.italic || v.em) seg.italic = true;
        if (v.mono || v.code) seg.mono = true;
        if (v.href || v.url) { seg.href = str(v.href || v.url); seg.color = P.primaryInk; seg.underline = true; }
        if (v.color) seg.color = isTone(v.color) ? toneOf(v.color, "neutral").ink : str(v.color);
        if (v.size) { const n = num(v.size); if (n >= 6 && n <= 72) seg.size = n; }
        w5RichStyle(seg, v.style || v.kind || "");
        return seg;
      }
      return str(v);
    }).filter((s) => s !== null && s !== undefined && s !== false && (typeof s === "string" ? s !== "" : !!s.text));
    if (!segs.length) return null;
    if (typeof ui.rich === "function") {
      return ui.rich(segs, {
        key: path, w: "full", size: 13.5, color: "text-base", lineHeight: 20, selectable: true,
        onLink: (ev) => { const href = ev && ev.href ? str(ev.href) : ""; if (href) h.copy(href); },
      });
    }
    return text(segs.map((s) => typeof s === "string" ? s : str(s.text)).join(""), S.body, { key: path, selectable: true });
  };

  // DiffCard("archivo.js", antes, después): the file, its totals and both sides as Code blocks.
  C.DiffCard = (a, path) => {
    const file = str(unbind(a[0]));
    const before = str(unbind(a[1]));
    const after = str(unbind(a[2]));
    if (!before && !after) return null;
    const lang = w5Ext(file);
    const bl = before ? before.split(/\r?\n/) : [], al = after ? after.split(/\r?\n/) : [];
    let pre = 0;
    while (pre < bl.length && pre < al.length && bl[pre] === al[pre]) pre++;
    let suf = 0;
    while (suf < bl.length - pre && suf < al.length - pre && bl[bl.length - 1 - suf] === al[al.length - 1 - suf]) suf++;
    const removed = bl.length - pre - suf, added = al.length - pre - suf;
    const headKids = [
      iconTile("file-document", path + ".i"),
      text(file || t("changes"), S.strong, { key: path + ".fn", grow: 1, shrink: true, truncate: true }),
    ];
    if (added > 0) headKids.push(badgeNode("+" + added, "success", path + ".add"));
    if (removed > 0) headKids.push(badgeNode("-" + removed, "danger", path + ".rem"));
    headKids.push(copyButton(path + ".copy", t("copy"), unifiedDiffText(file, bl, al, pre, suf)));
    const kids = [ui.row({ key: path + ".h", gap: 8, align: "center", w: "full" }, headKids.filter(Boolean))];
    if (before || !after) kids.push(text(t("before"), S.eyebrow, { key: path + ".lb" }), C.Code([before, lang], path + ".before"));
    if (after) kids.push(text(t("after"), S.eyebrow, { key: path + ".la" }), C.Code([after, lang], path + ".after"));
    return ui.frame(shell({ key: path, w: "full", direction: "col", gap: 10, radius: 12, border: P.line, fill: P.panel, pad: 14 }), kids);
  };

  // DataTable(columnas, filas, {search: true, sort: true, pageSize: 10}?) — like Table, plus a search
  // field, sorting on header press and pagination, all in local state. Also DataTable(título?, columnas,
  // filas, opts?) and DataTable(filasConCabecera, opts?) like Table. Search/sort default on; turn them
  // off with {search: false, sort: false}; pageSize <= 0 means every row on one page.
  C.DataTable = (a, path) => {
    let title = null, colsArg = null, rowsArg = a[0], opts = w5Opts(a, 1);
    const v0 = unbind(a[0]);
    if (typeof v0 === "string" && a.length >= 3 && Array.isArray(unbind(a[1]))) { title = v0; colsArg = a[1]; rowsArg = a[2]; opts = w5Opts(a, 3); }
    else if (Array.isArray(v0) && a.length >= 2 && Array.isArray(unbind(a[1]))) { colsArg = a[0]; rowsArg = a[1]; opts = w5Opts(a, 2); }
    let head = null, dataRows = [];
    if (colsArg !== null && Array.isArray(unbind(colsArg))) {
      head = unbind(colsArg).map((x) => str(unbind(x)));
      dataRows = listOf(unbind(rowsArg)).map((r) => {
        const v = unbind(r);
        if (Array.isArray(v)) return v;
        if (isTable(v) && !v.comp) return head.map((k) => v[k]);
        return [v];
      });
    } else {
      const all = listOf(unbind(rowsArg)).map((r) => {
        const v = unbind(r);
        return Array.isArray(v) ? v : isTable(v) && !v.comp ? Object.values(v) : [v];
      });
      if (!all.length) return null;
      head = all[0].map((x) => str(unbind(x)));
      dataRows = all.slice(1);
    }
    if (!head || !head.length) return null;
    const ncols = head.length;
    const hasSearch = opts.search !== false;
    const canSort = opts.sort !== false;
    let pageSize = opts.pageSize !== undefined ? Math.floor(num(opts.pageSize)) : 10;
    if (pageSize <= 0) pageSize = Math.max(1, dataRows.length);
    const q = hasSearch ? str(h.local(path, "q") || "") : "";
    const sortColRaw = h.local(path, "sortCol");
    const sortCol = typeof sortColRaw === "number" ? sortColRaw : -1;
    const sortDir = h.local(path, "sortDir") === -1 ? -1 : 1;
    const numericCol = [];
    for (let c = 0; c < ncols; c++) {
      numericCol[c] = numericColumn([head].concat(dataRows), c);
    }
    const colMinW = ncols > 4 ? 120 : 72;
    const minW = ncols * colMinW + 14 + TABLE_FADE + 2 + Math.max(0, ncols - 1) * 12;
    const needle = w5Fold(q.trim());
    let view = dataRows.map((r, idx) => ({ r, idx })).filter((o) => !needle || o.r.some((c) => w5Fold(w5CellText(c)).indexOf(needle) >= 0));
    if (canSort && sortCol >= 0 && sortCol < ncols) {
      view = view.slice().sort((x, y) => {
        let c = 0;
        if (numericCol[sortCol]) {
          // A missing number goes last, whichever way the column is sorted.
          const xn = cellNumber(x.r[sortCol]), yn = cellNumber(y.r[sortCol]);
          if (xn === null || yn === null) return xn === yn ? x.idx - y.idx : xn === null ? 1 : -1;
          c = xn - yn;
        }
        else {
          const xs = w5Fold(w5CellText(x.r[sortCol])), ys = w5Fold(w5CellText(y.r[sortCol]));
          c = xs < ys ? -1 : xs > ys ? 1 : 0;
        }
        if (c === 0) c = x.idx - y.idx;
        return c * sortDir;
      });
    }
    const pages = Math.max(1, Math.ceil(view.length / pageSize));
    let page = Math.floor(num(h.local(path, "page") || 0));
    if (page < 0) page = 0;
    if (page >= pages) page = pages - 1;
    let pageRows = view.slice(page * pageSize, page * pageSize + pageSize);
    const hiddenPageRows = Math.max(0, pageRows.length - MAX_TABLE_ROWS);
    if (hiddenPageRows > 0) pageRows = pageRows.slice(0, MAX_TABLE_ROWS);

    const kids = [];
    if (title) kids.push(text(title, S.heading, { key: path + ".t" }));
    if (hasSearch) {
      const edKey = path + ".search";
      let ed = null;
      try {
        const existed = !!(h.block && h.block.editors && h.block.editors[edKey]);
        ed = editorFor(h.block, edKey, q, null);
        h.block.fields[edKey].initial = ""; // what reset() goes back to, not a search kept from before
        if (!existed && ed && ed.Changed && ed.Changed.Connect) {
          ed.Changed.Connect((txt) => {
            h.setLocal(path, "q", str(txt));
            if (num(h.local(path, "page") || 0) !== 0) h.setLocal(path, "page", 0);
          });
        }
      } catch (e) { ed = null; }
      if (ed) {
        kids.push(fieldNode({
          key: path + ".sf", editor: ed, w: "full", placeholder: t("search"), icon: "magnifying-glass", clearable: !!q,
          onSubmit: (ev) => {
            const v = ev && ev.text !== undefined ? str(ev.text) : (ed.Text ? str(ed.Text()) : "");
            h.setLocal(path, "q", v);
            h.setLocal(path, "page", 0);
          },
        }));
      }
    }
    const headCells = head.map((hlabel, c) => {
      const sorted = canSort && sortCol === c;
      const txt = text(hlabel + (sorted ? (sortDir === 1 ? " ↑" : " ↓") : ""), { size: 11.5, weight: "medium", color: sorted ? "text-strong" : "text-weak", wrap: true, shrink: true },
        { key: path + ".hc" + c + ".t", textAlign: numericCol[c] ? "end" : "start", w: "full", wrap: true, shrink: true });
      const cellProps = { key: path + ".hc" + c, grow: 1, w: 0, minW: colMinW, shrink: true, justify: numericCol[c] ? "end" : "start", align: "center" };
      if (canSort) {
        cellProps.focusable = true;
        cellProps.role = "button";
        cellProps.hover = P.hover;
        cellProps.onPress = () => {
          if (sortCol === c) h.setLocal(path, "sortDir", sortDir === 1 ? -1 : 1);
          else { h.setLocal(path, "sortCol", c); h.setLocal(path, "sortDir", 1); }
          h.setLocal(path, "page", 0);
        };
      }
      return ui.row(cellProps, [txt]);
    });
    const body = [ui.frame({ key: path + ".r0", direction: "row", w: "full", ...rowPad(ncols), py: 9, gap: 12, align: "center", borderSides: [0, 0, 1, 0], border: P.lineStrong }, headCells)];
    pageRows.forEach((o, ri) => {
      const cells = [];
      for (let c = 0; c < ncols; c++) {
        const v = o.r[c];
        const cellKey = path + ".c" + ri + "." + c + "_" + o.idx;
        const cell = isTable(unbind(v)) && unbind(v).comp ? comp(unbind(v), cellKey + ".c")
          : text(v === undefined || v === null ? "" : unbind(v),
            { size: 13, color: c === 0 ? "text-strong" : "text-base", weight: c === 0 ? "medium" : "regular", tabular: numericCol[c], wrap: true, shrink: true },
            { key: cellKey + ".t", textAlign: numericCol[c] ? "end" : "start", w: "full", wrap: true, shrink: true, selectable: true });
        cells.push(ui.row({ key: cellKey, grow: 1, w: 0, minW: colMinW, shrink: true, justify: numericCol[c] ? "end" : "start", align: "center" }, [cell]));
      }
      body.push(ui.frame({ key: path + ".r" + (ri + 1), direction: "row", w: "full", ...rowPad(ncols), py: 10, gap: 12, align: "center", borderSides: [ri > 0 ? 1 : 0, 0, 0, 0], border: P.line, hover: P.hover }, cells));
    });
    if (hiddenPageRows > 0) body.push(ui.frame({ key: path + ".more", direction: "row", w: "full", ...rowPad(ncols), py: 10, gap: 12, align: "center", borderSides: [1, 0, 0, 0], border: P.line }, [text(t("moreRows", { n: hiddenPageRows }), S.muted, { key: path + ".more.t" })]));
    if (!pageRows.length) body.push(ui.frame({ key: path + ".empty", direction: "row", w: "full", px: 12, py: 14, borderSides: [1, 0, 0, 0], border: P.line }, [text(needle ? t("noResults") : t("noData"), S.muted, { key: path + ".empty.t" })]));
    const table = ui.frame({ key: path + ".tbl", w: "full", minW: ncols > 4 ? minW : undefined, direction: "col" }, body);
    kids.push(tableShell(path + ".box", table, ncols));
    const footKids = [text(t("rowsCount", { shown: view.length, total: dataRows.length }), S.caption, { key: path + ".count", grow: 1, shrink: true })];
    footKids.push(ui.iconButton({ key: path + ".copyCsv", icon: "copy", label: t("copyCsv"), help: t("copyCsv"), variant: "ghost-muted", size: "small", onPress: () => h.copy(csvOf(head, view.map((o) => o.r))) }));
    if (pages > 1) {
      footKids.push(ui.iconButton({ key: path + ".prev", icon: "chevron-left", label: t("previous"), help: t("previous"), variant: "ghost-muted", size: "small", disabled: page <= 0, onPress: () => h.setLocal(path, "page", page - 1) }));
      footKids.push(text((page + 1) + " / " + pages, { size: 12, color: "text-weak", tabular: true, mono: true }, { key: path + ".pg" }));
      footKids.push(ui.iconButton({ key: path + ".next", icon: "chevron-right", label: t("next"), help: t("next"), variant: "ghost-muted", size: "small", disabled: page >= pages - 1, onPress: () => h.setLocal(path, "page", page + 1) }));
    }
    kids.push(ui.row({ key: path + ".foot", w: "full", gap: 8, align: "center" }, footKids));
    return col(path, 10, kids);
  };

  function w5Clock(sec) {
    const n = Math.max(0, Math.floor(Number(sec) || 0));
    const hh = Math.floor(n / 3600), mm = Math.floor((n % 3600) / 60), ss = n % 60;
    const two = (x) => (x < 10 ? "0" : "") + x;
    return hh > 0 ? hh + ":" + two(mm) + ":" + two(ss) : mm + ":" + two(ss);
  }

  // Rune's own player icons (session-view video/transport.rs and plugin_host services/video.rs): its theme has none.
  const movieIcon = (body) => '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 24 24" fill="#ffffff">' + body + "</svg>";
  const MOVIE_ICONS = {
    play: movieIcon('<path d="M6 4.7c0-.95 1.03-1.54 1.85-1.05l12.07 7.3a1.22 1.22 0 0 1 0 2.1l-12.07 7.3C7.03 20.84 6 20.25 6 19.3z"/>'),
    pause: movieIcon('<rect x="5.4" y="3.7" width="4.7" height="16.6" rx="1.2"/><rect x="13.9" y="3.7" width="4.7" height="16.6" rx="1.2"/>'),
    sound: movieIcon('<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>'),
    muted: movieIcon('<path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>'),
  };
  // Minimal Pond's shader looks for this exact colour (mp_matte in its shader.js): change both together.
  const MEDIA_MATTE = "#13151b";

  // Video(src, "título?", {poster, muted, playing, loop, volume, fit}?) over ui.video.
  // With the host Video controller the player gets a floating bar over the picture;
  // without it (older host) the built-in controls stay.
  C.Video = (a, path) => {
    const src = w5MediaSrc(unbind(a[0]), false);
    if (!src) return null;
    let title = "", opts = w5Opts(a, 1);
    if (typeof unbind(a[1]) === "string") { title = str(unbind(a[1])); opts = w5Opts(a, 2); }
    const kids = [];
    if (title) kids.push(text(title, S.heading, { key: path + ".t" }));
    if (typeof ui.video === "function") {
      const fit = opts.fit === "cover" ? "cover" : "contain";
      const label = title || t("altVideo");
      let poster = "";
      if (typeof opts.poster === "string") poster = w5MediaSrc(opts.poster, true);
      const init = {
        playing: opts.playing !== undefined ? !!opts.playing : true,
        muted: opts.muted !== undefined ? !!opts.muted : true,
        loop: opts.loop !== undefined ? !!opts.loop : true,
      };
      if (opts.volume !== undefined) init.volume = Math.max(0, Math.min(1, num(opts.volume)));
      let handle = null;
      if (typeof h.videoOpen === "function") handle = h.videoOpen(src, init);
      if (handle !== null && handle !== undefined) {
        const st = h.videoState ? h.videoState(handle) : null;
        if (h.sawVideo) h.sawVideo(src, handle);
        const duration = st && Number(st.duration) > 0 ? Number(st.duration) : 0;
        const rawTime = st && Number(st.time) > 0 ? Number(st.time) : 0;
        const time = duration > 0 ? Math.min(rawTime, duration) : rawTime;
        const ratio = st && st.width > 0 && st.height > 0 ? st.width / st.height : 16 / 9;
        const aspect = Math.max(0.35, Math.min(4, ratio));
        const playing = !!(st && st.playing);
        const muted = st ? !!st.muted : init.muted;
        const pct = duration > 0 ? Math.max(0, Math.min(100, (time / duration) * 100)) : 0;
        // Drawn like OpenCode's own movie player: one picture, one floating bar over it. Playing, the
        // bar shows under the pointer; paused, it stays with a large play button.
        const control = (action, value) => { if (h.videoControl) h.videoControl(handle, action, value); };
        const flip = () => control(playing ? "pause" : "play");
        const glyph = (name, size, key) => {
          const id = h.svg(MOVIE_ICONS[name]);
          return id ? image({ key, image: id, w: size, h: size, fit: "contain" }) : null;
        };
        const tap = (key, name, label, onPress) => ui.box({
          key: path + key, w: 32, h: 32, radius: 8, center: true, role: "button", focusable: true, label, help: label,
          hover: "#ffffff29", press: "#ffffff3d", pressScale: 0.94, hoverTransition: "instant", onPress,
        }, [glyph(name, 18, path + key + ".i")].filter(Boolean));
        const digits = (value, key) => ui.text(w5Clock(value), { key: path + key, size: 11.5, color: "#ffffffe0", tabular: true, noWrap: true });
        const seek = ui.box({
          key: path + ".seek", h: 32, grow: 1, minW: 0, shrink: true, center: true, label: t("seek"), focusable: true,
          onDrag: (e) => {
            const fx = Number(e && e.fx);
            if (duration > 0 && isFinite(fx)) control("seek", Math.max(0, Math.min(1, fx)) * duration);
          },
        }, [
          ui.row({ key: path + ".bar", w: "full", h: 4, radius: 2, fill: "#ffffff47", clip: 2 }, [
            pct > 0 ? ui.box({ key: path + ".bar.f", h: 4, radius: 2, fill: "#ffffff", grow: pct }) : null,
            pct < 100 ? ui.box({ key: path + ".bar.r", h: 4, grow: 100 - pct }) : null,
          ].filter(Boolean)),
        ]);
        const edges = { top: 0, right: 0, bottom: 0, left: 0 };
        const vp = { key: path + ".v", video: handle, pin: edges, fit, controls: false, label };
        if (poster) vp.poster = poster;
        const screen = [
          ui.video(vp),
          ui.box({ key: path + ".tap", pin: edges, center: true, onPress: flip }, playing ? [] : [
            ui.box({ key: path + ".big", w: 56, h: 56, radius: 28, center: true, fill: "#000000b8" }, [glyph("play", 26, path + ".big.i")].filter(Boolean)),
          ]),
          ui.row({ key: path + ".ctl", pin: { left: 8, right: 8, bottom: 8 }, h: 40, px: 4, gap: 8, align: "center", radius: 10, fill: "#000000c7", revealOnHover: playing }, [
            tap(".play", playing ? "pause" : "play", t(playing ? "pause" : "play"), flip),
            digits(time, ".time"), seek, digits(duration, ".total"),
            tap(".mute", muted ? "muted" : "sound", t(muted ? "unmute" : "mute"), () => control("muted", !muted)),
          ]),
        ];
        const stage = ui.box({ key: path + ".frame", w: "full", aspect, radius: 10, clip: 10, fill: "#000000", hoverGroup: true,
          onHover: (e) => { if (h.videoHover) h.videoHover(handle, !!(e && e.entered)); } }, screen);
        // Over Minimal Pond the matte tells its shader that everything between is a picture.
        const matted = P.photo ? ui.box({ key: path + ".matte", w: "full", pad: 6, radius: 14, fill: MEDIA_MATTE }, [stage]) : stage;
        // A portrait clip keeps its shape instead of filling the chat with its height.
        kids.push(ui.row({ key: path + ".player", w: "full", justify: "center" }, [
          ui.box({ key: path + ".size", grow: 1, shrink: true, minW: 0, maxW: Math.round(420 * aspect) }, [matted]),
        ]));
      } else {
        const vp = { key: path + ".v", src, w: "full", h: 260, radius: 12, fit, controls: true, label };
        if (poster) vp.poster = poster;
        vp.muted = init.muted;
        if (opts.playing !== undefined) vp.playing = init.playing;
        if (opts.loop !== undefined) vp.loop = init.loop;
        if (opts.volume !== undefined) vp.volume = init.volume;
        if (h.sawVideo) h.sawVideo(src);
        kids.push(ui.video(vp));
      }
    } else {
      kids.push(C.Link([title || src, src], path + ".link"));
    }
    return col(path, 8, kids);
  };

  // Carousel(["url", …], "título?"): one image at a time, with previous/next and dots (local state).
  // Items may be [url, caption] pairs. The title may also go first: Carousel("título", [items]).
  C.Carousel = (a, path) => {
    let title = null, listArg = a[0];
    if (typeof unbind(a[0]) === "string" && a.length > 1 && Array.isArray(unbind(a[1]))) { title = str(unbind(a[0])); listArg = a[1]; }
    else if (typeof unbind(a[1]) === "string") title = str(unbind(a[1]));
    const items = listOf(unbind(listArg)).map((x) => {
      const v = unbind(x);
      if (Array.isArray(v)) return { src: str(v[0]), cap: str(v[1] || "") };
      if (isTable(v) && !v.comp) return { src: str(v.src || v.url || ""), cap: str(v.caption || v.label || v.alt || "") };
      return { src: str(v), cap: "" };
    }).filter((it) => /^(https?:|data:image\/)/i.test(it.src));
    if (!items.length) return null;
    let idx = Math.floor(num(h.local(path, "i") || 0));
    if (idx < 0) idx = 0;
    if (idx >= items.length) idx = items.length - 1;
    const show = (n) => h.setLocal(path, "i", Math.max(0, Math.min(items.length - 1, n)));
    const it = items[idx];
    const kids = [];
    if (title) kids.push(text(title, S.heading, { key: path + ".t" }));
    kids.push(mediaMatte(path, ui.box({ key: path + ".box", w: "full", radius: 14, clip: 14, layout: true },
      [image({ key: path + ".img" + idx, src: it.src, w: "full", h: 320, radius: 14, fit: "cover", placeholder: P.tile, label: it.cap || title || t("altImage") },
        ui.box({ w: "full", h: 160, radius: 14, fill: P.tile, center: true }, [ui.icon("photo", { size: 20, color: "icon-weaker" })]))]
      ), 14));
    if (it.cap) kids.push(text(it.cap, S.muted, { key: path + ".cap" }));
    if (items.length > 1) {
      const dots = items.map((_, i) => ui.box({
        key: path + ".dot" + i, w: i === idx ? 18 : 8, h: 8, radius: 4, fill: i === idx ? P.primary : P.track,
        layout: true, focusable: true, role: "button", onPress: () => show(i),
      }));
      kids.push(ui.row({ key: path + ".ctl", w: "full", gap: 8, align: "center" }, [
        ui.iconButton({ key: path + ".prev", icon: "chevron-left", label: t("previous"), size: "small", disabled: idx <= 0, onPress: () => show(idx - 1) }),
        ui.row({ key: path + ".dots", grow: 1, gap: 6, align: "center", justify: "center" }, dots),
        text((idx + 1) + " / " + items.length, S.caption, { key: path + ".n" }),
        ui.iconButton({ key: path + ".next", icon: "chevron-right", label: t("next"), size: "small", disabled: idx >= items.length - 1, onPress: () => show(idx + 1) }),
      ]));
    }
    return col(path, 8, kids);
  };

  // ProductCard(nombre, imagen, precio, valoración?, acción?)
  // valoración: number 0–5 ("4.8"), [4.8, 212] (rating + reviews) or any string. precio: number or string.
  // acción: an action (reply(…)), a string (button label that replies with it), a Button(…) component,
  // or none. A final map {label: "…", action: …} also works; the default button label is t("buy").
  C.ProductCard = (a, path) => {
    const name = str(unbind(a[0]));
    const src = str(unbind(a[1]));
    if (!name && !src) return null;
    let opts = w5Opts(a, 4), actionArg = a[4];
    if (Object.keys(opts).length && (opts.action !== undefined || opts.label !== undefined || opts.buyLabel !== undefined)) actionArg = a[5];
    else opts = w5Opts(a, 5);
    const pv = unbind(a[2]);
    const price = typeof pv === "number" ? (pv % 1 === 0 ? "$" + group(pv) : "$" + pv.toFixed(2)) : str(pv);
    let ratingText = "";
    const rv = unbind(a[3]);
    if (typeof rv === "number" || (typeof rv === "string" && /^\d+(\.\d+)?$/.test(rv.trim()))) {
      const n = Math.max(0, Math.min(5, num(rv)));
      const full = Math.floor(n);
      let stars = "";
      for (let si = 0; si < 5; si++) stars += si < full ? "★" : "☆";
      ratingText = stars + " " + L.fmtNumber(n);
    } else if (Array.isArray(rv)) {
      const n = Math.max(0, Math.min(5, num(rv[0])));
      const full = Math.floor(n);
      let stars = "";
      for (let si = 0; si < 5; si++) stars += si < full ? "★" : "☆";
      ratingText = stars + " " + L.fmtNumber(n) + (rv[1] !== undefined && rv[1] !== null && rv[1] !== "" ? " (" + t("reviews", { n: str(rv[1]) }) + ")" : "");
    } else if (rv !== undefined && rv !== null && rv !== "") ratingText = str(rv);
    const actRaw = actionArg !== undefined ? actionArg : opts.action;
    const actVal = unbind(actRaw);
    let actionNode = null;
    if (isTable(actVal) && actVal.comp) actionNode = node(actRaw, path + ".act");
    else if (actVal !== undefined && actVal !== null && actVal !== "") {
      actionNode = button(path + ".buy", str(opts.label || opts.buyLabel || (typeof actVal === "string" ? actVal : t("buy"))),
        { variant: "primary", small: true, disabled: isLocked(), onPress: () => { if (!isLocked()) h.run(h.block, actRaw, name || str(actVal)); } });
    }
    const imageNode = /^(https?:|data:image\/)/i.test(src)
      ? mediaMatte(path, ui.box({ key: path + ".ib", w: "full", radius: 10, clip: 10 },
        [image({ key: path + ".im", src, w: "full", h: 180, radius: 10, fit: "cover", placeholder: P.tile, label: name || t("altImage") },
          ui.box({ w: "full", h: 120, radius: 10, fill: P.tile, center: true }, [ui.icon("photo", { size: 24, color: "icon-weaker" })]))]), 10)
      : ui.box({ key: path + ".ib", w: "full", h: 120, radius: 10, fill: P.tile, center: true },
        [ui.icon("photo", { size: 24, color: "icon-weaker" })]);
    const bottomKids = [];
    if (price) bottomKids.push(text(price, { size: 16, weight: "semibold", color: "text-strong", tabular: true, mono: true }, { key: path + ".pr", grow: 1, shrink: true }));
    else bottomKids.push(ui.spacer({ key: path + ".sp" }));
    if (actionNode) bottomKids.push(actionNode);
    return ui.frame(shell({ key: path, w: "full", direction: "col", gap: 10, radius: 14, border: P.line, fill: P.panel, pad: 14 }), [
      imageNode,
      ui.col({ key: path + ".w", gap: 3, w: "full" }, [
        name ? text(name, S.strong, { key: path + ".n", truncate: true }) : null,
        ratingText ? text(ratingText, { size: 12.5, color: "text-weak", tabular: true, mono: true }, { key: path + ".rt" }) : null,
      ].filter(Boolean)),
      ui.row({ key: path + ".b", w: "full", gap: 8, align: "center" }, bottomKids),
    ]);
  };

  // Ticker(símbolo, precio, cambio, [tendencia], {name: "…"}?)
  // cambio: number (percent, signed by deltaChip) or string like "+2.3%". tendencia: number list for the sparkline.
  // símbolo may be ["AAPL", "Apple Inc."].
  C.Ticker = (a, path) => {
    const symArg = unbind(a[0]);
    let symbol = str(symArg), sub = "";
    if (Array.isArray(symArg)) { symbol = str(symArg[0]); sub = str(symArg[1] || ""); }
    else if (isTable(symArg) && !symArg.comp) { symbol = str(symArg.symbol || symArg.name || ""); sub = str(symArg.title || symArg.label || ""); }
    const opts = w5Opts(a, 4), good = goodOf(opts, symbol);
    if (!sub && opts.name) sub = str(opts.name);
    const priceRaw = unbind(a[1]);
    const price = typeof priceRaw === "number" ? group(priceRaw) : str(priceRaw);
    if (!symbol && !price) return null;
    const trend = Array.isArray(unbind(a[3])) ? unbind(a[3]).map(num) : null;
    const words = [];
    if (symbol) words.push(text(symbol, { size: 11, weight: "medium", color: "text-weak", tracking: 0.2, noWrap: true }, { key: path + ".s" }));
    const valueRow = [];
    if (price) valueRow.push(metricValue(priceRaw !== undefined && priceRaw !== null && priceRaw !== "" ? priceRaw : price, path + ".v", { size: 20, weight: "semibold", color: "text-strong" }));
    const chip = deltaChip(unbind(a[2]), path + ".d", good);
    if (chip) valueRow.push(chip);
    words.push(ui.row({ key: path + ".vr", gap: 8, align: "center", wrap: true }, valueRow.filter(Boolean)));
    if (sub) words.push(text(sub, S.caption, { key: path + ".sub", truncate: true }));
    const kids = [ui.col({ key: path + ".w", gap: 2, grow: 1, shrink: true }, words)];
    if (trend && trend.length > 1) {
      const id = h.svg(charts.sparkline({ values: trend, color: h.color(falls(trend, good) ? P.danger : P.primary) }));
      if (id) kids.push(image({ key: path + ".sp", image: id, w: 110, h: 34, fit: "contain", label: saidTrend(trend) }));
    }
    return ui.frame(shell({ key: path, w: "full", direction: "row", gap: 12, align: "center", radius: 14, border: P.line, fill: P.panel, px: 14, py: 12 }), kids);
  };

  // Weather(ciudad, temperatura, estado, [["Vie", 21], ["Sáb", 22, 14], …]?)
  // Forecast items: [día, máx, mín?, estado?] or {day, max, min, state}. Temperatures may be numbers or strings.
  C.Weather = (a, path) => {
    const city = str(unbind(a[0]));
    const temp = unbind(a[1]);
    const state = str(unbind(a[2]));
    if (!city && (temp === undefined || temp === null || temp === "") && !state) return null;
    const forecast = listOf(unbind(a[3])).map((x, i) => {
      const v = unbind(x);
      let day = "", hi = null, lo = null, st = "";
      if (Array.isArray(v)) {
        day = str(v[0]); hi = v[1];
        if (typeof v[2] === "string") st = v[2];
        else if (v[2] !== undefined && v[2] !== null) lo = v[2];
        if (typeof v[3] === "string") st = v[3];
      } else if (isTable(v) && !v.comp) { day = str(v.day || v.name || ""); hi = v.max !== undefined ? v.max : v.temp !== undefined ? v.temp : v.temperature; lo = v.min; st = str(v.state || v.condition || v.icon || ""); }
      else day = str(v);
      const label = (hi !== undefined && hi !== null && hi !== "" ? w5Temp(hi) : "") + (lo !== undefined && lo !== null && lo !== "" ? " / " + w5Temp(lo) : "");
      const ic = w5WeatherIcon(st);
      return ui.col({ key: path + ".f" + i, gap: 3, align: "center", grow: 1, w: 0, shrink: true }, [
        text(day, S.caption, { key: path + ".fd" + i, textAlign: "center", truncate: true }),
        ic ? text(ic, { size: 16 }, { key: path + ".fi" + i, textAlign: "center" }) : null,
        label ? text(label, { size: 13, weight: "medium", color: "text-strong", tabular: true, mono: true, noWrap: true }, { key: path + ".ft" + i, textAlign: "center" }) : null,
      ].filter(Boolean));
    }).filter(Boolean);
    const icon = w5WeatherIcon(state);
    const headKids = [
      ui.col({ key: path + ".w", gap: 2, grow: 1, shrink: true }, [
        city ? text(city, S.title, { key: path + ".city" }) : null,
        state ? text(state, S.muted, { key: path + ".st" }) : null,
      ].filter(Boolean)),
    ];
    if (icon) headKids.push(text(icon, { size: 30 }, { key: path + ".ic" }));
    if (temp !== undefined && temp !== null && temp !== "") headKids.push(text(w5Temp(temp), S.big, { key: path + ".tp", textAlign: "end" }));
    const kids = [ui.row({ key: path + ".h", w: "full", gap: 12, align: "center" }, headKids)];
    if (forecast.length) kids.push(ui.divider({ key: path + ".dv" }), ui.row({ key: path + ".fr", w: "full", gap: 8 }, forecast));
    return ui.frame(shell({ key: path, w: "full", direction: "col", gap: 12, radius: 16, border: P.line, fill: P.panel, pad: 14 }), kids);
  };

  // Kanban([["Por hacer", ["a", "b"]], ["Hecho", ["c"]]], $tablero)
  // Columns with cards movable by drag (ui.dragItem/ui.dropZone, drop = end of the column) or with the
  // ‹ › buttons on each card; the board is kept in $tablero (or in local state when unbound).
  // Also Kanban("Título", [columnas], $tablero). Cards are strings (or [title] / {title}).
  C.Kanban = (a, path) => {
    let title = null, boardArg = a[0], bindArg = a[1];
    if (typeof unbind(a[0]) === "string" && a.length > 1 && Array.isArray(unbind(a[1]))) { title = str(unbind(a[0])); boardArg = a[1]; bindArg = a[2]; }
    const bind = bindingOf(bindArg);
    let board = w5BoardOf(unbind(boardArg));
    if (bind) { const cur = w5BoardOf(unbind(bindArg)); if (cur.length) board = cur; }
    else { const loc = h.local(path, "board"); if (Array.isArray(loc) && loc.length) board = w5BoardOf(loc); }
    if (!board.length) return null;
    const save = (next) => { if (bind) h.setVar(bind, next); else h.setLocal(path, "board", next); };
    const lockedNow = isLocked();
    const move = (srcCol, srcIdx, dstCol) => {
      if (isLocked()) return; // a locked card keeps its board as answered
      if (srcCol < 0 || dstCol < 0 || srcCol >= board.length || dstCol >= board.length) return;
      if (board[srcCol][1][srcIdx] === undefined) return;
      const next = board.map((c) => [c[0], c[1].slice()]);
      const card = next[srcCol][1].splice(srcIdx, 1)[0];
      next[dstCol][1].push(card);
      save(next);
    };
    const canDrag = !lockedNow && typeof ui.dragItem === "function" && typeof ui.dropZone === "function";
    const group = "kanban:" + path;
    const cols = board.map((colDef, ci) => {
      const colTitle = colDef[0], cards = colDef[1];
      const cardNodes = cards.map((card, ki) => {
        const cardFrame = ui.frame({ key: path + ".card." + ci + "." + ki, direction: "row", w: "full", gap: 6, align: "center", radius: 10, border: P.line, fill: P.tile, px: 10, py: 9 }, [
          ui.icon("menu", { size: 14, color: "icon-weak", key: path + ".grip" + ci + "." + ki }),
          text(card, { size: 13, color: "text-base" }, { key: path + ".ct" + ci + "." + ki, grow: 1, shrink: true, truncate: true }),
          ui.iconButton({ key: path + ".mvL" + ci + "." + ki, icon: "chevron-left", label: t("movePrev"), size: "small", disabled: lockedNow || ci <= 0, onPress: () => move(ci, ki, ci - 1) }),
          ui.iconButton({ key: path + ".mvR" + ci + "." + ki, icon: "chevron-right", label: t("moveNext"), size: "small", disabled: lockedNow || ci >= board.length - 1, onPress: () => move(ci, ki, ci + 1) }),
        ]);
        return canDrag ? ui.dragItem({ key: path + ".drag" + ci + "." + ki, group, data: ci + ":" + ki, label: card, w: "full", cursor: "grab" }, [cardFrame]) : cardFrame;
      });
      const inner = ui.frame({ key: path + ".colf" + ci, w: "full", direction: "col", gap: 10 }, [
        ui.row({ key: path + ".ch" + ci, gap: 8, align: "center", w: "full" }, [
          text(colTitle, S.heading, { key: path + ".cti" + ci, grow: 1, shrink: true, truncate: true }),
          badgeNode(String(cards.length), null, path + ".cb" + ci),
        ]),
        ui.col({ key: path + ".cards" + ci, gap: 8, w: "full" }, cardNodes.length ? cardNodes : [text(t("noCards"), S.caption, { key: path + ".empty" + ci })]),
      ]);
      const zone = canDrag ? ui.dropZone({
        key: path + ".zone" + ci, group, w: "full", grow: 1, shrink: true,
        onDrop: (ev) => {
          const data = ev && ev.data !== undefined && ev.data !== null ? str(ev.data) : "";
          const p = data.split(":");
          if (p.length === 2) move(Math.floor(num(p[0])), Math.floor(num(p[1])), ci);
        },
      }, [inner]) : inner;
      return ui.col({ key: path + ".col" + ci, grow: 1, w: 0, shrink: true, minW: 150 }, [zone]);
    });
    const kids = [];
    if (title) kids.push(text(title, S.heading, { key: path + ".t" }));
    kids.push(ui.row({ key: path + ".cols", gap: 10, w: "full", align: "start", scrollX: true }, cols));
    return col(path, 10, kids);
  };
  C.Board = C.Kanban;

  // Charts' data helper: Series("Name", [values]) is data, not drawn by itself.
  C.Series = () => null;
  C.Event = (a, path) => C.Timeline([[{ comp: "Event", args: a }]], path);
  C.Step = (a, path) => C.Steps([[{ comp: "Step", args: a }]], path);

  function comp(c, path, o) {
    const fn = C[c.comp];
    if (!fn) return null; // unknown components are left out
    try { return fn(Array.isArray(c.args) ? c.args : [], path, o); }
    catch (e) { h.warn(c.comp, e); return null; }
  }

  // Draws a whole card. A Submit outside a Form may come before its fields, or after one that just
  // went away: when the fields drawn say otherwise than it was drawn with, draw once more.
  function draw(c, path) {
    const pass = () => {
      drawing = new Map(); loose = [];
      const n = comp(c, path);
      fields = drawing;
      return n;
    };
    const n = pass();
    if (!loose.length) return n;
    const required = scopeBad(null).required;
    return loose.some((seen) => seen !== required) ? pass() : n;
  }

  return { comp, draw, node, C, S, TONES, iconName, ICONS };
}

module.exports = { create, pairsOf, seriesOf, toneOf, isTone, iconName };
