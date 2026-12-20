import {
  LSP_MCP_TOOLS,
  executeLspTool,
} from "../vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/index.ts"
import {
  createStandaloneMcpRequestContext,
  runWithRequestContext,
} from "../vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/request-context.ts"

type AnyRecord = Record<string, unknown>

export interface LspToolsContext {
  directoryFor(sessionID: string | undefined): Promise<string>
}

// 把 lsp-core 的 LSP 工具注册成宿主原生工具：在服务进程内共享 LSP 管理器，不再每个会话拉起一个 MCP 进程
export function lspTools(ctx: LspToolsContext) {
  return LSP_MCP_TOOLS.map((tool) => {
    const properties = (tool.inputSchema.properties ?? {}) as AnyRecord
    return {
      name: "lsp_" + tool.name,
      description: tool.description,
      input: {
        type: "object",
        properties,
        ...(tool.inputSchema.required ? { required: tool.inputSchema.required } : {}),
        additionalProperties: false,
      },
      options: { codemode: true },
      execute: async (raw: unknown, context: unknown) => {
        const sessionID = typeof (context as AnyRecord | undefined)?.sessionID === "string"
          ? String((context as AnyRecord).sessionID)
          : undefined
        const args = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as AnyRecord) : {}
        try {
          // 每次调用按当前会话目录构造请求上下文，LSP 客户端由服务进程内的管理器复用
          const directory = await ctx.directoryFor(sessionID)
          const requestContext = createStandaloneMcpRequestContext({ cwd: directory })
          const result = await runWithRequestContext(requestContext, () => executeLspTool(tool.name, args))
          const output = result.content.map((part) => part.text).join("\n")
          return { content: result.isError ? "Error: " + output : output }
        } catch (error) {
          return { content: "Error: " + (error instanceof Error ? error.message : String(error)) }
        }
      },
    }
  })
}
