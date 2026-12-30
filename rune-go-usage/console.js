// OpenCode Console usage export (https://opencode.ai/docs/console/api/usage-export/).
// Ported from opencode-go-usage/src/console.ts and main.ts.
//
// The key lives in the system's own credential store (the host's Secrets service: Windows Credential Manager, macOS
// Keychain, Linux Secret Service), is read at the first export call and is held in memory while the plugin runs. The
// plugin's stores only say that there is one. The key is never logged.
//
// Versions before 0.8.0 kept it in the `console-key` store, encrypted with DPAPI by a PowerShell child. Such a key is
// moved the first time it is needed; the old copy goes only once the new one has been read back.

const EXPORT_URL = "https://opencode.ai/console/api/v2/usage/export";
const CACHE_MS = 60_000;
const SECRET = "console-key";
// `console-link` while a removed key is still to be confirmed gone from the credential store.
const REMOVING = "removing";

const M = {};
M.KEYS_DOCS = "https://opencode.ai/docs/console/api/usage-export/";

const UNPROTECT =
  "Add-Type -AssemblyName System.Security; $t=[Console]::In.ReadToEnd().Trim(); " +
  "$b=[Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($t),$null,'CurrentUser'); " +
  "[Console]::Out.Write([Text.Encoding]::UTF8.GetString($b))";

// Luau's tonumber for a CSV cell: undefined when it is not a number.
function toNumber(text) {
  if (typeof text !== "string" || text.trim() === "") {
    return undefined;
  }
  const n = Number(text);
  return Number.isNaN(n) ? undefined : n;
}

// Luau's `string.gsub(s, "^%s*(.-)%s*$", "%1")`: trims ASCII whitespace only.
function trimAscii(text) {
  return String(text).replace(/^[ \t\n\r\f\v]+/, "").replace(/[ \t\n\r\f\v]+$/, "");
}

function clear(map) {
  for (const k of Object.keys(map)) {
    delete map[k];
  }
}

// Error codes the UI translates; the Console's own response text is never shown.
function failure(status) {
  if (status === 401) {
    return "unauthorized";
  } else if (status === 403) {
    return "forbidden";
  } else if (status === 429) {
    return "rate";
  } else if (status === 503) {
    return "unavailable";
  } else if (status === 400) {
    return "request";
  } else if (status === 0) {
    return "network";
  }
  return "server";
}

// Splits one CSV line, honouring quoted fields with embedded commas and doubled quotes.
function splitLine(line) {
  const out = [];
  let field = [];
  let quoted = false;
  let i = 0;
  const n = line.length;
  while (i < n) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        field.push('"');
        i += 1;
      } else if (c === '"') {
        quoted = false;
      } else {
        field.push(c);
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      out.push(field.join(""));
      field = [];
    } else {
      field.push(c);
    }
    i += 1;
  }
  out.push(field.join(""));
  return out;
}

/**
 * @typedef {{ day: string, userId: string, provider: string, model: string, requests: number, input: number,
 *   output: number, cacheRead: number, cacheWrite: number, cost: number }} Row
 */

// Parses the export by its header names, so a column added later does not shift the others.
M.parse = function parse(csv) {
  const lines = [];
  for (const line of String(csv).replace(/^\uFEFF/, "").match(/[^\r\n]+/g) ?? []) {
    if (/\S/.test(line)) {
      lines.push(line);
    }
  }
  // Column positions are 0-based here.
  const columns = {};
  if (lines.length > 0) {
    for (const [index, name] of splitLine(lines[0]).entries()) {
      columns[trimAscii(name)] = index;
    }
  }
  // Any 200 response that is not this export's CSV must be an error, not an empty report.
  if (columns.day === undefined || columns.requests === undefined) {
    const err = new Error("invalid Console CSV: missing day and requests headers");
    err.name = "ConsoleParseError";
    err.code = "invalid_csv";
    throw err;
  }
  function cell(cells, name) {
    const index = columns[name];
    return index !== undefined ? cells[index] ?? "" : "";
  }
  function n(cells, name) {
    return toNumber(cell(cells, name)) ?? 0;
  }
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const cells = line.indexOf('"') !== -1 ? splitLine(line) : line.split(",");
    const provider = cell(cells, "provider");
    rows.push({
      day: cell(cells, "day"),
      userId: cell(cells, "user_id"),
      provider: provider === "" ? "opencode" : provider,
      model: cell(cells, "model"),
      requests: n(cells, "requests"),
      input: n(cells, "input_tokens"),
      output: n(cells, "output_tokens"),
      cacheRead: n(cells, "cache_read_tokens"),
      cacheWrite: n(cells, "cache_write_5m_tokens") + n(cells, "cache_write_1h_tokens"),
      // micro-cents are exact integers: 100,000,000 per dollar.
      cost: columns.cost_micro_cents !== undefined ? n(cells, "cost_micro_cents") / 100_000_000 : n(cells, "cost_usd"),
    });
  }
  return rows;
};

