// Session statistics, folded as DeepSeek Harness folds them, from OpenCode's messages.
// Ported from opencode-go-usage/src/session-stats.ts and stats-chip.tsx.
//
// - turns: distinct user turns that got at least one assistant step;
// - steps: assistant messages (one model request each);
// - LLM time: sum of (completed - created) over settled steps;
// - tool time: sum of (completed - created) over settled tool calls;
// - TTFT: sum of (firstToken - created) / steps that recorded a first token;
// - TPS: OpenCode's measure, sum of (output + reasoning) / sum of (streamed - firstToken), except for steps that
//   arrived in one burst (see decodeWindow), which count from the request's start instead.

const Pace = require("./pace");

const PAGE = 200;
const MAX_PAGES = 200;
const TAIL = 30;
const MAX_SESSIONS = 50;
const PAUSE = 1500; // milliseconds between two reads of a session that is still moving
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

function vals(t) {
  if (Array.isArray(t)) {
    return t;
  }
  return isTable(t) ? Object.values(t) : [];
}

function num(v) {
  return typeof v === "number" ? v : undefined;
}

M.compact = function compact(raw) {
  if (!isTable(raw) || typeof raw.id !== "string") {
    return undefined;
  }
  const time = isTable(raw.time) ? raw.time : {};
  let toolMs = 0;
  if (raw.type === "assistant" && isTable(raw.content)) {
    for (const part of vals(raw.content)) {
      if (isTable(part) && part.type === "tool" && isTable(part.time)) {
        const c = num(part.time.completed);
        const s = num(part.time.created);
        if (c !== undefined && s !== undefined) {
          toolMs += Math.max(0, c - s);
        }
      }
    }
  }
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
  return {
    id: raw.id,
    type: String(raw.type ?? "nil"),
    created: num(time.created) ?? 0,
    firstToken: num(time.firstToken),
    streamed: num(time.streamed),
    completed: num(time.completed),
    tokens: tokens,
    toolMs: toolMs,
    usage: usage,
    cost: num(raw.cost) ?? 0,
    model: model,
  };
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

// A per-session cache of compact messages: the history is read once in pages, then the newest ones again as the
// session's messagesVersion moves, back to a message already known.
M.newStore = function newStore(ctx) {
  const server = ctx.GetService("Server");
  const system = ctx.GetService("System");
  const changed = ctx.CreateSignal();
  let disposed = false;
  ctx.Disposing.Connect(() => {
    disposed = true;
  });

  /**
   * @typedef {{ sessionId: string, list: Msg[], ids: Set<string>, loaded: boolean, busy: boolean, queued: boolean,
   *   seenVersion: number, wantVersion: number, usedAt: number, rev: number, pace: any, stats?: Stats,
   *   turn?: ReturnType<typeof M.turnSummary> }} Entry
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

  // Reads messages newest first, page by page, until `enough(read)` or the session's first one. Returns undefined when a
  // page fails: half a history would count as a short one. Async.
  async function read(e, limit, maxPages, enough) {
    const base = "/api/session/" + server.EncodeUri(e.sessionId) + "/message?limit=";
    const list = [];
    let size = limit;
    let from = "&order=desc";
    for (let page = 1; page <= maxPages; page++) {
      let res = await server.RequestAsync("GET", base + size + from);
      // A page heavy with images can pass the host's size cap: ask for fewer messages at a time.
      while (!res.ok && size > TAIL && !disposed) {
        size = Math.max(TAIL, Math.floor(size / 3));
        res = await server.RequestAsync("GET", base + size + from);
      }
      if (disposed || !res.ok || !isTable(res.json) || !isTable(res.json.data)) {
        return undefined;
      }
      const data = vals(res.json.data);
      for (const raw of data) {
        const m = M.compact(raw);
        if (m) {
          list.push(m);
        }
      }
      const next = isTable(res.json.cursor) ? res.json.cursor.next : undefined;
      if (typeof next !== "string" || data.length === 0) {
        return { list: list, complete: true };
      }
      if (enough(list)) {
        return { list: list, complete: false };
      }
      // A cursor carries its order.
      from = "&cursor=" + server.EncodeUri(next);
    }
    return { list: list, complete: undefined };
  }

  async function readNew(e) {
    const known = (list) => list.some((m) => e.ids.has(m.id));
    if (e.loaded) {
      const tail = await read(e, TAIL, 1, known);
      if (!tail || tail.complete !== undefined) {
        return tail;
      }
    }
    // The first read, or more arrived since the last one than a tail holds. Past MAX_PAGES the oldest are left out.
    const all = await read(e, PAGE, MAX_PAGES, known);
    return all ? { list: all.list, complete: all.complete !== false } : undefined;
  }

  async function load(key, e) {
    if (e.busy || disposed) {
      return;
    }
    e.busy = true;
    const ticket = e.pace.begin();
    const target = e.wantVersion;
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
      e.seenVersion = target;
      if (list !== e.list || !e.loaded) {
        e.loaded = true;
        e.list = list;
        e.ids = new Set(list.map((m) => m.id));
        e.stats = M.derive(list);
        e.turn = M.turnSummary(list);
        revs += 1;
        e.rev = revs;
        changed.Fire();
      }
    }
    // The session moved on while we read, or the read failed: again, after a breath so streaming stays cheap. A server
    // that keeps failing is asked only as long as something shows the session.
    if (e.wantVersion !== e.seenVersion && e.pace.fails() <= 3) {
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

  const store = {};
  store.changed = changed;

  // What a render shows for a session. Never awaits; schedules reads as the session's messages move.
  // Returns [stats, turn, rev] where turn is the newest settled turn summary; stats and turn are undefined until the
  // whole history has been read.
  store.get = function get(serverId, sessionId, messagesVersion) {
    const key = serverId + "\n" + sessionId;
    clock += 1;
    let e = entries[key];
    if (!e) {
      e = {
        sessionId: sessionId,
        list: [],
        ids: new Set(),
        loaded: false,
        busy: false,
        queued: false,
        pace: Pace.new(() => system.Now(), PAUSE),
        seenVersion: undefined,
        wantVersion: messagesVersion,
        usedAt: clock,
        rev: 0,
      };
      entries[key] = e;
      evict();
    }
    e.usedAt = clock;
    e.wantVersion = messagesVersion;
    if (e.seenVersion !== messagesVersion) {
      schedule(key, e);
    }
    return [e.stats, e.turn, e.rev];
  };

  return store;
};

module.exports = M;
