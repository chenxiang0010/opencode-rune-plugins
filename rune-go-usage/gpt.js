// The ChatGPT plan's limits, for an account connected in OpenCode with ChatGPT (not an API key).
//
// They come from `codex app-server`, Codex CLI's documented interface for other programs: `account/read` and
// `account/rateLimits/read`, no model turn. Codex uses its own sign-in, so it has to be installed and signed in too.
// OpenCode and Codex can hold different accounts: when both say whose they are and differ, no figures are shown.

const Plan = require("./planlimits");

const INTEGRATION = "openai";
const PROVIDERS = ["openai", "openai-codex"];
const DAY_MINUTES = 1440;

const M = {};
M.VERSION = "0.0.1"; // plugin.toml's
M.windows = Plan.windows;
M.isProvider = function isProvider(id) {
  return PROVIDERS.indexOf(id) >= 0;
};

// One message per line, sent over stdin. `clientInfo` says who is asking.
M.requests = function requests() {
  return [
    { method: "initialize", id: 1, params: { clientInfo: { name: "go_usage_plus", title: "Go usage+ for OpenCode", version: M.VERSION } } },
    { method: "initialized" },
    { method: "account/read", id: 2, params: { refreshToken: false } },
    { method: "account/rateLimits/read", id: 3 },
  ]
    .map((message) => JSON.stringify(message))
    .join("\n");
};

// Codex stops when its input closes, so the child keeps it open until both answers are in.
M.SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "$c=Get-Command codex.exe,codex.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1",
  "if(-not $c){'none'; exit 0}",
  "$i=New-Object Diagnostics.ProcessStartInfo",
  // `cmd` and the script itself look in the current folder first, which is the app's: the resolved path and a folder of
  // the user's own leave nothing to find there.
  "$q=[string][char]34; if($c.Source -like '*.cmd'){$i.FileName=Join-Path $env:SystemRoot 'System32\\cmd.exe'; $i.Arguments='/d /s /c '+$q+$q+$c.Source+$q+' app-server'+$q}else{$i.FileName=$c.Source; $i.Arguments='app-server'}",
  "$i.WorkingDirectory=$env:USERPROFILE",
  "$i.UseShellExecute=$false; $i.CreateNoWindow=$true; $i.RedirectStandardInput=$true; $i.RedirectStandardOutput=$true",
  "$i.StandardOutputEncoding=[Text.Encoding]::UTF8",
  String.raw`$ask=[Console]::In.ReadToEnd().Trim() -split '\r?\n'`,
  "$p=[Diagnostics.Process]::Start($i)",
  "try{ $p.StandardInput.WriteLine($ask[0]); $end=(Get-Date).AddSeconds(20); $left=2; while($left -gt 0){ " +
    "$t=$p.StandardOutput.ReadLineAsync(); $ms=[int]($end-(Get-Date)).TotalMilliseconds; " +
    "if($ms -le 0 -or -not $t.Wait($ms) -or $null -eq $t.Result){break}; $l=$t.Result; " +
    String.raw`if($l -match '^\{\x22id\x22:1[,}]'){ $ask | Select-Object -Skip 1 | ForEach-Object { $p.StandardInput.WriteLine($_) } }` +
    String.raw`elseif($l -match '^\{\x22id\x22:[23][,}]'){ $l; $left-=1 } } }` +
    "finally{ $p.StandardInput.Close(); if(-not $p.WaitForExit(3000)){ & taskkill.exe /T /F /PID $p.Id | Out-Null } }",
].join("; ");

function isTable(value) {
  return typeof value === "object" && value !== null;
}

// The program's answers as `{ meters }` or `{ error }`. `identity` is whose account OpenCode holds, where it says.
M.parse = function parse(text, identity) {
  const out = String(text).trim();
  if (out === "none") {
    return { error: "missing" };
  }
  const answers = {};
  for (const line of out.split(/\r?\n/)) {
    try {
      const json = JSON.parse(line);
      answers[json.id] = json;
    } catch (err) {
      // Not an answer.
    }
  }
  if (!answers[2] || !isTable(answers[2].result)) {
    return { error: "network" };
  }
  const account = answers[2].result.account;
  if (!isTable(account)) {
    return { error: "signin" };
  }
  if (account.type !== "chatgpt") {
    return { error: "apikey" };
  }
  const isMail = (value) => typeof value === "string" && value.indexOf("@") > 0;
  if (isMail(identity) && isMail(account.email) && identity.toLowerCase() !== account.email.toLowerCase()) {
    return { error: "account" };
  }
  const result = answers[3] ? answers[3].result : undefined;
  if (!isTable(result)) {
    return { error: "network" };
  }
  const byId = result.rateLimitsByLimitId;
  const limits = (isTable(byId) ? byId.codex : undefined) ?? result.rateLimits;
  const meters = {};
  for (const [name, raw] of isTable(limits) ? [["rolling", limits.primary], ["weekly", limits.secondary]] : []) {
    if (!isTable(raw) || typeof raw.usedPercent !== "number") {
      continue;
    }
    const days = typeof raw.windowDurationMins === "number" ? raw.windowDurationMins / DAY_MINUTES : undefined;
    const key = days === undefined ? name : days >= 20 ? "monthly" : days >= 3 ? "weekly" : "rolling";
    meters[key] = {
      percent: raw.usedPercent,
      limited: raw.usedPercent >= 100,
      resetsAt: typeof raw.resetsAt === "number" ? raw.resetsAt * 1000 : undefined,
    };
  }
  return Object.keys(meters).length > 0 ? { meters: meters } : { error: "network" };
};

M.new = function create(ctx) {
  const process = ctx.GetService("Process");

  async function locate(get) {
    const found = Plan.connection(await get("/api/integration"), INTEGRATION, "oauth");
    return found ? { key: "gpt:" + found.id, identity: isTable(found.experimental) ? found.experimental.identity : undefined } : undefined;
  }

  async function read(target) {
    const out = await process.RunAsync({
      program: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-Command", M.SCRIPT],
      stdin: M.requests(),
      timeout: 40,
    });
    return out.ok ? M.parse(out.stdout, target.identity) : { error: "network" };
  }

  return Plan.new(ctx, locate, read);
};

module.exports = M;
