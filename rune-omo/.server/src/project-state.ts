// 项目级数据链接：.omo 运行时目录和项目级配置都放到全局目录，项目里只留链接。
// 这样切换 git 分支不影响状态和已设置的模型，删掉链接也只断开链接、全局数据还在。
import {
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { createHash } from "node:crypto"
import { homedir } from "node:os"
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path"
import { spawnSync } from "node:child_process"

// 项目级 OpenCode 配置文件候选，顺序要和 GUI 设置页 config.js 一致
export const PROJECT_CONFIG_FILES = [
  ".opencode/opencode.jsonc",
  ".opencode/opencode.json",
  "opencode.jsonc",
  "opencode.json",
]

// 项目级 OMO 选项文件候选，顺序要和 GUI 设置页 config.js、index.ts 里的读取顺序一致
export const PROJECT_OMO_FILES = [
  ".opencode/oh-my-opencode.jsonc",
  ".opencode/oh-my-opencode.json",
  ".opencode/oh-my-openagent.jsonc",
  ".opencode/oh-my-openagent.json",
]

/** 去掉 Windows 长路径前缀，方便比较路径 */
function stripWindowsPrefix(input: string): string {
  if (input.startsWith("\\\\?\\UNC\\")) return "\\\\" + input.slice(8)
  if (input.startsWith("\\\\?\\")) return input.slice(4)
  if (input.startsWith("\\??\\")) return input.slice(4)
  return input
}

/** 规范化路径用于比较：解析真实路径，Windows 下忽略大小写 */
function canonicalPath(input: string): string {
  let value = input
  try {
    value = realpathSync.native(input)
  } catch {
    value = resolve(input)
  }
  const normalized = resolve(stripWindowsPrefix(value))
  return process.platform === "win32" ? normalized.toLowerCase() : normalized
}

/** OpenCode 的全局数据根目录：Windows 上也是 ~/.local/share/opencode */
function opencodeDataRoot(): string {
  const xdg = process.env.XDG_DATA_HOME?.trim()
  const base = xdg ? resolve(xdg) : join(homedir(), ".local", "share")
  return join(base, "opencode")
}

/** 全局 OMO 数据根目录 */
export function globalOmoRoot(): string {
  return join(opencodeDataRoot(), "omo")
}

/** 项目路径生成稳定的目录名：项目名 + 路径哈希 */
function projectDirKey(directory: string, real: boolean): string {
  let pathValue = resolve(directory)
  if (real) {
    try {
      pathValue = realpathSync.native(directory)
    } catch {
      // 目录暂时不存在时用原路径算哈希
    }
  }
  const normalizedRaw = (real ? pathValue : pathValue.replace(/\\/g, "/")).replace(/\\/g, "/").replace(/\/+$/, "")
  const normalized = process.platform === "win32" ? normalizedRaw.toLowerCase() : normalizedRaw
  const hash = createHash("sha256").update(normalized).digest("hex").slice(0, 12)
  const name = (normalized.split("/").pop() || "project")
  const slug = name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "project"
  return slug + "-" + hash
}

/** 每个项目在全局目录里的独立 .omo 目录：项目名 + 路径哈希，避免不同项目的数据混在一起 */
export function projectOmoGlobalDir(directory: string): string {
  return join(globalOmoRoot(), projectDirKey(directory, true))
}

/** 项目级配置的全局目录：opencode.jsonc / oh-my-opencode.jsonc 都放这里；和 .omo 一样按真实路径算哈希 */
export function projectConfigGlobalDir(directory: string): string {
  return join(opencodeDataRoot(), "project-config", projectDirKey(directory, true))
}

/** 检查某个相对路径是否被 git 跟踪；跟踪的文件属于仓库共享配置，不换成链接 */
function isGitTracked(directory: string, rel: string): boolean {
  const result = spawnSync("git", ["-C", directory, "ls-files", "--error-unmatch", "--", rel], {
    windowsHide: true,
    timeout: 3000,
  })
  return result.status === 0
}

/** 读取链接指向的目标并规范化，用于判断现有链接是否已经指向正确位置 */
function linkTargetOf(linkPath: string): string | null {
  try {
    const raw = stripWindowsPrefix(readlinkSync(linkPath))
    const full = isAbsolute(raw) ? raw : resolve(dirname(linkPath), raw)
    return canonicalPath(full)
  } catch {
    return null
  }
}

/** 安全地 lstat，文件不存在时返回 null */
function lstatSafe(pathValue: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(pathValue)
  } catch {
    return null
  }
}

/** 把旧 .omo 目录里缺少的文件或目录复制到全局目录，已有文件不覆盖 */
function mergeCopy(src: string, dest: string): void {
  const info = lstatSync(src)
  if (info.isDirectory()) {
    mkdirSync(dest, { recursive: true })
    for (const entry of readdirSync(src)) mergeCopy(join(src, entry), join(dest, entry))
    return
  }
  if (existsSync(dest)) return
  mkdirSync(dirname(dest), { recursive: true })
  cpSync(src, dest, { recursive: false, force: false, errorOnExist: false })
}

