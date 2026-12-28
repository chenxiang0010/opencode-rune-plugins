// 读 / 写 / 改配置文件 —— 按环境分流
//
// local        —— 本机路径，用 PowerShell 直接读写
// wsl:<distro> —— 走 wsl.exe 在发行版里跑命令
//
// 远程服务器没有文件系统通道，调用方应先判断 env.writable。

const { setAgentConfig, setAgentModel } = require("./jsonc");

// 把字符串塞进 shell 单引号里：单引号要写成 '\''
function shQuote(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

// PowerShell 单引号字符串里，单引号写两遍
function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

// 把任意路径转成该环境里能直接访问的写法。
// WSL 里把 \\wsl$\distro\... 换成 /...，把 C:\... 换成 /mnt/c/...；
// 本机把正斜杠统一成反斜杠，拼路径时不会混。
function envPath(env, p) {
  const raw = String(p || "");
  if (!raw) return "";
  if (env && env.kind === "wsl") {
    const unc = /^[\\/]{2}wsl(?:\$|\.localhost)[\\/][^\\/]+[\\/](.*)$/i.exec(raw);
    if (unc) return "/" + unc[1].replace(/\\/g, "/");
    const drive = /^([A-Za-z]):[\\/](.*)$/.exec(raw);
    if (drive) return "/mnt/" + drive[1].toLowerCase() + "/" + drive[2].replace(/\\/g, "/");
    return raw.replace(/\\/g, "/");
  }
  return raw.replace(/\//g, "\\");
}

// 按环境的路径分隔符把项目目录和相对片段拼起来
function joinEnvPath(env, base, parts) {
  const sep = env && env.kind === "wsl" ? "/" : "\\";
  return String(base || "").replace(/[\\/]+$/, "") + sep + parts.join(sep);
}

// 项目级配置文件候选（按优先级：.opencode 下优先，其次项目根；都没有时用第一个新建）
const PROJECT_CONFIG_FILES = [
  [".opencode", "opencode.jsonc"],
  [".opencode", "opencode.json"],
  ["opencode.jsonc"],
  ["opencode.json"],
];

// 项目级 OMO 选项文件候选（跟上游 oh-my-opencode 的约定一致；都没有时用第一个新建）
const PROJECT_OMO_FILES = [
  [".opencode", "oh-my-opencode.jsonc"],
  [".opencode", "oh-my-opencode.json"],
  [".opencode", "oh-my-openagent.jsonc"],
  [".opencode", "oh-my-openagent.json"],
];

// 对应的项目内相对路径（统一用正斜杠，给全局配置目录和 git exclude 用）
const PROJECT_CONFIG_RELS = PROJECT_CONFIG_FILES.map(function (p) { return p.join("/"); });
const PROJECT_OMO_RELS = PROJECT_OMO_FILES.map(function (p) { return p.join("/"); });

// 根据实际选中的绝对路径反查它对应的相对路径
function matchProjectRel(env, cands, rels, picked) {
  function norm(v) {
    if (env && env.kind === "wsl") return String(v).replace(/\\/g, "/");
    return String(v).replace(/\//g, "\\").toLowerCase();
  }
  const target = norm(picked);
  for (let i = 0; i < cands.length; i++) {
    if (norm(cands[i]) === target) return rels[i];
  }
  return rels[0];
}

// 在一个环境里找出项目实际要用的配置文件 / OMO 选项文件。
// 一次子进程同时探两类候选，已有就沿用，没有就返回默认位置（保存时会新建）。
async function resolveProjectPaths(run, env, projectDir) {
  const base = envPath(env, projectDir);
  const cfgCands = PROJECT_CONFIG_FILES.map(function (p) { return joinEnvPath(env, base, p); });
  const omoCands = PROJECT_OMO_FILES.map(function (p) { return joinEnvPath(env, base, p); });

  if (env.kind === "local") {
    const lines = ["$ErrorActionPreference='SilentlyContinue'", "$cfg = ''", "$omo = ''"];
    for (const c of cfgCands) lines.push("if (-not $cfg -and (Test-Path -LiteralPath " + psQuote(c) + ")) { $cfg = " + psQuote(c) + " }");
    for (const c of omoCands) lines.push("if (-not $omo -and (Test-Path -LiteralPath " + psQuote(c) + ")) { $omo = " + psQuote(c) + " }");
    lines.push("Write-Output ('CFG=' + $cfg)", "Write-Output ('OMO=' + $omo)");
    const out = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", lines.join("\n")]);
    let cfg = "";
    let omo = "";
    for (const line of (out.stdout || "").split(/\r?\n/)) {
      const s = line.trim();
      if (s.indexOf("CFG=") === 0) cfg = s.slice(4);
      else if (s.indexOf("OMO=") === 0) omo = s.slice(4);
    }
    const pickedCfg = cfg || cfgCands[0];
    const pickedOmo = omo || omoCands[0];
    return {
      configPath: pickedCfg,
      optionsPath: pickedOmo,
      configRel: matchProjectRel(env, cfgCands, PROJECT_CONFIG_RELS, pickedCfg),
      optionsRel: matchProjectRel(env, omoCands, PROJECT_OMO_RELS, pickedOmo),
    };
  }

  if (env.kind === "wsl") {
    const script = [
      "cfg=''; omo=''",
      "for p in " + cfgCands.map(shQuote).join(" ") + "; do [ -f \"$p\" ] && { cfg=\"$p\"; break; }; done",
      "for p in " + omoCands.map(shQuote).join(" ") + "; do [ -f \"$p\" ] && { omo=\"$p\"; break; }; done",
      "printf 'CFG=%s\\nOMO=%s\\n' \"$cfg\" \"$omo\"",
    ].join("\n");
    const out = await run("wsl.exe", ["-d", env.distro, "-e", "bash", "-c", script]);
    let cfg = "";
    let omo = "";
    for (const line of (out.stdout || "").split(/\r?\n/)) {
      const s = line.trim();
      if (s.indexOf("CFG=") === 0) cfg = s.slice(4);
      else if (s.indexOf("OMO=") === 0) omo = s.slice(4);
    }
    const pickedCfg = cfg || cfgCands[0];
    const pickedOmo = omo || omoCands[0];
    return {
      configPath: pickedCfg,
      optionsPath: pickedOmo,
      configRel: matchProjectRel(env, cfgCands, PROJECT_CONFIG_RELS, pickedCfg),
      optionsRel: matchProjectRel(env, omoCands, PROJECT_OMO_RELS, pickedOmo),
    };
  }

  // 远程服务器没有文件通道：返回默认位置，调用方按只读处理
  return {
    configPath: cfgCands[0],
    optionsPath: omoCands[0],
    configRel: PROJECT_CONFIG_RELS[0],
    optionsRel: PROJECT_OMO_RELS[0],
  };
}

// 项目级配置（opencode.jsonc / oh-my-opencode.jsonc）链接到全局目录。
// 已存在的内容会先复制到全局目录；没有文件时建一个内容为 {} 的全局文件再链接。
// 同时把这两个相对路径写进仓库的 .git/info/exclude（本地忽略，不改项目里的 .gitignore）。
async function ensureProjectConfigLinks(run, env, projectDir, rels) {
  if (!env || env.kind === "remote" || !projectDir) return { ok: true };
  const list = [];
  for (const rel of rels || []) {
    const clean = String(rel || "").replace(/\\/g, "/").replace(/^\/+/, "");
    if (clean && list.indexOf(clean) < 0) list.push(clean);
  }
  if (!list.length) return { ok: true };
  const baseDir = envPath(env, projectDir);

  if (env.kind === "local") {
    const psRels = "@(" + list.map(psQuote).join(", ") + ")";
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$project = " + psQuote(baseDir),
      "$rels = " + psRels,
      "$data = if ($env:XDG_DATA_HOME) { $env:XDG_DATA_HOME } else { Join-Path $env:USERPROFILE '.local\\share' }",
      "$root = Join-Path $data 'opencode\\project-config'",
      "$full = [System.IO.Path]::GetFullPath($project).Replace('\\', '/').TrimEnd('/').ToLowerInvariant()",
      "$slug = ($full -split '/')[-1]",
      "$slug = ($slug -replace '[^A-Za-z0-9._-]+', '-').Trim('-')",
      "if (-not $slug) { $slug = 'project' }",
      "if ($slug.Length -gt 40) { $slug = $slug.Substring(0, 40) }",
      "$sha = [System.Security.Cryptography.SHA256]::Create()",
      "$hash = -join ($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($full)) | ForEach-Object { $_.ToString('x2') })",
      "$gdir = Join-Path $root ($slug + '-' + $hash.Substring(0, 12))",
      "$nl = [string][char]10",
      "$empty = '{' + '}' + $nl",
      "$linked = @()",
      "foreach ($rel in $rels) {",
      "  $relNorm = $rel.Replace('\\', '/')",
      "  $tracked = $false",
      "  try { & git -C $project ls-files --error-unmatch -- $relNorm 2>$null | Out-Null; $tracked = ($LASTEXITCODE -eq 0) } catch { $tracked = $false }",
      "  if ($tracked) { continue }",
      "  $src = Join-Path $project $relNorm",
      "  $dst = Join-Path $gdir $relNorm",
      "  $dstParent = Split-Path -Parent $dst",
      "  if (-not (Test-Path -LiteralPath $dstParent)) { New-Item -ItemType Directory -Path $dstParent -Force | Out-Null }",
      "  $srcParent = Split-Path -Parent $src",
      "  if (-not (Test-Path -LiteralPath $srcParent)) { New-Item -ItemType Directory -Path $srcParent -Force | Out-Null }",
      "  $item = Get-Item -LiteralPath $src -Force -ErrorAction SilentlyContinue",
      "  $hadFile = $false",
      "  if ($item) {",
      "    $isLink = [bool]($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)",
      "    if ($isLink) {",
      "      $target = $item.Target",
      "      if ($target -is [array]) { $target = $target[0] }",
      "      $targetFull = ''",
      "      if ($target) { try { $targetFull = [System.IO.Path]::GetFullPath([string]$target) } catch { $targetFull = [string]$target } }",
      "      if ($targetFull -and $targetFull.ToLowerInvariant() -eq ([System.IO.Path]::GetFullPath($dst)).ToLowerInvariant()) {",
      "        if (-not (Test-Path -LiteralPath $dst)) { [System.IO.File]::WriteAllText($dst, $empty, (New-Object System.Text.UTF8Encoding($false))) }",
      "        $linked += $relNorm",
      "        continue",
      "      }",
      "      if (-not (Test-Path -LiteralPath $dst) -and $targetFull -and (Test-Path -LiteralPath $targetFull -PathType Leaf)) {",
      "        Copy-Item -LiteralPath $targetFull -Destination $dst -Force",
      "      }",
      "      Remove-Item -LiteralPath $src -Force",
      "      $item = $null",
      "    } elseif ($item.PSIsContainer) {",
      "      continue",
      "    } else {",
      "      if (-not (Test-Path -LiteralPath $dst)) { Copy-Item -LiteralPath $src -Destination $dst -Force }",
      "      $hadFile = $true",
      "    }",
      "  }",
      "  if (-not (Test-Path -LiteralPath $dst)) { [System.IO.File]::WriteAllText($dst, $empty, (New-Object System.Text.UTF8Encoding($false))) }",
      "  $bak = $null",
      "  if ($hadFile) {",
      "    $bak = $src + '.migrating-' + $PID + '-' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()",
      "    Move-Item -LiteralPath $src -Destination $bak -Force",
      "  }",
      "  try {",
      "    $mkLine = 'mklink \"' + $src + '\" \"' + $dst + '\"'; $mk = & cmd.exe /d /c $mkLine 2>&1; if ($LASTEXITCODE -ne 0) { throw ($mk -join ' ') }",
      "  } catch {",
      "    if ($bak -and (Test-Path -LiteralPath $bak)) { Move-Item -LiteralPath $bak -Destination $src -Force }",
      "    throw",
      "  }",
      "  if ($bak) { Remove-Item -LiteralPath $bak -Force -ErrorAction SilentlyContinue }",
      "  $linked += $relNorm",
      "}",
      "$gitRoot = $null",
      "$cur = [System.IO.Path]::GetFullPath($project)",
      "while ($cur) {",
      "  if (Test-Path -LiteralPath (Join-Path $cur '.git')) { $gitRoot = $cur; break }",
      "  $parent = Split-Path -Parent $cur",
      "  if (-not $parent -or $parent -eq $cur) { break }",
      "  $cur = $parent",
      "}",
      "if ($gitRoot) {",
      "  $dotGit = Join-Path $gitRoot '.git'",
      "  $gitDir = $dotGit",
      "  if (Test-Path -LiteralPath $dotGit -PathType Leaf) {",
      "    $line = Get-Content -LiteralPath $dotGit -TotalCount 1 -ErrorAction SilentlyContinue",
      "    if ($line -match '^gitdir:\\s*(.+)$') { $gd = $Matches[1].Trim(); if ([System.IO.Path]::IsPathRooted($gd)) { $gitDir = $gd } else { $gitDir = [System.IO.Path]::GetFullPath((Join-Path $gitRoot $gd)) } }",
      "  }",
      "  $exclude = Join-Path $gitDir 'info\\exclude'",
      "  $exDir = Split-Path -Parent $exclude",
      "  if (-not (Test-Path -LiteralPath $exDir)) { New-Item -ItemType Directory -Path $exDir -Force | Out-Null }",
      "  $exText = if (Test-Path -LiteralPath $exclude) { [System.IO.File]::ReadAllText($exclude) } else { '' }",
      "  $exLines = @($exText -split '\\r?\\n' | ForEach-Object { $_.Trim() })",
      "  $projFull = [System.IO.Path]::GetFullPath($project).TrimEnd([char[]]@(92, 47))",
      "  $rootFull = [System.IO.Path]::GetFullPath($gitRoot).TrimEnd([char[]]@(92, 47))",
      "  $projRel = ''",
      "  if ($projFull.Length -gt $rootFull.Length -and $projFull.ToLowerInvariant().StartsWith($rootFull.ToLowerInvariant())) { $projRel = $projFull.Substring($rootFull.Length).TrimStart([char[]]@(92, 47)).Replace('\\', '/') }",
      "  $crlf = [string][char]13 + [string][char]10",
      "  $nl = [string][char]10",
      "  $eol = if ($exText.Contains($crlf)) { $crlf } else { $nl }",
      "  $changed = $false",
      "  foreach ($rel in $linked) {",
      "    $entry = if ($projRel) { $projRel + '/' + $rel } else { $rel }",
      "    if ($exLines -contains $entry) { continue }",
      "    if ($exText.Length -gt 0 -and -not $exText.EndsWith([string][char]10) -and -not $exText.EndsWith([string][char]13)) { $exText += $eol }",
      "    $exText += $entry + $eol",
      "    $exLines += $entry",
      "    $changed = $true",
      "  }",
      "  if ($changed) { [System.IO.File]::WriteAllText($exclude, $exText, (New-Object System.Text.UTF8Encoding($false))) }",
      "}",
      "Write-Output 'ok'",
    ].join("\n");
    const out = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script]);
    if (!out.ok) return { ok: false, error: out.stderr || out.error || "err.linkFailed" };
    return { ok: true };
  }

  if (env.kind === "wsl") {
    const script = [
      "import os, sys, re, hashlib, shutil, subprocess",
      "project = os.path.abspath(sys.argv[1])",
      "rels = sys.argv[2:]",
      "xdg = os.environ.get('XDG_DATA_HOME')",
      "base = xdg if xdg else os.path.join(os.path.expanduser('~'), '.local', 'share')",
      "root = os.path.join(base, 'opencode', 'project-config')",
      "norm = os.path.realpath(project).replace(chr(92), '/').rstrip('/')",
      "slug = re.sub(r'[^A-Za-z0-9._-]+', '-', norm.rsplit('/', 1)[-1]).strip('-')[:40] or 'project'",
      "h = hashlib.sha256(norm.encode()).hexdigest()[:12]",
      "gdir = os.path.join(root, slug + '-' + h)",
      "linked = []",
      "for rel in rels:",
      "  rel_norm = rel.replace(chr(92), '/')",
      "  try:",
      "    if subprocess.run(['git', '-C', project, 'ls-files', '--error-unmatch', '--', rel_norm], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0: continue",
      "  except Exception: pass",
      "  src = os.path.join(project, rel_norm)",
      "  dst = os.path.join(gdir, rel_norm)",
      "  os.makedirs(os.path.dirname(dst), exist_ok=True)",
      "  sp = os.path.dirname(src)",
      "  if sp and not os.path.isdir(sp): os.makedirs(sp, exist_ok=True)",
      "  had = False",
      "  if os.path.lexists(src):",
      "    if os.path.islink(src):",
      "      target = os.path.realpath(src)",
      "      if os.path.abspath(target) == os.path.abspath(dst):",
      "        if not os.path.exists(dst): open(dst, 'w', encoding='utf-8').write('{}\n')",
      "        linked.append(rel_norm)",
      "        continue",
      "      if not os.path.exists(dst) and os.path.isfile(target): shutil.copyfile(target, dst)",
      "      os.unlink(src)",
      "    elif os.path.isdir(src):",
      "      continue",
      "    else:",
      "      if not os.path.exists(dst): shutil.copyfile(src, dst)",
      "      had = True",
      "  if not os.path.exists(dst): open(dst, 'w', encoding='utf-8').write('{}\n')",
      "  bak = None",
      "  if had:",
      "    bak = src + '.migrating-' + str(os.getpid())",
      "    os.replace(src, bak)",
      "  try:",
      "    os.symlink(dst, src)",
      "  except Exception:",
      "    if bak: os.replace(bak, src)",
      "    raise",
      "  if bak:",
      "    try: os.unlink(bak)",
      "    except OSError: pass",
      "  linked.append(rel_norm)",
      "cur = project",
      "git_root = None",
      "cur = project",
      "while True:",
      "  if os.path.exists(os.path.join(cur, '.git')):",
      "    git_root = cur",
      "    break",
      "  parent = os.path.dirname(cur)",
      "  if parent == cur: break",
      "  cur = parent",
      "if git_root:",
      "  dot_git = os.path.join(git_root, '.git')",
      "  git_dir = dot_git",
      "  if os.path.isfile(dot_git):",
      "    try:",
      "      first = open(dot_git, encoding='utf-8').readline().strip()",
      "      if first.startswith('gitdir:'):",
      "        gd = first[7:].strip()",
      "        git_dir = gd if os.path.isabs(gd) else os.path.normpath(os.path.join(git_root, gd))",
      "    except Exception: pass",
      "  exclude = os.path.join(git_dir, 'info', 'exclude')",
      "  os.makedirs(os.path.dirname(exclude), exist_ok=True)",
      "  ex_text = open(exclude, encoding='utf-8').read() if os.path.isfile(exclude) else ''",
      "  ex_lines = [ln.strip() for ln in ex_text.splitlines()]",
      "  proj_full = os.path.abspath(project).rstrip('/')",
      "  root_full = os.path.abspath(git_root).rstrip('/')",
      "  proj_rel = ''",
      "  if proj_full != root_full and proj_full.startswith(root_full + os.sep): proj_rel = proj_full[len(root_full)+1:].replace(os.sep, '/')",
      "  nl = chr(13) + chr(10) if chr(13) + chr(10) in ex_text else chr(10)",
      "  changed = False",
      "  for rel in linked:",
      "    entry = (proj_rel + '/' + rel) if proj_rel else rel",
      "    if entry in ex_lines: continue",
      "    if ex_text and not ex_text.endswith(chr(10)) and not ex_text.endswith(chr(13)): ex_text += nl",
      "    ex_text += entry + nl",
      "    ex_lines.append(entry)",
      "    changed = True",
      "  if changed:",
      "    open(exclude, 'w', encoding='utf-8', newline='').write(ex_text)",
      "print('ok')",
    ].join("\n");
    const out = await run("wsl.exe", ["-d", env.distro, "-e", "python3", "-c", script, baseDir].concat(list));
    if (!out.ok) return { ok: false, error: out.stderr || out.error || "err.linkFailed" };
    return { ok: true };
  }
  return { ok: false, error: "err.readOnlyServer" };
}

