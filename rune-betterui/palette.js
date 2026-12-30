// BetterUI's own palette: Apple-style minimal colors (system blue and the system tints, flat
// neutral glass, solid buttons). Named themes below swap it per card.
// Text keeps the host's semantic tokens, so it follows the theme and stays readable.

function a(hex, alpha) { return hex + Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, "0"); }

const DARK = (() => {
  const primary = "#4a8fe0";
  return {
    dark: true,
    primary, primary2: primary,
    primarySoft: a(primary, 0.16), primaryLine: a(primary, 0.5), primaryInk: "#8ab4ea",
    onPrimary: "#ffffff",
    glass: a("#ffffff", 0.04), glassTop: a("#ffffff", 0.04), line: a("#ffffff", 0.08), lineStrong: a("#ffffff", 0.14),
    tile: a("#ffffff", 0.05), track: a("#ffffff", 0.1), hover: a("#ffffff", 0.06), press: a("#ffffff", 0.1), knob: "#ffffff",
    success: "#6bbf8a", warning: "#d9a55b", danger: "#d9736b", info: "#6fa8dc",
    successSoft: a("#6bbf8a", 0.12), warningSoft: a("#d9a55b", 0.12), dangerSoft: a("#d9736b", 0.12), infoSoft: a("#6fa8dc", 0.12),
    series: ["#6f9fe0", "#6bbf8a", "#d9a55b", "#a98bd9", "#d97a8f", "#6fc2c9", "#d4c06a", "#8a88d6", "#7cc7b6"],
    avatars: ["#6f9fe0", "#6bbf8a", "#d9a55b", "#a98bd9", "#d97a8f", "#6fc2c9", "#8a88d6", "#7cc7b6"],
    avatarInk: "#ffffff",
    chartBg: "#1c1c1e",
  };
})();

const LIGHT = (() => {
  const primary = "#2f6fc4";
  return {
    dark: false,
    primary, primary2: primary,
    primarySoft: a(primary, 0.1), primaryLine: a(primary, 0.45), primaryInk: "#2a5fa8",
    onPrimary: "#ffffff",
    glass: a("#ffffff", 0.72), glassTop: a("#ffffff", 0.72), line: a("#000000", 0.08), lineStrong: a("#000000", 0.14),
    tile: a("#000000", 0.035), track: a("#000000", 0.08), hover: a("#000000", 0.045), press: a("#000000", 0.08), knob: "#ffffff",
    success: "#3f9a62", warning: "#b9822f", danger: "#c4544b", info: "#3f7fbf",
    successSoft: a("#3f9a62", 0.1), warningSoft: a("#b9822f", 0.1), dangerSoft: a("#c4544b", 0.09), infoSoft: a("#3f7fbf", 0.1),
    series: ["#3f78c9", "#3f9a62", "#b9822f", "#8466bf", "#bf5a72", "#3f9ca3", "#a8932f", "#6563b8", "#3f9e8a"],
    avatars: ["#3f78c9", "#3f9a62", "#b9822f", "#8466bf", "#bf5a72", "#3f9ca3", "#6563b8", "#3f9e8a"],
    avatarInk: "#ffffff",
    chartBg: "#ffffff",
  };
})();