/** 只删除链接本身，不碰链接指向的数据 */
function removeLinkOnly(linkPath: string): void {
  try {
    unlinkSync(linkPath)
  } catch {
    // Windows 的目录 junction 有时只能通过 rmdir 断开
    rmdirSync(linkPath)
  }
}

/** 创建目录链接：Windows 用 junction（无需管理员权限），其他系统用 symlink */
function createDirLink(target: string, linkPath: string): void {
  if (process.platform === "win32") {
    try {
      symlinkSync(target, linkPath, "junction")
      return
    } catch (error) {
      // 少数环境建不了 junction 时再退到普通目录符号链接
      try {
        symlinkSync(target, linkPath, "dir")
        return
      } catch {
        throw error
      }
    }
  }
  symlinkSync(target, linkPath, "dir")
}

/** 创建文件链接：Windows 需要开发者模式或用管理员权限，其他系统直接用 symlink；失败时尝试硬链接兜底 */
function createFileLink(target: string, linkPath: string): void {
  try {
    if (process.platform === "win32") symlinkSync(target, linkPath, "file")
    else symlinkSync(target, linkPath, "file")
    return
  } catch (error) {
    // 不能建符号链接时，同盘符下用硬链接也能共享同一份文件内容
    try {
      linkSync(target, linkPath)
      return
    } catch {
      throw error
    }
  }
}

