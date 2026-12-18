import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"

export interface AgentPermission {
  action: string
  resource: string
  effect: "allow" | "deny" | "ask"
}

export interface AgentAsset {
  id: string
  description: string
  mode: "primary" | "subagent" | "all"
  color?: string
  permissions?: AgentPermission[]
  /** Path of the prompt inside the package, relative to the package root. */
  file: string
}

export interface AgentContent extends AgentAsset {
  system: string
}

export const AGENT_MANIFEST = "vendor/agents/manifest.json"

/**
 * Read the bundled agent prompts. The manifest carries everything the config
 * used to carry (description, mode, color, permissions); the prompt body is the
 * Markdown file next to it.
 */
export function readAgents(root: string): AgentContent[] {
  const manifestPath = resolve(root, AGENT_MANIFEST)
  if (!existsSync(manifestPath)) return []

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as AgentAsset[]
  const agents: AgentContent[] = []
  for (const agent of manifest) {
    const path = resolve(root, agent.file)
    if (!existsSync(path)) continue
    agents.push({ ...agent, system: readFileSync(path, "utf8") })
  }
  return agents
}

/** Normalize a configured id list: lowercased, trimmed, duplicates removed. */
export function disabledAgentIDs(value: unknown): Set<string> {
  if (!Array.isArray(value)) return new Set()
  const ids = value
    .filter((id): id is string => typeof id === "string")
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean)
  return new Set(ids)
}

/** Drop the bundled agents the user disabled. */
export function selectAgents(agents: AgentContent[], disabled: ReadonlySet<string>): AgentContent[] {
  if (disabled.size === 0) return agents
  return agents.filter((agent) => !disabled.has(agent.id.toLowerCase()))
}

/** The two OpenCode default agents this plugin can switch off. */
export const DISABLEABLE_BUILTINS = ["build", "plan"] as const

/** `builtin_agents: false` removes build and plan; any other value keeps them. */
export function disablesBuiltinAgents(value: unknown): boolean {
  return value === false
}

