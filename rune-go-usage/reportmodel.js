// The usage report's arithmetic: time buckets, per-provider series, list-price value and cache savings, and the
// chart's geometry. Ported from opencode-go-usage/src/report-model.ts.
//
// Port note: arrays are 0-based here. `stats[index - 1]` / `values[index - 1]` hold the Luau's 1-based bucket `index`.

const M = {};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function isTable(value) {
  return typeof value === "object" && value !== null;
}

// The values of a JSON list (or of a keyed table), as the Luau's generic `for _, v in t` walked them.
function vals(t) {
  if (Array.isArray(t)) {
    return t;
  }
  return isTable(t) ? Object.values(t) : [];
}

// Psychoscript's Date has no local time zone (getTimezoneOffset() is 0, local getters read UTC), so the local offset
// comes from the host: report.js calls setUtcOffset((ms) => System.UtcOffset(ms)) once. Without it, UTC is used.
let utcOffsetSeconds = () => 0;
M.setUtcOffset = function setUtcOffset(fn) {
  if (typeof fn === "function") {
    utcOffsetSeconds = (ms) => {
      try {
        const n = Number(fn(ms));
        return Number.isFinite(n) ? n : 0;
      } catch (e) {
        return 0;
      }
    };
  }
};

// Local midnight of the day holding `ms` (os.date("*t") / os.time in the Luau).
function localMidnight(ms) {
  const at = Math.floor(ms / 1000) * 1000;
  const offset = utcOffsetSeconds(at) * 1000;
  const localDay = Math.floor((at + offset) / DAY) * DAY;
  // The offset at midnight itself, in case a DST change falls inside the day.
  return localDay - utcOffsetSeconds(localDay - offset) * 1000;
}
M.localMidnight = localMidnight;

// Hourly buckets for the past 24 hours; local-midnight days for the rest, the last one ending now.
M.buckets = function buckets(range, now) {
  const list = [];
  if (range === "day") {
    const hour = Math.floor(now / HOUR) * HOUR;
    for (let index = 23; index >= 0; index--) {
      const from = hour - index * HOUR;
      list.push({ from: from, to: index === 0 ? now : from + HOUR });
    }
    return list;
  }
  const days = range === "week" ? 7 : range === "month" ? 30 : 90;
  const today = localMidnight(now);
  for (let index = days - 1; index >= 0; index--) {
    // Noon of each day, floored to its midnight, so a DST change never skips or doubles a day.
    const from = localMidnight(today - index * DAY + 12 * HOUR);
    const to = localMidnight(from + DAY + 12 * HOUR);
    list.push({ from: from, to: Math.min(to, now) });
  }
  return list;
};

// Where the first of `buckets(range, now)` starts, without working out the others.
M.firstBucket = function firstBucket(range, now) {
  if (range === "day") {
    return Math.floor(now / HOUR) * HOUR - 23 * HOUR;
  }
  const days = range === "week" ? 7 : range === "month" ? 30 : 90;
  return localMidnight(localMidnight(now) - (days - 1) * DAY + 12 * HOUR);
};

// Every token the provider processed: fresh input, output, reasoning and cache traffic.
M.processed = function processed(tokens) {
  if (!isTable(tokens)) {
    return 0;
  }
  const cache = isTable(tokens.cache) ? tokens.cache : {};
  return (tokens.input ?? 0) + (tokens.output ?? 0) + (tokens.reasoning ?? 0) + (cache.read ?? 0) + (cache.write ?? 0);
};

// A model's list price per million tokens (its base tier), or undefined.
function listPrice(found) {
  if (!isTable(found.cost)) {
    return undefined;
  }
  let cost = undefined;
  for (const tier of vals(found.cost)) {
    if (isTable(tier) && (tier.tier === undefined || tier.tier === null)) {
      cost = tier;
      break;
    }
  }
  cost = cost ?? (Array.isArray(found.cost) ? found.cost[0] : undefined);
  if (!isTable(cost)) {
    return undefined;
  }
  const cache = isTable(cost.cache) ? cost.cache : {};
  return { input: cost.input ?? 0, output: cost.output ?? 0, cacheRead: cache.read ?? 0, cacheWrite: cache.write ?? 0 };
}

