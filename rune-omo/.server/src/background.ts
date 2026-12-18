
import { normalizeSubagentInput } from "./mapping"
import {
  extractSessionID,
  formatFullSession,
  isSessionActive,
  latestAssistantText,
  sessionStatus,
  waitForIdle,
  type SessionLike,
} from "./sessions"

export const BACKGROUND_TASK_DESCRIPTION =
  "Run an agent task in the background. Returns the child session ID immediately; the child's last reply is delivered " +
  "to you as a <background-result> message when it finishes. Do NOT poll for results."

export const BACKGROUND_OUTPUT_DESCRIPTION =
  "Get output from a background task. V2 delivers the result automatically, so only call this after a " +
  "<background-result> notification or when you need the current transcript. Timeout values are in milliseconds."

export const BACKGROUND_CANCEL_DESCRIPTION =
  "Cancel a running background task, or all child tasks of this session. Use all=true before a final answer."

export const BACKGROUND_TASK_INPUT = {
  type: "object",
  properties: {
    description: { type: "string", description: "Short task description shown in the session title" },
    prompt: { type: "string", description: "Full detailed prompt for the agent" },
    agent: { type: "string", description: "Agent id to use (any registered agent)" },
    category: {
      type: "string",
      description: "Legacy category (quick, deep-low, ultrabrain, ...); resolves to an agent when agent is absent",
    },
    subagent_type: { type: "string", description: "Legacy alias for agent" },
  },
  required: ["description", "prompt"],
  additionalProperties: false,
} as const

export const BACKGROUND_OUTPUT_INPUT = {
  type: "object",
  properties: {
    task_id: { type: "string", description: "Session ID returned by background_task" },
    taskId: { type: "string", description: "Alias for task_id" },
    sessionID: { type: "string", description: "Alias for task_id" },
    block: { type: "boolean", description: "Wait for completion (default: false)" },
    timeout: { type: "number", description: "Max wait time in ms (default: 60000, max: 600000)" },
    full_session: { type: "boolean", description: "Return the full session transcript (default: false)" },
    include_thinking: { type: "boolean", description: "Include reasoning parts (default: false)" },
    message_limit: { type: "number", description: "Max messages to return (capped at 200)" },
    since_message_id: { type: "string", description: "Return messages after this message ID (exclusive)" },
    include_tool_results: { type: "boolean", description: "Include tool calls and results (default: false)" },
    from_end: { type: "boolean", description: "Read messages from the end of the session" },
    thinking_max_chars: { type: "number", description: "Max characters of reasoning to include (default: 2000)" },
  },
  additionalProperties: false,
} as const

export const BACKGROUND_CANCEL_INPUT = {
  type: "object",
  properties: {
    taskId: { type: "string", description: "Task ID to cancel (required if all=false)" },
    task_id: { type: "string", description: "Alias for taskId" },
    sessionID: { type: "string", description: "Alias for taskId" },
    all: { type: "boolean", description: "Cancel all running child tasks (default: false)" },
  },
  additionalProperties: false,
} as const

type AnyRecord = Record<string, unknown>

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

function record(value: unknown): AnyRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as AnyRecord) : undefined
}

function childrenFromList(value: unknown): AnyRecord[] {
  const listed = record(value)
  const data = Array.isArray(listed?.data) ? listed.data : Array.isArray(value) ? value : []
  return data.filter((entry): entry is AnyRecord => Boolean(record(entry)))
}

export interface PermissionContext {
  list?(input: { sessionID: string }): Promise<unknown>
  reply?(input: {
    sessionID: string
    requestID: string
    decision: "once" | "always" | "reject"
    feedback?: string
  }): Promise<unknown>
}

export interface BackgroundContext {
  session: SessionLike
  create(input?: Record<string, unknown>): Promise<unknown>
  permission?: PermissionContext
  categories?: Record<string, unknown>
  defaultConcurrency?: number
  availableAgents?: ReadonlySet<string>
}

