// Session statistics, folded as DeepSeek Harness folds them, from OpenCode's messages.
// Ported from opencode-go-usage/src/session-stats.ts and stats-chip.tsx.
//
// - turns: distinct user turns that got at least one assistant step;
// - steps: assistant messages (one model request each);
// - LLM time: sum of (completed - created) over settled steps;
// - tool time: sum of (completed - streamed) over settled steps;
// - TTFT: sum of (firstToken - created) / steps that recorded a first token;
// - TPS: OpenCode's measure, sum of (output + reasoning) / sum of (streamed - firstToken), except for steps that
//   arrived in one burst (see decodeWindow), which count from the request's start instead.

const Pace = require("./pace");

// A plugin has 64 MB for everything, a character counts as two bytes, and going over ends it for good: no `catch` sees
// it and nothing runs again until a reload. A message carries its screenshots whole, so what is read at once is kept
// far below that: one page at a time for all sessions, sized by what the last one weighed, in the form that holds an
// answer once (`Server.RequestAsync` holds it twice, as text and as JSON), and given back as soon as it is counted.
const FIRST_PAGE = 4; // messages: nothing is known yet of how much they weigh
const MAX_PAGE = 8; // even full of 3 MB screenshots it fits
const RECHECK = 10; // how many of the newest messages a later read covers at least
const PAGE_CHARS = 2 * 1024 * 1024; // what a page should weigh
const MAX_MESSAGES = 10_000;
const POLL = 0.015; // seconds between two looks at a page on its way
const PAGE_TIMEOUT = 45_000; // milliseconds; the host gives up before
const MAX_SESSIONS = 50;
const PAUSE = 1500; // milliseconds between two reads of a session
const MAX_KEPT = 300; // messages held one by one
const SETTLE = 2; // seconds from a turn's end until the session is saved
// Some providers (local servers, proxies) hold a short answer back and send it in one chunk, so its tokens land a
// few milliseconds apart and (streamed - firstToken) says nothing about how fast it was generated: hundreds of
// tokens over 15 ms read as 20000 tok/s. A step faster than BURST_TPS is a burst, whatever its window.
const BURST_TPS = 1000;

/**
 * A message reduced to what the statistics read, so a long session's text is not kept.
 * @typedef {{ id: string, type: string, created: number, firstToken?: number, streamed?: number, completed?: number,
 *   tokens: number, toolMs: number }} Msg
 * @typedef {{ turns: number, steps: number, llmMs: number, toolMs: number, ttftMs: number, ttftSteps: number,
 *   decodeMs: number, decodeTokens: number }} Stats
 */

const M = {};

function isTable(value) {
  return typeof value === "object" && value !== null;
}

function num(v) {
  return typeof v === "number" ? v : undefined;
}

function spent(tokens) {
  return (num(tokens.output) ?? 0) + (num(tokens.reasoning) ?? 0);
}

// How long a step waited for its tools once the model had finished: from the last token to the step's end. Tools that
// ran side by side count once.
function toolWait(m) {
  return m.type === "assistant" && m.completed !== undefined && m.streamed !== undefined ? Math.max(0, m.completed - m.streamed) : 0;
}

