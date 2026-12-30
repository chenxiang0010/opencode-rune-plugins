// The layout engine of TerpPilot (https://github.com/OnlyTerp/TerpPilot, Apache-2.0: see ../LICENSE-engine and
// ../NOTICE), ported from Python to JavaScript for the BetterUI board. A script goes in, placed parts come out.
// Changes: one file, no Excalidraw export, formulas left out, the tilt of a note comes from a plain hash.
const ENGINE = (STOCK) => {
"use strict";
const cos = (d) => Math.cos(d * Math.PI / 180), sin = (d) => Math.sin(d * Math.PI / 180);
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]), sum = (l) => { let s = 0; for (const v of l) s += v; return s; };
const mx = (l, d = 0) => { let m = null; for (const v of l) if (m === null || v > m) m = v; return m === null ? d : m; };
const mn = (l, d = 0) => { let m = null; for (const v of l) if (m === null || v < m) m = v; return m === null ? d : m; };
const best = (l, f) => { let b, m = Infinity, any = false; for (const v of l) { const k = f(v); if (!any || k < m) { b = v; m = k; any = true; } } return b; };
const by = (l, f) => l.map((v, i) => [f(v), i, v]).sort((a, b) => { const x = [].concat(a[0]), y = [].concat(b[0]); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return a[1] - b[1]; }).map((t) => t[2]);
const pairs = (l) => l.slice(1).map((q, i) => [l[i], q]), ring1 = (r) => r.map((p, i) => [p, r[(i + 1) % r.length]]);
const even2 = (v) => { const f = Math.floor(v), d = v - f; return d < .5 ? f : d > .5 ? f + 1 : f % 2 ? f + 1 : f; };
const set = (s) => new Set(s.split(" ")), has = (o, k) => Object.prototype.hasOwnProperty.call(o, k), eq = (a, b) => a === b || a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
const strip = (s, c) => { let i = 0, j = s.length; while (i < j && c.includes(s[i])) i++; while (j > i && c.includes(s[j - 1])) j--; return s.slice(i, j); };
const lstrip = (s, c) => { let i = 0; while (i < s.length && c.includes(s[i])) i++; return s.slice(i); };
const split = (s) => s.split(/\s+/).filter(Boolean);

