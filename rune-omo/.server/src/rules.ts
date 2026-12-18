import { existsSync, readdirSync, readFileSync } from "node:fs"
import { relative, resolve } from "node:path"

type AnyRecord = Record<string, unknown>

export interface ProjectRule {
  path: string
  name: string
  alwaysApply: boolean
  globs: string[]
  body: string
}

/** 解析 frontmatter 里的简单键值（globs/paths 支持逗号分隔或数组） */
function parseFrontmatter(text: string): { meta: Record<string, string | boolean | string[]>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!match) return { meta: {}, body: text }
  const meta: Record<string, string | boolean | string[]> = {}
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const idx = line.indexOf(":")
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    const rawValue = line.slice(idx + 1).trim()
    if (rawValue === "true") { meta[key] = true; continue }
    if (rawValue === "false") { meta[key] = false; continue }
    const isArray = rawValue.startsWith("[") && rawValue.endsWith("]")
    const value = isArray ? rawValue.slice(1, -1) : rawValue
    const list = value.split(",").map((v) => v.trim().replace(/^["']|["']$/g, "")).filter(Boolean)
    meta[key] = list.length > 1 || isArray || ["globs", "paths"].includes(key) ? list : (list[0] ?? "")
  }
  return { meta, body: text.slice(match[0].length).trim() }
}

/** 读取 .omo/rules 与 .claude/rules 下的规则文件 */
export function loadRules(directory: string): ProjectRule[] {
  const out: ProjectRule[] = []
  for (const dirName of [".omo/rules", ".claude/rules"]) {
    const dir = resolve(directory, dirName)
    if (!existsSync(dir)) continue
    let names: string[] = []
    try {
      names = readdirSync(dir).filter((n) => n.toLowerCase().endsWith(".md")).sort()
    } catch {
      continue
    }
    for (const name of names) {
      try {
        const path = resolve(dir, name)
        const text = readFileSync(path, "utf8")
        const { meta, body } = parseFrontmatter(text)
        const rawGlobs = meta.globs ?? meta.paths
        const globs = Array.isArray(rawGlobs) ? rawGlobs : typeof rawGlobs === "string" ? [rawGlobs] : []
        out.push({
          path,
          name,
          alwaysApply: meta.alwaysApply === true || meta.alwaysApply === "true",
          globs,
          body,
        })
      } catch {
        // skip unreadable rule
      }
    }
  }
  return out
}

/** 把 glob 转成简化正则：** 跨目录，* 不跨目录 */
function globToRegExp(glob: string): RegExp {
  const normalized = glob.replace(/\\/g, "/").replace(/^\.\//, "")
  let out = ""
  for (let i = 0; i < normalized.length; i += 1) {
    const c = normalized[i]
    if (c === "*") {
      if (normalized[i + 1] === "*") {
        // **/ 可以匹配零层或多层目录
        if (normalized[i + 2] === "/") {
          out += "(?:.*/)?"
          i += 2
        } else {
          out += ".*"
          i += 1
        }
      } else {
        out += "[^/]*"
      }
    } else if (c === "?") {
      out += "."
    } else {
      out += c.replace(/[.+^$()|[\]\\{}]/g, "\\$&")
    }
  }
  return new RegExp("^" + out + "$")
}

/** 从最近的会话消息里抓出文件路径，用于匹配带 glob 的规则 */
function collectPaths(messages: unknown): string[] {
  if (!Array.isArray(messages)) return []
  const paths = new Set<string>()
  const tail = messages.slice(-24)
  for (const message of tail) {
    let json = ""
    try {
      json = JSON.stringify(message)
    } catch {
      continue
    }
    const re = /"((?:[^"\\]|\\.)*\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|rb|php|cs|cpp|c|h|md|json|yaml|yml|css|scss|html|vue|svelte|sh|ps1))"/gi
    let match: RegExpExecArray | null
    while ((match = re.exec(json)) && paths.size < 80) {
      const value = (match[1] ?? "").replace(/\\/g, "/")
      if (value && value.length < 300) paths.add(value)
    }
  }
  return [...paths]
}

/** 生成命中的项目规则块；没有命中时返回 undefined */
export function formatRulesContext(directory: string, messages: unknown): string | undefined {
  const rules = loadRules(directory)
  if (rules.length === 0) return undefined
  const files = collectPaths(messages)
  const matched = rules.filter((rule) => {
    if (rule.alwaysApply) return true
    if (rule.globs.length === 0) return false
    return rule.globs.some((glob) => {
      const re = globToRegExp(glob)
      return files.some((file) => {
        const rel = relative(directory, resolve(directory, file)).replace(/\\/g, "/")
        return re.test(file) || re.test(rel)
      })
    })
  })
  if (matched.length === 0) return undefined
  const lines = ["<Project_Rules>", "## Project rules"]
  let budget = 4000
  for (const rule of matched) {
    const body = rule.body.length > budget ? rule.body.slice(0, budget) + "\n... (truncated)" : rule.body
    lines.push("", "### " + rule.name, body)
    budget -= body.length
    if (budget <= 0) break
  }
  lines.push("</Project_Rules>")
  return lines.join("\n")
}
