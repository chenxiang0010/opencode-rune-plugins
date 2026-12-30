// 环境发现 —— 找出这台机器上有哪几套 OpenCode，各自的配置文件在哪
//
// 环境列表来自 Rune 的 Servers.List()（跟设置页右上角那个下拉同源），
// 这样 WSL 发行版由 Rune 的 wsl 插件贡献，不用自己枚举。
//
// 只有两类能直接读写配置文件：
//   local        —— 本机，走 PowerShell
//   wsl:<distro> —— WSL 发行版，走 wsl.exe
// 远程服务器（按地址加的）没有文件系统通道，只能读不能写。

// 清理 WSL 的输出。wsl.exe -l -q 返回的是 UTF-16LE，宿主按 UTF-8 解码后
// 每个字符后面会多出一个 NUL。发行版名都是 ASCII，所以直接去掉 NUL 就对了。
// 其余命令是正常 UTF-8，不受影响。
function cleanWslOutput(text) {
  if (!text) return "";
  return String(text)
    .replace(/\u0000/g, "")
    .replace(/^\uFEFF/, "")
    .replace(/\r/g, "");
}

// 查一个 WSL 发行版里的 OpenCode 环境：$HOME、配置目录、配置文件、CLI 路径
async function probeWsl(run, distro) {
  // 一次 shell 调用拿全部信息，省往返
  const script = [
    'echo "HOME=$HOME"',
    // jsonc 优先：两个都存在时只取第一个，不能像原来那样循环覆盖成 json
    'for p in "$HOME/.config/opencode/opencode.jsonc" "$HOME/.config/opencode/opencode.json"; do',
    '  [ -f "$p" ] && { echo "CONFIG=$p"; break; }',
    'done',
    'for c in "$HOME/.bun/bin/opencode" "$HOME/.local/bin/opencode" "$HOME/.opencode/bin/opencode"; do',
    '  [ -x "$c" ] && echo "CLI=$c" && break',
    'done',
    // 最后一行必须是 exit 0：上面任何一行用 && 短路失败，整段脚本的退出码
    // 就会变成 1，宿主当成命令失败，probeWsl 直接返回 null，WSL 环境就消失了
    'exit 0',
  ].join("\n");

  const out = await run("wsl.exe", ["-d", distro, "-e", "bash", "-c", script]);
  if (!out.ok) return null;

  const text = (out.stdout || "").replace(/\r/g, "");
  let home = null;
  let config = null;
  let cli = null;

  for (const line of text.split("\n")) {
    if (line.indexOf("HOME=") === 0) home = line.slice(5).trim();
    else if (line.indexOf("CONFIG=") === 0) config = line.slice(7).trim();
    else if (line.indexOf("CLI=") === 0) cli = line.slice(4).trim();
    else if (line.indexOf("CLI_PATH=") === 0) cli = cli || line.slice(9).trim();
  }

  if (!home) return null;
  return {
    configPath: config || home + "/.config/opencode/opencode.jsonc",
    configExists: !!config,
    cli: cli,
  };
}

// 检查一个文件是否存在（本机，走 PowerShell）
async function exists(run, path) {
  const out = await run("powershell", [
    "-NoProfile", "-NonInteractive", "-Command",
    "if (Test-Path -LiteralPath '" + String(path).replace(/'/g, "''") + "') { 'yes' }",
  ]);
  return (out.stdout || "").trim() === "yes";
}

// 在目录 dir 下挑一个存在的配置文件：优先 jsonc，其次 json
async function pickConfigIn(run, dir) {
  const base = String(dir).replace(/[\\/]+$/, "");
  const jsonc = base + "\\opencode.jsonc";
  const json = base + "\\opencode.json";
  if (await exists(run, jsonc)) return jsonc;
  if (await exists(run, json)) return json;
  return null;
}

// 查本机的 OpenCode 配置目录。
// 两条路，谁通用谁：
//   1. App.CliCommand() 跑一次 debug paths —— 最准，但宿主不给就没了
//   2. %USERPROFILE%\.config\opencode —— 官方默认位置，兜底
// 只要找到配置文件就算 writable，CLI 只用来跑 reload。
async function probeWindows(run, app) {
  let cli = null;
  let cliArgs = [];
  let configPath = null;

  // 路一：CLI
  const cmd = app && app.CliCommand ? app.CliCommand() : null;
  if (cmd && cmd.program) {
    cli = cmd.program;
    cliArgs = cmd.args || [];
    const out = await run(cli, cliArgs.concat(["debug", "paths"]));
    if (out.ok) {
      for (const line of (out.stdout || "").split("\n")) {
        const t = line.trim();
        if (t.indexOf("config ") === 0) {
          configPath = await pickConfigIn(run, t.slice(7).trim());
          break;
        }
      }
    }
  }

  // 路二：默认位置。
  // 窗口 VM 里没有 process.env，让 PowerShell 自己展开 $env:USERPROFILE
  if (!configPath) {
    const out = await run("powershell", [
      "-NoProfile", "-NonInteractive", "-Command",
      "$d = Join-Path $env:USERPROFILE '.config\\opencode'; " +
      "if (Test-Path -LiteralPath (Join-Path $d 'opencode.jsonc')) { Join-Path $d 'opencode.jsonc' } " +
      "elseif (Test-Path -LiteralPath (Join-Path $d 'opencode.json')) { Join-Path $d 'opencode.json' }",
    ]);
    const guess = (out.stdout || "").trim();
    if (out.ok && guess) configPath = guess;
  }

  if (!configPath) return null;
  return {
    configPath: configPath,
    configExists: true,
    cli: cli,
    cliArgs: cliArgs,
  };
}

module.exports = { cleanWslOutput, probeWsl, probeWindows };