// ---- the script
const TONES = { green: "lime", yellow: "amber", gold: "amber", purple: "violet", gray: "grey", black: "ink", white: "ink", neutral: "ink", cyan: "teal", magenta: "pink" };
const TONE = set("lime amber red blue violet grey teal pink orange ink");
const BOXES = set("card data ask note stat code say list icon text node level at dot art");
const HOLDERS = set("row col grid zone layers versus steps cycle hub timeline tree sequence funnel pyramid matrix chart");
const FREE = set("title sub key yes no item callout path tag who");
const words2 = (s) => Object.fromEntries(s.split(" ").map((t) => t.split("=")));
const SAME = words2("box=card database=data db=data decision=ask sticky=note bubble=say quote=say number=stat group=zone column=col columns=row flow=row process=steps loop=cycle mindmap=hub compare=versus vs=versus subtitle=sub takeaway=key bullet=item step=card point=dot actor=who leaf=node image=art drawing=art label=text stack=layers layer=zone person=icon");
const FLAGS = set("big dash plain row col in out fill bar line right left above below both star");
const ICONS = words2("robot=bot person=user people=users computer=monitor pc=monitor ai=sparkles idea=lightbulb money=banknote time=clock warning=triangle-alert alert=triangle-alert gear=settings email=mail chat=message-circle message=message-circle web=globe internet=globe browser=app-window document=file-text doc=file-text chart=chart-line graph=chart-line home=house edit=pencil microphone=mic speaker=volume-2 voice=audio-lines sound=volume-2 photo=image picture=image phone=smartphone db=database storage=database security=shield stop=octagon-x question=circle-help ok=circle-check yes=circle-check tick=check cross=x fire=flame speed=gauge fast=zap tools=wrench tool=wrench mouse=mouse-pointer-click loop=repeat growth=trending-up api=plug memory=memory-stick chip=cpu gpu=cpu shop=store buy=shopping-cart sell=tag deploy=rocket launch=rocket world=earth food=utensils water=droplet plant=sprout eyes=eye screen=monitor yesno=circle-help tree=tree-pine");
// how alike two words are, as Python's difflib counts it
function alike(a, b) {
  const go = (a0, a1, b0, b1) => { let bi = a0, bj = b0, n = 0; for (let i = a0; i < a1; i++) for (let j = b0; j < b1; j++) { let k = 0; while (i + k < a1 && j + k < b1 && a[i + k] === b[j + k]) k++; if (k > n) { n = k; bi = i; bj = j; } } return n ? n + go(a0, bi, b0, bj) + go(bi + n, a1, bj + n, b1) : 0; };
  return 2 * go(0, a.length, 0, b.length) / (a.length + b.length || 1);
}
// What the eye takes for one letter: an emoji may be several code points (a skin tone, a family, a flag).
const SEG = new Intl.Segmenter(undefined, { granularity: "grapheme" }), letters = (s) => Array.from(SEG.segment(s), (g) => g.segment);
const isEmoji = (s) => /\p{Extended_Pictographic}|\p{RI}|\u20E3/u.test(s) && letters(s).length === 1;
const icons = new Map();
function icon(name) {
  if (isEmoji(name)) return ["emoji", [name]];
  name = String(name).toLowerCase().trim().replace(/[_ ]/g, "-");
  if (icons.has(name)) return icons.get(name);
  const asked = name, all = STOCK.icons; let got = null;
  if (/^(brand|logo):/.test(name)) { const k = name.slice(name.indexOf(":") + 1).replace(/[^a-z0-9]/g, ""); got = has(STOCK.logos, k) ? ["logo", [STOCK.logos[k]]] : null; }
  else {
    if (!has(all, name)) name = has(ICONS, name) ? ICONS[name] : name;
    if (!has(all, name)) {
      const parts = new Set(name.split("-")), same = (k) => k.split("-").filter((t, i, l) => parts.has(t) && l.indexOf(t) === i).length;
      const near = by(Object.keys(all).filter(same), (k) => [-same(k), k.length]);
      name = near.length ? near[0] : Object.keys(all).map((k) => [alike(k, name), k]).filter((t) => t[0] >= .78).sort((x, y) => y[0] - x[0] || (y[1] > x[1] ? 1 : -1)).map((t) => t[1])[0];
    }
    got = name ? ["icon", all[name]] : null;
  }
  icons.set(asked, got); return got;
}
const known = (name) => { if (isEmoji(name)) return true; name = name.toLowerCase(); return has(STOCK.icons, name) || has(ICONS, name) || name.startsWith("brand:"); };
const cleanTone = (t) => { t = has(TONES, t) ? TONES[t] : t; return TONE.has(t) ? t : null; };
class Node {
  constructor(kind, name = "", o = {}) {
    this.kind = kind; this.id = name; this.title = o.title || ""; this.lines = o.lines || []; this.icon = o.icon || null; this.tone = o.tone || null;
    this.flags = new Set(o.flags || []); this.words = o.words || []; this.number = o.number === undefined ? null : o.number;
    this.kids = []; this.x = this.y = this.w = this.h = 0; this.up = true; this.over = null; this.shade = null;
  }
  get big() { return this.flags.has("big"); }
  get box() { return [this.x, this.y, this.x + this.w, this.y + this.h]; }
  all() { const out = [this]; for (const k of this.kids) out.push(...k.all()); return out; }
}
const W1 = "[\\p{L}\\p{N}_]", NAME = W1 + "(?:" + W1 + "|[.\\-])*", LIST = "(" + NAME + "(?:\\s*,\\s*" + NAME + ")*)";
const ARROW = new RegExp("^" + LIST + "\\s*(<?(?:-->|->|=>|==>|--|→|-\\.->))\\s*" + LIST + "\\s*(?::\\s*(.*))?$", "u");
const tidy = (s) => split(String(s).replace(/\*\*|__|`/g, "").replace(/\\n/g, " ")).join(" ");
const steps1 = (nums) => { for (let i = 1; i <= nums.size; i++) if (!nums.has(i)) return false; return true; };
function read(script) {
  let top = new Node("col", "all"), arrows = []; const extra = { title: "", sub: "", key: "", callouts: [] }, path = [[-1, top]], seen = new Set();
  for (const raw of String(script).replace(/\t/g, "  ").split(/\r?\n/)) {
    let line = raw.trim(); if (!line || /^(```|\/\/|#)/.test(line)) continue;
    const deep = raw.length - raw.trimStart().length; line = line.replace(/^[-*•] +/, "");
    while (path[path.length - 1][0] >= deep) path.pop();
    const on = path[path.length - 1][1]; let m = ARROW.exec(line);
    if (m) {
      let label = tidy(m[4] || ""), number = null; const n = /^(?:\(|#)?(\d{1,2})(?:\)|[.:])?(?:\s+(?=[^\d\s%])|$)(.*)$/.exec(label);
      if (n) { label = n[2]; number = +n[1]; }
      for (const a of m[1].split(/\s*,\s*/)) for (const b of m[3].split(/\s*,\s*/)) {
        if (on.kind === "sequence") on.kids.push(new Node("send", "", { title: label, lines: [tidy(m[4] || "")], words: [a, b], number, flags: m[2] === "-->" || m[2] === "<-->" ? ["dash"] : [] }));
        else arrows.push({ a, b, text: label, said: tidy(m[4] || ""), n: number, dash: /^<*(-->|-\.->)$/.test(m[2]), fat: m[2].includes("="), both: m[2].includes("<"), head: m[2] !== "--" });
      }
      continue;
    }
    const part = (s, c) => { const i = s.indexOf(c); return i < 0 ? [s, "", ""] : [s.slice(0, i), c, s.slice(i + c.length)]; };
    let [head, colon, rest] = line.includes(": ") ? part(line, ": ") : line.endsWith(":") ? [line.slice(0, -1), ":", ""] : part(line, ":");
    if (!rest && /\b(?:brand|logo)$/.test(head) || /\b(?:brand|logo)$|\d$/.test(head) && !line.includes(": ") && !line.endsWith(":")) { head = line; colon = rest = ""; }
    let words = split(head), kind = words.length ? words[0].toLowerCase() : ""; kind = has(SAME, kind) ? SAME[kind] : kind;
    const plain = words.length ? lstrip(line.slice(words[0].length), ": ") : "";
    if (kind === "title" || kind === "sub" || kind === "key") { extra[kind] = tidy(plain); continue; }
    if (on.kind === "chart") {
      m = /^(.*)(?<=[\s:|=])([-+]?\$?\d[\d.,]*)\s*([^\d\s*]{0,6})((?:\s+[a-z*]+|\s*\*)*)\s*$/.exec(line.replace(/"/g, ""));
      if (m) { const tail = split(m[4].toLowerCase()); on.kids.push(new Node("value", "", { title: strip(tidy(m[1]), " :|="), words: [parseFloat(m[2].replace(/[$,]/g, "").replace(/\.+$/, "")), m[3], m[2].includes("$") ? "$" : ""], flags: m[4].includes("*") || tail.includes("star") || tail.includes("big") ? ["star"] : [], tone: tail.map(cleanTone).find(Boolean) })); }
      continue;
    }
    if (kind === "yes" || kind === "no" || kind === "item") { on.kids.push(new Node(kind, "", { title: tidy(plain) })); continue; }
    if (kind === "path") { on.kids.push(new Node("path", "", { title: rest.trim(), tone: words.slice(1).map(cleanTone).find(Boolean), flags: words.slice(1).filter((f) => FLAGS.has(f)) })); continue; }
    if (kind === "text" && !colon) { rest = plain; words = words.slice(0, 1); }
    else if (!BOXES.has(kind) && !HOLDERS.has(kind) && !FREE.has(kind)) {
      if (!colon && on !== top && BOXES.has(on.kind) && on.kind !== "node") { on.lines.push(tidy(line)); continue; }
      kind = on.kind === "tree" || on.kind === "node" ? "node" : "card";
      if (colon && words.length < 5) words = [kind].concat(words); else { rest = line; words = [kind]; }
    } else if (!colon && !HOLDERS.has(kind) && kind !== "art" && words.length > 1 && !known(words[1])) { rest = plain; words = words.slice(0, 1); }
    const parts = rest.trim().split(/\s*\|\s*/).map(tidy), low1 = (p) => p.toLowerCase();
    const n = new Node(kind, "", { title: parts[0], lines: parts.slice(1).filter((p) => p && !FLAGS.has(low1(p))), flags: parts.slice(1).map(low1).filter((p) => FLAGS.has(p)) });
    for (let t of words.slice(1)) {
      t = strip(t, ",()[]"); const low = t.toLowerCase();
      if (FLAGS.has(low)) n.flags.add(low); else if (low === "focus" || low === "main" || low === "hero") n.flags.add("big");
      else if (cleanTone(low) && n.tone === null) n.tone = cleanTone(low);
      else if (/^#?\d{1,2}\.?$/.test(low) && !["dot", "tag", "art", "at", "grid", "stat"].includes(kind)) n.number = +low.replace(/\D/g, "");
      else n.words.push(t);
    }
    if (kind === "at" || kind === "stat" || kind === "dot") {
      let i = n.words.length - 1; while (i > 0 && !known(n.words[i])) i--;
      n.icon = i > 0 ? n.words.splice(i, 1)[0] : null; n.words = n.words.map((t) => t.replace(/_/g, " "));
    } else if (!["callout", "tag", "art", "grid"].includes(kind) && n.words.length) {
      const e = n.words.findIndex(isEmoji), own = e < 0 ? null : n.words.splice(e, 1)[0]; // an emoji is the icon, wherever it stands
      n.id = n.words[0] || ""; n.icon = own || n.words.slice(1).find((v) => v !== "-" && v !== "none") || null;
      if (n.icon === null && known(n.id) && (n.id.startsWith("brand:") || kind === "icon")) n.icon = n.id;
    }
    if (kind === "callout") { extra.callouts.push(n); continue; }
    const base = n.id || [...n.title.toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, "_")].slice(0, 24).join("") || kind; let i = 2; n.id = base;
    while (seen.has(n.id)) n.id = base + i++;
    seen.add(n.id); on.kids.push(n); path.push([deep, n]);
  }
  const nums = new Set(arrows.map((e) => e.n).filter(Boolean));
  if (nums.size && !steps1(nums)) arrows = arrows.map((e) => ({ ...e, text: e.said, n: null }));
  for (const s of top.all()) if (s.kind === "sequence") {
    const sends = s.kids.filter((k) => k.kind === "send"), ok = steps1(new Set(sends.map((k) => k.number).filter(Boolean)));
    for (const k of sends) { if (!ok) { k.title = k.lines[0]; k.number = null; } k.lines = []; }
  }
  while (top.kids.length === 1 && (top.kids[0].kind === "row" || top.kids[0].kind === "col")) top = top.kids[0];
  return [top, arrows, extra];
}

// ---- boxes and lines
const grow = (b, v) => [b[0] - v, b[1] - v, b[2] + v, b[3] + v], middle = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
const inside = (p, b) => b[0] < p[0] && p[0] < b[2] && b[1] < p[1] && p[1] < b[3];
const apart = (a, b) => Math.max(b[0] - a[2], a[0] - b[2], b[1] - a[3], a[1] - b[3]);
const cover = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
function hits(p, q, b) {
  let t0 = 0, t1 = 1;
  for (let i = 0; i < 2; i++) { const d = q[i] - p[i]; if (Math.abs(d) < 1e-9) { if (!(b[i] < p[i] && p[i] < b[i + 2])) return false; continue; } let a = (b[i] - p[i]) / d, c = (b[i + 2] - p[i]) / d; if (a > c) { const t = a; a = c; c = t; } if (a > t0) t0 = a; if (c < t1) t1 = c; }
  return t0 < t1 - 1e-9;
}
const cross = (p, q, a, b) => { const turn = (o, s, t) => (s[0] - o[0]) * (t[1] - o[1]) - (s[1] - o[1]) * (t[0] - o[0]); return turn(p, q, a) * turn(p, q, b) < 0 && turn(a, b, p) * turn(a, b, q) < 0; };
function together(p, q, a, b, near = 2) { for (let i = 0; i < 2; i++) { const j = 1 - i; if (Math.abs(p[j] - q[j]) < 1 && Math.abs(a[j] - b[j]) < 1 && Math.abs(p[j] - a[j]) < near) return Math.max(0, Math.min(Math.max(p[i], q[i]), Math.max(a[i], b[i])) - Math.max(Math.min(p[i], q[i]), Math.min(a[i], b[i]))); } return 0; }
function edgeOf(b, p, q, gap) { const dx = q[0] - p[0], dy = q[1] - p[1]; let t = Math.min(dx ? Math.abs(((dx > 0 ? b[2] : b[0]) - p[0]) / dx) : 9e9, dy ? Math.abs(((dy > 0 ? b[3] : b[1]) - p[1]) / dy) : 9e9); const far = Math.hypot(dx, dy) || 1; if (t > 8e9) t = 0; return [p[0] + dx * t + dx / far * gap, p[1] + dy * t + dy / far * gap]; }
function softCorners(pts, r = 14) {
  const out = [pts[0]];
  for (let n = 0; n + 2 < pts.length; n++) { const a = pts[n], b = pts[n + 1], c = pts[n + 2], ab = dist(a, b), bc = dist(b, c), s = Math.min(r, ab / 2, bc / 2); if (s < 1) continue; const p = [0, 1].map((i) => b[i] + (a[i] - b[i]) / ab * s), q = [0, 1].map((i) => b[i] + (c[i] - b[i]) / bc * s); for (const t of [0, .25, .5, .75, 1]) out.push([0, 1].map((i) => (1 - t) ** 2 * p[i] + 2 * t * (1 - t) * b[i] + t * t * q[i])); }
  return out.concat([pts[pts.length - 1]]);
}
function curve(pts, n = 10) { const out = [], p = [pts[0], ...pts, pts[pts.length - 1]]; for (let s = 0; s + 3 < p.length; s++) { const [a, b, c, d] = p.slice(s, s + 4); for (let k = 0; k < n; k++) { const t = k / n; out.push([0, 1].map((i) => .5 * (2 * b[i] + (c[i] - a[i]) * t + (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i]) * t * t + (3 * b[i] - a[i] - 3 * c[i] + d[i]) * t ** 3))); } } return out.concat([pts[pts.length - 1]]); }
function thin(pts, off) {
  if (pts.length < 3) return pts; const keep = new Set([0, pts.length - 1]), todo = [[0, pts.length - 1]];
  while (todo.length) { const [i, j] = todo.pop(); if (j - i < 2) continue; const [ax, ay] = pts[i], [bx, by_] = pts[j], far = Math.hypot(bx - ax, by_ - ay); let k = i + 1, m = -1; for (let n = i + 1; n < j; n++) { const p = pts[n], d = far > 1e-6 ? Math.abs((bx - ax) * (ay - p[1]) - (ax - p[0]) * (by_ - ay)) / far : Math.hypot(p[0] - ax, p[1] - ay); if (d > m) { m = d; k = n; } } if (m > off) { keep.add(k); todo.push([i, k], [k, j]); } }
  return [...keep].sort((a, b) => a - b).map((i) => pts[i]);
}
const area = (r) => sum(ring1(r).map(([a, b]) => a[0] * b[1] - b[0] * a[1])) / 2;
function solid(lines) {
  const within = (p, r) => { let n = false; for (const [a, b] of ring1(r)) if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) n = !n; return n; };
  const out = [];
  for (const r of by(lines.filter((r) => r.length > 2), (r) => -Math.abs(area(r)))) { const home = out.find((o) => within(r[0], o[0]) && !o[1].some((h) => within(r[0], h))); if (home && out.filter((o) => within(r[0], o[0])).length % 2) home[1].push(r); else out.push([r, []]); }
  return out.map(([ring, holes]) => { const way = area(ring); for (let h of holes) { if (area(h) * way > 0) h = h.slice().reverse(); let bi = 0, bj = 0, m = Infinity; for (let i = 0; i < ring.length; i++) for (let j = 0; j < h.length; j++) { const d = dist(ring[i], h[j]); if (d < m) { m = d; bi = i; bj = j; } } ring = [...ring.slice(0, bi + 1), ...h.slice(bj), ...h.slice(0, bj + 1), ...ring.slice(bi)]; } return ring; });
}
const WAY = [[1, 0], [0, 1], [-1, 0], [0, -1]];
function ports(b, tips) { const [cx, cy] = middle(b), w = b[2] - b[0], h = b[3] - b[1], out = []; for (const [f, x] of tips ? [[0, 0]] : [[0, 0], [-.25, 95], [.25, 95]]) { if (!f || h > 70) out.push([[b[2], cy + f * h], 0, x], [[b[0], cy + f * h], 2, x]); if (!f || w > 110) out.push([[cx + f * w, b[3]], 1, x], [[cx + f * w, b[1]], 3, x]); } return out; }
function over(p, q, a, b) { for (let i = 0; i < 2; i++) { const j = 1 - i; if (Math.abs(p[j] - q[j]) < 1 && Math.abs(a[i] - b[i]) < 1) return p[i] + .5 < a[i] && a[i] <= q[i] + .5 && Math.min(a[j], b[j]) + .5 < p[j] && p[j] < Math.max(a[j], b[j]) - .5; } return false; }
class Heap { constructor() { this.a = []; } push(v) { const a = this.a; let i = a.push(v) - 1; while (i) { const p = (i - 1) >> 1; if (this.less(a[p], v)) break; a[i] = a[p]; i = p; } a[i] = v; } less(x, y) { return x[0] !== y[0] ? x[0] < y[0] : x[1] < y[1]; } pop() { const a = this.a, r = a[0], v = a.pop(); if (a.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= a.length) break; if (c + 1 < a.length && this.less(a[c + 1], a[c])) c++; if (this.less(v, a[c])) break; a[i] = a[c]; i = c; } a[i] = v; } return r; } }
function lead(A, B, walls, used, kin, gap = 7, { rims = [], tips = [false, false], zones = [], m = 20 } = {}) {
  const every = walls.concat([A, B]), dx = middle(B)[0] - middle(A)[0], dy = middle(B)[1] - middle(A)[1], side = [dx, dy, -dx, -dy];
  const lean = (d) => side[d] >= .5 * Math.max(Math.abs(dx), Math.abs(dy)) ? 0 : side[d] > 0 ? 45 : 90;
  let pa = ports(A, tips[0]).map(([p, d, x]) => [p, d, x + lean(d)]), pb = ports(B, tips[1]).map(([p, d, x]) => [p, d, x + lean((d + 2) % 4)]);
  const xs0 = new Set([(A[2] + B[0]) / 2, (B[2] + A[0]) / 2, mn(every.map((b) => b[0])) - 50, mx(every.map((b) => b[2])) + 50]), ys0 = new Set([(A[3] + B[1]) / 2, (B[3] + A[1]) / 2, mn(every.map((b) => b[1])) - 50, mx(every.map((b) => b[3])) + 50]);
  for (const b of every) { xs0.add(b[0] - m).add(b[2] + m); ys0.add(b[1] - m).add(b[3] + m); }
  for (const [p, d] of pa.concat(pb)) d % 2 ? xs0.add(p[0]) : ys0.add(p[1]);
  const lines = used.map(([a, b, name]) => [a, b, kin(name)]), taken = (p) => 420 * lines.some(([a, b, own]) => !own && Math.min(dist(p, a), dist(p, b)) < 15);
  pa = pa.map(([p, d, x]) => [p, d, x + taken(p)]); pb = pb.map(([p, d, x]) => [p, d, x + taken(p)]);
  for (const [a, b, own] of lines) [xs0, ys0].forEach((s, i) => { if (Math.abs(a[i] - b[i]) < 1) own ? s.add(a[i]) : s.add(a[i] - 18).add(a[i] + 18); });
  const xs = [...xs0].sort((a, b) => a - b), ys = [...ys0].sort((a, b) => a - b), X = xs.length, Y = ys.length, xi = new Map(xs.map((v, i) => [v, i])), yi = new Map(ys.map((v, i) => [v, i]));
  const thick = walls.map((b) => grow(b, 12)).concat([grow(A, 6), grow(B, 6)]), memo = new Float64Array(X * Y * 2).fill(-1);
  const cost = (a, b, flat) => {
    const at = (a * Y + b) * 2 + (flat ? 1 : 0); if (memo[at] !== -1) return memo[at];
    const p = [xs[a], ys[b]], q = flat ? [xs[a + 1], ys[b]] : [xs[a], ys[b + 1]];
    for (const t of thick) if (hits(p, q, t)) return memo[at] = Infinity;
    const far = Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]); let total = far, shared = false;
    for (const [s, t, own] of lines) { if (own) shared = shared || together(p, q, s, t, 1) > 1; else total += 260 * (together(p, q, s, t, 13) > 1) + 220 * over(p, q, s, t); }
    if (rims.some(([s, t]) => together(p, q, s, t, 11) > 1)) total += 200;
    for (const z of zones) total += cover([p[0], p[1], q[0] + 1, q[1] + 1], z);
    return memo[at] = total - .55 * far * shared;
  };
  const N = X * Y * 4, END = N, goal = new Map(), bestAt = new Float64Array(N).fill(1e18), came = new Int32Array(N + 1).fill(-2), heap = new Heap(); let n = 0, end = -1;
  for (const [[x, y], d, extra] of pb) { const a = xi.get(x + WAY[d][0] * m), b = yi.get(y + WAY[d][1] * m); if (a !== undefined && b !== undefined) { const k = (a * Y + b) * 4 + (d + 2) % 4; goal.set(k, Math.min(goal.has(k) ? goal.get(k) : 1e9, extra)); } }
  for (const [[x, y], d, extra] of pa) { const a = xi.get(x + WAY[d][0] * m), b = yi.get(y + WAY[d][1] * m); if (a !== undefined && b !== undefined && !thick.some((t) => inside([xs[a], ys[b]], t))) { const k = (a * Y + b) * 4 + d; bestAt[k] = extra; heap.push([extra, n++, k, -1]); } }
  while (heap.a.length) {
    const [c, , s, before] = heap.pop(); if (came[s] !== -2) continue; came[s] = before; if (s === END) { end = before; break; }
    const d = s & 3, j = (s >> 2) % Y, i = ((s >> 2) - j) / Y; if (goal.has(s)) heap.push([c + goal.get(s), n++, END, s]);
    for (let t = 0; t < 4; t++) { const a = i + WAY[t][0], b = j + WAY[t][1]; if (t === (d + 2) % 4 || a < 0 || b < 0 || a >= X || b >= Y) continue; const k = (a * Y + b) * 4 + t; if (came[k] !== -2) continue; const more = cost(Math.min(i, a), Math.min(j, b), !(t & 1)); if (more === Infinity) continue; const total = c + more + 70 * (t !== d); if (total < bestAt[k]) { bestAt[k] = total; heap.push([total, n++, k, s]); } }
  }
  if (end < 0) { const a = middle(A), b = middle(B); return [edgeOf(A, a, b, gap), edgeOf(B, b, a, gap)]; }
  let pts = [], first, s = end; const last = end & 3; while (s >= 0) { const j = (s >> 2) % Y; pts.push([xs[((s >> 2) - j) / Y], ys[j]]); first = s & 3; s = came[s]; } pts.reverse();
  const a = pts[0], b = pts[pts.length - 1]; pts = [[a[0] - WAY[first][0] * (m - gap + 2), a[1] - WAY[first][1] * (m - gap + 2)], ...pts, [b[0] + WAY[last][0] * (m - gap), b[1] + WAY[last][1] * (m - gap)]];
  const out = [pts[0]]; for (let i = 1; i + 1 < pts.length; i++) { const o = out[out.length - 1], p = pts[i], q = pts[i + 1]; if (!(Math.abs(o[0] - p[0]) < .5 && Math.abs(p[0] - q[0]) < .5 || Math.abs(o[1] - p[1]) < .5 && Math.abs(p[1] - q[1]) < .5)) out.push(p); }
  return out.concat([pts[pts.length - 1]]);
}