// The model list indexed: `price(providerID, id)` and `name(providerID, id)`, each undefined for a model it does not
// have. The first of two entries with the same id counts, as in the list.
M.catalog = function catalog(models) {
  const own = new Map();
  const byId = new Map();
  for (const m of vals(models)) {
    const key = m.providerID + "\0" + m.id;
    if (!own.has(key)) {
      own.set(key, m);
    }
    if (!byId.has(m.id)) {
      byId.set(m.id, m);
    }
  }
  const prices = new Map();
  return {
    price: (providerID, id) => {
      const key = providerID + "\0" + id;
      if (!prices.has(key)) {
        // A Console export names Go models under its own provider id; fall back to the model id alone.
        const found = own.get(key) ?? byId.get(id);
        prices.set(key, found ? listPrice(found) : undefined);
      }
      return prices.get(key);
    },
    name: (providerID, id) => {
      const found = providerID === "" ? byId.get(id) : own.get(providerID + "\0" + id);
      return found ? found.name ?? undefined : undefined;
    },
  };
};

function listValue(tokens, price) {
  if (!price) {
    return 0;
  }
  return (
    ((tokens.input ?? 0) * price.input +
      ((tokens.output ?? 0) + (tokens.reasoning ?? 0)) * price.output +
      (tokens.cache.read ?? 0) * price.cacheRead +
      (tokens.cache.write ?? 0) * price.cacheWrite) /
    1_000_000
  );
}

function cacheSavings(tokens, price) {
  if (!price) {
    return 0;
  }
  return ((tokens.cache.read ?? 0) * Math.max(0, price.input - price.cacheRead)) / 1_000_000;
}

// Local stats are valued at list price; a Console export carries what was actually charged.
M.valuation = function valuation(kind, pricing) {
  function price(usage) {
    return pricing(usage.model.providerID, usage.model.id);
  }
  if (kind === "console") {
    return {
      value: (usage) => usage.cost ?? 0,
      savings: (usage) => cacheSavings(usage.tokens, price(usage)),
      priced: () => true,
      free: (usage) => (usage.cost ?? 0) === 0,
    };
  }
  if (kind === "all") {
    const charged = M.valuation("console", pricing);
    const listed = M.valuation("local", pricing);
    const pick = (usage) => (usage.listed ? listed : charged);
    return {
      value: (usage) => pick(usage).value(usage),
      savings: (usage) => pick(usage).savings(usage),
      priced: (usage) => pick(usage).priced(usage),
      free: (usage) => pick(usage).free(usage),
    };
  }
  return {
    value: (usage) => listValue(usage.tokens, price(usage)),
    savings: (usage) => cacheSavings(usage.tokens, price(usage)),
    priced: (usage) => price(usage) !== undefined,
    free: (usage) => {
      const p = price(usage);
      return p !== undefined && p.input === 0 && p.output === 0;
    },
  };
};

// Zen (`opencode`) and Go (`opencode-go`) count as one provider.
M.OPENCODE = "opencode";
// Subscriptions read as one provider each, whichever of its ids a model ran through.
M.CLAUDE = "claude";
M.GPT = "gpt";
const FAMILIES = {
  "opencode-go": M.OPENCODE,
  "claude-agent": M.CLAUDE,
  anthropic: M.CLAUDE,
  openai: M.GPT,
  "openai-codex": M.GPT,
};
// Providers served from this computer or its network read as one: "Local".
M.LOCAL = "local";
let localIds = new Set();
const PRIVATE_HOST = /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[^/:]+\.local([:/]|$))/i;
// Which providers read as "Local"; a report grouped by family is out of date once this changes.
let families = 0;
M.families = function familiesVersion() {
  return families;
};
// `providers` is a `GET /api/provider` list; report.js passes each new one.
M.setProviders = function setProviders(providers) {
  const next = new Set(vals(providers).filter((p) => isTable(p) && isTable(p.settings) && PRIVATE_HOST.test(String(p.settings.baseURL ?? ""))).map((p) => p.id));
  if (next.size !== localIds.size || [...next].some((id) => !localIds.has(id))) {
    families += 1;
  }
  localIds = next;
};
M.providerKey = function providerKey(providerID) {
  return FAMILIES[providerID] ?? (localIds.has(providerID) ? M.LOCAL : providerID);
};

