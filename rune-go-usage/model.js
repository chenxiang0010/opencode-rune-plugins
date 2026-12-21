// The OpenCode Go windows as the chip, the bottom strip and the report read them.
// Ported from opencode-go-usage/src/model.ts.

const M = {};

M.WINDOWS = ["rolling", "weekly", "monthly"];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function isTable(value) {
  return typeof value === "object" && value !== null;
}

// A visibility preference: only an explicit false hides it, so a store saved before the key existed keeps it on.
M.prefShown = function prefShown(prefs, key) {
  return !(isTable(prefs) && prefs[key] === false);
};

// Luau's tonumber: numbers stay, numeric strings parse, anything else is undefined.
function toNumber(value) {
  if (typeof value === "number") {
    return Number.isNaN(value) ? undefined : value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isNaN(n) ? undefined : n;
  }
  return undefined;
}

function clamp(value, lo, hi) {
  return Math.min(hi ?? 100, Math.max(lo ?? 0, value));
}
M.clamp = clamp;

// Days in a UTC month (month 1..12; month 0 wraps to December of the previous year).
function daysInMonth(year, month) {
  if (month < 1) {
    year -= 1;
    month += 12;
  }
  const lengths = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month === 2 && ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0)) {
    return 29;
  }
  return lengths[month - 1];
}

// Days since the Unix epoch for a proleptic Gregorian date (Howard Hinnant's days_from_civil).
function daysFromCivil(y, m, d) {
  if (m <= 2) {
    y -= 1;
  }
  const era = Math.floor((y >= 0 ? y : y - 399) / 400);
  const yoe = y - era * 400;
  const mp = (((m + 9) % 12) + 12) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}
M.daysFromCivil = daysFromCivil;

// When a window started: 5 hours or 7 days before its reset, one calendar month (UTC, clamped to the shorter
// month's last day) for the monthly one.
M.windowStart = function windowStart(key, resetsAt) {
  if (key === "rolling") {
    return resetsAt - 5 * HOUR;
  }
  if (key === "weekly") {
    return resetsAt - 7 * DAY;
  }
  const t = new Date(Math.floor(resetsAt / 1000) * 1000);
  let year = t.getUTCFullYear();
  let month = t.getUTCMonth() + 1 - 1;
  if (month < 1) {
    year -= 1;
    month += 12;
  }
  const day = Math.min(t.getUTCDate(), daysInMonth(year, month));
  const msOfDay = ((resetsAt % DAY) + DAY) % DAY;
  return daysFromCivil(year, month, day) * DAY + msOfDay;
};

/**
 * @typedef {{ key: string, used: number, left: number, elapsed: number, limited: boolean, resetsAt: number,
 *   pace: string, runsOutAt: number | undefined, level: number }} WindowView
 */

// One window with T3 Code's pace reading: usage compared with how much of the window has passed.
M.viewWindow = function viewWindow(key, meter, now) {
  const used = clamp(toNumber(meter.percent) ?? 0);
  const resetsAt = toNumber(meter.resetsAt) ?? now;
  const limited = meter.limited === true;
  const start = M.windowStart(key, resetsAt);
  const length = Math.max(1, resetsAt - start);
  const elapsed = clamp(((now - start) / length) * 100);
  const delta = used - elapsed;
  const pace = limited ? "limited" : used < 1 ? "idle" : delta > 10 ? "ahead" : delta < -10 ? "under" : "even";
  // Projecting from the first sliver of a window is noise, so only project past 10% elapsed and 20% used.
  let runsOutAt = undefined;
  if (!limited && used >= 20 && used < 100 && elapsed >= 10) {
    const perMs = used / Math.max(1, now - start);
    const at = now + (100 - used) / perMs;
    if (at < resetsAt) {
      runsOutAt = at;
    }
  }
  const level = limited || used >= 90 ? 2 : used >= 75 || (runsOutAt !== undefined && used >= 50) ? 1 : 0;
  return {
    key: key,
    used: used,
    left: 100 - used,
    elapsed: elapsed,
    limited: limited,
    resetsAt: resetsAt,
    pace: pace,
    runsOutAt: runsOutAt,
    level: level,
  };
};

M.viewWindows = function viewWindows(info, now) {
  const go = isTable(info) ? info.go : undefined;
  if (!isTable(go)) {
    return [];
  }
  const out = [];
  for (const key of M.WINDOWS) {
    if (isTable(go[key])) {
      out.push(M.viewWindow(key, go[key], now));
    }
  }
  return out;
};

// The window that binds first: a limited one, else the fullest, else the one that runs out soonest.
M.tightest = function tightest(windows) {
  const list = [...windows];
  function less(a, b) {
    if (a.limited !== b.limited) {
      return a.limited;
    }
    if (a.level !== b.level) {
      return a.level > b.level;
    }
    if (a.used !== b.used) {
      return a.used > b.used;
    }
    return (a.runsOutAt ?? Infinity) < (b.runsOutAt ?? Infinity);
  }
  list.sort((a, b) => (less(a, b) ? -1 : less(b, a) ? 1 : 0));
  return list[0];
};

// The percentage a window shows in `mode` ("used" | "remaining"). A limited window is all used.
M.shownPercent = function shownPercent(view, mode) {
  if (view.limited) {
    return mode === "used" ? 100 : 0;
  }
  return clamp(mode === "used" ? view.used : view.left);
};

// Tone from what is used, whatever it shows: watch from 70%, critical from 90% or limited.
M.usedTone = function usedTone(view) {
  if (view.limited || view.used >= 90) {
    return "danger";
  }
  return view.used >= 70 ? "warning" : undefined;
};

// The header chip's two readings: the tighter of 5-hour and weekly, and the monthly one.
// Returns [short, month] (the Luau returned two values).
M.chipReadings = function chipReadings(windows) {
  const short = [];
  let month = undefined;
  for (const w of windows) {
    if (w.key === "monthly") {
      month = w;
    } else {
      short.push(w);
    }
  }
  return [M.tightest(short), month];
};

// "3h 12m", "2d 4h", "45m", "<1m".
M.duration = function duration(ms) {
  if (ms < 60_000) {
    return "<1m";
  }
  const minutes = Math.floor(ms / 60_000 + 0.5);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${mins}m`;
};

M.levelColor = function levelColor(level) {
  return level >= 2 ? "status-danger" : level === 1 ? "status-warning" : "icon-base";
};

// Tone for `ui.progressBar` (accent, success, warning, danger or neutral), same thresholds as levelColor.
M.levelTone = function levelTone(level) {
  return level >= 2 ? "danger" : level === 1 ? "warning" : "neutral";
};

module.exports = M;
