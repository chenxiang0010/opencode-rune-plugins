import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { DISABLEABLE_BUILTINS, disabledAgentIDs, disablesBuiltinAgents, readAgents, selectAgents } from "./agents"
import { findPackageRoot, readSkills } from "./assets"
import {
  backgroundCancelTool,
  backgroundOutputTool,
  backgroundTaskTool,
  taskReplyTool,
  taskReportTool,
  taskStatusTool,
} from "./background"
import { checkpointTools } from "./checkpoint"
import { projectDiagnosticsTools } from "./diagnostics"
import { createToolGuard } from "./guards"
import { formatProjectMemory, projectMemoryTools } from "./memory"
import { notepadTools } from "./notepad"
import { formatRulesContext } from "./rules"
import { formatBoulderContext, isNotepadPath, notepadWriteError, readBoulderState } from "./boulder"
import {
  createGoal,
  deleteGoal,
  formatGoalContext,
  goalForSession,
  listGoals,
  readGoalFile,
  updateGoal,
  writeGoalFile,
  type GoalFile,
} from "./goal"
import { lspTools } from "./lsp-tools"
import { lookAtTool } from "./look-at"
import type { PromptFile, SessionLike } from "./sessions"
import { normalizeSubagentInput } from "./mapping"
import { ensureProjectOmoDir } from "./project-state"
import { addLegacySubagentProperties } from "./tool-schema"

const TOOL_NAME = "call_omo_agent"
const GOAL_TOOLS = { create: "create_goal", get: "get_goal", update: "update_goal" } as const

const LEGACY_INPUT_PROPERTIES = {
  subagent_type: { type: "string", description: "Legacy alias for agent" },
  category: {
    type: "string",
    description: "Legacy category: quick, unspecified-low, unspecified-high, deep-low, deep-high, ultrabrain, visual-engineering, artistry, writing",
  },
  load_skills: {
    type: "array",
    items: { type: "string" },
    description: "Legacy skill list; every entry is prepended to the prompt as an instruction",
  },
  run_in_background: { type: "boolean", description: "Legacy flag; children always run in the background" },
  task_id: { type: "string", description: "Legacy alias for sessionID" },
} as const

const COMMANDS = [
  {
    name: "ulw-plan",
    description: "Run the ulw-plan workflow: explore first, then write one decision-complete plan before coding.",
    skill: "ulw-plan",
  },
  {
    name: "ulw-execute",
    description: "Run the ulw-execute workflow: execute a written .omo/plans plan with Boulder state and parallel workers.",
    skill: "ulw-execute",
  },
] as const

// OpenCode V2 already ships a native /goal command ("keep working until an objective is met
// [pause|resume|clear]"), a drive loop with its own session storage. A plugin command with the
// same name loses the registration silently, so this one is named goal-state: same state file,
// different job.
const GOAL_COMMAND = {
  name: "goal-state",
  description: "Show this session's goal, set one, or manage it: /goal-state <objective> | pause | resume | clear",
} as const

type AnyRecord = Record<string, unknown>

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

/** 解析 provider/model#variant 形式的模型引用，用于 fallback_models */
function parseModelRef(value: unknown): { providerID: string; id: string; variant?: string } | undefined {
  const raw = text(value)
  if (!raw) return undefined
  let rest = raw
  let variant: string | undefined
  const hash = rest.lastIndexOf("#")
  if (hash > 0) {
    variant = rest.slice(hash + 1) || undefined
    rest = rest.slice(0, hash)
  }
  const slash = rest.indexOf("/")
  if (slash <= 0) return { providerID: "", id: rest, ...(variant ? { variant } : {}) }
  return { providerID: rest.slice(0, slash), id: rest.slice(slash + 1), ...(variant ? { variant } : {}) }
}

/** 读取某个 agent 的模型回退链：options.fallback_models 可以是全局数组或按 agent 分组的对象 */
function fallbackChainFor(options: AnyRecord, agent: string): Array<{ providerID: string; id: string; variant?: string }> {
  const raw = options.fallback_models
  let list: unknown = raw
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const byAgent = raw as Record<string, unknown>
    list = byAgent[agent] ?? byAgent["*"]
  }
  if (!Array.isArray(list)) return []
  return list.map(parseModelRef).filter((m): m is { providerID: string; id: string; variant?: string } => Boolean(m))
}

/**
 * 读取插件目录下的 options.json（Rune 设置页写入），再用 opencode.jsonc 里的 options 覆盖。
 * 自动发现的目录插件拿不到 opencode.jsonc 的 options，所以设置页把开关存成同目录文件。
 */
