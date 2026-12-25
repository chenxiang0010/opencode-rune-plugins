// omo 服务端插件：按服务器安装 / 卸载、读写选项文件
//
// 安装就是把插件目录里的 .server/ 复制到服务器的 <配置目录>/plugins/rune-omo/，
// 卸载就是删掉这个目录。OpenCode v2 会自动扫描 plugins 目录，无需改 opencode.jsonc。

const { readTextFile, writeTextFile, psQuote } = require("./config");

// 目标插件在服务器上的目录名
const TARGET_NAME = "rune-omo";

// 当前环境里目标目录的路径
function targetDir(env) {
  const sep = env.kind === "wsl" ? "/" : "\\";
  return String(env.pluginsDir || "").replace(/[\\/]+$/, "") + sep + TARGET_NAME;
}

// 选项文件路径（默认放在已安装插件目录里，跟着服务器走）。
// 项目级设置时 env.optionsPath 会被调用方换成项目里的 .opencode/oh-my-opencode.jsonc
function optionsPath(env) {
  if (env && env.optionsPath) return env.optionsPath;
  const sep = env.kind === "wsl" ? "/" : "\\";
  return targetDir(env) + sep + "options.json";
}

// 把 Windows 路径转成 WSL 里能访问的 /mnt/<盘符>/... 路径
function toWslPath(winPath) {
  const p = String(winPath || "").replace(/\\/g, "/");
  const m = /^([A-Za-z]):\/(.*)$/.exec(p);
  if (!m) return p;
  return "/mnt/" + m[1].toLowerCase() + "/" + m[2];
}

// 检查某个服务器上是否已经装了 rune-omo
async function checkInstalled(run, env) {
  const dir = targetDir(env);
  if (env.kind === "local") {
    const out = await run("powershell", [
      "-NoProfile", "-NonInteractive", "-Command",
      "if (Test-Path -LiteralPath " + psQuote(dir + "\\package.json") + ") { 'yes' } else { 'no' }",
    ]);
    return out.ok && (out.stdout || "").trim() === "yes";
  }
  if (env.kind === "wsl") {
    const out = await run("wsl.exe", [
      "-d", env.distro, "-e", "bash", "-c",
      "[ -f " + JSON.stringify(dir + "/package.json") + " ] && echo yes || echo no",
    ]);
    return out.ok && (out.stdout || "").trim() === "yes";
  }
  return false;
}

// 读服务器上的选项文件；没装或没写过时 options 为 null
async function readOptions(run, env) {
  const read = await readTextFile(run, env, optionsPath(env));
  if (!read.ok) {
    if (read.missing) return { ok: true, options: null };
    return { ok: false, error: read.error || "err.readFailed" };
  }
  try {
    const parsed = JSON.parse(read.text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: true, options: null };
    return { ok: true, options: parsed };
  } catch (e) {
    return { ok: false, error: "err.optionsBad" };
  }
}

// 把选项写回服务器上的 options.json
async function writeOptions(run, env, options) {
  const text = JSON.stringify(options || {}, null, 2) + "\n";
  return writeTextFile(run, env, optionsPath(env), text, false);
}

// 安装：把本地插件目录里的 .server/ 复制到服务器 plugins/rune-omo/
async function install(run, env, srcDir) {
  const dst = targetDir(env);
  if (env.kind === "local") {
    const script = [
      "$ErrorActionPreference='Stop'",
      "$src = " + psQuote(srcDir),
      "$dst = " + psQuote(dst),
      "if (-not (Test-Path -LiteralPath (Join-Path $src 'package.json'))) { throw 'payload missing' }",
      "$opt = Join-Path $dst 'options.json'",
      "$saved = $null",
      "if (Test-Path -LiteralPath $opt) { $saved = [System.IO.File]::ReadAllBytes($opt) }",
      "if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Recurse -Force }",
      "New-Item -ItemType Directory -Path $dst -Force | Out-Null",
      "Get-ChildItem -LiteralPath $src -Force | Where-Object { $_.Name -ne 'node_modules' } | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $dst -Recurse -Force }",
      "if ($saved -ne $null) { [System.IO.File]::WriteAllBytes($opt, $saved) }",
      "'ok'",
    ].join("\n");
    const out = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script]);
    if (!out.ok) return { ok: false, error: out.stderr || out.error || "err.installFailed" };
    return { ok: true };
  }
  if (env.kind === "wsl") {
    const script =
      "import sys, os, shutil\n" +
      "src, dst = sys.argv[1], sys.argv[2]\n" +
      "if not os.path.isfile(os.path.join(src, 'package.json')):\n" +
      "    raise SystemExit('payload missing: ' + src)\n" +
      "opt = os.path.join(dst, 'options.json')\n" +
      "saved = open(opt, 'rb').read() if os.path.isfile(opt) else None\n" +
      "if os.path.isdir(dst): shutil.rmtree(dst)\n" +
      "os.makedirs(os.path.dirname(dst), exist_ok=True)\n" +
      "shutil.copytree(src, dst, ignore=shutil.ignore_patterns('node_modules'))\n" +
      "if saved is not None: open(opt, 'wb').write(saved)\n" +
      "print('ok')\n";
    const out = await run("wsl.exe", [
      "-d", env.distro, "-e", "python3", "-c", script, toWslPath(srcDir), dst,
    ]);
    if (!out.ok) return { ok: false, error: out.stderr || out.error || "err.installFailed" };
    return { ok: true };
  }
  return { ok: false, error: "err.readOnlyServer" };
}

// 卸载：删掉服务器 plugins/rune-omo/ 目录
async function uninstall(run, env) {
  const dst = targetDir(env);
  if (env.kind === "local") {
    const script = [
      "$ErrorActionPreference='Stop'",
      "$dst = " + psQuote(dst),
      "if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Recurse -Force }",
      "'ok'",
    ].join("\n");
    const out = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script]);
    if (!out.ok) return { ok: false, error: out.stderr || out.error || "err.uninstallFailed" };
    return { ok: true };
  }
  if (env.kind === "wsl") {
    const script =
      "import sys, os, shutil\n" +
      "dst = sys.argv[1]\n" +
      "if os.path.isdir(dst): shutil.rmtree(dst)\n" +
      "print('ok')\n";
    const out = await run("wsl.exe", ["-d", env.distro, "-e", "python3", "-c", script, dst]);
    if (!out.ok) return { ok: false, error: out.stderr || out.error || "err.uninstallFailed" };
    return { ok: true };
  }
  return { ok: false, error: "err.readOnlyServer" };
}

module.exports = { TARGET_NAME, targetDir, optionsPath, toWslPath, checkInstalled, readOptions, writeOptions, install, uninstall };
