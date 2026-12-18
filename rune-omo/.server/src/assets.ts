import { existsSync, readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export interface SkillAsset {
  id: string
  name: string
  description: string
  /** Path of SKILL.md inside the package, relative to the package root. */
  file: string
}

/**
 * Skills shipped inside the package. The reference/script files next to each
 * SKILL.md stay on disk, so relative paths in the skill text keep working.
 */
export const SKILLS: SkillAsset[] = [
  {
    id: "ulw-plan",
    name: "ulw-plan",
    description:
      "Explore-first planning consultant that writes one decision-complete work plan before coding. " +
      "Use only on an explicit user request for the ulw-plan workflow or a plan before implementation; " +
      "it never self-activates on a bare ulw run.",
    file: "vendor/skills/ulw-plan/SKILL.md",
  },
  {
    id: "ulw-execute",
    name: "ulw-execute",
    description:
      "Executes a written ulw-plan work plan with Boulder state, evidence ledger, worktree discipline, " +
      "and parallel subagents. Use when the user says ulw-execute or asks to run a .omo/plans plan.",
    file: "vendor/skills/ulw-execute/SKILL.md",
  },
  {
    id: "codemap",
    name: "codemap",
    description: "Build a compact hierarchical map of a codebase before exploring or planning changes.",
    file: "vendor/skills/codemap/SKILL.md",
  },
  {
    id: "verification-planning",
    name: "verification-planning",
    description: "Define concrete, reproducible checks before implementing a change.",
    file: "vendor/skills/verification-planning/SKILL.md",
  },
  {
    id: "step-back",
    name: "step-back",
    description: "Re-evaluate the problem and approach when stuck or when a fix keeps failing.",
    file: "vendor/skills/step-back/SKILL.md",
  },
  {
    id: "simplify",
    name: "simplify",
    description: "Reduce complexity in changed code while preserving behavior.",
    file: "vendor/skills/simplify/SKILL.md",
  },
]

export const LSP_ENTRY = "vendor/lsp/lsp-tools-mcp/src/cli.ts"

/**
 * Locate the package root that holds the vendor/ directory. Works for the
 * published layout (dist/index.js or src/index.ts) and for a local checkout
 * passed to the plugin loader.
 */
export function findPackageRoot(moduleUrl: string, extraRoots: readonly string[] = []): string | undefined {
  const bases = [dirname(fileURLToPath(moduleUrl)), ...extraRoots]
  for (const base of bases) {
    for (const root of [base, resolve(base, ".."), resolve(base, "../..")]) {
      if (existsSync(resolve(root, LSP_ENTRY))) return root
    }
  }
  return undefined
}

export interface SkillContent {
  id: string
  name: string
  description: string
  path: string
  content: string
}

export function readSkills(root: string): SkillContent[] {
  const out: SkillContent[] = []
  for (const skill of SKILLS) {
    const path = resolve(root, skill.file)
    if (!existsSync(path)) continue
    out.push({
      id: skill.id,
      name: skill.name,
      description: skill.description,
      path,
      content: readFileSync(path, "utf8"),
    })
  }
  return out
}