const LOOP_WINDOW_MS = 10 * 60 * 1000
const LOOP_LIMIT = 3
const loopSignatures = new Map<string, { sig: string; count: number; at: number }>()

/** 简单等待，用于并发队列满时轮询空位 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 统计某个父会话下仍在运行的子会话数量 */
async function countActiveChildren(ctx: BackgroundContext, parentID: string): Promise<number> {
  try {
    const listed = await ctx.session.list({ parentID, limit: 100 })
    const children = childrenFromList(listed)
    let active = 0
    for (const child of children) {
      const id = text(child.id)
      if (!id) continue
      let info: unknown = child
      try {
        info = await ctx.session.get({ sessionID: id })
      } catch {
        // fall back to the list entry
      }
      if (isSessionActive(info)) active += 1
    }
    return active
  } catch {
    return 0
  }
}

/** 并发已满时等待空位，超时返回 false */
async function waitForSlot(ctx: BackgroundContext, parentID: string, max: number): Promise<boolean> {
  if (max <= 0) return true
  const deadline = Date.now() + 120_000
  while (await countActiveChildren(ctx, parentID) >= max) {
    if (Date.now() >= deadline) return false
    await sleep(500)
  }
  return true
}

/** 检测同一父会话重复提交相同后台任务，超过阈值时拦截 */
function checkLoop(parentID: string, agent: string, prompt: string): string | undefined {
  const now = Date.now()
  for (const [key, entry] of loopSignatures) {
    if (now - entry.at > LOOP_WINDOW_MS) loopSignatures.delete(key)
  }
  const sig = agent + "|" + prompt
  const prev = loopSignatures.get(parentID)
  if (prev && prev.sig === sig) {
    prev.count += 1
    prev.at = now
    if (prev.count >= LOOP_LIMIT) {
      return "Loop detector: the same background task was submitted " + prev.count + " times. Reuse the running task or change the prompt."
    }
  } else {
    loopSignatures.set(parentID, { sig, count: 1, at: now })
  }
  return undefined
}

/** 根据失败文本给出简单错误分类提示 */
export function classifyFailure(value: string): string | undefined {
  const textValue = value.toLowerCase()
  if (/429|rate limit|too many requests|quota|billing|credit/.test(textValue)) return "provider rate limit or quota exhausted; wait or switch model/provider."
  if (/context.*(limit|overflow)|token.*limit|too long/.test(textValue)) return "context window exceeded; compact or reduce the prompt."
  if (/401|403|unauthori[sz]ed|api key|credential|invalid token/.test(textValue)) return "authentication failed; check the provider API key."
  if (/timeout|timed out|etimedout/.test(textValue)) return "request timed out; retry or reduce the task scope."
  if (/econn|network|fetch failed|enotfound|socket/.test(textValue)) return "network error; check connectivity or retry."
  return undefined
}

export async function runBackgroundTask(raw: unknown, parentID: string | undefined, ctx: BackgroundContext): Promise<string> {
  const input = record(raw) ?? {}
  const normalized = normalizeSubagentInput(input, ctx.categories, ctx.availableAgents).input
  const agent = text(normalized.agent) ?? text(input.agent)
  const prompt = text(input.prompt)
  const description = text(input.description) ?? "background task"

  if (!agent) return "[ERROR] Agent parameter is required. Specify an agent such as \"explore\", \"librarian\", or \"general\"."
  if (!prompt) return "[ERROR] prompt is required."

  const loop = checkLoop(parentID ?? "global", agent, prompt)
  if (loop) return "[ERROR] " + loop

  const maxConcurrency = ctx.defaultConcurrency ?? 4
  if (parentID && maxConcurrency > 0) {
    const free = await waitForSlot(ctx, parentID, maxConcurrency)
    if (!free) {
      return "[ERROR] Concurrency limit (" + maxConcurrency + ") reached for this session. Wait for a task to finish or cancel one."
    }
  }

  try {
    const child = await ctx.create({
      ...(parentID ? { parentID } : {}),
      title: description,
      agent,
    })
    const sessionID = extractSessionID(child)
    if (!sessionID) return "[ERROR] session.create returned no session ID."

    await ctx.session.prompt({ sessionID, text: prompt })

    return (
      "Background task launched successfully.\n\n" +
      "Task ID: " + sessionID + "\n" +
      "Session ID: " + sessionID + "\n" +
      "Description: " + description + "\n" +
      "Agent: " + agent + "\n\n" +
      "Do NOT poll for results. Its last reply arrives as a <background-result> message when it goes idle."
    )
  } catch (error) {
    return "[ERROR] Failed to launch background task: " + (error instanceof Error ? error.message : String(error))
  }
}