/** 把旧的实体 .omo 目录迁移到全局目录，确认复制完整后替换成链接；失败时保留原目录 */
function migrateDirectory(linkPath: string, target: string): boolean {
  const backup = linkPath + ".migrating-" + process.pid + "-" + Date.now()
  for (const entry of readdirSync(linkPath)) mergeCopy(join(linkPath, entry), join(target, entry))
  // 复制完再核对一遍，缺东西就放弃迁移，不破坏原目录
  for (const entry of readdirSync(linkPath)) {
    if (!existsSync(join(target, entry))) return false
  }
  renameSync(linkPath, backup)
  try {
    createDirLink(target, linkPath)
  } catch (error) {
    // 链接没建成时把原目录还原，避免项目里的数据不见了
    renameSync(backup, linkPath)
    throw error
  }
  try {
    rmSync(backup, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch {
    // 旧目录清理不掉不影响链接生效
  }
  return true
}

/** 把项目里的单个配置文件换成指向全局目录的链接；createIfMissing 为真时没文件也会建一个空配置的链接 */
function ensureFileLink(sourcePath: string, targetPath: string, createIfMissing: boolean): boolean {
  mkdirSync(dirname(targetPath), { recursive: true })
  let info = lstatSafe(sourcePath)

  if (info?.isSymbolicLink()) {
    const current = linkTargetOf(sourcePath)
    if (current && current === canonicalPath(targetPath)) {
      // 链接已经正确；全局文件被删了就补回空配置，避免断链
      if (!existsSync(targetPath)) {
        writeFileSync(targetPath, "{}\n", "utf8")
      }
      return true
    }
    // 旧链接指向别处：新目标不存在时先把旧目标内容复制过来，再断开旧链接
    if (!existsSync(targetPath)) {
      try {
        const oldTarget = realpathSync.native(sourcePath)
        if (existsSync(oldTarget)) writeFileSync(targetPath, readFileSync(oldTarget))
      } catch {
        // 旧链接坏了就算了
      }
    }
    removeLinkOnly(sourcePath)
    info = null
  } else if (info?.isDirectory()) {
    return false
  } else if (info) {
    // 实体文件：全局目标不存在时先迁移内容；全局目标已存在时以全局为准
    if (!existsSync(targetPath)) {
      writeFileSync(targetPath, readFileSync(sourcePath))
    }
  } else if (!createIfMissing) {
    return false
  }

  if (!existsSync(targetPath)) {
    writeFileSync(targetPath, "{}\n", "utf8")
  }
  mkdirSync(dirname(sourcePath), { recursive: true })

  let backup: string | null = null
  if (info) {
    backup = sourcePath + ".migrating-" + process.pid + "-" + Date.now()
    renameSync(sourcePath, backup)
  }
  try {
    createFileLink(targetPath, sourcePath)
  } catch (error) {
    if (backup) renameSync(backup, sourcePath)
    throw error
  }
  if (backup) {
    try {
      rmSync(backup, { force: true })
    } catch {
      // 备份清不掉不影响链接生效
    }
  }
  return true
}

/** 向上找到包含 .git 的仓库根目录，没有 git 仓库时返回空 */
function findGitRoot(start: string): string | null {
  let current = resolve(start)
  while (true) {
    if (existsSync(join(current, ".git"))) return current
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

/** 找到仓库的 git 目录，兼容 .git 是文件的工作树和子模块 */
function resolveGitDir(root: string): string {
  const dotGit = join(root, ".git")
  const info = lstatSafe(dotGit)
  if (!info || info.isDirectory()) return dotGit
  try {
    const text = readFileSync(dotGit, "utf8")
    const match = /^gitdir:\s*(.+)$/m.exec(text)
    if (match) return resolve(root, match[1].trim())
  } catch {
    // 读不了 .git 文件时仍按普通 .git 目录处理
  }
  return dotGit
}

/** 把本地生成的链接写进仓库的 .git/info/exclude，不改项目里的 .gitignore */
function ensureGitExcludeEntries(directory: string, entries: string[]): void {
  const root = findGitRoot(directory)
  if (!root) return
  try {
    const projectRel = relative(root, resolve(directory)).replace(/\\/g, "/")
    const patterns: string[] = []
    for (const entry of entries) {
      const clean = String(entry || "").replace(/^\/+/, "")
      if (!clean) continue
      const value = projectRel ? projectRel + "/" + clean : clean
      if (patterns.indexOf(value) < 0) patterns.push(value)
    }
    if (!patterns.length) return
    const excludeFile = join(resolveGitDir(root), "info", "exclude")
    mkdirSync(dirname(excludeFile), { recursive: true })
    let text = ""
    try {
      text = readFileSync(excludeFile, "utf8")
    } catch {
      // 没有 exclude 文件时新建
    }
    const existing = new Set(text.split(/\r?\n/).map((line) => line.trim()))
    const missing = patterns.filter((entry) => !existing.has(entry))
    if (!missing.length) return
    const eol = text.includes("\r\n") ? "\r\n" : "\n"
    if (text.length > 0 && !text.endsWith("\n") && !text.endsWith("\r")) text += eol
    text += missing.join(eol) + eol
    writeFileSync(excludeFile, text, "utf8")
  } catch (error) {
    console.warn("[rune-omo] 写入 git exclude 失败:", error instanceof Error ? error.message : String(error))
  }
}

/** 找到项目里正在使用的配置文件和 OMO 选项文件，如果存在就迁移到全局目录并换成链接 */
function ensureExistingProjectConfigLinks(directory: string): void {
  const linked: string[] = []
  for (const candidates of [PROJECT_CONFIG_FILES, PROJECT_OMO_FILES]) {
    for (const rel of candidates) {
      const source = join(directory, rel)
      const info = lstatSafe(source)
      if (!info) continue
      if (info.isDirectory()) break
      // 被 git 跟踪的配置文件是仓库自己维护的，改成链接会让仓库变脏，跳过
      if (isGitTracked(directory, rel)) break
      try {
        const target = join(projectConfigGlobalDir(directory), rel)
        if (ensureFileLink(source, target, false)) linked.push(rel)
      } catch (error) {
        console.warn("[rune-omo] 项目配置链接失败 " + rel + ":", error instanceof Error ? error.message : String(error))
      }
      break
    }
  }
  if (linked.length) ensureGitExcludeEntries(directory, linked)
}

/** 确保项目的 .omo 是指向全局目录的链接、项目配置也链接到全局目录，并默认加入 .gitignore */
export function ensureProjectOmoDir(directory: string): void {
  try {
    if (!directory || !existsSync(directory)) return
    const linkPath = join(directory, ".omo")
    const target = projectOmoGlobalDir(directory)
    mkdirSync(target, { recursive: true })
    // 全局 .omo 目录自带 .gitignore，Windows 的目录链接指向它时项目里不用再写忽略规则
    writeFileSync(join(target, ".gitignore"), "*\n", "utf8")

    const info = lstatSafe(linkPath)
    let done = false
    if (info?.isSymbolicLink()) {
      const current = linkTargetOf(linkPath)
      if (current && current === canonicalPath(target)) {
        done = true
      } else {
        // 指向别处的旧链接只断开链接，不动它原来指向的内容
        removeLinkOnly(linkPath)
      }
    } else if (info?.isDirectory()) {
      // 老版本直接把 .omo 建在项目里：迁移到全局目录，migrateDirectory 内部已经建好链接
      migrateDirectory(linkPath, target)
      done = true
    } else if (info) {
      // 极少见的普通文件同名，挪到旁边保留起来再建链接
      renameSync(linkPath, linkPath + ".bak-" + Date.now())
    }

    if (!done) createDirLink(target, linkPath)
    ensureGitExcludeEntries(directory, [".omo"])
  } catch (error) {
    console.warn("[rune-omo] 准备项目 .omo 链接失败:", error instanceof Error ? error.message : String(error))
  }
  // 项目配置在设置页保存时会建链接；服务端会话加载时也补一遍已有的实体配置文件
  try {
    if (directory && existsSync(directory)) ensureExistingProjectConfigLinks(directory)
  } catch (error) {
    console.warn("[rune-omo] 准备项目配置链接失败:", error instanceof Error ? error.message : String(error))
  }
}
