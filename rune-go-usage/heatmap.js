// The contribution graph's arithmetic (panel.tsx): 52 full weeks back plus this one, Sunday first, in UTC. Days are counted
// from the Unix epoch.

const M = {};

const DAY = 86_400_000;
const WEEKS = 51;

// 0 for Sunday. 1970-01-01 was a Thursday.
function weekday(day) {
  return (((day + 4) % 7) + 7) % 7;
}

// The graph's first day: the Sunday of this week, then 51 weeks back.
M.firstDay = function firstDay(now) {
  const today = Math.floor(now / DAY);
  return today - weekday(today) - WEEKS * 7;
};

// Steps per "YYYY-MM-DD". The Console covers every device and this computer only its own, so the larger count of a day
// is the whole one (panel.tsx's mergeActivityDays).
M.counts = function counts(activity, rows) {
  const steps = new Map();
  for (const day of activity) {
    if (typeof day.date === "string") {
      steps.set(day.date, day.steps ?? 0);
    }
  }
  const remote = new Map();
  for (const row of rows) {
    if (row.day !== "") {
      remote.set(row.day, (remote.get(row.day) ?? 0) + row.requests);
    }
  }
  for (const [date, count] of remote) {
    steps.set(date, Math.max(steps.get(date) ?? 0, count));
  }
  return steps;
};

/**
 * The columns to draw: `{ weeks: { days: { at, steps, level }[], month? }[], total, first }`. `at` is the day's UTC midnight,
 * `level` 0 to 4 against the busiest day, `first` the first day with steps. `monthLabel(ms)` names a day's month.
 */
M.weeks = function weeks(counts, today, monthLabel) {
  const first = M.firstDay(today * DAY);
  // Runs to the Saturday that closes this week, so the last column is as tall as the rest: days still to come draw as
  // empty squares rather than a ragged edge.
  const last = today - weekday(today) + 6;
  const days = [];
  let peak = 1;
  let total = 0;
  let from = undefined;
  for (let day = first; day <= last; day++) {
    const at = day * DAY;
    const steps = counts.get(new Date(at).toISOString().slice(0, 10)) ?? 0;
    peak = Math.max(peak, steps);
    total += steps;
    if (from === undefined && steps > 0) {
      from = at;
    }
    days.push({ at: at, steps: steps, level: 0 });
  }
  for (const day of days) {
    day.level = day.steps === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((day.steps / peak) * 4)));
  }
  const columns = [];
  // A month's name on the first column that starts it, three columns clear of the last one.
  let lastMonth = "";
  let lastLabel = 0;
  for (let index = 0; index * 7 < days.length; index++) {
    const week = { days: days.slice(index * 7, index * 7 + 7) };
    const at = week.days[0].at;
    if (index === 0 || (new Date(at).getUTCDate() <= 7 && index - lastLabel >= 3)) {
      const name = monthLabel(at);
      if (name !== lastMonth) {
        week.month = name;
        lastMonth = name;
        lastLabel = index;
      }
    }
    columns.push(week);
  }
  return { weeks: columns, total: total, first: from };
};

module.exports = M;
