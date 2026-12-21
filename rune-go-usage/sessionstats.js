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

const PAGE = 200;
const MAX_PAGES = 200;
const TAIL = 30;
const MAX_SESSIONS = 50;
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

// A per-session cache of compact messages: history read once in pages, then the newest tail re-read as the
// session's messagesVersion moves.
M.newStore = function newStore(ctx) {
  const server = ctx.GetService("Server");
  const changed = ctx.CreateSignal();
  let disposed = false;
  ctx.Disposing.Connect(() => {
    disposed = true;
  });

  /**
   * @typedef {{ byId: Record<string, Msg>, sorted?: Msg[], loaded: boolean, busy: boolean, seenVersion: number,
   *   wantVersion: number, usedAt: number, stats?: Stats, turn?: ReturnType<typeof M.turnSummary> }} Entry
   */
  const entries = {};
  let clock = 0;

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

  function merge(e, list) {
    if (!isTable(list)) {
      return;
    }
    for (const raw of vals(list)) {
      const m = M.compact(raw);
      if (m) {
        e.byId[m.id] = m;
      }
    }
    e.sorted = undefined;
    e.stats = undefined;
    e.turn = undefined;
  }

  function base(sessionId) {
    return "/api/session/" + server.EncodeUri(sessionId) + "/message";
  }

  // Reads the whole history (first time) or the newest tail. Async.
  async function load(key, sessionId) {
    const e = entries[key];
    if (!e || e.busy || disposed) {
      return;
    }
    e.busy = true;
    const target = e.wantVersion;
    let ok = true;
    try {
      if (!e.loaded) {
        let cursor = undefined;
        for (let page = 1; page <= MAX_PAGES; page++) {
          const path =
            cursor !== undefined
              ? base(sessionId) + "?limit=" + PAGE + "&cursor=" + server.EncodeUri(cursor)
              : base(sessionId) + "?order=asc&limit=" + PAGE;
          const res = await server.RequestAsync("GET", path);
          if (disposed || !res.ok || !isTable(res.json)) {
            break;
          }
          const data = res.json.data;
          merge(e, data);
          const nextCursor = isTable(res.json.cursor) ? res.json.cursor.next : undefined;
          if (typeof nextCursor !== "string" || !isTable(data) || vals(data).length === 0) {
            break;
          }
          cursor = nextCursor;
        }
        e.loaded = true;
      } else {
        const res = await server.RequestAsync("GET", base(sessionId) + "?order=desc&limit=" + TAIL);
        if (res.ok && isTable(res.json)) {
          merge(e, res.json.data);
        }
      }
    } catch (err) {
      ok = false;
    }
    e.busy = false;
    e.seenVersion = target;
    if (disposed) {
      return;
    }
    if (!ok) {
      e.loaded = true;
    }
    changed.Fire();
    // The session moved on while we read: read the tail again, after a breath so streaming stays cheap.
    if (e.wantVersion !== e.seenVersion) {
      task.delay(1.5, async () => {
        await load(key, sessionId);
      });
    }
  }

  const store = {};
  store.changed = changed;

  // What a render shows for a session. Never awaits; schedules reads as the session's messages move.
  // Returns [stats, turn] where turn is the newest settled turn summary, or undefined.
  store.get = function get(serverId, sessionId, messagesVersion) {
    const key = serverId + "\n" + sessionId;
    let e = entries[key];
    if (!e) {
      e = { byId: {}, loaded: false, busy: false, seenVersion: -1, wantVersion: messagesVersion, usedAt: 0 };
      entries[key] = e;
      evict();
    }
    clock += 1;
    e.usedAt = clock;
    e.wantVersion = messagesVersion;
    if (!e.busy && e.seenVersion !== messagesVersion && !disposed) {
      e.busy = true; // held until the deferred read starts, so a burst of renders schedules one read
      task.defer(async () => {
        e.busy = false;
        await load(key, sessionId);
      });
    }
    if (!e.loaded) {
      return [undefined, undefined];
    }
    if (!e.stats) {
      const list = Object.values(e.byId);
      list.sort((a, b) => {
        if (a.created !== b.created) {
          return a.created < b.created ? -1 : 1;
        }
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
      e.sorted = list;
      e.stats = M.derive(list);
      e.turn = M.turnSummary(list);
    }
    return [e.stats, e.turn];
  };

  return store;
};

module.exports = M;
