
import { existsSync, readFileSync } from "node:fs"
import { basename, isAbsolute, relative, resolve } from "node:path"

export const BOULDER_STATE_PATH = ".omo/boulder.json"
export const BOULDER_DIR = ".omo"
export const NOTEPAD_DIR = ".omo/notepads"

export interface BoulderState {
  active_plan?: string
  plan_name?: string
  status?: string
  started_at?: string
  ended_at?: string
  elapsed_ms?: number
  agent?: string
  worktree_path?: string
  session_ids?: string[]
}

export interface PlanProgress {
  total: number
  completed: number
  nextTask?: string
}

type AnyRecord = Record<string, unknown>

function record(value: unknown): AnyRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as AnyRecord) : undefined
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

export function readBoulderState(directory: string): BoulderState | undefined {
  const path = resolve(directory, BOULDER_STATE_PATH)
  if (!existsSync(path)) return undefined
  try {
    const parsed = record(JSON.parse(readFileSync(path, "utf8")))
    if (!parsed) return undefined
    return {
      ...(text(parsed.active_plan) ? { active_plan: text(parsed.active_plan) } : {}),
      ...(text(parsed.plan_name) ? { plan_name: text(parsed.plan_name) } : {}),
      ...(text(parsed.status) ? { status: text(parsed.status) } : {}),
      ...(text(parsed.started_at) ? { started_at: text(parsed.started_at) } : {}),
      ...(text(parsed.ended_at) ? { ended_at: text(parsed.ended_at) } : {}),
      ...(typeof parsed.elapsed_ms === "number" ? { elapsed_ms: parsed.elapsed_ms } : {}),
      ...(text(parsed.agent) ? { agent: text(parsed.agent) } : {}),
      ...(text(parsed.worktree_path) ? { worktree_path: text(parsed.worktree_path) } : {}),
      ...(Array.isArray(parsed.session_ids)
        ? { session_ids: parsed.session_ids.filter((id): id is string => typeof id === "string") }
        : {}),
    }
  } catch {
    return undefined
  }
}

export function parsePlanProgress(plan: string): PlanProgress {
  const lines = plan.split(/\r?\n/)
  let total = 0
  let completed = 0
  let nextTask: string | undefined

  for (const line of lines) {
    const match = /^\s*[-*]\s+\[([ xX])\]\s+(.+?)\s*$/.exec(line)
    if (!match) continue
    total += 1
    if ((match[1] ?? "").toLowerCase() === "x") {
      completed += 1
    } else if (!nextTask) {
      nextTask = (match[2] ?? "").replace(/[*_\`]/g, "").slice(0, 120)
    }
  }

  return {
    total,
    completed,
    ...(nextTask ? { nextTask } : {}),
  }
}

export function resolvePlanPath(directory: string, state: BoulderState): string | undefined {
  const plan = state.active_plan
  if (!plan) return undefined
  return isAbsolute(plan) ? plan : resolve(directory, plan)
}

function displayPath(directory: string, path: string): string {
  const rel = relative(directory, path)
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel.replace(/\\/g, "/") : path
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0s"
  const totalSeconds = Math.floor(ms / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return hours + "h " + minutes + "m " + seconds + "s"
  if (minutes > 0) return minutes + "m " + seconds + "s"
  return seconds + "s"
}

export function formatBoulderContext(state: BoulderState, directory: string, now: number = Date.now()): string | undefined {
  const status = (state.status ?? "active").toLowerCase()
  if (status === "completed" || status === "abandoned") return undefined

  const planPath = resolvePlanPath(directory, state)
  const planName = state.plan_name ?? (planPath ? basename(planPath) : undefined)
  if (!planPath && !planName) return undefined

  const lines: string[] = ["<Boulder_Context>", "## Active work plan (boulder)"]
  if (planPath) lines.push("Plan: " + displayPath(directory, planPath))

  let progress: PlanProgress | undefined
  if (planPath && existsSync(planPath)) {
    try {
      progress = parsePlanProgress(readFileSync(planPath, "utf8"))
    } catch {
      progress = undefined
    }
  }
  if (progress && progress.total > 0) {
    lines.push("Progress: " + progress.completed + "/" + progress.total + " tasks complete")
    if (progress.nextTask) lines.push("Next task: " + progress.nextTask)
  } else {
    lines.push("Progress: unknown (plan file missing or has no checkbox tasks)")
  }

  lines.push("Status: " + status)
  // 注意：这里不要用 Date.now() 算动态耗时。context 注入属于稳定前缀，
  // 每轮都变的值会打穿 prompt cache；只输出固定的 started_at 和已冻结的 elapsed_ms。
  if (state.started_at) lines.push("Started: " + state.started_at)
  if (typeof state.elapsed_ms === "number") lines.push("Elapsed: " + formatDuration(state.elapsed_ms))
  if (state.worktree_path) lines.push("Worktree: " + state.worktree_path)

  const notepadName = (planName ?? "work").replace(/\.md$/i, "")
  lines.push("Notepad: " + NOTEPAD_DIR + "/" + notepadName + "/")
  lines.push("")
  lines.push("Continue from the first unchecked task in the plan. Read the plan before acting.")
  lines.push(
    "Append learnings to the notepad with the notepad_write_priority / notepad_write_working / notepad_write_manual tools " +
      "or the edit tool. Never overwrite notepad files with write.",
  )
  lines.push("</Boulder_Context>")
  return lines.join("\n")
}

export function isNotepadPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase()
  for (const root of [".omo/notepads", ".sisyphus/notepads"]) {
    if (normalized === root) return true
    if (normalized.startsWith(root + "/")) return true
    if (normalized.includes("/" + root + "/")) return true
  }
  return false
}

export function resolveNotepadPath(filePath: string, directory: string): string {
  return isAbsolute(filePath) ? filePath : resolve(directory, filePath)
}

export function notepadWriteError(filePath: string): string {
  return (
    "Refused: Write to " + filePath + " is blocked because notepad files are append-only and Write would " +
    "destroy history. Use notepad_write_priority / notepad_write_working / notepad_write_manual or the edit tool instead."
  )
}
