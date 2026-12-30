'use strict';

// A real school chalkboard: deep matte green, wiped powder, dry dusty chalk in warm classroom pastels.
const SMEAR = '150,178,158'; // old wiped powder

const style = {
  chalk: {
    ink: '#f4efe2',
    lime: '#cfe69a',
    amber: '#f7c463',
    red: '#f4a29c',
    blue: '#a3c9ea',
    violet: '#cbb3ec',
    grey: '#c8cdc4',
    teal: '#8fdccb',
    pink: '#f2b0cc',
    orange: '#f9ab74',
    pen: '#fff5b0',
    paper: '#f6f1e4',
    mute: '#c9d3c6'
  },
  board: {
    a: ['#234437', '#1f3b30', '#173026'],
    smear: SMEAR,
    wiped: 0.55,
    tooth: 0.1,
    back: 0.06
  },
  grain: 1,
  dust: 1,
  wob: 1,
  tool: 'chalk',
  ui: '#efe9d8',

  // Static background details over the green gradient: faint old handwriting guides and a soft vignette.
  paper(x, w, h, d, rnd) {
    const s = d || 1;
    const rowH = 94 * s;
    const top = 50 * s;
    const left = 74 * s;
    const right = w - 36 * s;

    // Old erased writing-guide sets: top line, dashed midline, baseline, faint descender line.
    for (let y0 = top; y0 + rowH * 0.28 < h; y0 += rowH) {
      const fade = 0.65 + rnd() * 0.35;
      const j = (rnd() - 0.5) * 2.5 * s;
      const guides = [
        { y: y0 + j, alpha: 0.075, dash: null, lw: 1.0 },
        { y: y0 + j + rowH * 0.36, alpha: 0.05, dash: [5, 7], lw: 0.9 },
        { y: y0 + j + rowH * 0.72, alpha: 0.07, dash: null, lw: 1.0 },
        { y: y0 + j + rowH * 0.98, alpha: 0.035, dash: [2, 9], lw: 0.8 }
      ];
      for (const g of guides) {
        const a = g.alpha * fade * (0.75 + rnd() * 0.25);
        const span = right - left;
        const start = rnd() < 0.25 ? left + span * rnd() * 0.1 : left;
        const end = rnd() < 0.3 ? left + span * (0.4 + rnd() * 0.5) : right;
        x.globalAlpha = 1;
        x.strokeStyle = 'rgba(' + SMEAR + ',' + a.toFixed(3) + ')';
        x.lineWidth = g.lw * s;
        x.setLineDash(g.dash ? [g.dash[0] * s, g.dash[1] * s] : []);
        x.beginPath();
        x.moveTo(start, g.y);
        x.lineTo(end, g.y);
        x.stroke();
      }
    }

    // Faint margin rule, half wiped away.
    const marginX = left - 26 * s;
    const marginSegs = Math.max(1, Math.round(h / (rowH * 3)));
    for (let i = 0; i < marginSegs; i++) {
      const ya = top + i * rowH * 3;
      const yb = Math.min(h, ya + rowH * 3);
      const a = (0.05 + rnd() * 0.025) * (0.6 + rnd() * 0.4);
      x.globalAlpha = 1;
      x.strokeStyle = 'rgba(' + SMEAR + ',' + a.toFixed(3) + ')';
      x.lineWidth = 1 * s;
      x.setLineDash([3 * s, 4 * s]);
      x.beginPath();
      x.moveTo(marginX, ya);
      x.lineTo(marginX, yb);
      x.stroke();
    }
    x.setLineDash([]);

    // Soft vignette at the edges, darker toward the corners.
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.sqrt(cx * cx + cy * cy) || 1;
    const vg = x.createRadialGradient(cx, cy, R * 0.5, cx, cy, R * 1.02);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(0.6, 'rgba(0,0,0,0.07)');
    vg.addColorStop(1, 'rgba(0,0,0,0.24)');
    x.globalAlpha = 1;
    x.fillStyle = vg;
    x.fillRect(0, 0, w, h);
    x.globalAlpha = 1;
  }
};

module.exports = style;