function taskNotFound(taskID: string): string {
  if (/^bg[_-]/.test(taskID)) {
    return (
      "Task not found: " + taskID + "\n\n" +
      "This build uses the child session ID as the task ID (it starts with \"ses_\"). " +
      "Use the Task ID printed by background_task."
    )
  }
  return "Task not found: " + taskID
}

export async function runBackgroundOutput(raw: unknown, ctx: BackgroundContext): Promise<string> {
  const input = record(raw) ?? {}
  const taskID = text(input.task_id) ?? text(input.taskId) ?? text(input.sessionID)
  if (!taskID) return "[ERROR] task_id is required."

  let info: unknown
  try {
    info = await ctx.session.get({ sessionID: taskID })
  } catch {
    return taskNotFound(taskID)
  }

  const timeoutMs = Math.min(Math.max(1, Number(input.timeout ?? 60_000)), 600_000)
  let timedOut = false
  if (input.block === true) {
    try {
      const wait = await waitForIdle(ctx.session, taskID, timeoutMs)
      timedOut = wait.timedOut
    } catch {
      // The session may already be idle or gone; show whatever messages exist.
    }
    try {
      info = await ctx.session.get({ sessionID: taskID })
    } catch {
      // keep the previous info
    }
  }

  let messages: unknown
  try {
    messages = await ctx.session.context({ sessionID: taskID })
  } catch (error) {
    return "[ERROR] Failed to read session messages: " + (error instanceof Error ? error.message : String(error))
  }

  const status = sessionStatus(info, Array.isArray(messages) ? messages : [])
  const header = "Session: " + taskID + "\nStatus: " + status

  if (input.full_session === true) {
    const transcript = formatFullSession(messages, {
      includeThinking: input.include_thinking === true,
      includeToolResults: input.include_tool_results === true,
      messageLimit: typeof input.message_limit === "number" ? input.message_limit : undefined,
      sinceMessageId: text(input.since_message_id),
      fromEnd: input.from_end === true,
      thinkingMaxChars: typeof input.thinking_max_chars === "number" ? input.thinking_max_chars : undefined,
    })
    return header + "\n\n" + transcript + (timedOut ? "\n\n> Timed out after " + timeoutMs + "ms; the task is still running." : "")
  }

  const answer = latestAssistantText(messages)
  const hint = status === "failed" || status === "cancelled"
    ? classifyFailure((answer ?? "") + " " + JSON.stringify(info ?? {}))
    : undefined
  const hintLine = hint ? "\n\nHint: " + hint : ""
  if (!answer) {
    const note =
      status === "running"
        ? "The task is still running and has not produced an assistant reply yet. Do not poll; wait for <background-result>."
        : status === "cancelled"
          ? "The task was cancelled before producing an assistant reply."
          : status === "failed"
            ? "The task failed before producing an assistant reply."
            : "No assistant output yet. If the task was just launched, wait for the <background-result> notification."
    return (
      header + "\n\n" + note + hintLine +
      (timedOut ? "\n\n> Timed out after " + timeoutMs + "ms; the task is still running." : "")
    )
  }

  return header + "\n\n" + answer + hintLine + (timedOut ? "\n\n> Timed out after " + timeoutMs + "ms; the task is still running." : "")
}

