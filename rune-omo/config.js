// 读 / 写 / 改配置文件 —— 本机与 WSL 统一用 bun 落盘，批量改动只读写一次
//
// local        —— 直接跑 bun -e（base64 走 stdin，避免 PowerShell 编码和冷启动开销）
// wsl:<distro> —— 走 wsl.exe 在发行版里用 login PATH 跑 bun
//
// 远程服务器没有文件系统通道，调用方应先判断 env.writable。

const { setAgentModel, setAgentDisabled } = require("./jsonc");

// PowerShell 单引号字符串里，单引号写两遍
function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

// Rune 窗口插件沙箱（Psychoscript）没有 Buffer/TextEncoder/btoa，这里纯 JS 编码 UTF-8 字节的 base64
const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64Utf8(text) {
  const bytes = [];
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    let code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63] +
      (i + 1 < bytes.length ? B64_CHARS[(n >> 6) & 63] : "=") +
      (i + 2 < bytes.length ? B64_CHARS[n & 63] : "=");
  }
  return out;
}

// 本机直接跑 bun；WSL 走 login shell 导出 PATH 后用 exec bun "$@" 原样透传参数，不做 shell 转义
function bunRun(run, env, args, stdin) {
  if (env.kind === "wsl") {
    return run("wsl.exe", [
      "-d", env.distro, "-e", "bash", "-lc",
      'export PATH="$HOME/.bun/bin:$HOME/.local/bin:$HOME/.opencode/bin:$PATH"; exec bun "$@"',
      "rune-omo",
    ].concat(args), stdin);
  }
  return run("bun", args, stdin);
}

// bun -e 的 process.argv 是 [bun路径, ...参数]，从 argv[1] 开始取参数
const BUN_READ_SCRIPT =
  'import { existsSync, readFileSync } from "node:fs";' +
  'const p = process.argv[1];' +
  'if (!existsSync(p)) process.exit(3);' +
  'process.stdout.write(readFileSync(p));';

const BUN_WRITE_SCRIPT =
  'import { existsSync, mkdirSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";' +
  'import { dirname } from "node:path";' +
  'const [p, bak] = process.argv.slice(1);' +
  'const bytes = Buffer.from(readFileSync(0, "utf8").trim(), "base64");' +
  'mkdirSync(dirname(p), { recursive: true });' +
  'if (bak === "1" && existsSync(p)) copyFileSync(p, p + ".rune-bak");' +
  'writeFileSync(p, bytes);' +
  'process.stdout.write("ok");';

// 读任意文本文件。文件不存在时返回 missing: true，方便调用方区分“没装”和“读失败”
async function readTextFile(run, env, filePath) {
  const out = await bunRun(run, env, ["-e", BUN_READ_SCRIPT, filePath]);
  if (!out.ok) {
    if (out.code === 3) return { ok: false, missing: true, error: "err.fileMissing" };
    return { ok: false, error: out.stderr || out.error || "err.readFailed" };
  }
  return { ok: true, text: out.stdout };
}

// 写任意文本文件（UTF-8 无 BOM，内容以 base64 走 stdin）。backup 为真时先把原文件复制成 .rune-bak
async function writeTextFile(run, env, filePath, text, backup) {
  const out = await bunRun(run, env, ["-e", BUN_WRITE_SCRIPT, filePath, backup ? "1" : "0"], base64Utf8(text));
  if (!out.ok) return { ok: false, error: out.stderr || out.error || "err.writeFailed" };
  return { ok: true };
}

// 读配置文件
async function readConfig(run, env) {
  return readTextFile(run, env, env.configPath);
}

// 用 bun fmt 整理配置文件格式；失败不影响写入结果
async function formatConfigFile(run, env) {
  await bunRun(run, env, ["fmt", "--no-script", env.configPath]);
}

// 写回配置文件，先备份，再用 bun fmt 统一格式
async function writeConfig(run, env, text) {
  const wrote = await writeTextFile(run, env, env.configPath, text, true);
  if (!wrote.ok) return wrote;
  await formatConfigFile(run, env);
  return wrote;
}

// 一次改多个 agent 的 model / disabled：读一次、内存里改完、写一次并格式化一次。
// edits 元素为 { id, model, disabled }：model 为 undefined 不动 model（null 删除），disabled 为 undefined 不动 disabled。
// yieldFn（如 () => task.wait(0)）用来每几个 agent 让出一次协程，避免 Psychoscript 单段同步执行超 250ms 被杀。
async function applyAgentModels(run, env, edits, yieldFn) {
  const read = await readConfig(run, env);
  if (!read.ok && !read.missing) return read;
  const before = read.ok ? read.text : "{}";
  let text = before;
  const changedIds = [];
  const removedIds = [];
  let count = 0;
  for (const e of edits || []) {
    if (!e || !e.id) continue;
    const itemStart = text;
    let removed = false;
    if (e.model !== undefined) {
      const r1 = setAgentModel(text, e.id, e.model);
      if (!r1.ok) return { ok: false, error: r1.error || "err.editFailed" };
      removed = r1.action === "removed-agent";
      text = r1.text;
    }
    if (e.disabled !== undefined) {
      const prev = text;
      const r2 = setAgentDisabled(text, e.id, e.disabled === true);
      if (!r2.ok) return { ok: false, error: r2.error || "err.editFailed" };
      if (r2.text !== prev) removed = r2.action === "removed-agent";
      text = r2.text;
    }
    if (text !== itemStart) {
      changedIds.push(e.id);
      if (removed) removedIds.push(e.id);
    }
    count++;
    if (yieldFn && count % 3 === 0) await yieldFn();
  }
  if (text === before) return { ok: true, changed: 0, changedIds: [], removedIds: [], unchanged: true };
  // 写文件里的 base64 编码也是纯 JS 循环，写之前单独让出一段
  if (yieldFn) await yieldFn();
  const wrote = await writeConfig(run, env, text);
  if (!wrote.ok) return wrote;
  return { ok: true, changed: changedIds.length, changedIds, removedIds, unchanged: false };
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

module.exports = { readConfig, writeConfig, readTextFile, writeTextFile, applyAgentModels, reloadConfig, psQuote };