M.compact = function compact(raw) {
  if (!isTable(raw) || typeof raw.id !== "string") {
    return undefined;
  }
  const time = isTable(raw.time) ? raw.time : {};
  // 完整用量：输入、输出、推理和缓存读写（速度计算仍只用输出+推理）
  const rawTokens = isTable(raw.tokens) ? raw.tokens : {};
  const cache = isTable(rawTokens.cache) ? rawTokens.cache : {};
  const usage = {
    input: num(rawTokens.input) ?? 0,
    output: num(rawTokens.output) ?? 0,
    reasoning: num(rawTokens.reasoning) ?? 0,
    cache: { read: num(cache.read) ?? 0, write: num(cache.write) ?? 0 },
  };
  const tokens = usage.output + usage.reasoning;
  // 模型标识：服务端消息里是 model: { id, providerID, name? }
  const rawModel = isTable(raw.model) ? raw.model : {};
  const modelID = typeof rawModel.id === "string" ? rawModel.id : (typeof raw.modelID === "string" ? raw.modelID : "");
  const providerID = typeof rawModel.providerID === "string" ? rawModel.providerID : (typeof raw.providerID === "string" ? raw.providerID : "");
  const modelName = typeof rawModel.name === "string" ? rawModel.name : undefined;
  const model = modelID ? { id: modelID, providerID: providerID, ...(modelName ? { name: modelName } : {}) } : undefined;
  const m = {
    id: raw.id,
    type: String(raw.type ?? "nil"),
    created: num(time.created) ?? 0,
    firstToken: num(time.firstToken),
    streamed: num(time.streamed),
    completed: num(time.completed),
    tokens: tokens,
    toolMs: 0,
    usage: usage,
    cost: num(raw.cost) ?? 0,
    model: model,
  };
  m.toolMs = toolWait(m);
  return m;
};

// A message's JSON without its long inline files, so that decoding it does not copy them.
M.withoutFiles = function withoutFiles(text) {
  const out = [];
  let from = 0;
  let at = text.indexOf('"data:');
  while (at >= 0) {
    const end = text.indexOf('"', at + 1);
    if (end < 0) {
      break;
    }
    // An escaped quote on either side is a data URI quoted inside a text: that one stays.
    if (end - at > 1000 && text[at - 1] !== "\\" && text[end - 1] !== "\\") {
      out.push(text.slice(from, at + 1));
      from = end;
    }
    at = text.indexOf('"data:', end);
  }
  return from > 0 ? out.join("") + text.slice(from) : text;
};

// One item of a page, `{ id, kind, created, text }`, reduced. Only an assistant's message holds figures: the others,
// with the files a user attached, are not decoded.
M.compactItem = function compactItem(item) {
  if (item.kind !== "assistant") {
    return M.compact({ id: item.id, type: item.kind, time: { created: item.created } });
  }
  return M.compact(JSON.parse(M.withoutFiles(item.text)));
};

// How many messages the next page asks for, after one of `count` that weighed `chars`.
M.nextSize = function nextSize(count, chars) {
  const fits = Math.floor((PAGE_CHARS * count) / Math.max(chars, 1));
  return Math.max(1, Math.min(MAX_PAGE, count * 2, fits));
};

// The milliseconds a step's tokens are spread over for its speed: (streamed - firstToken), or for a burst the whole
// wait from the request (streamed - created), which holds the generation the provider hid behind its first token.
// Undefined while the step has not streamed.
M.decodeWindow = function decodeWindow(m) {
  if (m.streamed === undefined) {
    return undefined;
  }
  const window = Math.max(0, m.streamed - (m.firstToken ?? m.created));
  // Any step faster than BURST_TPS is measured over its whole time, however long its window: reasoning tokens
  // that arrive before the first visible token, or a tool call's arguments sent as one chunk, made a 2 s step
  // read as 1090 tok/s.
  if (m.tokens > 0 && m.tokens / (Math.max(window, 1) / 1000) > BURST_TPS) {
    return Math.max(window, m.streamed - m.created);
  }
  return window;
};