// ---- outlines of icons and drawings
function bezier(a, b, c, d, n = 20) { if (!d) { const q = b; d = c; b = [0, 1].map((k) => a[k] + 2 / 3 * (q[k] - a[k])); c = [0, 1].map((k) => d[k] + 2 / 3 * (q[k] - d[k])); } const out = []; for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t; out.push([0, 1].map((k) => u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k])); } return out; }
const drawn = new Map();
function svg(d) {
  d = String(d); if (drawn.has(d)) return drawn.get(d); const key = d;
  const num = "\\s*,?\\s*([-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?)", arc = new RegExp(num.repeat(3) + "\\s*,?\\s*([01])\\s*,?\\s*([01])" + num.repeat(2), "g");
  d = d.replace(/([Aa])([^A-Za-z]+)/g, (_, c, r) => c + " " + r.replace(arc, "$1 $2 $3 $4 $5 $6 $7 "));
  const tk = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [], out = [], need = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
  let now = [0, 0], first = now, cmd = null, last = null, i = 0;
  while (i < tk.length) {
    if (/^[A-Za-z]$/.test(tk[i])) cmd = tk[i++]; if (cmd === null) break;
    const up = cmd.toUpperCase(), rel = cmd !== up ? 1 : 0, v = tk.slice(i, i + need[up]).map(Number); if (v.length < need[up] || v.some(Number.isNaN)) break; i += need[up];
    const at = (k) => [v[k] + now[0] * rel, v[k + 1] + now[1] * rel], cur = () => out[out.length - 1];
    if (up === "Z") { if (out.length && cur().length > 1) cur().push(first); now = first; last = cmd = null; continue; }
    if (up === "M") { now = first = at(0); out.push([now]); cmd = rel ? "l" : "L"; last = null; continue; }
    const e = out.length && cur()[cur().length - 1]; if (!e || Math.abs(e[0] - now[0]) > 1e-6 || Math.abs(e[1] - now[1]) > 1e-6) out.push([now]); // the original splits a line on a rounding error
    let to; const back = (k) => last && last[0] === k ? [2 * now[0] - last[1][0], 2 * now[1] - last[1][1]] : now;
    if ("LHV".includes(up)) { to = up === "L" ? at(0) : up === "H" ? [v[0] + now[0] * rel, now[1]] : [now[0], v[0] + now[1] * rel]; last = null; cur().push(to); }
    else if (up === "C" || up === "S") { const c1 = up === "C" ? at(0) : back("C"), c2 = up === "C" ? at(2) : at(0); to = up === "C" ? at(4) : at(2); cur().push(...bezier(now, c1, c2, to, 48)); last = ["C", c2]; }
    else if (up === "Q" || up === "T") { const c1 = up === "Q" ? at(0) : back("Q"); to = up === "Q" ? at(2) : at(0); cur().push(...bezier(now, c1, to, null, 40)); last = ["Q", c1]; }
    else { to = at(5); last = null; cur().push(...roundArc(now, to, v).slice(1)); }
    now = to;
  }
  const r = out.filter((l) => l.length > 1); drawn.set(key, r); return r;
}
function roundArc(a, b, v) {
  let rx = Math.abs(v[0]), ry = Math.abs(v[1]); const turn = v[2] * Math.PI / 180, large = v[3] !== 0, sweep = v[4] !== 0; if (!rx || !ry || a[0] === b[0] && a[1] === b[1]) return [a, b];
  const co = Math.cos(turn), si = Math.sin(turn), dx = (a[0] - b[0]) / 2, dy = (a[1] - b[1]) / 2, x = co * dx + si * dy, y = -si * dx + co * dy, big = Math.max(1, Math.sqrt((x / rx) ** 2 + (y / ry) ** 2)); rx *= big; ry *= big;
  const k = Math.sqrt(Math.max(0, (rx * ry) ** 2 / ((rx * y) ** 2 + (ry * x) ** 2) - 1)) * (large === sweep ? -1 : 1), cx = k * rx * y / ry, cy = -k * ry * x / rx, mx_ = co * cx - si * cy + (a[0] + b[0]) / 2, my = si * cx + co * cy + (a[1] + b[1]) / 2;
  const t0 = Math.atan2((y - cy) / ry, (x - cx) / rx), t1 = Math.atan2((-y - cy) / ry, (-x - cx) / rx), go = t1 - t0 + (sweep && t1 < t0 ? 2 * Math.PI : !sweep && t1 > t0 ? -2 * Math.PI : 0), n = Math.max(6, Math.floor(Math.abs(go) / .05));
  return Array.from({ length: n + 1 }, (_, i) => { const t = t0 + go * i / n; return [mx_ + rx * Math.cos(t) * co - ry * Math.sin(t) * si, my + rx * Math.cos(t) * si + ry * Math.sin(t) * co]; });
}

// ---- letters
const FONTS = { hand: ["Excalifont", 1.25], clean: ["Nunito", 1.35], loud: ["Lilita One", 1.15], code: ["Comic Shanns", 1.25] }, TITLE = 46, SUB = 23, ZONE = 24, LABEL = 22, DETAIL = 17.5, SMALL = 17;
function wide(text, size, font = "hand") { const w = STOCK.letters[FONTS[font][0]]; let s = 0;
  // Emojis and other scripts are not in the table: the page measures them.
  if (STOCK.measure) for (const ch of text) if (w[ch] === undefined) return STOCK.measure(text) * size * 1.015;
  for (const ch of text) { const v = w[ch]; s += v !== undefined ? v : ch.codePointAt(0) > 0x2E80 ? 100 : 62; } return s * size / 100 * 1.015; }
function wrap(text, size, room, font) {
  const words = split(text), fill = (limit) => { const rows = []; let now = ""; for (const v of words) { if (now && wide(now + " " + v, size, font) > limit) { rows.push(now); now = v; } else now = (now + " " + v).trim(); } if (now) rows.push(now); return rows; };
  let rows = fill(room); if (rows.length > 1) { let low = mx(words.map((v) => wide(v, size, font))), high = Math.max(room, low); for (let i = 0; i < 9; i++) { const mid = (low + high) / 2; if (fill(mid).length <= rows.length) high = mid; else low = mid; } rows = fill(high); } return rows;
}
class Words {
  constructor(text, size, room, tone = "ink", { font = "hand", align = "center" } = {}) { this.rows = (typeof text === "string" ? [text] : text).flatMap((t) => wrap(t, size, room, font)); this.size = size; this.tone = tone; this.font = font; this.align = align; this.w = mx(this.rows.map((r) => wide(r, size, font))); this.h = this.rows.length * size * FONTS[font][1]; }
  at(x, y, w = null, { align, ...more } = {}) { align = align || this.align; if (w !== null) x += align === "left" ? 0 : align === "center" ? (w - this.w) / 2 : w - this.w; return { k: "text", x, y, w: this.w, h: this.h, rows: this.rows, size: this.size, tone: this.tone, font: this.font, align, ...more }; }
}
const L = { align: "left" }, isList = (k) => k.kind === "yes" || k.kind === "no" || k.kind === "item";

