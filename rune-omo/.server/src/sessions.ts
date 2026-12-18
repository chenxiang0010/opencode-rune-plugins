
export interface RawSessionMessage {
  id?: string
  type?: string
  text?: string
  content?: unknown
  parts?: unknown
  files?: unknown
  time?: { created?: number | string | Date }
  agent?: string
}

export interface NormalizedTool {
  name: string
  status: string
  input?: unknown
  output?: string
}

export interface NormalizedMessage {
  id?: string
  type: string
  text?: string
  reasoning?: string
  tools: NormalizedTool[]
  files: string[]
  created?: number
  agent?: string
}

export interface WaitResult {
  timedOut: boolean
}

type AnyRecord = Record<string, unknown>

function record(value: unknown): AnyRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as AnyRecord) : undefined
}

function asText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined
}

export function extractSessionID(value: unknown): string | undefined {
  if (typeof value === "string") return value
  const direct = record(value)
  if (!direct) return undefined
  if (typeof direct.id === "string") return direct.id
  const data = record(direct.data)
  if (data && typeof data.id === "string") return data.id
  return undefined
}

export function timeValue(value: unknown): number | undefined {
  if (typeof value === "number") return value
  if (typeof value === "string") {
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? undefined : parsed
  }
  if (value instanceof Date) return value.getTime()
  return undefined
}

export function isSessionActive(info: unknown): boolean {
  const infoRecord = record(info)
  const time = record(infoRecord?.time)
  if (!time) return false
  const busy = timeValue(time.busy)
  const idle = timeValue(time.idle)
  if (busy !== undefined) return idle === undefined || busy > idle
  // A just-created session has neither timestamp yet; it is starting, not finished.
  return idle === undefined
}

export function hasIdleMessage(messages: readonly unknown[]): boolean {
  return messages.some((message) => record(message)?.type === "idle")
}

export type SessionStatus = "running" | "completed" | "failed" | "cancelled" | "unknown"

export function sessionStatus(info: unknown, messages: readonly unknown[]): SessionStatus {
  if (isSessionActive(info)) return "running"
  const infoRecord = record(info)
  const outcome = asText(infoRecord?.outcome)
  if (outcome === "interrupted") return "cancelled"
  if (outcome === "failed") return "failed"
  if (outcome === "succeeded") return "completed"
  if (hasIdleMessage(messages)) return "completed"
  return "unknown"
}

function collectToolOutput(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined
  const pieces: string[] = []
  for (const entry of content) {
    const entryRecord = record(entry)
    if (!entryRecord) continue
    const text = asText(entryRecord.text)
    if (text) pieces.push(text)
    else if (entryRecord.type === "file") {
      const name = asText(entryRecord.name) ?? "file"
      pieces.push("[" + name + "]")
    }
  }
  return pieces.length > 0 ? pieces.join("\n") : undefined
}

function normalizeAssistantParts(parts: unknown): Pick<NormalizedMessage, "text" | "reasoning" | "tools"> {
  const texts: string[] = []
  const reasoning: string[] = []
  const tools: NormalizedTool[] = []
  if (!Array.isArray(parts)) return { tools }

  for (const part of parts) {
    const partRecord = record(part)
    if (!partRecord) continue
    const type = partRecord.type
    const text = asText(partRecord.text)
    if (type === "text" && text) texts.push(text)
    else if (type === "reasoning" || type === "thinking") {
      if (text) reasoning.push(text)
    } else if (type === "tool") {
      const state = record(partRecord.state)
      const status = asText(state?.status) ?? "unknown"
      const name = asText(partRecord.name) ?? asText(partRecord.tool) ?? "tool"
      tools.push({
        name,
        status,
        input: state?.input,
        output: collectToolOutput(state?.content),
      })
    }
  }

  return {
    ...(texts.length > 0 ? { text: texts.join("\n") } : {}),
    ...(reasoning.length > 0 ? { reasoning: reasoning.join("\n") } : {}),
    tools,
  }
}

export function normalizeMessage(value: unknown): NormalizedMessage | undefined {
  const message = record(value)
  if (!message) return undefined

  const legacyInfo = record(message.info)
  const type = asText(message.type) ?? asText(legacyInfo?.role) ?? "unknown"
  const parts = Array.isArray(message.content) ? message.content : message.parts
  const assistantParts = normalizeAssistantParts(parts)

  const files: string[] = []
  if (Array.isArray(message.files)) {
    for (const file of message.files) {
      const fileRecord = record(file)
      const name = asText(fileRecord?.name)
      if (name) files.push(name)
    }
  }

  const text = asText(message.text) ?? assistantParts.text
  const reasoning = assistantParts.reasoning
  const agent = asText(message.agent)

  return {
    ...(typeof message.id === "string" ? { id: message.id } : {}),
    type,
    ...(text ? { text } : {}),
    ...(reasoning ? { reasoning } : {}),
    tools: assistantParts.tools,
    files,
    ...(timeValue(record(message.time)?.created) !== undefined
      ? { created: timeValue(record(message.time)?.created) as number }
      : {}),
    ...(agent ? { agent } : {}),
  }
}

