import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join } from "node:path"

type AnyRecord = Record<string, unknown>

export interface CheckpointContext {
  directoryFor(sessionID: string | undefined): Promise<string>
}

const REF_PREFIX = "refs/omo/checkpoints/"

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

function record(value: unknown): AnyRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as AnyRecord) : undefined
}

function git(cwd: string, args: string[], env?: Record<string, string>) {
  return spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 60000,
    env: { ...process.env, ...(env ?? {}) },
  })
}

/** 在 git 仓库里创建一个不碰工作区与真实 index 的影子检查点 */
export function createCheckpoint(directory: string, label?: string): string {
  const rootRes = git(directory, ["rev-parse", "--show-toplevel"])
  if (rootRes.status !== 0) return "[ERROR] Not a git repository: " + (rootRes.stderr || "").trim()
  const root = rootRes.stdout.trim()
  const tempDir = mkdtempSync(join(tmpdir(), "omo-checkpoint-"))
  const indexFile = join(tempDir, "index")
  try {
    const env = { GIT_INDEX_FILE: indexFile }
    const add = git(root, ["add", "-A"], env)
    if (add.status !== 0) return "[ERROR] git add failed: " + (add.stderr || "").trim()
    const tree = git(root, ["write-tree"], env)
    if (tree.status !== 0) return "[ERROR] git write-tree failed: " + (tree.stderr || "").trim()
    const treeID = tree.stdout.trim()
    const head = git(root, ["rev-parse", "--verify", "HEAD"])
    const args = ["commit-tree", treeID]
    if (head.status === 0 && head.stdout.trim()) args.push("-p", head.stdout.trim())
    args.push("-m", "omo checkpoint: " + (label ?? "manual"))
    const commit = git(root, args)
    if (commit.status !== 0) return "[ERROR] git commit-tree failed: " + (commit.stderr || "").trim()
    const commitID = commit.stdout.trim()
    const safeLabel = (label ?? "checkpoint").replace(/[^A-Za-z0-9._-]/g, "_")
    const ref = REF_PREFIX + safeLabel + "-" + Date.now().toString(36)
    const update = git(root, ["update-ref", ref, commitID])
    if (update.status !== 0) return "[ERROR] git update-ref failed: " + (update.stderr || "").trim()
    return "Checkpoint created: " + ref + "\nCommit: " + commitID
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true })
    } catch {
      // temp cleanup is best effort
    }
  }
}

/** 列出所有影子检查点 */
export function listCheckpoints(directory: string): string {
  const rootRes = git(directory, ["rev-parse", "--show-toplevel"])
  if (rootRes.status !== 0) return "[ERROR] Not a git repository."
  const root = rootRes.stdout.trim()
  const res = git(root, ["for-each-ref", "--format=%(refname) %(objectname:short) %(creatordate:iso8601)", REF_PREFIX])
  if (res.status !== 0) return "[ERROR] " + (res.stderr || "").trim()
  const out = res.stdout.trim()
  return out ? out : "No checkpoints recorded."
}

/** 把工作区与暂存区恢复到某个检查点（不删除检查点之后新增的未跟踪文件） */
export function restoreCheckpoint(directory: string, ref: string): string {
  if (!ref.startsWith(REF_PREFIX)) return "[ERROR] ref must start with " + REF_PREFIX
  const rootRes = git(directory, ["rev-parse", "--show-toplevel"])
  if (rootRes.status !== 0) return "[ERROR] Not a git repository."
  const root = rootRes.stdout.trim()
  const exists = git(root, ["rev-parse", "--verify", ref])
  if (exists.status !== 0) return "[ERROR] Checkpoint not found: " + ref
  const res = git(root, ["restore", "--source=" + ref, "--staged", "--worktree", "--", "."])
  if (res.status !== 0) return "[ERROR] git restore failed: " + (res.stderr || "").trim()
  return "Restored workspace and index to " + ref + ". New untracked files created after the checkpoint remain on disk."
}

/** 生成检查点工具 */
export function checkpointTools(ctx: CheckpointContext) {
  return [
    {
      name: "checkpoint_create",
      description: "Create a git shadow checkpoint of the whole working tree under refs/omo/checkpoints without touching HEAD or the real index.",
      input: {
        type: "object",
        properties: { label: { type: "string", description: "Optional short label for the checkpoint" } },
        additionalProperties: false,
      } as const,
      options: { codemode: true },
      execute: async (raw: unknown, context: unknown) => {
        const sessionID = text((context as AnyRecord | undefined)?.sessionID)
        const directory = await ctx.directoryFor(sessionID)
        return { content: createCheckpoint(directory, text(record(raw)?.label)) }
      },
    },
    {
      name: "checkpoint_list",
      description: "List git shadow checkpoints under refs/omo/checkpoints.",
      input: { type: "object", properties: {}, additionalProperties: false } as const,
      options: { codemode: true },
      execute: async (_raw: unknown, context: unknown) => {
        const sessionID = text((context as AnyRecord | undefined)?.sessionID)
        const directory = await ctx.directoryFor(sessionID)
        return { content: listCheckpoints(directory) }
      },
    },
    {
      name: "checkpoint_restore",
      description: "Restore the working tree and index to a checkpoint ref. New untracked files remain on disk.",
      input: {
        type: "object",
        properties: { ref: { type: "string", description: "Checkpoint ref returned by checkpoint_create" } },
        required: ["ref"],
        additionalProperties: false,
      } as const,
      options: { codemode: true },
      execute: async (raw: unknown, context: unknown) => {
        const ref = text(record(raw)?.ref)
        if (!ref) return { content: "[ERROR] ref is required." }
        const sessionID = text((context as AnyRecord | undefined)?.sessionID)
        const directory = await ctx.directoryFor(sessionID)
        return { content: restoreCheckpoint(directory, ref) }
      },
    },
  ]
}