M.derive = function derive(messages) {
  const turns = {};
  let turnCount = 0;
  let turn = 0;
  const s = {
    turns: 0, steps: 0, llmMs: 0, toolMs: 0, ttftMs: 0, ttftSteps: 0, decodeMs: 0, decodeTokens: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: 0,
    models: [],
  };
  const modelMap = {};
  for (const m of messages) {
    if (m.type === "user") {
      turn += 1;
    } else if (m.type === "assistant") {
      if (!turns[turn]) {
        turns[turn] = true;
        turnCount += 1;
      }
      s.steps += 1;
      if (m.completed !== undefined) {
        s.llmMs += Math.max(0, m.completed - m.created);
      }
      if (m.firstToken !== undefined) {
        s.ttftMs += Math.max(0, m.firstToken - m.created);
        s.ttftSteps += 1;
      }
      const window = M.decodeWindow(m);
      if (window !== undefined) {
        s.decodeMs += window;
        s.decodeTokens += m.tokens;
      }
      s.toolMs += m.toolMs;
      // 累加本会话的 Token、费用和按模型分组的用量
      const u = m.usage ?? { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } };
      s.tokens.input += u.input;
      s.tokens.output += u.output;
      s.tokens.reasoning += u.reasoning;
      s.tokens.cache.read += u.cache.read;
      s.tokens.cache.write += u.cache.write;
      s.cost += m.cost ?? 0;
      if (m.model && m.model.id) {
        const key = m.model.providerID + "\n" + m.model.id;
        let entry = modelMap[key];
        if (!entry) {
          entry = {
            model: m.model,
            steps: 0,
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          };
          modelMap[key] = entry;
          s.models.push(entry);
        }
        entry.steps += 1;
        entry.cost += m.cost ?? 0;
        entry.tokens.input += u.input;
        entry.tokens.output += u.output;
        entry.tokens.reasoning += u.reasoning;
        entry.tokens.cache.read += u.cache.read;
        entry.tokens.cache.write += u.cache.write;
      }
    }
  }
  s.turns = turnCount;
  return s;
};

// The figures of two stretches of a session, the second starting with a prompt.
M.add = function add(a, b) {
  return a ? Object.fromEntries(Object.keys(b).map((name) => [name, a[name] + b[name]])) : b;
};

M.sessionTps = function sessionTps(s) {
  if (s.decodeMs > 0 && s.decodeTokens > 0) {
    return s.decodeTokens / (s.decodeMs / 1000);
  }
  return undefined;
};

// OpenCode's turn boundary: the nearest prompt in sessions without idle markers, else the first prompt after one.
// `finish` and the result are 1-based positions (0: none), as in the Luau.
function inputIndex(messages, finish, legacy) {
  let input = 0;
  for (let i = finish - 1; i >= 1; i--) {
    const t = messages[i - 1].type;
    if (t === "idle") {
      return input;
    }
    if (t === "user" || t === "synthetic") {
      if (legacy) {
        return i;
      }
      input = i;
    }
  }
  return input;
}

// The speeds of the session's newest settled steps (oldest first), across turns: the chart beside the recent
// speed shows the trend even when the newest turn had a single step.
const TREND_STEPS = 40;
M.recentSpeeds = function recentSpeeds(messages, limit) {
  const out = [];
  for (let i = messages.length - 1; i >= 0 && out.length < limit; i--) {
    const m = messages[i];
    if (m.type !== "assistant" || !(m.tokens > 0)) {
      continue;
    }
    const window = M.decodeWindow(m);
    if (window !== undefined && window > 0) {
      out.push(m.tokens / (window / 1000));
    }
  }
  return out.reverse();
};

// The newest assistant turn with its steps settled: OpenCode's turn speed (SessionTurn.tokensPerSecond),
// the most recent step's speed, the fastest step, the turn's output tokens and each step's speed for the
// sparkline. Undefined until every step of that turn has streamed.
M.turnSummary = function turnSummary(messages) {
  let legacy = true;
  for (const m of messages) {
    if (m.type === "idle") {
      legacy = false;
      break;
    }
  }
  let i = messages.length;
  while (i >= 1) {
    if (messages[i - 1].type === "assistant") {
      const start = inputIndex(messages, i + 1, legacy);
      let steps = 0;
      let settled = 0;
      let total = 0;
      let output = 0;
      let recentTps = undefined;
      let peakTps = undefined;
      const stepSpeeds = [];
      for (let j = start + 1; j <= i; j++) {
        const m = messages[j - 1];
        if (m.type === "assistant") {
          steps += 1;
          output += m.tokens;
          const window = M.decodeWindow(m);
          if (window !== undefined) {
            settled += 1;
            total += window;
            if (window > 0 && m.tokens > 0) {
              const speed = m.tokens / (window / 1000);
              stepSpeeds.push(speed);
              recentTps = speed;
              if (peakTps === undefined || speed > peakTps) {
                peakTps = speed;
              }
            }
          }
        }
      }
      if (steps > 0 && settled === steps && output > 0 && total > 0 && recentTps !== undefined) {
        return {
          trendSpeeds: M.recentSpeeds(messages, TREND_STEPS),
          turnTps: output / (total / 1000),
          recentTps: recentTps,
          peakTps: peakTps,
          outputTokens: output,
          stepSpeeds: stepSpeeds,
        };
      }
      // Skip to the turn before this one.
      i = Math.max(0, start);
    }
    i -= 1;
  }
  return undefined;
};

