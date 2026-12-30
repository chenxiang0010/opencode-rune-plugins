// The board: the agent puts a drawing in a hidden <!--pizarra … --> comment, and it is drawn in chalk over the composer.
// The page (page.js, built from src/) lays it out and draws it. This file listens to the agent while it writes, so that
// the chalk is already moving before the answer is finished, and opens the board once there is something on it.
const ui = require("@opencode/ui");
const { retries } = require("../retry");
const MARK = "<!--pizarra", OPEN = /<!--pizarra[ \t]*\r?\n([\s\S]*?)\r?\n-->/g;
// The flat colour of each board, as in src/board.html and src/styles/.
const BOARD = { photo: "#201817", dark: "#191a1c", light: "#f9f8f4", escolar: "#1f3b30", plano: "#12345c", cuaderno: "#fbf7ec" };
const STYLES = ["auto", "escolar", "plano", "cuaderno"];
const LOW = 340, TALL = 500, NOW = 10;

// The words of one message, whatever shape the server gives it.
function textOf(m) {
  if (!m || typeof m !== "object") return "";
  const out = [];
  for (const f of ["content", "parts"]) { const l = m[f]; if (l && typeof l === "object") for (const p of Object.values(l)) if (p && p.type === "text" && typeof p.text === "string") out.push(p.text); }
  return out.length ? out.join("\n") : String(m.text || (typeof m.content === "string" ? m.content : "") || "");
}
// A drawing in words, for a screen reader: its title, what is in it and what goes where.
function spoken(script) {
  const names = {}, said = [];
  const clean = (s) => s.trim().replace(/\s*\|\s*/g, ", ");
  for (const raw of String(script || "").split(/\r?\n/)) {
    const line = raw.trim(), arrow = /^([\w-]+)\s*(?:-+>|~+>|<->)\s*([\w-]+)\s*(?::\s*(.*))?$/.exec(line);
    if (arrow) { said.push((names[arrow[1]] || arrow[1]) + " → " + (names[arrow[2]] || arrow[2]) + (arrow[3] ? ": " + clean(arrow[3]) : "")); continue; }
    const plain = /^(?:title|sub|key)\s+(.+)$/.exec(line);
    if (plain) { said.push(clean(plain[1])); continue; }
    const thing = /^\w+\s+([\w-]+)?[^:]*:\s*(.+)$/.exec(line);
    if (thing) { const words = clean(thing[2]); if (thing[1]) names[thing[1]] = words.split(", ")[0]; said.push(words); }
  }
  const all = said.join(". ");
  return all.length > 700 ? all.slice(0, 699) + "…" : all;
}

// What the agent is told in every chat while the board is on: enough to draw without loading the skill.
const KEY = "betterui-board", TELL = `The user has the BetterUI board switched on: a blackboard over the composer where what you draw appears in coloured chalk while you write it.
Use it on your own, without being asked for "the board", when the user wants a drawing, diagram or sketch, or when you explain how something works, its parts, a flow, a cycle or why something happens. Not for small talk, one-line answers, code edits or reports of work done; data, prices, options and forms are BetterUI cards. Never ASCII art or Mermaid, and never a card and a drawing together. Not when the user's latest message carries [MOBILE_CLIENT_NO_GENUI]: a phone shows no drawing, so explain in words.
How: one to three sentences, then ONE hidden comment at the very end, not in a code fence. Example:
<!--pizarra
title What you learn, like a headline 💡
sub Optional short line
row
  icon you 🧑‍💻 blue: You
  card api server: API | checks who you are
  zone data database teal: Storage
    data db: Postgres | orders
    card cache ⚡ lime big: Cache | 1 ms
you -> api: asks
api -> cache: looks first
api ~> db: only if missing
callout cache: the trick 🤫
key The sentence they will repeat
-->
One thing a line, indented two spaces inside its holder. A line is: kind name icon tone: Title | detail. title goes first. Things: card, data, icon, ask (a question), stat, note, code, list. Holders: row, col, zone, steps, cycle, hub, versus, layers, timeline, tree, sequence, funnel, matrix, chart. The icon is an emoji whenever one shows the thing itself (☕ 🔥 🔑 📦 🧠 🐛), a brand:github logo for a product, and a Lucide name only when no emoji fits. Every drawing has emojis: people, objects, food, nature, feelings, results. One more may end the title or a callout. Never the same one twice, no country flags. Tones: lime amber red blue violet teal orange pink grey. Exactly one thing is \`big\`. 5 to 12 things, titles of 1 to 3 words, in the user's language. Arrows \`a -> b: words\`, dashed \`~>\`; never write --> inside. You never give positions. For anything beyond this (charts, trees, sequences) load the betterui-board skill.`;

