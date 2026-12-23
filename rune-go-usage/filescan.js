// What the Codex and Claude Code readers share: a PowerShell child adds up a program's own session files per UTC hour
// and model, all of them once and afterwards only what may have changed since.
//
// Closed hours are kept. Each later read opens only the files written since the last one, and replaces the hours from
// the one before it on; a full read, every few hours or on Refresh, settles anything a moved or copied file left off.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FRESH = 300_000;
const FULL = 6 * HOUR;

const M = {};
M.DAYS = 91;

// The script's first lines: `$cut` is the first hour wanted ("" for all of them), `$since` the oldest file worth opening.
M.head = function head(cut) {
  if (cut !== "" && !/^\d{4}-\d\d-\d\dT\d\d$/.test(cut)) {
    throw new Error("not an hour");
  }
  return [
    `$cut='${cut}'`,
    `$since=(Get-Date).AddDays(-${M.DAYS})`,
    "$min=$since.ToUniversalTime().ToString('yyyy-MM-dd')",
    "if($cut){$since=[DateTime]::ParseExact($cut,'yyyy-MM-ddTHH',[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::AssumeUniversal)}",
  ];
};

// Skips a file not written since. A folder listing keeps the old time of a file its program still holds open, so an
// old one is asked again.
M.SKIP_OLD = "if($f.LastWriteTime -lt $since){$f.Refresh(); if($f.LastWriteTime -lt $since){continue}}";

// The first hour a later read asks for: the one before the last good read, whose entries may still have been on their way.
M.cutAt = function cutAt(readAt) {
  return Math.floor(readAt / HOUR) * HOUR - HOUR;
};

M.hourName = function hourName(ms) {
  return new Date(ms).toISOString().slice(0, 13);
};

// The kept rows with everything from `cut` on replaced by a later read's.
M.merge = function merge(kept, fresh, cut, now) {
  const oldest = now - M.DAYS * DAY;
  return kept.filter((row) => row.at < cut && row.at >= oldest).concat(fresh.filter((row) => row.at >= cut));
};

/**
 * `script(cut)` is the child's command, `parse(text)` its rows or undefined, `timeout` its seconds. `want(input, force)`
 * is called from a render: it starts a read when there is none or it is old, and never awaits. `input` goes to the
 * child over stdin.
 */
M.new = function create(ctx, onChange, script, parse, timeout) {
  const process = ctx.GetService("Process");
  const system = ctx.GetService("System");
  const app = ctx.GetService("App");
  const self = { rows: undefined, loading: false, failed: false };
  let askedAt = undefined; // the last read, good or not
  let goodAt = undefined; // when the last good one started
  let fullAt = undefined;
  let input = "";
  let goodInput = "";
  let disposed = false;
  ctx.Disposing.Connect(() => {
    disposed = true;
  });

  async function read(whole) {
    const at = system.Now();
    const asked = input;
    const full = whole || self.rows === undefined || goodAt === undefined || asked !== goodInput || at - fullAt >= FULL;
    const cut = full ? 0 : M.cutAt(goodAt);
    let rows = undefined;
    try {
      const out = await process.RunAsync({
        program: "powershell.exe",
        args: ["-NoProfile", "-NonInteractive", "-Command", script(full ? "" : M.hourName(cut))],
        stdin: asked,
        timeout: timeout,
      });
      rows = out.ok ? parse(out.stdout) : undefined;
    } catch (e) {
      rows = undefined;
    }
    if (disposed) {
      return;
    }
    self.loading = false;
    self.failed = rows === undefined;
    if (rows !== undefined) {
      self.rows = full ? rows : M.merge(self.rows, rows, cut, at);
      goodAt = at;
      goodInput = asked;
      fullAt = full ? at : fullAt;
    }
    onChange();
  }

  self.want = function want(text, force) {
    const now = system.Now();
    if (app.Platform !== "windows" || self.loading || (!force && askedAt !== undefined && now - askedAt < FRESH)) {
      return;
    }
    input = text;
    askedAt = now;
    self.loading = true;
    task.defer(() => read(force === true));
  };

  return self;
};

module.exports = M;