export function normalizeMessages(messages: unknown): NormalizedMessage[] {
  if (!Array.isArray(messages)) return []
  const normalized: NormalizedMessage[] = []
  for (const message of messages) {
    const item = normalizeMessage(message)
    if (item) normalized.push(item)
  }
  return normalized
}

export function latestAssistantText(messages: unknown): string | null {
  const normalized = normalizeMessages(messages)
  for (let index = normalized.length - 1; index >= 0; index -= 1) {
    const message = normalized[index]
    if (!message) continue
    if (message.type === "assistant" && message.text) return message.text
  }
  return null
}

export interface FullSessionOptions {
  includeThinking?: boolean
  includeToolResults?: boolean
  messageLimit?: number
  sinceMessageId?: string
  fromEnd?: boolean
  thinkingMaxChars?: number
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max) + "\n... (truncated)"
}

function formatInput(input: unknown): string | undefined {
  if (input === undefined || input === null) return undefined
  try {
    const text = JSON.stringify(input)
    return text && text !== "{}" ? text : undefined
  } catch {
    return String(input)
  }
}

export function formatFullSession(messages: unknown, options: FullSessionOptions = {}): string {
  let normalized = normalizeMessages(messages)
  if (normalized.length === 0) return "No messages."

  if (options.sinceMessageId) {
    const index = normalized.findIndex((message) => message.id === options.sinceMessageId)
    if (index >= 0) normalized = normalized.slice(index + 1)
  }

  const limit = Math.max(1, Math.min(options.messageLimit ?? 50, 200))
  normalized =
    options.fromEnd === true
      ? normalized.slice(Math.max(0, normalized.length - limit))
      : normalized.slice(0, limit)

  const thinkingMax = Math.max(0, options.thinkingMaxChars ?? 2000)
  const sections: string[] = []

  for (const message of normalized) {
    const headerParts = [message.type]
    if (message.agent) headerParts.push(message.agent)
    if (message.id) headerParts.push(message.id)
    const lines: string[] = ["### " + headerParts.join(" | ")]
    if (message.files.length > 0) lines.push("Files: " + message.files.join(", "))
    if (message.text) lines.push(message.text)
    if (options.includeThinking === true && message.reasoning) {
      lines.push("[reasoning]")
      lines.push(truncate(message.reasoning, thinkingMax))
    }
    if (options.includeToolResults === true && message.tools.length > 0) {
      for (const tool of message.tools) {
        lines.push("- tool " + tool.name + " [" + tool.status + "]")
        const input = formatInput(tool.input)
        if (input) lines.push("  input: " + truncate(input, 1000))
        if (tool.output) lines.push("  output: " + truncate(tool.output, 2000))
      }
    }
    sections.push(lines.join("\n"))
  }

  return sections.join("\n\n")
}

export interface PromptFile {
  uri: string
  source?: { type: "inline" } | { type: "uri"; uri: string }
  name?: string
  description?: string
}

export interface SessionLike {
  wait(input: { sessionID: string }): Promise<unknown>
  prompt(input: { sessionID: string; text: string; files?: PromptFile[] }): Promise<unknown>
  context(input: { sessionID: string }): Promise<unknown>
  interrupt(input: { sessionID: string }): Promise<unknown>
  get(input: { sessionID: string }): Promise<unknown>
  create(input?: Record<string, unknown>): Promise<unknown>
  update(input: Record<string, unknown>): Promise<unknown>
  list(input?: Record<string, unknown>): Promise<unknown>
}

/**
 * Resolve when the session goes idle, or give up after timeoutMs.
 * A timeout is not an error: callers usually keep the latest output.
 */
export async function waitForIdle(
  session: SessionLike,
  sessionID: string,
  timeoutMs: number,
): Promise<WaitResult> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      reject(new Error("timeout"))
    }, Math.max(1, timeoutMs))
  })

  try {
    await Promise.race([session.wait({ sessionID }), timeout])
    return { timedOut: false }
  } catch (error) {
    if (timedOut) return { timedOut: true }
    throw error
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function messageTitle(messages: unknown, fallback: string): string {
  const normalized = normalizeMessages(messages)
  const userMessage = normalized.find((message) => message.type === "user" && message.text)
  if (!userMessage?.text) return fallback
  const firstLine = (userMessage.text.split(/\r?\n/, 1)[0] ?? "").trim()
  return firstLine.length > 0 ? firstLine.slice(0, 80) : fallback
}