class Picture {
  constructor(script, room = 1, fold = false) {
    [this.top, this.arrows, this.extra] = read(script); let kids = this.top.kids; this.long = this.top.kind === "row" && kids.length > 3;
    if (fold && this.long) { const half = (kids.length + 1) >> 1, a = new Node("row", "row_1"), b = new Node("row", "row_2"); a.kids = kids.slice(0, half); b.kids = kids.slice(half).reverse(); this.top = new Node("col", "all"); this.top.kids = [a, b]; }
    Object.assign(this, { room, parts: [], stage: 0, group: null, serial: 0, solid: [], words: [], anchors: new Map(), by: new Map(this.top.all().filter((n) => n.id).map((n) => [n.id, n])) });
    this.arrows = this.arrows.map((e) => ({ ...e, a: this.who(e.a), b: this.who(e.b) })).filter((e) => e.a && e.b && e.a !== e.b); this.settle(this.top);
    for (const n of this.top.all()) if (n.kind === "steps") n.kids.forEach((a, i) => { const b = n.kids[i + 1]; a.number = a.number || i + 1; if (b && !this.arrows.some((e) => e.a === a.id && e.b === b.id || e.a === b.id && e.b === a.id)) this.arrows.push({ a: a.id, b: b.id, text: "", n: null, dash: false, fat: false, both: false, head: true }); });
    this.measure(this.top); this.place(this.top, 0, 0, this.top.w, this.top.h); this.draw(this.top); this.group = null; this.connect(); this.around();
  }
  who(name) { if (this.by.has(name)) return name; const low = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, ""), q = low(name); for (const [i, n] of this.by) if (q === low(i) || q === low(n.title)) return i; return null; }
  settle(n) { for (const k of n.kids) { k.over = n; k.shade = n.tone && (HOLDERS.has(n.kind) && n.kind !== "hub" && n.kind !== "tree" || n.kind === "node") ? n.tone : n.shade; k.up = !["col", "zone", "list"].includes(n.kind) || n.kind === "zone" && n.flags.has("row"); this.settle(k); } }
  tone(n, other = "ink") { return n.tone || n.shade || other; }

  // ---- how big
  across(n) { return n.kind === "row" || n.kind === "zone" && n.flags.has("row"); }
  gaps(n, kids, flat) {
    const home = new Map(), out = []; kids.forEach((k, i) => { for (const d of k.all()) home.set(d.id, i); });
    for (let i = 0; i + 1 < kids.length; i++) {
      const on = this.arrows.filter((e) => home.has(e.a) && home.has(e.b) && Math.min(home.get(e.a), home.get(e.b)) <= i && i < Math.max(home.get(e.a), home.get(e.b))); let near = on.filter((e) => Math.abs(home.get(e.a) - home.get(e.b)) === 1); if (!near.length) near = on;
      if (!on.length) { out.push(isList(kids[i]) && isList(kids[i + 1]) ? 13 : HOLDERS.has(kids[i].kind) || HOLDERS.has(kids[i + 1].kind) ? 38 : 26); continue; }
      const need = mx(near.map((e) => [this.label(e), e]).filter((t) => t[0].rows.length).map(([t, e]) => (flat ? t.w : t.h) + (flat ? 32 : 46) * !!e.n)), fan = flat && need && new Set(on.filter((e) => !e.text).map((e) => e.b)).size > 1;
      out.push(Math.max(flat ? 76 : 60, need + (flat ? 58 : 36)) + 8 * Math.min(3, new Set(on.map((e) => e.a)).size - 1) + 60 * !!fan);
    }
    return out;
  }
  label(e) { return new Words(e.text, SMALL, 150 * this.room, "mute"); }
  measure(n) { for (const k of n.kids) this.measure(k); (SIZE[n.kind] || (BOXES.has(n.kind) ? SIZE.card : SIZE.box)).call(this, n); }
  even(kids, flat) { const same = kids.filter((k) => ["card", "data", "node", "who", "at"].includes(k.kind) && !k.big && !k.flags.has("plain")); if (same.length > 1) for (const f of ["w", "h"]) { const most = mx(same.map((k) => k[f])), least = mn(same.map((k) => k[f])); if (most < 1.75 * least || f === (flat ? "h" : "w")) for (const k of same) k[f] = most; } }
  ring(n) { const many = Math.max(1, n.kids.length); return Array.from({ length: many }, (_, i) => [n.rx * cos(n.start + 360 * i / many), n.ry * sin(n.start + 360 * i / many)]); }
  spread(n, core, near, gap, flat) {
    const kids = n.kids; let r = 80, boxes = [];
    while (r < 1200) { n.rx = r * flat; n.ry = r; const at = this.ring(n); boxes = kids.map((k, i) => [at[i][0] - k.w / 2, at[i][1] - k.h / 2, at[i][0] + k.w / 2, at[i][1] + k.h / 2]); if (boxes.every((a, i) => boxes.slice(0, i).every((b) => apart(a, b) >= near)) && boxes.every((a) => apart(a, core) >= gap)) break; r += 8; }
    const all = boxes.concat([core]); n.off = [mn(all.map((b) => b[0])), mn(all.map((b) => b[1]))]; n.w = mx(all.map((b) => b[2])) - n.off[0]; n.h = mx(all.map((b) => b[3])) - n.off[1];
  }

  // ---- where
  place(n, x, y, w, h) { n.x = x; n.y = y; n.w = w; n.h = h; if (n.flags.has("band")) PLACE.band.call(this, n); else if (PLACE[n.kind]) PLACE[n.kind].call(this, n); else if (n.kids.length && n.gap) PLACE.box.call(this, n); }

  // ---- drawing
  add(p) { if (!("stage" in p)) p.stage = this.stage; if (!("group" in p)) p.group = this.group; this.parts.push(p); if (p.k === "text") this.words.push([p.x, p.y, p.x + p.w, p.y + p.h]); return p; }
  rect(x, y, w, h, more) { return this.add({ k: "rect", x, y, w, h, stroke: ["ink", 4], fill: null, sw: 2, soft: true, ...more }); }
  line(points, more) { return this.add({ k: "line", points, stroke: ["ink", 4], sw: 2, ...more }); }
  arrow(points, more) { return this.add({ k: "arrow", points, a: null, b: null, head: true, stroke: ["ink", 4], sw: 2.5, group: null, ...more }); }
  round(x, y, r, more) { return this.add({ k: "ellipse", x: x - r, y: y - r, w: 2 * r, h: 2 * r, ...more }); }
  mark(name, x, y, size, tone, inner = null) {
    const got = icon(name), k = size / 24; let strokes = [];
    if (got && got[0] === "emoji") { this.add({ k: "emoji", x, y, w: size, h: size, text: got[1][0] }); return; }
    for (const d of got ? got[1] : []) { const lines = svg(d).map((l) => thin(l.map(([a, b]) => [x + a * k, y + b * k]), .3)); if (got[0] === "logo") for (const r of solid(lines)) this.line(r, { stroke: null, fill: [tone, 4], rough: 0, closed: true }); else strokes = strokes.concat(lines); }
    const size_ = (r) => r.length > 3 && dist(r[0], r[r.length - 1]) < 1.2 * k ? Math.abs(area(r)) : 0;
    for (const l of by(strokes, (r) => -size_(r))) this.line(l, { stroke: [tone, 4], fill: size_(l) > 9 * k * k ? inner : null, sw: Math.max(1.6, 1.65 * k), rough: 0 });
  }
  own() { this.group = "g" + ++this.serial; }
  hold(n, box = null, frame = true) { const b = box || n.box; this.anchors.set(n.id, b); this.solid.push(n.box); if (frame) this.rect(b[0], b[1], b[2] - b[0], b[3] - b[1], { id: n.id, stroke: null }); }
  draw(n) {
    if (!["row", "col", "grid", "yes", "no", "item"].includes(n.kind)) this.stage++; const was = this.group;
    if (BOXES.has(n.kind) || isList(n) || n.kind === "who") this.own();
    (DRAW[n.kind] || (HOLDERS.has(n.kind) || !BOXES.has(n.kind) ? DRAW.box : DRAW.card)).call(this, n); this.group = was;
    if (!["list", "art", "matrix", "chart", "funnel", "pyramid", "tree", "sequence"].includes(n.kind)) for (const k of n.kids) this.draw(k);
  }
  skin(n) {
    const own = n.tone !== "ink" ? n.tone : null; let tone = this.tone(n);
    if (n.big) { tone = tone !== "ink" ? tone : "lime"; return { stroke: [tone, 4], fill: [tone, 1], sw: 3.5 }; }
    if (own) { const held = n.over && n.over.kind === "zone"; return { stroke: [own, 4], fill: held && n.over.tone === own ? ["paper", 0] : [own, held && n.over.tone !== own ? 1 : 0], sw: 2 }; }
    return { stroke: [tone, 4], fill: ["paper", 0], sw: 2 };
  }
  badge(number, x, y, tone, r = 17) { const t = new Words(String(number), 21, 90, "paper"); this.solid.push([x - r, y - r, x + r, y + r]); this.round(x, y, r, { stroke: [tone, 4], fill: [tone, 4], sw: 2 }); this.add(t.at(x - r, y - t.h / 2, 2 * r)); }
  barrel(n, look) { const { x, y, w, h } = n, lid = 26, half = (cy) => Array.from({ length: 16 }, (_, i) => [x + w / 2 + w / 2 * cos(i * 12), cy + lid / 2 * sin(i * 12)]); this.line([[x + w, y + lid / 2], ...half(y + h - lid / 2), [x, y + lid / 2], ...half(y + lid / 2).reverse()], { closed: true, ...look }); this.add({ k: "ellipse", x, y, w, h: lid, ...look }); }
  tied(n) { return this.arrows.some((e) => e.a === n.id || e.b === n.id); }

  // ---- arrows
  spot(name) { return this.anchors.get(name) || this.by.get(name).box; }
  connect() {
    const used = [], zones = this.top.all().filter((n) => n.kind === "zone"); this.rims = [];
    for (const [x0, y0, x1, y1] of zones.map((n) => n.box)) this.rims.push([[x0, y0], [x1, y0]], [[x0, y1], [x1, y1]], [[x0, y0], [x0, y1]], [[x1, y0], [x1, y1]]);
    for (const e of by(this.arrows, (e) => [e.fat ? 0 : 1, dist(middle(this.spot(e.a)), middle(this.spot(e.b)))])) { e.path = this.route(e, used); for (const [p, q] of pairs(e.path)) used.push([p, q, [e.a, e.b, e.dash]]); }
    this.arrows.forEach((e, i) => { const a = this.by.get(e.a), b = this.by.get(e.b); e.i = 90 + i; e.tone = e.fat ? [[a.tone, b.tone, a.shade].find((t) => t && t !== "ink") || "lime", 4] : ["ink", 3]; this.arrow(e.path, { a: e.a, b: e.b, head: e.head, both: e.both, dash: e.dash, stroke: e.tone, sw: e.fat ? 4 : 2.5, stage: e.i, elbow: e.path.length > 2 }); });
    const lines = this.arrows.flatMap((e) => pairs(e.path).map(([p, q]) => [p, q, e])); for (const e of this.arrows) if (e.text || e.n) this.name(e, lines);
  }
  route(e, used) {
    const A = this.spot(e.a), B = this.spot(e.b), gap = 7, na = this.by.get(e.a), nb = this.by.get(e.b), twin = this.arrows.some((o) => o.a === e.b && o.b === e.a), loose = (n) => ["icon", "say", "art"].includes(n.kind);
    const within = (b) => na.kids.length && inside(middle(b), A) || nb.kids.length && inside(middle(b), B);
    const walls = this.solid.filter((b) => !eq(b, A) && !eq(b, B) && !within(b) && !(cover(b, A) > 0 && loose(na)) && !(cover(b, B) > 0 && loose(nb))), kin = (n) => n[2] === e.dash && (n[0] === e.a && this.by.get(n[0]).kind !== "ask" || n[1] === e.b);
    for (let i = 0; i < 2; i++) {
      const j = 1 - i; if (A[i + 2] + 12 >= B[i] && B[i + 2] + 12 >= A[i]) continue; const low = Math.max(A[j], B[j]) + 12, high = Math.min(A[j + 2], B[j + 2]) - 12;
      for (const box of by([A, B], (b) => b[j + 2] - b[j])) {
        const at = (box[j] + box[j + 2]) / 2 + (!twin ? 0 : e.a < e.b ? 13 : -13), p = [at, at], q = [at, at]; if (A[i + 2] < B[i]) { p[i] = A[i + 2] + gap - 2; q[i] = B[i] - gap; } else { p[i] = A[i] - gap + 2; q[i] = B[i + 2] + gap; }
        if (low <= at && at <= high && !walls.some((b) => hits(p, q, grow(b, 5))) && !used.some(([a, b, n]) => !kin(n) && together(p, q, a, b, 9) > 4)) return [p, q];
      }
    }
    return lead(A, B, walls, used, kin, gap, { rims: this.rims, tips: [na.kind === "ask", nb.kind === "ask"], zones: this.top.all().filter((n) => n.kind === "zone" && !n.all().some((k) => k.id === e.a || k.id === e.b)).map((n) => n.box) });
  }
  name(e, lines) {
    const r = 15, sizes = [this.label(e)], aside = e.n ? 2 : 7; let top = null; if (sizes[0].rows.length === 1 && sizes[0].w > 90 && e.text.includes(" ")) sizes.push(new Words(e.text, SMALL, sizes[0].w * .62, "mute"));
    const mine = lines.filter((l) => l[2] === e), others = lines.filter((l) => l[2] !== e), marks = this.solid.concat(this.words), all = others.concat(mine);
    for (const t of sizes) for (const [p, q] of mine) {
      const far = dist(p, q), flat = Math.abs(p[1] - q[1]) < 1; if (far < 26 && mine.length > 1) continue; const own = 90 * others.some(([a, b]) => together(p, q, a, b) > 8);
      for (const f of [.5, .38, .62, .25, .75]) { const x = p[0] + (q[0] - p[0]) * f, y = p[1] + (q[1] - p[1]) * f, off = e.n ? r + 5 : 7;
        for (let side = 0; side < 2; side++) {
          const [a, b] = flat ? [x - t.w / 2, side ? y + off : y - t.h - off] : [side ? x - off - aside - t.w : x + off + aside, y - t.h / 2], box = [a, b, a + t.w, b + t.h], g3 = grow(box, 3), g1 = grow(box, 1), g2 = grow(box, 2);
          let bad = .5 * sum(marks.map((o) => cover(g3, o))) + 400 * all.filter((s) => hits(s[0], s[1], g1)).length + 170 * this.rims.filter((s) => hits(s[0], s[1], g2)).length;
          bad += Math.abs(f - .5) * 40 + side * 6 + own + 25 * (t !== sizes[0]) + (flat ? Math.max(0, t.w + 16 - far) * .8 : 8) - Math.min(far, 200) * .05; if (e.n && dist([x, y], e.path[e.path.length - 1]) < r + 18) bad += 300; // the number would hide the arrow's tip
          if (!top || bad < top[0]) top = [bad, box, [x, y], t];
        } }
    }
    if (top && top[3].rows.length) this.add(top[3].at(top[1][0], top[1][1], null, { stage: e.i, group: null }));
    if (top && e.n) { const was = this.stage; this.stage = e.i; this.group = "n" + e.i; this.badge(e.n, top[2][0], top[2][1], e.fat ? e.tone[0] : "blue", r); this.stage = was; this.group = null; }
  }
  size() { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const p of this.parts) { const r = reach(p); a = Math.min(a, r[0]); b = Math.min(b, r[1]); c = Math.max(c, r[2]); d = Math.max(d, r[3]); } return [a, b, c, d]; }
  callout(c) {
    const name = this.who(c.words.join(" ")) || c.words.map((v) => this.who(v)).find(Boolean); if (!name) return; this.stage++;
    const A = this.spot(name), t = new Words([c.title].concat(c.lines), 21, 230, c.tone || "red"), lines = this.parts.filter((p) => p.k === "arrow").flatMap((p) => pairs(p.points)), zones = this.top.all().filter((n) => n.kind === "zone").map((n) => n.box), whole = this.size(), mid = middle(A), marks = this.solid.concat(this.words), stops = this.solid.filter((o) => !eq(o, A) && !inside(mid, o)); let top = null;
    for (const far of [56, 76, 100, 140, 190]) for (let a = 0; a < 360; a += 15) {
      const dx = cos(a), dy = sin(a), p = edgeOf(A, mid, [mid[0] + dx * 999, mid[1] + dy * 999], 0), cx = p[0] + dx * far + t.w / 2 * dx, cy = p[1] + dy * far + t.h / 2 * dy, box = [cx - t.w / 2, cy - t.h / 2, cx + t.w / 2, cy + t.h / 2], e0 = edgeOf(A, mid, [cx, cy], 0), i = Math.abs(Math.abs(e0[0] - mid[0]) - (A[2] - A[0]) / 2) < .5 ? 0 : 1;
      const end = [0, 1].map((j) => { const s = .2 * (A[j + 2] - A[j]); return j !== i ? Math.min(Math.max(e0[j], A[j] + s), A[j + 2] - s) : e0[j] + (e0[j] > mid[j] ? 9 : -9); }), start = edgeOf(box, [cx, cy], end, 7), g8 = grow(box, 8), g6 = grow(box, 6), g14 = grow(box, 14);
      let bad = far * 1.2; for (const o of marks) bad += cover(g8, o); if (top && bad >= top[0]) continue;
      for (const s of lines) bad += 700 * hits(s[0], s[1], g6) + 200 * cross(start, end, s[0], s[1]) + 260 * (Math.min(dist(end, s[0]), dist(end, s[1])) < 26);
      for (const o of stops) bad += 500 * hits(start, end, o); for (const o of this.words) bad += 300 * hits(start, end, o);
      for (const z of zones) bad += 900 * (cover(g14, z) > 0 && !(z[0] + 8 <= box[0] && z[1] + 8 <= box[1] && box[2] + 8 <= z[2] && box[3] + 8 <= z[3]));
      bad += 2.2 * (Math.max(0, whole[0] - box[0]) + Math.max(0, box[2] - whole[2]) + Math.max(0, whole[1] - box[1]) + Math.max(0, box[3] - whole[3])); if (!top || bad < top[0]) top = [bad, box, start, end];
    }
    const [, box, p, q] = top, side = (q[0] - p[0]) * (p[1] - q[1]) > 0 ? .2 : -.2; this.add(t.at(box[0], box[1], null, { group: null })); this.solid.push(box);
    this.arrow([p, [(p[0] + q[0]) / 2 + side * (q[1] - p[1]), (p[1] + q[1]) / 2 - side * (q[0] - p[0])], q], { b: name, curve: true, stroke: [c.tone || "red", 4], sw: 2.2 });
  }
  around() {
    const x = this.extra; if (!this.parts.length && !x.title) return; this.stage = 200; for (const c of x.callouts) this.callout(c);
    const [x0, y0, x1, y1] = this.parts.length ? this.size() : [0, 0, 1280, 0], w = x1 - x0, mid = (x0 + x1) / 2;
    if (x.key) { this.stage = 300; this.group = "key"; const t = new Words(x.key, 27, Math.max(420, Math.min(w * .9, 1000))); t.rows.forEach((row, i) => { const ww = wide(row, 27), y = y1 + 44 + i * 27 * 1.25, a = mid - ww / 2 - 12; this.line([[a, y + 5], [a + ww * .5, y + 2], [a + ww + 24, y + 4], [a + ww + 20, y + 31], [a + ww * .45, y + 34], [a + 5, y + 32]], { closed: true, stroke: null, fill: ["pen", 1], rough: 1.5 }); }); this.add(t.at(mid - t.w / 2, y1 + 44)); }
    if (x.title) {
      this.stage = -2; this.group = "title"; const t = new Words(x.title, TITLE, Math.max(760, w)), s = new Words(x.sub, SUB, Math.max(700, w), "mute"), y = y0 - t.h - (s.rows.length ? s.h + 8 : 0) - 46; this.add(t.at(mid - t.w / 2, y));
      const under = y + t.h + 1, ww = wide(t.rows[t.rows.length - 1], TITLE), a = mid - ww / 2; this.line(curve([[a + 4, under + 3], [a + ww * .3, under], [a + ww * .7, under + 3.5], [a + ww - 6, under - 1]]), { stroke: ["lime", 3], sw: 4 }); if (s.rows.length) { this.stage = -1; this.add(s.at(mid - s.w / 2, under + 13)); }
    }
  }
}
const reach = (p) => { if (!p.points) return [p.x, p.y, p.x + p.w, p.y + p.h]; let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const [x, y] of p.points) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; } return [a, b, c, d]; };