// Named themes: same keys as DARK/LIGHT above ,
// plus chartBg. A theme also carries the mode it belongs to in `dark`; Card falls back to the
// host's mode when a theme of the opposite mode is requested (the text styles use host tokens).
const THEMES = {
  dark: DARK,
  light: LIGHT,
  "neon-eva": {
    dark: true, primary: "#8a4dff", primary2: "#2eff7a", primarySoft: "#8a4dff29", primaryLine: "#8a4dff8c",
    primaryInk: "#c9a7ff", onPrimary: "#ffffff", glass: "#ffffff09", glassTop: "#8a4dff1f", line: "#ffffff1f",
    lineStrong: "#ffffff40", tile: "#ffffff0d", track: "#ffffff1a", hover: "#ffffff14", press: "#ffffff26", knob: "#ffffff",
    success: "#2eff7a", warning: "#ff9e2c", danger: "#ff3d5e", info: "#35c8ff",
    successSoft: "#2eff7a24", warningSoft: "#ff9e2c24", dangerSoft: "#ff3d5e24", infoSoft: "#35c8ff24",
    avatarInk: "#12061f", series: ["#8a4dff", "#2eff7a", "#ff9e2c", "#35c8ff", "#ff3d8a", "#ffe93d", "#7cffb2", "#b48cff", "#ff6b3d"],
    chartBg: "#14081f",
  },
  "crystal-fantasy": {
    dark: true, primary: "#e8c15a", primary2: "#5aa2ff", primarySoft: "#e8c15a29", primaryLine: "#e8c15a8c",
    primaryInk: "#f2d98c", onPrimary: "#1b2438", glass: "#0d2447d9", glassTop: "#d4af3733", line: "#d4af3759",
    lineStrong: "#d4af3799", tile: "#ffffff14", track: "#ffffff1f", hover: "#e8c15a26", press: "#e8c15a40", knob: "#f7e7b3",
    success: "#5fd68a", warning: "#ffb84d", danger: "#ff7a7a", info: "#6ec6ff",
    successSoft: "#5fd68a24", warningSoft: "#ffb84d24", dangerSoft: "#ff7a7a24", infoSoft: "#6ec6ff24",
    avatarInk: "#12233f", series: ["#e8c15a", "#6ec6ff", "#8fd0ff", "#f2d98c", "#5fd68a", "#ffb84d", "#b48cff", "#ff9db0", "#7be3d4"],
    chartBg: "#0a1c38",
  },
  "anime-pastel": {
    dark: false, primary: "#ff7aa8", primary2: "#5eb1ff", primarySoft: "#ff7aa826", primaryLine: "#ff7aa880",
    primaryInk: "#d14d7a", onPrimary: "#ffffff", glass: "#ffffffcc", glassTop: "#ffb3cc4d", line: "#ff7aa840",
    lineStrong: "#ff7aa880", tile: "#ffe3ee80", track: "#ffd0e280", hover: "#ffb3cc33", press: "#ff7aa84d", knob: "#ffffff",
    success: "#3ecf8e", warning: "#f5a623", danger: "#ff5d7a", info: "#4da3ff",
    successSoft: "#3ecf8e26", warningSoft: "#f5a62326", dangerSoft: "#ff5d7a26", infoSoft: "#4da3ff26",
    avatarInk: "#6d214f", series: ["#ff7aa8", "#5eb1ff", "#3ecf8e", "#ffb84d", "#a78bfa", "#ff8c66", "#4dd0c4", "#f78fb8", "#8bc34a"],
    chartBg: "#fff5f8",
  },
  "cyberpunk": {
    dark: true, primary: "#00e5ff", primary2: "#ff2e88", primarySoft: "#00e5ff29", primaryLine: "#00e5ff8c",
    primaryInk: "#7df3ff", onPrimary: "#061018", glass: "#0a0f1a80", glassTop: "#00e5ff1f", line: "#00e5ff40",
    lineStrong: "#00e5ff80", tile: "#00e5ff14", track: "#ffffff1f", hover: "#ff2e8826", press: "#ff2e8840", knob: "#ffffff",
    success: "#00ff9d", warning: "#ffe600", danger: "#ff3860", info: "#00e5ff",
    successSoft: "#00ff9d24", warningSoft: "#ffe60024", dangerSoft: "#ff386024", infoSoft: "#00e5ff24",
    avatarInk: "#05070d", series: ["#00e5ff", "#ff2e88", "#ffe600", "#00ff9d", "#7c4dff", "#ff9e00", "#00ffa3", "#ff6ec7", "#4dd2ff"],
    chartBg: "#070a12",
  },
  "terminal-retro": {
    dark: true, primary: "#39ff5a", primary2: "#ffb000", primarySoft: "#39ff5a29", primaryLine: "#39ff5a8c",
    primaryInk: "#7dff9a", onPrimary: "#061106", glass: "#031007cc", glassTop: "#39ff5a1f", line: "#39ff5a4d",
    lineStrong: "#39ff5a99", tile: "#39ff5a14", track: "#39ff5a26", hover: "#39ff5a26", press: "#39ff5a40", knob: "#c8ffd2",
    success: "#39ff5a", warning: "#ffb000", danger: "#ff4040", info: "#66ffd9",
    successSoft: "#39ff5a24", warningSoft: "#ffb00024", dangerSoft: "#ff404024", infoSoft: "#66ffd924",
    avatarInk: "#031007", series: ["#39ff5a", "#ffb000", "#66ffd9", "#b6ff3d", "#ff4040", "#4da3ff", "#e6ff66", "#ff8ac2", "#f2f2f2"],
    chartBg: "#031007",
  },
  "ghibli-sage": {
    dark: false, primary: "#719c6d", primary2: "#d9a441", primarySoft: "#719c6d26", primaryLine: "#719c6d80",
    primaryInk: "#44684a", onPrimary: "#ffffff", glass: "#fffaf0d9", glassTop: "#a8c3a026", line: "#5a6b4d33",
    lineStrong: "#5a6b4d59", tile: "#719c6d1f", track: "#8a9a7d33", hover: "#719c6d26", press: "#719c6d40", knob: "#fffaf0",
    success: "#4c9a5f", warning: "#d9a441", danger: "#d95f4b", info: "#5b8fb9",
    successSoft: "#4c9a5f26", warningSoft: "#d9a44126", dangerSoft: "#d95f4b26", infoSoft: "#5b8fb926",
    avatarInk: "#2f4423", series: ["#719c6d", "#5b8fb9", "#d9a441", "#e08a5a", "#8fb996", "#c97b84", "#7fb3b0", "#a3b86b", "#6a7fb5"],
    chartBg: "#fffaf0",
  },
  // 0.5.0 styles (designed with automated agents; contrast checked: tones >= 4.5:1, series >= 3:1)
  "nordic-frost": { dark: true, primary: "#9bb9d6", primary2: "#9bb9d6", primarySoft: "#9bb9d629", primaryLine: "#9bb9d680", primaryInk: "#b9d2e8", onPrimary: "#131e2e", glass: "#a8c0d814", glassTop: "#a8c0d81f", line: "#a8c0d81f", lineStrong: "#a8c0d84d", tile: "#a8c0d812", track: "#a8c0d826", hover: "#a8c0d81f", press: "#a8c0d833", knob: "#eef3f9", success: "#5da88f", warning: "#d9a85e", danger: "#e07a8f", info: "#8ab4d9", successSoft: "#5da88f24", warningSoft: "#d9a85e24", dangerSoft: "#e07a8f24", infoSoft: "#8ab4d924", series: ["#88a9c8", "#5f9c8a", "#a3be8c", "#ddb96e", "#d08770", "#bf616a", "#b48ead", "#d8dee9", "#5e81ac"], avatars: ["#88a9c8", "#8fbcbb", "#a3be8c", "#ddb96e", "#d08770", "#c9747d", "#b48ead", "#d8dee9"], avatarInk: "#16202e", chartBg: "#171f28" },
  "mono-ink": { dark: true, primary: "#efe9df", primary2: "#efe9df", primarySoft: "#efe9df29", primaryLine: "#efe9df80", primaryInk: "#f7f3ec", onPrimary: "#181716", glass: "#ffffff0d", glassTop: "#e3e1db1f", line: "#ffffff1a", lineStrong: "#ffffff2e", tile: "#ffffff0d", track: "#ffffff1f", hover: "#ffffff12", press: "#ffffff26", knob: "#ece9e2", success: "#4aa582", warning: "#d9c48f", danger: "#e07a8a", info: "#7fa8d9", successSoft: "#4aa58224", warningSoft: "#d9c48f24", dangerSoft: "#e07a8a24", infoSoft: "#7fa8d924", series: ["#ece9e2", "#7e93a8", "#a3a09a", "#8f8c86", "#b0767a", "#7d7a75", "#6f7d6a", "#cbbfa9", "#9a8ab0"], avatars: ["#ece9e2", "#c4c9cd", "#a9bfa5", "#d9c48f", "#c69a96", "#9fb0c3", "#8f979e", "#cbbfa9"], avatarInk: "#181716", chartBg: "#1c1c1e" },
  "ocean-deep": { dark: true, primary: "#2bb3a3", primary2: "#2f8fc4", primarySoft: "#2bb3a329", primaryLine: "#2bb3a380", primaryInk: "#7fe0d1", onPrimary: "#04202e", glass: "#0b2f3dcc", glassTop: "#2bb3a326", line: "#9fd8d11f", lineStrong: "#9fd8d338", tile: "#2bb3a31a", track: "#9fd8d126", hover: "#2bb3a31f", press: "#2bb3a340", knob: "#e8f8f4", success: "#45c49a", warning: "#eeb95c", danger: "#f0717f", info: "#6db9e8", successSoft: "#45c49a24", warningSoft: "#eeb95c24", dangerSoft: "#f0717f24", infoSoft: "#6db9e824", series: ["#2bb3a3", "#5da9e9", "#64c7a1", "#f0be62", "#66d29f", "#4a90d9", "#2b7fb8", "#a87fe0", "#9aa8e0"], avatars: ["#2bb3a3", "#5da9e9", "#ff9a84", "#f0be62", "#66d29f", "#82cbe8", "#f4a3b2", "#2a9db8"], avatarInk: "#04202e", chartBg: "#052027" },
  "high-contrast": { dark: true, primary: "#ffffff", primary2: "#ffffff", primarySoft: "#ffffff29", primaryLine: "#ffffff8c", primaryInk: "#ffffff", onPrimary: "#000000", glass: "#ffffff0d", glassTop: "#ffffff1a", line: "#ffffff4d", lineStrong: "#ffffff80", tile: "#ffffff1a", track: "#ffffff33", hover: "#ffffff26", press: "#ffffff40", knob: "#ffffff", success: "#00c97e", warning: "#ffe600", danger: "#ff5c7a", info: "#66ccff", successSoft: "#00c97e26", warningSoft: "#ffe60026", dangerSoft: "#ff5c7a26", infoSoft: "#66ccff26", series: ["#ffe600", "#00ffff", "#00ff66", "#ffab4d", "#ff7ad9", "#ff00ff", "#2e7bff", "#d7dee8", "#ff7a6b"], avatars: ["#ffe600", "#66ccff", "#4dffa6", "#ffab4d", "#ff7ad9", "#b79cff", "#00e5ff", "#ff7a6b"], avatarInk: "#000000", chartBg: "#000000" },
  "paper-sepia": { dark: false, primary: "#6f4a26", primary2: "#6f4a26", primarySoft: "#6f4a2626", primaryLine: "#6f4a2680", primaryInk: "#5d4630", onPrimary: "#fff8ea", glass: "#fdf6e6e6", glassTop: "#7d5a3614", line: "#5d46302e", lineStrong: "#5d463355", tile: "#7d5a3612", track: "#7d5a3626", hover: "#7d5a361f", press: "#7d5a3633", knob: "#fffaf0", success: "#2a5440", warning: "#8a5a15", danger: "#933248", info: "#40617e", successSoft: "#2a544026", warningSoft: "#8a5a1526", dangerSoft: "#93324826", infoSoft: "#40617e26", series: ["#6f4a26", "#77683a", "#a6533a", "#6b5a45", "#9e6f28", "#7a5468", "#527a72", "#6e3a5c", "#44556b"], avatars: ["#6f4a26", "#5d6d38", "#a6533a", "#546f84", "#8f6423", "#7a5468", "#476b62", "#93606a"], avatarInk: "#fdf6e9", chartBg: "#f2e3bd" },
  "bauhaus": { dark: false, primary: "#a83226", primary2: "#a83226", primarySoft: "#a8322626", primaryLine: "#a8322680", primaryInk: "#8f3524", onPrimary: "#ffffff", glass: "#f6efddd9", glassTop: "#b04a321f", line: "#25231f1f", lineStrong: "#25231f40", tile: "#25231f0d", track: "#25231f1a", hover: "#25231f14", press: "#25231f26", knob: "#fffaf0", success: "#1f4d33", warning: "#7d5c10", danger: "#93304a", info: "#2f4a73", successSoft: "#1f4d3326", warningSoft: "#7d5c1026", dangerSoft: "#93304a26", infoSoft: "#2f4a7326", series: ["#a83226", "#2c4f7c", "#8a6410", "#2b2823", "#2f6647", "#9e5f28", "#3a6b6e", "#8e3a5b", "#5c4a3a"], avatars: ["#a83226", "#2c4f7c", "#8a6410", "#2b2823", "#2f6647", "#9e5f28", "#3a6b6e", "#7e3542"], avatarInk: "#fffaf0", chartBg: "#f2eee3" },
  "rose-quartz": { dark: false, primary: "#93386b", primary2: "#8666a8", primarySoft: "#93386b26", primaryLine: "#93386b80", primaryInk: "#8a3b56", onPrimary: "#ffffff", glass: "#fff8f6d9", glassTop: "#b76e7926", line: "#8a5a6e26", lineStrong: "#8a5a6e40", tile: "#a34a6212", track: "#a34a6233", hover: "#a34a621f", press: "#93386b40", knob: "#ffffff", success: "#1f4d33", warning: "#8f611e", danger: "#9e3348", info: "#3e6390", successSoft: "#1f4d3326", warningSoft: "#8f611e26", dangerSoft: "#9e334826", infoSoft: "#3e639026", series: ["#93386b", "#8666a8", "#b76e79", "#8c7a5b", "#5f7f6e", "#a86a4a", "#537aa0", "#93607a", "#3f7a7a"], avatars: ["#93386b", "#7d5ba6", "#9e5866", "#77643f", "#4c6b5a", "#8f5636", "#4a6d96", "#93607a"], avatarInk: "#ffffff", chartBg: "#f7f1f3" },
  "desert-sand": { dark: false, primary: "#8a4a22", primary2: "#8a4a22", primarySoft: "#8a4a221f", primaryLine: "#8a4a2280", primaryInk: "#7a341e", onPrimary: "#fff9f0", glass: "#fffbf3e6", glassTop: "#a34a2826", line: "#6b4a3326", lineStrong: "#6b4a3359", tile: "#8a6d4b1a", track: "#8a6d4b33", hover: "#a34a281a", press: "#8a4a2240", knob: "#fff9f0", success: "#234d2e", warning: "#8a5a08", danger: "#93304a", info: "#3d647f", successSoft: "#234d2e26", warningSoft: "#8a5a0826", dangerSoft: "#93304a26", infoSoft: "#3d647f26", series: ["#b05a34", "#71803a", "#96702a", "#8a5a44", "#a85d5d", "#4e7a6a", "#5d4037", "#7d5a6b", "#4a5d7a"], avatars: ["#9c4f2e", "#556b3f", "#86601f", "#456476", "#8e4f4f", "#3f6b5a", "#755a33", "#6b4a5e"], avatarInk: "#fff7eb", chartBg: "#f6e7ce" },
  // Light counterpart of mono-ink: black ink on warm white paper.
  "mono-ink-light": { dark: false, primary: "#1f1d1a", primary2: "#1f1d1a", primarySoft: "#1f1d1a14", primaryLine: "#1f1d1a73", primaryInk: "#1f1d1a", onPrimary: "#fbfaf7", glass: "#ffffffd9", glassTop: "#1f1d1a0a", line: "#1f1d1a1a", lineStrong: "#1f1d1a33", tile: "#1f1d1a0a", track: "#1f1d1a1a", hover: "#1f1d1a0f", press: "#1f1d1a1f", knob: "#ffffff", success: "#2f6b52", warning: "#7a5f1e", danger: "#9e3a4a", info: "#3f5f8a", successSoft: "#2f6b521f", warningSoft: "#7a5f1e1f", dangerSoft: "#9e3a4a1f", infoSoft: "#3f5f8a1f", series: ["#1f1d1a", "#4d6278", "#6b6862", "#57544f", "#8c4f55", "#3f3d39", "#4c5a47", "#7a6a52", "#685a80"], avatars: ["#1f1d1a", "#4d6278", "#4c5a47", "#7a6a52", "#8c4f55", "#57544f", "#685a80", "#6b6862"], avatarInk: "#fbfaf7", chartBg: "#fbfaf7" }
};
// `panel` is the one opaque surface: what a table (or a {card: true} card) sits on. It is the style's
// own background, never see-through. `photo` and `quiet`: see overPhotoOf.
for (const name of Object.keys(THEMES)) {
  const t = THEMES[name];
  if (!t.avatars) t.avatars = t.series.slice(0, 8);
  t.panel = t.chartBg; t.panelLine = t.line; t.photo = false; t.quiet = "text-weak";
}

