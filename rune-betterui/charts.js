// SVG builders for charts. Rune has no canvas: a chart is an SVG handed to Images.FromSvg and drawn
// with ui.image. Text stays out of the SVG (axis labels, legends and centre figures are native
// ui.text), so type always matches the host and nothing depends on the SVG renderer's fonts.
// Colors arrive resolved from theme tokens (`Theme.Resolve`) as #RRGGBBAA.

function rgb(hex) {
  const h = String(hex || "#888888").replace("#", "");
  const c = h.length >= 6 ? h.slice(0, 6) : "888888";
  const a = h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  return { c: "#" + c, a: Math.round(a * 1000) / 1000 };
}
function paint(attr, hex, alpha) {
  const p = rgb(hex);
  const a = Math.round(p.a * (alpha === undefined ? 1 : alpha) * 1000) / 1000;
  return attr + '="' + p.c + '"' + (a < 1 ? " " + attr + '-opacity="' + a + '"' : "");
}
function f(n) { return Math.round(n * 100) / 100; }

function niceMax(v) {
  if (v <= 0) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / e;
  const step = m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10;
  return step * e;
}

function bounds(series, zeroBase) {
  let lo = Infinity, hi = -Infinity;
  for (const s of series) for (const v of s.values) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
  if (zeroBase || (lo >= 0 && lo < hi * 0.35)) lo = Math.min(0, lo);
  if (hi === lo) hi = lo + 1;
  if (lo >= 0 && lo === 0) return { lo: 0, hi: niceMax(hi) };
  if (lo < 0 && hi <= 0) return { lo: -niceMax(-lo), hi: 0 };
  if (lo < 0) return { lo: -niceMax(-lo), hi: niceMax(hi) };
  // A band away from zero: round both ends out to a step of the range.
  const step = niceMax((hi - lo) / 4) / 2;
  return { lo: Math.floor(lo / step) * step, hi: Math.ceil(hi / step) * step };
}

// Catmull-Rom through the points, as cubic Béziers: the smooth line ChatGPT-style charts draw.
function smoothPath(pts) {
  if (pts.length === 0) return "";
  if (pts.length === 1) return "M" + f(pts[0][0]) + " " + f(pts[0][1]);
  let d = "M" + f(pts[0][0]) + " " + f(pts[0][1]);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const t = 0.18;
    const c1 = [p1[0] + (p2[0] - p0[0]) * t, p1[1] + (p2[1] - p0[1]) * t];
    const c2 = [p2[0] - (p3[0] - p1[0]) * t, p2[1] - (p3[1] - p1[1]) * t];
    d += " C" + f(c1[0]) + " " + f(c1[1]) + " " + f(c2[0]) + " " + f(c2[1]) + " " + f(p2[0]) + " " + f(p2[1]);
  }
  return d;
}