// 读任意文本文件。文件不存在时返回 missing: true，方便调用方区分“没装”和“读失败”
async function readTextFile(run, env, filePath) {
  if (env.kind === "local") {
    const out = await run("powershell", [
      "-NoProfile", "-NonInteractive", "-Command",
      "$ErrorActionPreference='Stop'; " +
      "if (-not (Test-Path -LiteralPath " + psQuote(filePath) + ")) { exit 3 }; " +
      "[Console]::Out.Write([System.IO.File]::ReadAllText(" + psQuote(filePath) + "))",
    ]);
    if (!out.ok) {
      if (out.code === 3) return { ok: false, missing: true, error: "err.fileMissing" };
      return { ok: false, error: out.stderr || out.error || "err.readFailed" };
    }
    return { ok: true, text: out.stdout };
  }

  // WSL：cat 出来
  const out = await run("wsl.exe", [
    "-d", env.distro, "-e", "bash", "-c",
    "[ -f " + shQuote(filePath) + " ] && cat " + shQuote(filePath) + " || exit 3",
  ]);
  if (!out.ok) {
    if (out.code === 3) return { ok: false, missing: true, error: "err.fileMissing" };
    return { ok: false, error: out.stderr || out.error || "err.readFailed" };
  }
  return { ok: true, text: out.stdout };
}

