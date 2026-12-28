# rune-omo

One OpenCode V2 plugin that replaces the pieces of `oh-my-openagent` that were lost in V2.
Installing it in `plugins` is the whole setup: the plugin registers the compatibility layer,
the 11 agent prompts, the LSP MCP server, the `ulw-plan` / `ulw-execute` skills and their
slash commands (plus codemap / verification-planning / step-back / simplify), the P2 tools
(`look_at`, `background_task`, `background_output`, `background_cancel`,
`task_status`, `task_reply`, `task_report`), notepad tools
(`notepad_read`, `notepad_write_priority`, `notepad_write_working`, `notepad_write_manual`,
`notepad_prune`, `notepad_stats`), project memory tools, `project_diagnostics`, git shadow
checkpoints, tool guards, and the goal state (`create_goal`, `get_goal`, `update_goal`,
`/goal-state` with `pause` / `resume` / `clear`). Goals are stored per session in
`.omo/goal/<sessionID>.json` with atomic writes; the legacy `.omo/goal.json` is still read.

```jsonc
// opencode.jsonc
{
  "plugins": ["D:/code/test/omo-compat"]
}
```

Add the line to the project config for one project, or to
`~/.config/opencode/opencode.jsonc` for every project. Remove any older copies of the
skills, commands, agent definitions or LSP MCP entry: the plugin is now their only source.

## What the plugin registers

### 1. Legacy `subagent` arguments

The native tool schema is strict, so legacy keys were dropped before execution. The plugin
adds them to the schema and normalizes them. On OpenCode 2.5+ the native input is an Effect
Schema codec, so the plugin converts it to JSON Schema first; the native `agent`,
`description`, `prompt`, `model` and `sessionID` fields stay visible next to the legacy
names instead of being replaced by them:

| Legacy | Becomes |
| --- | --- |
| `subagent_type` | `agent` |
| `category` (`quick`, `deep-low`, `ultrabrain`, ...) | the agent that does that work |
| `task_id` | `sessionID` |
| `load_skills: [...]` | a "load these skills first" preamble on the prompt |
| `run_in_background` | dropped (V2 children always run in the background) |

### 2. `call_omo_agent`

The old tool name: starts a child session for a named agent (`agent` / `subagent_type` /
`category`), sends the prompt, or continues an existing child with `task_id`. The child's
last reply comes back as a `<background-result>` message.

### 3. LSP tools

`vendor/lsp/` holds the TypeScript source of `oh-my-openagent`'s `packages/lsp-tools-mcp`
plus its two workspace dependencies (`@oh-my-opencode/lsp-core` and
`@oh-my-opencode/mcp-stdio-core`), laid out as a `node_modules` tree so the upstream bare
imports resolve without a build step. Instead of registering an MCP server (which OpenCode
spawns once per session), the plugin registers the tools directly as native server tools and
runs them in-process through the shared LSP manager:

`lsp_diagnostics`, `lsp_goto_definition`, `lsp_find_references`, `lsp_symbols`,
`lsp_prepare_rename`, `lsp_rename`, `lsp_status`, `lsp_format`, `lsp_install_decision`.

No `bun` process is spawned per session; the language servers themselves are started on demand
by the shared manager. Set `disabled_mcps: ["lsp"]` to skip registering these tools.

### 4. `ulw-plan` and `ulw-execute`

`vendor/skills/` holds both skills with their `references/` and `scripts/` folders, so
relative paths in the skill text keep working. The plugin adds them to the skill registry
and registers the matching slash commands `/ulw-plan` and `/ulw-execute`; each command
sends "load this skill, then follow it" plus the arguments into the current session.

### 5. The oh-my-openagent agents

`vendor/agents/` holds the 11 prompt files and `manifest.json` carries what the project config
used to carry (description, mode, color, permissions). The plugin registers them with
`ctx.agent.transform`:

| Agent | Mode |
| --- | --- |
| `sisyphus`, `atlas`, `hephaestus`, `prometheus` | primary |
| `explore`, `librarian`, `metis`, `momus`, `multimodal-looker`, `oracle`, `sisyphus-junior` | subagent |

A same-id agent from the project config is replaced, including the built-in `explore`. Three
options control registration:

```jsonc
"plugins": [{
  "package": "D:/code/test/omo-compat",
  "options": {
    "agents": false,                 // turn off all 11 bundled agents
    "disabled_agents": ["momus"],    // turn off only these bundled agents
    "builtin_agents": false,         // remove OpenCode's build and plan
  }
}]
```

`disabled_agents` is case-insensitive, and `agents: false` still turns off everything. A disabled
bundled agent is not registered at all, so an OpenCode agent with the same id (for example
`explore`) keeps its original definition.

Additional options in `options.json`:

- `categories`: map legacy category names (`quick`, `deep-high`, `writing`, ...) to an agent id.
- `fallback_models`: array of `provider/model#variant` strings, or an object keyed by agent id; on retry the same-provider next candidate is used.
- `context_window`: token budget for the 85% warning and 95% critical notices (default 200000).
- `default_concurrency`: max active background children per parent session (default 4).
- `autoinvoke_skills`: set to `false` to turn off automatic skill invocation.
- `agent_skills` / `agent_mcps`: per-agent allow-list directives appended to the agent prompt.
- `disabled_mcps`: array of tool groups to skip; `["lsp"]` turns off the native LSP tools.

Built-in-only mode: with `agents: false` (and `builtin_agents` left on), no OMO bundled agent is
registered, but tools, skills, commands, hooks and MCP still work. Category mappings and explicit
OMO agent names (oracle, librarian, ...) fall back to built-in `general`; the context hook adds a
`<Builtin_Agents_Mode>` notice; `prompts/<agent>.md` overrides and `agent_skills` / `agent_mcps`
directives apply to built-in agents as well.

`builtin_agents: false` removes OpenCode's `build` and `plan` agents with `editor.remove`.
`general` and `explore` stay because the bundled prompts delegate to them; disabling those would
break delegation.

After registration the plugin calls `editor.default("sisyphus")`, so new sessions start on
`sisyphus`. An explicit `default_agent` in the project config still wins.

### 6. P2 compatibility tools

Registered with `ctx.tool.transform`:

| Tool | What it does |
| --- | --- |
| `look_at` | Starts a `multimodal-looker` session, attaches local files as `file:` URLs and base64 images as `data:` URLs, waits up to 120s, returns the answer, then archives the session. |
| `background_task` | Starts a child session with `parentID` and returns its session ID immediately. The child's last reply arrives as `<background-result>`. |
| `background_output` | Reads the child transcript. `block: true` waits for idle (default 60s, max 600s); `full_session: true` returns the transcript with message/tool/thinking filters. |
| `background_cancel` | Calls `session.interrupt`. `all: true` cancels every running child of the calling session. |

`look_at` keeps the old input names: `file_path` (or `path`), `file_paths`, `image_data`,
`image_data_list` and `goal`. JSON and text files are embedded in the prompt instead of being
sent as attachments.

Background tasks also wait for a free slot up to `default_concurrency`, block the same
(parent, agent, prompt) submission after 3 times within 10 minutes, and append a `Hint:` line
for common failures (rate limit, context, auth, timeout, network).

Project rules: `.omo/rules/*.md` and `.claude/rules/*.md` with frontmatter `alwaysApply: true`
or `globs: [...]` are injected into context when a recent message touches a matching path.
At 85% / 95% of `context_window` the context hook adds a fixed warning; the `compaction` hook
re-injects goal, boulder, project memory and rules.

The background tools keep their legacy selectors too: `background_task` accepts `category` and
`subagent_type` when `agent` is absent, and `background_output` / `background_cancel` accept
`taskId` and `sessionID` as aliases for `task_id`.

Boulder state:

On every `ctx.session.hook("context")` the plugin reads `.omo/boulder.json` from the project
directory. While the state is active or paused it injects a short `<Boulder_Context>` system block
with the plan path, checkbox progress, next task, elapsed time, worktree and notepad path.
Completed and abandoned states are skipped. The plugin only reads the file; `/ulw-execute`
writes it.

Notepad guard: the `execute.before` hook refuses the `write` tool for
`.omo/notepads/...` and `.sisyphus/notepads/...`. Append with `edit` or a shell `>>`
instead.

Project state directory: the plugin keeps `.omo` out of the project files by making
`<project>/.omo` a directory link (a Windows junction, or a symlink elsewhere) to
`~/.local/share/opencode/omo/<slug>-<hash>` (or `$XDG_DATA_HOME/opencode/omo/...`).
The global `.omo` directory carries its own `.gitignore` with `*` (so the Windows junction is ignored automatically), and `.omo` is also added to the repo-local `.git/info/exclude`; the project `.gitignore` is never modified.
Switching branches leaves the link and its data alone, and deleting the link only
disconnects it while the global data remains. Existing real `.omo` directories are
copied into the global store and replaced by the link the first time they are used.

Project-level config files (`opencode.jsonc` / `.opencode/oh-my-opencode.jsonc` and
their json/openagent variants) get the same treatment: the plugin copies existing
files into `~/.local/share/opencode/project-config/<slug>-<hash>/` (mirroring the
relative path), replaces them with symlinks, and adds those relative paths to the
repo-local `.git/info/exclude` (never the tracked `.gitignore`). Existing project
config files are still read and merged as project overrides, and branch switches
cannot swap the configured models. Config files already tracked by git are left
untouched and not excluded. The GUI settings page edits global settings only.

### 7. Goal state

OpenCode V2 already ships a native `/goal` command: `keep working until an objective is met
[pause|resume|clear]`. That one is a drive loop with its own session storage and its own status
words (`active`, `paused`, `achieved`). A plugin command registered under the same name loses
silently, so this plugin does not touch it. It adds a separate, durable record of *what the
session is for*, which survives compaction and session resume.

Three tools, all `codemode`:

| Tool | What it does |
| --- | --- |
| `create_goal` | Registers one goal for the calling session. Refuses when that session already has an open goal, and returns the existing one instead. |
| `get_goal` | Reads the calling session's goal. `all: true` returns every goal in the project. |
| `update_goal` | Moves a goal to another status. A status change without a new `reason` drops the stale one. |

Plus one command, `/goal-state`, which shows the current goal or sets one from its argument.

```
create_goal({
  objective: "Execute .omo/plans/demo.md: 19 implementation tasks and 4 final verification tasks.",
  plan_path: ".omo/plans/demo.md",
  delivery_mode: "direct",              // direct | make-pr | ship
  verification: [
    "Every top-level checkbox is [x] or [~]",
    "Every finished task has an independent verification receipt",
  ],
})
```

State lives in `.omo/goal/<sessionID>.json` (one file per session; the legacy `.omo/goal.json` is still read):

```json
{
  "version": 1,
  "goals": {
    "ses_abc": {
      "goal_id": "goal_mx6ajpz",
      "session_id": "ses_abc",
      "objective": "…",
      "plan_path": ".omo/plans/demo.md",
      "delivery_mode": "direct",
      "verification": ["…"],
      "status": "active",
      "created_at": "2026-12-02T15:43:08.599Z",
      "updated_at": "2026-12-02T15:43:42.771Z"
    }
  }
}
```

Statuses: `active` → `completed` | `blocked` | `partial` | `cancelled`. One session holds at most
one open goal (`active`, `blocked`, `partial`); a closed goal can be replaced.

The `context` hook injects a `<Goal_Context>` block before the boulder block. It carries the plan
path, live checkbox progress from the plan file, the objective, delivery mode, status, the
completion criteria, and — for anything but `active` — the reason. `completed` and `cancelled`
goals are not injected at all; `blocked` and `partial` stay visible on purpose, with a line telling
the model to report the gap rather than claim success.

The goal block and the boulder block answer different questions: the goal says what the session
must deliver and how completion is judged, boulder says which plan is loaded, how far it got and
where the worktree is.

## Layout

```
src/mapping.ts        pure argument mapping (no OpenCode imports)
src/assets.ts         locates vendor/, reads the skill files
src/agents.ts         reads the agent manifest and prompt files
src/sessions.ts       session message normalization, status and wait helpers
src/look-at.ts        look_at tool: attachments, prompt, child session
src/background.ts     background_task, background_output, background_cancel
src/boulder.ts        boulder state, plan progress, notepad guard
src/goal.ts           goal state: one open goal per session, persisted in .omo/goal.json
src/project-state.ts  project .omo / config -> global link + local git exclude
src/index.ts          the plugin
test/mapping.test.ts    argument mapping tests
test/assets.test.ts     bundled asset tests
test/p2.test.ts         look_at, session and boulder tests
test/background.test.ts background tool tests
test/goal.test.ts       goal state tests
test/goal-plugin.test.ts goal tools and /goal-state command tests
vendor/agents/        11 agent prompts + manifest.json
vendor/lsp/           LSP MCP server source (lsp-tools-mcp + lsp-core + mcp-stdio-core)
vendor/skills/        ulw-plan and ulw-execute
```

## Refresh the vendored assets

```sh
# LSP MCP server source (from the oh-my-openagent checkout)
# copy packages/lsp-tools-mcp/src -> vendor/lsp/lsp-tools-mcp/src
# copy each package.json (keep its exports field)
# copy packages/lsp-core/src and packages/mcp-stdio-core/src into
#   vendor/lsp/node_modules/@oh-my-opencode/{lsp-core,mcp-stdio-core}/src
# drop *.test.ts, fixtures/ and *test-support* files

# skills
cp -r packages/shared-skills/skills/ulw-plan    <this package>/vendor/skills/
cp -r packages/shared-skills/skills/ulw-execute <this package>/vendor/skills/

# agent prompts (metadata lives in vendor/agents/manifest.json)
cp <project>/agents/*.md <this package>/vendor/agents/
```

## Test

```sh
bun test
bun run typecheck
```

## Limits

- Categories are not real V2 concepts: they only pick an agent. There is no per-call model choice.
- `load_skills` only adds an instruction; the child must still call the `skill` tool itself.
- `look_at` waits synchronously; a multimodal child that runs past 120s is interrupted.
- `background_output` takes the session ID printed by `background_task` (it starts with `ses_`);
  there is no separate `bg_...` task ID.
- Boulder injection is read-only and per-request. The plugin does not resume or continue sessions
  by itself; the active plan is what tells the agent where to continue.
- Agent registration overrides agents with the same id, including the built-in `explore`. Set
  `options.agents: false` (all) or `options.disabled_agents: [...]` (some) if a project wants its
  own definitions.
- Slash commands (`/goal-state`, `/ulw-plan`, `/ulw-execute`) only run in an interactive surface.
  `opencode run` sends the text to the model instead of dispatching it as a command, so the model
  may call `create_goal` itself but the command path never executes.
- The goal record is per session, not per project run. Resuming a session keeps its goal; a brand
  new session starts with none.