const SIZE = {
  box(n) {
    const kids = n.kids, zone = n.kind === "zone", pad = zone ? 26 : 0; n.head = zone && n.title ? new Words(n.title, ZONE, 520, this.tone(n), L) : null; n.note = zone && n.lines.length ? new Words(n.lines, SMALL, 420, "mute", L) : null; n.pad = pad; n.under = pad + (n.head ? n.head.h + 14 : 0) + (n.note ? n.note.h + 4 : 0);
    const flat = this.across(n); this.even(kids, flat); n.gap = this.gaps(n, kids, flat); const w = flat ? sum(kids.map((k) => k.w)) + sum(n.gap) : mx(kids.map((k) => k.w), 120), h = flat ? mx(kids.map((k) => k.h), 30) : sum(kids.map((k) => k.h)) + sum(n.gap);
    n.w = Math.max(w, n.head ? n.head.w + (n.icon ? 42 : 0) : 0, n.note ? n.note.w : 0) + 2 * pad; n.h = h + n.under + pad;
  },
  grid(n) { n.many = n.words.length && /^[1-9]$/.test(n.words[0]) ? +n.words[0] : n.kids.length <= 4 ? 2 : 3; this.even(n.kids, true); const rows = []; for (let i = 0; i < n.kids.length; i += n.many) rows.push(n.kids.slice(i, i + n.many)); n.cw = mx(n.kids.map((k) => k.w), 100); n.ch = rows.map((r) => mx(r.map((k) => k.h))); n.w = n.many * n.cw + (n.many - 1) * 26; n.h = sum(n.ch) + 26 * (rows.length - 1); },
  layers(n) {
    for (const z of n.kids) {
      if (!z.kids.length) { z.kids = z.lines.map((t, i) => new Node("card", z.id + "_" + i, { title: t })); z.lines = []; } z.kind = "zone"; z.flags.add("row").add("band"); for (const k of z.kids) { k.up = false; k.shade = z.tone; this.measure(k); } this.even(z.kids, true);
      z.head = new Words(z.title, ZONE, 190, this.tone(z), L); z.note = z.lines.length ? new Words(z.lines, SMALL, 190, "mute", L) : null; z.gap = this.gaps(z, z.kids, true);
    }
    n.side = mx(n.kids.map((z) => Math.max(z.head.w + (z.icon ? 44 : 0), z.note ? z.note.w : 0))) + 50; const inner = mx(n.kids.map((z) => sum(z.kids.map((k) => k.w)) + sum(z.gap)));
    for (const z of n.kids) { z.w = n.side + inner + 52; z.h = mx(z.kids.map((k) => k.h).concat([z.head.h + (z.note ? z.note.h + 4 : 0)])) + 36; } n.gap = this.gaps(n, n.kids, false).map((g) => g > 45 ? g : 16); n.w = mx(n.kids.map((z) => z.w)); n.h = sum(n.kids.map((z) => z.h)) + sum(n.gap);
  },
  versus(n) { for (const k of n.kids) if (k.kind !== "zone") { k.kind = "zone"; if (!k.kids.length) k.kids = k.lines.map((t) => new Node("item", "", { title: t })); k.lines = []; this.measure(k); } const w = mx(n.kids.map((k) => k.w), 100), h = mx(n.kids.map((k) => k.h), 100); for (const k of n.kids) { k.w = w; k.h = h; } n.gap = Array(Math.max(0, n.kids.length - 1)).fill(88); n.w = w * n.kids.length + sum(n.gap); n.h = h; },
  steps(n) { const many = n.kids.length; n.many = Math.max(1, many <= 5 ? many : many <= 10 ? Math.ceil(many / 2) : 5); this.even(n.kids, true); n.cw = mx(n.kids.map((k) => k.w), 100); n.ch = mx(n.kids.map((k) => k.h), 60); n.step = mx([66].concat(this.arrows.filter((e) => e.text && n.kids.some((k) => k.id === e.a)).map((e) => this.label(e).w + 48))); const rows = Math.ceil(many / n.many), c = Math.min(many, n.many); n.w = c * n.cw + (c - 1) * n.step; n.h = rows * n.ch + (rows - 1) * 66; },
  yes(n) { n.text = new Words(n.title, 20, 300 * this.room, "ink", L); n.w = n.text.w + 36; n.h = Math.max(n.text.h, 26); },
  text(n) { n.text = new Words([n.title].concat(n.lines), n.big ? 30 : 20, 420 * this.room, this.tone(n), { align: n.up ? "center" : "left" }); n.w = n.text.w; n.h = n.text.h; },
  stat(n) { n.num = new Words(n.words.join(" ") || n.title, n.big ? 72 : 52, 600, this.tone(n, "blue")); n.text = new Words((n.words.length ? [n.title] : []).concat(n.lines), 18, 210 * this.room, "mute"); n.w = Math.max(n.num.w, n.text.w) + 12; n.h = n.num.h * .92 + n.text.h; },
  code(n) { n.text = new Words("", 17, 900, "ink", { font: "code", align: "left" }); n.text.rows = [n.title].concat(n.lines).filter(Boolean); n.text.w = mx(n.text.rows.map((r) => wide(r, 17, "code")), 60); n.text.h = n.text.rows.length * 17 * 1.25; n.w = n.text.w + 40; n.h = n.text.h + 32; },
  note(n) { n.text = new Words([n.title].concat(n.lines), 20, 200 * this.room); n.w = Math.max(120, n.text.w + 40); n.h = Math.max(84, n.text.h + 36); },
  say(n) { n.text = new Words([n.title].concat(n.lines), n.big ? 22 : 20, 260 * this.room); n.w = Math.max(90, n.text.w + 44); n.h = n.text.h + 48; },
  ask(n) { n.text = new Words([n.title].concat(n.lines), LABEL, 150 * this.room); n.w = n.text.w * 1.5 + 56; n.h = n.text.h * 1.55 + 48; },
  list(n) { n.head = new Words(n.title, LABEL, 320, this.tone(n), L); n.kids = n.kids.filter(isList).concat(n.lines.map((t) => new Node("item", "", { title: t }))); n.lines = []; for (const k of n.kids) { k.over = n; SIZE.yes.call(this, k); } n.w = mx([n.head.w].concat(n.kids.map((k) => k.w))) + 44; n.h = 36 + n.head.h + sum(n.kids.map((k) => k.h + 8)); },
  icon(n) { n.mark = n.big ? 84 : 58; n.text = new Words(n.title, LABEL + 4 * n.big, 190 * this.room); n.more = new Words(n.lines, DETAIL, 200 * this.room, "mute"); n.w = Math.max(n.mark, n.text.w, n.more.w) + 8; n.h = n.mark + 8 + n.text.h + n.more.h; },
  card(n) {
    const big = n.big, room = (big ? 250 : n.up ? 190 : 230) * this.room; n.icon = n.icon && icon(n.icon) ? n.icon : null; n.mark = !n.icon ? 0 : n.up ? big ? 62 : 42 : big ? 50 : 36; const align = !n.up && n.icon ? "left" : "center"; n.text = new Words(n.title, big ? 30 : LABEL, room, "ink", { align }); n.more = new Words(n.lines, big ? 20 : DETAIL, room * 1.08, "mute", { align });
    const [px, py] = big ? [30, 24] : [20, 16], words = Math.max(n.text.w, n.more.w), high = n.text.h + (n.more.rows.length ? n.more.h + 3 : 0); if (n.up) { n.w = Math.max(words, n.mark) + 2 * px; n.h = high + (n.mark ? n.mark + 8 : 0) + 2 * py; } else { n.w = words + (n.mark ? n.mark + 16 : 0) + 2 * px; n.h = Math.max(high, n.mark) + 2 * py; } n.w = Math.max(n.w, 104); n.h = Math.max(n.h, 58) + (n.kind === "data" ? 26 : 0);
  },
  who(n) { n.up = true; SIZE.card.call(this, n); },
  at(n) { n.when = new Words(n.words.join(" "), 25, 400, this.tone(n, "blue")); SIZE.card.call(this, n); },
  art(n) {
    const v = n.words.filter((t) => /^[\d.]+$/.test(t)).map(Number), pts = n.kids.filter((k) => k.kind === "path").flatMap((k) => svg(k.title).flat()), X = pts.map((p) => p[0]), Y = pts.map((p) => p[1]); n.ox = mn(X); n.oy = mn(Y); if (pts.length) { n.aw = mx(X) - n.ox; n.ah = mx(Y) - n.oy; } else [n.aw, n.ah] = v.length >= 2 ? v : [320, 240]; n.lead = [0, 0, 0, 0];
    for (const t of n.kids) if (t.kind === "tag") { t.text = new Words([t.title].concat(t.lines), 19, 170, this.tone(t), L); const p = t.words.filter((v) => /^-?[\d.]+$/.test(v)).map(Number).concat([n.aw / 2, n.ah / 2]), S = ["left", "right", "above", "below"]; t.px = p[0] - n.ox; t.py = p[1] - n.oy; t.side = S.find((f) => t.flags.has(f)) || (t.px >= n.aw / 2 ? "right" : "left"); const i = S.indexOf(t.side); n.lead[i] = Math.max(n.lead[i], (i < 2 ? t.text.w : t.text.h) + 46); }
    n.w = n.aw + n.lead[0] + n.lead[1]; n.h = n.ah + n.lead[2] + n.lead[3] + (n.title ? 34 : 0);
  },
  cycle(n) { this.even(n.kids, true); n.text = new Words(n.title, 28, 210); n.more = new Words(n.lines, DETAIL, 210, "mute"); n.start = -90; n.mark = n.icon && icon(n.icon) ? 56 : 0; const w = Math.max(n.text.w, n.more.w, n.mark), h = n.text.h + n.more.h + n.mark; this.spread(n, [-w / 2, -h / 2, w / 2, h / 2], 56, 44, 1.3); },
  hub(n) { const many = n.kids.length, c = n.core = new Node("card", n.id + "_core", { title: n.title, lines: n.lines, icon: n.icon, tone: n.tone || "lime", flags: ["big"] }); SIZE.card.call(this, c); this.even(n.kids, true); n.start = many === 4 ? -45 : many % 2 ? -90 : -90 + 180 / Math.max(1, many); this.spread(n, [-c.w / 2, -c.h / 2, c.w / 2, c.h / 2], 26, 62, 1.65); },
  timeline(n) { n.two = n.kids.length > 4; const slot = mx(n.kids.map((k) => Math.max(k.w, (k.when || k).w)), 100); n.slot = Math.max((slot + 28) * (n.two ? .62 : 1), mx(n.kids.map((k) => (k.when || k).w)) + 26); const high = mx(n.kids.filter((k, i) => n.two && i % 2 === 0).map((k) => k.h)), low = mx(n.kids.filter((k, i) => !n.two || i % 2).map((k) => k.h)); n.edge = slot / 2 + 10; n.above = n.two ? high + 52 : 46; n.w = n.slot * Math.max(0, n.kids.length - 1) + slot + 70; n.h = n.above + low + 52; },
  tree(n) {
    n.root = new Node("node", n.id + "_root", { title: n.title, lines: n.lines, icon: n.icon, tone: n.tone || "lime", flags: ["big"] }); n.root.kids = n.kids; n.rows = []; const leaves = (k) => k.kids.length ? sum(k.kids.map(leaves)) : 1, depth = (k) => 1 + mx(k.kids.map(depth)); n.flat = leaves(n.root) > 7 || depth(n.root) > 3;
    const level = (k, d) => { k.up = !n.flat; SIZE.card.call(this, k); (n.rows[d] = n.rows[d] || []).push(k); for (const c of k.kids) level(c, d + 1); }; level(n.root, 0); const [i, j] = n.flat ? ["h", "w"] : ["w", "h"];
    for (const r of n.rows) for (const f of ["w", "h"]) { const most = mx(r.map((k) => k[f])); if (f === j || most < 1.4 * mn(r.map((k) => k[f]))) for (const k of r) k[f] = most; } n.apart = n.flat ? 18 : 28;
    const span = (k) => k.span = Math.max(k[i], k.kids.length ? sum(k.kids.map(span)) + n.apart * (k.kids.length - 1) : 0); span(n.root); const far = sum(n.rows.map((r) => mx(r.map((k) => k[j])))) + 64 * (n.rows.length - 1); [n.w, n.h] = n.flat ? [far, n.root.span] : [n.root.span, far];
  },
  sequence(n) {
    n.cast = n.kids.filter((k) => k.kind !== "send"); n.sends = n.kids.filter((k) => k.kind === "send"); for (const k of n.cast) { k.kind = "who"; SIZE.who.call(this, k); } const w = mx(n.cast.map((c) => c.w)), h = mx(n.cast.map((c) => c.h)); for (const k of n.cast) { k.w = w; k.h = h; }
    const names = new Map(n.cast.map((k, i) => [k.id, i])); n.sends = n.sends.filter((s) => s.words.every((v) => names.has(this.who(v)))); for (const s of n.sends) { [s.a, s.b] = s.words.map((v) => names.get(this.who(v))); s.text = new Words(s.title, 18, 230); } n.between = []; n.ys = []; let y = h + 34;
    for (let i = 0; i + 1 < n.cast.length; i++) { const need = mx(n.sends.filter((s) => Math.min(s.a, s.b) === i && Math.max(s.a, s.b) === i + 1).map((s) => s.text.w + 78).concat(n.sends.filter((s) => s.a === s.b && s.b === i).map((s) => s.text.w + 60))); n.between.push(Math.max(110, need - w)); }
    for (const s of n.sends) { y += s.text.h + 16 + 14 * (s.a === s.b); n.ys.push(y); y += 14; } n.w = w * n.cast.length + sum(n.between); n.h = y + 22;
  },
  funnel(n) { for (const k of n.kids) { k.text = new Words(k.title, 24, 260); k.more = new Words(k.lines, 19, 260, "mute", L); } n.most = mx(n.kids.map((k) => k.text.w), 100) + 330; const side = mx(n.kids.map((k) => k.more.w)); n.one = mx([64].concat(n.kids.map((k) => k.text.h + 34))); n.w = n.most + (side ? side + 70 : 0); n.h = (n.one + 8) * n.kids.length; },
  matrix(n) { n.axis = [n.title].concat(n.lines).map((t) => t.split(/\s*(?:>|→| to )\s*/).map((s) => s.trim())).concat([["", ""], ["", ""]]).slice(0, 2).map((e) => e.concat(["", ""]).slice(0, 2)); n.w = 700; n.h = 520; },
  chart(n) { n.head = n.title ? new Words(n.title, LABEL, 420, "ink", L) : null; n.vals = n.kids.filter((k) => k.kind === "value"); const slot = Math.min(140, mx([78].concat(n.vals.map((v) => wide(v.title, 17) + 14)))); n.w = n.flags.has("line") ? 460 : Math.max(320, slot * n.vals.length); n.h = 250 + (n.head ? n.head.h + 14 : 0); },
};
SIZE.no = SIZE.item = SIZE.yes; SIZE.node = SIZE.card; SIZE.pyramid = SIZE.funnel;