// 写任意文本文件。backup 为真时先把原文件复制成 .rune-bak
async function writeTextFile(run, env, filePath, text, backup) {
  if (env.kind === "local") {
    const script = [
      "$ErrorActionPreference='Stop'",
      "$p = " + psQuote(filePath),
      "$dir = Split-Path -Parent $p",
      "if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }",
      backup ? "$bakPath = $p + '.rune-bak'; if (Test-Path -LiteralPath $p) { $it = Get-Item -LiteralPath $p -Force; $t = $null; if ($it.Target) { $t = $it.Target; if ($t -is [array]) { $t = $t[0] } }; if ($t) { $bakPath = [string]$t + '.rune-bak' }; Copy-Item -LiteralPath $p -Destination $bakPath -Force }" : "",
      // 无 BOM 的 UTF-8，跟原文件一致
      "[System.IO.File]::WriteAllText($p, [Console]::In.ReadToEnd(), (New-Object System.Text.UTF8Encoding($false)))",
      "Write-Output 'ok'",
    ].filter(Boolean).join("\n");
    const out = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], text);
    if (!out.ok) return { ok: false, error: out.stderr || out.error || "err.writeFailed" };
    return { ok: true };
  }

  // WSL：用 python3 写，避免 shell 转义地狱。内容从 stdin 读
  const script =
    "import sys, os, shutil\n" +
    "p = sys.argv[1]\n" +
    "d = os.path.dirname(p)\n" +
    "os.makedirs(d, exist_ok=True)\n" +
    "if sys.argv[2] == '1' and os.path.exists(p):\n" +
    "    bak_p = (os.path.realpath(p) if os.path.islink(p) else p) + '.rune-bak'\n" +
    "    shutil.copy2(p, bak_p)\n" +
    "open(p, 'w', encoding='utf-8', newline='').write(sys.stdin.read())\n" +
    "print('ok')\n";

  const out = await run("wsl.exe", [
    "-d", env.distro, "-e", "python3", "-c", script, filePath, backup ? "1" : "0",
  ], text);
  if (!out.ok) return { ok: false, error: out.stderr || out.error || "err.writeFailed" };
  return { ok: true };
}

