// Memes for the reactions: a GIF from GIPHY that goes with the moment. GIPHY wants its searches made from the app the
// person uses, with a key, and its mark shown beside the GIF. The key is the user's own and lives in the system's
// credential store. Only the few words of the reaction are sent, never the conversation.
const ui = require("@opencode/ui");
// Four moods, each with the emojis that belong to it; what is asked for an emoji when the model gave no words, or
// when nothing came for them.
const MOODS = [
  { id: "laugh", faces: ["😂", "🤣"] },
  { id: "drama", faces: ["🤨", "😅", "😭", "😱", "🤯", "🙄", "😢", "🫠", "💀", "😤", "🤬"] },
  { id: "win", faces: ["🥳", "🎉", "🔥", "👏", "🚀", "💯", "💪"] },
  { id: "close", faces: ["👌", "👍", "🙌", "🤝", "❤️"] },
];
const FLAVOR = { "😂": "laughing", "🤣": "dying laughing", "🤨": "i dont believe you", "😅": "oops awkward", "😭": "dramatic crying", "😱": "panic", "🤯": "mind blown", "🥳": "party dance", "🎉": "celebration", "🔥": "impressed", "👏": "applause", "🚀": "lets go", "💯": "exactly", "👌": "perfect", "👍": "thumbs up", "🙌": "thank you", "🤝": "deal handshake", "🙄": "eye roll", "😢": "sad crying", "🫠": "this is fine", "💀": "im dead", "😤": "frustrated", "🤬": "angry", "💪": "strong", "❤️": "love" };
const KEPT = 200, WIDE = 300, STEP = 5, REST = 600;
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; return (h ^ (h >>> 13)) >>> 0; };
const moodOf = (face) => MOODS.find((m) => m.faces.includes(face)) || null;
const clean = (words) => String(words || "").replace(/[@#]/g, " ").replace(/\s+/g, " ").trim();
// How well a GIF goes with some words: how many of them its title and address name, by their first letters
// ("laughing" is in "Happy Laugh GIF").
const fits = (g, words) => {
  const said = [g.title, g.slug, g.alt_text].join(" ").toLowerCase();
  const roots = new Set(clean(words).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !DULL.has(w)).map((w) => w.slice(0, 5)));
  return [...roots].filter((w) => said.includes(w)).length;
};
const DULL = new Set(["the", "and", "was", "you", "for", "that", "this", "with", "are", "not", "gif", "meme"]);

// `deps`: t, warn, say, later and the stores on, off (moods the user turned off), chance and seen.
exports.mount = (ctx, deps) => {
  const svc = (n) => { try { return ctx.GetService(n); } catch (e) { return null; } };
  const { t } = deps, get = (store, def) => { try { const v = store.Get(); return v === undefined || v === null ? def : v; } catch (e) { return def; } };
  const put = (store, v) => { try { store.Set(v); } catch (e) { deps.warn("memes store", e); } touch(); };
  const changed = ctx.CreateSignal();
  let key = null, asked = false, looked = false, resting = false, sample = null;
  const field = ctx.CreateEditor("");
  try { if (field.Text() !== "") field.SetText(""); } catch (e) { }
  const touch = () => { changed.Fire(); };
  const pending = new Set(), failed = new Set();
  const isOn = () => get(deps.on, false) === true;
  const off = () => { const v = get(deps.off, []); return Array.isArray(v) ? v : []; };
  const chance = () => { const n = Number(get(deps.chance, 50)); return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 50; };
  const seen = () => { const v = get(deps.seen, []); return Array.isArray(v) ? v : []; };

  function wake() {
    if (asked || !isOn()) return;
    asked = true;
    task.spawn(async () => { try { const s = svc("Secrets"); key = (s && (await s.GetAsync("giphy"))) || null; } catch (e) { deps.warn("memes key", e); } looked = true; touch(); });
  }
  // One GIF for the search `q`, always wide, as a screen is. Those that name the feeling (or what was asked) go first, then
  // those that also name the words of the moment; `turn` picks among the best few, passing over those already seen.
  async function find(q, turn, words) {
    const res = await svc("Http").FetchAsync({ url: "https://api.giphy.com/v1/gifs/search?api_key=" + encodeURIComponent(key) + "&limit=50&rating=pg&lang=en&q=" + encodeURIComponent(q), timeout: 10 });
    if (!res || !res.ok) { const e = new Error("status " + (res ? res.status : 0)); e.status = res ? res.status : 0; throw e; }
    const list = (res.json && Array.isArray(res.json.data) ? res.json.data : []).map((g, at) => {
      const im = g && g.images, one = im && (im.fixed_height || im.downsized || im.original), url = one && String(one.url || "");
      const w = Number(one && one.width), h = Number(one && one.height);
      if (!/^https:\/\/[\w.-]+\.giphy\.com\//.test(url) || !(w / h >= 1.2 && w / h <= 2.4)) return null;
      return { at, score: fits(g, q) * 2 + fits(g, words), gif: String(g.id || url), url, w: WIDE, h: Math.round(WIDE * h / w) };
    }).filter(Boolean);
    if (!list.length) return null;
    const known = new Set(seen().map((s) => s.gif)), fresh = list.filter((g) => !known.has(g.gif));
    const best = (fresh.length ? fresh : list).sort((a, b) => b.score - a.score || a.at - b.at).slice(0, 6), g = best[turn % best.length];
    return { gif: g.gif, url: g.url, w: g.w, h: g.h };
  }
  // One question for each reaction, ever: the answer is kept, so a chat shows the same GIF when it is opened again.
  function ask(id, q, plain, turn, words) {
    if (pending.has(id) || failed.has(id) || resting) return;
    pending.add(id);
    task.spawn(async () => {
      try {
        const got = (await find(q, turn, words)) || (q !== plain ? await find(plain, turn, words) : null);
        if (got) deps.seen.Set(seen().filter((s) => s.id !== id).concat(Object.assign({ id }, got)).slice(-KEPT)); else failed.add(id);
      } catch (e) {
        failed.add(id); deps.warn("memes", e);
        // Out of searches, or a key that is no good: leave GIPHY alone for a while.
        if (e.status === 429 || e.status === 401 || e.status === 403) { resting = true; deps.later(REST, () => { resting = false; failed.clear(); touch(); }); }
      }
      pending.delete(id); touch();
    });
  }
  const gif = (k, m, label) => ui.col({ key: k, gap: 3 }, [
    ui.image({ key: k + ".i", src: m.url, w: WIDE, h: Math.round(WIDE * m.h / m.w), fit: "contain", radius: 8, label }, ui.text(label, { size: 40 })),
    ui.text("Powered By GIPHY", { size: 10, color: "text-weaker" }),
  ]);
  // The meme of a reaction; "wait" while it is being looked for; null when this one is not a meme.
  // One the user asked for (`wanted`) is always a meme, whatever the chance and the moods say.
  function pick(k, face, words, wanted, sid) {
    wake();
    const mood = moodOf(face);
    if (!isOn() || !key || !mood || (!wanted && (off().includes(mood.id) || hash("meme|" + (sid || "") + "|" + face + words) % 100 >= chance()))) return null;
    const m = /^(.*?)\s*#(\d{1,4})$/.exec(words), text = m ? m[1] : words; // the number the app gave this reaction
    const q = clean(text).slice(0, 50) || FLAVOR[face]; // the model's own search
    const turn = hash([sid || "", face, text, m ? m[2] : ""].join("|")), id = "w" + turn, had = seen().find((s) => s.id === id);
    if (had) return gif(k, had, face);
    ask(id, q, FLAVOR[face], turn, wanted ? "" : FLAVOR[face]);
    return pending.has(id) ? "wait" : null;
  }

  async function save() {
    const v = String(field.Text() || "").trim();
    if (!/^[A-Za-z0-9]{16,64}$/.test(v)) { deps.say(false, t("memeKeyBad")); return; }
    const before = key; key = v;
    try { await find("funny", 0, ""); } catch (e) { if (e.status === 401 || e.status === 403) { key = before; deps.say(false, t("memeKeyBad")); return; } }
    let kept = false; try { kept = (await svc("Secrets").SetAsync("giphy", v)) !== false; } catch (e) { deps.warn("memes key", e); }
    if (!kept) { key = before; deps.say(false, t("unavailable")); touch(); return; }
    field.SetText(""); failed.clear(); resting = false; deps.say(true, t("memeKeySaved")); touch();
  }
  async function forget() { key = null; sample = null; try { await svc("Secrets").DeleteAsync("giphy"); } catch (e) { deps.warn("memes key", e); } touch(); }
  async function preview(mood) { try { const any = (n) => Math.floor(Math.random() * n), face = mood.faces[any(mood.faces.length)]; sample = await find(FLAVOR[face], any(1000), ""); if (sample) sample.face = face; } catch (e) { sample = null; deps.say(false, t("memeNone")); } touch(); }

  // The rows of the settings page, below the reactions'.
  function rows() {
    wake();
    const k = "betterui.meme", out = [ui.settingsRow({ id: "betterui-memes", title: t("memes"), description: t("memesDesc") }, ui.switch({ key: k + ".on", checked: isOn(), label: t("memes"), onChange: (e) => put(deps.on, e.checked === true) }))];
    if (!isOn()) return out;
    out.push(ui.settingsRow({ id: "betterui-memes-key", title: t("memeKey"), description: t(key ? "memeKeyOn" : "memeKeyDesc") }, key
      ? ui.button({ key: k + ".forget", text: t("memeKeyForget"), variant: "secondary", size: "small", onPress: () => { task.spawn(forget); } })
      : ui.row({ key: k + ".key", gap: 8, align: "center", w: 260 }, [
        ui.box({ key: k + ".f", grow: 1, minW: 0 }, [ui.field({ key: k + ".field", editor: field, secure: true, placeholder: "API key", w: "full" })]),
        ui.button({ key: k + ".save", text: t("importSave"), variant: "secondary", size: "small", onPress: () => { task.spawn(save); } }),
      ])));
    if (!key) return out;
    for (const m of MOODS) out.push(ui.settingsRow({ id: "betterui-memes-" + m.id, title: m.faces[0] + " " + t("meme_" + m.id), description: t("meme_" + m.id + "_d") }, ui.row({ key: k + ".r." + m.id, gap: 10, align: "center" }, [
      ui.button({ key: k + ".try." + m.id, text: t("memeTry"), variant: "ghost-muted", size: "small", onPress: () => { task.spawn(() => preview(m)); } }),
      ui.switch({ key: k + ".s." + m.id, checked: !off().includes(m.id), label: t("meme_" + m.id), onChange: (e) => put(deps.off, off().filter((o) => o !== m.id).concat(e.checked === true ? [] : [m.id])) }),
    ])));
    out.push(ui.settingsRow({ id: "betterui-memes-chance", title: t("memeChance"), description: t("memeChanceDesc") }, ui.row({ key: k + ".c", gap: 8, align: "center", w: 220 }, [
      ui.slider({ key: k + ".c.s", grow: 1, value: chance(), min: 0, max: 100, step: STEP, size: "small", onChange: (e) => { const n = Math.round(Number(e.numberValue === undefined ? e.value : e.numberValue) / STEP) * STEP; if (Number.isFinite(n) && n !== chance()) put(deps.chance, n); } }),
      ui.text(chance() + "%", { size: 12, color: "text-weak" }),
    ])));
    if (sample) out.push(ui.box({ key: k + ".sample", pad: 12 }, [gif(k + ".sample.g", sample, sample.face)]));
    return out;
  }
  // The settings page is kept until its version moves: without the field's own, what is typed would not show.
  // Nor would the sample, which lands after the page was drawn.
  const landed = () => { try { const im = sample && svc("Images"); return im ? im.State(im.Load(sample.url)).status : ""; } catch (e) { return ""; } };
  const typed = () => { try { return field.Version(); } catch (e) { return 0; } };
  // Whether there are memes to offer; undefined until the key has been looked for.
  const ready = () => { wake(); return !isOn() ? false : looked ? !!key : undefined; };
  return { pick, rows, ready, version: () => changed.Version() + ":" + (isOn() ? 1 : 0), pageVersion: () => changed.Version() + ":" + (isOn() ? 1 : 0) + ":" + typed() + ":" + landed() + ":" + (sample ? hash(sample.url) : "") };
};
exports.MOODS = MOODS;
exports.fits = fits;
exports.FLAVOR = FLAVOR;
