// One shared Go limits reading per workspace folder, so the header chip, the bottom strip and the report agree and
// the account is asked once. Ported from opencode-go-usage/src/store.ts.
//
// Renders call `want(dir, interval)`: it never awaits, it only records that something on screen shows the reading.
// One background loop refreshes readings that were wanted recently and are older than their interval. Renders run
// only while shown and our signal re-runs them after each refresh, so polling stops by itself once nothing shows it.

const SLOW = 120; // seconds: the header chip and the bottom strip
const FAST = 30; // seconds: the open report

/**
 * @typedef {{ info?: any, error?: string, status?: number, loading: boolean, updatedAt?: number, wantedAt: number,
 *   fastAt: number }} Entry
 * `fastAt`: the last time a fast reader (the open report) wanted it.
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

  function entryFor(dir) {
    let e = entries[dir];
    if (!e) {
      e = { loading: false, wantedAt: 0, fastAt: 0 };
      entries[dir] = e;
    }
    return e;
  }

  // Reads the limits now. Async: call it from a handler or a task.
  self.refresh = async function refresh(dir) {
    const e = entryFor(dir);
    if (e.loading || disposed) {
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
    } else {
      e.error = ok ? res.error ?? String(res.status) : "request";
      e.status = ok ? res.status : 0;
      // Keep the last good reading; a failure is retried on the next tick.
      e.updatedAt = e.updatedAt ?? system.Now();
    }
    changed.Fire();
  };

  // What a render shows. Records the want and schedules a first read; never awaits.
  self.want = function want(dir, interval) {
    const key = dir ?? "";
    const e = entryFor(key);
    e.wantedAt = system.Now();
    if ((interval ?? SLOW) <= FAST) {
      e.fastAt = e.wantedAt;
    }
    if (e.updatedAt === undefined && !e.loading && !disposed) {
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
      for (const [dir, e] of Object.entries(entries)) {
        // A fast reader that has not drawn for a while has gone: back to the calm interval.
        const interval = now - e.fastAt < FAST * 3000 ? FAST : SLOW;
        const recent = now - e.wantedAt < SLOW * 2000;
        const stale = e.updatedAt === undefined || now - e.updatedAt >= interval * 1000;
        if (recent && stale && !e.loading) {
          // The Luau loop yielded on each read in turn.
          await self.refresh(dir);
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