export async function runBackgroundCancel(
  raw: unknown,
  parentID: string | undefined,
  ctx: BackgroundContext,
): Promise<string> {
  const input = record(raw) ?? {}

  if (input.all === true) {
    if (!parentID) return "[ERROR] Cannot cancel all tasks without a parent session."
    let listed: unknown
    try {
      listed = await ctx.session.list({ parentID, limit: 100 })
    } catch (error) {
      return "[ERROR] Failed to list child sessions: " + (error instanceof Error ? error.message : String(error))
    }

    const children = childrenFromList(listed)
    const running: AnyRecord[] = []
    for (const child of children) {
      const id = text(child.id)
      if (!id) continue
      let childInfo: unknown = child
      try {
        childInfo = await ctx.session.get({ sessionID: id })
      } catch {
        // fall back to the list entry
      }
      if (isSessionActive(childInfo)) running.push({ ...child, id })
    }

    if (running.length === 0) return "No running background tasks to cancel."

    const rows: string[] = []
    let cancelled = 0
    for (const child of running) {
      const id = child.id as string
      const title = text(child.title) ?? "(untitled)"
      try {
        const result = await ctx.session.interrupt({ sessionID: id })
        const interrupted = record(result)?.interrupted !== false
        if (interrupted) cancelled += 1
        rows.push("| \`" + id + "\` | " + title + " | " + (interrupted ? "cancelled" : "not running") + " |")
      } catch (error) {
        rows.push("| \`" + id + "\` | " + title + " | error: " + (error instanceof Error ? error.message : String(error)) + " |")
      }
    }

    return (
      "Cancelled " + cancelled + " background task(s):\n\n" +
      "| Session ID | Description | Status |\n" +
      "|---|---|---|\n" +
      rows.join("\n")
    )
  }

  const taskID = text(input.taskId) ?? text(input.task_id) ?? text(input.sessionID)
  if (!taskID) return "[ERROR] Provide a taskId, or set all=true to cancel all running tasks."

  let info: unknown
  try {
    info = await ctx.session.get({ sessionID: taskID })
  } catch {
    return "[ERROR] Task not found: " + taskID
  }

  if (!isSessionActive(info)) {
    return "[ERROR] Cannot cancel task: it is not running.\nSession: " + taskID
  }

  try {
    const result = await ctx.session.interrupt({ sessionID: taskID })
    const interrupted = record(result)?.interrupted !== false
    if (!interrupted) return "[ERROR] Failed to cancel task: " + taskID
    return "Task cancelled successfully\n\nTask ID: " + taskID + "\nSession ID: " + taskID
  } catch (error) {
    return "[ERROR] Error cancelling task: " + (error instanceof Error ? error.message : String(error))
  }
}

export const TASK_STATUS_DESCRIPTION =
  "Get a lightweight status summary for a background task: running/completed/failed/cancelled, its latest reply, " +
  "and any pending permission requests waiting for an answer. Use instead of pulling the full transcript."

export const TASK_REPLY_DESCRIPTION =
  "Answer a pending permission request of a background task: decision once, always, or reject. Optionally include feedback."

export const TASK_REPORT_DESCRIPTION =
  "Send a concise progress or blocker report from a child task to its parent session. The report is capped at 2000 characters."

export const TASK_STATUS_INPUT = {
  type: "object",
  properties: {
    task_id: { type: "string", description: "Child session ID returned by background_task" },
    taskId: { type: "string", description: "Alias for task_id" },
    sessionID: { type: "string", description: "Alias for task_id" },
  },
  additionalProperties: false,
} as const

export const TASK_REPLY_INPUT = {
  type: "object",
  properties: {
    task_id: { type: "string", description: "Child session ID that owns the permission request" },
    taskId: { type: "string", description: "Alias for task_id" },
    sessionID: { type: "string", description: "Alias for task_id" },
    request_id: { type: "string", description: "Pending permission request ID" },
    requestId: { type: "string", description: "Alias for request_id" },
    decision: {
      type: "string",
      enum: ["once", "always", "reject"],
      description: "once allows this request, always saves the rule, reject denies it",
    },
    feedback: { type: "string", description: "Optional reason shown when rejecting" },
  },
  required: ["request_id", "decision"],
  additionalProperties: false,
} as const

