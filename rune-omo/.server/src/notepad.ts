import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, resolve } from "node:path"
import { NOTEPAD_DIR, readBoulderState } from "./boulder"

export const NOTEPAD_SECTIONS = ["priority", "working", "manual"] as const
export type NotepadSection = (typeof NOTEPAD_SECTIONS)[number]

/** 每个分区的字符上限，超出时保留最新内容并裁掉最旧的行 */
export const NOTEPAD_LIMITS: Record<NotepadSection, number> = {
  priority: 4000,
  working: 12000,
  manual: 20000,
}

type AnyRecord = Record<string, unknown>

export interface NotepadContext {
  directoryFor(sessionID: string | undefined): Promise<string>
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

function record(value: unknown): AnyRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as AnyRecord) : undefined
}

/** 把 plan 名字清成安全的目录名 */
function safePlanName(name: string | undefined): string | undefined {
  const value = text(name)
  if (!value) return undefined
  const base = basename(value.replace(/\\/g, "/")).replace(/\.md$/i, "")
  const safe = base.replace(/[^A-Za-z0-9._-]/g, "_")
  return safe || undefined
}

/** 从输入或 boulder 状态里推断当前 notepad 的 plan 名字 */
function resolvePlanName(directory: string, input: AnyRecord): string {
  const explicit = safePlanName(text(input.plan))
  if (explicit) return explicit
  const state = readBoulderState(directory)
  const fromState = safePlanName(state?.plan_name) ?? safePlanName(state?.active_plan)
  if (fromState) return fromState
  return "work"
}

/** notepad 目录：.omo/notepads/<plan>/ */
function notepadDir(directory: string, plan: string): string {
  return resolve(directory, NOTEPAD_DIR, plan)
}

/** 某个分区的文件路径 */
function sectionPath(directory: string, plan: string, section: NotepadSection): string {
  return resolve(notepadDir(directory, plan), section + ".md")
}

/** 读取一个分区的文本（不存在返回空串） */
function readSection(path: string): string {
  if (!existsSync(path)) return ""
  try {
    return readFileSync(path, "utf8")
  } catch {
    return ""
  }
}

/** 裁掉最旧的内容，保留尾部，限制在 max 字符内 */
function trimToLimit(content: string, max: number): { text: string; removed: number } {
  if (content.length <= max) return { text: content, removed: 0 }
  const cut = content.length - max
  const next = content.slice(cut).replace(/^\r?\n/, "")
  return { text: next, removed: cut }
}

/** 追加内容并限制长度，返回裁剪信息 */
function appendSection(path: string, chunk: string, max: number): { added: number; removed: number } {
  mkdirSync(dirname(path), { recursive: true })
  const before = readSection(path)
  const prefix = before && !before.endsWith("\n") ? "\n" : ""
  const next = before + prefix + chunk.trimEnd() + "\n"
  const trimmed = trimToLimit(next, max)
  writeFileSync(path, trimmed.text)
  return { added: chunk.length, removed: trimmed.removed }
}

/** 统计一个分区的字符数与行数 */
function sectionStats(path: string, max: number): { chars: number; lines: number; limit: number; over: number } {
  const content = readSection(path)
  return {
    chars: content.length,
    lines: content ? content.split(/\r?\n/).filter((l) => l.length > 0).length : 0,
    limit: max,
    over: Math.max(0, content.length - max),
  }
}

/** 读取 notepad 的全部内容（返回给模型的文本） */
export async function runNotepadRead(raw: unknown, contextSessionID: string | undefined, ctx: NotepadContext): Promise<string> {
  const input = record(raw) ?? {}
  const directory = await ctx.directoryFor(contextSessionID)
  const plan = resolvePlanName(directory, input)
  const parts: string[] = ["# Notepad: " + plan]
  for (const section of NOTEPAD_SECTIONS) {
    const path = sectionPath(directory, plan, section)
    const content = readSection(path)
    parts.push("", "## " + section + " (" + content.length + "/" + NOTEPAD_LIMITS[section] + ")", content.trimEnd() || "(empty)")
  }
  return parts.join("\n")
}

/** 向指定分区追加文本 */
export async function runNotepadWrite(
  section: NotepadSection,
  raw: unknown,
  contextSessionID: string | undefined,
  ctx: NotepadContext,
): Promise<string> {
  const input = record(raw) ?? {}
  const content = text(input.text) ?? (typeof input.content === "string" ? input.content : undefined)
  if (!content) return "[ERROR] text is required."
  const directory = await ctx.directoryFor(contextSessionID)
  const plan = resolvePlanName(directory, input)
  const path = sectionPath(directory, plan, section)
  try {
    const result = appendSection(path, content, NOTEPAD_LIMITS[section])
    const stats = sectionStats(path, NOTEPAD_LIMITS[section])
    return (
      "Appended to " + section + " notepad for " + plan + ".\n" +
      "Chars: " + stats.chars + "/" + stats.limit + (result.removed > 0 ? " (trimmed " + result.removed + " old chars)" : "") +
      "\nPath: " + path
    )
  } catch (error) {
    return "[ERROR] Failed to write notepad: " + (error instanceof Error ? error.message : String(error))
  }
}