// `deps`: recent (a session's last messages, newest first, or null while unknown), t, warn, later, say, motion, isDark and the stores on, pace and tall.
exports.mount = (ctx, deps) => {
  const svc = (n) => { try { return ctx.GetService(n); } catch (e) { return null; } };
  const Server = svc("Server"), Sessions = svc("Sessions"), Embeds = svc("Embeds"), Theme = svc("Theme"), Fs = svc("App");
  const { t, on, pace, tall, style } = deps, warn = (what, e) => deps.warn("board " + what, e);
  const auto = () => (!deps.isDark() ? "light" : deps.overPhoto && deps.overPhoto() ? "photo" : "dark");
  // The user's board: "auto" is the slate or the white board, by the app's theme. The others are the same on every theme.
  const picked = () => { let v; try { v = style && style.Get(); } catch (e) { } return STYLES.includes(v) ? v : "auto"; };
  const mode = () => (picked() === "auto" ? auto() : picked());
  const changed = ctx.CreateSignal(), log = [];
  const note = (what) => { if (!deps.log) return; log.push(Date.now() % 1e6 + " " + what); task.spawn(async () => { try { await Fs.WriteDataFileAsync("log.txt", log.join("\n")); } catch (e) { } }); };
  const able = () => { try { return !!Embeds && Embeds.Available() !== false; } catch (e) { return !!Embeds; } };
  const isOn = () => { try { return on.Get() === true && able(); } catch (e) { return false; } };
  const chosen = () => { const v = Number(pace.Get()); return v > 0 ? v : 1; };
  // With reduced motion the whole drawing is there at once.
  const speed = () => (deps.motion && !deps.motion() ? NOW : chosen());
  const later = deps.later || (() => false);
  const words = () => ({ again: t("boardAgain"), size: t("boardSize"), close: t("close") });
  const seen = new Map();      // session -> { n, script, head, old, live, closed, looked }
  let marked = "";
  let embed = null, making = false, lost = false, tries = 0, ready = false, routed = null, holder = null, sent = "", inked = "", serial = 0, page;

  // ---- what the agent has drawn
  const arrows = (t) => t.replace(/~~?>/g, "-->"); // "-->" would close the comment
  // Only what the agent wrote: the "instructions updated" notice carries the example of the note below, and the user may
  // paste a drawing.
  const NOT_AGENT = /^(system|user|synthetic|shell|compaction|idle)$/;
  // The newest drawing among the last messages, or null. undefined: not known yet.
  function lastScript(sid) {
    const rows = deps.recent(sid);
    if (!rows) return undefined;
    for (const row of rows) {
      const raw = typeof row.text === "string" && row.kind ? row.text : JSON.stringify(row);
      if (raw.indexOf(MARK) < 0) continue;
      let text = ""; try { const m = JSON.parse(raw); if (NOT_AGENT.test(row.kind || m.role || m.type || (m.info && m.info.role) || "")) continue; text = textOf(m); } catch (e) { continue; }
      let m, last = null; OPEN.lastIndex = 0;
      while ((m = OPEN.exec(text))) last = m[1];
      if (last) return arrows(last);
    }
    return null;
  }
  function follow(sid) {
    const script = lastScript(sid);
    let it = seen.get(sid);
    if (script === undefined) return it;
    if (!it) { it = { n: ++serial, script: null }; seen.set(sid, it); }
    if (it.pick) { it.pick = false; if (script && script !== it.script) it.old = (it.old || []).concat(script); }
    else if (script && script === it.script) it.old = null; // saved: from now on the messages decide
    else if (script && !(it.old && it.old.includes(script))) {
      // Already there when the session was opened: shown as it is. New while looking: drawn.
      note("saved script"); it = { n: ++serial, script, live: it.looked === true, was: it.closed }; seen.set(sid, it);
    }
    it.looked = true;
    return it;
  }
  // The same drawing, while it is being written.
  const drafts = new Map();    // message part -> { sid, text, from, it }
  function hear(key, sid, more, ended) {
    let d = drafts.get(key); if (!d) drafts.set(key, d = { text: "", from: 0, it: null });
    if (ended) { if (more) d.text = more; drafts.delete(key); } else d.text += more;
    if (!ended && more.indexOf("\n") < 0 && more.indexOf(">") < 0) return;
    for (;;) {
      const a = d.text.indexOf(MARK, d.from); if (a < 0) { return; }
      const b = d.text.indexOf("\n", a); if (b < 0) return;
      const c = d.text.indexOf("\n-->", b), body = d.text.slice(b + 1, c < 0 ? undefined : Math.max(b + 1, c)).replace(/\r$/, "");
      if (!d.it) { const last = seen.get(sid) || {}; if (c >= 0 && arrows(body) === last.script) { d.from = c + 4; continue; } note("mark"); d.it = { n: ++serial, script: null, old: [last.script].concat(last.old || []).filter(Boolean), live: true, was: last.closed, looked: true }; seen.set(sid, d.it); }
      const it = d.it;
      if (c < 0 && !ended) {
        // Title and subtitle, as soon as the line after them has begun.
        if (!it.head) {
          const lines = body.split("\n"), done = lines.slice(0, -1), next = lines[lines.length - 1].trim(), k = done.findIndex((l) => /^\s*title\b/.test(l));
          const more = k >= 0 ? done.slice(k + 1).filter((l) => l.trim()) : [];
          if (k >= 0 && (more.length || next.length > 3 && !/^sub\b/.test(next))) { it.head = done[k].trim() + (more.length && /^\s*sub\b/.test(more[0]) ? "\n" + more[0].trim() : ""); note("title"); push(sid, it); }
        }
        return;
      }
      it.script = arrows(body); note("script"); push(sid, it); changed.Fire();
      if (c < 0) return;
      d.from = c + 4; d.it = null;
    }
  }
  const ear = () => Server && Server.OnEvent && Server.OnEvent("session.text.").Connect((ev) => {
    const p = ev && ev.data; if (!p || !p.sessionID || ev.type === "session.text.started") return;
    try { hear(p.assistantMessageID + ":" + p.ordinal, p.sessionID, String((ev.type === "session.text.ended" ? p.text : p.delta) || ""), ev.type === "session.text.ended"); } catch (e) { warn("stream", e); }
  });

  // ---- the page
  const post = (m) => task.spawn(() => { try { Embeds.PostMessage(embed, m); } catch (e) { warn("post", e); } });
  async function make() {
    if (making || embed || !isOn()) return;
    making = true; lost = false; note("create");
    let made = null;
    try { made = await Embeds.CreateAsync({ html: require("./page"), title: t("boardTitle"), backgroundColor: BOARD[mode()], width: 740, height: LOW }); } catch (e) { warn("embed", e); }
    making = false; embed = made || null; note("created");
    if (!isOn()) stop();
    else if (embed) tries = 0;
    else {
      // Tried again on its own a few times, and whenever a drawing is asked for.
      lost = true;
      const it = routed && seen.get(routed);
      if (it && it.asked) { it.asked = false; if (deps.say) deps.say(false, t("boardFailed")); }
      if (tries < 4) later([3, 10, 30, 120][tries++], () => { if (lost) make(); });
    }
    changed.Fire();
  }
  // Hands over what there is: the title first, the whole drawing when it is there.
  const keyOf = (sid, it) => sid + "|" + it.n;
  function push(sid, it) {
    const key = keyOf(sid, it), what = it.script ? key + "!" : it.head ? key : "";
    if (!what || !embed || !ready || routed !== sid || it.closed || sent === what) return;
    const m = { type: it.script ? "draw" : "head", key, mode: mode(), pace: speed(), script: it.script || it.head, fresh: sent !== key && (holder !== sid || it.was === true) };
    if (it.script && !it.live) m.seconds = 0;
    if (it.script) it.live = false;
    sent = what; holder = sid; note("post " + m.type); post(m);
  }
  // Nothing says whether a message reached the page: it may be asleep, or have been started again by the browser. While
  // a drawing has no chalk it is handed over once more, then the page is made anew, and then the button is free again.
  function guard(sid, it) {
    const key = keyOf(sid, it);
    if (it.guard || it.stuck || it.closed || !it.script || inked === key) return;
    it.guard = later(ready ? 4 : 12, () => {
      it.guard = false;
      if (seen.get(sid) !== it || it.closed || routed !== sid || inked === key || !isOn()) return;
      it.miss = (it.miss || 0) + 1; it.live = true; warn("no chalk", "try " + it.miss + (ready ? "" : ", no page"));
      if (it.miss === 1 && ready) sent = "";
      else if (it.miss <= 2 && embed) { drop(); task.spawn(make); }
      else { it.stuck = true; if (it.asked && deps.say) deps.say(false, t("boardFailed")); it.asked = false; }
      changed.Fire();
    });
  }
  function drop() {
    if (embed) try { Embeds.Close(embed); } catch (e) { warn("close", e); }
    embed = null; ready = lost = false; tries = 0; sent = inked = marked = ""; holder = null;
  }
  const answers = () => Embeds.Message && Embeds.Message.Connect((id, m) => {
    if (!m || id !== embed) return;
    const it = routed && seen.get(routed);
    if (m.type === "ready") { if (ready && m.id === page) return; if (ready) { inked = ""; holder = null; if (it) it.live = true; } note("ready " + m.n); page = m.id; ready = true; sent = marked = ""; post({ type: "mode", mode: mode(), pace: speed(), words: words() }); changed.Fire(); }
    else if (m.type === "inked") { note("inked " + m.ms + " ms, laid out in " + m.took + ", steps " + m.at + (m.late ? ", no frames" : "")); inked = m.key; if (m.late) warn("page", "no frames while folded"); if (it) { it.stuck = false; it.miss = 0; } changed.Fire(); }
    else if (m.type === "done") note("done " + m.ms + " ms, " + m.frames + " frames, worst " + m.worst);
    else if (m.type === "fail") { warn("drawing", m.error); note("fail " + m.error); if (it && keyOf(routed, it) === m.key) { it.closed = true; changed.Fire(); } }
    else if (m.type === "close" && it) { it.closed = true; inked = ""; changed.Fire(); }
    else if (m.type === "save") { if (it && it.script) { deps.save(routed, it.script); changed.Fire(); } }
    else if (m.type === "size") { tall.Set(!tall.Get()); changed.Fire(); }
  });
  const theme = () => Theme && Theme.Changed && Theme.Changed.Connect(() => { if (embed && ready) post({ type: "mode", mode: mode() }); changed.Fire(); });

  // ---- telling the agent. The note lives in the chat's own instructions; it goes when the board is turned off.
  const kept = () => { try { const v = deps.told.Get(); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const sure = new Map();      // session -> what it was last told in this window
  async function tell(sid, child) {
    const want = isOn(); if (!Server || !Server.RequestAsync || !sid || child || sure.get(sid) === want) return;
    if (!want && !kept().includes(sid)) return;
    sure.set(sid, want);
    try {
      const path = "/api/experimental/session/" + Server.EncodeUri(sid) + "/instructions/entries/" + KEY;
      const res = await (want ? Server.RequestAsync("PUT", path, { value: TELL }) : Server.RequestAsync("DELETE", path));
      if (res && res.ok === false) throw new Error("status " + res.status);
      const rest = kept().filter((s) => s !== sid); deps.told.Set(want ? rest.concat(sid).slice(-400) : rest); again.done(sid); note("told " + want);
    } catch (e) { sure.delete(sid); if (again.miss(sid) === 1) warn("instructions", e); }
  }
  const again = retries(later, () => changed.Fire());
  try { if (Server && Server.Connected) Server.Connected.Connect((up) => { if (up !== false) again.clear(); }); } catch (e) { warn("connected", e); }
  const born = () => Server && Server.OnEvent && Server.OnEvent("session.created").Connect((ev) => {
    const p = (ev && ev.data) || {}, info = p.info || p; tell(p.sessionID || info.id, !!(info.parentID || info.parentId));
  });

  // ---- on and off. Off, it costs nothing: no page read, no browser, no listening.
  let links = null;
  function start() {
    if (links || !isOn()) return;
    links = [ear, answers, theme, born].map((f) => { try { return f(); } catch (e) { warn("connect", e); return null; } });
    task.spawn(make); // the browser takes seconds to start: ahead of the first session, not with it
  }
  function stop() {
    for (const c of links || []) try { if (c && c.Disconnect) c.Disconnect(); } catch (e) { }
    links = null; drafts.clear(); seen.clear(); drop();
  }
  function turn(to) { try { on.Set(to === true); } catch (e) { warn("store", e); } to === true ? start() : stop(); changed.Fire(); }
  // Puts one drawing of the chat on the board, drawn again, and turns the board on if it was off.
  function show(sid, code) {
    const script = arrows(code), last = seen.get(sid) || {};
    seen.set(sid, { n: ++serial, script, old: [last.script].concat(last.old || []).filter(Boolean), pick: true, live: true, was: true, looked: true, asked: true });
    if (!isOn()) { const it = seen.get(sid); turn(true); seen.set(sid, it); }
    if (!embed) { tries = 0; task.spawn(make); }
    changed.Fire();
  }
  const showing = (sid, code) => { const it = seen.get(sid); return isOn() && !lost && !!it && !it.closed && !it.stuck && it.script === arrows(code); };
  // Picked but without chalk yet: the browser is starting.
  const waiting = (sid, code) => showing(sid, code) && !inked.startsWith(sid + "|");
  start();

  ctx.AddSlot({ id: "betterui-board", at: "composer.before", order: -10, render(view, props) {
    changed.Version();
    const sid = props && props.sessionId; if (!sid) return null;
    if (again.may(sid) && sure.get(sid) !== isOn()) { const s = Sessions && Sessions.Get(sid); task.spawn(() => tell(sid, !!(s && (s.parentID || s.parentId)))); }
    if (!isOn()) return null;
    if (!links) task.spawn(start);
    routed = sid;
    const it = follow(sid);
    if (it) guard(sid, it);
    if (!embed) return null;
    if (it) push(sid, it);
    // The save button is a tick while this drawing is among the saved ones, also when it is removed over there.
    if (ready && it && it.script) {
      const saved = deps.saved(sid, it.script), now = keyOf(sid, it) + saved;
      if (marked !== now) { marked = now; post({ type: "mode", mode: mode(), saved, word: t(saved ? "unpin" : "pin") }); }
    }
    // Out of sight the page sleeps, so it stays mounted at its real size behind a clear slit of one pixel
    // and opens when there is chalk on it: nobody sees an empty board.
    const open = it && !it.closed && (it.script || it.head || it.old) && inked.startsWith(sid + "|"), high = tall.Get() ? TALL : LOW;
    const look = open ? { h: high, mb: 8, radius: 14, fill: BOARD[mode()], border: "border-weak" } : { h: 1, opacity: 0.01 }; // all but clear: at 0 a host may not draw it, and the page would sleep
    return ui.box(Object.assign({ key: "betterui.board", w: "full", clip: true }, look), [ui.embed({ key: "betterui.board.e", embed, w: "full", h: high, shrink: false, radius: 14, label: it && it.script ? spoken(it.script) || t("boardTitle") : t("boardTitle") })]);
  } });

  const styleSelect = () => ui.select({
    key: "betterui.board.style", value: picked(), options: STYLES.map((id) => ({ value: id, label: t("boardStyle_" + id) })),
    onChange: (event) => {
      const v = event && event.value; if (!STYLES.includes(v) || v === picked()) return;
      try { style.Set(v); } catch (e) { warn("style", e); }
      if (embed && ready) post({ type: "mode", mode: mode() });
      changed.Fire();
    },
  });
  // The settings page's control: one chalk at its own pace, up to the whole drawing at once.
  const paceRow = () => {
    const v = chosen();
    return ui.row({ key: "betterui.board.pace", gap: 8, align: "center", w: 220 }, [
      ui.slider({ key: "betterui.board.pace.s", grow: 1, value: v, min: 0.5, max: NOW, step: 0.5, size: "small", onChange: (e) => {
        const n = Math.round(Number(e.numberValue) * 2) / 2;
        if (!(n > 0) || n === chosen()) return;
        pace.Set(n); if (embed && ready) post({ type: "pace", pace: speed() }); changed.Fire();
      } }),
      ui.text(v >= NOW ? t("boardNow") : v + "×", { size: 12, color: "text-weak" }),
    ]);
  };
  if (ctx.AddCommand) ctx.AddCommand({ id: "board", title: t("boardCommand"), keywords: "betterui board chalk drawing pizarra tiza dibujo", section: "general", run() {
    const it = routed && seen.get(routed);
    if (!isOn()) turn(true); else if (it && it.script) { it.closed = false; it.was = true; it.live = true; sent = ""; changed.Fire(); }
  } });
  return { isOn, able, turn, show, chat: () => routed, showing, waiting, paceRow, styleSelect, version: () => changed.Version() + ":" + (isOn() ? 1 : 0) + ":" + chosen() + ":" + picked() };
};
exports.OPEN = OPEN;
exports.BOARD = BOARD;
exports.textOf = textOf;
exports.spoken = spoken;