function emptyStats(from, to) {
  return {
    range: { from: from, to: to },
    sessions: 0,
    prompts: 0,
    steps: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: 0,
    tools: { mode: "none" },
    activeDays: 0,
    streak: 0,
    models: [],
  };
}

function addRow(stats, models, key, row) {
  let usage = models[key];
  if (!usage) {
    usage = {
      model: { id: row.model, providerID: row.provider },
      steps: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      cost: 0,
    };
    models[key] = usage;
    stats.models.push(usage);
  }
  usage.steps += row.requests;
  usage.cost += row.cost;
  usage.tokens.input += row.input;
  usage.tokens.output += row.output;
  usage.tokens.cache.read += row.cacheRead;
  usage.tokens.cache.write += row.cacheWrite;
  stats.steps += row.requests;
  stats.prompts += row.requests;
  stats.cost += row.cost;
  stats.tokens.input += row.input;
  stats.tokens.output += row.output;
  stats.tokens.cache.read += row.cacheRead;
  stats.tokens.cache.write += row.cacheWrite;
}

const DAY = 86_400_000;

// "YYYY-MM-DD" of a UTC day (os.date("!%Y-%m-%d") in the Luau).
function utcDate(ms) {
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 10);
}

// UTC calendar days, oldest first, ending today: the export's own day buckets.
M.utcDays = function utcDays(count, now) {
  const today = Math.floor(now / DAY) * DAY;
  const out = [];
  for (let offset = count - 1; offset >= 0; offset--) {
    const from = today - offset * DAY;
    out.push({ name: utcDate(from), from: from });
  }
  return out;
};

// The first of those days, without listing them.
M.firstDay = function firstDay(count, now) {
  return (Math.floor(now / DAY) - (count - 1)) * DAY;
};

// The export in the report's own shape: one stats object per UTC day and one for the whole range.
// `perDay` and `starts` are 0-based arrays (bucket `index` 1..count lives at `index - 1`).
M.toStats = function toStats(rows, count, now) {
  const days = M.utcDays(count, now);
  const index = {};
  const perDay = [];
  const dailyModels = [];
  for (const [p0, day] of days.entries()) {
    index[day.name] = p0;
    perDay[p0] = emptyStats(day.from, Math.min(day.from + DAY, now));
    dailyModels[p0] = {};
  }
  const whole = emptyStats(days[0].from, now);
  const wholeModels = {};
  const active = {};
  const people = {};
  let peopleCount = 0;
  for (const row of rows) {
    const position = index[row.day];
    if (position !== undefined) {
      if (row.userId !== "" && !people[row.userId]) {
        people[row.userId] = true;
        peopleCount += 1;
      }
      const key = row.provider + "\0" + row.model;
      addRow(perDay[position], dailyModels[position], key, row);
      addRow(whole, wholeModels, key, row);
      if (row.requests > 0) {
        active[row.day] = true;
      }
    }
  }
  const activeCount = Object.keys(active).length;
  let streak = 0;
  for (let position = days.length - 1; position >= 0; position--) {
    if (!active[days[position].name]) {
      break;
    }
    streak += 1;
  }
  whole.activeDays = activeCount;
  whole.streak = streak;
  whole.sessions = peopleCount;
  const starts = days.map((day) => day.from);
  return { whole: whole, perDay: perDay, starts: starts };
};

// The history kept between runs: the export's rows for the last HISTORY_DAYS UTC days. Past days are settled, so after
// the first full download only the last week is asked for again and laid over what is kept.
M.HISTORY_DAYS = 90;
const STALE_AFTER = 6 * DAY;

// Which export range brings the history up to date.
M.rangeFor = function rangeFor(history, now) {
  return history && now - history.at < STALE_AFTER ? "7d" : "90d";
};