const PLACE = {
  box(n) {
    const flat = this.across(n), x = n.x + n.pad, y = n.y + n.under, w = n.w - 2 * n.pad, h = n.h - n.under - n.pad, wide_ = (k) => k.kind === "zone" || k.kind === "layers", many = n.kids.filter(wide_).length, extra = Math.max(0, (flat ? w : h) - sum(n.kids.map((k) => flat ? k.w : k.h)) - sum(n.gap)), more = flat && many ? extra / many : 0; let at = (flat ? x : y) + (more ? 0 : extra / 2); const lists = n.kids.some(isList);
    if (n.kind === "zone" && n.head && !flat) { const c = n.kids.length, loose = lists || c < 2 ? 0 : Math.min(46, extra / (c - 1)); n.gap = n.gap.map((g) => g + loose); at = y + (lists ? 0 : (extra - loose * (c - 1)) / 2); } const tall = mx(n.kids.filter((k) => k.kind === "zone").map((k) => k.h));
    n.kids.forEach((k, i) => { const g = n.gap[i] || 0; if (flat) { const high = k.kind === "zone" && k.h > .6 * tall ? tall : k.h; this.place(k, at, y + (h - high) / 2, k.w + more * wide_(k), high); at += k.w + g; } else { const each = wide_(k) ? w : k.w; this.place(k, x + (isList(k) ? 0 : (w - each) / 2), at, each, k.h); at += k.h + g; } });
    if (n.kids.some((o) => o.kids.length)) for (const k of n.kids) {
      if (!BOXES.has(k.kind)) continue; const held = new Set(n.kids.filter((z) => z.kids.length).flatMap((z) => z.all())), near = this.arrows.flatMap((e) => (e.a === k.id ? [e.b] : []).concat(e.b === k.id ? [e.a] : [])).map((i) => this.by.get(i)).filter((o) => held.has(o)); if (!near.length) continue;
      if (flat) this.place(k, k.x, Math.min(Math.max(y, (mn(near.map((o) => o.y)) + mx(near.map((o) => o.y + o.h)) - k.h) / 2), y + h - k.h), k.w, k.h); else this.place(k, Math.min(Math.max(x, (mn(near.map((o) => o.x)) + mx(near.map((o) => o.x + o.w)) - k.w) / 2), x + w - k.w), k.y, k.w, k.h);
    }
  },
  band(n) { const space = n.w - n.over.side - 52, total = sum(n.kids.map((k) => k.w)) + sum(n.gap), more = n.kids.every((k) => k.kind === "card") ? Math.min(60, Math.max(0, space - total) / Math.max(1, n.kids.length)) : 0; let at = n.x + n.over.side + 26 + (space - total - more * n.kids.length) / 2; n.kids.forEach((k, i) => { const high = k.kind === "card" ? n.h - 36 : k.h; this.place(k, at, n.y + (n.h - high) / 2, k.w + more, high); at += k.w + (n.gap[i] || 0); }); },
  layers(n) { let y = n.y; n.kids.forEach((z, i) => { this.place(z, n.x, y, n.w, z.h); y += z.h + (n.gap[i] || 0); }); },
  versus(n) { let x = n.x; n.kids.forEach((k, i) => { this.place(k, x, n.y, k.w, n.h); x += k.w + (n.gap[i] || 0); }); },
  grid(n) { n.kids.forEach((k, i) => { const col = i % n.many, r = (i - col) / n.many, [w, h] = k.kind === "card" || k.kind === "zone" ? [n.cw, n.ch[r]] : [k.w, k.h]; this.place(k, n.x + col * (n.cw + 26) + (n.cw - w) / 2, n.y + sum(n.ch.slice(0, r)) + 26 * r + (n.ch[r] - h) / 2, w, h); }); },
  steps(n) { n.kids.forEach((k, i) => { let col = i % n.many; const r = (i - col) / n.many; if (r % 2) col = n.many - 1 - col; this.place(k, n.x + col * (n.cw + n.step) + (n.cw - k.w) / 2, n.y + r * (n.ch + 66) + (n.ch - k.h) / 2, k.w, k.h); }); },
  cycle(n) { n.cx = n.x - n.off[0]; n.cy = n.y - n.off[1]; const at = this.ring(n); n.kids.forEach((k, i) => this.place(k, n.cx + at[i][0] - k.w / 2, n.cy + at[i][1] - k.h / 2, k.w, k.h)); },
  hub(n) { PLACE.cycle.call(this, n); const c = n.core; this.place(c, n.cx - c.w / 2, n.cy - c.h / 2, c.w, c.h); },
  timeline(n) { n.axis = n.y + n.above; n.kids.forEach((k, i) => { k.mid = n.x + n.edge + i * n.slot; k.top = n.two && i % 2 === 0; this.place(k, k.mid - k.w / 2, k.top ? n.axis - 52 - k.h : n.axis + 52, k.w, k.h); }); },
  tree(n) { const far = n.rows.map((r) => mx(r.map((k) => n.flat ? k.w : k.h))), put = (k, a, d, along) => { const b = a + (k.span - (n.flat ? k.h : k.w)) / 2; [k.x, k.y] = n.flat ? [n.x + along, n.y + b] : [n.x + b, n.y + along]; if (k.kids.length) a += (k.span - sum(k.kids.map((c) => c.span)) - n.apart * (k.kids.length - 1)) / 2; for (const q of k.kids) { put(q, a, d + 1, along + far[d] + 64); a += q.span + n.apart; } }; put(n.root, 0, 0, 0); },
  sequence(n) { let x = n.x; n.cast.forEach((k, i) => { k.x = x; k.y = n.y; x += k.w + (n.between[i] || 0); }); },
};