// line / area: series = [{ name, values, color }], n = number of x positions.
function lineChart(opts) {
  const W = opts.w || 640, H = opts.h || 220, padT = 10, padB = 6, padX = 6;
  const series = opts.series.filter((s) => s.values.length > 0);
  const n = Math.max(1, ...series.map((s) => s.values.length));
  const b = bounds(series, opts.zeroBase);
  const x = (i) => n === 1 ? W / 2 : padX + (W - padX * 2) * i / (n - 1);
  const y = (v) => padT + (H - padT - padB) * (1 - (v - b.lo) / (b.hi - b.lo));
  let defs = "", body = "";
  for (let g = 0; g <= 2; g++) {
    const gy = f(padT + (H - padT - padB) * g / 2);
    body += '<line x1="0" x2="' + W + '" y1="' + gy + '" y2="' + gy + '" ' + paint("stroke", opts.grid, g === 2 ? 1 : 0.7) +
      ' stroke-width="1"' + (g === 2 ? "" : ' stroke-dasharray="3 5"') + "/>";
  }
  series.forEach((s, si) => {
    const pts = s.values.map((v, i) => [x(i), y(v)]);
    const d = opts.smooth === false ? "M" + pts.map((p) => f(p[0]) + " " + f(p[1])).join(" L") : smoothPath(pts);
    if (opts.area) {
      const id = "g" + si;
      const c = rgb(s.color);
      defs += '<linearGradient id="' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + c.c + '" stop-opacity="' +
        f((series.length > 1 ? 0.22 : 0.32) * c.a) + '"/><stop offset="1" stop-color="' + c.c + '" stop-opacity="0"/></linearGradient>';
      const base = f(y(Math.max(b.lo, 0)));
      body += '<path d="' + d + " L" + f(pts[pts.length - 1][0]) + " " + base + " L" + f(pts[0][0]) + " " + base + ' Z" fill="url(#' + id + ')"/>';
    }
    body += '<path d="' + d + '" fill="none" ' + paint("stroke", s.color) + ' stroke-width="' + (opts.stroke || 2.5) +
      '" stroke-linecap="round" stroke-linejoin="round"/>';
    if (opts.dots !== false && pts.length <= 16) {
      for (const p of pts) body += '<circle cx="' + f(p[0]) + '" cy="' + f(p[1]) + '" r="3" ' + paint("fill", opts.bg) + " " + paint("stroke", s.color) + ' stroke-width="2"/>';
    } else if (pts.length) {
      const p = pts[pts.length - 1];
      body += '<circle cx="' + f(p[0]) + '" cy="' + f(p[1]) + '" r="7" ' + paint("fill", s.color, 0.18) + "/>";
      body += '<circle cx="' + f(p[0]) + '" cy="' + f(p[1]) + '" r="3.5" ' + paint("fill", s.color) + "/>";
    }
  });
  return { svg: wrap(W, H, defs, body), lo: b.lo, hi: b.hi, w: W, h: H };
}

// Vertical bars: groups of values (one per series) per category.
function barChart(opts) {
  const W = opts.w || 640, H = opts.h || 200, padT = 8;
  const series = opts.series;
  const n = Math.max(1, ...series.map((s) => s.values.length));
  const b = bounds(series, true);
  const slot = W / n;
  const groupW = Math.min(slot * 0.62, 30 * series.length + 6 * (series.length - 1));
  const barW = (groupW - 4 * (series.length - 1)) / series.length;
  const y = (v) => padT + (H - padT) * (1 - (v - b.lo) / (b.hi - b.lo));
  const zero = y(0);
  let body = "";
  for (let g = 0; g < 2; g++) {
    const gy = f(padT + (H - padT) * g / 2);
    body += '<line x1="0" x2="' + W + '" y1="' + gy + '" y2="' + gy + '" ' + paint("stroke", opts.grid, 0.7) + ' stroke-width="1" stroke-dasharray="3 5"/>';
  }
  for (let i = 0; i < n; i++) {
    series.forEach((s, si) => {
      const v = s.values[i]; if (v === undefined) return;
      const x0 = slot * i + (slot - groupW) / 2 + si * (barW + 4);
      const top = Math.min(y(v), zero), h = Math.max(2, Math.abs(zero - y(v)));
      const r = Math.min(6, barW / 2, h);
      const hl = opts.highlight !== undefined && opts.highlight !== i && series.length === 1;
      body += '<path d="' + roundedTop(x0, top, barW, h, v >= 0 ? r : 0) + '" ' + paint("fill", s.color, hl ? 0.35 : 1) + "/>";
    });
  }
  body += '<line x1="0" x2="' + W + '" y1="' + f(zero) + '" y2="' + f(zero) + '" ' + paint("stroke", opts.grid) + ' stroke-width="1"/>';
  return { svg: wrap(W, H, "", body), lo: b.lo, hi: b.hi, w: W, h: H };
}
function roundedTop(x, y, w, h, r) {
  return "M" + f(x) + " " + f(y + h) + " L" + f(x) + " " + f(y + r) + " Q" + f(x) + " " + f(y) + " " + f(x + r) + " " + f(y) +
    " L" + f(x + w - r) + " " + f(y) + " Q" + f(x + w) + " " + f(y) + " " + f(x + w) + " " + f(y + r) + " L" + f(x + w) + " " + f(y + h) + " Z";
}

function arcPath(cx, cy, r, a0, a1) {
  const p0 = [cx + r * Math.sin(a0), cy - r * Math.cos(a0)];
  const p1 = [cx + r * Math.sin(a1), cy - r * Math.cos(a1)];
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return "M" + f(p0[0]) + " " + f(p0[1]) + " A" + r + " " + r + " 0 " + large + " 1 " + f(p1[0]) + " " + f(p1[1]);
}

