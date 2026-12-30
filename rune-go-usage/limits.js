// One shared Go limits reading per workspace folder, so the header chip, the bottom strip and the report agree and
// the account is asked once. Ported from opencode-go-usage/src/store.ts.
//
// Renders call `want(dir, interval)`: it never awaits, it only records that something on screen shows the reading.
// One background loop refreshes readings that were wanted recently and are older than their interval. Renders run
// only while shown and our signal re-runs them after each refresh, so polling stops by itself once nothing shows it.

const SLOW = 120; // seconds: the header chip and the bottom strip
const FAST = 30; // seconds: the open report
// A failed read waits 60 s, then 2, 4 and 8 min, capped at 15 min. A 404 stops polling until a manual refresh.
const BACKOFF_BASE = 60; // seconds
const BACKOFF_MAX = 15 * 60; // seconds
const MAX_ENTRIES = 64;
const IDLE_MS = 24 * 60 * 60 * 1000;

/**
 * @typedef {{ info?: any, error?: string, status?: number, loading: boolean, updatedAt?: number, wantedAt: number,
 *   fastAt: number, errorAt?: number, backoff?: number, stopped?: boolean, again?: boolean }} Entry
 * `fastAt`: the last time a fast reader (the open report) wanted it.
 * `errorAt`: when the last failed read happened; `backoff`: seconds before retrying it; `stopped`: a 404
 * stopped polling until a manual refresh.
 */

const Limits = {};
Limits.SLOW = SLOW;
Limits.FAST = FAST;

function isTable(value) {
  return typeof value === "object" && value !== null;
}

Limits.new = function create(ctx) {
  const server = ctx.GetService("Server");
  const system = ctx.GetService("System");
  const changed = ctx.CreateSignal();
  const entries = {};
  let disposed = false;

  const self = {};
  self.changed = changed;

  function lastUsed(e) {
    return Math.max(e.wantedAt ?? 0, e.updatedAt ?? 0, e.errorAt ?? 0, e.fastAt ?? 0);
  }

  function pruneEntries(keepKey) {
    const now = system.Now();
    for (const [key, e] of Object.entries(entries)) {
      if (key !== keepKey && !e.loading && now - lastUsed(e) > IDLE_MS) {
        delete entries[key];
      }
    }
    const keys = Object.keys(entries);
    if (keys.length < MAX_ENTRIES) {
      return;
    }
    keys.sort((a, b) => lastUsed(entries[a]) - lastUsed(entries[b]));
    let count = keys.length;
    for (const key of keys) {
      if (count < MAX_ENTRIES) {
        break;
      }
      if (key === keepKey || entries[key].loading) {
        continue;
      }
      delete entries[key];
      count -= 1;
    }
  }

  function entryFor(dir) {
    let e = entries[dir];
    if (!e) {
      pruneEntries(dir);
      e = { loading: false, wantedAt: 0, fastAt: 0 };
      entries[dir] = e;
    }
    return e;
  }

  async function read(dir, manual) {
    const e = entryFor(dir);
    if (manual) {
      // A manual refresh clears the failure backoff and any 404 stop.
      e.errorAt = undefined;
      e.backoff = undefined;
      e.stopped = false;
    }
    if (disposed) {
      return;
    }
    if (e.loading) {
      // Asked by hand while a read is on its way: ask again when that one ends.
      e.again = e.again || manual;
      return;
    }
    e.loading = true;
    let path = "/api/experimental/usage/limits";
    if (dir !== "") {
      path += "?location%5Bdirectory%5D=" + server.EncodeUri(dir);
    }
    let ok = true;
    let res = undefined;
    try {
      res = await server.RequestAsync("GET", path);
    } catch (err) {
      ok = false;
    }
    e.loading = false;
    if (disposed) {
      return;
    }
    if (ok && res.ok && isTable(res.json)) {
      e.info = res.json.data;
      e.error = undefined;
      e.status = res.status;
      e.updatedAt = system.Now();
      e.errorAt = undefined;
      e.backoff = undefined;
      e.stopped = false;
    } else {
      e.error = ok ? res.error ?? String(res.status) : "request";
      e.status = ok ? res.status : 0;
      // Keep the last good reading; a failure is retried with an exponential backoff.
      e.updatedAt = e.updatedAt ?? system.Now();
      e.errorAt = system.Now();
      e.backoff = e.backoff === undefined ? BACKOFF_BASE : Math.min(e.backoff * 2, BACKOFF_MAX);
      if (ok && res.status === 404) {
        e.stopped = true;
      }
    }
    changed.Fire();
    if (e.again) {
      e.again = false;
      await read(dir, true);
    }
  }

  // Reads the limits now. Async: call it from a handler or a task.
  self.refresh = async function refresh(dir) {
    await read(dir, true);
  };

  // What a render shows. Records the want and schedules a first read; never awaits.
  self.want = function want(dir, interval) {
    const key = dir ?? "";
    const e = entryFor(key);
    e.wantedAt = system.Now();
    if ((interval ?? SLOW) <= FAST) {
      e.fastAt = e.wantedAt;
    }
    if (e.updatedAt === undefined && e.errorAt === undefined && !e.stopped && !e.loading && !disposed) {
      // Mark it loading now so a burst of renders schedules one read.
      e.loading = true;
      task.defer(async () => {
        e.loading = false;
        await self.refresh(key);
      });
    }
    return e;
  };

  self.peek = function peek(dir) {
    return entryFor(dir ?? "");
  };

  task.spawn(async () => {
    while (!disposed) {
      await task.wait(10);
      if (disposed) {
        break;
      }
      const now = system.Now();
      pruneEntries(undefined);
      for (const [dir, e] of Object.entries(entries)) {
        // A fast reader that has not drawn for a while has gone: back to the calm interval.
        const interval = now - e.fastAt < FAST * 3000 ? FAST : SLOW;
        const recent = now - e.wantedAt < SLOW * 2000;
        // Nobody has shown this reading recently: do not ask.
        if (!recent || e.loading) {
          continue;
        }
        if (e.errorAt !== undefined) {
          // A failed reading is retried on the error backoff, never in a tight loop; a 404 stops
          // polling until a manual refresh clears `stopped`.
          if (e.stopped || now - e.errorAt < (e.backoff ?? BACKOFF_BASE) * 1000) {
            continue;
          }
          await read(dir, false);
          continue;
        }
        const stale = e.updatedAt === undefined || now - e.updatedAt >= interval * 1000;
        if (stale) {
          // The Luau loop yielded on each read in turn.
          await read(dir, false);
        }
      }
    }
  });

  ctx.Disposing.Connect(() => {
    disposed = true;
  });

  return self;
};

module.exports = Limits;
