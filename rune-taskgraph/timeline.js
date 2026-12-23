// Timeline: when each session of the family worked. Pure functions over the server's own timestamps:
//   rounds  [start, end][]  one per run of a session, from its prompt to its `idle` message (a resumed one has several)
//   tools   [start, end][]  one per finished or running tool call
// The view draws one section per batch: subagents that ran close together, with an axis of their own.

const Timeline = {};

/** Subagents further apart than this belong to different batches, so an idle hour never flattens the bars. */
Timeline.BATCH_GAP = 5 * 60 * 1000;
/** The least time a subagent has to run alone at the end before the panel says so. */
Timeline.ALONE_MIN = 30 * 1000;

function isTable(value) {
  return typeof value === "object" && value !== null;
}

function stamp(value) {
  return typeof value === "number" && value > 0 ? value : undefined;
}

function createdAt(message) {
  return isTable(message) && isTable(message.time) ? stamp(message.time.created) : undefined;
}

/** `[start, end]` of a session's finished rounds, from its `idle` messages and the prompts that woke it. */
Timeline.roundsOf = function roundsOf(info, idles, wakes, truncated) {
  const time = isTable(info) && isTable(info.time) ? info.time : {};
  const ends = idles.map(createdAt).filter((t) => t !== undefined).sort((a, b) => a - b);
  const starts = wakes.map(createdAt).filter((t) => t !== undefined).sort((a, b) => a - b);
  const out = [];
  ends.forEach((end, i) => {
    let start;
    if (i === 0) {
      // The page did not reach the first round: its start is unknown.
      start = truncated ? undefined : stamp(time.created);
    } else {
      const from = ends[i - 1];
      start = starts.find((t) => t >= from && t <= end);
      if (start === undefined && i === ends.length - 1 && time.busy >= from && time.busy <= end) {
        start = time.busy;
      }
    }
    if (start !== undefined && end > start) {
      out.push([start, end]);
    }
  });
  return out;
};

/** The rounds of a node to draw now: the read ones, plus the one still running (its end is `now`). */
Timeline.roundsNow = function roundsNow(node, rounds, info, now) {
  const live = node.status === "running" || node.status === "attention";
  const known = Array.isArray(rounds) ? rounds : [];
  const last = known.length > 0 ? known[known.length - 1][1] : 0;
  const busy = isTable(info) && isTable(info.time) ? stamp(info.time.busy) : undefined;
  if (!live) {
    if (known.length > 0) {
      // A round that just ended and is not read yet keeps its bar.
      return busy !== undefined && busy >= last && node.endedAt > busy ? known.concat([[busy, node.endedAt]]) : known;
    }
    return node.startedAt > 0 && node.endedAt > node.startedAt ? [[node.startedAt, node.endedAt]] : [];
  }
  const start = busy !== undefined && busy >= last ? busy : last > 0 ? last : node.startedAt;
  return start > 0 && now > start ? known.concat([[start, now]]) : known;
};

/** Adds the tool calls of `messages` to `into` (keyed by call, so a page read twice counts once). */
Timeline.absorb = function absorb(into, messages) {
  let changed = false;
  for (const message of Object.values(isTable(messages) ? messages : {})) {
    const content = isTable(message) && message.type === "assistant" && isTable(message.content) ? message.content : {};
    for (const part of Object.values(content)) {
      if (!isTable(part) || part.type !== "tool" || typeof part.id !== "string" || !isTable(part.time)) {
        continue;
      }
      const start = stamp(part.time.ran) ?? stamp(part.time.created);
      if (start === undefined) {
        continue;
      }
      const end = stamp(part.time.completed);
      const held = into[part.id];
      if (!held || held[0] !== start || held[1] !== end) {
        into[part.id] = [start, end];
        changed = true;
      }
    }
  }
  return changed;
};

/** The ids of the tool calls in `messages`, as a set. */
Timeline.callIds = function callIds(messages) {
  const out = {};
  for (const message of messages) {
    for (const part of Object.values(isTable(message) && isTable(message.content) ? message.content : {})) {
      if (isTable(part) && part.type === "tool" && typeof part.id === "string") {
        out[part.id] = true;
      }
    }
  }
  return out;
};

/** `[oldest, newest]` creation times of `messages`, or undefined when none has one. */
Timeline.spanOf = function spanOf(messages) {
  const times = messages.map(createdAt).filter((t) => t !== undefined);
  return times.length > 0 ? [Math.min(...times), Math.max(...times)] : undefined;
};

