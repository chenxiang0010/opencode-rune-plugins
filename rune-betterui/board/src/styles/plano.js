// style.js — architect's blueprint: deep cyanotype blue, white drafting pen.
const chalk = {
  ink:    "#f7fafd", // near-white drafting ink
  lime:   "#b6ea84", // pale chartreuse green
  amber:  "#ffe985", // pale warm yellow
  red:    "#ffa6a6", // pale coral red
  blue:   "#7fcbff", // clear light sky blue
  violet: "#d2baff", // pale lavender
  grey:   "#c6d0da", // cool technical grey
  teal:   "#7fe6c8", // pale aqua teal
  pink:   "#ffa3d4", // pale magenta pink
  orange: "#ffb475", // pale peach orange
  pen:    "#ffffff", // white drafting pen
  paper:  "#e8f0f6", // off-white drafting paper
  mute:   "#b8c9da", // dim blue-white for de-emphasised text
};

const board = {
  a: ["#0b2442", "#12345c", "#184a78"], // top-left, flat middle (deep cyanotype blue), bottom-right
  smear: "200,228,246", // pale cyan powder
  wiped: 0,             // clean sheet, no wiped chalk
  tooth: 0.06,          // faint paper grain
  back: 0,              // no ghost marks
};

module.exports = {
  chalk,
  board,
  grain: 0.25,      // drafting pen: slight surface break-up
  dust: 0,          // no powder
  wob: 0.3,         // near-straight technical lines
  tool: "pen",
  ui: "#f7fafd",
  // Static background: fine drafting grid (minor 14*d px, major 70*d px) in pale cyan
  // at very low opacity, pixel-aligned 1*d px lines, plus four corner registration crosses.
  paper(x, w, h, d, rnd) {
    const step = Math.max(1, Math.round(14 * d)), major = step * 5;
    const th = Math.max(1, Math.round(d));
    const W = Math.round(w), H = Math.round(h);
    x.fillStyle = "rgba(160,220,255,0.055)";
    for (let gx = step; gx < W; gx += step) if (gx % major !== 0) x.fillRect(gx, 0, th, H);
    for (let gy = step; gy < H; gy += step) if (gy % major !== 0) x.fillRect(0, gy, W, th);
    x.fillStyle = "rgba(160,220,255,0.09)";
    for (let gx = major; gx < W; gx += major) x.fillRect(gx, 0, th, H);
    for (let gy = major; gy < H; gy += major) x.fillRect(0, gy, W, th);
    x.fillStyle = "rgba(160,225,255,0.11)";
    const inset = Math.round(10 * d), arm = Math.max(2, Math.round(5 * d));
    const pts = [[inset, inset], [W - inset, inset], [inset, H - inset], [W - inset, H - inset]];
    for (const [cx, cy] of pts) {
      x.fillRect(cx - arm, cy, 2 * arm + th, th);
      x.fillRect(cx, cy - arm, th, 2 * arm + th);
    }
  },
};
