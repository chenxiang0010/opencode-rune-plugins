import { existsSync } from "node:fs"
import { isAbsolute, resolve } from "node:path"

type AnyRecord = Record<string, unknown>

export interface GuardContext {
  directoryFor(sessionID: string | undefined): Promise<string>
}

export interface ToolBeforeEvent {
  tool?: string
  input?: unknown
  sessionID?: string
}

const LOOP_TOOLS = new Set(["read", "grep", "glob"])
const LOOP_WARN_AT = 3
const LOOP_BLOCK_AT = 5
const MAX_TRACKED_SESSIONS = 512

/** 把输入转成稳定签名字符串，键顺序不同但内容相同视为同一次调用 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]"
  const obj = value as AnyRecord
  const keys = Object.keys(obj).sort()
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableStringify(obj[k])).join(",") + "}"
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

function record(value: unknown): AnyRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as AnyRecord) : undefined
}

/** 生成工具执行前的守卫：循环调用拦截 + 搜索路径预检 */
export function createToolGuard(ctx: GuardContext) {
  const loops = new Map<string, { sig: string; count: number }>()

  return {
    async before(event: ToolBeforeEvent): Promise<void> {
      const tool = text(event.tool)
      if (!tool) return
      const sessionID = text(event.sessionID) ?? "default"

      if (LOOP_TOOLS.has(tool)) {
        const sig = tool + ":" + stableStringify(event.input ?? {})
        const prev = loops.get(sessionID)
        if (prev && prev.sig === sig) {
          prev.count += 1
          if (prev.count >= LOOP_BLOCK_AT) {
            throw new Error(
              "[tool-loop-guard] Blocked repeated identical " + tool + " call (" + prev.count +
                " times in a row). Change the arguments or use the result you already have.",
            )
          }
          if (prev.count === LOOP_WARN_AT) {
            console.warn("[tool-loop-guard] " + tool + " called " + prev.count + " times with identical input")
          }
        } else {
          loops.set(sessionID, { sig, count: 1 })
          if (loops.size > MAX_TRACKED_SESSIONS) {
            const oldest = loops.keys().next().value
            if (oldest !== undefined) loops.delete(oldest)
          }
        }
      }

      if (tool === "grep" || tool === "glob") {
        const input = record(event.input)
        const rawPath = text(input?.path) ?? text(input?.directory) ?? text(input?.dir)
        if (rawPath && !rawPath.includes("*") && !rawPath.includes("?")) {
          const directory = await ctx.directoryFor(event.sessionID)
          const target = isAbsolute(rawPath) ? rawPath : resolve(directory, rawPath)
          if (!existsSync(target)) {
            throw new Error(
              "[search-path-guard] Path does not exist: " + rawPath + ". Resolve it against the workspace before searching.",
            )
          }
        }
      }
    },
  }
}