/**
 * items: { node, rounds }[] (subagents). Returns the batches, newest first:
 * { start, end, work, peak, live, rows: { node, rounds }[], last?: { node, from, alone } }
 */
Timeline.batches = function batches(items, now) {
  const spans = [];
  for (const item of items) {
    for (const round of item.rounds) {
      spans.push({ item: item, start: round[0], end: round[1] });
    }
  }
  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  let batch;
  for (const span of spans) {
    if (!batch || span.start - batch.end > Timeline.BATCH_GAP) {
      batch = { start: span.start, end: span.end, spans: [] };
      out.push(batch);
    }
    batch.end = Math.max(batch.end, span.end);
    batch.spans.push(span);
  }
  return out.map(finish).reverse();

  function finish(b) {
    const rows = [];
    const byId = {};
    let work = 0;
    let live = false;
    for (const span of b.spans) {
      const node = span.item.node;
      let row = byId[node.id];
      if (!row) {
        row = { node: node, rounds: [] };
        byId[node.id] = row;
        rows.push(row);
      }
      row.rounds.push([span.start, span.end]);
      work += span.end - span.start;
      live = live || (span.end === now && (node.status === "running" || node.status === "attention"));
    }
    return { start: b.start, end: b.end, work: work, peak: peakOf(b.spans), live: live, rows: rows, last: live ? undefined : lastOf(rows, b) };
  }
};

/** The most rounds that overlap at any moment. */
function peakOf(spans) {
  const marks = [];
  for (const span of spans) {
    marks.push([span.start, 1], [span.end, -1]);
  }
  marks.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let current = 0;
  let peak = 0;
  for (const mark of marks) {
    current += mark[1];
    peak = Math.max(peak, current);
  }
  return peak;
}

/** The subagent that set the batch's end, when it ran alone long enough for the others to be waiting on it. */
function lastOf(rows, batch) {
  if (rows.length < 2) {
    return undefined;
  }
  const endOf = (row) => row.rounds[row.rounds.length - 1][1];
  const last = rows.reduce((a, b) => (endOf(b) > endOf(a) ? b : a));
  const others = Math.max(...rows.filter((row) => row !== last).map(endOf));
  const from = others;
  // One that started after the rest ended is the next step of a chain, not the one that held them up.
  if (last.rounds[last.rounds.length - 1][0] >= others) {
    return undefined;
  }
  const alone = batch.end - from;
  if (alone < Math.max(Timeline.ALONE_MIN, (batch.end - batch.start) * 0.1)) {
    return undefined;
  }
  return { node: last.node, from: from, alone: alone };
}

const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400];

/** Axis marks `[ms since the start]` at round steps, at least `room` points apart. */
Timeline.ticks = function ticks(span, width, room) {
  if (!(span > 0) || !(width > 0)) {
    return [0];
  }
  const most = Math.max(1, Math.floor(width / room));
  const step = (STEPS.find((s) => span / (s * 1000) <= most) ?? Math.ceil(span / 1000 / most)) * 1000;
  const out = [];
  for (let t = 0; t <= span; t += step) {
    out.push(t);
  }
  return out;
};

/**
 * The marks of `spans` inside `[from, to]` on a `width` wide bar, as `[x, w]` in points. A call too short to see is a
 * hairline, and is left out when it would touch the mark before it.
 */
Timeline.marks = function marks(spans, from, to, width, now) {
  const total = to - from;
  if (!(total > 0) || !(width > 0)) {
    return [];
  }
  const out = [];
  const list = spans.filter((s) => s[0] < to && (s[1] ?? now) > from).sort((a, b) => a[0] - b[0]);
  for (const span of list) {
    const x0 = Math.max(0, ((span[0] - from) / total) * width);
    const x1 = Math.min(width, (((span[1] ?? now) - from) / total) * width);
    const x = Math.min(x0, width - 1);
    const last = out[out.length - 1];
    if (last && x < last[0] + last[1] + 2) {
      // Only a call long enough to see widens a mark: a burst of short ones must not read as minutes of tools.
      if (x1 - x0 >= 1) {
        last[1] = Math.max(last[1], x1 - last[0]);
      }
      continue;
    }
    out.push([x, Math.max(1, x1 - x)]);
  }
  return out;
};

module.exports = Timeline;