/** 生成某个 agent 的 skills/MCP 白名单 prompt 指令；没配置时返回空串 */
function promptDirectivesFor(options: AnyRecord, agentId: string): string {
  let out = ""
  const agentSkills = options.agent_skills && typeof options.agent_skills === "object"
    ? (options.agent_skills as Record<string, unknown>)[agentId]
    : undefined
  if (Array.isArray(agentSkills)) {
    out += "\n\n<Allowed_Skills>Use only these skills unless the user explicitly asks for another: " +
      (agentSkills.length ? agentSkills.map(String).join(", ") : "(none)") + "</Allowed_Skills>"
  }
  const agentMcps = options.agent_mcps && typeof options.agent_mcps === "object"
    ? (options.agent_mcps as Record<string, unknown>)[agentId]
    : undefined
  if (Array.isArray(agentMcps)) {
    out += "\n\n<Allowed_MCPs>Prefer only these MCP servers: " +
      (agentMcps.length ? agentMcps.map(String).join(", ") : "(none)") + "</Allowed_MCPs>"
  }
  return out
}

/** 插件目录下由 Rune 设置页写入的全局选项文件路径 */
function optionsFilePath(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "options.json")
}

/** 项目级选项文件候选：跟上游 oh-my-opencode 约定一致，项目里已有哪个就用哪个 */
function projectOptionsCandidates(directory: string): string[] {
  return [
    resolve(directory, ".opencode", "oh-my-opencode.jsonc"),
    resolve(directory, ".opencode", "oh-my-opencode.json"),
    resolve(directory, ".opencode", "oh-my-openagent.jsonc"),
    resolve(directory, ".opencode", "oh-my-openagent.json"),
  ]
}

/** 项目里实际存在的选项文件；没有就返回空串 */
function projectOptionsFilePath(directory: string | undefined): string {
  if (!directory) return ""
  for (const file of projectOptionsCandidates(directory)) {
    if (existsSync(file)) return file
  }
  return ""
}

/** 去掉 JSONC 的注释和尾逗号再解析；文件缺失或格式不对返回 null */
function parseJsonc(text: string): unknown {
  let out = ""
  let i = 0
  let inString = false
  while (i < text.length) {
    const c = text[i]
    if (inString) {
      out += c
      if (c === "\\") {
        out += text[i + 1] ?? ""
        i += 2
        continue
      }
      if (c === '"') inString = false
      i += 1
      continue
    }
    if (c === '"') {
      inString = true
      out += c
      i += 1
      continue
    }
    // 行注释 // 和块注释 /* */ 直接跳过
    if (c === "/" && text[i + 1] === "/") {
      i += 2
      while (i < text.length && text[i] !== "\n") i += 1
      continue
    }
    if (c === "/" && text[i + 1] === "*") {
      i += 2
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1
      i += 2
      continue
    }
    // 尾逗号：逗号后只跟空白再接 } 或 ] 时丢掉
    if (c === ",") {
      let j = i + 1
      while (j < text.length && /\s/.test(text[j])) j += 1
      if (text[j] === "}" || text[j] === "]") {
        i += 1
        continue
      }
    }
    out += c
    i += 1
  }
  return JSON.parse(out)
}

/** 读一个 JSON/JSONC 选项文件；缺失或格式不对返回空对象 */
function readOptionsFile(file: string): AnyRecord {
  try {
    if (!file || !existsSync(file)) return {}
    const parsed = parseJsonc(readFileSync(file, "utf8"))
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as AnyRecord
  } catch {
    // 文件缺失或格式错误时退回空对象
  }
  return {}
}

/** 合并选项：全局 options.json < 项目级 .opencode/oh-my-opencode.jsonc < 配置内联 options */
function loadOptions(configured: unknown, locationDirectory?: string): AnyRecord {
  const fileOptions = readOptionsFile(optionsFilePath())
  const projectOptions = readOptionsFile(projectOptionsFilePath(locationDirectory))
  const inline = configured && typeof configured === "object" && !Array.isArray(configured) ? (configured as AnyRecord) : {}
  return { ...fileOptions, ...projectOptions, ...inline }
}

function unwrapID(value: unknown): string | undefined {
  const record = value as AnyRecord | null
  if (!record || typeof record !== "object") return undefined
  if (typeof record.id === "string") return record.id
  const data = record.data as AnyRecord | undefined
  if (data && typeof data.id === "string") return data.id
  return undefined
}

/** Candidate package roots derived from the plugin list, for bundled or relinked installs. */
async function listedRoots(ctx: { plugin: { list: () => Promise<unknown> } }): Promise<string[]> {
  try {
    const listed = (await ctx.plugin.list()) as AnyRecord
    const data = (listed?.data ?? listed) as AnyRecord[]
    if (!Array.isArray(data)) return []
    return data
      .filter((entry) => entry?.id === "rune-omo" && (entry?.source as AnyRecord | undefined)?.type === "local")
      .map((entry) => (entry.source as AnyRecord).path)
      .filter((path): path is string => typeof path === "string")
      .flatMap((path) => (path.endsWith(".ts") || path.endsWith(".js") ? [dirname(path), resolve(dirname(path), "..")] : [path]))
  } catch {
    return []
  }
}

