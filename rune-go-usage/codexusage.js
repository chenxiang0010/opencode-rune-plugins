// GPT usage from Codex CLI, which OpenCode's own statistics never see: Codex writes token counts to its session files
// (`%CODEX_HOME%\sessions` and `archived_sessions`). A PowerShell child adds them up per UTC hour and model and prints
// only those figures; no prompt, reply, path or login leaves it. The file format is Codex's own and undocumented.

const M = {};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FRESH = 300_000;
M.DAYS = 91;
M.PROVIDER = "openai";

// Single quotes only (`\x22` is a double quote): the script travels as one command-line argument. Codex repeats an
// unchanged count now and then, so a step is counted when the session's running total moves.
M.SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "$d=$env:CODEX_HOME; if(-not $d){$d=Join-Path $env:USERPROFILE '.codex'}",
  `$since=(Get-Date).AddDays(-${M.DAYS})`,
  "$min=$since.ToUniversalTime().ToString('yyyy-MM-dd')",
  "$sum=@{}",
  "$rm=[regex]'\\x22model\\x22\\s*:\\s*\\x22([^\\x22]+)\\x22'",
  "$rt=[regex]'^\\s*\\{\\s*\\x22timestamp\\x22\\s*:\\s*\\x22(\\d{4}-\\d\\d-\\d\\dT\\d\\d)'",
  "$ra=[regex]'\\x22total_token_usage\\x22\\s*:\\s*\\{([^}]*)\\}'",
  "$rl=[regex]'\\x22last_token_usage\\x22\\s*:\\s*\\{([^}]*)\\}'",
  "$rn=[regex]'\\x22(\\w+)\\x22\\s*:\\s*(\\d+)'",
  "foreach($s in 'sessions','archived_sessions'){ $r=Join-Path $d $s; if(-not (Test-Path -LiteralPath $r)){continue}",
  "foreach($f in Get-ChildItem -LiteralPath $r -Recurse -File -Filter *.jsonl){ if($f.LastWriteTime -lt $since){continue}",
  "try{ $h=New-Object IO.FileStream($f.FullName,'Open','Read','ReadWrite, Delete') }catch{continue}",
  "$t=New-Object IO.StreamReader($h,[Text.Encoding]::UTF8); $m='unknown'; $prev=''",
  "try{ while($null -ne ($l=$t.ReadLine())){",
  "if($l.Contains('turn_context')){ $x=$rm.Match($l); if($x.Success -and $l.Substring(0,[Math]::Min(160,$l.Length)).Contains('turn_context')){$m=$x.Groups[1].Value}; continue }",
  "if(-not $l.Contains('total_token_usage')){continue}",
  "if(-not $l.Substring(0,[Math]::Min(200,$l.Length)).Contains('token_count')){continue}",
  "$at=$rt.Match($l); $a=$ra.Match($l); $u=$rl.Match($l)",
  "if(-not ($at.Success -and $a.Success -and $u.Success)){continue}",
  "if($a.Groups[1].Value -eq $prev){continue}; $prev=$a.Groups[1].Value",
  "$hour=$at.Groups[1].Value; if([string]::CompareOrdinal($hour,$min) -lt 0){continue}",
  "$k=$hour+[char]9+$m; if(-not $sum.ContainsKey($k)){$sum[$k]=New-Object 'long[]' 6}; $v=$sum[$k]; $v[0]+=1",
  "foreach($n in $rn.Matches($u.Groups[1].Value)){ $q=[long]$n.Groups[2].Value; switch($n.Groups[1].Value){ 'input_tokens'{$v[1]+=$q} 'cached_input_tokens'{$v[2]+=$q} 'cache_write_input_tokens'{$v[3]+=$q} 'output_tokens'{$v[4]+=$q} 'reasoning_output_tokens'{$v[5]+=$q} } }",
  "} }finally{$t.Dispose()} } }",
  "'ok'; foreach($k in $sum.Keys){ $k+[char]9+($sum[$k] -join [char]9) }",
]
  .join("; ")
  // A block's opening brace, `try` and `foreach` bodies take no separator.
  .replace(/\{; /g, "{ ");

/**
 * The child's table as rows. Codex counts cached input inside the input and reasoning inside the output; here every
 * token is in one column.
 * @returns {{ at: number, usage: any }[] | undefined}
 */
M.parse = function parse(text) {
  const lines = String(text).split(/\r?\n/);
  if (lines[0].replace(/^\uFEFF/, "") !== "ok") {
    return undefined;
  }
  const rows = [];
  for (const line of lines.slice(1)) {
    const cells = line.split("\t");
    const at = Date.parse(cells[0] + ":00:00.000Z");
    const n = cells.slice(2).map(Number);
    if (cells.length !== 8 || !Number.isFinite(at) || n.some((v) => !Number.isFinite(v))) {
      continue;
    }
    const [steps, input, cached, write, output, reasoning] = n;
    rows.push({
      at: at,
      usage: {
        model: { id: cells[1], providerID: M.PROVIDER },
        steps: steps,
        cost: 0,
        tokens: {
          input: Math.max(0, input - cached - write),
          output: Math.max(0, output - reasoning),
          reasoning: reasoning,
          cache: { read: cached, write: write },
        },
      },
    });
  }
  return rows;
};

// The usages of each UTC day in `starts`.
M.perDay = function perDay(rows, starts) {
  return starts.map((from) => rows.filter((row) => row.at >= from && row.at < from + DAY).map((row) => row.usage));
};

M.new = function create(ctx, onChange) {
  const process = ctx.GetService("Process");
  const system = ctx.GetService("System");
  const app = ctx.GetService("App");
  const self = { rows: undefined, loading: false, failed: false };
  let readAt = undefined;
  let disposed = false;
  ctx.Disposing.Connect(() => {
    disposed = true;
  });

  async function read() {
    let rows = undefined;
    try {
      const out = await process.RunAsync({
        program: "powershell.exe",
        args: ["-NoProfile", "-NonInteractive", "-Command", M.SCRIPT],
        timeout: 60,
      });
      rows = out.ok ? M.parse(out.stdout) : undefined;
    } catch (e) {
      rows = undefined;
    }
    if (disposed) {
      return;
    }
    self.loading = false;
    self.failed = rows === undefined;
    self.rows = rows ?? self.rows;
    onChange();
  }

  // Called from a render: starts a read when there is none or it is old, never awaits.
  self.want = function want(force) {
    const now = system.Now();
    if (app.Platform !== "windows" || self.loading || (!force && readAt !== undefined && now - readAt < FRESH)) {
      return;
    }
    readAt = now;
    self.loading = true;
    task.defer(read);
  };

  return self;
};

module.exports = M;
