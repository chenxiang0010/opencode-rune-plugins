// Smooth area-line chart as an SVG string for `Images.FromSvg`: monotone curves, a soft gradient under the leading
// series and a recessive grid. Ported from opencode-go-usage/src/chart.tsx. Axis labels and the per-bucket hover
// tooltips are drawn by the report with native nodes, so the SVG carries no text (no font dependence).

const model = require("./reportmodel");

const M = {};

// Drawn at the report's full width (the image stretches with `fit = "fill"`) and a taller plot, so
// the line keeps its proportion instead of flattening into a strip.
M.WIDTH = 880;
M.HEIGHT = 300;
M.PAD_TOP = 8;
M.PAD_BOTTOM = 8;

// Luau's tonumber for a string: undefined when it is not a number.
function toNumber(text) {
  if (typeof text !== "string" || text.trim() === "") {
    return undefined;
  }
  const n = Number(text);
  return Number.isNaN(n) ? undefined : n;
}

function hex2(n) {
  const s = Math.max(0, Math.min(255, n)).toString(16);
  return s.length < 2 ? "0" + s : s;
}

// A Theme.Resolve colour to an SVG colour and opacity, which every SVG renderer reads. Opaque
// tokens come as "#RRGGBB", translucent ones as "#RRGGBBAA" or "rgba(r, g, b, a)".
// Returns [rgb, alpha].
function split(color) {
  if (color.slice(0, 1) !== "#") {
    const m = /^rgba?\((.*)\)$/.exec(color);
    if (m) {
      const parts = m[1].split(",");
      const r = toNumber(parts[0] ?? "") ?? 0;
      const g = toNumber(parts[1] ?? "") ?? 0;
      const b = toNumber(parts[2] ?? "") ?? 0;
      const a = toNumber(parts[3] ?? "") ?? 1;
      return ["#" + hex2(Math.floor(r + 0.5)) + hex2(Math.floor(g + 0.5)) + hex2(Math.floor(b + 0.5)), a];
    }
  }
  const rgb = color.slice(0, 7);
  let alpha = 1;
  if (color.length >= 9) {
    const pair = color.slice(7, 9);
    alpha = (/^[0-9a-fA-F]+$/.test(pair) ? parseInt(pair, 16) : 255) / 255;
  }
  return [rgb, alpha];
}

/** @typedef {{ key: string, color: string, values: number[] }} ChartSeries */

// Returns [svg, ticks (bottom to top) it drew gridlines for, top].
M.svg = function svg(series, count, gridColor) {
  const w = M.WIDTH;
  const h = M.HEIGHT;
  const plotH = h - M.PAD_TOP - M.PAD_BOTTOM;
  let peak = 0;
  for (const s of series) {
    for (const v of s.values) {
      peak = Math.max(peak, v);
    }
  }
  const [top, ticks] = model.niceTicks(peak, 3);
  // `index` is 1-based, as in the Luau.
  function x(index) {
    if (count <= 1) {
      return w / 2;
    }
    return ((index - 1) / (count - 1)) * w;
  }
  function y(value) {
    return M.PAD_TOP + plotH - (value / top) * plotH;
  }
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`];
  const [gridRgb, gridAlpha] = split(gridColor);
  for (const tick of ticks) {
    const ty = y(tick).toFixed(2);
    out.push(`<line x1="0" x2="${w}" y1="${ty}" y2="${ty}" stroke="${gridRgb}" stroke-opacity="${gridAlpha}" stroke-width="1" stroke-dasharray="3 4"/>`);
  }
  const base = M.PAD_TOP + plotH;
  const paths = [];
  for (const s of series) {
    const points = [];
    for (let index = 1; index <= count; index++) {
      points.push([x(index), y(s.values[index - 1] ?? 0)]);
    }
    paths.push({ line: model.monotonePath(points), points: points, color: s.color });
  }
  const first = paths[0];
  if (first && first.points.length > 0) {
    const [rgb, alpha] = split(first.color);
    out.push(`<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">`);
    out.push(`<stop offset="0" stop-color="${rgb}" stop-opacity="${0.34 * alpha}"/>`);
    out.push(`<stop offset="1" stop-color="${rgb}" stop-opacity="0"/></linearGradient></defs>`);
    const last = first.points[first.points.length - 1];
    const area = first.line + `L${last[0].toFixed(2)},${base.toFixed(2)}L${first.points[0][0].toFixed(2)},${base.toFixed(2)}Z`;
    out.push(`<path d="${area}" fill="url(#g)"/>`);
  }
  // Smaller series drawn last so a thin line is never hidden under the leading one.
  for (let i = paths.length - 1; i >= 0; i--) {
    const p = paths[i];
    const [rgb, alpha] = split(p.color);
    out.push(`<path d="${p.line}" fill="none" stroke="${rgb}" stroke-opacity="${alpha}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
  out.push("</svg>");
  return [out.join(""), ticks, top];
};

module.exports = M;