function donut(opts) {
  const S = 200, cx = 100, cy = 100, sw = opts.thickness || 22, r = 100 - sw / 2 - 2;
  const total = opts.items.reduce((s, it) => s + Math.max(0, it.value), 0);
  let body = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" ' + paint("stroke", opts.track) + ' stroke-width="' + sw + '"/>';
  if (total > 0) {
    const gap = opts.items.length > 1 ? 0.045 : 0;
    let a = 0;
    for (const it of opts.items) {
      const span = Math.PI * 2 * Math.max(0, it.value) / total;
      if (span <= gap + 0.001) { a += span; continue; }
      const a0 = a + gap / 2, a1 = a + span - gap / 2;
      if (span >= Math.PI * 2 - 0.0001) body += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" ' + paint("stroke", it.color) + ' stroke-width="' + sw + '"/>';
      else body += '<path d="' + arcPath(cx, cy, r, a0, a1) + '" fill="none" ' + paint("stroke", it.color) + ' stroke-width="' + sw + '" stroke-linecap="butt"/>';
      a += span;
    }
  }
  return wrap(S, S, "", body);
}

// A 240° gauge from the lower left to the lower right.
function gauge(opts) {
  const W = 200, H = 150, cx = 100, cy = 100, sw = 16, r = 80;
  const a0 = -Math.PI * 2 / 3, a1 = Math.PI * 2 / 3;
  const p = Math.max(0, Math.min(1, opts.value));
  let body = '<path d="' + arcPath(cx, cy, r, a0, a1) + '" fill="none" ' + paint("stroke", opts.track) + ' stroke-width="' + sw + '" stroke-linecap="round"/>';
  if (p > 0.001) body += '<path d="' + arcPath(cx, cy, r, a0, a0 + (a1 - a0) * p) + '" fill="none" ' + paint("stroke", opts.color) + ' stroke-width="' + sw + '" stroke-linecap="round"/>';
  return wrap(W, H, "", body);
}

function sparkline(opts) {
  const W = 120, H = 36;
  const r = lineChart({ w: W, h: H, series: [{ values: opts.values, color: opts.color }], area: true, dots: false, stroke: 2, grid: "#00000000", bg: opts.bg });
  return r.svg;
}

function bottomRounded(x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  return "M" + f(x) + " " + f(y) + " L" + f(x + w) + " " + f(y) + " L" + f(x + w) + " " + f(y + h - rr) + " Q" + f(x + w) + " " + f(y + h) + " " + f(x + w - rr) + " " + f(y + h) +
    " L" + f(x + rr) + " " + f(y + h) + " Q" + f(x) + " " + f(y + h) + " " + f(x) + " " + f(y + h - rr) + " Z";
}
function roundedRect(x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  return "M" + f(x + rr) + " " + f(y) + " H" + f(x + w - rr) + " Q" + f(x + w) + " " + f(y) + " " + f(x + w) + " " + f(y + rr) +
    " V" + f(y + h - rr) + " Q" + f(x + w) + " " + f(y + h) + " " + f(x + w - rr) + " " + f(y + h) +
    " H" + f(x + rr) + " Q" + f(x) + " " + f(y + h) + " " + f(x) + " " + f(y + h - rr) +
    " V" + f(y + rr) + " Q" + f(x) + " " + f(y) + " " + f(x + rr) + " " + f(y) + " Z";
}
function plainRect(x, y, w, h) {
  return "M" + f(x) + " " + f(y) + " H" + f(x + w) + " V" + f(y + h) + " H" + f(x) + " Z";
}