// ---- readable words. A style's colours are chosen to look good as fills; words need 4.5:1 with what is under
// them. `solid` is the primary as a button's fill, `…Ink` a colour as words: the style's own when it already
// reads, else the nearest step towards black or white that does.
const NEED = 4.5;
function light(hex) {
  const c = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(x, y) { const a1 = light(x), b1 = light(y); return (Math.max(a1, b1) + 0.05) / (Math.min(a1, b1) + 0.05); }
function towards(hex, up, k) { return "#" + [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16); return Math.round(v + ((up ? 255 : 0) - v) * k).toString(16).padStart(2, "0"); }).join(""); }
function readable(hex, against, up) {
  for (let k = 0; k <= 1; k += 0.02) { const c = k ? towards(hex, up, k) : hex; if (against.every((b) => contrast(c, b) >= NEED)) return c; }
  return up ? "#ffffff" : "#000000";
}

// Lays a see-through colour (#rrggbbaa) on an opaque one.
function flatten(top, under) {
  if (top.length < 9) return top;
  const n = (c, i) => parseInt(c.slice(i, i + 2), 16);
  const k = n(top, 7) / 255;
  return "#" + [1, 3, 5].map((i) => Math.round(n(top, i) * k + n(under, i) * (1 - k)).toString(16).padStart(2, "0")).join("");
}
for (const t of Object.values(THEMES)) {
  const under = [t.chartBg, t.dark ? "#1c1c1e" : "#ffffff"], lighter = light(t.onPrimary) < 0.18;
  t.solid = readable(t.primary, [t.onPrimary], lighter);
  t.solid2 = readable(t.primary2, [t.onPrimary], lighter);
  t.avatars = t.avatars.map((c) => readable(c, [t.avatarInk], light(t.avatarInk) < 0.18));
  for (const [k, from] of [["success"], ["warning"], ["danger"], ["info"], ["primary", t.primaryInk]])
    t[k + "Ink"] = readable(from || t[k], under.concat(under.map((b) => flatten(t[k + "Soft"], b))), t.dark);
}
// The same style over a photo wallpaper (Minimal Pond's theme). That plugin's window shader adds the
// photo to every colour close to the app's own greys, so a white tint washes out there: tiles become
// the solid colour they would have on the style's surface, and quiet text goes one step lighter.
function overPhotoOf(t) {
  return Object.assign({}, t, { photo: true, tile: flatten(t.tile, t.panel), quiet: t.dark ? "#b8b8bc" : t.quiet });
}
let overPhoto = false;
const styled = (t) => (overPhoto ? overPhotoOf(t) : t);
const baseOf = (dark) => styled(dark ? DARK : LIGHT);

