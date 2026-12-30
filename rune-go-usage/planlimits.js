// What the Claude and GPT plan limits share: when to read them, and the views the interface draws.
//
// Limits are read only for an account connected in OpenCode, and only by asking that vendor's own program (Claude Code,
// Codex) through a documented command. The plugin never opens a login file, sees a token or calls the vendor's servers.

const model = require("./model");

const HOUR = 3_600_000;
const LENGTH = { rolling: 5 * HOUR, weekly: 7 * 24 * HOUR, monthly: 30 * 24 * HOUR };
const POLL = 600_000; // each read starts a process
const LOCATE = 60_000; // the connection is asked of the local OpenCode server
const MIN_GAP = 30_000; // between two manual reads
const MAX_BACKOFF = 3_600_000;
const WANTED = 240_000;

const M = {};

function isTable(value) {
  return typeof value === "object" && value !== null;
}

// The account's connection in a `GET /api/integration` answer, when it was made with `method`.
M.connection = function connection(json, integration, method) {
  const data = isTable(json) ? json.data : undefined;
  for (const entry of isTable(data) ? Object.values(data) : []) {
    if (isTable(entry) && entry.id === integration && Array.isArray(entry.connections)) {
      return entry.connections.find((c) => isTable(c) && c.type === "credential" && c.method === method);
    }
  }
  return undefined;
};

// Window views for `now`. A window that has not started, or whose reset passed since the last reading, counts as new.
M.windows = function windows(meters, now) {
  const go = {};
  for (const [key, m] of Object.entries(isTable(meters) ? meters : {})) {
    if (m.resetsAt === undefined) {
      go[key] = { percent: m.percent, limited: m.limited, resetsAt: now + LENGTH[key] };
    } else if (m.resetsAt <= now) {
      go[key] = { percent: 0, limited: false, resetsAt: now + LENGTH[key] };
    } else {
      go[key] = m;
    }
  }
  return model.viewWindows({ go: go }, now);
};

// How long to wait after the nth failure in a row.
M.backoff = function backoff(fails) {
  return Math.min(MAX_BACKOFF, POLL * Math.pow(2, Math.max(0, fails - 1)));
};

/**
 * `locate(get)` finds the connected account: `{ key, ... }`, or undefined when there is none; `get(path)` asks the
 * OpenCode server for the workspace. `read(target)` returns `{ meters }` or `{ error }`; "network" is tried again
 * later and later, any other error at the usual pace.
 */
M.new = function create(ctx, locate, read) {
  const server = ctx.GetService("Server");
  const system = ctx.GetService("System");
  const app = ctx.GetService("App");
  const changed = ctx.CreateSignal();
  const places = {}; // per workspace folder: the account connected there
  const readings = {}; // per account: its last reading, shared by every workspace
  let disposed = false;
  const self = { changed: changed };

  async function find(dir, place) {
    const q = dir === "" ? "" : "?location%5Bdirectory%5D=" + server.EncodeUri(dir);
    place.at = system.Now();
    const before = place.target ? place.target.key : undefined;
    const target = await locate(async (path) => {
      const res = await server.RequestAsync("GET", path + q);
      if (!res.ok) {
        throw new Error("server");
      }
      return res.json;
    });
    place.target = target;
    if (target) {
      readings[target.key] = readings[target.key] ?? { fails: 0, nextAt: 0 };
    }
    if (before !== (target ? target.key : undefined)) {
      changed.Fire();
    }
  }

  async function update(dir, place, manual) {
    if (place.busy || disposed || app.Platform !== "windows") {
      return;
    }
    place.busy = true;
    try {
      if (place.at === undefined || manual || system.Now() - place.at >= LOCATE) {
        await find(dir, place);
      }
    } catch (err) {
      // The server did not answer: keep the account last seen and ask again later.
    }
    const target = place.target;
    const reading = target ? readings[target.key] : undefined;
    const now = system.Now();
    if (reading && !disposed && !reading.loading && (now >= reading.nextAt || (manual && now - (reading.triedAt ?? 0) >= MIN_GAP))) {
      reading.loading = true;
      reading.triedAt = now;
      changed.Fire();
      let result;
      try {
        result = await read(target);
      } catch (err) {
        result = { error: "network" };
      }
      reading.loading = false;
      reading.error = result.error;
      if (result.meters) {
        reading.meters = result.meters;
        reading.updatedAt = system.Now();
      } else if (result.error !== "network") {
        // Signed out, or another account: the old figures are no longer this account's.
        reading.meters = undefined;
        reading.updatedAt = undefined;
      }
      reading.fails = result.error === "network" ? reading.fails + 1 : 0;
      reading.nextAt = system.Now() + (reading.fails > 0 ? M.backoff(reading.fails) : POLL);
      if (!disposed) {
        changed.Fire();
      }
    }
    place.busy = false;
  }

  // What a render shows: undefined when the account is not connected here, else its reading. Never awaits.
  self.want = function want(dir) {
    const key = dir ?? "";
    const place = (places[key] = places[key] ?? {});
    place.wantedAt = system.Now();
    if (place.at === undefined && !place.busy && !place.queued && !disposed) {
      place.queued = true;
      task.defer(async () => {
        place.queued = false;
        await update(key, place, false);
      });
    }
    return place.target ? readings[place.target.key] : undefined;
  };

  // What a render shows without recording a want.
  self.peek = function peek(dir) {
    const place = places[dir ?? ""];
    return place && place.target ? readings[place.target.key] : undefined;
  };

  // Reads now. Async: call it from a handler or a task.
  self.refresh = async function refresh(dir) {
    const key = dir ?? "";
    await update(key, (places[key] = places[key] ?? {}), true);
  };

  task.spawn(async () => {
    while (!disposed) {
      await task.wait(10);
      for (const [dir, place] of Object.entries(places)) {
        if (!disposed && place.at !== undefined && system.Now() - (place.wantedAt ?? 0) < WANTED) {
          await update(dir, place, false);
        }
      }
    }
  });

  ctx.Disposing.Connect(() => {
    disposed = true;
  });

  return self;
};

module.exports = M;