// 读配置文件
async function readConfig(run, env) {
  return readTextFile(run, env, env.configPath);
}

// 用 bun fmt 整理配置文件格式；失败不影响写入结果
async function formatConfigFile(run, env) {
  if (env.kind === "local") {
    await run("bun", ["fmt", "--no-script", env.configPath]);
    return;
  }
  if (env.kind === "wsl") {
    await run("wsl.exe", [
      "-d", env.distro, "-e", "bash", "-lc",
      'export PATH="$HOME/.bun/bin:$HOME/.local/bin:$HOME/.opencode/bin:$PATH"; bun fmt --no-script ' + shQuote(env.configPath),
    ]);
  }
}

// 写回配置文件，先备份，再用 bun fmt 统一格式
async function writeConfig(run, env, text) {
  const wrote = await writeTextFile(run, env, env.configPath, text, true);
  if (!wrote.ok) return wrote;
  await formatConfigFile(run, env);
  return wrote;
}

// 把某个 agent 的 model 和 disabled 设成指定值（model 传 null = 删掉；disabled 传 undefined = 不改）
async function applyAgentModel(run, env, agentId, value, disabled) {
  const read = await readConfig(run, env);
  // 项目级配置文件可能还不存在，第一次保存时从空对象开始建
  if (!read.ok && !read.missing) return read;
  const baseText = read.ok ? read.text : "{}";

  const edited = setAgentConfig(baseText, agentId, value, disabled);
  if (!edited.ok) return { ok: false, error: edited.error || "err.editFailed" };
  if (edited.text === read.text) return { ok: true, action: "noop", unchanged: true };

  const wrote = await writeConfig(run, env, edited.text);
  if (!wrote.ok) return wrote;
  return { ok: true, action: edited.action, unchanged: false };
}