/**
 * One report from several sources over the same UTC days. With a Console report, OpenCode's own usage comes from it
 * (every device, as charged) and is left out of this computer's; without one, this computer's counts whole. `files`
 * is a list of usages per day, read from Codex's and Claude Code's own files. Everything that is not the Console's is marked `listed`: valued at list price.
 */
M.merge = function merge(starts, consoleReport, localReport, files) {
  const at = (report, from) => (report ? report.perDay[report.starts.indexOf(from)] : undefined);
  const byModel = {};
  const whole = { steps: 0, sessions: 0, activeDays: 0, streak: 0, models: [], tools: { mode: "none" } };
  const perDay = starts.map((from, day) => {
    const models = [];
    const add = (usage, listed) => models.push({ ...usage, listed: listed });
    const charged = at(consoleReport, from);
    for (const usage of vals(charged ? charged.models : undefined)) {
      add(usage, false);
    }
    const local = at(localReport, from);
    for (const usage of vals(isTable(local) ? local.models : undefined)) {
      if (!consoleReport || M.providerKey(usage.model.providerID) !== M.OPENCODE) {
        add(usage, true);
      }
    }
    for (const usage of vals(files ? files[day] : undefined)) {
      add(usage, true);
    }
    let steps = 0;
    for (const usage of models) {
      const t = usage.tokens;
      const key = [usage.listed, usage.model.providerID, usage.model.id, usage.model.variant ?? ""].join("\0");
      let sum = byModel[key];
      if (!sum) {
        sum = { model: usage.model, listed: usage.listed, steps: 0, cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } } };
        byModel[key] = sum;
        whole.models.push(sum);
      }
      steps += usage.steps ?? 0;
      sum.steps += usage.steps ?? 0;
      sum.cost += usage.cost ?? 0;
      sum.tokens.input += t.input ?? 0;
      sum.tokens.output += t.output ?? 0;
      sum.tokens.reasoning += t.reasoning ?? 0;
      sum.tokens.cache.read += t.cache.read ?? 0;
      sum.tokens.cache.write += t.cache.write ?? 0;
    }
    whole.steps += steps;
    whole.activeDays += steps > 0 ? 1 : 0;
    whole.streak = steps > 0 ? whole.streak + 1 : 0;
    return { steps: steps, models: models };
  });
  return { whole: whole, perDay: perDay, starts: starts, count: starts.length };
};

// The provider families a report has usage from.
M.providersIn = function providersIn(report) {
  const keys = [];
  for (const usage of isTable(report) ? vals(report.whole.models) : []) {
    const key = M.providerKey(usage.model.providerID);
    if (!keys.includes(key)) {
      keys.push(key);
    }
  }
  return keys;
};

// The report with only the chosen provider families. Sessions and tools are not split by provider, so tools go.
M.only = function only(report, chosen) {
  const keep = (usage) => chosen.includes(M.providerKey(usage.model.providerID));
  let steps = 0;
  let activeDays = 0;
  let streak = 0;
  const perDay = report.perDay.map((day) => {
    const models = isTable(day) ? vals(day.models).filter(keep) : [];
    const n = models.reduce((sum, usage) => sum + (usage.steps ?? 0), 0);
    steps += n;
    activeDays += models.length > 0 ? 1 : 0;
    streak = models.length > 0 ? streak + 1 : 0;
    return { steps: n, models: models };
  });
  const whole = { ...report.whole, models: vals(report.whole.models).filter(keep), steps: steps, activeDays: activeDays, streak: streak, tools: { mode: "none" } };
  return { whole: whole, perDay: perDay, starts: report.starts, count: report.count ?? report.starts.length, range: report.range, utc: report.utc };
};