export const TASK_REPORT_INPUT = {
  type: "object",
  properties: {
    report: { type: "string", description: "Progress or blocker report for the parent session (max 2000 chars)" },
    status: { type: "string", description: "Optional short status label, for example working or blocked" },
  },
  required: ["report"],
  additionalProperties: false,
} as const

function extractPendingPermissions(value: unknown): string[] {
  const root = record(value)
  const list = Array.isArray(value)
    ? value
    : Array.isArray(root?.data)
      ? root.data
      : Array.isArray(root?.requests)
        ? root.requests
        : Array.isArray(root?.items)
          ? root.items
          : []
  const out: string[] = []
  for (const entry of list) {
    const item = record(entry)
    if (!item) continue
    const requestID = text(item.requestID) ?? text(item.requestId) ?? text(item.id)
    const action = text(item.action) ?? text(item.type) ?? "permission"
    const resources = Array.isArray(item.resources)
      ? item.resources.map((r) => String(r)).join(", ")
      : text(item.resource) ?? ""
    out.push((requestID ?? "(no id)") + " | " + action + (resources ? " | " + resources : ""))
    if (out.length >= 5) break
  }
  return out
}

export async function runTaskStatus(raw: unknown, contextSessionID: string | undefined, ctx: BackgroundContext): Promise<string> {
  const input = record(raw) ?? {}
  const taskID = text(input.task_id) ?? text(input.taskId) ?? text(input.sessionID) ?? contextSessionID
  if (!taskID) return "[ERROR] task_id is required."

  let info: unknown
  try {
    info = await ctx.session.get({ sessionID: taskID })
  } catch {
    return taskNotFound(taskID)
  }

  let messages: unknown = []
  try {
    messages = await ctx.session.context({ sessionID: taskID })
  } catch {
    // status still useful when transcript is unavailable
  }
  const infoRecord = record(info) ?? record(record(info)?.data) ?? {}
  const status = sessionStatus(info, Array.isArray(messages) ? messages : [])
  const agent = text(infoRecord.agent) ?? text(infoRecord.agentID) ?? "unknown"

  let pending: string[] = []
  if (ctx.permission?.list) {
    try {
      pending = extractPendingPermissions(await ctx.permission.list({ sessionID: taskID }))
    } catch {
      pending = []
    }
  }

  const answer = latestAssistantText(messages)
  const snippet = answer ? (answer.length > 1200 ? answer.slice(0, 1200) + "\n... (truncated)" : answer) : "(none)"
  const lines = [
    "Task: " + taskID,
    "Status: " + status + (status === "unknown" ? " (unconfirmed)" : ""),
    "Agent: " + agent,
    "Pending permissions: " + pending.length,
    ...pending.map((line) => "- " + line),
    "Latest reply:",
    snippet,
  ]
  if (status === "failed" || status === "cancelled") {
    const hint = classifyFailure((answer ?? "") + " " + JSON.stringify(info ?? {}))
    if (hint) lines.push("Hint: " + hint)
  }
  const output = lines.join("\n")
  return output.length > 4000 ? output.slice(0, 4000) + "\n... (truncated)" : output
}

export async function runTaskReply(raw: unknown, ctx: BackgroundContext): Promise<string> {
  const input = record(raw) ?? {}
  const taskID = text(input.task_id) ?? text(input.taskId) ?? text(input.sessionID)
  const requestID = text(input.request_id) ?? text(input.requestId) ?? text(input.id)
  const decision = text(input.decision)
  if (!taskID) return "[ERROR] task_id is required."
  if (!requestID) return "[ERROR] request_id is required."
  if (decision !== "once" && decision !== "always" && decision !== "reject") {
    return "[ERROR] decision must be once, always, or reject."
  }
  if (!ctx.permission?.reply) return "[ERROR] Permission API is unavailable in this host."

  try {
    await ctx.permission.reply({
      sessionID: taskID,
      requestID,
      decision,
      ...(text(input.feedback) ? { feedback: text(input.feedback) } : {}),
    })
    return "Permission " + requestID + " answered with " + decision + " for task " + taskID + "."
  } catch (error) {
    return "[ERROR] Failed to answer permission: " + (error instanceof Error ? error.message : String(error))
  }
}

