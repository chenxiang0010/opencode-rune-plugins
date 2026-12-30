// BetterUI: generative UI for OpenCode Desktop replies, complementing the built-in Rune UI.
// Rune UI sketches static interfaces in ```ui fences; BetterUI renders live data and interactive
// choices from a small program in a hidden <!--betterui … --> comment. The plugin checks it against
// a closed catalog (components.js), renders it with the host's native parts, keeps $state in the
// plugin (and in a per-session store, so a pick survives a restart), and sends the user's next
// message only through reply() actions or a choice the user presses.
//
//   root = Card("Trip budget", "3 nights in Lisbon", [stats, chart, pick])
//   stats = Metrics([Metric("Total", money(1240), "-8%"), Metric("Per day", money(413))])
//   chart = BarChart([["Flights", 420], ["Hotel", 560], ["Food", 260]])
//   pick = Choice("What next?", [Option("Find cheaper flights", "Same dates, ±1 day", "globe"), "Book the hotel"])
//
// Nothing from the model runs as code: the language has no loops, functions or host access, and
// anything that does not parse or is not in the catalog is left out while the rest still renders, with
// a line under the card that says a part is missing.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const L = require("./lang");
const Components = require("./components");
const Palette = require("./palette");
const Board = require("./board");
const Messages = require("./messages");
const Reactions = require("./reactions");
const Memes = require("./memes");
const Loose = require("./loose");
const { toMarkdown } = require("./markdown");

const MAX_BLOCKS = 160;
const MAX_SAVED = 60;
const MAX_SVGS = 240;
// What one press may do: a program can name an action inside itself or double it line by line.
const MAX_ACTIONS = 50;

