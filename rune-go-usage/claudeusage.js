// Claude usage from Claude Code outside OpenCode (terminal, desktop app, other apps built on it), which OpenCode's own
// statistics never see: Claude Code writes token counts to its session files (`<config folder>\projects`). A PowerShell
// child adds them up per UTC hour and model and prints only those figures; no prompt, reply, path or login leaves it.
// The file format is Claude Code's own and undocumented.
//
// Sessions that OpenCode's Claude Agent ran carry `entrypoint: "opencode"` and are skipped: OpenCode already counts them.

const M = {};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FRESH = 300_000;
M.DAYS = 91;
M.PROVIDER = "anthropic";

// Single quotes only (`\x22` is a double quote): the script travels as one command-line argument. Claude Code writes one
// line per content block with the message's running usage, and a resumed session repeats earlier messages, so figures
// are kept once per message id, the largest output winning. The folders arrive over stdin, one per line.
M.SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "$dirs=@($env:CLAUDE_CONFIG_DIR,(Join-Path $env:USERPROFILE '.claude'))+@([Console]::In.ReadToEnd() -split '\\r?\\n')",
  `$since=(Get-Date).AddDays(-${M.DAYS})`,
  "$min=$since.ToUniversalTime().ToString('yyyy-MM-dd')",
  "$seen=@{}; $msg=@{}",
  "$ri=[regex]'\\x22id\\x22:\\x22(msg_[^\\x22]+)\\x22'",
  "$rm=[regex]'\\x22model\\x22:\\x22([^\\x22]+)\\x22'",
  "$rt=[regex]'\\x22timestamp\\x22:\\x22(\\d{4}-\\d\\d-\\d\\dT\\d\\d)'",
  "$rn=[regex]'\\x22(input_tokens|output_tokens|cache_read_input_tokens|cache_creation_input_tokens)\\x22:(\\d+)'",
  "foreach($d in $dirs){ if(-not $d){continue}; $d=$d.Trim()",
  "if($d -eq '~' -or $d.StartsWith('~/') -or $d.StartsWith('~\\')){$d=$env:USERPROFILE+$d.Substring(1)}",
  "$r=Join-Path $d 'projects'; if(-not (Test-Path -LiteralPath $r)){continue}",
  "$r=(Get-Item -LiteralPath $r).FullName; if($seen.ContainsKey($r)){continue}; $seen[$r]=1",
  "foreach($f in Get-ChildItem -LiteralPath $r -Recurse -File -Filter *.jsonl){ if($f.LastWriteTime -lt $since){continue}",
  "try{ $h=New-Object IO.FileStream($f.FullName,'Open','Read','ReadWrite, Delete') }catch{continue}",
  "$t=New-Object IO.StreamReader($h,[Text.Encoding]::UTF8)",
  "try{ while($null -ne ($l=$t.ReadLine())){",
  // Quotes inside a prompt or reply are escaped in JSON, so these only match the line's own keys.
  "$p=$l.LastIndexOf('\\x22usage\\x22:{'.Replace('\\x22',[string][char]34), [StringComparison]::Ordinal); if($p -lt 0){continue}",
  "if($l.IndexOf('\\x22type\\x22:\\x22assistant\\x22'.Replace('\\x22',[string][char]34), [StringComparison]::Ordinal) -lt 0){continue}",
  "if($l.LastIndexOf('\\x22entrypoint\\x22:\\x22opencode\\x22'.Replace('\\x22',[string][char]34), [StringComparison]::Ordinal) -ge 0){continue}",
  "$id=$ri.Match($l); $mo=$rm.Match($l); if(-not ($id.Success -and $mo.Success)){continue}",
  "$at=$rt.Matches($l); if($at.Count -eq 0){continue}; $hour=$at[$at.Count-1].Groups[1].Value",
  "if([string]::CompareOrdinal($hour,$min) -lt 0 -or $mo.Groups[1].Value -eq '<synthetic>'){continue}",
  "$v=@{}; foreach($n in $rn.Matches($l.Substring($p))){ $k=$n.Groups[1].Value; if(-not $v.ContainsKey($k)){$v[$k]=[long]$n.Groups[2].Value} }",
  "$old=$msg[$id.Groups[1].Value]; if($old -and $old[4] -ge [long]$v['output_tokens']){continue}",
  "$msg[$id.Groups[1].Value]=@($hour,$mo.Groups[1].Value,[long]$v['input_tokens'],[long]$v['cache_read_input_tokens'],[long]$v['output_tokens'],[long]$v['cache_creation_input_tokens'])",
  "} }finally{$t.Dispose()} } }",
  "$sum=@{}",
  "foreach($x in $msg.Values){ $k=$x[0]+[char]9+$x[1]; if(-not $sum.ContainsKey($k)){$sum[$k]=New-Object 'long[]' 5}; $s=$sum[$k]; $s[0]+=1; $s[1]+=$x[2]; $s[2]+=$x[3]; $s[3]+=$x[5]; $s[4]+=$x[4] }",
  "'ok'; foreach($k in $sum.Keys){ $k+[char]9+($sum[$k] -join [char]9) }",
]
  .join("; ")
  // A block's opening brace, `try` and `foreach` bodies take no separator.
  .replace(/\{; /g, "{ ");

// The child's table as rows: hour, model, messages, fresh input, cache read, cache write, output.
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
    if (cells.length !== 7 || !Number.isFinite(at) || n.some((v) => !Number.isFinite(v))) {
      continue;
    }
    const [steps, input, read, write, output] = n;
    rows.push({
      at: at,
      usage: {
        model: { id: cells[1], providerID: M.PROVIDER },
        steps: steps,
        cost: 0,
        tokens: { input: input, output: output, reasoning: 0, cache: { read: read, write: write } },
      },
    });
  }
  return rows;
};

M.new = function create(ctx, onChange) {
  const process = ctx.GetService("Process");
  const system = ctx.GetService("System");
  const app = ctx.GetService("App");
  const self = { rows: undefined, loading: false, failed: false };
  let readAt = undefined;
  let folders = "";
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
        stdin: folders,
        timeout: 180,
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

  // Called from a render: starts a read when there is none or it is old, never awaits. `extra` is the folder
  // OpenCode's Claude Agent uses, which a terminal may share.
  self.want = function want(extra, force) {
    const now = system.Now();
    if (app.Platform !== "windows" || self.loading || (!force && readAt !== undefined && now - readAt < FRESH)) {
      return;
    }
    folders = extra ?? "";
    readAt = now;
    self.loading = true;
    task.defer(read);
  };

  return self;
};

module.exports = M;