// The live palette: components read `P.x`; `use(dark)` swaps it in place before a render.
// `use` also takes a theme name ("light", "neon-eva", …); unknown names leave P untouched.
const P = Object.assign({}, DARK);
function themeByName(name) {
  if (typeof name !== "string") return null;
  const t = THEMES[name.trim().toLowerCase().replace(/_/g, "-")];
  return t ? styled(t) : null;
}
function use(dark) {
  if (typeof dark === "string") { const t = themeByName(dark); if (t) Object.assign(P, t); return P; }
  if (P.dark !== !!dark) Object.assign(P, baseOf(dark));
  return P;
}

// Applies a named theme only while fn runs, then restores the previous palette (nestable).
// An unknown name just runs fn with the current palette.
function withTheme(name, fn) {
  const t = themeByName(name);
  if (!t) return typeof fn === "function" ? fn() : undefined;
  const saved = Object.assign({}, P);
  Object.assign(P, t);
  try { return fn(); } finally { Object.assign(P, saved); }
}

// The user's chosen style: the host's base for `dark`, then `name` on top when it is a style of
// the same mode (a style of the other mode would leave the host's text tokens unreadable).
// Always resets first, so switching back to the default never keeps a previous style's colors.
// `photo`: a photo wallpaper shows through the window (Minimal Pond is the active theme).
function useStyle(dark, name, photo) {
  overPhoto = !!photo;
  Object.assign(P, baseOf(dark));
  const t = themeByName(name);
  if (t && t.dark === !!dark) Object.assign(P, t);
  return P;
}

// Style ids per mode, the host's own first ("dark" / "light").
function stylesFor(dark) {
  return Object.keys(THEMES).filter((k) => THEMES[k].dark === !!dark);
}

module.exports = { P, use, useStyle, stylesFor, alpha: a, DARK, LIGHT, THEMES, withTheme, contrast, flatten };