M.measure = function measure(usage, metric, valuation) {
  return metric === "tokens" ? M.processed(usage.tokens) : valuation.value(usage);
};

// One series per provider across the buckets, largest first; past `max` providers the rest fold into "other",
// except Claude and GPT, which always keep their own.
M.providerSeries = function providerSeries(stats, count, metric, valuation, max) {
  const limit = max ?? 3;
  const byProvider = {};
  const valid = new Array(count);
  for (let index = 1; index <= count; index++) {
    const bucket = stats[index - 1];
    valid[index - 1] = isTable(bucket);
    if (isTable(bucket) && isTable(bucket.models)) {
      for (const usage of vals(bucket.models)) {
        const key = M.providerKey(usage.model.providerID);
        let values = byProvider[key];
        if (!values) {
          values = new Array(count).fill(0);
          byProvider[key] = values;
        }
        values[index - 1] += M.measure(usage, metric, valuation);
      }
    }
  }
  const all = [];
  for (const [key, values] of Object.entries(byProvider)) {
    let total = 0;
    for (let i = 0; i < count; i++) {
      // A bucket that failed to load is missing, not a day at zero.
      if (!valid[i]) {
        values[i] = null;
      }
      if (typeof values[i] === "number") {
        total += values[i];
      }
    }
    all.push({ key: key, values: values, total: total });
  }
  all.sort((a, b) => (a.total > b.total ? -1 : b.total > a.total ? 1 : 0));
  if (all.length <= limit + 1) {
    return all;
  }
  const kept = [];
  const other = new Array(count).fill(0);
  let otherTotal = 0;
  for (const [i0, series] of all.entries()) {
    if (i0 + 1 <= limit || series.key === M.CLAUDE || series.key === M.GPT) {
      kept.push(series);
    } else {
      for (const [j, v] of series.values.entries()) {
        if (typeof v !== "number") {
          other[j] = null;
        } else if (other[j] !== null) {
          other[j] += v;
          otherTotal += v;
        }
      }
    }
  }
  if (otherTotal > 0) {
    kept.push({ key: "other", values: other, total: otherTotal });
  }
  return kept;
};

// One model's usage, whichever providers and variants it ran through, with its value.
M.modelRows = function modelRows(stats, valuation) {
  const groups = {};
  const order = [];
  for (const usage of isTable(stats) && isTable(stats.models) ? vals(stats.models) : []) {
    const id = usage.model.id;
    if (!groups[id]) {
      groups[id] = [];
      order.push(id);
    }
    groups[id].push(usage);
  }
  const rows = [];
  for (const id of order) {
    const usages = groups[id];
    const tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } };
    const byProvider = {};
    const byRaw = {};
    const byVariant = {};
    let steps = 0;
    let cost = 0;
    let value = 0;
    let priced = false;
    let free = true;
    for (const usage of usages) {
      const t = usage.tokens;
      tokens.input += t.input ?? 0;
      tokens.output += t.output ?? 0;
      tokens.reasoning += t.reasoning ?? 0;
      tokens.cache.read += t.cache.read ?? 0;
      tokens.cache.write += t.cache.write ?? 0;
      steps += usage.steps ?? 0;
      cost += usage.cost ?? 0;
      value += valuation.value(usage);
      priced = priced || valuation.priced(usage);
      free = free && valuation.free(usage);
      const family = M.providerKey(usage.model.providerID);
      byProvider[family] = (byProvider[family] ?? 0) + M.processed(t);
      byRaw[usage.model.providerID] = (byRaw[usage.model.providerID] ?? 0) + M.processed(t);
      const variant = usage.model.variant ?? "default";
      byVariant[variant] = (byVariant[variant] ?? 0) + (usage.steps ?? 0);
    }
    function sortedKeys(map) {
      const keys = Object.keys(map);
      keys.sort((a, b) => (map[a] > map[b] ? -1 : map[b] > map[a] ? 1 : 0));
      return keys;
    }
    const variants = [];
    const variantKeys = sortedKeys(byVariant);
    if (variantKeys.length > 1) {
      for (const name of variantKeys) {
        variants.push({ name: name, steps: byVariant[name] });
      }
    }
    rows.push({
      id: id,
      providerID: sortedKeys(byRaw)[0] ?? "",
      providerIDs: sortedKeys(byProvider),
      variants: variants,
      tokens: tokens,
      steps: steps,
      cost: cost,
      value: value,
      priced: priced,
      free: free,
    });
  }
  return rows;
};