// `history` is `{ at, rows }` or undefined; `rows` is a fresh export of `range`. User ids become "1", "2"…: the report
// only counts people, so no id is kept.
M.mergeHistory = function mergeHistory(history, rows, range, now) {
  const fetched = new Set(M.utcDays(range === "7d" ? 7 : M.HISTORY_DAYS, now).map((d) => d.name));
  const wanted = new Set(M.utcDays(M.HISTORY_DAYS, now).map((d) => d.name));
  const people = { ...(history && range === "7d" ? history.people : undefined) };
  const fresh = rows.map((row) => {
    if (row.userId === "") {
      return row;
    }
    const tag = hash(row.userId);
    people[tag] = people[tag] ?? String(Object.keys(people).length + 1);
    return { ...row, userId: people[tag] };
  });
  const old = (history && range === "7d" ? history.rows : []).filter((row) => !fetched.has(row.day));
  return { at: now, people: people, rows: old.concat(fresh).filter((row) => wanted.has(row.day)) };
};

// A short non-reversible tag, only to tell people apart between downloads.
function hash(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = (h * 33 + text.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

// The connection: the key in the credential store, export calls with a one-minute cache.
M.new = function create(ctx) {
  const store = ctx.GetService("Store");
  const process = ctx.GetService("Process");
  const http = ctx.GetService("Http");
  const system = ctx.GetService("System");
  const app = ctx.GetService("App");
  let secrets = undefined;
  try {
    secrets = ctx.GetService("Secrets");
  } catch (err) {
    secrets = undefined;
  }
  // Which key is saved: an id of its own per connection, so every window notices another key. "" is none.
  const link = store.Value("console-link", "");
  const legacy = store.Value("console-key", "");
  const cache = {};
  let attempt = 0;
  const self = {};

  self.secure = function secure() {
    try {
      return secrets !== undefined && secrets.Available() === true;
    } catch (err) {
      return false;
    }
  };

  function linked() {
    const id = link.Get();
    return id !== "" && id !== REMOVING;
  }

  self.connected = function connected() {
    return linked() || legacy.Get() !== "";
  };

  // Which connection it is: the saved key's own id, or a tag of an older version's copy. Moving that copy to the
  // credential store keeps the token, so it is not taken for another key.
  function rawToken() {
    if (linked()) {
      return "L:" + link.Get();
    }
    const cipher = legacy.Get();
    return cipher === "" ? "" : "O:" + cipher.length + ":" + hash(cipher);
  }
  let lastRaw = rawToken();
  let token = lastRaw;
  let cacheVersion = token;
  self.version = function version() {
    const raw = rawToken();
    if (raw !== lastRaw) {
      lastRaw = raw;
      token = raw;
    }
    return token;
  };

  // The connection itself: clearing the mark of a removed key does not change it.
  function identity() {
    return (linked() ? link.Get() : "") + "\n" + legacy.Get();
  }

  // One change of the credential store at a time, in the order they were asked for.
  let last = Promise.resolve();
  function inTurn(work) {
    const mine = last.then(work, work);
    last = mine.then(
      () => undefined,
      () => undefined,
    );
    return mine;
  }

  // Saves the key and reads it back. Async.
  async function keep(key) {
    return self.secure() && (await secrets.SetAsync(SECRET, key)) === true && (await secrets.GetAsync(SECRET)) === key;
  }

  // Deletes the key, and keeps the mark until it is gone, so a deletion that fails is tried again at the next start.
  function remove() {
    return inTurn(async () => {
      if (link.Get() !== REMOVING || !self.secure()) {
        return;
      }
      await secrets.DeleteAsync(SECRET);
      const left = await secrets.GetAsync(SECRET);
      if ((left === null || left === undefined) && link.Get() === REMOVING) {
        link.Set("");
      }
    }).catch(() => undefined);
  }

  // The key, once read, for as long as the plugin runs: `from` says which saved one it is.
  let unlocked = undefined;

  async function decrypt(cipher) {
    if (app.Platform !== "windows") {
      return undefined;
    }
    const out = await process.RunAsync({
      program: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-Command", UNPROTECT],
      stdin: cipher,
      timeout: 60,
    });
    return out.ok && out.stdout !== "" ? out.stdout : undefined;
  }

  // The saved key, or undefined when it cannot be read now. Moves one an older version saved. Async.
  function unlock() {
    return inTurn(async () => {
      const id = link.Get();
      if (linked()) {
        if (!unlocked || unlocked.from !== id) {
          const key = await secrets.GetAsync(SECRET);
          unlocked = key ? { from: id, key: key } : undefined;
        }
        // A key already in the credential store makes an old encrypted copy useless.
        if (unlocked && legacy.Get() !== "") {
          legacy.Set("");
        }
        return unlocked ? unlocked.key : undefined;
      }
      const cipher = legacy.Get();
      if (cipher === "") {
        return undefined;
      }
      if (!unlocked || unlocked.from !== cipher) {
        const key = await decrypt(cipher);
        unlocked = key ? { from: cipher, key: key } : undefined;
      }
      if (!unlocked) {
        return undefined;
      }
      const key = unlocked.key;
      let kept = false;
      try {
        kept = await keep(key);
      } catch (err) {
        kept = false;
      }
      // Disconnected, or moved by another window, meanwhile: leave what that decided.
      if (kept && legacy.Get() === cipher) {
        const moved = self.version();
        const next = system.RandomId();
        link.Set(next);
        legacy.Set("");
        unlocked = { from: next, key: key };
        lastRaw = rawToken();
        token = moved;
      } else if (kept && !linked()) {
        link.Set(REMOVING);
        remove();
      }
      return key;
    });
  }

  async function request(key, range) {
    const res = await http.FetchAsync({
      url: EXPORT_URL + "?range=" + range,
      headers: { Authorization: "Bearer " + key, Accept: "text/csv" },
      timeout: 20,
    });
    if (!res.ok) {
      return { ok: false, error: failure(res.status), status: res.status };
    }
    return { ok: true, csv: res.text, updatedAt: system.Now() };
  }

  // Checks the key against the Console once, then saves it. Async.
  self.connect = async function connect(input) {
    const key = trimAscii(input);
    if (key === "") {
      return { ok: false, error: "empty" };
    }
    if (!self.secure()) {
      return { ok: false, error: "insecure" };
    }
    attempt += 1;
    const mine = attempt;
    const saved = identity();
    const result = await request(key, "7d");
    if (!result.ok) {
      return result;
    }
    return inTurn(async () => {
      const stale = () => mine !== attempt || identity() !== saved;
      if (stale()) {
        return { ok: false, error: "disconnected" };
      }
      const before = link.Get();
      let kept = false;
      try {
        kept = await keep(key);
      } catch (err) {
        kept = false;
      }
      if (!kept || stale()) {
        // The key may be in the credential store although nothing uses it.
        if (link.Get() === before || !linked()) {
          link.Set(REMOVING);
          remove();
        }
        return { ok: false, error: kept ? "disconnected" : "insecure" };
      }
      clear(cache);
      const id = system.RandomId();
      link.Set(id);
      legacy.Set("");
      unlocked = { from: id, key: key };
      cacheVersion = self.version();
      cache["7d"] = { at: system.Now(), result: result };
      return { ok: true };
    });
  };

  self.disconnect = function disconnect() {
    attempt += 1;
    clear(cache);
    unlocked = undefined;
    legacy.Set("");
    link.Set(REMOVING);
    remove();
  };

  // The export for a range ("7d" | "30d" | "90d"), cached for a minute unless `refresh`. Async.
  self.export = async function exportUsage(range, refresh) {
    if (!self.connected()) {
      return { ok: false, error: "disconnected" };
    }
    if (cacheVersion !== self.version()) {
      clear(cache);
      cacheVersion = self.version();
    }
    const cached = cache[range];
    if (!refresh && cached && system.Now() - cached.at < CACHE_MS) {
      return cached.result;
    }
    const key = await unlock();
    if (!self.connected()) {
      return { ok: false, error: "disconnected" };
    }
    if (!key) {
      return { ok: false, error: "unlock" };
    }
    const saved = identity();
    const result = await request(key, range);
    if (identity() !== saved) {
      return { ok: false, error: "disconnected" };
    }
    if (result.ok) {
      cacheVersion = self.version();
      cache[range] = { at: system.Now(), result: result };
    } else if (result.error === "unauthorized" || result.error === "forbidden") {
      clear(cache);
      unlocked = undefined;
    }
    return result;
  };

  if (link.Get() === REMOVING) {
    remove();
  }

  return self;
};

module.exports = M;