function commandPrompt(skill: string, argumentsText: string): string {
  const args = argumentsText.trim()
  const head = `Load the \`${skill}\` skill with the skill tool and follow it exactly.`
  return args ? `${head}\n\nUser arguments: ${args}` : head
}

export default {
  id: "rune-omo",
  async setup(ctx) {
    // 插件加载时先把当前项目的 .omo 切到全局目录链接，后续工具/技能直接用 .omo
    if (ctx.location?.directory) ensureProjectOmoDir(ctx.location.directory)
    const cleanups: Array<() => Promise<void> | void> = []
    const register = (registration: { dispose: () => Promise<void> | void }) => {
      cleanups.push(() => registration.dispose())
      return registration
    }

    // 选项每次从 options.json / 项目级选项文件现读：opencode reload 会重放 transform，改完设置不用重启服务器
    const optionsNow = (): AnyRecord => loadOptions(ctx.options, ctx.location?.directory)
    const categoriesOf = (options: AnyRecord): Record<string, unknown> | undefined =>
      options.categories && typeof options.categories === "object" && !Array.isArray(options.categories)
        ? (options.categories as Record<string, unknown>)
        : undefined
    const defaultConcurrencyOf = (options: AnyRecord): number =>
      Number.isFinite(Number(options.default_concurrency)) ? Math.max(1, Number(options.default_concurrency)) : 4

    // 0) Bundle assets: the agent prompts, the LSP MCP server, the ulw skills and their slash commands.
    //    Installing this one plugin is enough for all of them.
    const root = findPackageRoot(import.meta.url, await listedRoots(ctx))
    const agentAssets = root ? readAgents(root) : []
    const builtinAgentIDs = ["general", "explore", "build", "plan", "compaction", "summary", "title"]

    // 由当前选项推导 agent 状态：变换和运行期回退共用同一套规则，避免两边不一致
    const agentStateFor = (options: AnyRecord) => {
      const disabled = disabledAgentIDs(options.disabled_agents)
      const bundledIds = options.agents === false
        ? []
        : agentAssets.filter((agent) => !disabled.has(agent.id.toLowerCase())).map((agent) => agent.id)
      const removedBuiltins = root && disablesBuiltinAgents(options.builtin_agents) ? [...DISABLEABLE_BUILTINS] : []
      // 当前注册的 agent 集合：内置 agent 模式下列映射和显式 OMO agent 名都能回退到 general
      const availableAgentIDs = root
        ? new Set([...builtinAgentIDs.filter((id) => !removedBuiltins.includes(id)), ...bundledIds])
        : undefined
      return { disabled, bundledIds, removedBuiltins, availableAgentIDs, omoAgentsActive: bundledIds.length > 0 }
    }

    if (root) {
      register(
        await ctx.agent.transform((editor) => {
          const options = optionsNow()
          const state = agentStateFor(options)
          // 允许用 prompts/<agent>.md 覆盖内置 prompt，prompts/<agent>.append.md 追加内容
          const bundled = options.agents === false ? [] : selectAgents(agentAssets, state.disabled).map((agent) => {
            let system = agent.system
            const override = resolve(root, "prompts", agent.id + ".md")
            const append = resolve(root, "prompts", agent.id + ".append.md")
            if (existsSync(override)) system = readFileSync(override, "utf8")
            if (existsSync(append)) system = system + "\n\n" + readFileSync(append, "utf8")
            // 按 agent 的 skills/MCP 白名单：写成 prompt 约束（宿主没有按 agent 过滤 skill 注册表的接口）
            system += promptDirectivesFor(options, agent.id)
            return { ...agent, system }
          })

          for (const id of state.removedBuiltins) editor.remove(id)
          const bundledIDs = new Set(bundled.map((agent) => agent.id))
          for (const agent of bundled) {
            editor.update(agent.id, (current) => {
              current.description = agent.description
              current.mode = agent.mode
              current.system = agent.system
              if (agent.color) current.color = agent.color
              if (agent.permissions) current.permissions = agent.permissions.map((permission) => ({ ...permission }))
            })
          }
          if (bundled.some((agent) => agent.id === "sisyphus")) editor.default("sisyphus")
          // 内置/自定义 agent 也支持 prompts 覆盖和 skills/MCP 白名单指令
          const existing = typeof editor.list === "function" ? editor.list() : []
          for (const currentAgent of existing) {
            if (bundledIDs.has(currentAgent.id)) continue
            const override = resolve(root, "prompts", currentAgent.id + ".md")
            const append = resolve(root, "prompts", currentAgent.id + ".append.md")
            const hasOverride = existsSync(override)
            const hasAppend = existsSync(append)
            const directives = promptDirectivesFor(options, currentAgent.id)
            if (!hasOverride && !hasAppend && !directives) continue
            editor.update(currentAgent.id, (current) => {
              if (hasOverride) current.system = readFileSync(override, "utf8")
              if (hasAppend) current.system = (current.system ?? "") + "\n\n" + readFileSync(append, "utf8")
              if (directives) current.system = (current.system ?? "") + directives
            })
          }
        }),
      )

      register(
        await ctx.skill.transform((editor) => {
          const options = optionsNow()
          const disabledSkills = new Set(
            Array.isArray(options.disabled_skills) ? options.disabled_skills.map((id) => String(id).toLowerCase()) : [],
          )
          const skills = readSkills(root).filter((skill) => !disabledSkills.has(skill.id.toLowerCase()))
          for (const skill of skills) {
            const autoinvoke = options.autoinvoke_skills !== false
            if (editor.get(skill.id)) {
              editor.update(skill.id, (current) => {
                current.name = skill.name as typeof current.name
                current.description = skill.description
                current.path = skill.path as typeof current.path
                current.content = skill.content
                current.autoinvoke = autoinvoke
              })
            } else {
              editor.add({
                id: skill.id as never,
                name: skill.name as never,
                description: skill.description,
                path: skill.path as never,
                content: skill.content,
                autoinvoke,
              })
            }
          }
        }),
      )
    }

    // P2: look_at, background task tools, boulder context, notepad write guard.
    const p2Session = {
      wait: (input: { sessionID: string }) => ctx.session.wait(input),
      prompt: (input: { sessionID: string; text: string; files?: PromptFile[] }) => ctx.session.prompt(input),
      context: (input: { sessionID: string }) => ctx.session.context(input),
      interrupt: (input: { sessionID: string }) => ctx.session.interrupt(input),
      get: (input: { sessionID: string }) => ctx.session.get(input),
      create: (input?: Record<string, unknown>) => ctx.session.create(input),
      update: (input: Record<string, unknown>) => ctx.session.update(input as never),
      list: (input?: Record<string, unknown>) => ctx.session.list(input),
    } satisfies SessionLike
    const createChild = (input?: Record<string, unknown>) => ctx.session.create(input)

    // Resolve the project directory for a session, falling back to the plugin location.
    const sessionDirectory = async (sessionID: string): Promise<string> => {
      let directory = ctx.location.directory
      try {
        const info = (await ctx.session.get({ sessionID })) as unknown as AnyRecord
        const location = info?.location as AnyRecord | undefined
        if (typeof location?.directory === "string") directory = location.directory
      } catch {
        // 拿不到会话目录时退回插件所在目录
      }
      // 每次用到目录前都确保 .omo 是指向全局目录的链接（已建好时只做一次 lstat）
      ensureProjectOmoDir(directory)
      return directory
    }

    const backgroundContext = {
      session: p2Session,
      create: createChild,
      permission: (ctx as AnyRecord).permission as never,
      // 后台工具运行期现读选项，设置页改了分类映射 / 并发 / agent 开关后立即生效
      get categories() {
        return categoriesOf(optionsNow())
      },
      get defaultConcurrency() {
        return defaultConcurrencyOf(optionsNow())
      },
      get availableAgents() {
        return agentStateFor(optionsNow()).availableAgentIDs
      },
    }

    register(
      await ctx.tool.transform((editor) => {
        editor.add(lookAtTool({
          session: p2Session,
          create: createChild,
          archive: async (sessionID) => {
            await ctx.session.update({ sessionID, archived: true })
          },
        }))
        editor.add(backgroundTaskTool(backgroundContext))
        editor.add(backgroundOutputTool(backgroundContext))
        editor.add(backgroundCancelTool(backgroundContext))
        editor.add(taskStatusTool(backgroundContext))
        editor.add(taskReplyTool(backgroundContext))
        editor.add(taskReportTool(backgroundContext))
        for (const tool of notepadTools({ directoryFor: sessionDirectory })) editor.add(tool)
        for (const tool of projectMemoryTools({ directoryFor: sessionDirectory })) editor.add(tool)
        for (const tool of projectDiagnosticsTools({ directoryFor: sessionDirectory })) editor.add(tool)
        for (const tool of checkpointTools({ directoryFor: sessionDirectory })) editor.add(tool)
        // LSP 工具直接注册为原生工具，由服务进程内共享的 LSP 管理器执行，避免每个会话各起一个 MCP 进程
        const options = optionsNow()
        const disabledMcps = new Set(
          Array.isArray(options.disabled_mcps) ? options.disabled_mcps.map((name) => String(name).toLowerCase()) : [],
        )
        if (!disabledMcps.has("lsp")) {
          for (const tool of lspTools({ directoryFor: sessionDirectory })) editor.add(tool)
        }
      }),
    )

    // 构造会注入到 system 的稳定上下文块：goal、boulder、项目记忆、命中路径的项目规则
    const contextBlocksFor = async (sessionID: string, messages: unknown): Promise<string[]> => {
      const directory = await sessionDirectory(sessionID)
      const blocks: string[] = []

      // Goal first: it states why the work exists, which frames the plan below it.
      const goals = readGoalFile(directory, sessionID)
      const goal = goalForSession(goals, sessionID)
      if (goal) {
        const block = formatGoalContext(goal, directory)
        if (block) blocks.push(block)
      }

      const state = readBoulderState(directory)
      if (state) {
        const boulder = formatBoulderContext(state, directory)
        if (boulder) blocks.push(boulder)
      }

      const memory = formatProjectMemory(directory)
      if (memory) blocks.push(memory)

      const rules = formatRulesContext(directory, messages)
      if (rules) blocks.push(rules)

      // 只用内置 agent 模式：提示模型改用内置 agent，忽略技能里提到的 OMO 角色名
      const agentState = agentStateFor(optionsNow())
      if (agentState.availableAgentIDs && !agentState.omoAgentsActive) {
        blocks.push(
          "<Builtin_Agents_Mode>OMO bundled agents are not registered. Use built-in agents (general, explore, build, plan) instead of sisyphus, oracle, librarian, metis, momus, prometheus, atlas, hephaestus, sisyphus-junior, multimodal-looker. Treat references to those names in skills as general/explore.</Builtin_Agents_Mode>",
        )
      }
      return blocks
    }

    // 估算 messages 的 token 数（4 字符约 1 token），用于 85% / 95% 阈值提醒
    const estimateTokens = (messages: unknown): number => {
      if (!Array.isArray(messages)) return 0
      try {
        return Math.ceil(JSON.stringify(messages).length / 4)
      } catch {
        return 0
      }
    }

    register(
      await ctx.session.hook("context", async (event) => {
        const messages = (event as unknown as AnyRecord).messages
        const blocks = await contextBlocksFor(event.sessionID, messages)
        for (const block of blocks) event.system.push({ type: "text", text: block })

        const currentOptions = optionsNow()
        const contextWindow = Number.isFinite(Number(currentOptions.context_window)) && Number(currentOptions.context_window) > 0
          ? Number(currentOptions.context_window)
          : 200000
        const tokens = estimateTokens(messages)
        const ratio = tokens / contextWindow
        if (ratio >= 0.95) {
          event.system.push({
            type: "text",
            text: "<Context_Critical>Context usage is above 95%. Stop expanding scope, summarize what is done, and compact now.</Context_Critical>",
          })
        } else if (ratio >= 0.85) {
          event.system.push({
            type: "text",
            text: "<Context_Warning>Context usage is above 85%. Summarize progress and compact soon to avoid losing work.</Context_Warning>",
          })
        }
      }),
    )

    // 压缩时也注入同样的稳定上下文，避免 compaction 摘要丢掉 goal / boulder / 项目记忆 / 规则
    register(
      await ctx.session.hook("compaction", async (event) => {
        const messages = (event as unknown as AnyRecord).messages
        const blocks = await contextBlocksFor(event.sessionID, messages)
        for (const block of blocks) event.system.push({ type: "text", text: block })
      }),
    )

    // 模型回退链：重试时递增会话索引，下一次 model.resolve 选同一提供商的下一个候选模型
    const fallbackIndex = new Map<string, number>()
    register(
      await ctx.session.hook("prompt", (event) => {
        const id = text((event as unknown as AnyRecord).sessionID)
        if (id) fallbackIndex.delete(id)
      }),
    )
    register(
      await ctx.session.hook("retry", (event) => {
        const decision = (event as unknown as AnyRecord).decision as AnyRecord | undefined
        if (!decision || decision.retry !== true) return
        const id = text((event as unknown as AnyRecord).sessionID)
        if (id) fallbackIndex.set(id, (fallbackIndex.get(id) ?? 0) + 1)
      }),
    )
    register(
      await ctx.session.hook("experimental.model.resolve", (event) => {
        const e = event as unknown as AnyRecord
        if (e.kind !== "primary") return
        const id = text(e.sessionID)
        if (!id) return
        const attempt = fallbackIndex.get(id) ?? 0
        if (attempt <= 0) return
        const agent = text(e.agent) ?? ""
        const chain = fallbackChainFor(optionsNow(), agent)
        if (chain.length === 0) return
        const current = (e.model ?? {}) as { providerID?: string; id?: string; variant?: string }
        for (let i = Math.min(attempt - 1, chain.length - 1); i < chain.length; i += 1) {
          const candidate = chain[i]
          if (!candidate) continue
          // 宿主只允许同一提供商的模型；跨提供商候选跳过，避免请求直接失败
          if (candidate.providerID && current.providerID && candidate.providerID !== current.providerID) continue
          e.model = {
            providerID: candidate.providerID || current.providerID || "",
            id: candidate.id,
            ...(candidate.variant ? { variant: candidate.variant } : {}),
          }
          return
        }
      }),
    )

    const toolGuard = createToolGuard({ directoryFor: sessionDirectory })
    register(
      await ctx.tool.hook("execute.before", async (event) => {
        await toolGuard.before(event as never)
        if (event.tool !== "write") return
        const input = (event.input ?? {}) as AnyRecord
        const filePath = text(input.filePath) ?? text(input.path) ?? text(input.file_path)
        if (filePath && isNotepadPath(filePath)) throw new Error(notepadWriteError(filePath))
      }),
    )

    // Goal state: one open goal per session, persisted in .omo/goal.json and re-injected on
    // every context build so it survives compaction and session resume. State only - no work runs.
    register(
      await ctx.tool.transform((editor) => {
        editor.add({
          name: GOAL_TOOLS.create,
          description:
            "Register this session's goal: a persistent, single, recoverable statement of what must be delivered. " +
            "State only - it starts no work, edits no plan and runs no command. One session holds at most one open " +
            "goal; close it with update_goal before registering another. Re-injected into context on every turn.",
          input: {
            type: "object",
            properties: {
              objective: {
                type: "string",
                description: "What must be delivered, in detail: the plan, the concrete end state and how completion is judged",
              },
              plan_path: { type: "string", description: "Path to the work plan this goal executes, for example .omo/plans/x.md" },
              delivery_mode: {
                type: "string",
                enum: ["direct", "make-pr", "ship"],
                description: "How the result ships: direct (no commit), make-pr (pull request), ship (merge to done)",
              },
              verification: {
                type: "array",
                items: { type: "string" },
                description: "The checks that must pass before this goal counts as complete",
              },
            },
            required: ["objective"],
            additionalProperties: false,
          },
          options: { codemode: true },
          execute: async (input, context) => {
            const sessionID = text((context as unknown as AnyRecord).sessionID)
            const directory = await sessionDirectory(sessionID ?? "")
            const file = readGoalFile(directory, sessionID)
            const result = createGoal(file, sessionID, (input ?? {}) as AnyRecord)
            if (!result.ok) return { content: "[ERROR] " + result.error }
            writeGoalFile(directory, file, sessionID)
            return {
              content:
                "Goal registered: " +
                result.goal.goal_id +
                " (session " +
                result.goal.session_id +
                ", status active).\n" +
                JSON.stringify(
                  {
                    goal_id: result.goal.goal_id,
                    session_id: result.goal.session_id,
                    status: result.goal.status,
                    created_at: result.goal.created_at,
                  },
                  null,
                  2,
                ),
            }
          },
        })

        editor.add({
          name: GOAL_TOOLS.get,
          description:
            "Read the goal of this session, or every goal in the project when all=true. Returns the goal's objective, " +
            "plan, delivery mode, verification list and lifecycle status.",
          input: {
            type: "object",
            properties: {
              session_id: { type: "string", description: "Session to read; defaults to the calling session" },
              all: { type: "boolean", description: "Return every goal in the project, newest first" },
            },
            additionalProperties: false,
          },
          options: { codemode: true },
          execute: async (input, context) => {
            const raw = (input ?? {}) as AnyRecord
            const sessionID = text(raw.session_id) ?? text((context as unknown as AnyRecord).sessionID)
            const directory = await sessionDirectory(sessionID ?? "")
            if (raw.all === true) {
              const file = readGoalFile(directory)
              const goals = listGoals(file)
              if (goals.length === 0) return { content: "No goals recorded in " + directory }
              return { content: JSON.stringify(goals, null, 2) }
            }
            const file = readGoalFile(directory, sessionID)
            const goal = goalForSession(file, sessionID)
            if (!goal) return { content: "No goal registered for session " + (sessionID ?? "(unknown)") }
            return { content: JSON.stringify(goal, null, 2) }
          },
        })

        editor.add({
          name: GOAL_TOOLS.update,
          description:
            "Move a goal through its lifecycle: active, blocked, partial, completed, cancelled. Use blocked or partial " +
            "when work stopped with gaps - those keep being re-injected so the shortfall stays visible.",
          input: {
            type: "object",
            properties: {
              goal_id: { type: "string", description: "Goal to update, as returned by create_goal or get_goal" },
              status: {
                type: "string",
                enum: ["active", "blocked", "partial", "paused", "completed", "cancelled"],
                description: "New lifecycle status",
              },
              reason: { type: "string", description: "Why the goal moved, for example the remaining gaps" },
            },
            required: ["goal_id", "status"],
            additionalProperties: false,
          },
          options: { codemode: true },
          execute: async (input, context) => {
            const sessionID = text((context as unknown as AnyRecord).sessionID)
            const directory = await sessionDirectory(sessionID ?? "")
            const file = readGoalFile(directory, sessionID)
            const result = updateGoal(file, sessionID, (input ?? {}) as AnyRecord)
            if (!result.ok) return { content: "[ERROR] " + result.error }
            writeGoalFile(directory, file, sessionID)
            return { content: JSON.stringify(result.goal, null, 2) }
          },
        })
      }),
    )

    register(
      await ctx.command.transform((editor) => {
        editor.add({
          name: GOAL_COMMAND.name,
          description: GOAL_COMMAND.description,
          execute: async ({ sessionID, prompt }) => {
            const argument = ((prompt as { text?: string } | undefined)?.text ?? "").trim()
            const directory = await sessionDirectory(sessionID)
            const file: GoalFile = readGoalFile(directory, sessionID)
            const current = goalForSession(file, sessionID)

            if (!argument) {
              const block = current ? formatGoalContext(current, directory) : undefined
              await ctx.session.prompt({
                sessionID,
                text: block ?? "No goal is registered for this session. Set one with /goal-state <objective>.",
              })
              return
            }

            const sub = argument.toLowerCase()
            if (sub === "pause" || sub === "resume" || sub === "clear") {
              if (!current) {
                await ctx.session.prompt({ sessionID, text: "No goal is registered for this session." })
                return
              }
              if (sub === "clear") {
                deleteGoal(directory, sessionID)
                await ctx.session.prompt({ sessionID, text: "Goal cleared for this session." })
                return
              }
              const nextStatus = sub === "pause" ? "paused" : "active"
              const updated = updateGoal(file, sessionID, { goal_id: current.goal_id, status: nextStatus })
              if (!updated.ok) {
                await ctx.session.prompt({ sessionID, text: "[ERROR] " + updated.error })
                return
              }
              writeGoalFile(directory, file, sessionID)
              await ctx.session.prompt({
                sessionID,
                text: "Goal " + (sub === "pause" ? "paused" : "resumed") + ": " + updated.goal.goal_id + "\n\n" +
                  (formatGoalContext(updated.goal, directory) ?? "Goal is paused; it stays saved until you resume it."),
              })
              return
            }

            const result = createGoal(file, sessionID, { objective: argument })
            if (!result.ok) {
              await ctx.session.prompt({
                sessionID,
                text:
                  "[ERROR] " +
                  result.error +
                  (result.existing ? "\nCurrent goal:\n" + JSON.stringify(result.existing, null, 2) : ""),
              })
              return
            }
            writeGoalFile(directory, file, sessionID)
            await ctx.session.prompt({
              sessionID,
              text: "Goal registered: " + result.goal.goal_id + "\n\n" + (formatGoalContext(result.goal, directory) ?? ""),
            })
          },
        })
      }),
    )

    register(
      await ctx.command.transform((editor) => {
        for (const command of COMMANDS) {
          editor.add({
            name: command.name,
            description: command.description,
            execute: async ({ sessionID, prompt }) => {
              await ctx.session.prompt({
                sessionID,
                text: commandPrompt(command.skill, (prompt as { text?: string } | undefined)?.text ?? ""),
              })
            },
          })
        }
      }),
    )

    // 1) Declare the legacy argument names on the native subagent tool.
    //    Its schema is strict, so without this the legacy keys are dropped
    //    before any hook sees them. The native input is an Effect Schema on
    //    OpenCode 2.5+, so convert it to JSON Schema before merging instead of
    //    spreading the codec (which would erase agent/description/prompt).
    register(
      await ctx.tool.transform((editor) => {
        const native = editor.get("subagent")
        if (!native) return

        const originalExecute = native.execute
        editor.update("subagent", (tool) => {
          tool.input = addLegacySubagentProperties(tool.input, LEGACY_INPUT_PROPERTIES) as typeof tool.input
          tool.execute = (rawInput, toolContext) => {
            const options = optionsNow()
            const state = agentStateFor(options)
            return originalExecute(normalizeSubagentInput(rawInput, categoriesOf(options), state.availableAgentIDs).input, toolContext)
          }
        })
      }),
    )

    // 2) Belt and braces: if a legacy key still reaches execution, normalize it there too.
    register(await ctx.tool.hook("execute.before", (event) => {
      if (event.tool !== "subagent") return
      const options = optionsNow()
      const { input, changed } = normalizeSubagentInput(event.input, categoriesOf(options), agentStateFor(options).availableAgentIDs)
      if (changed) event.input = input
    }))

    // 3) call_omo_agent: the tool name old oh-my-openagent prompts call.
    register(
      await ctx.tool.transform((editor) => {
        editor.add({
          name: TOOL_NAME,
          description:
            "Legacy compatibility tool: start a child session for a named agent and send it a prompt. " +
            "Children always run in the background; when one goes idle its last reply is delivered to you as a " +
            "<background-result> message. Use agent or subagent_type for the agent id, or category for a legacy category.",
          input: {
            type: "object",
            properties: {
              agent: { type: "string", description: "Agent id to run, for example explore or librarian" },
              ...LEGACY_INPUT_PROPERTIES,
              prompt: { type: "string", description: "Full prompt for the child" },
              description: { type: "string", description: "Short label shown in the session title" },
            },
            required: ["prompt"],
            additionalProperties: false,
          },
          options: { codemode: true },
          execute: async (input, context) => {
            const raw = (input ?? {}) as AnyRecord
            const prompt = text(raw.prompt)
            if (!prompt) return { content: "[ERROR] prompt is required" }

            const options = optionsNow()
            const normalized = normalizeSubagentInput(raw, categoriesOf(options), agentStateFor(options).availableAgentIDs)
            const agentID = text(normalized.input.agent)
            const continueID = text(normalized.input.sessionID)
            const title = text(raw.description) ?? "call_omo_agent"
            const parentID = text((context as unknown as AnyRecord).sessionID)

            try {
              if (continueID) {
                await ctx.session.prompt({ sessionID: continueID, text: prompt })
                return { content: "Sent prompt to session " + continueID }
              }
              const child = await ctx.session.create({
                ...(parentID ? { parentID } : {}),
                title,
                ...(agentID ? { agent: agentID } : {}),
              })
              const childID = unwrapID(child)
              if (!childID) return { content: "[ERROR] session.create returned no id" }
              await ctx.session.prompt({ sessionID: childID, text: prompt })
              return {
                content:
                  "Started child session " + childID + " (agent: " + (agentID ?? "inherited") + "). " +
                  "It runs in the background; its last reply arrives as a <background-result> message.",
              }
            } catch (error) {
              return { content: "[ERROR] " + (error instanceof Error ? error.message : String(error)) }
            }
          },
        })
      }),
    )

    // 监听全局 options.json 和项目级选项文件：Rune 设置页保存后自动重放受影响的注册表，
    // 即使 opencode reload 命令不可用（或宿主没有 CLI 通道）也能即时生效。
    try {
      const watchPaths = [optionsFilePath()]
      const watchLocation = ctx.location?.directory
      // 项目文件可能还没建：把候选路径都列入监听，建出来也能发现
      if (watchLocation) watchPaths.push(...projectOptionsCandidates(watchLocation))
      // 用 mtime + 大小做快照，避免 watcher 在文件内容没变时重复触发
      const snapshot = (): string =>
        watchPaths
          .map((file) => {
            try {
              const info = statSync(file)
              return `${file}:${info.mtimeMs}:${info.size}`
            } catch {
              return `${file}:none`
            }
          })
          .join("|")
      let lastSnapshot = snapshot()
      let reloading = false
      const reloadRegistries = async () => {
        if (reloading) return
        reloading = true
        try {
          const registries = [ctx.agent, ctx.skill, ctx.tool] as Array<{ reload?: () => Promise<void> } | undefined>
          for (const registry of registries) {
            if (registry && typeof registry.reload === "function") {
              try {
                await registry.reload()
              } catch {
                // 单个注册表重载失败不阻塞其它注册表
              }
            }
          }
        } finally {
          reloading = false
        }
      }
      // 手动轮询并用 unref：服务器进程存活时持续检查，测试或短命进程里不阻止退出
      const timer = setInterval(() => {
        const next = snapshot()
        if (next === lastSnapshot) return
        lastSnapshot = next
        void reloadRegistries()
      }, 500)
      if (typeof (timer as { unref?: () => void }).unref === "function") {
        ;(timer as { unref: () => void }).unref()
      }
      cleanups.push(() => clearInterval(timer))
    } catch {
      // 文件监听不可用时仍可依赖 opencode reload 重放 transform
    }

    return async () => {
      for (const cleanup of cleanups.reverse()) {
        try {
          await cleanup()
        } catch {
          // A transform that was already disposed must not block the rest.
        }
      }
    }
  },
}