// Interpolates between two resolved colors (hex8 allowed); used by the heatmap.
function mix(a, b, t) {
  const ca = rgb(a), cb = rgb(b), tt = Math.max(0, Math.min(1, t));
  const ch = (c, i) => parseInt(c.slice(i, i + 2), 16);
  const part = (x, y) => Math.round(x + (y - x) * tt);
  const hex = (n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
  return "#" + hex(part(ch(ca.c, 1), ch(cb.c, 1))) + hex(part(ch(ca.c, 3), ch(cb.c, 3))) + hex(part(ch(ca.c, 5), ch(cb.c, 5))) +
    hex(part(Math.round(ca.a * 255), Math.round(cb.a * 255)));
}

// Stacked bars: one bar per category, segments piled per series (negatives below the axis).
// series = [{ name, values, color }]; opts.highlight dims the other categories.
function stackedBarChart(opts) {
  const W = opts.w || 640, H = opts.h || 200, padT = 8;
  const series = opts.series.filter((s) => s.values.length > 0);
  const n = Math.max(1, ...series.map((s) => s.values.length));
  let hi = 0, lo = 0;
  for (let i = 0; i < n; i++) {
    let pos = 0, neg = 0;
    for (const s of series) { const v = s.values[i] || 0; if (v >= 0) pos += v; else neg += v; }
    if (pos > hi) hi = pos;
    if (neg < lo) lo = neg;
  }
  const b = { lo: lo < 0 ? -niceMax(-lo) : 0, hi: hi > 0 ? niceMax(hi) : 1 };
  if (b.hi <= b.lo) b.hi = b.lo + 1;
  const slot = W / n;
  const barW = Math.min(slot * 0.62, 64);
  const y = (v) => padT + (H - padT) * (1 - (v - b.lo) / (b.hi - b.lo));
  const zero = y(0);
  let body = "";
  for (let g = 0; g < 2; g++) {
    const gy = f(padT + (H - padT) * g / 2);
    body += '<line x1="0" x2="' + W + '" y1="' + gy + '" y2="' + gy + '" ' + paint("stroke", opts.grid, 0.7) + ' stroke-width="1" stroke-dasharray="3 5"/>';
  }
  for (let i = 0; i < n; i++) {
    let posTotal = 0, negTotal = 0;
    for (const s of series) { const v = s.values[i] || 0; if (v >= 0) posTotal += v; else negTotal += v; }
    const x0 = slot * i + (slot - barW) / 2;
    let pos = 0, neg = 0;
    for (const s of series) {
      const v = s.values[i];
      if (v === undefined) continue;
      let from, to;
      if (v >= 0) { from = pos; to = pos + v; pos = to; } else { to = neg; from = neg + v; neg = from; }
      const top = y(Math.max(from, to)), hgt = y(Math.min(from, to)) - top;
      if (hgt < 0.5) continue;
      const hl = opts.highlight !== undefined && opts.highlight !== i;
      const d = v >= 0 && to === posTotal ? roundedTop(x0, top, barW, hgt, Math.min(6, barW / 2, hgt))
        : v < 0 && from === negTotal ? bottomRounded(x0, top, barW, hgt, Math.min(6, barW / 2, hgt))
          : plainRect(x0, top, barW, hgt);
      body += '<path d="' + d + '" ' + paint("fill", s.color, hl ? 0.35 : 1) + "/>";
    }
  }
  body += '<line x1="0" x2="' + W + '" y1="' + f(zero) + '" y2="' + f(zero) + '" ' + paint("stroke", opts.grid) + ' stroke-width="1"/>';
  return { svg: wrap(W, H, "", body), lo: b.lo, hi: b.hi, w: W, h: H };
}

// Scatter: series = [{ name, points: [[x, y], ...], color }]. lo/hi are the Y bounds, loX/hiX the X ones.
function scatterChart(opts) {
  const W = opts.w || 640, H = opts.h || 220, padT = 10, padB = 6, padX = 6;
  const series = opts.series.filter((s) => s.points.length > 0);
  const xs = [], ys = [];
  for (const s of series) for (const p of s.points) { xs.push(p[0]); ys.push(p[1]); }
  const bx = bounds([{ values: xs }], opts.zeroBase);
  const by = bounds([{ values: ys }], opts.zeroBase);
  const x = (v) => padX + (W - padX * 2) * (v - bx.lo) / (bx.hi - bx.lo);
  const y = (v) => padT + (H - padT - padB) * (1 - (v - by.lo) / (by.hi - by.lo));
  let body = "";
  for (let g = 0; g <= 2; g++) {
    const gy = f(padT + (H - padT - padB) * g / 2);
    const gx = f(padX + (W - padX * 2) * g / 2);
    body += '<line x1="0" x2="' + W + '" y1="' + gy + '" y2="' + gy + '" ' + paint("stroke", opts.grid, g === 2 ? 1 : 0.7) + ' stroke-width="1"' + (g === 2 ? "" : ' stroke-dasharray="3 5"') + "/>";
    body += '<line x1="' + gx + '" x2="' + gx + '" y1="0" y2="' + H + '" ' + paint("stroke", opts.grid, 0.7) + ' stroke-width="1" stroke-dasharray="3 5"/>';
  }
  for (const s of series) {
    for (const p of s.points) {
      body += '<circle cx="' + f(x(p[0])) + '" cy="' + f(y(p[1])) + '" r="4" ' + paint("fill", s.color, 0.85) +
        (opts.bg ? " " + paint("stroke", opts.bg) + ' stroke-width="1"' : "") + "/>";
    }
  }
  return { svg: wrap(W, H, "", body), lo: by.lo, hi: by.hi, loX: bx.lo, hiX: bx.hi, w: W, h: H };
}

// Funnel: centred trapezoids, each tapering into the next stage. items = [{ value, color }].
function funnel(opts) {
  const items = opts.items || [];
  const max = Math.max(0, ...items.map((it) => it.value)) || 1;
  const W = opts.w || 640;
  const gap = opts.gap !== undefined ? opts.gap : 4;
  const stageH = opts.stageH || 40;
  const H = opts.h || (items.length ? items.length * (stageH + gap) - gap : 40);
  const maxW = W * 0.84, minW = Math.min(56, maxW * 0.12);
  const width = (v) => Math.max(minW, maxW * Math.max(0, v) / max);
  let body = "";
  items.forEach((it, i) => {
    const w0 = width(it.value);
    const w1 = i < items.length - 1 ? width(items[i + 1].value) : Math.max(minW * 0.55, w0 * 0.72);
    const y0 = i * (stageH + gap), x0 = (W - w0) / 2, x1 = (W - w1) / 2;
    body += '<path d="M' + f(x0) + " " + f(y0) + " L" + f(x0 + w0) + " " + f(y0) + " L" + f(x1 + w1) + " " + f(y0 + stageH) +
      " L" + f(x1) + " " + f(y0 + stageH) + ' Z" ' + paint("fill", it.color) + "/>";
  });
  return { svg: wrap(W, H, "", body), lo: 0, hi: max, w: W, h: H };
}

// Heatmap: rounded cells coloured by mix(loColor, hiColor, normalised value); missing cells use track.
function heatmap(opts) {
  const rows = opts.rows || [], cols = opts.cols || [], values = opts.values || [];
  const nR = Math.max(1, rows.length, values.length);
  const nC = Math.max(1, cols.length, ...values.map((r) => Array.isArray(r) ? r.length : 0));
  const W = opts.w || 640, cellH = opts.cellH || 44;
  const H = opts.h || nR * cellH;
  const cellW = W / nC, rowH = H / nR;
  let lo = Infinity, hi = -Infinity;
  for (const r of values) {
    if (!Array.isArray(r)) continue;
    for (const v of r) {
      if (v === null || v === undefined || !Number.isFinite(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  if (opts.min !== undefined) lo = opts.min;
  if (opts.max !== undefined) hi = opts.max;
  if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
  if (hi === lo) hi = lo + 1;
  let body = "";
  for (let r = 0; r < nR; r++) {
    for (let c = 0; c < nC; c++) {
      const row = values[r];
      const v = Array.isArray(row) ? row[c] : undefined;
      const empty = v === null || v === undefined || !Number.isFinite(v);
      const fill = empty ? (opts.track || opts.grid) : mix(opts.loColor, opts.hiColor, (v - lo) / (hi - lo));
      body += '<path d="' + roundedRect(c * cellW + 1.5, r * rowH + 1.5, Math.max(1, cellW - 3), Math.max(1, rowH - 3), 6) + '" ' + paint("fill", fill) + "/>";
    }
  }
  return { svg: wrap(W, H, "", body), lo, hi, w: W, h: H };
}

function wrap(w, h, defs, body) {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + " " + h + '" width="' + w + '" height="' + h + '">' +
    (defs ? "<defs>" + defs + "</defs>" : "") + body + "</svg>";
}

module.exports = { lineChart, barChart, donut, gauge, sparkline, niceMax, stackedBarChart, scatterChart, funnel, heatmap };