export async function runTaskReport(raw: unknown, contextSessionID: string | undefined, ctx: BackgroundContext): Promise<string> {
  const input = record(raw) ?? {}
  const report = text(input.report)
  if (!report) return "[ERROR] report is required."
  if (!contextSessionID) return "[ERROR] task_report needs a calling session."
  const clipped = report.length > 2000 ? report.slice(0, 2000) + "\n... (truncated)" : report

  let info: unknown
  try {
    info = await ctx.session.get({ sessionID: contextSessionID })
  } catch {
    return "[ERROR] Failed to read current session " + contextSessionID
  }
  const infoRecord = record(info) ?? record(record(info)?.data) ?? {}
  const parentID =
    text(infoRecord.parentID) ?? text(infoRecord.parentId) ?? text(infoRecord.parent_id)
  if (!parentID) return "[ERROR] This session has no parent to report to."

  const status = text(input.status)
  try {
    await ctx.session.prompt({
      sessionID: parentID,
      text: "[task_report" + (status ? " status=" + status : "") + " from " + contextSessionID + "]\n" + clipped,
    })
  } catch (error) {
    return "[ERROR] Failed to send report to parent: " + (error instanceof Error ? error.message : String(error))
  }
  return "Report sent to parent session " + parentID + "."
}

export function backgroundTaskTool(ctx: BackgroundContext) {
  return {
    name: "background_task",
    description: BACKGROUND_TASK_DESCRIPTION,
    input: BACKGROUND_TASK_INPUT,
    options: { codemode: true },
    execute: async (input: unknown, context: unknown) => {
      const parentID = text((context as AnyRecord | undefined)?.sessionID)
      return { content: await runBackgroundTask(input, parentID, ctx) }
    },
  }
}

export function backgroundOutputTool(ctx: BackgroundContext) {
  return {
    name: "background_output",
    description: BACKGROUND_OUTPUT_DESCRIPTION,
    input: BACKGROUND_OUTPUT_INPUT,
    options: { codemode: true },
    execute: async (input: unknown) => ({ content: await runBackgroundOutput(input, ctx) }),
  }
}

export function backgroundCancelTool(ctx: BackgroundContext) {
  return {
    name: "background_cancel",
    description: BACKGROUND_CANCEL_DESCRIPTION,
    input: BACKGROUND_CANCEL_INPUT,
    options: { codemode: true },
    execute: async (input: unknown, context: unknown) => {
      const parentID = text((context as AnyRecord | undefined)?.sessionID)
      return { content: await runBackgroundCancel(input, parentID, ctx) }
    },
  }
}

export function taskStatusTool(ctx: BackgroundContext) {
  return {
    name: "task_status",
    description: TASK_STATUS_DESCRIPTION,
    input: TASK_STATUS_INPUT,
    options: { codemode: true },
    execute: async (input: unknown, context: unknown) => {
      const sessionID = text((context as AnyRecord | undefined)?.sessionID)
      return { content: await runTaskStatus(input, sessionID, ctx) }
    },
  }
}

export function taskReplyTool(ctx: BackgroundContext) {
  return {
    name: "task_reply",
    description: TASK_REPLY_DESCRIPTION,
    input: TASK_REPLY_INPUT,
    options: { codemode: true },
    execute: async (input: unknown) => ({ content: await runTaskReply(input, ctx) }),
  }
}

export function taskReportTool(ctx: BackgroundContext) {
  return {
    name: "task_report",
    description: TASK_REPORT_DESCRIPTION,
    input: TASK_REPORT_INPUT,
    options: { codemode: true },
    execute: async (input: unknown, context: unknown) => {
      const sessionID = text((context as AnyRecord | undefined)?.sessionID)
      return { content: await runTaskReport(input, sessionID, ctx) }
    },
  }
}