// 一次改多个 agent 的 model（只动 model，不动 disabled）：读一次、写一次，避免逐个 agent 反复读写
async function applyAgentModels(run, env, edits) {
  const read = await readConfig(run, env);
  if (!read.ok && !read.missing) return read;
  const before = read.ok ? read.text : "{}";
  let text = before;
  const changedIds = [];
  for (const e of edits || []) {
    if (!e || !e.id) continue;
    const r = setAgentModel(text, e.id, e.model);
    if (!r.ok) return { ok: false, error: r.error || "err.editFailed" };
    if (r.text !== text) changedIds.push(e.id);
    text = r.text;
  }
  if (text === before) return { ok: true, changed: 0, changedIds: [], unchanged: true };
  const wrote = await writeConfig(run, env, text);
  if (!wrote.ok) return wrote;
  return { ok: true, changed: changedIds.length, changedIds, unchanged: false };
}

// 让服务器重新读配置。没有 CLI 通道就跳过
async function reloadConfig(run, env) {
  if (env.kind === "local") {
    if (!env.cli) return { ok: false, error: "err.cliMissing" };
    const out = await run(env.cli, (env.cliArgs || []).concat(["reload"]));
    return { ok: out.ok, error: out.ok ? "" : (out.stderr || out.error || "err.reloadFailed") };
  }
  if (env.kind === "wsl") {
    const out = await run("wsl.exe", [
      "-d", env.distro, "-e", "bash", "-lc",
      'export PATH="$HOME/.bun/bin:$HOME/.local/bin:$HOME/.opencode/bin:$PATH"; opencode reload',
    ]);
    return { ok: out.ok, error: out.ok ? "" : (out.stderr || out.error || "err.reloadFailed") };
  }
  return { ok: false, error: "err.reloadUnsupported" };
}

module.exports = { readConfig, writeConfig, readTextFile, writeTextFile, applyAgentModel, applyAgentModels, reloadConfig, resolveProjectPaths, ensureProjectConfigLinks, envPath, shQuote, psQuote };