module.exports = plugin.defineWindow((ctx) => {
  const svc = (name) => { try { return ctx.GetService(name); } catch (e) { return null; } };
  const Server = svc("Server");
  const Store = svc("Store");
  const Theme = svc("Theme");
  const App = svc("App");
  const Images = svc("Images");
  const Video = svc("Video");
  const System = svc("System");
  const I18n = svc("I18n");
  const Toast = svc("Toast");
  const Console = svc("Console");
  const DialogSvc = svc("Dialog");
  const Layout = svc("Layout");
  const Composer = svc("Composer");
  const Sessions = svc("Sessions");

  // Tells other plugins that BetterUI cards render in this window.
  try { const Contracts = svc("Contracts"); if (Contracts) Contracts.Provide("betterui", { version: "0.13.1", comment: "betterui", footer: true }); } catch (e) { }

  const changed = ctx.CreateSignal();
  const blocks = new Map();

  // ---------------------------------------------------------------- persistence
  let saved = null;
  try { saved = Store ? Store.SessionValue("blocks", {}) : null; } catch (e) { saved = null; }
  let savedShared = null;
  try { savedShared = Store ? Store.SessionValue("shared", {}) : null; } catch (e) { savedShared = null; }
  const sessionShared = new Map();
  // Transient blocks (saved snapshots, import previews, programInfo probes) carry a
  // throwaway @shared box on the block itself (transientBlock): never persisted, so
  // previewing or opening a saved card can never move the live session's @state.
  function publicVars(vars, secrets) {
    const out = {};
    if (vars) for (const k of Object.keys(vars)) if (!(secrets && secrets[k])) out[k] = vars[k];
    return out;
  }
  // What an answer of a card with a password field shows and saves: never its words, and the option
  // picked only when the program spells it out.
  const MASK = "••••";
  function hasSecrets(block) {
    if (Object.keys(block.secrets).length) return true;
    const shared = sharedApiFor(block).box.secrets;
    return Object.keys(block.sharedNames).some((n) => shared[n]);
  }
  function maskAnswer(answered, code) {
    if (!answered) return null;
    const choice = String(answered.choice === undefined || answered.choice === null ? "" : answered.choice);
    return Object.assign({}, answered, { text: answered.text ? MASK : answered.text, choice: choice && String(code || "").indexOf(choice) >= 0 ? choice : (choice ? MASK : ""), masked: true });
  }
  const dirty = new Set();
  let saveQueued = false;
  function flushSaves() {
    saveQueued = false;
    const bySession = new Map();
    for (const b of dirty) { if (!bySession.has(b.sessionId)) bySession.set(b.sessionId, []); bySession.get(b.sessionId).push(b); }
    dirty.clear();
    for (const [sid, list] of bySession) {
      try {
        const cur = Object.assign({}, saved.Get(sid) || {});
        for (const b of list) {
          const answered = b.answered && !b.answered.masked && hasSecrets(b) ? maskAnswer(b.answered, b.code) : b.answered || null;
          cur[b.id] = { vars: publicVars(b.vars, b.secrets), local: b.localState, answered, secrets: Object.keys(b.secrets), retired: Object.keys(b.retired), at: Date.now() };
        }
        const keys = Object.keys(cur);
        if (keys.length > MAX_SAVED) keys.sort((x, y) => (cur[x].at || 0) - (cur[y].at || 0)).slice(0, keys.length - MAX_SAVED).forEach((k) => delete cur[k]);
        saved.Set(sid, cur);
      } catch (e) { warn("save", e); }
    }
  }
  function queueSave(block) {
    if (!saved || !block.sessionId || block.streaming || block.transient) return;
    dirty.add(block);
    if (saveQueued) return;
    saveQueued = true;
    if (!later(0.4, flushSaves)) flushSaves();
  }
  // Up to 0.7.5 the answer of a card with a password field was saved as sent. Its records are fixed
  // the first time a card of the session is drawn: the store has no list of its sessions.
  const cleaned = new Set();
  function savedRecords(sid) {
    const all = saved.Get(sid) || {};
    if (cleaned.has(sid)) return all;
    cleaned.add(sid);
    let out = null;
    for (const id of Object.keys(all)) {
      const rec = all[id];
      if (!rec || !rec.answered || rec.answered.masked || !Array.isArray(rec.secrets) || !rec.secrets.length) continue;
      if (!out) out = Object.assign({}, all);
      out[id] = Object.assign({}, rec, { answered: maskAnswer(rec.answered, "") });
    }
    if (!out) return all;
    const fix = () => { try { saved.Set(sid, Object.assign({}, saved.Get(sid) || {}, out)); } catch (e) { warn("save", e); } };
    if (!later(0, fix)) fix();
    return out;
  }
  // Loads what this card saved. A card that streamed before finishing already has what was typed
  // during the stream: those changes win over the saved record (keep).
  function restore(block, prog, keep) {
    block.restored = true;
    for (const n of prog.secrets) markSecret(block, n);
    if (!saved || !block.sessionId || (keep && keep.all)) return;
    try {
      const rec = savedRecords(block.sessionId)[block.id];
      if (!rec) return;
      if (Array.isArray(rec.secrets)) for (const n of rec.secrets) block.secrets[cleanName(n)] = true;
      if (rec.vars) {
        const vars = publicVars(rec.vars, block.secrets);
        for (const k of Object.keys(vars)) if (!keep || !keep.vars[k]) block.vars[k] = vars[k];
      }
      if (rec.local) {
        for (const path of Object.keys(rec.local)) {
          const cur = block.localState[path];
          block.localState[path] = cur ? Object.assign({}, rec.local[path], cur) : Object.assign({}, rec.local[path]);
        }
      }
      if (Array.isArray(rec.retired)) for (const hash of rec.retired) block.retired[hash] = true;
      if (rec.answered && !block.answered) {
        block.answered = Object.assign({}, rec.answered, { undo: rec.answered.undo === undefined ? true : rec.answered.undo, mode: rec.answered.mode === "multi" ? "multi" : "once" });
        // An @password of another card can be in this one's answer, which its own record can't tell.
        for (const n of prog.sharedNames) block.sharedNames[n] = true;
        if (!block.answered.masked && hasSecrets(block)) { block.answered = maskAnswer(block.answered, prog.code); queueSave(block); }
      }
    } catch (e) { warn("restore", e); }
  }
  // ------------------------------------------------- shared (@name) session state
  // One plain-data box per session (keyed by sessionId, "local" without one), kept in this
  // closure — never on a block — and persisted under Store "shared", secret names excluded.
  function cleanName(name) { return String(name || "").replace(/^[@$]/, ""); }
  function newBox(sid) { return { vars: {}, initials: {}, secrets: {}, rev: 0, sid }; }
  function sharedBox(key, sid) {
    let box = sessionShared.get(key);
    if (box) return box;
    box = newBox(sid);
    sessionShared.set(key, box);
    if (sid && savedShared) {
      try {
        const rec = savedShared.Get(sid);
        if (rec && typeof rec === "object") {
          if (rec.vars && typeof rec.vars === "object") Object.assign(box.vars, rec.vars);
          if (rec.initials && typeof rec.initials === "object") Object.assign(box.initials, rec.initials);
          const secs = Array.isArray(rec.secrets) ? rec.secrets : (rec.secrets && typeof rec.secrets === "object" ? Object.keys(rec.secrets) : []);
          for (const n of secs) box.secrets[cleanName(n)] = true;
        }
      } catch (e) { }
    }
    while (sessionShared.size > MAX_BLOCKS) sessionShared.delete(sessionShared.keys().next().value);
    return box;
  }
  const sharedDirty = new Set();
  let sharedSaveQueued = false;
  function queueSaveShared(sid) {
    if (!savedShared || !sid) return;
    sharedDirty.add(sid);
    if (sharedSaveQueued) return;
    sharedSaveQueued = true;
    const flush = () => {
      sharedSaveQueued = false;
      const list = Array.from(sharedDirty);
      sharedDirty.clear();
      for (const s of list) {
        const box = sessionShared.get(s);
        if (!box) continue;
        try { savedShared.Set(s, { vars: publicVars(box.vars, box.secrets), initials: publicVars(box.initials, box.secrets), secrets: Object.keys(box.secrets || {}), at: Date.now() }); } catch (e) { warn("save shared", e); }
      }
    };
    if (!later(0.4, flush)) flush();
  }
  // The accessor handed to lang.evaluateProgram for one block's session.
  function sharedApiFor(block) {
    const sid = !block.transient && block.sessionId ? String(block.sessionId) : null;
    const box = block.transient ? block.sharedBox : sharedBox(sid || "local", sid);
    const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    return {
      box, sid,
      get: (n) => own(box.vars, n) ? box.vars[n] : undefined,
      has: (n) => own(box.vars, n),
      set: (n, v) => { if (own(box.vars, n) && box.vars[n] === v) return; box.vars[n] = v; box.rev++; queueSaveShared(sid); },
      setInitial: (n, v) => { if (!own(box.initials, n)) box.initials[n] = v; },
      getInitial: (n) => box.initials[n],
      hasInitial: (n) => own(box.initials, n),
    };
  }
  function setSharedVar(block, name, value, from) {
    const n = cleanName(name);
    if (!n || !block) return;
    const api = sharedApiFor(block);
    api.set(n, value);
    block.sharedNames[n] = true;
    syncFields(block, "@" + n, from);
    if (api.sid) for (const b of blocks.values()) if (b !== block && b.sessionId === api.sid) syncFields(b, "@" + n);
    bump();
  }
  function getSharedVar(block, name) {
    const v = sharedApiFor(block).get(cleanName(name));
    return v === undefined ? null : v;
  }
  function resetSharedVar(block, name) {
    const init = sharedApiFor(block).getInitial(cleanName(name));
    setSharedVar(block, name, init === undefined ? null : init);
  }
  function resetDeclaredShared(block) { for (const n of Object.keys(block.sharedDecls)) resetSharedVar(block, n); }
  // A field follows its variable when something other than typing in it (`from`) sets it. Never from a
  // render: that would move the caret of whoever is typing.
  function syncFields(block, bind, from) {
    for (const id of Object.keys(block.fields)) {
      const info = block.fields[id];
      if (id === from || (bind !== null && info.bind !== bind)) continue;
      const want = info.bind ? L.str(valueOf(block, info.bind)) : info.initial;
      try { const ed = block.editors[id]; if (ed.Text() !== want) { info.quiet = want; ed.SetText(want); } } catch (e) { }
    }
  }
  function valueOf(block, bind) {
    if (bind[0] === "@" || block.sharedNames[bind]) return getSharedVar(block, bind);
    return block.vars[bind] !== undefined ? block.vars[bind] : block.initials[bind];
  }
  // h.secret(nombre): the named state (block or shared, name may carry a sigil or be a binding)
  // is kept out of the Store from now on; the first marking re-saves without the value.
  function markSecret(block, name) {
    const n = cleanName(name);
    if (!block || !n) return;
    const api = sharedApiFor(block);
    if (block.secrets[n] && api.box.secrets[n]) return;
    block.secrets[n] = true;
    api.box.secrets[n] = true;
    if (block.vars[n] !== undefined) queueSave(block);
    if (api.has(n)) queueSaveShared(api.sid);
  }
  function isRetired(block, prog) { return !!(prog && block.retired[prog.hash]); }
  function isLocked(block, prog) { return !!(block.readOnly || isRetired(block, prog) || (block.answered && block.answered.mode !== "multi")); }

  // ---------------------------------------------------------------- helpers
  function warn(what, e) { try { if (Console) Console.Warn("betterui: " + what + ": " + (e && e.message ? e.message : e)); } catch (x) { } }
  function announce(msg, politeness) {
    try { if (App && typeof App.Announce === "function") App.Announce(String(msg === undefined || msg === null ? "" : msg), politeness || "polite"); } catch (e) { }
  }
  // Runs `fn` after `seconds`; false when the host has no scheduler.
  function later(seconds, fn) {
    try { if (typeof task !== "undefined" && task.delay) { task.delay(seconds, fn); return true; } } catch (e) { }
    return false;
  }
  // Asks for a redraw. Every surface runs again, but a card is built again only when its version
  // (cardVersion) moves: `touch` says one card's own state changed.
  function bump() { try { changed.Fire(); } catch (e) { } }
  // Rune draws the picture itself; only the bar needs our redraws, and it shows while the pointer is
  // on a playing video. Redrawing all the time is not harmless: it repaints every card in the chat,
  // and Rune puts a muted video back on the same frame when a paint takes over 250 ms.
  const watched = new Set();
  let videoTicker = false;
  function watchVideo(id, on) {
    if (!on) { watched.delete(id); return; }
    watched.add(id);
    bump();
    ensureVideoTicker();
  }
  function watchedPlays() {
    for (const id of watched) { try { const st = Video.State(id); if (st && st.playing) return true; } catch (e) { } }
    return false;
  }
  function ensureVideoTicker() {
    if (videoTicker || !watchedPlays() || typeof task === "undefined" || !task.spawn) return;
    videoTicker = true;
    task.spawn(async () => {
      try { while (watchedPlays()) { await task.wait(0.1); bump(); } } catch (e) { warn("video bar", e); }
      videoTicker = false;
    });
  }
  function touch(block) { block.rev++; bump(); }
  function t(key, vars) {
    try { if (I18n) { const s = I18n.T(key, vars || {}); if (s && s !== key) return s; } } catch (e) { }
    const en = { sent: "Sent: {{text}}", sentOk: "Reply sent", moreRows: "+{{n}} more", altSeries: "Series {{n}}", altImage: "Image", altVideo: "Video", altStepperDec: "Decrease", altStepperInc: "Increase", change: "Change", choose: "Choose…", total: "total", ofTotal: "{{done}} of {{total}}", building: "Building view…", copied: "Copied", sendFailed: "Couldn't send the reply", reset: "Reset", send: "Send", next: "Next", previous: "Previous", search: "Search…", noResults: "No results", noData: "No data", errRequired: "This field is required.", errEmail: "Enter a valid email.", errUrl: "Enter a valid URL.", errNumber: "Enter a valid number.", errHhmm: "Use the HH:MM format.", errMinLen: "At least {{n}} characters.", errMaxLen: "At most {{n}} characters.", errMin: "At least {{n}}.", errMax: "At most {{n}}.", styleDefault: "Apple (default)", styleDarkTitle: "Style in dark mode", styleDarkDesc: "Colors of BetterUI cards while the app is dark.", styleLightTitle: "Style in light mode", styleLightDesc: "Colors of BetterUI cards while the app is light.", tabCards: "Cards", modeDark: "Dark", modeLight: "Light", stylePageDesc: "Cards, board, reactions and memes in the chat", copy: "Copy", copyCsv: "Copy CSV", expand: "Expand", pin: "Pin", unpin: "Unpin", copyProgram: "Copy program", savedTitle: "Saved", savedPanelTitle: "BetterUI", savedDesc: "BetterUI cards you pinned, in any chat.", savedEmpty: "No saved cards yet. Pin one from its card.", savedUntitled: "Untitled card", pinned: "Pinned", unpinned: "Unpinned", delete: "Delete", deleted: "Deleted", open: "Open", close: "Close", importTitle: "Import program", importDesc: "Paste a BetterUI program (comment or ui fence) to preview and save it.", importSave: "Save", importInvalid: "That program doesn't look valid.", copyFailed: "Couldn't copy to the clipboard", unavailable: "Not available here", savedCommand: "Open saved cards", importCommand: "Import a BetterUI program", preview: "Preview", scrollHint: "Scroll for more", minPickOne: "Choose at least {{n}} option.", minPick: "Choose at least {{n}} options.", columnN: "Column {{n}}", changes: "Changes", before: "Before", after: "After", rowsCount: "{{shown}} of {{total}} rows", reviews: "{{n}} reviews", buy: "Buy", movePrev: "Move to the previous column", moveNext: "Move to the next column", noCards: "No cards", cardClosed: "Closed", cardClosedTip: "Locked after a new message. Still readable; you can expand, pin or copy it.", stylePreviewSample: "Sample card", stylePreviewSub: "How cards appear in your chat", copyCard: "Copy as text", partMissing: "A part of this card is missing.", cardMissing: "This card could not be read.", lineN: "Line {{n}}", askFix: "Ask to fix it", fixAsked: "Asked", fixPrompt: "Part of the card in your reply could not be read. Line {{n}}: {{text}} Send the whole card again, corrected.", fixPromptNoRoot: "The card in your reply could not be drawn: it has no root component. Send the whole card again, corrected.", savedFull: "{{n}} cards are saved, the most there can be. Delete one to save another.", boardFailed: "The board could not open. Try again.", chart: "Chart", trend: "Trend", tooBig: "This card is too large to draw.", boardTitle: "Board", boardDesc: "The agent draws its explanations in chalk, over the composer. Keeps a web page open while it is on.", boardStyle: "Board style", boardStyleDesc: "Automatic is the black board on dark themes and the white one on light themes. The others stay the same on every theme.", boardStyle_auto: "Automatic", boardStyle_escolar: "School board", boardStyle_plano: "Blueprint", boardStyle_cuaderno: "Notebook", boardPace: "Chalk speed", boardPaceDesc: "At the far end the whole drawing appears at once.", boardNow: "at once", boardShow: "See it on the board", boardAgain: "Draw again", boardSize: "Change size", boardCommand: "Show the board", memes: "Memes from the internet", memesDesc: "Some reactions become a GIF that fits the moment, found on GIPHY, and you can ask for one: \"show me a meme\". Only a few words are sent to GIPHY, never the chat.", memeKey: "Your GIPHY key", memeKeyDesc: "Free at developers.giphy.com: Create an App, choose API. It is kept in your system's credential store.", memeKeyOn: "Saved in your system's credential store.", memeKeyForget: "Remove key", memeKeySaved: "GIPHY key saved", memeKeyBad: "GIPHY did not accept that key.", memeNone: "GIPHY did not answer. Try again in a while.", memeTry: "Try one", memeChance: "Chance of a meme", memeChanceDesc: "Of the agent's own reactions, how many are a meme. The rest are the animated emoji. One you ask for always comes.", meme_laugh: "Laughs", meme_laugh_d: "Jokes and everything that makes you laugh.", meme_drama: "Drama", meme_drama_d: "Annoyance, anger, \"I don't believe you\", panic and silly mistakes.", meme_win: "Wins", meme_win_d: "Launches, good news, applause and \"let's go\".", meme_close: "All good", meme_close_d: "\"Ok\", \"thanks\" and goodbyes.", reactTitle: "Reactions", reactDesc: "When there is nothing left to say, the agent may answer like a person: with one animated emoji. They are Noto Animated Emoji by Google (CC BY 4.0) and come with the plugin.", reactEmoji: "Chance with a plain \"ok\"", reactEmojiDesc: "\"Ok\", \"thanks\", \"done\". The rest of the time, a short sentence.", reactGif: "Chance when there is feeling", reactGifDesc: "Laughs, joy, anger, annoyance: the agent judges. On a phone it is a plain emoji.", boardKind: "Drawing", boardNoChat: "Open a chat first to see the drawing." };
    return String(en[key] || key).replace(/\{\{(\w+)\}\}/g, (_, k) => (vars && vars[k] !== undefined ? String(vars[k]) : ""));
  }

  function fnv(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(36);
  }

  // ---------------------------------------------------------------- the user's style
  // Precedence: a theme the card itself names (the user asked for it in the chat) > this chat's
  // style (kept per session; no picker yet) > the user's style for the mode (BetterUI settings page) > the host's.
  // A style of the other mode never applies (its text would be unreadable on the host's tokens).
  // The model never sees any of it: picking a style costs no context.
  const storeValue = (name, def) => { try { return Store && typeof Store.Value === "function" ? Store.Value(name, def) : null; } catch (e) { return null; } };
  const styleDark = storeValue("styleDark", "dark");
  const styleLight = storeValue("styleLight", "light");
  let motion = true;
  try { motion = !(App && App.ReducedMotion && App.ReducedMotion()); if (App && App.ReducedMotionChanged) App.ReducedMotionChanged.Connect((r) => { motion = !r; bump(); }); } catch (e) { }
  // The board is off until the user turns it on.
  const plain = (v) => ({ Get: () => v, Set: (n) => { v = n; } });
  const say = (ok, text) => { try { if (Toast) (ok ? Toast.Success : Toast.Error).call(Toast, text); } catch (e) { } };
  const board = Board.mount(ctx, { recent: (sid) => recentRows(sid), t, warn, later, say, isDark, overPhoto, motion: () => motion, on: storeValue("board", false) || plain(false), pace: storeValue("boardPace", 1) || plain(1), tall: storeValue("boardTall", false) || plain(false), style: storeValue("boardStyle", "auto") || plain("auto"), told: storeValue("boardTold", []) || plain([]), save: (sid, code) => toggleBoardPin(sid, code), saved: (sid, code) => savedShelf().keys.has(boardSnapKey(sid, code)) });
  // Off until the user turns them on too.
  const memes = Memes.mount(ctx, { t, warn, later, say, on: storeValue("memes", false) || plain(false), off: storeValue("memesOff", []) || plain([]), chance: storeValue("memesChance", 50) || plain(50), seen: storeValue("memesSeen", []) || plain([]) });
  const reactions = Reactions.mount(ctx, { t, warn, later, motion: () => motion, on: storeValue("reactions", false) || plain(false), emoji: storeValue("reactEmoji", 10) || plain(10), gif: storeValue("reactGif", 40) || plain(40), told: storeValue("reactTold", []) || plain([]), memes });
  let styleChat = null;
  try { styleChat = Store && typeof Store.SessionValue === "function" ? Store.SessionValue("style", "") : null; } catch (e) { styleChat = null; }
  const known = (name, dark) => !!(name && Palette.THEMES[name] && Palette.THEMES[name].dark === !!dark);
  function globalStyle(dark) {
    let v = null;
    try { const s = dark ? styleDark : styleLight; v = s ? s.Get() : null; } catch (e) { }
    return known(v, dark) ? v : (dark ? "dark" : "light");
  }
  function chatStyle(sid) {
    if (!styleChat || !sid) return "";
    try { return String(styleChat.Get(String(sid)) || ""); } catch (e) { return ""; }
  }
  function styleFor(sid, dark) {
    const c = chatStyle(sid);
    return known(c, dark) ? c : globalStyle(dark);
  }
  function styleName(id) {
    if (id === "dark" || id === "light") return t("styleDefault");
    return String(id).split("-").map((w) => (w === "eva" ? "EVA" : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
  }
  function styleVersion() {
    let v = 0;
    for (const s of [styleDark, styleLight, styleChat]) { try { if (s) v += s.Version(); } catch (e) { } }
    return v;
  }
  for (const s of [styleDark, styleLight, styleChat]) { try { if (s && s.Changed) s.Changed.Connect(() => bump()); } catch (e) { } }

  // Theme colors for SVG charts, resolved once per theme.
  let themeVersion = 0;
  const colorCache = new Map();
  try { if (Theme && Theme.Changed) Theme.Changed.Connect(() => { colorCache.clear(); themeVersion++; bump(); }); } catch (e) { }
  try { if (Video && Video.Changed && typeof Video.Changed.Connect === "function") Video.Changed.Connect(() => bump()); } catch (e) { }
  function color(token) {
    if (typeof token === "string" && token[0] === "#") return token.length === 7 ? token + "ff" : token;
    if (colorCache.has(token)) return colorCache.get(token);
    let c = "#8a8a8aff";
    try { if (Theme) c = Theme.Resolve(token) || c; } catch (e) { }
    colorCache.set(token, c);
    return c;
  }

  // SVG → image ids, with a small LRU so a theme switch or a long session doesn't pile them up. A
  // card kept by its memo goes on drawing its images, so freeing one makes the cards that use it
  // build again (`gone` is in their version).
  const svgCache = new Map();
  function svgImage(svg, user) {
    if (!Images) return null;
    let hit = svgCache.get(svg);
    if (hit) svgCache.delete(svg);
    else {
      let id = null;
      try { id = Images.FromSvg(svg); } catch (e) { warn("svg", e); }
      if (!id) return null;
      hit = { id, users: new Set() };
    }
    hit.users.add(user);
    svgCache.set(svg, hit);
    while (svgCache.size > MAX_SVGS) {
      const [k, old] = svgCache.entries().next().value;
      svgCache.delete(k);
      for (const r of old.users) r.gone++;
      try { Images.Release(old.id); } catch (e) { }
    }
    return hit.id;
  }

  // ---------------------------------------------------------------- blocks
  // A program, read once per code: its statements, what identifies it and what it uses.
  // Stable card id: Card(…, {id: "viaje"}) is the same block across messages of one chat
  // (key sid + ":id:" + id, store key "id:viaje"), so its $state/answered carry over when a
  // later program reuses the id.
  const FIELDS = ["Input", "TextField", "TextArea"];
  const ANSWERS = FIELDS.concat(["Button", "Submit", "Choice", "Options", "OptionList", "Option", "Suggestions", "FollowUps", "Segmented", "Select", "Wizard", "Item", "Link", "Sources", "ProductCard"]);
  function readProgram(code, streaming) {
    const { stmts, broken } = L.readStatements(code, streaming);
    const names = {}, secrets = {};
    let answers = false;
    for (const s of stmts) {
      if (s.shared) names[s.name] = true;
      L.walkAst(s.ast, (n) => {
        if (n.k === "shared") names[n.name] = true;
        if (n.k !== "call") return;
        if (ANSWERS.indexOf(n.name) >= 0) answers = true;
        if (FIELDS.indexOf(n.name) < 0) return;
        const opts = n.args[n.args.length - 1];
        if (!opts || opts.k !== "map" || !opts.entries.some((e) => e.key === "type" && e.value.k === "lit" && String(e.value.v).toLowerCase() === "password")) return;
        for (const a of n.args) if (a.k === "state" || a.k === "shared") secrets[a.name] = true;
      });
    }
    const stable = L.cardIdOf(stmts);
    const fp = fnv(code), hash = fp + "." + code.length;
    return { code, stmts, broken, fp, hash, id: stable ? "id:" + stable : hash, stable: !!stable, sharedNames: Object.keys(names), secrets: Object.keys(secrets), answers, info: null, tooBig: code.length > L.MAX_CODE };
  }
  const programs = new Map();
  // Cached programs follow the live blocks (plus the small transient caches and up to MAX_BLOCKS
  // extras): evicting by a fixed cap alone would thrash every live card past MAX_BLOCKS again.
  function prunePrograms() {
    if (programs.size <= MAX_BLOCKS) return;
    const live = new Set();
    for (const b of blocks.values()) if (b.code) live.add(b.code);
    for (const b of savedBlockCache.values()) if (b.code) live.add(b.code);
    for (const b of previewBlockCache.values()) if (b.code) live.add(b.code);
    const cap = live.size + MAX_BLOCKS;
    if (programs.size <= cap) return;
    for (const code of Array.from(programs.keys())) {
      if (programs.size <= cap) break;
      if (live.has(code)) continue;
      programs.delete(code);
    }
  }
  function hasLiveCode(code) {
    for (const b of blocks.values()) if (b.code === code) return true;
    for (const b of savedBlockCache.values()) if (b.code === code) return true;
    for (const b of previewBlockCache.values()) if (b.code === code) return true;
    return false;
  }
  function forgetProgram(code) {
    if (code && !hasLiveCode(code)) programs.delete(code);
  }
  function programFor(code) {
    let p = programs.get(code);
    if (p) programs.delete(code); else p = readProgram(code);
    programs.set(code, p);
    prunePrograms();
    return p;
  }
  function keyFor(sid, prog) { return (sid || "local") + ":" + prog.id; }

  let uids = 0;
  let lastSessionId = "";
  function activeSessionId() {
    if (Sessions && typeof Sessions.Routed === "function") {
      try { const routed = Sessions.Routed(); return routed ? String(routed.id || routed.sessionId || "") : ""; } catch (e) { }
    }
    return lastSessionId;
  }
  function hasSecretValue(block) {
    const box = block.transient ? block.sharedBox : (sessionShared.get(block.sessionId ? String(block.sessionId) : "local") || null);
    const names = Object.keys(block.secrets || {});
    if (box) for (const n of Object.keys(box.secrets || {})) if (names.indexOf(n) < 0) names.push(n);
    for (const n of names) {
      const v = block.vars ? block.vars[n] : undefined;
      if (v !== undefined && v !== null && v !== "") return true;
      if (box && box.secrets && box.secrets[n]) { const sv = box.vars ? box.vars[n] : undefined; if (sv !== undefined && sv !== null && sv !== "") return true; }
    }
    return false;
  }
  // Plain data only: the host refuses an assignment that makes a cycle.
  function newBlock(key, id, sid) {
    return { uid: ++uids, rev: 0, key, id, sessionId: sid, code: "", stmts: null, vars: {}, initials: {}, editors: {}, fields: {}, localState: {}, answered: null, secrets: {}, sharedNames: {}, sharedDecls: {}, retired: {}, streaming: false, restored: false, edited: {}, sending: false };
  }
  function pruneExcess(routedId) {
    if (blocks.size <= MAX_BLOCKS) return;
    const plain = [], secret = [];
    for (const b of Array.from(blocks.values())) {
      const sid = b.sessionId ? String(b.sessionId) : "";
      if (sid === routedId) continue;
      (hasSecretValue(b) ? secret : plain).push(b);
    }
    for (const b of plain.concat(secret)) {
      if (blocks.size <= MAX_BLOCKS) break;
      if (dirty.has(b)) flushSaves(); // a card drawn again right away must restore what was just typed
      blocks.delete(b.key);
      dropRenderers(b);
      forgetProgram(b.code);
    }
  }
  function keepBlock(b) {
    blocks.delete(b.key);
    blocks.set(b.key, b);
    pruneExcess(activeSessionId());
  }
  // A fence that still streams has other code on every fragment: it stays one provisional block, the
  // one whose code it continues, and becomes the card's own block when it ends.
  const growing = new Map();
  function grownFrom(list, code) {
    let b = null;
    for (const x of list) if (code.indexOf(x.code) === 0 && (!b || x.code.length > b.code.length)) b = x;
    return b;
  }
  function growingBlock(sid, code) {
    const key = sid || "local";
    const list = growing.get(key) || [];
    let b = grownFrom(list, code);
    if (!b) {
      b = newBlock(key + ":live", "live", sid);
      list.push(b);
      if (list.length > 4) list.shift();
      growing.set(key, list);
      if (growing.size > 8) growing.delete(growing.keys().next().value);
    }
    return b;
  }
  function takeGrown(sid, code) {
    const list = growing.get(sid || "local") || [];
    const b = grownFrom(list, code);
    if (b) list.splice(list.indexOf(b), 1);
    return b;
  }
  function blockFor(sid, prog, streaming) {
    const key = keyFor(sid, prog);
    let b = streaming && !prog.stable ? growingBlock(sid, prog.code) : blocks.get(key);
    if (!b) {
      b = streaming ? null : takeGrown(sid, prog.code);
      if (b) {
        b.key = key; b.id = prog.id;
        if (!b.restored) { restore(b, prog, { all: b.editedAll, vars: b.edited }); syncFields(b, null); }
      } else { b = newBlock(key, prog.id, sid); restore(b, prog); }
    }
    b.streaming = streaming;
    b.code = prog.code;
    b.stmts = prog.stmts;
    if (!streaming || prog.stable) keepBlock(b);
    if (streaming) delete b.retired[prog.hash];
    return b;
  }

  async function sendPrompt(block, text) {
    const s = String(text || "").trim();
    if (!s || block.readOnly || !block.sessionId || !Server) return false;
    try {
      if (typeof Server.CanWrite === "function" && !Server.CanWrite()) return false;
      const res = await Server.RequestAsync("POST", "/api/session/" + encodeURIComponent(block.sessionId) + "/prompt", { text: s, metadata: { source: "betterui" } });
      if (res && (res.ok === false || (typeof res.status === "number" && res.status >= 400))) return false;
      return true;
    } catch (e) { warn("prompt", e); return false; }
  }

  // reply(texto, "once"|"multi"): "once" (default) locks the card until undo/reset;
  // "multi" records the answer but does not lock, so the card can reply again. Either way
  // answered.undo is set so the footer shows the Change button (components paint it).
  function reply(block, prog, text, choice, mode) {
    if (!block || block.sending || isLocked(block, prog)) return;
    const s = L.str(text).trim();
    if (!s) return;
    const prev = block.answered;
    let mine = { text: s.length > 140 ? s.slice(0, 137) + "…" : s, choice: choice !== undefined ? L.str(choice) : s, undo: true, mode: mode === "multi" ? "multi" : "once" };
    if (hasSecrets(block)) mine = maskAnswer(mine, prog.code);
    block.sending = true;
    block.answered = mine;
    touch(block); queueSave(block);
    sendPrompt(block, s).then((ok) => {
      block.sending = false;
      if (ok) { announce(t("sentOk")); return; }
      if (block.answered === mine) block.answered = prev;
      touch(block); queueSave(block);
      try { if (Toast) Toast.Error(t("sendFailed")); } catch (e) { }
      announce(t("sendFailed"), "assertive");
    });
  }

  function isReply(action) {
    if (typeof action === "string") return true;
    const call = action && action.action;
    if (!call) return false;
    if (call.name === "reply") return true;
    if (call.name !== "seq") return false;
    let found = false;
    L.walkAst(call.args, (n) => { if (n.k === "call" && n.name === "reply") found = true; });
    return found;
  }

  // Every copy goes through here: the copy() action, links, the copy buttons and Copy program.
  function copy(s, quiet) {
    if (!s) return false;
    let done = false;
    try { if (System) { System.CopyText(s); done = true; } } catch (e) { }
    if (done) announce(t("copied")); else announce(t("copyFailed"), "assertive");
    try {
      if (!Toast) return done;
      if (!done) Toast.Error(t("copyFailed"));
      else if (quiet) Toast.Success(t("copied"));
      else Toast.Success(t("copied"), s.length > 80 ? s.slice(0, 77) + "…" : s);
    } catch (e) { }
    return done;
  }
  // The card as Markdown, with the values it shows now: what you would paste in an email.
  function copyCard(block, prog) {
    let text = "";
    try { text = toMarkdown(rootOf(L.evaluateProgram(prog.stmts, block, sharedApiFor(block)).env)); } catch (e) { warn("copy", e); }
    return text ? copy(text, true) : copyProgram(prog.code);
  }
  function copyProgram(code) { return copy(programText(code), true); }

  // setVar routes "@nombre" (and any name this program uses as @name) to the session box and
  // everything else to the card: components hand us bindingOf() output unchanged.
  function setVar(block, name, value, from) {
    if (name[0] === "@" || block.sharedNames[name]) { setSharedVar(block, name, value, from); return; }
    block.vars[name] = value;
    block.edited[name] = true;
    syncFields(block, name, from);
    touch(block); queueSave(block);
  }

  function resetCard(block, prog) {
    block.vars = Object.assign({}, block.initials); block.localState = {}; block.answered = null; block.editedAll = true; block.edited = {};
    delete block.retired[prog.hash];
    resetDeclaredShared(block);
    syncFields(block, null);
    touch(block); queueSave(block);
  }

  // One press sends one message at most and does a bounded number of things (`press`, handed down by seq).
  function run(block, prog, action, label, press) {
    press = press || { left: MAX_ACTIONS, sent: false };
    if (isRetired(block, prog)) return;
    if (action === undefined || action === null) return;
    action = L.unbind(action);
    if (typeof action === "string" || typeof action === "number") { reply(block, prog, String(action), label !== undefined ? label : action); return; }
    const call = action.action;
    if (!call) return;
    if (press.left-- <= 0) { if (!press.stopped) { press.stopped = true; warn("action", "too many actions in one press"); } return; }
    // A saved or imported card only shows: nothing in it may write or send.
    if (block.readOnly && ["copy", "open", "seq"].indexOf(call.name) < 0) return;
    let c = null;
    try { c = L.evaluateProgram(prog.stmts, block, sharedApiFor(block)).ctx; } catch (e) { }
    if (!c) return;
    const ev = (x) => L.evalAst(x, c, []);
    const a0 = call.args[0];
    // Action targets: $state (card) or @state (session), with the same read/write verbs.
    const targetOf = (a) => (a && a.k === "state" ? { name: a.name, shared: false } : a && a.k === "shared" ? { name: a.name, shared: true } : null);
    const readOf = (t) => t.shared ? c.getShared(t.name) : c.getState(t.name);
    const writeOf = (t, v) => {
      if (!L.fits(v)) { warn("action " + call.name, "the value is too large"); return; }
      if (t.shared) setSharedVar(block, t.name, v); else setVar(block, t.name, v);
    };
    try {
      switch (call.name) {
        case "set": { const t = targetOf(a0); if (t) writeOf(t, ev(call.args[1])); return; }
        case "toggle": { const t = targetOf(a0); if (t) writeOf(t, !readOf(t)); return; }
        case "push": { const t = targetOf(a0); if (t) writeOf(t, L.listOf(readOf(t)).concat([ev(call.args[1])])); return; }
        case "toggleIn": { const t = targetOf(a0); if (!t) return; const v = ev(call.args[1]); const list = L.listOf(readOf(t)); writeOf(t, list.some((x) => x == v) ? list.filter((x) => !(x == v)) : list.concat([v])); return; }
        case "remove": { const t = targetOf(a0); if (!t) return; const v = ev(call.args[1]); writeOf(t, L.listOf(readOf(t)).filter((x) => !(x == v))); return; }
        case "reset": {
          const t = targetOf(a0);
          if (!t) resetCard(block, prog);
          else if (t.shared) resetSharedVar(block, t.name);
          else setVar(block, t.name, block.initials[t.name]);
          return;
        }
        case "reply": {
          if (press.sent) return;
          const text = L.str(ev(a0)), choice = call.args[1] !== undefined ? L.str(ev(call.args[1])) : undefined;
          if (!text.trim()) return; // an empty reply sends nothing, and does not use up the one message
          press.sent = true;
          reply(block, prog, text, label, choice); return;
        }
        case "open": { const url = L.str(ev(a0)); if (/^https?:\/\//i.test(url)) copy(url); return; }  // inline only: no browser
        case "copy": copy(L.str(ev(a0))); return;
        case "seq": for (const x of call.args) {
          if (press.left <= 0) { if (!press.stopped) { press.stopped = true; warn("action", "too many actions in one press"); } return; }
          const v = ev(x); if (v && v.action) run(block, prog, v, label, press);
        } return;
      }
    } catch (e) { warn("action " + call.name, e); }
  }

  // ---------------------------------------------------------------- render
  const h = { ui, t, color, isReply, copy, warn, createEditor: (s) => ctx.CreateEditor(s) };
  // One renderer per block and program: its handlers keep both, whatever renders after it (two
  // programs with the same card id share one block). Kept beside the block, never on it.
  // It also keeps what its last build drew that changes by itself (`live`), for cardVersion.
  const renderers = new Map();
  // Saved/preview blocks are bounded by their own caches: their renderers go with the block.
  function releaseRenderer(r) {
    const hs = r && r.videoHandles;
    if (!hs) return;
    for (const id of hs.values()) { watched.delete(id); try { if (Video && typeof Video.Release === "function") Video.Release(id); } catch (e) { } }
    hs.clear();
  }
  function dropRenderers(block) {
    if (!block) return;
    for (const [k, r] of Array.from(renderers.entries())) if (r.h && r.h.block === block) { renderers.delete(k); releaseRenderer(r); }
  }
  function rendererFor(block, prog, flat) {
    const key = block.uid + "|" + (block.streaming ? "live" : prog.hash) + (flat ? "|flat" : "");
    let r = renderers.get(key);
    if (r) renderers.delete(key);
    else {
      r = { uid: ++uids, prog, gone: 0, liveNow: null, liveRev: 0, videoHandles: new Map(), live: { editors: [], images: [], videos: [] } };
      const own = r;
      const bh = Object.create(h);
      bh.block = block;
      bh.flat = flat;
      bh.run = (b, action, label) => run(block, own.prog, action, label);
      bh.reply = (b, text, choice, mode) => reply(block, own.prog, text, choice, mode);
      bh.undoAnswer = () => { block.answered = null; touch(block); queueSave(block); };
      bh.setVar = (name, v, from) => setVar(block, name, v, from);
      bh.valueOf = (name) => valueOf(block, name);
      bh.locked = () => isLocked(block, own.prog);
      bh.readOnly = () => !!block.readOnly;
      bh.secret = (name) => markSecret(block, name);
      bh.changed = () => { touch(block); queueSave(block); };
      bh.local = (path, k) => { const o = block.localState[path]; return o ? o[k] : undefined; };
      bh.setLocal = (path, k, v) => {
        const o = block.localState[path];
        if (o && o[k] === v) return;
        block.localState[path] = Object.assign({}, o || {}, { [k]: v });
        touch(block); queueSave(block);
      };
      bh.svg = (svg) => { const id = svgImage(svg, own); if (id) own.live.images.push(id); return id; };
      bh.sawEditor = (ed) => { own.live.editors.push(ed); };
      bh.sawImage = (src) => { try { if (Images) own.live.images.push(Images.Load(src)); } catch (e) { } };
      bh.sawVideo = (src, handle) => { own.live.videos.push({ src, handle: handle === undefined ? null : handle }); };
      bh.videoOpen = (src, options) => {
        if (!Video || typeof Video.Open !== "function") return null;
        if (own.videoHandles.has(src)) return own.videoHandles.get(src);
        let id = null;
        try { id = Video.Open(src, options || {}); } catch (e) { warn("video", e); }
        if (id === null || id === undefined) return null;
        own.videoHandles.set(src, id);
        return id;
      };
      bh.videoState = (handle) => { try { return Video && typeof Video.State === "function" ? Video.State(handle) : null; } catch (e) { return null; } };
      bh.videoHover = watchVideo;
      bh.videoControl = (handle, action, value) => {
        try {
          if (!Video) return;
          if (action === "play" && typeof Video.Play === "function") { Video.Play(handle); ensureVideoTicker(); }
          else if (action === "pause" && typeof Video.Pause === "function") Video.Pause(handle);
          else if (action === "seek" && typeof Video.Seek === "function") Video.Seek(handle, Number(value) || 0);
          else if (action === "muted" && typeof Video.SetMuted === "function") Video.SetMuted(handle, !!value);
          else if (action === "loop" && typeof Video.SetLoop === "function") Video.SetLoop(handle, !!value);
          else if (action === "volume" && typeof Video.SetVolume === "function") Video.SetVolume(handle, Number(value) || 0);
        } catch (e) { warn("video " + action, e); }
      };
      r.R = Components.create(bh);
      r.h = bh;
    }
    renderers.set(key, r);
    r.prog = prog;
    r.h.streaming = block.streaming;
    r.h.motion = motion;
    return r;
  }
  const C_TOP = new Set(Object.keys(Components.create(h).C));

  function memo(view, key, version, make) {
    try { if (view && typeof view.Memo === "function") return view.Memo(key, version, make); } catch (e) { warn("memo", e); }
    return make();
  }
  // What every card draws with: mode, photo, chosen styles, theme, motion and language.
  function look() {
    let locale = "";
    try { if (App) locale = App.Locale(); } catch (e) { }
    return [isDark() ? 1 : 0, overPhoto() ? 1 : 0, styleVersion(), themeVersion, motion ? 1 : 0, locale].join(":");
  }
  // What a native node inside a memo shows by itself: a field's text, caret and focus, an image that
  // lands or fails, a video that can't play. Read outside the memo, so the host redraws with them.
  function liveVersion(live) {
    const out = [];
    for (const ed of live.editors) { try { out.push(ed.Version()); } catch (e) { } }
    for (const id of live.images) { try { out.push(Images.State(id).status); } catch (e) { } }
    for (const v of live.videos) {
      if (v && v.handle !== null && v.handle !== undefined && Video && typeof Video.State === "function") {
        try {
          const st = Video.State(v.handle) || {};
          out.push([st.status || "", st.playing ? 1 : 0, st.muted ? 1 : 0, st.loop ? 1 : 0,
            Math.round((Number(st.time) || 0) * 10), Math.round((Number(st.duration) || 0) * 10),
            st.width || 0, st.height || 0, st.error || ""].join("~"));
        } catch (e) { }
      } else if (v && v.src) { try { out.push(Images.VideoFailed(v.src) ? 1 : 0); } catch (e) { } }
    }
    return out.join(",");
  }
  // A card, built again only when something it draws with changed. `flat`: inside a dialog, which is
  // the card's surface, without the actions row.
  function card(view, key, block, prog, flat) {
    const r = rendererFor(block, prog, flat);
    const pinned = !flat && isPinned(block, prog);
    const now = liveVersion(r.live);
    if (r.liveNow !== null && now !== r.liveNow) { r.liveNow = now; r.liveRev++; }
    const version = [look(), r.uid, prog.hash, block.rev, block.streaming ? 1 : 0, pinned ? 1 : 0, r.gone,
      prog.sharedNames.length ? sharedApiFor(block).box.rev : 0, r.liveRev].join("|");
    const node = memo(view, key, version, () => {
      r.live = { editors: [], images: [], videos: [] };
      try { const node = build(block, prog, r); return node && !flat && !block.streaming ? withCardActions(block, prog, node, pinned) : node; }
      catch (e) { warn("render", e); return null; }
    });
    // The first build says what to watch: read it now, so its images landing asks for a redraw.
    if (r.liveNow === null) r.liveNow = liveVersion(r.live);
    return node;
  }

  // Shown while the fence streams and nothing renders yet: the card's outline with a shimmer.
  function skeleton() {
    return ui.frame({ key: "betterui.sk", w: "full", maxW: 760, gap: 12, enter: motion ? "fade" : "none" }, [
      ui.row({ key: "betterui.sk.h", gap: 10, align: "center" }, [
        ui.box({ key: "betterui.sk.i", w: 30, h: 30, radius: 9, fill: Palette.P.track, loop: motion ? "blink:1.4:0.45" : undefined }),
        ui.shimmer(t("building"), { size: 13, color: "text-weak" }),
      ]),
      ui.box({ key: "betterui.sk.a", w: "full", h: 10, radius: 5, fill: Palette.P.track, loop: motion ? "blink:1.4:0.45" : undefined }),
      ui.box({ key: "betterui.sk.b", w: 220, h: 10, radius: 5, fill: Palette.P.track, loop: motion ? "blink:1.4:0.45" : undefined }),
    ]);
  }

  // Minimal Pond's theme is on: its shader shows a photo through the window (see overPhotoOf in palette.js).
  function overPhoto() { try { const c = Theme && typeof Theme.Current === "function" ? Theme.Current() : null; return String((c && c.id) || "").indexOf("minimal-pond:") === 0; } catch (e) { return false; } }
  function isDark() { try { return Theme ? Theme.IsDark() !== false : true; } catch (e) { return true; } }
  function useStyleOf(sid, name) {
    const dark = isDark();
    Palette.useStyle(dark, known(name, dark) ? name : styleFor(sid, dark), dark && overPhoto());
  }
  // The component a program draws: `root`, else the first card-like value, else the first component.
  function rootOf(env) {
    if (env.root && env.root.comp) return env.root;
    const all = Object.keys(env).map((name) => env[name]).filter((v) => v && v.comp);
    return all.find((v) => v.comp === "Surface" || v.comp === "Card") || all.find((v) => C_TOP.has(v.comp)) || null;
  }
  function build(block, prog, r) {
    useStyleOf(block.sessionId, block.savedTheme);
    const out = L.evaluateProgram(prog.stmts, block, sharedApiFor(block));
    if ((out.over || prog.tooBig) && !prog.warned) { prog.warned = true; warn("program", "too large, part of it is left out"); }
    let root = rootOf(out.env);
    // A bare component (not a card) gets a card around it, so every surface looks the same.
    if (root && root.comp !== "Surface" && root.comp !== "Card") root = { comp: "Surface", args: [[root]] };
    const node = root ? r.R.draw(root, "g") : null;
    if (block.streaming) return node || skeleton();
    if (!node && (out.over || prog.tooBig)) return ui.text(t("tooBig"), { size: 12, color: "text-weak", wrap: true });
    const gap = prog.broken.length || (!node && prog.stmts.length) ? missing(block, prog, !!node) : null;
    return node && gap ? ui.col({ key: "betterui.whole", gap: 12, w: "full" }, [node, gap]) : node || gap;
  }
  // A part of the program could not be read: say so, with the line, and offer to ask for it again.
  function missing(block, prog, some) {
    const bad = prog.broken[0], ask = !block.readOnly && !isRetired(block, prog) && block.sessionId;
    const asked = !!prog.hash && block.fixAsked === prog.hash; // a corrected card with the same id can be asked again
    return ui.col({ key: "betterui.gap", w: "full", gap: 6, pl: 12, py: 2, borderSides: [0, 0, 0, 3], border: Palette.P.warning }, [
      ui.text(t(some ? "partMissing" : "cardMissing"), { key: "betterui.gap.t", size: 12.5, weight: "medium", color: "text-base", wrap: true }),
      bad ? ui.text(t("lineN", { n: bad.line }) + ": " + bad.text, { key: "betterui.gap.l", size: 11.5, color: "text-weak", mono: true, truncate: true, noWrap: true }) : null,
      ask ? ui.row({ key: "betterui.gap.r" }, [ui.button({ key: "betterui.gap.fix", text: t(asked ? "fixAsked" : "askFix"), variant: "secondary", size: "small", disabled: asked, onPress: () => {
        if (block.fixAsked === prog.hash || !prog.hash) return;
        block.fixAsked = prog.hash; touch(block);
        sendPrompt(block, t(bad ? "fixPrompt" : "fixPromptNoRoot", bad ? { n: bad.line, text: bad.text } : {})).then((ok) => { if (ok) return; if (block.fixAsked === prog.hash) block.fixAsked = null; touch(block); say(false, t("sendFailed")); });
      } })]) : null,
    ].filter(Boolean));
  }

  // ---------------------------------------------------------- card actions, saved cards, dialogs
  // Additive layer over the card render above: a discreet row under the card (expand / pin /
  // copy program), the same card opened in a large native dialog, and a global "saved" store
  // (plugin.toml) whose snapshots feed the "Saved" panel. Nothing here changes the card itself:
  // the catalog render, its state and its themes are untouched.
  const MAX_PINNED = 60;
  const pinnedStore = storeValue("saved", { items: [] });
  let expandedKey = null;
  let expandedSavedId = null;
  let panelSessionId = null;
  let savedSearchEd = null;
  let importEd = null;
  const savedBlockCache = new Map();
  const previewBlockCache = new Map();
  try { if (pinnedStore && pinnedStore.Changed) pinnedStore.Changed.Connect(() => bump()); } catch (e) { }

  function programText(code) {
    const c = String(code || "").trim();
    return c ? "<!--betterui\n" + c + "\n-->" : "";
  }
  function unwrapProgram(text) {
    const s = String(text || "").trim();
    if (!s) return "";
    let m = /<!--\s*betterui\b/i.exec(s);
    if (m) { const from = m.index + m[0].length, end = L.closeOf(s, from); if (end >= 0) return s.slice(from, end).replace(/^\s*\n/, "").trim(); }
    m = /\x60{3}[^\n]*\n([\s\S]*?)\x60{3}/.exec(s);
    if (m) return m[1].trim();
    return s;
  }
  function clonePlain(v) { try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; } }
  function cleanSnapshot(s, at) {
    return {
      id: String(s.id || ""), title: String(s.title || ""), kind: String(s.kind || "Card"), code: String(s.code || ""),
      vars: s.vars && typeof s.vars === "object" ? clonePlain(s.vars) : {}, theme: s.theme || null,
      sessionId: s.sessionId || null, createdAt: s.createdAt || at, sourceBlockId: s.sourceBlockId || null,
    };
  }
  // The saved cards, read again only when the store changes. `keys` answers "is this one pinned?"
  // for every card on screen. Without a store they last as long as the window.
  let shelf = { version: null, items: [], keys: new Set() };
  function setShelf(version, items) { shelf = { version, items, keys: new Set(items.map((s) => dedupeKeyOf(s.sessionId, s.sourceBlockId, fnv(s.code)))) }; }
  function savedVersion() { try { return pinnedStore ? pinnedStore.Version() : shelf.version; } catch (e) { return shelf.version; } }
  function savedShelf() {
    const version = savedVersion();
    if (!pinnedStore || shelf.version === version) return shelf;
    try {
      const v = pinnedStore.Get();
      const list = v && Array.isArray(v.items) ? v.items : (Array.isArray(v) ? v : []);
      setShelf(version, list.filter((s) => s && typeof s.code === "string" && s.code.trim()).map((s) => cleanSnapshot(s, 0)));
    } catch (e) { warn("saved cards", e); }
    return shelf;
  }
  function persistSavedCards(items) {
    const clean = items.filter((s) => s && String(s.code || "").trim()).map((s) => cleanSnapshot(s, Date.now())).slice(0, MAX_PINNED);
    if (!pinnedStore) { setShelf((shelf.version || 0) + 1, clean); bump(); return; }
    try { pinnedStore.Set({ items: clean }); } catch (e) { warn("saved cards", e); }
  }
  function dedupeKeyOf(sid, source, fp) { return String(sid || "") + "|" + String(source || "") + "|" + fp; }
  function indexOfSaved(items, key) { return items.findIndex((s) => dedupeKeyOf(s.sessionId, s.sourceBlockId, fnv(s.code)) === key); }
  function snapshotVars(block) {
    const vars = publicVars(block.vars, block.secrets);
    for (const k of Object.keys(vars)) if (k[0] === "@") delete vars[k];
    return clonePlain(vars);
  }
  // A stand-alone block for a saved snapshot or an import preview: same fields build() and the
  // components read, but never registered in `blocks`, so opening it cannot move a live card.
  // Read-only: every control is disabled and nothing in it can answer, write or reopen it.
  function transientBlock(code, sessionId, key, vars, readOnly, themeName) {
    const b = newBlock(key, key, sessionId || null);
    b.vars = Object.assign({}, vars || {});
    b.code = code;
    b.transient = true;
    b.readOnly = readOnly;
    b.savedTheme = themeName || null;
    b.sharedBox = newBox(null);
    return b;
  }
  // Static title/theme (literal Card/Surface args) plus a probe evaluation for the kind and to
  // tell a renderable program from text that merely looks like one. Worked out once per program.
  // Never throws.
  function programInfo(prog, sessionId) {
    if (!prog.info) {
      let title = null, themeName = null;
      for (const s of prog.stmts) L.walkAst(s.ast, (n) => {
        if (n.k !== "call" || (n.name !== "Card" && n.name !== "Surface")) return;
        if (title === null && n.args[0] && n.args[0].k === "lit" && n.args[0].v !== null && n.args[0].v !== undefined && String(n.args[0].v) !== "") title = String(n.args[0].v);
        if (themeName === null) for (const a of n.args) {
          if (a && a.k === "map") for (const e of a.entries)
            if (e.key === "theme" && e.value && e.value.k === "lit" && e.value.v) themeName = String(e.value.v);
        }
      });
      let kind = "Card", ok = false;
      try {
        const probe = transientBlock(prog.code, sessionId, "betterui.probe", {}, false);
        const root = rootOf(L.evaluateProgram(prog.stmts, probe, sharedApiFor(probe)).env);
        if (root) { ok = true; kind = root.comp; if (title === null && typeof root.args[0] === "string" && root.args[0]) title = root.args[0]; }
      } catch (e) { }
      prog.info = { ok, title, kind, theme: themeName ? themeName.trim().toLowerCase().replace(/_/g, "-") : null };
    }
    const i = prog.info;
    return { ok: i.ok, title: i.title || t("savedUntitled"), kind: i.kind, theme: i.theme || styleFor(sessionId, isDark()) };
  }
  function snapshotFor(block, prog) {
    const info = programInfo(prog, block.sessionId);
    return {
      id: "sv-" + fnv(block.key + prog.code) + "-" + Date.now().toString(36),
      title: info.title, kind: info.kind, code: prog.code, vars: snapshotVars(block),
      theme: info.theme, sessionId: block.sessionId || null, createdAt: Date.now(), sourceBlockId: block.key,
    };
  }
  function isPinned(block, prog) { return savedShelf().keys.has(dedupeKeyOf(block.sessionId, block.key, prog.fp)); }
  function addSavedSnapshot(snap) {
    const items = savedShelf().items.slice();
    const at = indexOfSaved(items, dedupeKeyOf(snap.sessionId, snap.sourceBlockId, fnv(snap.code)));
    if (at >= 0) { snap.id = items[at].id || snap.id; snap.createdAt = items[at].createdAt || snap.createdAt; items[at] = snap; }
    else if (items.length >= MAX_PINNED) { say(false, t("savedFull", { n: MAX_PINNED })); return false; } // never drops an older one
    else items.unshift(snap);
    persistSavedCards(items);
    return true;
  }
  function togglePin(block, prog) {
    const items = savedShelf().items.slice();
    const at = indexOfSaved(items, dedupeKeyOf(block.sessionId, block.key, prog.fp));
    try {
      if (at >= 0) { items.splice(at, 1); persistSavedCards(items); if (Toast) Toast.Success(t("unpinned")); }
      else if (addSavedSnapshot(snapshotFor(block, prog)) && Toast) Toast.Success(t("pinned"));
    } catch (e) { warn("pin", e); }
  }
  // A saved drawing is a snapshot like a card's, of kind "Board". It opens on the board of the chat in front.
  const boardSnapKey = (sid, code) => dedupeKeyOf(sid, "board", fnv(String(code)));
  function toggleBoardPin(sid, code) {
    const items = savedShelf().items.slice(), at = indexOfSaved(items, boardSnapKey(sid, code));
    try {
      if (at >= 0) { items.splice(at, 1); persistSavedCards(items); if (Toast) Toast.Success(t("unpinned")); return; }
      const title = /^\s*title[ \t]+(.+)$/m.exec(code);
      const kept = addSavedSnapshot({ id: "sv-" + fnv(sid + code) + "-" + Date.now().toString(36), title: title ? title[1].trim() : "", kind: "Board", code: String(code), vars: {}, theme: null, sessionId: sid, createdAt: Date.now(), sourceBlockId: "board" });
      if (kept && Toast) Toast.Success(t("pinned"));
    } catch (e) { warn("save drawing", e); }
  }
  function openSaved(s) {
    if (s.kind !== "Board" || s.sourceBlockId !== "board") { openSavedCard(s.id); return; }
    const sid = board.chat() || panelSessionId;
    if (!sid || !board.able()) { try { if (Toast) Toast.Error(t(sid ? "unavailable" : "boardNoChat")); } catch (e) { } return; }
    board.show(sid, s.code);
  }
  function savedById(id) { return savedShelf().items.find((s) => s.id === id) || null; }
  function removeSavedCard(id) {
    persistSavedCards(savedShelf().items.filter((s) => s.id !== id));
    try { if (Toast) Toast.Success(t("deleted")); } catch (e) { }
  }
  function savedBlockFor(snap) {
    let b = savedBlockCache.get(snap.id);
    if (!b || b.code !== snap.code) {
      if (b) { dropRenderers(b); forgetProgram(b.code); }
      b = transientBlock(snap.code, snap.sessionId, "betterui.savedblk." + snap.id, snap.vars, true, snap.theme);
      savedBlockCache.set(snap.id, b);
      while (savedBlockCache.size > 20) { const k = savedBlockCache.keys().next().value; const old = savedBlockCache.get(k); dropRenderers(old); savedBlockCache.delete(k); forgetProgram(old && old.code); }
    }
    return b;
  }
  function previewBlockFor(code, sessionId) {
    const key = "betterui.preview." + fnv(code);
    let b = previewBlockCache.get(key);
    if (!b || b.code !== code) {
      if (b) { dropRenderers(b); forgetProgram(b.code); }
      b = transientBlock(code, sessionId, key, {}, true);
      previewBlockCache.set(key, b);
      while (previewBlockCache.size > 4) { const k = previewBlockCache.keys().next().value; const old = previewBlockCache.get(k); dropRenderers(old); previewBlockCache.delete(k); forgetProgram(old && old.code); }
    }
    return b;
  }
  function openSavedPanel() {
    try { if (Layout && typeof Layout.OpenPanel === "function") { Layout.OpenPanel("saved"); return; } } catch (e) { warn("panel", e); }
    try { if (Toast) Toast.Error(t("unavailable")); } catch (e) { }
  }
  // The host hands a dialog render DialogProps { data } (what Dialog:Open passed); older
  // shapes may pass the data flat. Accept both, with the closure fallbacks below as last resort.
  function dialogData(props) { return (props && props.data && typeof props.data === "object") ? props.data : (props || {}); }
  function closeDialog() { try { if (DialogSvc && typeof DialogSvc.Close === "function") DialogSvc.Close(); } catch (e) { } }
  function openDialog(id, props) {
    try { if (DialogSvc && typeof DialogSvc.Open === "function") { DialogSvc.Open(id, props || {}); return true; } } catch (e) { warn("dialog", e); }
    try { if (Toast) Toast.Error(t("unavailable")); } catch (e) { }
    return false;
  }
  function expandBlock(block, prog) { expandedKey = block.key; expandedSavedId = null; openDialog("expand", { key: block.key, code: prog.code }); }
  function openSavedCard(id) { expandedSavedId = id; expandedKey = null; openDialog("expand", { savedId: id }); }
  function openImportDialog(sessionId) { if (sessionId) panelSessionId = sessionId; openDialog("import", { sessionId: panelSessionId || null }); }
  function withCardActions(block, prog, node, pinned) {
    const closed = isRetired(block, prog) && !block.answered;
    const k = block.id;
    const left = closed
      ? ui.row({ key: "betterui.act.closed." + k, gap: 5, align: "center", help: t("cardClosedTip") }, [
          ui.icon("lock", { size: 12, color: "icon-weak" }),
          ui.text(t("cardClosed"), { size: 11, color: "text-weaker", noWrap: true }),
        ])
      : null;
    const right = ui.row({ key: "betterui.act.r." + k, gap: 6, align: "center" }, [
      ui.iconButton({ key: "betterui.act.expand." + k, icon: "expand", label: t("expand"), help: t("expand"), variant: "ghost-muted", size: "small", onPress: () => expandBlock(block, prog) }),
      ui.iconButton({ key: "betterui.act.pin." + k, icon: pinned ? "check" : "archive", label: t(pinned ? "unpin" : "pin"), help: t(pinned ? "unpin" : "pin"), variant: "ghost-muted", size: "small", pressed: pinned, onPress: () => togglePin(block, prog) }),
      ui.iconButton({ key: "betterui.act.text." + k, icon: "copy", label: t("copyCard"), help: t("copyCard"), variant: "ghost-muted", size: "small", onPress: () => { copyCard(block, prog); } }),
      ui.iconButton({ key: "betterui.act.copy." + k, icon: "code", label: t("copyProgram"), help: t("copyProgram"), variant: "ghost-muted", size: "small", onPress: () => { copyProgram(prog.code); } }),
    ]);
    const row = ui.row({ key: "betterui.act." + k, gap: 6, align: "center", w: "full", justify: left ? "between" : "end" }, [left, right].filter(Boolean));
    return ui.col({ key: "betterui.wrap." + k, gap: 8, w: "full" }, [node, row]);
  }
  // Reading its text in a render is enough for the host to redraw that surface as it changes. The
  // host keeps a plugin's n-th editor, text included, when the plugin loads again.
  function blankEditor() {
    const ed = ctx.CreateEditor("");
    try { if (ed.Text() !== "") ed.SetText(""); } catch (e) { }
    return ed;
  }
  function savedSearchEditor() {
    if (!savedSearchEd) { savedSearchEd = blankEditor(); }
    return savedSearchEd;
  }
  function importEditor() {
    if (!importEd) { importEd = blankEditor(); }
    return importEd;
  }
  // The expand dialog: the very same block (same render and state) for a live card, or the
  // read-only snapshot block for a saved one. Drawn flat: without its own surface or actions row.
  function renderExpandedDialog(view, props) {
    props = props || {};
    try { changed.Version(); } catch (e) { }
    let block = null, snap = null, prog = null;
    const data = dialogData(props);
    const savedId = data.savedId || expandedSavedId;
    if (savedId) { snap = savedById(savedId); if (snap) block = savedBlockFor(snap); }
    if (!block) block = blocks.get(data.key || expandedKey) || null;
    if (!block) return ui.col({ key: "betterui.expand.empty", gap: 8, w: "full", pad: 18 }, [ui.text(t("noResults"), { size: 13, color: "text-weak" })]);
    prog = programFor(!snap && data.code ? String(data.code) : block.code);
    const node = card(view, "betterui.expand.card", block, prog, true);
    const title = snap ? snap.title : programInfo(prog, block.sessionId).title;
    // The dialog is the card's surface here (h.flat leaves out the card's own), so it pads the
    // content like a card does (18pt).
    // The body scrolls on its own (maxH) and always keeps 18pt below the last element, so a tall
    // card (chips, tables) is never cut off or flush against the dialog's bottom edge.
    const wrap = { key: "betterui.expand", gap: 10, w: "full", minW: 0, maxH: 600, scrollY: true, pad: 18 };
    const head = { key: "betterui.expand.head", gap: 8, align: "center", w: "full" };
    // A long card scrolls inside the dialog and the host's bar only shows on hover, so say so. The
    // height of a card is unknown here: guess from how much heavy content its program holds.
    const code = prog.code;
    const heavy = (code.match(/\b(?:[A-Za-z]*Chart|Heatmap|DataTable|Table|Gallery|Carousel|Video|Kanban|Timeline|Steps|Wizard|Form|Weather|ProductCard)\(/g) || []).length;
    const tall = heavy >= 3 || code.split("\n").length >= 14;
    return ui.col(wrap, [
      ui.row(head, [
        ui.text(title, { key: "betterui.expand.title", size: 14, weight: "semibold", color: "text-strong", truncate: true, noWrap: true, grow: 1, shrink: true }),
        tall ? ui.text("↓ " + t("scrollHint"), { key: "betterui.expand.hint", size: 11, color: "text-weaker", noWrap: true }) : null,
        ui.button({ key: "betterui.expand.close", text: t("close"), variant: "ghost-muted", size: "small", onPress: () => closeDialog() }),
      ]),
      node,
    ].filter(Boolean));
  }
  // The "Saved" panel: searchable list of pinned snapshots, each openable (read-only), copyable
  // and deletable, plus the way in to importing a program.
  function renderSavedPanel(view, props) {
    props = props || {};
    try { changed.Version(); } catch (e) { }
    if (props.sessionId) panelSessionId = props.sessionId;
    const ed = savedSearchEditor();
    let q = "";
    try { q = String(ed.Text() || "").trim().toLowerCase(); } catch (e) { }
    const list = memo(view, "betterui.saved.list", [look(), savedVersion(), q].join("|"), () => savedList(q));
    return ui.col({ key: "betterui.saved", gap: 12, w: "full", pad: 12 }, [
      ui.text(t("savedTitle"), { key: "betterui.saved.title", size: 16, weight: "semibold", color: "text-strong" }),
      ui.text(t("savedDesc"), { key: "betterui.saved.desc", size: 12, color: "text-weak", wrap: true }),
      ui.field({ key: "betterui.saved.search", editor: ed, placeholder: t("search"), icon: "magnifying-glass", w: "full" }),
      ui.row({ key: "betterui.saved.tools", gap: 8, align: "center", w: "full", justify: "end" }, [
        ui.button({ key: "betterui.saved.import", text: t("importTitle"), variant: "ghost-muted", size: "small", onPress: () => openImportDialog(panelSessionId) }),
      ]),
      list,
    ]);
  }
  function savedList(q) {
    useStyleOf(null);
    const items = savedShelf().items.filter((s) => !q || (s.title + " " + s.kind + " " + s.code).toLowerCase().indexOf(q) >= 0);
    const kids = [];
    if (!items.length) kids.push(ui.text(t("savedEmpty"), { key: "betterui.saved.empty", size: 12, color: "text-weak", wrap: true }));
    for (const s of items) {
      const drawing = s.kind === "Board" && s.sourceBlockId === "board";
      let meta = drawing ? t("boardKind") : s.kind;
      try { if (s.createdAt) meta += " · " + new Date(s.createdAt).toLocaleDateString(); } catch (e) { }
      kids.push(ui.frame({ key: "betterui.saved.row." + s.id, w: "full", direction: "col", pad: 10, radius: 12, border: Palette.P.line }, [
        ui.row({ key: "betterui.saved.rowin." + s.id, gap: 4, align: "center", w: "full" }, [
          ui.col({ key: "betterui.saved.txt." + s.id, gap: 1, grow: 1, shrink: true, minW: 0 }, [
            ui.text(s.title || t("savedUntitled"), { key: "betterui.saved.t." + s.id, size: 13, weight: "medium", color: "text-strong", truncate: true, noWrap: true }),
            ui.text(meta, { key: "betterui.saved.m." + s.id, size: 11, color: "text-weak", noWrap: true }),
          ]),
          ui.button({ key: "betterui.saved.open." + s.id, text: t("open"), variant: "ghost-muted", size: "small", onPress: () => openSaved(s) }),
          ui.iconButton({ key: "betterui.saved.copy." + s.id, icon: "copy", label: t("copyProgram"), help: t("copyProgram"), variant: "ghost-muted", size: "small", onPress: () => { if (drawing) copy("<!--pizarra\n" + s.code + "\n-->", true); else copyProgram(s.code); } }),
          ui.iconButton({ key: "betterui.saved.del." + s.id, icon: "trash", label: t("delete"), help: t("delete"), variant: "ghost-muted", size: "small", onPress: () => removeSavedCard(s.id) }),
        ]),
      ]));
    }
    return ui.col({ key: "betterui.saved.list", gap: 12, w: "full" }, kids);
  }
  // Import: paste a program (comment, ui fence or raw code), preview it locked, save it.
  function renderImportDialog(view, props) {
    props = props || {};
    try { changed.Version(); } catch (e) { }
    const idata = dialogData(props);
    if (idata.sessionId) panelSessionId = idata.sessionId;
    const ed = importEditor();
    let raw = "";
    try { raw = String(ed.Text() || ""); } catch (e) { }
    const code = unwrapProgram(raw);
    const prog = code ? programFor(code) : null;
    const info = prog ? programInfo(prog, panelSessionId || null) : null;
    const valid = !!(info && info.ok);
    const kids = [
      ui.text(t("importTitle"), { key: "betterui.import.title", size: 16, weight: "semibold", color: "text-strong" }),
      ui.text(t("importDesc"), { key: "betterui.import.desc", size: 12, color: "text-weak", wrap: true }),
      ui.field({ key: "betterui.import.field", editor: ed, placeholder: t("importTitle"), multiline: true, minH: 120, w: "full" }),
    ];
    if (code && !valid) kids.push(ui.text(t("importInvalid"), { key: "betterui.import.err", size: 12, color: "text-weak", wrap: true }));
    if (valid) {
      const node = card(view, "betterui.import.card", previewBlockFor(code, panelSessionId || null), prog, true);
      kids.push(ui.text(t("preview"), { key: "betterui.import.preview.t", size: 13, weight: "semibold", color: "text-strong" }));
      if (node) kids.push(node);
    }
    kids.push(ui.row({ key: "betterui.import.tools", gap: 8, align: "center", w: "full", justify: "end" }, [
      ui.button({ key: "betterui.import.close", text: t("close"), variant: "ghost-muted", size: "small", onPress: () => closeDialog() }),
      ui.button({
        key: "betterui.import.save", text: t("importSave"), variant: "ghost-muted", size: "small", disabled: valid ? undefined : true,
        onPress: () => {
          if (!valid) return;
          if (!addSavedSnapshot({ id: "sv-" + fnv(code + (panelSessionId || "")) + "-" + Date.now().toString(36), title: info.title, kind: info.kind, code, vars: {}, theme: info.theme, sessionId: panelSessionId || null, createdAt: Date.now(), sourceBlockId: "import:" + fnv(code) })) return;
          try { if (Toast) Toast.Success(t("pinned")); } catch (e) { }
          closeDialog();
        },
      }),
    ]));
    return ui.col({ key: "betterui.import", gap: 12, w: "full", pad: 12 }, kids);
  }

  // BetterUI complements the built-in Rune UI: Rune UI owns static interface mockups in ```ui fences,
  // while BetterUI renders live data and interactive choices from <!--betterui … --> comments.
  // If a BetterUI program (with assignments) still arrives inside a ```ui fence and Rune UI is off,
  // it renders here; otherwise non-program ```ui blocks go straight to the host's own outline view.
  const LANGS = ["ui", "gptui", "genui", "gen-ui"];
  const claimed = new Set();
  // Below MAX_BLOCKS nothing is dropped on a session change: password values and answers are
  // never saved, so evicting cards under the cap would lose them on a round trip. Past the cap only
  // blocks of non-routed sessions go, oldest first, secret values last, down to MAX_BLOCKS; a
  // routed session with more cards of its own stays. Renderers and programs go with their blocks.
  function pruneDetached() {
    if (blocks.size <= MAX_BLOCKS) return;
    flushSaves();
    pruneExcess(activeSessionId());
  }
  try { if (Sessions && Sessions.RoutedChanged && typeof Sessions.RoutedChanged.Connect === "function") Sessions.RoutedChanged.Connect(() => pruneDetached()); } catch (e) { warn("routed", e); }
  try { if (ctx.Disposing && typeof ctx.Disposing.Connect === "function") ctx.Disposing.Connect(() => flushSaves()); } catch (e) { warn("disposing", e); }
  const ASSIGN = /^\s*[\$@]?[A-Za-z_][A-Za-z0-9_]*\s*=/m;
  function isProgram(props) {
    const lang = String(props.language || "").toLowerCase();
    if (lang && lang !== "ui") return true;
    return ASSIGN.test(String(props.code || ""));
  }
  function outline(props) {
    try { if (typeof ui.genUi === "function") return ui.genUi({ source: String(props.code || ""), streaming: !!props.streaming }); } catch (e) { warn("outline", e); }
    return null;
  }

  ctx.AddCodeBlock({
    id: "betterui",
    languages: LANGS,
    render(view, props) {
      props = props || {};
      if (!isProgram(props)) return outline(props);
      try { changed.Version(); } catch (e) { }
      const code = String(props.code || ""), streaming = !!props.streaming;
      if (props.sessionId) lastSessionId = String(props.sessionId);
      const prog = streaming ? readProgram(code, true) : programFor(code);
      const block = blockFor(props.sessionId || null, prog, streaming);
      if (!streaming) claimed.add(block.key);
      return card(view, "betterui", block, prog, false);
    },
  });
  ctx.AddCodeBlock(reactions.block);

  // ---------------------------------------------------------------- beside Rune UI
  // With the built-in Rune UI on, it owns every ```ui fence (the host hands a language to one
  // plugin only), so a program can't travel in a fence. It travels in a hidden comment instead,
  //   <!--betterui
  //   root = Card(…)
  //   -->
  // which the chat doesn't show, and the card draws under the reply in its message footer.
  // A space or a line end follows the word: `<!--betterui` in a sentence, or quoted inside JSON (`<!--betterui\n`), is a mention.
  const COMMENT = /<!--\s*betterui(?=\s)/gi;
  const FENCE = /^[ \t]*```+[ \t]*ui[ \t]*\n([\s\S]*?)\n[ \t]*```+[ \t]*$/gim;
  const NONE = [];

  // What each session's replies hold, newest message first: only the programs, not the text. It
  // starts with the newest page and takes older ones as a footer further up asks for them. A
  // finished turn keeps its answer (`turns`), so its footer reads nothing again.
  // Pages are small: a message can hold several megabytes of screenshots.
  const PAGE = 6, OLDER = 8, MAX_LOGS = 40;
  const readPage = Messages.reader(Server, { warn, textOf: Board.textOf });
  const logs = new Map();
  function logFor(sid) {
    let log = logs.get(sid);
    if (log) logs.delete(sid); else log = { list: [], next: null, seen: null, tries: 0, turns: new Map() };
    logs.set(sid, log);
    if (logs.size > MAX_LOGS) logs.delete(logs.keys().next().value);
    return log;
  }

  // A read that failed (the local server not up yet on a cold start) stays failed until it is asked
  // for under another version. Renders only note it. It is asked again, later each time, after the
  // plugin starts, the server connects or a turn ends.
  const failed = new Set();
  const RETRY = [1, 2, 4, 8, 16, 30, 30, 30];
  let watch = 0;
  function retryFailed() {
    if (!failed.size) return false;
    for (const sid of failed) logFor(sid).tries++;
    failed.clear();
    bump();
    return true;
  }
  function watchReads() {
    const mine = ++watch;
    const step = (n) => {
      if (n < RETRY.length) later(RETRY[n], () => { if (mine === watch && (retryFailed() || n < 3)) step(n + 1); });
    };
    step(0);
  }
  watchReads();
  try { if (Server && Server.Connected) Server.Connected.Connect((up) => { if (up === false) return; retryFailed(); watchReads(); }); } catch (e) { warn("connected", e); }
  try {
    if (Server && Server.OnEvent) Server.OnEvent("session.execution.").Connect((ev) => { if (!ev || ev.type !== "session.execution.started") watchReads(); });
  } catch (e) { warn("events", e); }

  // A prompt typed in the composer (not a card reply, which posts directly) retires the
  // session's old cards that nobody answered: they stay visible (charts, tables, forecasts are
  // still worth reading) but lock, so a late click can no longer send an answer. A card that can
  // answer stays closed after a restart too.
  try {
    if (Composer && Composer.Submitted) {
      Composer.Submitted.Connect((ev) => {
        const sid = ev && ev.sessionId ? String(ev.sessionId) : "";
        if (!sid) return;
        const done = new Set();
        const retire = (b, prog) => {
          if (!prog || done.has(b.uid + "|" + prog.hash)) return;
          done.add(b.uid + "|" + prog.hash);
          b.retired[prog.hash] = true;
          touch(b);
          if (prog.answers) queueSave(b);
        };
        const open = (b) => String(b.sessionId || "") === sid && !b.streaming && !b.answered;
        for (const r of renderers.values()) {
          const b = r.h.block;
          if (blocks.get(b.key) !== b || !open(b) || b.retired[r.prog.hash]) continue;
          retire(b, r.prog);
        }
        // A block whose renderer was evicted keeps its current program's card locked too.
        for (const b of blocks.values()) {
          if (!open(b) || !b.code) continue;
          const prog = programFor(b.code);
          if (!b.retired[prog.hash]) retire(b, prog);
        }
      });
    }
  } catch (e) { warn("composer", e); }

  // The messages an answer lists, as { id, kind, text } with the message's JSON: split by the host
  // off the UI thread, or from the decoded answer.
  function rowsOf(res) {
    if (res.items) return res.items;
    const json = res.json;
    if (!json) return null;
    const list = json.data && typeof json.data === "object" ? json.data : json;
    return Object.values(list).filter((m) => m && typeof m === "object").map((m) => {
      const info = m.info || {};
      return { id: m.id || info.id || "", kind: String(m.role || m.type || info.role || ""), text: JSON.stringify(m) };
    });
  }
  // A program in a ```ui fence that Rune UI owns (it shows it as code) gets its card here too.
  function programsIn(text) {
    const out = [];
    let m;
    COMMENT.lastIndex = 0;
    while ((m = COMMENT.exec(text))) {
      const from = COMMENT.lastIndex, end = L.closeOf(text, from);
      if (end < 0) break;
      const body = text.slice(from, end), code = body.replace(/^\s*\n/, "").trim();
      COMMENT.lastIndex = end + 3;
      // On one line it is a mention of the comment in a sentence, unless it can be read.
      if (code && (body.indexOf("\n") >= 0 || L.parseProgram(code).length)) out.push({ code, fence: false });
    }
    Board.OPEN.lastIndex = 0;
    while ((m = Board.OPEN.exec(text))) out.push({ code: m[1], board: true });
    FENCE.lastIndex = 0;
    while ((m = FENCE.exec(text))) { const code = m[1].replace(/\s+$/, ""); if (code && ASSIGN.test(code)) out.push({ code, fence: true }); }
    return out;
  }
  // Most messages have no card: only one that may is decoded.
  function entryOf(row) {
    // The host starts a turn at a user message or a shell command; a plugin's Chat.send can land as
    // a system notice.
    const starts = row.kind === "user" || row.kind === "system" || row.kind === "shell";
    const quoted = row.kind === "synthetic"; // the host's own note, which may quote another chat
    let programs = NONE, said, loose = null;
    if (row.kind === "user") { said = ""; if (row.text && row.text.length < Loose.SHORT) { try { said = Loose.asked(JSON.parse(row.text)); } catch (e) { warn("message", e); } } }
    else if (row.kind === "assistant" && Loose.MAYBE.test(row.text)) { try { loose = Loose.loose(Board.textOf(JSON.parse(row.text))); } catch (e) { warn("message", e); } }
    if (!starts && !quoted && /betterui|<!--pizarra|```+[ \t]*ui/i.test(row.text)) { try { programs = programsIn(Board.textOf(JSON.parse(row.text))); } catch (e) { warn("message", e); } }
    return { id: row.id, starts, notice: row.kind === "system", step: row.kind === "assistant", programs, said, loose };
  }
  // The newest page over what is known: the older messages stay when the two overlap.
  function takeNewest(log, res) {
    const rows = rowsOf(res);
    if (!rows || (res.generation !== undefined && log.seen === res.generation)) return;
    log.seen = res.generation;
    const page = rows.map(entryOf);
    const next = nextOf(res, rows, PAGE);
    const last = page.length ? log.list.findIndex((e) => e.id === page[page.length - 1].id) : -1;
    if (next && last >= 0) { log.list = page.concat(log.list.slice(last + 1)); return; }
    log.list = page;
    log.next = next;
  }
  function takeOlder(log, res) {
    const rows = rowsOf(res) || NONE;
    const known = new Set(log.list.map((e) => e.id));
    const more = rows.filter((row) => !known.has(row.id));
    log.list = log.list.concat(more.map(entryOf));
    log.next = more.length ? nextOf(res, rows, OLDER) : null;
  }
  function nextOf(res, rows, size) {
    const cursor = res.json && res.json.cursor;
    return rows.length >= size && cursor && cursor.next ? String(cursor.next) : null;
  }

  function readMessages(sid, log, query, version) {
    let res = null;
    try { res = readPage("/api/session/" + Server.EncodeUri(sid) + "/message?" + query, version + ":" + log.tries); } catch (e) { warn("messages", e); }
    if (res && res.status === "error") failed.add(sid);
    return res;
  }
  function readNewest(sid, log, session) { return readMessages(sid, log, "limit=" + PAGE + "&order=desc", session ? session.messagesVersion : 0); }
  function readOlder(sid, log, cursor) { return readMessages(sid, log, "limit=" + OLDER + "&cursor=" + Server.EncodeUri(cursor), "older"); }
  // The last messages for the board, newest first: a second page only when the first has no drawing.
  function recentRows(sid) {
    if (!Server || !sid) return null;
    let session = null;
    try { session = Sessions ? Sessions.Get(sid) : null; } catch (e) { }
    const log = logFor(sid), res = readNewest(sid, log, session);
    if (!res || res.status !== "ready") return null;
    const rows = rowsOf(res) || NONE, next = nextOf(res, rows, PAGE);
    if (!next || rows.some((row) => row.kind === "assistant" && row.text.indexOf("<!--pizarra") >= 0)) return rows;
    const older = readOlder(sid, log, next);
    return older && older.status === "ready" ? rows.concat(rowsOf(older) || NONE) : null;
  }

  // The programs of one reply: every message of the turn the footer is on.
  function programsOf(sid, props) {
    const mid = props.messageId;
    if (!Server || !sid || !mid) return NONE;
    const log = logFor(sid);
    const turn = mid + ":" + (props.steps || 0);
    if (log.turns.has(turn)) return log.turns.get(turn);
    let session = null;
    try { session = Sessions ? Sessions.Get(sid) : null; } catch (e) { }
    const newest = readNewest(sid, log, session);
    if (!newest) return NONE;
    takeNewest(log, newest); // after a failure too: the host keeps the last answer
    const find = () => log.list.findIndex((e) => e.id === mid);
    let at = find();
    while (at < 0 && log.next) {
      const older = readOlder(sid, log, log.next);
      if (!older || older.status !== "ready") return NONE;
      takeOlder(log, older);
      at = find();
    }
    // Rune draws one footer per turn, on its first assistant message; the program can be in any of
    // the turn's messages. The list is newest first: older ones up to the user's message, then newer.
    if (at < 0 || log.list[at].starts) return NONE;
    // Rune draws one footer per turn, but a system notice (an "instructions updated" or date
    // notice) splits the turn in Rune's transcript while this message list carries no notice
    // rows: Rune then anchors the footer on the first assistant message after the notice, not
    // on the turn's first assistant message here. Collect from the message Rune chose towards
    // newer messages (where the reply with the program sits) instead of dropping the card.

    // Other times the notice sits inside the turn (the first one of a chat, when the model loads a skill): Rune keeps
    // one footer, on the message before the notice. Its count of steps says that the turn goes on after it.
    let to = at, left = (Number(props.steps) || 0) - 1;
    for (; to > 0; to--) {
      const e = log.list[to - 1];
      if (e.starts && !(e.notice && left > 0)) break;
      if (e.step) left--;
    }
    const out = [];
    for (let i = at; i >= to; i--) for (const p of log.list[i].programs) out.push(p);
    // A reaction without its fence, when its number is the one that the user's message before it was given.
    const bare = log.list.slice(to, at + 1).find((e) => e.loose);
    if (bare) {
      const user = () => log.list.findIndex((e, i) => i > at && e.said !== undefined);
      let u = user();
      while (u < 0 && log.next) {
        const older = readOlder(sid, log, log.next);
        if (!older || older.status !== "ready") return out;
        takeOlder(log, older);
        u = user();
      }
      const words = u < 0 ? "" : log.list[u].said;
      if (words && Loose.given(sid, words, log.list.slice(u).filter((e) => e.said === words).length, bare.loose.n)) out.push({ code: bare.loose.code, reaction: true });
    }
    // Kept once nothing can add to it: an answer read before the turn ended may lack its last text.
    if (props.completed && newest.status === "ready" && (to > 0 || !(session && session.busy))) log.turns.set(turn, out);
    return out;
  }

  // A drawing that is not on the board now can be put there; the first press turns the board on.
  function boardButton(sid, mid, code, n) {
    board.version();
    const waiting = board.waiting(sid, code);
    if (!board.able() || (board.showing(sid, code) && !waiting)) return null;
    return ui.row({ key: "betterui.board.b." + mid + "." + n }, [ui.button({ key: "betterui.board.b." + mid + "." + n + ".p", text: t("boardShow"), icon: "pencil-line", variant: "secondary", size: "small", loading: waiting, disabled: waiting, onPress: () => board.show(sid, code) })]);
  }
  ctx.AddSlot && ctx.AddSlot({
    id: "betterui-footer",
    at: "session.message.footer",
    order: -10,
    render(view, props) {
      props = props || {};
      try { changed.Version(); } catch (e) { }
      const sid = props.sessionId || null;
      if (sid) lastSessionId = String(sid);
      const cards = [], seen = {};
      for (const p of programsOf(sid, props)) {
        if (p.reaction) { const r = reactions.bare(sid, p.code, "betterui.reaction." + props.messageId); if (r) cards.push(r); continue; }
        if (p.board) { const b = boardButton(sid, props.messageId, p.code, cards.length); if (b) cards.push(b); continue; }
        const prog = programFor(p.code);
        if (p.fence && claimed.has(keyFor(sid, prog))) continue;
        const block = blockFor(sid, prog, false);
        // The same program twice in a reply is the same card, drawn twice.
        const n = seen[block.id] = (seen[block.id] || 0) + 1;
        const key = "betterui.f." + props.messageId + "." + block.id + (n > 1 ? "#" + n : "");
        const node = card(view, key, block, prog, false);
        if (node) cards.push(ui.frame({ key, w: "full" }, [node]));
      }
      if (!cards.length) return null;
      return ui.frame({ key: "betterui.footer." + props.messageId, w: "full", gap: 12, pad: 0 }, cards);
    },
  });

  ctx.AddCodeBlockAction && ctx.AddCodeBlockAction({
    id: "betterui-reset", languages: LANGS, icon: "reset", title: t("reset"), order: 10,
    run(props) {
      if (!isProgram(props || {})) return;
      const prog = programFor(String(props.code || ""));
      const b = blockFor(props.sessionId || null, prog, false);
      try { L.evaluateProgram(prog.stmts, b, sharedApiFor(b)); } catch (e) { }
      resetCard(b, prog);
    },
  });

  // ---------------------------------------------------------------- style pickers
  // The BetterUI settings page: the user's style for each mode, as a select and a gallery.
  function styleSelect(dark) {
    const store = dark ? styleDark : styleLight;
    return ui.select({
      key: dark ? "betterui.style.dark" : "betterui.style.light",
      value: globalStyle(dark),
      options: Palette.stylesFor(dark).map((id) => ({ value: id, label: styleName(id) })),
      onChange: (event) => { try { if (store && known(event && event.value, dark)) store.Set(event.value); } catch (e) { warn("style", e); } },
    });
  }
  // A gallery tile: the style's own background, its accent and series, its name; a click picks it.
  function styleTile(id, dark, current) {
    const th = Palette.THEMES[id];
    const store = dark ? styleDark : styleLight;
    const picked = id === current;
    const ink = dark ? "#f2f2f2" : "#1d1d1f";
    const dots = [th.primary].concat(th.series.slice(1, 5)).map((c, i) => ui.box({ key: "betterui.tile." + id + ".d" + i, w: 12, h: 12, radius: 6, fill: c }));
    return ui.frame({
      key: "betterui.tile." + id, direction: "col", grow: 1, w: 0, gap: 10, pad: 12, radius: 12, fill: th.chartBg,
      border: picked ? th.primary : (dark ? "#ffffff1f" : "#0000001a"), borderWidth: picked ? 2 : 1,
      role: "button", focusable: true, label: styleName(id), pressScale: 0.98,
      onPress: () => { try { if (store) store.Set(id); } catch (e) { warn("style", e); } },
    }, [
      ui.row({ key: "betterui.tile." + id + ".top", gap: 6, align: "center", w: "full" }, [
        ui.row({ key: "betterui.tile." + id + ".dots", gap: 4, align: "center", grow: 1 }, dots),
        picked ? ui.icon("check", { size: 14, color: th.primaryInk }) : null,
      ].filter(Boolean)),
      ui.row({ key: "betterui.tile." + id + ".bar", gap: 4, w: "full" }, th.series.slice(0, 4).map((c, i) => ui.box({ key: "betterui.tile." + id + ".b" + i, h: 4, grow: 4 - i, radius: 2, fill: c }))),
      ui.text(styleName(id), { size: 12, weight: "medium", color: ink, truncate: true }),
    ]);
  }
  function styleGallery(dark) {
    const current = globalStyle(dark);
    const key = dark ? "betterui.gal.dark" : "betterui.gal.light", tiles = Palette.stylesFor(dark).map((id) => styleTile(id, dark, current));
    // Three to a row, as wide as the page; an empty place keeps the last row's tiles the same size.
    while (tiles.length % 3) tiles.push(ui.frame({ key: key + ".e" + tiles.length, grow: 1, w: 0, pad: 12 }, []));
    return ui.col({ key, w: "full", gap: 10 }, Array.from({ length: tiles.length / 3 }, (_, i) => ui.row({ key: key + "." + i, gap: 10, w: "full" }, tiles.slice(i * 3, i * 3 + 3))));
  }
  // Live mini-card preview in the Settings page so clicking a style tile gives immediate feedback.
  function styleLivePreview(dark) {
    const id = globalStyle(dark);
    const th = Palette.THEMES[id] || Palette.THEMES[dark ? "dark" : "light"];
    const ink = dark ? "#f2f2f2" : "#1d1d1f";
    const weak = dark ? "#b8b8be" : "#5f5f66";
    const bars = [38, 62, 50, 84, 72].map((pct, i) =>
      ui.box({ key: "betterui.prev.b" + i, grow: 1, h: Math.round(pct * 0.42), radius: 3, fill: i === 3 ? th.primary : th.series[i % th.series.length] })
    );
    return ui.frame({
      key: "betterui.preview", direction: "col", w: "full", gap: 12, pad: 16, radius: 14,
      fill: th.chartBg, border: dark ? "#ffffff1a" : "#00000014", borderWidth: 1,
    }, [
      ui.row({ key: "betterui.prev.head", gap: 10, align: "center", w: "full" }, [
        ui.icon("window-analytics", { size: 16, color: th.primaryInk }),
        ui.col({ key: "betterui.prev.hw", gap: 1, grow: 1, shrink: true }, [
          ui.text(t("stylePreviewSample"), { size: 13.5, weight: "semibold", color: ink, truncate: true }),
          ui.text(t("stylePreviewSub"), { size: 11.5, color: weak, truncate: true }),
        ]),
        ui.box({ key: "betterui.prev.badge", radius: 999, px: 8, h: 20, fill: th.successSoft, center: true }, [
          ui.text("+12.4%", { size: 11, weight: "medium", color: th.successInk, mono: true, noWrap: true }),
        ]),
      ]),
      ui.row({ key: "betterui.prev.mid", gap: 16, align: "end", w: "full" }, [
        ui.col({ key: "betterui.prev.kpi", gap: 2, shrink: true }, [
          ui.text("€48,210", { size: 24, weight: "semibold", color: ink, tabular: true, mono: true, noWrap: true }),
          ui.text(styleName(id), { size: 11, color: weak, noWrap: true }),
        ]),
        ui.row({ key: "betterui.prev.bars", gap: 5, align: "end", grow: 1, h: 38 }, bars),
      ]),
      ui.row({ key: "betterui.prev.foot", gap: 8, align: "center", w: "full", justify: "between" }, [
        ui.row({ key: "betterui.prev.dots", gap: 5, align: "center" }, th.series.slice(0, 5).map((c, i) => ui.box({ key: "betterui.prev.sd" + i, w: 8, h: 8, radius: 4, fill: c }))),
      ]),
    ]);
  }
  // The page's tabs, and the one that each search entry opens.
  const TAB_OF = { "betterui-style-dark": "cards", "betterui-style-light": "cards", "betterui-board": "board", "betterui-reactions": "reactions", "betterui-memes": "reactions" };
  const pageMoved = ctx.CreateSignal();
  let pageTab = "cards", pageDark = null, pageTarget;
  const goTo = (tab, dark) => { pageTab = tab; pageDark = dark; pageMoved.Fire(); };
  // The styles of one mode at a time; it starts with the mode the app is in.
  const shownDark = () => (!styleLight ? true : !styleDark ? false : pageDark === null ? isDark() : pageDark);
  const choice = (key, text, picked, onPress) => ui.button({ key, text, size: "small", variant: picked ? "primary" : "ghost", onPress });
  function cardsTab() {
    const dark = shownDark();
    return [
      ui.settingsList({}, [ui.settingsRow({ id: dark ? "betterui-style-dark" : "betterui-style-light", title: t(dark ? "styleDarkTitle" : "styleLightTitle"), description: t(dark ? "styleDarkDesc" : "styleLightDesc") },
        styleDark && styleLight ? ui.row({ key: "betterui.mode", gap: 4, align: "center" }, [
          choice("betterui.mode.dark", t("modeDark"), dark, () => goTo("cards", true)),
          choice("betterui.mode.light", t("modeLight"), !dark, () => goTo("cards", false)),
        ]) : null)]),
      styleLivePreview(dark),
      styleGallery(dark),
    ];
  }
  const boardTab = () => [ui.settingsList({}, [
    ui.settingsRow({ id: "betterui-board", title: t("boardTitle"), description: t("boardDesc") }, ui.switch({ key: "betterui.board.on", checked: board.isOn(), label: t("boardTitle"), onChange: (event) => board.turn(event.checked === true) })),
    board.isOn() ? ui.settingsRow({ id: "betterui-board-style", title: t("boardStyle"), description: t("boardStyleDesc") }, board.styleSelect()) : null,
    board.isOn() ? ui.settingsRow({ id: "betterui-board-pace", title: t("boardPace"), description: t("boardPaceDesc") }, board.paceRow()) : null,
  ].filter(Boolean))];
  const reactionsTab = () => [ui.settingsList({}, [
    ui.settingsRow({ id: "betterui-reactions", title: t("reactTitle"), description: t("reactDesc") }, ui.switch({ key: "betterui.react.on", checked: reactions.isOn(), label: t("reactTitle"), onChange: (event) => reactions.turn(event.checked === true) })),
    reactions.isOn() ? ui.settingsRow({ id: "betterui-react-emoji", title: t("reactEmoji"), description: t("reactEmojiDesc") }, reactions.emojiRow()) : null,
    reactions.isOn() ? ui.settingsRow({ id: "betterui-react-gif", title: t("reactGif"), description: t("reactGifDesc") }, reactions.gifRow()) : null,
    // A meme is one of the reactions, so its rows are here and only while those are on.
    ...(reactions.isOn() ? memes.rows() : []),
  ].filter(Boolean))];
  function renderStylePage() {
    const tabs = [["cards", t("tabCards"), cardsTab], ["board", t("boardTitle"), boardTab], ["reactions", t("reactTitle"), reactionsTab]].filter((x) => x[0] !== "board" || board.able());
    const open = tabs.find((x) => x[0] === pageTab) || tabs[0];
    return ui.col({ key: "betterui.page", w: "full", gap: 14 }, [
      ui.row({ key: "betterui.tabs", gap: 4, wrap: true, w: "full" }, tabs.map((x) => choice("betterui.tab." + x[0], x[1], x === open, () => goTo(x[0], pageDark)))),
      // A key of its own: the rows of one tab never turn into those of another.
      ui.col({ key: "betterui.body." + open[0], w: "full", gap: 14 }, open[2]()),
    ]);
  }
  function settingsPage(view, props) {
    // `target` is the entry search is revealing: its tab opens once, and the user can leave it.
    const target = props && props.target;
    if (target !== pageTarget) {
      pageTarget = target;
      if (TAB_OF[target]) { pageTab = TAB_OF[target]; if (pageTab === "cards") pageDark = target === "betterui-style-dark"; }
    }
    return memo(view, "betterui.page", [pageMoved.Version(), pageTab, pageDark, look(), board.version(), reactions.version(), memes.pageVersion()].join("|"), renderStylePage);
  }
  if (styleDark || styleLight) {
    try {
      if (typeof ctx.AddSettingsPage === "function") {
        ctx.AddSettingsPage({
          id: "betterui", title: "BetterUI", description: t("stylePageDesc"), icon: "appearance",
          entries: [
            { id: "betterui-style-dark", title: t("styleDarkTitle"), keywords: "betterui style theme colors dark estilo tema" },
            { id: "betterui-style-light", title: t("styleLightTitle"), keywords: "betterui style theme colors light estilo tema" },
            { id: "betterui-board", title: t("boardTitle"), keywords: "betterui board chalk drawing speed style blueprint notebook pizarra tiza dibujo velocidad estilo plano cuaderno escolar" },
            { id: "betterui-reactions", title: t("reactTitle"), keywords: "betterui reactions emoji gif animation chance reacciones probabilidad" },
            { id: "betterui-memes", title: t("memes"), keywords: "betterui memes gif giphy key clave" },
          ],
          render: settingsPage,
        });
      } else if (typeof ctx.AddSetting === "function") {
        ctx.AddSetting({ id: "betterui-style-dark", title: t("styleDarkTitle"), description: t("styleDarkDesc"), render: () => (styleDark ? styleSelect(true) : null) });
        ctx.AddSetting({ id: "betterui-style-light", title: t("styleLightTitle"), description: t("styleLightDesc"), render: () => (styleLight ? styleSelect(false) : null) });
      }
    } catch (e) { warn("settings", e); }
  }

  // ---------------------------------------------------------- saved panel, dialogs, commands
  try {
    if (typeof ctx.AddDialog === "function") {
      ctx.AddDialog({ id: "expand", title: t("expand"), size: "large", render: (view, props) => renderExpandedDialog(view, props) });
      ctx.AddDialog({ id: "import", title: t("importTitle"), size: "large", render: (view, props) => renderImportDialog(view, props) });
    }
  } catch (e) { warn("dialogs", e); }
  try {
    if (typeof ctx.AddPanel === "function") {
      ctx.AddPanel({
        id: "saved", title: t("savedPanelTitle"), description: t("savedDesc"), icon: "archive",
        launcher: false, order: 50, width: 460,
        mobile: { title: t("savedPanelTitle"), order: 50, kind: "drawer", icon: "archive" },
        tabTitle: () => t("savedPanelTitle"),
        render: (view, props) => renderSavedPanel(view, props),
      });
    }
  } catch (e) { warn("panel", e); }
  try {
    if (typeof ctx.AddCommand === "function") {
      ctx.AddCommand({ id: "saved", title: t("savedCommand"), description: t("savedDesc"), keywords: "betterui saved pin cards guardadas fijar", section: "general", run: () => openSavedPanel() });
      ctx.AddCommand({ id: "import", title: t("importCommand"), keywords: "betterui import program importar programa", section: "general", run: () => openImportDialog(panelSessionId) });
    }
  } catch (e) { warn("commands", e); }
  try {
    if (typeof ctx.AddMenuItem === "function") {
      ctx.AddMenuItem({
        menu: "session.panel", id: "saved", order: 50, title: t("savedPanelTitle"), icon: "archive",
        keybind: (ctx.id || "betterui") + ".saved",
        opened: () => { try { return !!(Layout && typeof Layout.PanelState === "function" && Layout.PanelState("saved") !== "closed"); } catch (e) { return false; } },
        run: () => openSavedPanel(),
      });
    }
  } catch (e) { warn("menu", e); }

});
