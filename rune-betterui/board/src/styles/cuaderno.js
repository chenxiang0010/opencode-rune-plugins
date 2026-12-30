// Notebook-page style: warm off-white squared paper, fountain-pen ink and felt markers.
module.exports = {
  chalk: {
    ink: "#1c2a4a",
    lime: "#3e720b",
    amber: "#875d00",
    red: "#b81f28",
    blue: "#1f58c7",
    violet: "#7434c2",
    grey: "#5c636b",
    teal: "#0d7a78",
    pink: "#bd1c67",
    orange: "#b34512",
    pen: "#5a3410",
    paper: "#2f2b26",
    mute: "#4b5560",
  },
  board: {
    a: ["#fdfaf1", "#fbf7ec", "#f7f2e4"],
    smear: "251,247,236",
    wiped: 0,
    tooth: 0.022,
    back: 0,
  },
  grain: 0.12,
  dust: 0,
  wob: 0.8,
  tool: "marker",
  ui: "#1c2a4a",
  paper(x, w, h, d, rnd) {
    // Faint paper fibre: short, quiet strands scattered over the sheet.
    x.lineCap = "round";
    const strands = Math.min(160, Math.max(24, Math.round((w * h) / (60000 * d * d))));
    for (let i = 0; i < strands; i++) {
      const px = rnd() * w;
      const py = rnd() * h;
      const len = (5 + rnd() * 12) * d;
      const ang = rnd() * Math.PI;
      x.strokeStyle = i % 2 ? "#f2ecdd" : "#ede6d5";
      x.lineWidth = (0.7 + rnd() * 0.5) * d;
      x.beginPath();
      x.moveTo(px, py);
      x.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len);
      x.stroke();
    }
    // Squared 5 mm grid, pale blue-grey, every 18*d px.
    const step = 18 * d;
    x.strokeStyle = "#dbe3ea";
    x.lineWidth = Math.max(1, 0.7 * d);
    x.beginPath();
    for (let gx = step; gx < w; gx += step) {
      x.moveTo(gx, 0);
      x.lineTo(gx, h);
    }
    for (let gy = step; gy < h; gy += step) {
      x.moveTo(0, gy);
      x.lineTo(w, gy);
    }
    x.stroke();
    // One thin soft red margin line at the left, at 46*d px.
    x.strokeStyle = "#f2d4ce";
    x.lineWidth = 1.2 * d;
    x.beginPath();
    x.moveTo(46 * d, 0);
    x.lineTo(46 * d, h);
    x.stroke();
    x.lineCap = "butt";
  },
};
