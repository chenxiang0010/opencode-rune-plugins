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

// Every token the provider processed: fresh input, output, reasoning and cache traffic.
M.processed = function processed(tokens) {
  if (!isTable(tokens)) {
    return 0;
  }
  const cache = isTable(tokens.cache) ? tokens.cache : {};
  return (tokens.input ?? 0) + (tokens.output ?? 0) + (tokens.reasoning ?? 0) + (cache.read ?? 0) + (cache.write ?? 0);
};

// The model's list price per million tokens (its base tier), or undefined.
M.priceOf = function priceOf(models, providerID, id) {
  let found = undefined;
  for (const m of vals(models)) {
    if (m.providerID === providerID && m.id === id) {
      found = m;
      break;
    }
  }
  if (!found) {
    // A Console export names Go models under its own provider id; fall back to the model id alone.
    for (const m of vals(models)) {
      if (m.id === id) {
        found = m;
        break;
      }
    }
  }
  if (!found || !isTable(found.cost)) {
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
M.providerKey = function providerKey(providerID) {
  return providerID === "opencode-go" ? M.OPENCODE : providerID;
};

M.measure = function measure(usage, metric, valuation) {
  return metric === "tokens" ? M.processed(usage.tokens) : valuation.value(usage);
};

// One series per provider across the buckets, largest first; past `max` providers the rest fold into "other".
M.providerSeries = function providerSeries(stats, count, metric, valuation, max) {
  const limit = max ?? 3;
  const byProvider = {};
  for (let index = 1; index <= count; index++) {
    const bucket = stats[index - 1];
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
    for (const v of values) {
      total += v;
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
    if (i0 + 1 <= limit) {
      kept.push(series);
    } else {
      for (const [j, v] of series.values.entries()) {
        other[j] += v;
        otherTotal += v;
      }
    }
  }
  kept.push({ key: "other", values: other, total: otherTotal });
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
  const sum = { processed: 0, cachedInput: 0, uncachedInput: 0, output: 0, reasoning: 0, cacheWrite: 0, value: 0, savings: 0 };
  for (const usage of isTable(stats) && isTable(stats.models) ? vals(stats.models) : []) {
    const t = usage.tokens;
    sum.processed += M.processed(t);
    sum.cachedInput += t.cache.read ?? 0;
    sum.uncachedInput += t.input ?? 0;
    sum.output += t.output ?? 0;
    sum.reasoning += t.reasoning ?? 0;
    sum.cacheWrite += t.cache.write ?? 0;
    sum.value += valuation.value(usage);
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
