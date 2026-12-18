
import { existsSync, readFileSync, statSync } from "node:fs"
import { basename, extname } from "node:path"
import { pathToFileURL } from "node:url"
import { extractSessionID, latestAssistantText, waitForIdle, type SessionLike } from "./sessions"

export const LOOK_AT_TOOL = "look_at"
export const LOOK_AT_AGENT = "multimodal-looker"
export const LOOK_AT_TIMEOUT_MS = 120_000

export const LOOK_AT_DESCRIPTION =
  "Extract basic information from media files (PDFs, images, diagrams) when a quick summary suffices over precise reading. " +
  "Never use for visual precision, aesthetic evaluation, or exact accuracy."

export const LOOK_AT_INPUT = {
  type: "object",
  properties: {
    file_path: { type: "string", description: "Absolute path to the file to analyze" },
    path: { type: "string", description: "Alias for file_path" },
    file_paths: {
      type: "array",
      items: { type: "string" },
      description: "Absolute paths to the files to analyze",
    },
    image_data: { type: "string", description: "Base64 encoded image data (for clipboard/pasted images)" },
    image_data_list: {
      type: "array",
      items: { type: "string" },
      description: "Base64 encoded image entries (for multiple clipboard/pasted images)",
    },
    goal: { type: "string", description: "What specific information to extract from the file" },
  },
  required: ["goal"],
  additionalProperties: false,
} as const

export interface LookAtArgs {
  file_path?: string
  file_paths?: string[]
  image_data?: string
  image_data_list?: string[]
  goal: string
}

export interface LookAtFile {
  uri: string
  name?: string
}

export interface PreparedLookAt {
  prompt: string
  files: LookAtFile[]
}

type AnyRecord = Record<string, unknown>

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined
}

function isRemote(value: string): boolean {
  return /^https?:\/\//i.test(value)
}

export function normalizeLookAtArgs(raw: unknown): LookAtArgs {
  const record = (raw && typeof raw === "object" ? raw : {}) as AnyRecord
  const filePath = text(record.file_path) ?? text(record.path)
  const filePaths = Array.isArray(record.file_paths)
    ? record.file_paths.filter((value): value is string => typeof value === "string")
    : undefined
  const imageData = text(record.image_data)
  const imageDataList = Array.isArray(record.image_data_list)
    ? record.image_data_list.filter((value): value is string => typeof value === "string")
    : undefined

  return {
    ...(filePath ? { file_path: filePath } : {}),
    ...(filePaths && filePaths.length > 0 ? { file_paths: filePaths } : {}),
    ...(imageData ? { image_data: imageData } : {}),
    ...(imageDataList && imageDataList.length > 0 ? { image_data_list: imageDataList } : {}),
    goal: text(record.goal) ?? "",
  }
}

export function validateLookAtArgs(args: LookAtArgs): string | null {
  const hasFilePath = Boolean(args.file_path)
  const hasFilePaths = Array.isArray(args.file_paths) && args.file_paths.length > 0
  const hasImageData = Boolean(args.image_data)
  const hasImageList = Array.isArray(args.image_data_list) && args.image_data_list.length > 0

  if (hasFilePath && hasFilePaths) return "Error: Provide either 'file_path' or 'file_paths', not both."
  if (hasImageData && hasImageList) return "Error: Provide either 'image_data' or 'image_data_list', not both."
  if (!hasFilePath && !hasFilePaths && !hasImageData && !hasImageList) {
    return (
      "Error: Must provide at least one of 'file_path', 'file_paths', 'image_data', or 'image_data_list'. " +
      "Usage: look_at(file_path=\"/path/to/file\", goal=\"what to extract\")"
    )
  }
  if (!args.goal) return "Error: Missing required parameter 'goal'."

  const paths = [...(args.file_paths ?? []), ...(args.file_path ? [args.file_path] : [])]
  for (const path of paths) {
    if (path.trim() === "") return "Error: File paths must be non-empty."
    if (isRemote(path)) {
      return "Error: Remote URLs are not supported. Download the file first or use a local path."
    }
  }
  return null
}

