// 读 / 写 / 改配置文件 —— 按环境分流
//
// local        —— 本机路径，用 PowerShell 直接读写
// wsl:<distro> —— 走 wsl.exe 在发行版里跑命令
//
// 远程服务器没有文件系统通道，调用方应先判断 env.writable。

const { setAgentConfig } = require("./jsonc");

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
    return { configPath: cfg || cfgCands[0], optionsPath: omo || omoCands[0] };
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
    return { configPath: cfg || cfgCands[0], optionsPath: omo || omoCands[0] };
  }

  // 远程服务器没有文件通道：返回默认位置，调用方按只读处理
  return { configPath: cfgCands[0], optionsPath: omoCands[0] };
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
      backup ? "if (Test-Path -LiteralPath $p) { Copy-Item -LiteralPath $p -Destination ($p + '.rune-bak') -Force }" : "",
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
    "    shutil.copy2(p, p + '.rune-bak')\n" +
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

module.exports = { readConfig, writeConfig, readTextFile, writeTextFile, applyAgentModel, reloadConfig, resolveProjectPaths, envPath, shQuote, psQuote };
