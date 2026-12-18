/**
 * Pure argument mapping from the oh-my-openagent / V1 agent vocabulary to
 * OpenCode V2's subagent tool. No OpenCode imports: unit-testable on its own.
 */

/** V2 has no categories. Route each one to the agent that does that kind of work. */
export const CATEGORY_AGENTS: Readonly<Record<string, string>> = {
  "visual-engineering": "general",
  artistry: "general",
  ultrabrain: "general",
  "deep-low": "general",
  "deep-high": "general",
  quick: "sisyphus-junior",
  "unspecified-low": "sisyphus-junior",
  "unspecified-high": "general",
  writing: "general",
}

export const LEGACY_ONLY_KEYS = [
  "subagent_type",
  "category",
  "load_skills",
  "run_in_background",
  "task_id",
] as const

/** 11 个 OMO 自带 agent 的 id，用于内置 agent 模式下的回退判断 */
export const OMO_AGENT_IDS: ReadonlySet<string> = new Set([
  "sisyphus",
  "atlas",
  "hephaestus",
  "prometheus",
  "explore",
  "librarian",
  "metis",
  "momus",
  "multimodal-looker",
  "oracle",
  "sisyphus-junior",
])

/** 目标 agent 不可用时退回内置的 general */
function fallbackIfUnavailable(target: string | undefined, available?: ReadonlySet<string>): string | undefined {
  if (!target) return target
  if (!available) return target
  if (available.has(target)) return target
  return available.has("general") ? "general" : target
}

/** 解析 category：优先用 options.json 里的 categories 映射，再退回内置表；目标 agent 未注册时回退 general */
export function agentForCategory(category: string, custom?: unknown, availableAgents?: ReadonlySet<string>): string | undefined {
  const key = category.trim().toLowerCase()
  if (custom && typeof custom === "object" && !Array.isArray(custom)) {
    const entry = (custom as Record<string, unknown>)[key]
    if (typeof entry === "string" && entry.trim()) return fallbackIfUnavailable(entry.trim(), availableAgents)
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const agent = (entry as Record<string, unknown>).agent
      if (typeof agent === "string" && agent.trim()) return fallbackIfUnavailable(agent.trim(), availableAgents)
    }
  }
  return fallbackIfUnavailable(CATEGORY_AGENTS[key], availableAgents)
}

export function skillsPreamble(value: unknown): string {
  const skills = Array.isArray(value)
    ? value
        .map((entry) => {
          if (typeof entry === "string") return entry
          if (entry && typeof entry === "object" && "name" in entry) {
            return String((entry as { name?: unknown }).name ?? "")
          }
          return ""
        })
        .map((name) => name.trim())
        .filter(Boolean)
    : []
  if (skills.length === 0) return ""
  return (
    "Before you start, load these skills with the skill tool: " +
    skills.map((name) => "'" + name + "'").join(", ") +
    ".\n\n"
  )
}

export interface NormalizedSubagentInput {
  input: Record<string, unknown>
  changed: boolean
  legacy: boolean
}

/**
 * Rewrite a legacy subagent() call into V2's shape:
 *   subagent_type / category -> agent
 *   task_id                  -> sessionID
 *   load_skills              -> an instruction prepended to the prompt
 *   run_in_background        -> dropped (V2 children always run in the background)
 */
export function normalizeSubagentInput(raw: unknown, customCategories?: unknown, availableAgents?: ReadonlySet<string>): NormalizedSubagentInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { input: {}, changed: false, legacy: false }
  }

  const input: Record<string, unknown> = { ...(raw as Record<string, unknown>) }
  let changed = false
  let legacy = false

  const has = (key: string) => Object.prototype.hasOwnProperty.call(input, key)
  const drop = (key: string) => {
    if (!has(key)) return
    delete input[key]
    changed = true
  }

  if (has("subagent_type")) {
    legacy = true
    const target = input.subagent_type
    if (!has("agent") && typeof target === "string" && target.trim() !== "") {
      input.agent = target.trim()
    }
    drop("subagent_type")
  }

  if (has("category")) {
    legacy = true
    const category = input.category
    if (!has("agent") && typeof category === "string") {
      const target = agentForCategory(category, customCategories, availableAgents)
      if (target) input.agent = target
    }
    drop("category")
  }

  // 显式指定了未注册的 OMO agent 时，回退到内置 general（只用内置 agent 模式）
  if (has("agent") && typeof input.agent === "string" && availableAgents) {
    const requested = input.agent.trim()
    if (requested && !availableAgents.has(requested) && OMO_AGENT_IDS.has(requested)) {
      input.agent = availableAgents.has("general") ? "general" : requested
      changed = true
    }
  }

  if (has("task_id")) {
    legacy = true
    const sessionID = input.task_id
    if (!has("sessionID") && typeof sessionID === "string" && sessionID.trim() !== "") {
      input.sessionID = sessionID.trim()
    }
    drop("task_id")
  }

  if (has("load_skills")) {
    legacy = true
    const preamble = skillsPreamble(input.load_skills)
    if (preamble) {
      const prompt = typeof input.prompt === "string" ? input.prompt : ""
      input.prompt = preamble + prompt
    }
    drop("load_skills")
  }

  if (has("run_in_background")) {
    legacy = true
    drop("run_in_background")
  }

  // JSON Schema clients may send null or an empty string for the optional
  // model / sessionID fields; the native execute expects them to be absent.
  for (const key of ["model", "sessionID"] as const) {
    if (has(key) && (input[key] === null || input[key] === "")) {
      drop(key)
    }
  }

  return { input, changed, legacy }
}