/** 把所有分区裁到上限内 */
export async function runNotepadPrune(raw: unknown, contextSessionID: string | undefined, ctx: NotepadContext): Promise<string> {
  const input = record(raw) ?? {}
  const directory = await ctx.directoryFor(contextSessionID)
  const plan = resolvePlanName(directory, input)
  const rows: string[] = []
  for (const section of NOTEPAD_SECTIONS) {
    const path = sectionPath(directory, plan, section)
    const before = readSection(path)
    const trimmed = trimToLimit(before, NOTEPAD_LIMITS[section])
    if (trimmed.removed > 0) {
      try {
        writeFileSync(path, trimmed.text)
      } catch (error) {
        rows.push(section + ": error " + (error instanceof Error ? error.message : String(error)))
        continue
      }
    }
    rows.push(section + ": " + before.length + " -> " + trimmed.text.length + " chars (removed " + trimmed.removed + ")")
  }
  return "Pruned notepad for " + plan + ":\n" + rows.join("\n")
}

/** 返回各分区的字符/行数统计 */
export async function runNotepadStats(raw: unknown, contextSessionID: string | undefined, ctx: NotepadContext): Promise<string> {
  const input = record(raw) ?? {}
  const directory = await ctx.directoryFor(contextSessionID)
  const plan = resolvePlanName(directory, input)
  const out: Record<string, unknown> = { plan, directory: notepadDir(directory, plan), sections: {} }
  const sections: Record<string, unknown> = {}
  for (const section of NOTEPAD_SECTIONS) {
    sections[section] = sectionStats(sectionPath(directory, plan, section), NOTEPAD_LIMITS[section])
  }
  out.sections = sections
  return JSON.stringify(out, null, 2)
}

/** 生成 6 个 notepad 工具定义，供 index.ts 注册 */
export function notepadTools(ctx: NotepadContext) {
  const readInput = {
    type: "object",
    properties: {
      plan: { type: "string", description: "Plan name; defaults to the active boulder plan" },
    },
    additionalProperties: false,
  } as const
  const writeInput = {
    type: "object",
    properties: {
      plan: { type: "string", description: "Plan name; defaults to the active boulder plan" },
      text: { type: "string", description: "Text to append to the notepad section" },
    },
    required: ["text"],
    additionalProperties: false,
  } as const
  const makeWrite = (section: NotepadSection, description: string) => ({
    name: "notepad_write_" + section,
    description,
    input: writeInput,
    options: { codemode: true },
    execute: async (input: unknown, context: unknown) => {
      const sessionID = text((context as AnyRecord | undefined)?.sessionID)
      return { content: await runNotepadWrite(section, input, sessionID, ctx) }
    },
  })
  return [
    {
      name: "notepad_read",
      description: "Read the plan's notepad: priority, working, and manual sections with their character counts.",
      input: readInput,
      options: { codemode: true },
      execute: async (input: unknown, context: unknown) => {
        const sessionID = text((context as AnyRecord | undefined)?.sessionID)
        return { content: await runNotepadRead(input, sessionID, ctx) }
      },
    },
    makeWrite("priority", "Append to the priority notepad section (most important findings, capped at 4000 chars)."),
    makeWrite("working", "Append to the working notepad section (task notes and progress, capped at 12000 chars)."),
    makeWrite("manual", "Append to the manual notepad section (reference notes, capped at 20000 chars)."),
    {
      name: "notepad_prune",
      description: "Trim each notepad section to its character limit, keeping the newest content.",
      input: readInput,
      options: { codemode: true },
      execute: async (input: unknown, context: unknown) => {
        const sessionID = text((context as AnyRecord | undefined)?.sessionID)
        return { content: await runNotepadPrune(input, sessionID, ctx) }
      },
    },
    {
      name: "notepad_stats",
      description: "Show notepad character and line counts for each section, and how far over the limit they are.",
      input: readInput,
      options: { codemode: true },
      execute: async (input: unknown, context: unknown) => {
        const sessionID = text((context as AnyRecord | undefined)?.sessionID)
        return { content: await runNotepadStats(input, sessionID, ctx) }
      },
    },
  ]
}