const DRAW = {
  box(n) {
    if (n.kind !== "zone") return; const tone = this.tone(n), band = n.flags.has("band"); this.group = "z" + n.id; this.rect(n.x, n.y, n.w, n.h, { id: n.id, stroke: [tone, 2], fill: [tone, 0], sw: 1.5, dash: n.flags.has("dash"), zone: true }); this.anchors.set(n.id, n.box);
    if (n.head) { const high = n.head.h + (n.note ? n.note.h + 4 : 0), y = n.y + (band ? (n.h - high) / 2 : 20); let x = n.x + 26; if (n.icon && icon(n.icon)) { this.mark(n.icon, x, y + (Math.min(n.head.h, 30) - 30) / 2, 30, tone); x += 42; } this.add(n.head.at(x, y)); if (n.note) this.add(n.note.at(band ? x : n.x + 26, y + n.head.h + 4)); this.solid.push([n.x + 26, y, x + n.head.w, y + n.head.h]); } this.group = null;
  },
  versus(n) { for (const [a, b] of pairs(n.kids)) { const x = (a.x + a.w + b.x) / 2, y = n.y + n.h / 2, t = new Words("vs", 25, 100); this.round(x, y, 32, { stroke: ["ink", 4], fill: ["amber", 1], sw: 2.5, group: "vs" }); this.add(t.at(x - 32, y - t.h / 2, 64, { group: "vs" })); } },
  card(n) {
    const { x, y, w, h } = n, look = this.skin(n), tone = look.stroke[0], inner = look.fill[1] === 1 ? ["paper", 0] : [tone, 1]; let top = 0; this.hold(n, null, n.flags.has("plain") || n.kind === "data"); if (n.kind === "data") { top = 26; this.barrel(n, look); } else if (!n.flags.has("plain")) this.rect(x, y, w, h, { id: n.id, dash: n.flags.has("dash"), ...look });
    const words = n.text.h + (n.more.rows.length ? n.more.h + 3 : 0); let at, left, room; if (n.up) { at = y + top + (h - top - words - (n.mark ? n.mark + 8 : 0)) / 2; left = x; room = w; if (n.mark) { this.mark(n.icon, x + (w - n.mark) / 2, at, n.mark, tone, inner); at += n.mark + 8; } } else { const pad = n.big ? 30 : 20; at = y + top + (h - top - words) / 2; left = x + pad; room = w - 2 * pad; if (n.mark) { this.mark(n.icon, left, y + top + (h - top - n.mark) / 2, n.mark, tone, inner); left += n.mark + 16; room -= n.mark + 16; } }
    this.add(n.text.at(left, at, room)); if (n.more.rows.length) this.add(n.more.at(left, at + n.text.h + 3, room)); if (n.number !== null) this.badge(n.number, x + 2, y + 2, tone);
  },
  icon(n) { this.hold(n); this.mark(n.icon || n.id, n.x + (n.w - n.mark) / 2, n.y, n.mark, this.tone(n), [this.tone(n), 1]); this.add(n.text.at(n.x, n.y + n.mark + 8, n.w)); if (n.more.rows.length) this.add(n.more.at(n.x, n.y + n.mark + 8 + n.text.h, n.w)); },
  text(n) { this.hold(n, null, this.tied(n)); this.add(n.text.at(n.x, n.y, n.w)); },
  stat(n) { this.hold(n); this.add(n.num.at(n.x, n.y, n.w)); if (n.text.rows.length) this.add(n.text.at(n.x, n.y + n.num.h * .92, n.w)); },
  code(n) { this.hold(n, null, false); this.rect(n.x, n.y, n.w, n.h, { id: n.id, stroke: ["grey", 3], fill: ["grey", 1], sw: 1.5, rough: 0 }); this.add(n.text.at(n.x + 20, n.y + 16)); },
  note(n) { let s = 7; for (const c of n.id) s = (s * 31 + c.codePointAt(0)) % 9973; const turn = [-.022, .018, .026][s % 3], tone = n.tone && n.tone !== "ink" ? n.tone : "amber"; this.hold(n, null, false); this.rect(n.x, n.y, n.w, n.h, { id: n.id, stroke: [tone, 4], fill: [tone, 1], sw: 1.5, soft: false, turn }); this.add(n.text.at(n.x, n.y + (n.h - n.text.h) / 2, n.w, { turn })); },
  say(n) { const { x, y, w } = n, h = n.h - 18, r = 18, tone = this.tone(n), turn = (cx, cy, a) => Array.from({ length: 7 }, (_, i) => [cx + r * cos(a + 15 * i), cy + r * sin(a + 15 * i)]), tail = x + Math.min(w * .28, 60); this.hold(n, [x, y, x + w, y + h]); this.line([...turn(x + r, y + r, 180), ...turn(x + w - r, y + r, 270), ...turn(x + w - r, y + h - r, 0), [tail + 20, y + h], [tail - 8, y + h + 20], [tail, y + h], ...turn(x + r, y + h - r, 90)], { closed: true, stroke: [tone, 4], fill: [tone !== "ink" ? tone : "paper", 0] }); this.add(n.text.at(x, y + (h - n.text.h) / 2, w)); },
  ask(n) { const tone = this.tone(n) !== "ink" ? this.tone(n) : "amber"; this.hold(n, null, false); this.add({ k: "diamond", x: n.x, y: n.y, w: n.w, h: n.h, id: n.id, stroke: [tone, 4], fill: [tone, 1], sw: 2 }); this.add(n.text.at(n.x, n.y + (n.h - n.text.h) / 2, n.w)); },
  list(n) { this.hold(n, null, false); this.rect(n.x, n.y, n.w, n.h, { id: n.id, ...this.skin(n) }); this.add(n.head.at(n.x + 22, n.y + 16)); let y = n.y + 16 + n.head.h + 8; for (const k of n.kids) { k.x = n.x + 22; k.y = y; DRAW.yes.call(this, k); y += k.h + 8; } },
  yes(n) { const x = n.x, y = n.y + 3, look = { sw: 3.5, rough: 1 }; if (n.kind === "yes") this.line([[x + 2, y + 11], [x + 8, y + 18], [x + 22, y + 1]], { stroke: ["lime", 4], ...look }); else if (n.kind === "no") { this.line([[x + 3, y + 2], [x + 19, y + 18]], { stroke: ["red", 4], ...look }); this.line([[x + 19, y + 2], [x + 3, y + 18]], { stroke: ["red", 4], ...look }); } else this.round(x + 11, y + 10, 4.5, { stroke: [this.tone(n), 4], fill: [this.tone(n), 4], sw: 1, rough: 0 }); this.add(n.text.at(x + 34, n.y)); this.solid.push(n.box); },
  cycle(n) {
    const kids = n.kids, many = kids.length, point = (a) => [n.cx + n.rx * cos(a), n.cy + n.ry * sin(a)], at = n.cy - (n.mark + n.text.h + n.more.h) / 2; if (n.mark) this.mark(n.icon, n.cx - n.mark / 2, at - 4, n.mark, this.tone(n) !== "ink" ? this.tone(n) : "lime"); for (const t of [n.text, n.more]) if (t.rows.length) this.add(t.at(n.cx - t.w / 2, at + n.mark + (t === n.more ? n.text.h : 0)));
    if (many > 1) kids.forEach((k, i) => { const to = kids[(i + 1) % many], step = 360 / many, g = grow(k.box, 9), h = grow(to.box, 11), out = Array.from({ length: 61 }, (_, t) => point(-90 + step * (i + t / 60))).filter((p) => !inside(p, g) && !inside(p, h)); if (out.length > 5) this.arrow([0, 1, 2, 3, 4].map((j) => out[even2(j * (out.length - 1) / 4)]), { a: k.id, b: to.id, curve: true, stroke: [this.tone(k), 4], sw: 3, stage: 90 + i }); });
  },
  hub(n) { const c = n.core, a = middle(c.box); n.kids.forEach((k, i) => { const b = middle(k.box), p = edgeOf(c.box, a, b, 8), q = edgeOf(k.box, b, a, 10), far = Math.max(1, dist(p, q)), bow = .07 * far * ((b[0] - a[0]) * (b[1] - a[1]) > 0 ? 1 : -1), pts = [p, [(p[0] + q[0]) / 2 + (q[1] - p[1]) / far * bow, (p[1] + q[1]) / 2 - (q[0] - p[0]) / far * bow], q], into = k.flags.has("in"); this.arrow(into ? pts.reverse() : pts, { a: into ? k.id : c.id, b: into ? c.id : k.id, curve: true, both: k.flags.has("both"), stroke: [this.tone(k), 4], stage: 90 + i }); }); this.own(); DRAW.card.call(this, c); this.anchors.set(n.id, c.box); },
  timeline(n) { const y = n.axis; this.arrow([[n.x, y], [n.x + n.w, y]], { stroke: ["ink", 3], sw: 3.5 }); for (const k of n.kids) { const tone = this.tone(k) !== "ink" ? this.tone(k) : "blue"; this.line(k.top ? [[k.mid, y - 10], [k.mid, k.y + k.h]] : [[k.mid, y + 10], [k.mid, k.y]], { stroke: [tone, 3], sw: 2, dash: true }); this.round(k.mid, y, 10, { stroke: [tone, 4], fill: [tone, 3], sw: 2 }); if (k.when) this.add(k.when.at(k.mid - k.when.w / 2, k.top ? y + 16 : y - 16 - k.when.h)); } },
  tree(n) { const link = (k) => { for (const c of k.kids) { let pts; if (n.flat) { const a = [k.x + k.w, k.y + k.h / 2], b = [c.x, c.y + c.h / 2], m = k.x + k.w + 32; pts = [a, [m, a[1]], [m, b[1]], b]; } else { const a = [k.x + k.w / 2, k.y + k.h], b = [c.x + c.w / 2, c.y], m = k.y + k.h + 32; pts = [a, [a[0], m], [b[0], m], b]; } this.line(softCorners(pts), { stroke: [this.tone(c), this.tone(c) !== "ink" ? 4 : 3], sw: 2.5, group: null }); link(c); } }; link(n.root); for (const row of n.rows) { this.stage++; for (const k of row) { this.own(); DRAW.card.call(this, k); } } this.anchors.set(n.id, n.root.box); },
  sequence(n) {
    for (const k of n.cast) { const x = k.x + k.w / 2; this.line([[x, k.y + k.h], [x, n.y + n.h]], { stroke: [this.tone(k), 2], sw: 2, dash: true, rough: 0, group: null }); this.own(); DRAW.card.call(this, k); }
    n.sends.forEach((s, i) => { const a = n.cast[s.a], b = n.cast[s.b], y = n.y + n.ys[i], x0 = a.x + a.w / 2, x1 = b.x + b.w / 2, tone = this.tone(a); this.stage++; this.group = "m" + this.serial + "-" + i; if (s.a === s.b) { this.arrow(softCorners([[x0, y - 12], [x0 + 40, y - 12], [x0 + 40, y + 10], [x0 + 6, y + 10]], 8), { stroke: [tone, 4] }); this.add(s.text.at(x0 + 52, y - s.text.h / 2, null, L)); return; }
      const side = x1 > x0 ? 1 : -1; this.arrow([[x0 + 4 * side, y], [x1 - 5 * side, y]], { dash: s.flags.has("dash"), stroke: [tone, 4] }); this.badge(s.number || i + 1, x0, y, tone !== "ink" ? tone : "blue", 14); const stops = [x0, x1].concat(n.cast.map((c) => c.x + c.w / 2).filter((x) => Math.min(x0, x1) < x && x < Math.max(x0, x1))).sort((p, q) => side * (p - q)), [p, q] = pairs(stops).find(([p, q]) => Math.abs(q - p) > s.text.w + 40) || [x0, x1], near = 16 * (p === x0); this.add(s.text.at(Math.min(p, q) + near * (x1 > x0), y - s.text.h - 5, Math.abs(q - p) - near)); });
  },
  funnel(n, up = false) {
    const many = Math.max(1, n.kids.length), cx = n.x + n.most / 2, order = ["blue", "teal", "lime", "amber", "orange", "red", "violet"], size = (t) => n.most * (.34 + .66 * (up ? t : 1 - t));
    n.kids.forEach((k, i) => { const y = n.y + i * (n.one + 8), tone = k.tone || n.tone || order[i % 7], a = up && i === 0 ? 24 : size(i / many), b = size((i + 1) / many), more = k.more.rows.length; this.stage++; this.own(); k.x = cx - Math.max(a, b) / 2; k.y = y; k.w = Math.max(a, b); k.h = n.one; this.hold(k, [cx - (a + b) / 4, y, more ? n.x + n.w : cx + (a + b) / 4, y + n.one]); this.line([[cx - a / 2, y], [cx + a / 2, y], [cx + b / 2, y + n.one], [cx - b / 2, y + n.one]], { closed: true, stroke: [tone, 4], fill: [tone, 1] }); this.add(k.text.at(cx - k.text.w / 2, y + (n.one - k.text.h) / 2 + 8 * (up && i === 0))); if (more) { const x = n.x + n.most + 56; this.line([[cx + (a + b) / 4 + 10, y + n.one / 2], [x - 14, y + n.one / 2]], { stroke: [tone, 3], sw: 1.5, dash: true }); this.add(k.more.at(x, y + (n.one - k.more.h) / 2)); } });
  },
  pyramid(n) { DRAW.funnel.call(this, n, true); },
  matrix(n) {
    const x = n.x + 40, y = n.y, w = n.w - 40, h = n.h - 40; this.group = "mx" + n.id; for (const [a, b, tone] of [[0, 0, "blue"], [1, 0, "lime"], [0, 1, "grey"], [1, 1, "amber"]]) this.rect(x + a * w / 2 + 3, y + b * h / 2 + 3, w / 2 - 6, h / 2 - 6, { stroke: null, fill: [tone, 0] }); this.arrow([[x, y + h], [x + w, y + h]], { group: this.group }); this.arrow([[x, y + h], [x, y]], { group: this.group });
    n.axis[0].forEach((t, side) => { const q = new Words(t, 19, 300, "mute"); if (t) this.add(q.at(side ? x + w - 6 - q.w : x + 6, y + h + 10)); }); n.axis[1].forEach((t, side) => { const q = new Words(t, 19, 300, "mute"); if (t) this.add(q.at(x - 22 - q.w / 2, (side ? y + 6 + q.w / 2 : y + h - 6 - q.w / 2) - q.h / 2, null, { turn: -Math.PI / 2 })); });
    for (const k of n.kids) { if (k.kind !== "dot") continue; const v = k.words.filter((t) => /^-?[\d.]+%?$/.test(t)).map(parseFloat).concat([50, 50]), px = x + v[0] / 100 * w, py = y + h - v[1] / 100 * h, tone = k.tone || "blue", t = new Words([k.title].concat(k.lines), k.big ? 26 : 20, 190), s = k.icon ? 17 : 9; this.stage++; this.own(); if (k.icon) this.mark(k.icon, px - s, py - s, 2 * s, tone); else this.round(px, py, s, { stroke: [tone, 4], fill: [tone, 3], sw: 2 }); const out = (a, b) => a < x || b < y || a + t.w > x + w || b + t.h > y + h, [a, b] = best([[px + s + 8, py - t.h / 2], [px - s - 8 - t.w, py - t.h / 2], [px - t.w / 2, py + s + 4], [px - t.w / 2, py - s - 4 - t.h]], (p) => sum(this.words.map((o) => cover([p[0], p[1], p[0] + t.w, p[1] + t.h], o))) + 9e3 * out(...p)); this.add(t.at(a, b)); const box = [Math.min(px - s, a), Math.min(py - s, b), Math.max(px + s, a + t.w), Math.max(py + s, b + t.h)]; this.anchors.set(k.id, box); this.solid.push(box); }
  },
  chart(n) {
    const { x, w, vals } = n; let { y, h } = n; this.group = "ch" + n.id; this.hold(n, null, this.tied(n)); if (n.head) { this.add(n.head.at(x, y)); y += n.head.h + 14; h -= n.head.h + 14; } if (!vals.length) return;
    const line = n.flags.has("line"), tone = this.tone(n) !== "ink" ? this.tone(n) : "blue", floor = y + h - 30, V = vals.map((v) => v.words[0]), least = mn(V), most = mx(V), low = line && least > .3 * most ? least - .4 * (most - least) : Math.min(0, least), span = most - low || 1, tall = h - 62, say = (v) => { const p = String(+v.words[0].toPrecision(10)).split("."); return v.words[2] + p[0].replace(/\B(?=(\d{3})+$)/g, ",") + (p[1] ? "." + p[1] : "") + v.words[1]; }, star = vals.some((v) => v.flags.has("star")); this.line([[x, floor], [x + w, floor]], { stroke: ["ink", 3], sw: 2 });
    if (line) { const pts = V.map((v, i) => [x + 26 + (w - 52) * i / Math.max(1, vals.length - 1), floor - 10 - (v - low) / span * (tall - 10)]); this.line([[pts[0][0], floor], ...curve(pts), [pts[pts.length - 1][0], floor]], { closed: true, stroke: null, fill: [tone, 0], rough: 0 }); this.line(curve(pts), { stroke: [tone, 4], sw: 3.5, rough: 0 }); vals.forEach((v, i) => { const p = pts[i], hot = v.flags.has("star") || !star && i === vals.length - 1; this.round(p[0], p[1], hot ? 9 : 6, { stroke: [tone, 4], fill: hot ? [tone, 3] : ["paper", 0], sw: 2 }); let t = new Words(v.title, 16, 90, "mute"); if (vals.length < 9 || i % 2 === 0) this.add(t.at(p[0] - t.w / 2, floor + 7)); if (hot) { t = new Words(say(v), 23, 200, tone); this.add(t.at(p[0] - t.w / 2, p[1] - t.h - 12)); } }); return; }
    const slot = w / vals.length; vals.forEach((v, i) => { const high = Math.max(4, (V[i] - low) / span * tall), each = Math.min(64, slot * .62), hot = v.flags.has("star") || !star, c = v.tone || (hot ? tone : "grey"), mid = x + slot * (i + .5); this.rect(mid - each / 2, floor - high, each, high, { stroke: [c, hot ? 4 : 3], fill: [c, 1], soft: false }); let t = new Words(say(v), hot ? 21 : 18, 120, hot ? c : "mute"); this.add(t.at(mid - t.w / 2, floor - high - t.h - 3)); t = new Words(v.title, 17, slot - 4, "mute"); this.add(t.at(mid - t.w / 2, floor + 7)); });
  },
  art(n) {
    const x = n.x + n.lead[0]; let y = n.y + n.lead[2]; if (n.title) { const t = new Words(n.title, LABEL, 400); this.add(t.at(x + (n.aw - t.w) / 2, y)); y += 34; } this.hold(n, [x, y, x + n.aw, y + n.ah], this.tied(n));
    for (const k of n.kids) if (k.kind === "path") for (const l of svg(k.title)) { const fill = k.flags.has("fill"), c = k.tone || "ink"; this.line(thin(l.map(([a, b]) => [x + a - n.ox, y + b - n.oy]), .5), { closed: fill, stroke: [c, 4], fill: fill ? [c, 1] : null, sw: k.big ? 4 : 2.5, dash: k.flags.has("dash"), rough: 0 }); } const last = {};
    for (const k of by(n.kids.filter((k) => k.kind === "tag"), (k) => k.py)) { const p = [x + k.px, y + k.py], t = k.text, left = k.side === "left"; let tx, at, end; if (left || k.side === "right") { at = Math.max(p[1] - t.h / 2, k.side in last ? last[k.side] : -1e9); last[k.side] = at + t.h + 12; tx = left ? x - 36 - t.w : x + n.aw + 36; end = [left ? tx + t.w + 6 : tx - 6, at + t.h / 2]; } else { tx = p[0] - t.w / 2; at = k.side === "above" ? y - 36 - t.h : y + n.ah + 36; end = [p[0], k.side === "above" ? at + t.h + 4 : at - 4]; } this.add(t.at(tx, at)); this.arrow([end, [(end[0] + p[0]) / 2, (end[1] + p[1]) / 2 - .06 * Math.abs(end[0] - p[0])], p], { curve: true, stroke: [this.tone(k), 4], sw: 1.8, group: this.group }); }
  },
};
DRAW.node = DRAW.who = DRAW.data = DRAW.at = DRAW.card; DRAW.no = DRAW.item = DRAW.yes;

if (STOCK.test) return { svg, icon };
return function make(script, shape = 1.72) {
  let top = null; const tries = [[1, false], [.82, false], [1.25, false]];
  for (const [room, fold] of tries) { const p = new Picture(script, room, fold); if (!p.parts.length) return { box: [0, 0, 1, 1], parts: [] }; const [x0, y0, x1, y1] = p.size(), w = x1 - x0, h = y1 - y0, bad = Math.abs(Math.log(w / h / shape)) + 2 * Math.max(0, w / 1650 - 1) + 2 * Math.max(0, h / 900 - 1) + .08 * (room !== 1) + .25 * fold; if (room === 1 && !fold && p.long && w / h > 2.5) tries.push([1, true], [1.25, true]); if (!top || bad < top[0]) top = [bad, p]; }
  return { box: top[1].size(), parts: top[1].parts };
};
};
if (typeof module !== "undefined") module.exports = ENGINE;
