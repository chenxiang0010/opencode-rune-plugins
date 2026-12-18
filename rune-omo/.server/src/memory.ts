import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

type AnyRecord = Record<string, unknown>

export const PROJECT_MEMORY_PATH = ".omo/project-memory.json"

export interface ProjectMemoryFile {
  project: Record<string, unknown>
  notes: string[]
  directives: string[]
}

export interface MemoryContext {
  directoryFor(sessionID: string | undefined): Promise<string>
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

function record(value: unknown): AnyRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as AnyRecord) : undefined
}

function readJSON(path: string): AnyRecord | undefined {
  if (!existsSync(path)) return undefined
  try {
    return record(JSON.parse(readFileSync(path, "utf8")))
  } catch {
    return undefined
  }
}

/** 自动探测项目语言、包管理器、脚本和测试命令（只读、结果稳定） */
export function detectProject(directory: string): Record<string, unknown> {
  const project: Record<string, unknown> = {}
  const languages: string[] = []
  const markers = ["package.json", "tsconfig.json", "Cargo.toml", "pyproject.toml", "requirements.txt", "go.mod", "pom.xml", "build.gradle", "composer.json"]
  const present = markers.filter((f) => existsSync(resolve(directory, f)))
  if (present.length) project.markers = present

  const pkg = readJSON(resolve(directory, "package.json"))
  if (pkg) {
    languages.push("JavaScript/TypeScript")
    if (typeof pkg.packageManager === "string") project.packageManager = pkg.packageManager
    else if (existsSync(resolve(directory, "bun.lock")) || existsSync(resolve(directory, "bun.lockb"))) project.packageManager = "bun"
    else if (existsSync(resolve(directory, "pnpm-lock.yaml"))) project.packageManager = "pnpm"
    else if (existsSync(resolve(directory, "yarn.lock"))) project.packageManager = "yarn"
    else if (existsSync(resolve(directory, "package-lock.json"))) project.packageManager = "npm"
    const scripts = record(pkg.scripts)
    if (scripts) {
      const picked: Record<string, string> = {}
      for (const key of ["build", "test", "lint", "typecheck", "check", "dev"]) {
        if (typeof scripts[key] === "string") picked[key] = scripts[key] as string
      }
      if (Object.keys(picked).length) project.scripts = picked
    }
  }
  if (existsSync(resolve(directory, "tsconfig.json"))) languages.push("TypeScript")
  if (existsSync(resolve(directory, "Cargo.toml"))) { languages.push("Rust"); project.rust = true }
  if (existsSync(resolve(directory, "pyproject.toml")) || existsSync(resolve(directory, "requirements.txt"))) languages.push("Python")
  if (existsSync(resolve(directory, "go.mod"))) languages.push("Go")
  if (languages.length) project.languages = [...new Set(languages)]
  return project
}

/** 读取项目记忆文件；缺失时用自动探测结果初始化 */
export function readProjectMemory(directory: string): ProjectMemoryFile {
  const file = readJSON(resolve(directory, PROJECT_MEMORY_PATH))
  if (file) {
    return {
      project: record(file.project) ?? detectProject(directory),
      notes: Array.isArray(file.notes) ? file.notes.filter((x): x is string => typeof x === "string") : [],
      directives: Array.isArray(file.directives) ? file.directives.filter((x): x is string => typeof x === "string") : [],
    }
  }
  return { project: detectProject(directory), notes: [], directives: [] }
}

/** 保存项目记忆文件 */
export function writeProjectMemory(directory: string, memory: ProjectMemoryFile): void {
  const path = resolve(directory, PROJECT_MEMORY_PATH)
  mkdirSync(resolve(path, ".."), { recursive: true })
  writeFileSync(path, JSON.stringify(memory, null, 2) + "\n")
}

/** 生成可注入上下文的项目记忆块；没有内容时返回 undefined */
export function formatProjectMemory(directory: string): string | undefined {
  const memory = readProjectMemory(directory)
  const project = memory.project
  const hasProject = Object.keys(project).length > 0
  if (!hasProject && memory.notes.length === 0 && memory.directives.length === 0) return undefined
  const lines = ["<Project_Memory>", "## Project memory"]
  if (hasProject) lines.push("Project: " + JSON.stringify(project))
  if (memory.notes.length) {
    lines.push("Notes:")
    for (const note of memory.notes.slice(-10)) lines.push("- " + note)
  }
  if (memory.directives.length) {
    lines.push("Directives:")
    for (const directive of memory.directives.slice(-10)) lines.push("- " + directive)
  }
  lines.push("</Project_Memory>")
  return lines.join("\n")
}

/** 生成项目记忆工具：读、写、加笔记、加约定 */
export function projectMemoryTools(ctx: MemoryContext) {
  const input = {
    type: "object",
    properties: {
      text: { type: "string", description: "Note or directive to add" },
      key: { type: "string", description: "Project key to set (project_memory_write only)" },
      value: { type: "string", description: "Project value to set (project_memory_write only)" },
    },
    additionalProperties: false,
  } as const
  return [
    {
      name: "project_memory_read",
      description: "Read the project's memory: detected languages, package manager, scripts, notes and directives.",
      input: { type: "object", properties: {}, additionalProperties: false } as const,
      options: { codemode: true },
      execute: async (_input: unknown, context: unknown) => {
        const sessionID = text((context as AnyRecord | undefined)?.sessionID)
        const directory = await ctx.directoryFor(sessionID)
        return { content: JSON.stringify(readProjectMemory(directory), null, 2) }
      },
    },
    {
      name: "project_memory_add_note",
      description: "Append a persistent note about this project to .omo/project-memory.json.",
      input,
      options: { codemode: true },
      execute: async (raw: unknown, context: unknown) => {
        const value = text(record(raw)?.text)
        if (!value) return { content: "[ERROR] text is required." }
        const sessionID = text((context as AnyRecord | undefined)?.sessionID)
        const directory = await ctx.directoryFor(sessionID)
        const memory = readProjectMemory(directory)
        memory.notes = [...memory.notes, value].slice(-50)
        writeProjectMemory(directory, memory)
        return { content: "Added project note (" + memory.notes.length + " total)." }
      },
    },
    {
      name: "project_memory_add_directive",
      description: "Append a persistent project directive (a rule the agent should follow) to .omo/project-memory.json.",
      input,
      options: { codemode: true },
      execute: async (raw: unknown, context: unknown) => {
        const value = text(record(raw)?.text)
        if (!value) return { content: "[ERROR] text is required." }
        const sessionID = text((context as AnyRecord | undefined)?.sessionID)
        const directory = await ctx.directoryFor(sessionID)
        const memory = readProjectMemory(directory)
        memory.directives = [...memory.directives, value].slice(-50)
        writeProjectMemory(directory, memory)
        return { content: "Added project directive (" + memory.directives.length + " total)." }
      },
    },
  ]
}
