import { existsSync, readFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { dirname, resolve } from "node:path"
import { aggregateDiagnosticsForDirectory } from "../vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/directory-diagnostics.ts"

type AnyRecord = Record<string, unknown>

export interface DiagnosticsContext {
  directoryFor(sessionID: string | undefined): Promise<string>
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

function record(value: unknown): AnyRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as AnyRecord) : undefined
}

/** 从目录向上找 tsconfig.json */
function findTsconfig(start: string): string | undefined {
  let current = resolve(start)
  for (let i = 0; i < 8; i += 1) {
    const candidate = resolve(current, "tsconfig.json")
    if (existsSync(candidate)) return candidate
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return undefined
}

/** 运行项目级 TypeScript 诊断（优先本地 tsc，缺失时用 LSP 逐文件聚合兜底） */
export async function runProjectDiagnostics(directory: string, target?: string): Promise<string> {
  const tsconfig = findTsconfig(target ? resolve(directory, target) : directory)
  if (!tsconfig) return "No tsconfig.json found for this project; project diagnostics skipped."
  const root = dirname(tsconfig)
  const tscJs = resolve(root, "node_modules/typescript/bin/tsc")
  const tscBin = process.platform === "win32" ? resolve(root, "node_modules/.bin/tsc.cmd") : resolve(root, "node_modules/.bin/tsc")
  let result
  if (existsSync(tscJs)) {
    result = spawnSync(process.execPath, [tscJs, "--noEmit", "-p", tsconfig], {
      cwd: root,
      encoding: "utf8",
      timeout: 120000,
    })
  } else if (existsSync(tscBin)) {
    result = spawnSync(tscBin, ["--noEmit", "-p", tsconfig], {
      cwd: root,
      encoding: "utf8",
      timeout: 120000,
      shell: process.platform === "win32",
    })
  } else {
    // 没有本地 tsc 时走 LSP 逐文件聚合兜底
    try {
      const result = await aggregateDiagnosticsForDirectory(root, ".ts", undefined, 200, { workspaceRoot: root })
      return "No local TypeScript compiler; LSP directory diagnostics:\n" + result.output
    } catch (error) {
      return "No local TypeScript compiler found under node_modules; LSP fallback failed: " +
        (error instanceof Error ? error.message : String(error))
    }
  }
  const output = ((result.stdout ?? "") + (result.stderr ?? "")).trim()
  if (result.error) return "[ERROR] " + result.error.message
  const clipped = output.length > 6000 ? output.slice(0, 6000) + "\n... (truncated)" : output
  if (result.status === 0 && !clipped) return "TypeScript diagnostics passed (tsc --noEmit exit 0)."
  return "TypeScript diagnostics (exit " + result.status + "):\n" + (clipped || "(no output)")
}

/** 生成项目级诊断工具 */
export function projectDiagnosticsTools(ctx: DiagnosticsContext) {
  return [
    {
      name: "project_diagnostics",
      description:
        "Run project-level TypeScript diagnostics (tsc --noEmit) for the workspace, complementing single-file LSP diagnostics.",
      input: {
        type: "object",
        properties: {
          path: { type: "string", description: "Optional file or directory to locate the project tsconfig" },
        },
        additionalProperties: false,
      } as const,
      options: { codemode: true },
      execute: async (raw: unknown, context: unknown) => {
        const sessionID = text((context as AnyRecord | undefined)?.sessionID)
        const directory = await ctx.directoryFor(sessionID)
        const target = text(record(raw)?.path)
        return { content: await runProjectDiagnostics(directory, target) }
      },
    },
  ]
}