// The speed OpenCode prints under the newest answer that has one (SessionTurn.tokensPerSecond).
M.turnTps = function turnTps(messages) {
  const summary = M.turnSummary(messages);
  return summary ? summary.turnTps : undefined;
};

// "45.2s" under a minute, "2m42s" from there on.
M.formatDuration = function formatDuration(ms) {
  const seconds = ms / 1000;
  if (seconds < 60) {
    const tenths = Math.floor(seconds * 10 + 0.5);
    // Luau prints whole numbers of a float division without ".0" as well ("5s", "4.2s").
    return `${tenths / 10}s`;
  }
  const whole = Math.floor(seconds + 0.5);
  return `${Math.floor(whole / 60)}m${whole % 60}s`;
};

// The order messages are kept in: oldest first.
function byTime(a, b) {
  if (a.created !== b.created) {
    return a.created < b.created ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const FIELDS = ["id", "type", "created", "firstToken", "streamed", "completed", "tokens", "toolMs"];
function same(a, b) {
  return FIELDS.every((name) => a[name] === b[name]);
}

// Lays a read over the messages known (oldest first): the stretch it covers becomes exactly what it holds, so a message
// undone in between goes, and a `complete` read replaces everything. Returns `list` itself when nothing changed.
M.reconcile = function reconcile(list, read, complete) {
  const fresh = [...new Map(read.map((m) => [m.id, m])).values()].sort(byTime);
  // A message without a time sorts first and says nothing about where the read begins.
  const first = fresh.find((m) => m.created > 0);
  let at = complete ? 0 : list.length;
  while (!complete && first && at > 0 && byTime(list[at - 1], first) >= 0) {
    at -= 1;
  }
  const kept = list.slice(0, at);
  if (first !== fresh[0]) {
    const ids = new Set(fresh.map((m) => m.id));
    const next = kept.filter((m) => !ids.has(m.id)).concat(fresh).sort(byTime);
    return next.length === list.length && next.every((m, i) => same(m, list[i])) ? list : next;
  }
  return list.length - at === fresh.length && fresh.every((m, i) => same(m, list[at + i])) ? list : kept.concat(fresh);
};

// A per-session cache of compact messages. A session is read once, when it is first shown; from then on the server's
// events say when each step started, got its first token, streamed and ended, with its tokens, and no message is read.
// What only a read can fill is a gap: a turn this window did not see, a lost connection, undone messages. The figures are
// kept between runs, so a session nothing happened to since is not read again at all.
M.newStore = function newStore(ctx) {
  const server = ctx.GetService("Server");
  const system = ctx.GetService("System");
  const sessions = ctx.GetService("Sessions");
  const saved = ctx.GetService("Store").SessionValue("session-stats", "");
  const changed = ctx.CreateSignal();
  let disposed = false;
  ctx.Disposing.Connect(() => {
    disposed = true;
  });

  /**
   * @typedef {{ serverId: string, sessionId: string, base?: Stats, list: Msg[], ids: Set<string>, size: number,
   *   loaded: boolean, gap: boolean, busy: boolean, queued: boolean, missed: any[], usedAt: number, rev: number,
   *   pace: any, stats?: Stats, turn?: ReturnType<typeof M.turnSummary> }} Entry
   * `base` holds the figures of the turns before `list`. With a `gap`, events wait for the read that fills it.
   * `rev` changes with the figures: put it in a memo's version.
   */
  const entries = {};
  let clock = 0;
  let revs = 0;

  function evict() {
    let count = 0;
    let oldestKey = undefined;
    let oldestAt = Infinity;
    for (const [key, e] of Object.entries(entries)) {
      count += 1;
      if (!e.busy && e.usedAt < oldestAt) {
        oldestKey = key;
        oldestAt = e.usedAt;
      }
    }
    if (count > MAX_SESSIONS && oldestKey !== undefined) {
      delete entries[oldestKey];
    }
  }

  // New figures from the messages held.
  function count(e) {
    e.ids = new Set(e.list.map((m) => m.id));
    e.stats = M.add(e.base, M.derive(e.list));
    e.turn = M.turnSummary(e.list);
    revs += 1;
    e.rev = revs;
    changed.Fire();
  }

  // Folds the oldest turns of a long session into `base`.
  function fold(e) {
    if (e.list.length <= MAX_KEPT) {
      return;
    }
    let cut = e.list.length - MAX_KEPT / 2;
    while (cut > 0 && e.list[cut].type !== "user") {
      cut -= 1;
    }
    if (cut > 0) {
      e.base = M.add(e.base, M.derive(e.list.slice(0, cut)));
      e.list = e.list.slice(cut);
    }
  }

  // Keeps a session that has come to rest, with the time it last changed: the same time later means nothing was missed.
  function keep(key, e) {
    task.delay(SETTLE, () => {
      const s = disposed ? undefined : sessions.Get(e.sessionId, e.serverId);
      if (s && !s.busy && s.updated !== undefined && entries[key] === e && e.loaded && !e.gap && !e.busy) {
        const list = e.list.map((m) => FIELDS.map((name) => m[name] ?? null));
        saved.Set(e.sessionId, JSON.stringify({ v: 1, server: e.serverId, updated: s.updated, base: e.base, list: list }));
      }
    });
  }

  function restore(e, session) {
    let kept = undefined;
    try {
      kept = JSON.parse(saved.Get(e.sessionId) || "null");
    } catch (err) {
      kept = undefined;
    }
    if (!isTable(kept) || kept.v !== 1 || kept.server !== e.serverId || !Array.isArray(kept.list)) {
      return;
    }
    e.base = kept.base;
    e.list = kept.list.map((row) => Object.fromEntries(FIELDS.map((name, i) => [name, row[i] ?? undefined])));
    e.loaded = true;
    e.gap = session.busy === true || session.updated !== kept.updated;
    e.ids = new Set(e.list.map((m) => m.id));
    e.stats = M.add(e.base, M.derive(e.list));
    e.turn = M.turnSummary(e.list);
    revs += 1;
    e.rev = revs;
  }
  // One page at a time, whichever session it is for.
  let turn = Promise.resolve();
  let asked = 0;
  function readPage(e, path) {
    const mine = turn.then(() => fetchPage(e.serverId, path));
    turn = mine.catch(() => undefined);
    return mine;
  }

  // `{ list, count, chars, next }`, or undefined when the page could not be read. Async.
  async function fetchPage(serverId, path) {
    asked += 1;
    const version = asked;
    const until = system.Now() + PAGE_TIMEOUT;
    try {
      while (!disposed) {
        const page = takePage(serverId, path, version);
        if (page !== undefined) {
          return page || undefined;
        }
        if (system.Now() >= until) {
          return undefined;
        }
        await task.wait(POLL);
      }
      return undefined;
    } finally {
      // The host keeps an answer in the plugin's memory until it is told to drop it.
      server.Invalidate(path);
    }
  }

  // Undefined while the page is on its way, false when it failed. Not async, so no message outlives the call.
  function takePage(serverId, path, version) {
    const res = server.Resource(path, version, true, { server: serverId });
    if (res.status === "loading") {
      return undefined;
    }
    if (res.status !== "ready" || !Array.isArray(res.items)) {
      return false;
    }
    const page = { list: [], count: res.items.length, chars: 0, next: undefined };
    for (const item of res.items) {
      page.chars += item.text.length;
      const m = M.compactItem(item);
      if (m) {
        page.list.push(m);
      }
    }
    const next = isTable(res.json) && isTable(res.json.cursor) ? res.json.cursor.next : undefined;
    page.next = typeof next === "string" ? next : undefined;
    return page;
  }

  // Reads messages newest first, page by page, until one already known or the session's first. Returns undefined when a
  // page fails: half a history would count as a short one. Past MAX_MESSAGES the oldest are left out. Async.
  async function readNew(e) {
    const base = "/api/session/" + server.EncodeUri(e.sessionId) + "/message?limit=";
    const list = [];
    let size = Math.min(FIRST_PAGE, e.size);
    let from = "&order=desc";
    while (list.length < MAX_MESSAGES) {
      let page = await readPage(e, base + size + from);
      // The host refuses an answer over its own cap: ask for fewer messages at a time.
      while (!page && size > 1 && !disposed) {
        size = Math.max(1, Math.floor(size / 3));
        page = await readPage(e, base + size + from);
      }
      if (disposed || !page) {
        return undefined;
      }
      for (const m of page.list) {
        list.push(m);
      }
      if (page.next === undefined || page.count === 0) {
        return { list: list, complete: true };
      }
      e.size = size = M.nextSize(page.count, page.chars);
      if (e.loaded && list.length >= RECHECK && list.some((m) => e.ids.has(m.id))) {
        return { list: list, complete: false };
      }
      // A cursor carries its order.
      from = "&cursor=" + server.EncodeUri(page.next);
    }
    return { list: list, complete: true };
  }

  async function load(key, e) {
    if (e.busy || disposed) {
      return;
    }
    e.busy = true;
    e.missed = [];
    const ticket = e.pace.begin();
    let answer = undefined;
    try {
      answer = await readNew(e);
    } catch (err) {
      answer = undefined;
    }
    e.busy = false;
    if (disposed) {
      return;
    }
    e.pace.end(ticket, answer !== undefined);
    if (answer) {
      const list = M.reconcile(e.list, answer.list, answer.complete);
      const first = !e.loaded;
      e.gap = false;
      e.loaded = true;
      if (answer.complete) {
        e.base = undefined;
      }
      const moved = first || answer.complete || list !== e.list;
      e.list = list;
      // What happened while it was being read; the read may hold some of it already.
      const missed = e.missed;
      e.missed = [];
      for (const [type, data, at] of missed) {
        apply(key, e, type, data, at);
      }
      fold(e);
      if (moved || missed.length > 0) {
        count(e);
      }
      keep(key, e);
    }
    // Asked again after a pause. A server that keeps failing is asked only as long as something shows the session.
    if (e.gap && e.pace.fails() <= 3) {
      schedule(key, e);
    }
  }

  // One read per session at a time, no sooner than its pace allows.
  function schedule(key, e) {
    if (disposed || e.busy || e.queued) {
      return;
    }
    e.queued = true;
    const start = () => {
      e.queued = false;
      return entries[key] === e ? load(key, e) : undefined;
    };
    const wait = e.pace.wait();
    if (wait > 0) {
      task.delay(wait / 1000, start);
    } else {
      task.defer(start);
    }
  }

  // Lays one event over the messages, as the server does with its own copy. An event carries no time of its own but
  // the step's start, so the others take the moment they arrive: some milliseconds later. True when figures changed.
  function apply(key, e, type, data, at) {
    if (type === "session.inbox.delivered") {
      if (!e.list.some((m) => m.id === data.inboxID)) {
        e.list.push({ id: data.inboxID, type: "user", created: at, tokens: 0, toolMs: 0 });
        tellNote(key, e, data.inboxID);
      }
      return false;
    }
    if (type.startsWith("session.execution.")) {
      if (type === "session.execution.started" || data.reason === "shutdown") {
        return false;
      }
      e.list.push({ id: "idle:" + at, type: "idle", created: at, tokens: 0, toolMs: 0 });
      return true;
    }
    const id = data.assistantMessageID;
    const index = e.list.findLastIndex((m) => m.id === id);
    if (type === "session.step.started") {
      const m = { id: id, type: "assistant", created: num(data.started) ?? at, tokens: 0, toolMs: 0 };
      if (index >= 0) {
        e.list[index] = m;
      } else {
        e.list.push(m);
      }
      return true;
    }
    if (index < 0) {
      // Its start was missed.
      e.gap = true;
      return false;
    }
    const m = { ...e.list[index] };
    if (type === "session.step.first-token") {
      m.firstToken = at;
    } else if (type === "session.step.streamed") {
      m.streamed = at;
    } else if (type === "session.step.ended" || (type === "session.step.failed" && m.completed === undefined)) {
      m.completed = at;
      m.tokens = isTable(data.tokens) ? spent(data.tokens) : m.tokens;
      m.toolMs = toolWait(m);
    } else {
      return false;
    }
    e.list[index] = m;
    return type !== "session.step.first-token";
  }

  // A delivery does not say whether it is a prompt or a note of the app's own, such as a finished background task,
  // which starts no turn. The notes are text alone, so the newest are asked for.
  async function tellNote(key, e, id) {
    const page = await readPage(e, "/api/session/" + server.EncodeUri(e.sessionId) + "/message?type=synthetic&limit=4&order=desc");
    const index = e.list.findIndex((m) => m.id === id);
    if (page && index >= 0 && page.list.some((m) => m.id === id)) {
      e.list[index] = { ...e.list[index], type: "synthetic" };
      count(e);
    }
  }

  function heard(event) {
    const data = isTable(event) ? event.data : undefined;
    if (disposed || !isTable(data)) {
      return;
    }
    const key = event.serverId + "\n" + data.sessionID;
    const e = entries[key];
    if (!e) {
      return;
    }
    if (event.type.startsWith("session.revert.")) {
      e.gap = true;
      changed.Fire();
      return;
    }
    const at = system.Now();
    if (e.busy) {
      e.missed.push([event.type, data, at]);
      return;
    }
    if (!e.loaded || e.gap) {
      return;
    }
    const moved = apply(key, e, event.type, data, at);
    if (moved) {
      count(e);
    } else if (e.gap) {
      changed.Fire();
    }
    if (moved && event.type.startsWith("session.execution.")) {
      fold(e);
      keep(key, e);
    }
  }
  // Only events without content: a tool's result carries its screenshots.
  for (const prefix of ["session.step.", "session.execution.", "session.inbox.delivered", "session.revert."]) {
    server.OnEvent(prefix, { server: "*" }).Connect(heard);
  }
  // Events sent while the connection was down are lost.
  server.Connected.Connect(() => {
    for (const e of Object.values(entries)) {
      e.gap = true;
    }
    changed.Fire();
  });

  const store = {};
  store.changed = changed;

  // What a render shows for a session. Never awaits; schedules a read when there is a gap to fill.
  // Returns [stats, turn, rev] where turn is the newest settled turn summary; stats and turn are undefined until the
  // whole history is known.
  store.get = function get(session) {
    const key = session.serverId + "\n" + session.id;
    clock += 1;
    let e = entries[key];
    if (!e) {
      e = {
        serverId: session.serverId,
        sessionId: session.id,
        base: undefined,
        list: [],
        ids: new Set(),
        size: FIRST_PAGE,
        loaded: false,
        gap: true,
        busy: false,
        queued: false,
        missed: [],
        pace: Pace.new(() => system.Now(), PAUSE),
        usedAt: clock,
        rev: 0,
      };
      restore(e, session);
      entries[key] = e;
      evict();
    }
    e.usedAt = clock;
    if (e.gap) {
      schedule(key, e);
    }
    return [e.stats, e.turn, e.rev];
  };

  return store;
};

module.exports = M;