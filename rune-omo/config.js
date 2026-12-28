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

module.exports = { readConfig, writeConfig, readTextFile, writeTextFile, applyAgentModel, reloadConfig, shQuote, psQuote };
