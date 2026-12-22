// OpenCode Console usage export (https://opencode.ai/docs/console/api/usage-export/).
// Ported from opencode-go-usage/src/console.ts and main.ts.
//
// In OpenCode Desktop the key lived in Electron's main process, encrypted with safeStorage (DPAPI on Windows). Rune
// has no keychain service, so this does what safeStorage did on Windows: the key is encrypted with DPAPI for the
// current Windows user by a PowerShell child (the key travels over stdin, never in arguments), and only that
// ciphertext is saved in the plugin's store. It is decrypted the same way at the first export call and held in memory while the plugin runs. On other
// platforms nothing is stored, as Desktop refused to keep a key without a real keychain. The key is never logged.

const EXPORT_URL = "https://opencode.ai/console/api/v2/usage/export";
const CACHE_MS = 60_000;

const M = {};
M.KEYS_DOCS = "https://opencode.ai/docs/console/api/usage-export/";

const PROTECT =
  "Add-Type -AssemblyName System.Security; $t=[Console]::In.ReadToEnd().Trim(); " +
  "$b=[Text.Encoding]::UTF8.GetBytes($t); " +
  "[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser')))";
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
  for (const line of String(csv).match(/[^\r\n]+/g) ?? []) {
    if (/\S/.test(line)) {
      lines.push(line);
    }
  }
  if (lines.length === 0) {
    return [];
  }
  // Column positions are 0-based here.
  const columns = {};
  for (const [index, name] of splitLine(lines[0]).entries()) {
    columns[trimAscii(name)] = index;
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

// The connection: DPAPI-encrypted key in the store, export calls with a one-minute cache.
M.new = function create(ctx) {
  const store = ctx.GetService("Store");
  const process = ctx.GetService("Process");
  const http = ctx.GetService("Http");
  const system = ctx.GetService("System");
  const app = ctx.GetService("App");
  const saved = store.Value("console-key", "");
  const cache = {};
  let cacheVersion = saved.Version();
  let attempt = 0;
  const self = {};

  self.secure = function secure() {
    return app.Platform === "windows";
  };

  self.connected = function connected() {
    return saved.Get() !== "";
  };

  self.version = function version() {
    return saved.Version();
  };

  // The key, once unlocked, for as long as the plugin runs: starting PowerShell takes seconds.
  let unlocked = undefined;

  async function powershell(script, input) {
    const out = await process.RunAsync({
      program: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-Command", script],
      stdin: input,
      timeout: 60,
    });
    if (!out.ok || out.stdout === "") {
      return undefined;
    }
    return out.stdout;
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

  // Checks the key against the Console once, then keeps only its DPAPI ciphertext. Async.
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
    const savedVersion = saved.Version();
    const result = await request(key, "7d");
    if (!result.ok) {
      return result;
    }
    const encrypted = await powershell(PROTECT, key);
    if (!encrypted) {
      return { ok: false, error: "insecure" };
    }
    if (mine !== attempt || saved.Version() !== savedVersion) {
      return { ok: false, error: "disconnected" };
    }
    clear(cache);
    saved.Set(encrypted);
    cacheVersion = saved.Version();
    cache["7d"] = { at: system.Now(), result: result };
    return { ok: true };
  };

  self.disconnect = function disconnect() {
    attempt += 1;
    clear(cache);
    unlocked = undefined;
    saved.Set("");
  };

  // The export for a range ("7d" | "30d" | "90d"), cached for a minute unless `refresh`. Async.
  self.export = async function exportUsage(range, refresh) {
    const encrypted = saved.Get();
    const version = saved.Version();
    if (cacheVersion !== version) {
      clear(cache);
      cacheVersion = version;
    }
    if (encrypted === "") {
      return { ok: false, error: "disconnected" };
    }
    const cached = cache[range];
    if (!refresh && cached && system.Now() - cached.at < CACHE_MS) {
      return cached.result;
    }
    if (!unlocked || unlocked.cipher !== encrypted) {
      const key = await powershell(UNPROTECT, encrypted);
      if (!key) {
        return { ok: false, error: "unlock" };
      }
      unlocked = { cipher: encrypted, key: key };
    }
    const result = await request(unlocked.key, range);
    if (saved.Version() !== version) {
      return { ok: false, error: "disconnected" };
    }
    if (result.ok) {
      cache[range] = { at: system.Now(), result: result };
    } else if (result.error === "unauthorized" || result.error === "forbidden") {
      clear(cache);
      unlocked = undefined;
    }
    return result;
  };

  return self;
};

module.exports = M;
