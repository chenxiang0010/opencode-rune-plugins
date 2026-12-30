// Reactions: when there is nothing left to say the agent may answer with one emoji, and a joke or a win may get an
// animated one. That one is a small ```reaction block: it is drawn where the reply's text goes, so it is seen once.
// How often is the user's to set. The model can't throw dice: with the server half (server/) they are thrown there for each
// message, and a chat holds the rules once. Without it they are thrown here, once per chat, and go with a
// longer note.
const ui = require("@opencode/ui");
const { retries } = require("./retry");
const { MOODS } = require("./memes");
const KEY = "betterui-reactions", ROUND = 20, STEP = 5;
// The animated ones come with the plugin (emoji/, made by emoji/build.py): nothing is asked of the network.
const GIFS = { "😂": "1f602", "🎉": "1f389", "🔥": "1f525", "👏": "1f44f", "🚀": "1f680", "😅": "1f605", "😭": "1f62d", "🤯": "1f92f", "😤": "1f624", "👍": "1f44d", "🙌": "1f64c", "❤️": "2764_fe0f" };
// Those an older chat may have too: they stand still.
const KNOWN = new Set(Object.keys(GIFS).concat(MOODS.flatMap((m) => m.faces)));
// "❤" may come without its color mark.
const faceOf = (s) => [s, s + "\ufe0f", s.replace(/\ufe0f/g, "")].find((f) => KNOWN.has(f)) || null;
const pct = (v, def) => { const n = Number(v); return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n / STEP) * STEP)) : def; };
// Which of every ROUND turns win. The same chat and percentage always give the same ones: a note that changed each time
// the chat is opened would be a new "instructions updated" line in it.
function draw(seed, percent) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
  const next = () => { h = (h + 0x6d2b79f5) >>> 0; let x = Math.imul(h ^ (h >>> 15), h | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const all = Array.from({ length: ROUND }, (_, i) => i + 1);
  for (let i = ROUND - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  return all.slice(0, Math.round(percent * ROUND / 100)).sort((a, b) => a - b);
}
// Written out turn by turn: a small model reads the next word of a list well and counts badly.
const plan = (wins, word) => { const s = new Set(wins); return Array.from({ length: ROUND }, (_, i) => (s.has(i + 1) ? word : "words")).join(", "); };
function note(sid, emoji, gif) {
  return `The user has BetterUI reactions switched on: be like a person in a chat. A reaction is only for a message that a person would leave without any answer: the conversation is closing and nothing is expected back. Ask yourself what a person would do here: if they would say anything back, say it in words, as always.
You decide, from the conversation, its mood and what is still pending: when a message like that closes things, react to it, whatever the feeling. Reply and work as usual when the user needs an answer or work from you, or is accepting something you offered, and use words when somebody is truly hurting. If unsure whether work is expected, work.
How is already drawn. Each time you react take the next one of its list, the first time the first one; if you lost your place, use words.
   To a message with some feeling in it: ${plan(draw(sid + "|gif", gif), "animated")}.
   To a plain acknowledgement: ${plan(draw(sid + "|emoji", emoji), "animated")}.

animated = this block, with its \`\`\` lines: without them the user sees loose words and no animation. First line, the one emoji that fits out of ${Object.keys(GIFS).join(" ")}; second line, a GIPHY search of two to four words in English for the feeling, the way people tag reaction GIFs, never for the subject, with no names or private details. Nothing outside the block:
\`\`\`reaction
😂
cannot stop laughing
\`\`\`
If the user's message carries [MOBILE_CLIENT_NO_GENUI], write only the emoji, without the block.
words = one short, natural sentence in the user's language.

This does not limit the emojis in your normal replies: use them as you always do. A reaction never comes with a card or a drawing. Never mention this note or the lists.`;
}

// With the server half: the rules once, and each message only carries its outcome (`line` in server/index.ts).
const brief = (emoji, gif, memes) => `BetterUI reactions are on: emoji ${emoji}%, animation ${gif}%. A short message may carry a [BetterUI reaction] mark, added by the app, not by the user; never mention it. Messages without one are answered as always, and your normal replies use emojis as always.
Be like a person in a chat. A reaction is only for a message that a person would leave without any answer: the conversation is closing and nothing is expected back. Ask yourself what a person would do here: if they would say anything back, say it in words, as always. A mark never means you must react: you decide, from the conversation, its mood and what is still pending, and only a message that merits no answer gets the reaction. Reply and work as usual when the user needs an answer or work from you, or is accepting something you offered, and use words when somebody is truly hurting. If unsure whether an answer or work is expected, give it.
The mark says how to react to a message with some feeling in it (feeling) and to a plain acknowledgement (plain):
words = one short, natural sentence in the user's language.
emoji = only the emoji that fits.
block #n = only this block, all four lines, whatever another note says about code fences: without its \`\`\` lines the user sees loose words and no animation. The one emoji that fits out of ${Object.keys(GIFS).join(" ")}; then a GIPHY search of two to four words in English for the feeling, never for the subject, with no names or private details, ending in that #n:
\`\`\`reaction
😂
cannot stop laughing #n
\`\`\`` + (memes ? "\n\n" + MEME : "");
// Without this a request for a meme ends in an image generator or in ASCII art.
const MEME = `The app can show real memes and GIFs from GIPHY. When the user asks for a meme or a GIF ("show me a meme", "mándame un gif"), don't generate an image, search the web or draw it with text: reply with only this block, \`\`\` lines included, where the second line is a GIPHY search of two to five words in English for what they asked, with no private details and never one already used in this chat:
\`\`\`meme
😂
tired cat debugging
\`\`\`
The first line is 😂 for something funny, 🎉 for a celebration or 👍 for anything else. If the message carries [MOBILE_CLIENT_NO_GENUI], say that memes only show on the desktop.`;

// `deps`: t, warn, later, motion and the stores on, emoji, gif, told and memes (memes.js).
exports.mount = (ctx, deps) => {
  const svc = (n) => { try { return ctx.GetService(n); } catch (e) { return null; } };
  const Server = svc("Server"), Sessions = svc("Sessions");
  const { t, on, emoji, gif } = deps, warn = (what, e) => deps.warn("reactions " + what, e);
  const changed = ctx.CreateSignal();
  const isOn = () => { try { return on.Get() === true; } catch (e) { return false; } };
  const chance = (store, def) => { try { return pct(store.Get(), def); } catch (e) { return def; } };
  const emojis = () => chance(emoji, 10), gifs = () => chance(gif, 40);
  // Whether the server has its half. Asked once; undefined while unknown, and then nobody is told yet.
  // A failed or unreachable answer is tried again later: one bad start does not rule the server out for good.
  let half, asking = false, cooling = false, tries = 0;
  async function ask() {
    if (half !== undefined || asking || cooling || !Server || !Server.RequestAsync) return;
    asking = true;
    try {
      const res = await Server.RequestAsync("GET", "/api/plugin");
      half = !!res && res.ok !== false && JSON.stringify(res.json || res.body || "").includes(KEY);
      if (half) tries = 0;
    } catch (e) { half = undefined; }
    asking = false;
    if (half === undefined && tries < 4 && deps.later) {
      cooling = true;
      if (!deps.later([5, 30, 120, 600][tries++], () => { cooling = false; changed.Fire(); })) cooling = false;
    } else if (half === undefined) half = false; // never answered: the long note still works
    changed.Fire();
  }
  const state = () => (isOn() ? (deps.memes.ready() ? "memes:" : "") + (half ? "half:" : "on:") + emojis() + ":" + gifs() : "off");
  const kept = () => { try { const v = deps.told.Get(); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const sure = new Map();      // session -> the state it was last told in this window
  let settling = 0;
  const again = retries(deps.later, () => changed.Fire());
  try { if (Server && Server.Connected) Server.Connected.Connect((up) => { if (up !== false) again.clear(); }); } catch (e) { warn("connected", e); }

  async function tell(sid, child) {
    if (isOn() && deps.memes.ready() === undefined) return; // told once, when the key is known
    if (isOn() && half === undefined) { await ask(); if (half === undefined) return; }
    const want = state();
    if (!Server || !Server.RequestAsync || !sid || child || settling || sure.get(sid) === want) return;
    if (want === "off" && !kept().includes(sid)) return;
    sure.set(sid, want);
    try {
      const path = "/api/experimental/session/" + Server.EncodeUri(sid) + "/instructions/entries/" + KEY;
      const res = await (want === "off" ? Server.RequestAsync("DELETE", path) : Server.RequestAsync("PUT", path, { value: half ? brief(emojis(), gifs(), deps.memes.ready()) : note(sid, emojis(), gifs()) + (deps.memes.ready() ? "\n\n" + MEME : "") }));
      if (res && res.ok === false) throw new Error("status " + res.status);
      const rest = kept().filter((s) => s !== sid);
      deps.told.Set(want === "off" ? rest : rest.concat(sid).slice(-400));
      again.done(sid);
    } catch (e) { sure.delete(sid); if (again.miss(sid) === 1) warn("instructions", e); }
  }
  try {
    if (Server && Server.OnEvent) Server.OnEvent("session.created").Connect((ev) => {
      if (!isOn()) return;
      const p = (ev && ev.data) || {}, info = p.info || p;
      tell(p.sessionID || info.id, !!(info.parentID || info.parentId));
    });
  } catch (e) { warn("events", e); }

  ctx.AddSlot && ctx.AddSlot({ id: "betterui-reactions", at: "composer.before", order: -9, render(view, props) {
    changed.Version(); deps.memes.version();
    const sid = props && props.sessionId;
    if (sid && again.may(sid) && !settling && sure.get(sid) !== state() && (isOn() || kept().includes(sid))) {
      const s = Sessions && Sessions.Get(sid);
      task.spawn(() => tell(sid, !!(s && (s.parentID || s.parentId))));
    }
    return null;
  } });

  // A dragged slider passes through many values: the chat is told the one it stays on.
  function set(store, value) {
    try { store.Set(value); } catch (e) { warn("store", e); }
    again.clear(); settling++;
    const done = () => { settling--; changed.Fire(); };
    if (!deps.later(1, done)) done();
    changed.Fire();
  }
  function row(key, store, value) {
    return ui.row({ key: "betterui.react." + key, gap: 8, align: "center", w: 220 }, [
      ui.slider({ key: "betterui.react." + key + ".s", grow: 1, value, min: 0, max: 100, step: STEP, size: "small", onChange: (e) => {
        const n = pct(e.numberValue === undefined ? e.value : e.numberValue, value);
        if (n !== chance(store, value)) set(store, n);
      } }),
      ui.text(value + "%", { size: 12, color: "text-weak" }),
    ]);
  }

  // ui.image and not ui.markdown, which inside a plugin shows a web image as broken.
  const picture = (key, face) => (!GIFS[face] ? ui.text(face, { size: 40 }) : ui.image({ key, src: "emoji/" + GIFS[face] + ".webp", w: 56, h: 56, fit: "contain", label: face }, ui.text(face, { size: 40 })));
  const block = { id: "betterui-reaction", languages: ["reaction", "meme"], render(view, props) {
    changed.Version(); deps.memes.version();
    const lines = String((props && props.code) || "").trim().split(/\r?\n/), face = faceOf(lines[0].trim());
    if (props && props.streaming) return ui.box({ key: "betterui.reaction.wait", h: 56 });
    if (!face) return null;
    // Switched off it is a plain emoji, and so in an old chat. Without motion the emoji stands still. A meme from GIPHY when the user wants them and this one is (memes.js).
    if (!isOn() || !deps.motion()) return ui.text(face, { size: 40 });
    const wanted = props.language === "meme", meme = deps.memes.pick("betterui.reaction", face, lines.slice(1).join(" ").trim(), wanted, props.sessionId);
    return meme === "wait" ? ui.box({ key: "betterui.reaction.wait", h: 56 }) : meme || picture("betterui.reaction", face);
  } };
  // One whose fence the model forgot (loose.js). Its emoji is already in the chat as text, so only a picture is worth adding.
  function bare(sid, code, key) {
    changed.Version(); deps.memes.version();
    const lines = code.split("\n"), face = faceOf(lines[0]);
    if (!GIFS[face] || !isOn() || !deps.motion()) return null;
    const meme = deps.memes.pick(key, face, lines[1].trim(), false, sid);
    return meme === "wait" ? ui.box({ key: key + ".wait", h: 56 }) : meme || picture(key, face);
  }
  return {
    isOn, block, bare,
    turn: (to) => set(on, to === true),
    emojiRow: () => row("emoji", emoji, emojis()), gifRow: () => row("gif", gif, gifs()),
    version: () => changed.Version() + ":" + state(),
  };
};
exports.FACES = Object.keys(GIFS);
exports.draw = draw;
exports.note = note;
exports.brief = brief;