M.totals = function totals(stats, valuation) {
  const sum = { processed: 0, cachedInput: 0, uncachedInput: 0, output: 0, reasoning: 0, cacheWrite: 0, value: 0, listed: 0, savings: 0 };
  for (const usage of isTable(stats) && isTable(stats.models) ? vals(stats.models) : []) {
    const t = usage.tokens;
    sum.processed += M.processed(t);
    sum.cachedInput += t.cache.read ?? 0;
    sum.uncachedInput += t.input ?? 0;
    sum.output += t.output ?? 0;
    sum.reasoning += t.reasoning ?? 0;
    sum.cacheWrite += t.cache.write ?? 0;
    sum.value += valuation.value(usage);
    sum.listed += usage.listed ? valuation.value(usage) : 0;
    sum.savings += valuation.savings(usage);
  }
  return sum;
};

// Prompt cache hit rate as a percentage (0–100), or undefined when no cache traffic was reported.
M.cacheHitRate = function cacheHitRate(cached, uncached, write) {
  const c = cached ?? 0;
  const w = write ?? 0;
  if (c <= 0 && w <= 0) {
    return undefined;
  }
  const denom = c + (uncached ?? 0) + w;
  if (denom <= 0) {
    return undefined;
  }
  return (c / denom) * 100;
};

function fmt(n) {
  return n.toFixed(2);
}

// A smooth SVG path with monotone cubic interpolation (Fritsch-Carlson): no overshoot below zero.
// `points` is a list of [x, y] pairs.
M.monotonePath = function monotonePath(points) {
  const n = points.length;
  if (n === 0) {
    return "";
  }
  if (n === 1) {
    return `M${fmt(points[0][0])},${fmt(points[0][1])}`;
  }
  // 1-based scratch arrays, as in the Luau.
  const dx = [];
  const slope = [];
  for (let i = 1; i <= n - 1; i++) {
    dx[i] = points[i][0] - points[i - 1][0];
    slope[i] = (points[i][1] - points[i - 1][1]) / (dx[i] !== 0 ? dx[i] : 1);
  }
  const tangent = [];
  tangent[1] = slope[1];
  for (let i = 2; i <= n - 1; i++) {
    const a = slope[i - 1];
    const b = slope[i];
    if (a * b <= 0) {
      tangent[i] = 0;
    } else {
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      tangent[i] = (w1 + w2) / (w1 / a + w2 / b);
    }
  }
  tangent[n] = slope[n - 1];
  const parts = [`M${fmt(points[0][0])},${fmt(points[0][1])}`];
  for (let i = 1; i <= n - 1; i++) {
    const x0 = points[i - 1][0];
    const y0 = points[i - 1][1];
    const x1 = points[i][0];
    const y1 = points[i][1];
    const h = dx[i] / 3;
    parts.push(`C${fmt(x0 + h)},${fmt(y0 + tangent[i] * h)},${fmt(x1 - h)},${fmt(y1 - tangent[i + 1] * h)},${fmt(x1)},${fmt(y1)}`);
  }
  return parts.join("");
};

// A "nice" axis maximum and its ticks: 1, 2, 2.5 or 5 times a power of ten, in `count` steps.
// Returns [top, ticks] (the Luau returned two values).
M.niceTicks = function niceTicks(max, count) {
  const steps = count ?? 3;
  if (max <= 0) {
    return [1, [0, 1]];
  }
  const raw = max / steps;
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  let step = 10 * power;
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * power >= raw) {
      step = m * power;
      break;
    }
  }
  const top = step * Math.ceil(max / step);
  const ticks = [];
  let value = 0;
  while (value <= top + step / 2) {
    ticks.push(value);
    value += step;
  }
  return [top, ticks];
};

module.exports = M;
