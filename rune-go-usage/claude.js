// The Claude plan's 5-hour and weekly limits, for the account connected in OpenCode as Claude Agent.
//
// OpenCode's Claude Agent runs the user's own Claude Code; this asks that same program, in the same configuration
// folder (`settings.configDir`; with several, the first), for its `/usage` report. Claude Code answers it itself: no
// model runs and no tokens are spent. `usage_report` is documented in the Agent SDK reference and needs a recent
// Claude Code with a claude.ai sign-in.

const Plan = require("./planlimits");

const M = {};
M.PROVIDER = "claude-agent";
M.windows = Plan.windows;

// The folder arrives over stdin. No hooks, settings or MCP servers are loaded and no session is saved.
M.SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "$d=[Console]::In.ReadToEnd().Trim()",
  String.raw`if($d -eq '~' -or $d -match '^~[\\/]'){$d=$env:USERPROFILE+$d.Substring(1)}`,
  "$c=(Get-Command claude.exe,claude.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source",
  String.raw`if(-not $c){$c=Join-Path $env:USERPROFILE '.local\bin\claude.exe'; if(-not (Test-Path -LiteralPath $c)){'none'; exit 0}}`,
  "if($d){$env:CLAUDE_CONFIG_DIR=$d}",
  "Set-Location -LiteralPath $env:USERPROFILE",
  "[Console]::OutputEncoding=[Text.Encoding]::UTF8",
  "$null | & $c -p /usage --output-format stream-json --verbose --no-session-persistence --strict-mcp-config --setting-sources= | Where-Object { $_.Contains('usage_report') }",
  "exit $LASTEXITCODE",
].join("; ");

function isTable(value) {
  return typeof value === "object" && value !== null;
}

// A folder on this computer: under the home folder or on a drive. The setting may come from a project's own
// `opencode.json`, and only looking at a network path (`\\server\share`) signs in to that server.
const LOCAL_FOLDER = /^(~|~[\\/][^\r\n]*|[A-Za-z]:[\\/][^\r\n]*)$/;

// The Claude Code folder in a `GET /api/provider` answer; "" leaves Claude Code its default, undefined is one that must
// not be opened.
M.folderOf = function folderOf(json) {
  const data = isTable(json) ? json.data : undefined;
  for (const p of isTable(data) ? Object.values(data) : []) {
    if (isTable(p) && p.id === M.PROVIDER) {
      const dir = isTable(p.settings) ? p.settings.configDir : undefined;
      const first = Array.isArray(dir) ? dir[0] : dir;
      const folder = typeof first === "string" ? first.trim() : "";
      return folder === "" || LOCAL_FOLDER.test(folder) ? folder : undefined;
    }
  }
  return "";
};

const KEYS = { session: "rolling", weekly_all: "weekly" };

// The program's output as `{ meters }` or `{ error }`.
M.parse = function parse(text) {
  const out = String(text).trim();
  if (out === "none") {
    return { error: "missing" };
  }
  const meters = {};
  let reported = false;
  for (const line of out.split(/\r?\n/)) {
    let json;
    try {
      json = JSON.parse(line);
    } catch (err) {
      continue;
    }
    const report = isTable(json) ? json.usage_report : undefined;
    reported = reported || isTable(report);
    const limits = isTable(report) && isTable(report.rate_limits) ? report.rate_limits.limits : undefined;
    for (const limit of Array.isArray(limits) ? limits : []) {
      const key = isTable(limit) ? KEYS[limit.kind] : undefined;
      if (key && typeof limit.percent === "number") {
        const at = typeof limit.resets_at === "string" ? Date.parse(limit.resets_at) : NaN;
        meters[key] = { percent: limit.percent, limited: limit.percent >= 100, resetsAt: Number.isFinite(at) ? at : undefined };
      }
    }
  }
  if (Object.keys(meters).length > 0) {
    return { meters: meters };
  }
  // Claude Code only attaches the report to a claude.ai sign-in: one without limits is a failed read (Anthropic limits
  // how often they can be asked), so the last figures stay and the next read waits longer.
  return { error: reported ? "network" : "signin" };
};

M.new = function create(ctx) {
  const process = ctx.GetService("Process");

  async function locate(get) {
    if (!Plan.connection(await get("/api/integration"), M.PROVIDER, "external")) {
      return undefined;
    }
    const folder = M.folderOf(await get("/api/provider"));
    return folder === undefined ? undefined : { key: "claude:" + folder, folder: folder };
  }

  async function read(target) {
    const out = await process.RunAsync({
      program: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-Command", M.SCRIPT],
      stdin: target.folder,
      timeout: 45,
    });
    return out.ok ? M.parse(out.stdout) : { error: "network" };
  }

  return Plan.new(ctx, locate, read);
};

module.exports = M;