const MIME_BY_EXTENSION: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".tiff": "image/tiff",
  ".tif": "image/tiff",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".cr2": "image/x-canon-cr2",
  ".crw": "image/x-canon-crw",
  ".nef": "image/x-nikon-nef",
  ".nrw": "image/x-nikon-nrw",
  ".arw": "image/x-sony-arw",
  ".sr2": "image/x-sony-sr2",
  ".srf": "image/x-sony-srf",
  ".pef": "image/x-pentax-pef",
  ".orf": "image/x-olympus-orf",
  ".raw": "image/x-panasonic-raw",
  ".raf": "image/x-fuji-raf",
  ".dng": "image/x-adobe-dng",
  ".psd": "image/vnd.adobe.photoshop",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".mpeg": "video/mpeg",
  ".mpg": "video/mpeg",
  ".mov": "video/mov",
  ".avi": "video/avi",
  ".flv": "video/x-flv",
  ".webm": "video/webm",
  ".wmv": "video/wmv",
  ".3gpp": "video/3gpp",
  ".3gp": "video/3gpp",
  ".wav": "audio/wav",
  ".mp3": "audio/mp3",
  ".aiff": "audio/aiff",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".md": "text/markdown",
  ".html": "text/html",
  ".htm": "text/html",
  ".json": "application/json",
  ".xml": "application/xml",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".cjs": "text/javascript",
  ".ts": "text/typescript",
  ".tsx": "text/typescript",
  ".jsx": "text/javascript",
  ".py": "text/x-python",
  ".rs": "text/rust",
  ".go": "text/x-go",
  ".java": "text/x-java",
  ".c": "text/x-c",
  ".h": "text/x-c",
  ".cpp": "text/x-c++",
  ".hpp": "text/x-c++",
  ".sh": "text/x-sh",
  ".ps1": "text/x-powershell",
  ".yaml": "text/yaml",
  ".yml": "text/yaml",
  ".toml": "text/toml",
  ".log": "text/plain",
}

const INLINE_TEXT_MIMES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/html",
  "application/json",
  "application/xml",
  "text/javascript",
  "text/typescript",
  "text/x-python",
  "text/rust",
  "text/x-go",
  "text/x-java",
  "text/x-c",
  "text/x-c++",
  "text/x-sh",
  "text/x-powershell",
  "text/yaml",
  "text/toml",
])

export function inferMimeFromPath(path: string): string {
  return MIME_BY_EXTENSION[extname(path).toLowerCase()] ?? "application/octet-stream"
}

export function inferMimeFromBase64(data: string): string {
  const trimmed = data.trim()
  const prefix = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i.exec(trimmed)
  if (prefix) return (prefix[1] ?? "image/png").toLowerCase()
  const body = trimmed.replace(/\s/g, "")
  if (body.startsWith("iVBORw0KGgo")) return "image/png"
  if (body.startsWith("/9j/")) return "image/jpeg"
  if (body.startsWith("R0lGOD")) return "image/gif"
  if (body.startsWith("UklGR")) return "image/webp"
  if (body.startsWith("JVBERi")) return "application/pdf"
  return "image/png"
}

export function stripBase64Prefix(data: string): string {
  return data.replace(/^data:[^;]+;base64,/i, "").replace(/\s/g, "")
}

function extensionForMime(mime: string): string {
  if (mime === "image/jpeg") return ".jpg"
  if (mime === "image/gif") return ".gif"
  if (mime === "image/webp") return ".webp"
  if (mime === "application/pdf") return ".pdf"
  return ".png"
}

export function buildLookAtPrompt(goal: string, names: readonly string[], inlineTexts: readonly string[] = []): string {
  const lines: string[] = []
  lines.push("Analyze the attached file(s) and extract the requested information.")
  if (names.length > 0) lines.push("")
  lines.push("Attached: " + names.join(", "))
  lines.push("")
  lines.push(
    "The attachments are already included in this message. Analyze them directly; do not try to load them by path.",
  )
  lines.push("")
  lines.push("Goal: " + goal)
  lines.push("")
  lines.push("Provide ONLY the extracted information that matches the goal.")
  lines.push("Be thorough on what was requested, concise on everything else.")
  lines.push("If the requested information is not found, clearly state what is missing.")
  if (inlineTexts.length > 0) {
    lines.push("")
    lines.push("Inline file content:")
    for (const text of inlineTexts) lines.push("", text)
  }
  return lines.join("\n")
}

export function prepareLookAtInput(args: LookAtArgs): { ok: true; value: PreparedLookAt } | { ok: false; error: string } {
  const paths = args.file_paths ?? (args.file_path ? [args.file_path] : [])
  const imageDataList = args.image_data_list ?? (args.image_data ? [args.image_data] : [])
  const files: LookAtFile[] = []
  const names: string[] = []
  const inlineTexts: string[] = []

  for (const path of paths) {
    if (!existsSync(path)) return { ok: false, error: "Error: File not found: " + path }
    const stat = statSync(path)
    if (!stat.isFile()) return { ok: false, error: "Error: Not a regular file: " + path }
    if (stat.size > 20 * 1024 * 1024) return { ok: false, error: "Error: File is larger than 20 MB: " + path }

    const mime = inferMimeFromPath(path)
    if (INLINE_TEXT_MIMES.has(mime)) {
      const content = readFileSync(path, "utf8")
      inlineTexts.push("Attached text file (" + basename(path) + "):\n\n" + content.slice(0, 200_000))
      names.push(basename(path))
      continue
    }

    files.push({ uri: pathToFileURL(path).href, name: basename(path) })
    names.push(basename(path))
  }

  for (const imageData of imageDataList) {
    const mime = inferMimeFromBase64(imageData)
    const base64 = stripBase64Prefix(imageData)
    if (base64.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
      return { ok: false, error: "Error: Invalid base64 image data." }
    }
    const name = "image" + extensionForMime(mime)
    files.push({ uri: "data:" + mime + ";base64," + base64, name })
    names.push(name)
  }

  return { ok: true, value: { prompt: buildLookAtPrompt(args.goal, names, inlineTexts), files } }
}

export interface LookAtContext {
  sessionID?: string
  session: SessionLike
  create(input?: Record<string, unknown>): Promise<unknown>
  archive(sessionID: string): Promise<void>
}

export async function runLookAt(args: LookAtArgs, ctx: LookAtContext): Promise<string> {
  const prepared = prepareLookAtInput(args)
  if (!prepared.ok) return prepared.error

  let sessionID: string | undefined
  try {
    const child = await ctx.create({ title: "look_at: " + args.goal.slice(0, 50) })
    sessionID = extractSessionID(child)
    if (!sessionID) return "Error: Failed to create the look_at session."

    await ctx.session.prompt({
      sessionID,
      text: prepared.value.prompt,
      files: prepared.value.files,
    })

    const wait = await waitForIdle(ctx.session, sessionID, LOOK_AT_TIMEOUT_MS)
    if (wait.timedOut) {
      await ctx.session.interrupt({ sessionID }).catch(() => undefined)
      return "Error: look_at timed out after " + LOOK_AT_TIMEOUT_MS + "ms."
    }

    const messages = await ctx.session.context({ sessionID })
    const answer = latestAssistantText(messages)
    return answer ?? "Error: No response from the " + LOOK_AT_AGENT + " agent."
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/unknown agent/i.test(message)) {
      return "Error: The " + LOOK_AT_AGENT + " agent is not available. Enable it or install the omo-compat agents."
    }
    return "Error: look_at failed: " + message
  } finally {
    if (sessionID) await ctx.archive(sessionID).catch(() => undefined)
  }
}

export function lookAtTool(ctx: LookAtContext) {
  return {
    name: LOOK_AT_TOOL,
    description: LOOK_AT_DESCRIPTION,
    input: LOOK_AT_INPUT,
    options: { codemode: true },
    execute: async (input: unknown) => {
      const args = normalizeLookAtArgs(input)
      const validation = validateLookAtArgs(args)
      if (validation) return { content: validation }
      return { content: await runLookAt(args, ctx) }
    },
  }
}
