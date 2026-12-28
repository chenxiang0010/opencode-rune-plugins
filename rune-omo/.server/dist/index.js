// @bun
// src/index.ts
import { existsSync as existsSync26, readFileSync as readFileSync17, statSync as statSync7 } from "fs";
import { dirname as dirname17, resolve as resolve25 } from "path";
import { fileURLToPath as fileURLToPath4 } from "url";

// src/agents.ts
import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
var AGENT_MANIFEST = "vendor/agents/manifest.json";
function readAgents(root) {
  const manifestPath = resolve(root, AGENT_MANIFEST);
  if (!existsSync(manifestPath))
    return [];
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const agents = [];
  for (const agent of manifest) {
    const path = resolve(root, agent.file);
    if (!existsSync(path))
      continue;
    agents.push({ ...agent, system: readFileSync(path, "utf8") });
  }
  return agents;
}
function disabledAgentIDs(value) {
  if (!Array.isArray(value))
    return new Set;
  const ids = value.filter((id) => typeof id === "string").map((id) => id.trim().toLowerCase()).filter(Boolean);
  return new Set(ids);
}
function selectAgents(agents, disabled) {
  if (disabled.size === 0)
    return agents;
  return agents.filter((agent) => !disabled.has(agent.id.toLowerCase()));
}
var DISABLEABLE_BUILTINS = ["build", "plan"];
function disablesBuiltinAgents(value) {
  return value === false;
}

// src/assets.ts
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "fs";
import { dirname, resolve as resolve2 } from "path";
import { fileURLToPath } from "url";
var SKILLS = [
  {
    id: "ulw-plan",
    name: "ulw-plan",
    description: "Explore-first planning consultant that writes one decision-complete work plan before coding. " + "Use only on an explicit user request for the ulw-plan workflow or a plan before implementation; " + "it never self-activates on a bare ulw run.",
    file: "vendor/skills/ulw-plan/SKILL.md"
  },
  {
    id: "ulw-execute",
    name: "ulw-execute",
    description: "Executes a written ulw-plan work plan with Boulder state, evidence ledger, worktree discipline, " + "and parallel subagents. Use when the user says ulw-execute or asks to run a .omo/plans plan.",
    file: "vendor/skills/ulw-execute/SKILL.md"
  },
  {
    id: "codemap",
    name: "codemap",
    description: "Build a compact hierarchical map of a codebase before exploring or planning changes.",
    file: "vendor/skills/codemap/SKILL.md"
  },
  {
    id: "verification-planning",
    name: "verification-planning",
    description: "Define concrete, reproducible checks before implementing a change.",
    file: "vendor/skills/verification-planning/SKILL.md"
  },
  {
    id: "step-back",
    name: "step-back",
    description: "Re-evaluate the problem and approach when stuck or when a fix keeps failing.",
    file: "vendor/skills/step-back/SKILL.md"
  },
  {
    id: "simplify",
    name: "simplify",
    description: "Reduce complexity in changed code while preserving behavior.",
    file: "vendor/skills/simplify/SKILL.md"
  }
];
var LSP_ENTRY = "vendor/lsp/lsp-tools-mcp/src/cli.ts";
function findPackageRoot(moduleUrl, extraRoots = []) {
  const bases = [dirname(fileURLToPath(moduleUrl)), ...extraRoots];
  for (const base of bases) {
    for (const root of [base, resolve2(base, ".."), resolve2(base, "../..")]) {
      if (existsSync2(resolve2(root, LSP_ENTRY)))
        return root;
    }
  }
  return;
}
function readSkills(root) {
  const out = [];
  for (const skill of SKILLS) {
    const path = resolve2(root, skill.file);
    if (!existsSync2(path))
      continue;
    out.push({
      id: skill.id,
      name: skill.name,
      description: skill.description,
      path,
      content: readFileSync2(path, "utf8")
    });
  }
  return out;
}

// src/mapping.ts
var CATEGORY_AGENTS = {
  "visual-engineering": "general",
  artistry: "general",
  ultrabrain: "general",
  "deep-low": "general",
  "deep-high": "general",
  quick: "sisyphus-junior",
  "unspecified-low": "sisyphus-junior",
  "unspecified-high": "general",
  writing: "general"
};
var OMO_AGENT_IDS = new Set([
  "sisyphus",
  "atlas",
  "hephaestus",
  "prometheus",
  "explore",
  "librarian",
  "metis",
  "momus",
  "multimodal-looker",
  "oracle",
  "sisyphus-junior"
]);
function fallbackIfUnavailable(target, available) {
  if (!target)
    return target;
  if (!available)
    return target;
  if (available.has(target))
    return target;
  return available.has("general") ? "general" : target;
}
function agentForCategory(category, custom, availableAgents) {
  const key = category.trim().toLowerCase();
  if (custom && typeof custom === "object" && !Array.isArray(custom)) {
    const entry = custom[key];
    if (typeof entry === "string" && entry.trim())
      return fallbackIfUnavailable(entry.trim(), availableAgents);
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const agent = entry.agent;
      if (typeof agent === "string" && agent.trim())
        return fallbackIfUnavailable(agent.trim(), availableAgents);
    }
  }
  return fallbackIfUnavailable(CATEGORY_AGENTS[key], availableAgents);
}
function skillsPreamble(value) {
  const skills = Array.isArray(value) ? value.map((entry) => {
    if (typeof entry === "string")
      return entry;
    if (entry && typeof entry === "object" && "name" in entry) {
      return String(entry.name ?? "");
    }
    return "";
  }).map((name) => name.trim()).filter(Boolean) : [];
  if (skills.length === 0)
    return "";
  return "Before you start, load these skills with the skill tool: " + skills.map((name) => "'" + name + "'").join(", ") + `.

`;
}
function normalizeSubagentInput(raw, customCategories, availableAgents) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { input: {}, changed: false, legacy: false };
  }
  const input = { ...raw };
  let changed = false;
  let legacy = false;
  const has = (key) => Object.prototype.hasOwnProperty.call(input, key);
  const drop = (key) => {
    if (!has(key))
      return;
    delete input[key];
    changed = true;
  };
  if (has("subagent_type")) {
    legacy = true;
    const target = input.subagent_type;
    if (!has("agent") && typeof target === "string" && target.trim() !== "") {
      input.agent = target.trim();
    }
    drop("subagent_type");
  }
  if (has("category")) {
    legacy = true;
    const category = input.category;
    if (!has("agent") && typeof category === "string") {
      const target = agentForCategory(category, customCategories, availableAgents);
      if (target)
        input.agent = target;
    }
    drop("category");
  }
  if (has("agent") && typeof input.agent === "string" && availableAgents) {
    const requested = input.agent.trim();
    if (requested && !availableAgents.has(requested) && OMO_AGENT_IDS.has(requested)) {
      input.agent = availableAgents.has("general") ? "general" : requested;
      changed = true;
    }
  }
  if (has("task_id")) {
    legacy = true;
    const sessionID = input.task_id;
    if (!has("sessionID") && typeof sessionID === "string" && sessionID.trim() !== "") {
      input.sessionID = sessionID.trim();
    }
    drop("task_id");
  }
  if (has("load_skills")) {
    legacy = true;
    const preamble = skillsPreamble(input.load_skills);
    if (preamble) {
      const prompt = typeof input.prompt === "string" ? input.prompt : "";
      input.prompt = preamble + prompt;
    }
    drop("load_skills");
  }
  if (has("run_in_background")) {
    legacy = true;
    drop("run_in_background");
  }
  for (const key of ["model", "sessionID"]) {
    if (has(key) && (input[key] === null || input[key] === "")) {
      drop(key);
    }
  }
  return { input, changed, legacy };
}

// src/sessions.ts
function record(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
function asText(value) {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}
function extractSessionID(value) {
  if (typeof value === "string")
    return value;
  const direct = record(value);
  if (!direct)
    return;
  if (typeof direct.id === "string")
    return direct.id;
  const data = record(direct.data);
  if (data && typeof data.id === "string")
    return data.id;
  return;
}
function timeValue(value) {
  if (typeof value === "number")
    return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  if (value instanceof Date)
    return value.getTime();
  return;
}
function isSessionActive(info) {
  const infoRecord = record(info);
  const time = record(infoRecord?.time);
  if (!time)
    return false;
  const busy = timeValue(time.busy);
  const idle = timeValue(time.idle);
  if (busy !== undefined)
    return idle === undefined || busy > idle;
  return idle === undefined;
}
function hasIdleMessage(messages) {
  return messages.some((message) => record(message)?.type === "idle");
}
function sessionStatus(info, messages) {
  if (isSessionActive(info))
    return "running";
  const infoRecord = record(info);
  const outcome = asText(infoRecord?.outcome);
  if (outcome === "interrupted")
    return "cancelled";
  if (outcome === "failed")
    return "failed";
  if (outcome === "succeeded")
    return "completed";
  if (hasIdleMessage(messages))
    return "completed";
  return "unknown";
}
function collectToolOutput(content) {
  if (!Array.isArray(content))
    return;
  const pieces = [];
  for (const entry of content) {
    const entryRecord = record(entry);
    if (!entryRecord)
      continue;
    const text = asText(entryRecord.text);
    if (text)
      pieces.push(text);
    else if (entryRecord.type === "file") {
      const name = asText(entryRecord.name) ?? "file";
      pieces.push("[" + name + "]");
    }
  }
  return pieces.length > 0 ? pieces.join(`
`) : undefined;
}
function normalizeAssistantParts(parts) {
  const texts = [];
  const reasoning = [];
  const tools = [];
  if (!Array.isArray(parts))
    return { tools };
  for (const part of parts) {
    const partRecord = record(part);
    if (!partRecord)
      continue;
    const type = partRecord.type;
    const text = asText(partRecord.text);
    if (type === "text" && text)
      texts.push(text);
    else if (type === "reasoning" || type === "thinking") {
      if (text)
        reasoning.push(text);
    } else if (type === "tool") {
      const state = record(partRecord.state);
      const status = asText(state?.status) ?? "unknown";
      const name = asText(partRecord.name) ?? asText(partRecord.tool) ?? "tool";
      tools.push({
        name,
        status,
        input: state?.input,
        output: collectToolOutput(state?.content)
      });
    }
  }
  return {
    ...texts.length > 0 ? { text: texts.join(`
`) } : {},
    ...reasoning.length > 0 ? { reasoning: reasoning.join(`
`) } : {},
    tools
  };
}
function normalizeMessage(value) {
  const message = record(value);
  if (!message)
    return;
  const legacyInfo = record(message.info);
  const type = asText(message.type) ?? asText(legacyInfo?.role) ?? "unknown";
  const parts = Array.isArray(message.content) ? message.content : message.parts;
  const assistantParts = normalizeAssistantParts(parts);
  const files = [];
  if (Array.isArray(message.files)) {
    for (const file of message.files) {
      const fileRecord = record(file);
      const name = asText(fileRecord?.name);
      if (name)
        files.push(name);
    }
  }
  const text = asText(message.text) ?? assistantParts.text;
  const reasoning = assistantParts.reasoning;
  const agent = asText(message.agent);
  return {
    ...typeof message.id === "string" ? { id: message.id } : {},
    type,
    ...text ? { text } : {},
    ...reasoning ? { reasoning } : {},
    tools: assistantParts.tools,
    files,
    ...timeValue(record(message.time)?.created) !== undefined ? { created: timeValue(record(message.time)?.created) } : {},
    ...agent ? { agent } : {}
  };
}
function normalizeMessages(messages) {
  if (!Array.isArray(messages))
    return [];
  const normalized = [];
  for (const message of messages) {
    const item = normalizeMessage(message);
    if (item)
      normalized.push(item);
  }
  return normalized;
}
function latestAssistantText(messages) {
  const normalized = normalizeMessages(messages);
  for (let index = normalized.length - 1;index >= 0; index -= 1) {
    const message = normalized[index];
    if (!message)
      continue;
    if (message.type === "assistant" && message.text)
      return message.text;
  }
  return null;
}
function truncate(value, max) {
  return value.length <= max ? value : value.slice(0, max) + `
... (truncated)`;
}
function formatInput(input) {
  if (input === undefined || input === null)
    return;
  try {
    const text = JSON.stringify(input);
    return text && text !== "{}" ? text : undefined;
  } catch {
    return String(input);
  }
}
function formatFullSession(messages, options = {}) {
  let normalized = normalizeMessages(messages);
  if (normalized.length === 0)
    return "No messages.";
  if (options.sinceMessageId) {
    const index = normalized.findIndex((message) => message.id === options.sinceMessageId);
    if (index >= 0)
      normalized = normalized.slice(index + 1);
  }
  const limit = Math.max(1, Math.min(options.messageLimit ?? 50, 200));
  normalized = options.fromEnd === true ? normalized.slice(Math.max(0, normalized.length - limit)) : normalized.slice(0, limit);
  const thinkingMax = Math.max(0, options.thinkingMaxChars ?? 2000);
  const sections = [];
  for (const message of normalized) {
    const headerParts = [message.type];
    if (message.agent)
      headerParts.push(message.agent);
    if (message.id)
      headerParts.push(message.id);
    const lines = ["### " + headerParts.join(" | ")];
    if (message.files.length > 0)
      lines.push("Files: " + message.files.join(", "));
    if (message.text)
      lines.push(message.text);
    if (options.includeThinking === true && message.reasoning) {
      lines.push("[reasoning]");
      lines.push(truncate(message.reasoning, thinkingMax));
    }
    if (options.includeToolResults === true && message.tools.length > 0) {
      for (const tool of message.tools) {
        lines.push("- tool " + tool.name + " [" + tool.status + "]");
        const input = formatInput(tool.input);
        if (input)
          lines.push("  input: " + truncate(input, 1000));
        if (tool.output)
          lines.push("  output: " + truncate(tool.output, 2000));
      }
    }
    sections.push(lines.join(`
`));
  }
  return sections.join(`

`);
}
async function waitForIdle(session, sessionID, timeoutMs) {
  let timer;
  let timedOut = false;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(new Error("timeout"));
    }, Math.max(1, timeoutMs));
  });
  try {
    await Promise.race([session.wait({ sessionID }), timeout]);
    return { timedOut: false };
  } catch (error) {
    if (timedOut)
      return { timedOut: true };
    throw error;
  } finally {
    if (timer)
      clearTimeout(timer);
  }
}

// src/background.ts
var BACKGROUND_TASK_DESCRIPTION = "Run an agent task in the background. Returns the child session ID immediately; the child's last reply is delivered " + "to you as a <background-result> message when it finishes. Do NOT poll for results.";
var BACKGROUND_OUTPUT_DESCRIPTION = "Get output from a background task. V2 delivers the result automatically, so only call this after a " + "<background-result> notification or when you need the current transcript. Timeout values are in milliseconds.";
var BACKGROUND_CANCEL_DESCRIPTION = "Cancel a running background task, or all child tasks of this session. Use all=true before a final answer.";
var BACKGROUND_TASK_INPUT = {
  type: "object",
  properties: {
    description: { type: "string", description: "Short task description shown in the session title" },
    prompt: { type: "string", description: "Full detailed prompt for the agent" },
    agent: { type: "string", description: "Agent id to use (any registered agent)" },
    category: {
      type: "string",
      description: "Legacy category (quick, deep-low, ultrabrain, ...); resolves to an agent when agent is absent"
    },
    subagent_type: { type: "string", description: "Legacy alias for agent" }
  },
  required: ["description", "prompt"],
  additionalProperties: false
};
var BACKGROUND_OUTPUT_INPUT = {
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
    thinking_max_chars: { type: "number", description: "Max characters of reasoning to include (default: 2000)" }
  },
  additionalProperties: false
};
var BACKGROUND_CANCEL_INPUT = {
  type: "object",
  properties: {
    taskId: { type: "string", description: "Task ID to cancel (required if all=false)" },
    task_id: { type: "string", description: "Alias for taskId" },
    sessionID: { type: "string", description: "Alias for taskId" },
    all: { type: "boolean", description: "Cancel all running child tasks (default: false)" }
  },
  additionalProperties: false
};
function text(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
function record2(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
function childrenFromList(value) {
  const listed = record2(value);
  const data = Array.isArray(listed?.data) ? listed.data : Array.isArray(value) ? value : [];
  return data.filter((entry) => Boolean(record2(entry)));
}
var LOOP_WINDOW_MS = 10 * 60 * 1000;
var LOOP_LIMIT = 3;
var loopSignatures = new Map;
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
async function countActiveChildren(ctx, parentID) {
  try {
    const listed = await ctx.session.list({ parentID, limit: 100 });
    const children = childrenFromList(listed);
    let active = 0;
    for (const child of children) {
      const id = text(child.id);
      if (!id)
        continue;
      let info = child;
      try {
        info = await ctx.session.get({ sessionID: id });
      } catch {}
      if (isSessionActive(info))
        active += 1;
    }
    return active;
  } catch {
    return 0;
  }
}
async function waitForSlot(ctx, parentID, max) {
  if (max <= 0)
    return true;
  const deadline = Date.now() + 120000;
  while (await countActiveChildren(ctx, parentID) >= max) {
    if (Date.now() >= deadline)
      return false;
    await sleep(500);
  }
  return true;
}
function checkLoop(parentID, agent, prompt) {
  const now = Date.now();
  for (const [key, entry] of loopSignatures) {
    if (now - entry.at > LOOP_WINDOW_MS)
      loopSignatures.delete(key);
  }
  const sig = agent + "|" + prompt;
  const prev = loopSignatures.get(parentID);
  if (prev && prev.sig === sig) {
    prev.count += 1;
    prev.at = now;
    if (prev.count >= LOOP_LIMIT) {
      return "Loop detector: the same background task was submitted " + prev.count + " times. Reuse the running task or change the prompt.";
    }
  } else {
    loopSignatures.set(parentID, { sig, count: 1, at: now });
  }
  return;
}
function classifyFailure(value) {
  const textValue = value.toLowerCase();
  if (/429|rate limit|too many requests|quota|billing|credit/.test(textValue))
    return "provider rate limit or quota exhausted; wait or switch model/provider.";
  if (/context.*(limit|overflow)|token.*limit|too long/.test(textValue))
    return "context window exceeded; compact or reduce the prompt.";
  if (/401|403|unauthori[sz]ed|api key|credential|invalid token/.test(textValue))
    return "authentication failed; check the provider API key.";
  if (/timeout|timed out|etimedout/.test(textValue))
    return "request timed out; retry or reduce the task scope.";
  if (/econn|network|fetch failed|enotfound|socket/.test(textValue))
    return "network error; check connectivity or retry.";
  return;
}
async function runBackgroundTask(raw, parentID, ctx) {
  const input = record2(raw) ?? {};
  const normalized = normalizeSubagentInput(input, ctx.categories, ctx.availableAgents).input;
  const agent = text(normalized.agent) ?? text(input.agent);
  const prompt = text(input.prompt);
  const description = text(input.description) ?? "background task";
  if (!agent)
    return '[ERROR] Agent parameter is required. Specify an agent such as "explore", "librarian", or "general".';
  if (!prompt)
    return "[ERROR] prompt is required.";
  const loop = checkLoop(parentID ?? "global", agent, prompt);
  if (loop)
    return "[ERROR] " + loop;
  const maxConcurrency = ctx.defaultConcurrency ?? 4;
  if (parentID && maxConcurrency > 0) {
    const free = await waitForSlot(ctx, parentID, maxConcurrency);
    if (!free) {
      return "[ERROR] Concurrency limit (" + maxConcurrency + ") reached for this session. Wait for a task to finish or cancel one.";
    }
  }
  try {
    const child = await ctx.create({
      ...parentID ? { parentID } : {},
      title: description,
      agent
    });
    const sessionID = extractSessionID(child);
    if (!sessionID)
      return "[ERROR] session.create returned no session ID.";
    await ctx.session.prompt({ sessionID, text: prompt });
    return `Background task launched successfully.

` + "Task ID: " + sessionID + `
` + "Session ID: " + sessionID + `
` + "Description: " + description + `
` + "Agent: " + agent + `

` + "Do NOT poll for results. Its last reply arrives as a <background-result> message when it goes idle.";
  } catch (error) {
    return "[ERROR] Failed to launch background task: " + (error instanceof Error ? error.message : String(error));
  }
}
function taskNotFound(taskID) {
  if (/^bg[_-]/.test(taskID)) {
    return "Task not found: " + taskID + `

` + 'This build uses the child session ID as the task ID (it starts with "ses_"). ' + "Use the Task ID printed by background_task.";
  }
  return "Task not found: " + taskID;
}
async function runBackgroundOutput(raw, ctx) {
  const input = record2(raw) ?? {};
  const taskID = text(input.task_id) ?? text(input.taskId) ?? text(input.sessionID);
  if (!taskID)
    return "[ERROR] task_id is required.";
  let info;
  try {
    info = await ctx.session.get({ sessionID: taskID });
  } catch {
    return taskNotFound(taskID);
  }
  const timeoutMs = Math.min(Math.max(1, Number(input.timeout ?? 60000)), 600000);
  let timedOut = false;
  if (input.block === true) {
    try {
      const wait = await waitForIdle(ctx.session, taskID, timeoutMs);
      timedOut = wait.timedOut;
    } catch {}
    try {
      info = await ctx.session.get({ sessionID: taskID });
    } catch {}
  }
  let messages;
  try {
    messages = await ctx.session.context({ sessionID: taskID });
  } catch (error) {
    return "[ERROR] Failed to read session messages: " + (error instanceof Error ? error.message : String(error));
  }
  const status = sessionStatus(info, Array.isArray(messages) ? messages : []);
  const header = "Session: " + taskID + `
Status: ` + status;
  if (input.full_session === true) {
    const transcript = formatFullSession(messages, {
      includeThinking: input.include_thinking === true,
      includeToolResults: input.include_tool_results === true,
      messageLimit: typeof input.message_limit === "number" ? input.message_limit : undefined,
      sinceMessageId: text(input.since_message_id),
      fromEnd: input.from_end === true,
      thinkingMaxChars: typeof input.thinking_max_chars === "number" ? input.thinking_max_chars : undefined
    });
    return header + `

` + transcript + (timedOut ? `

> Timed out after ` + timeoutMs + "ms; the task is still running." : "");
  }
  const answer = latestAssistantText(messages);
  const hint = status === "failed" || status === "cancelled" ? classifyFailure((answer ?? "") + " " + JSON.stringify(info ?? {})) : undefined;
  const hintLine = hint ? `

Hint: ` + hint : "";
  if (!answer) {
    const note = status === "running" ? "The task is still running and has not produced an assistant reply yet. Do not poll; wait for <background-result>." : status === "cancelled" ? "The task was cancelled before producing an assistant reply." : status === "failed" ? "The task failed before producing an assistant reply." : "No assistant output yet. If the task was just launched, wait for the <background-result> notification.";
    return header + `

` + note + hintLine + (timedOut ? `

> Timed out after ` + timeoutMs + "ms; the task is still running." : "");
  }
  return header + `

` + answer + hintLine + (timedOut ? `

> Timed out after ` + timeoutMs + "ms; the task is still running." : "");
}
async function runBackgroundCancel(raw, parentID, ctx) {
  const input = record2(raw) ?? {};
  if (input.all === true) {
    if (!parentID)
      return "[ERROR] Cannot cancel all tasks without a parent session.";
    let listed;
    try {
      listed = await ctx.session.list({ parentID, limit: 100 });
    } catch (error) {
      return "[ERROR] Failed to list child sessions: " + (error instanceof Error ? error.message : String(error));
    }
    const children = childrenFromList(listed);
    const running = [];
    for (const child of children) {
      const id = text(child.id);
      if (!id)
        continue;
      let childInfo = child;
      try {
        childInfo = await ctx.session.get({ sessionID: id });
      } catch {}
      if (isSessionActive(childInfo))
        running.push({ ...child, id });
    }
    if (running.length === 0)
      return "No running background tasks to cancel.";
    const rows = [];
    let cancelled = 0;
    for (const child of running) {
      const id = child.id;
      const title = text(child.title) ?? "(untitled)";
      try {
        const result = await ctx.session.interrupt({ sessionID: id });
        const interrupted = record2(result)?.interrupted !== false;
        if (interrupted)
          cancelled += 1;
        rows.push("| `" + id + "` | " + title + " | " + (interrupted ? "cancelled" : "not running") + " |");
      } catch (error) {
        rows.push("| `" + id + "` | " + title + " | error: " + (error instanceof Error ? error.message : String(error)) + " |");
      }
    }
    return "Cancelled " + cancelled + ` background task(s):

` + `| Session ID | Description | Status |
` + `|---|---|---|
` + rows.join(`
`);
  }
  const taskID = text(input.taskId) ?? text(input.task_id) ?? text(input.sessionID);
  if (!taskID)
    return "[ERROR] Provide a taskId, or set all=true to cancel all running tasks.";
  let info;
  try {
    info = await ctx.session.get({ sessionID: taskID });
  } catch {
    return "[ERROR] Task not found: " + taskID;
  }
  if (!isSessionActive(info)) {
    return `[ERROR] Cannot cancel task: it is not running.
Session: ` + taskID;
  }
  try {
    const result = await ctx.session.interrupt({ sessionID: taskID });
    const interrupted = record2(result)?.interrupted !== false;
    if (!interrupted)
      return "[ERROR] Failed to cancel task: " + taskID;
    return `Task cancelled successfully

Task ID: ` + taskID + `
Session ID: ` + taskID;
  } catch (error) {
    return "[ERROR] Error cancelling task: " + (error instanceof Error ? error.message : String(error));
  }
}
var TASK_STATUS_DESCRIPTION = "Get a lightweight status summary for a background task: running/completed/failed/cancelled, its latest reply, " + "and any pending permission requests waiting for an answer. Use instead of pulling the full transcript.";
var TASK_REPLY_DESCRIPTION = "Answer a pending permission request of a background task: decision once, always, or reject. Optionally include feedback.";
var TASK_REPORT_DESCRIPTION = "Send a concise progress or blocker report from a child task to its parent session. The report is capped at 2000 characters.";
var TASK_STATUS_INPUT = {
  type: "object",
  properties: {
    task_id: { type: "string", description: "Child session ID returned by background_task" },
    taskId: { type: "string", description: "Alias for task_id" },
    sessionID: { type: "string", description: "Alias for task_id" }
  },
  additionalProperties: false
};
var TASK_REPLY_INPUT = {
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
      description: "once allows this request, always saves the rule, reject denies it"
    },
    feedback: { type: "string", description: "Optional reason shown when rejecting" }
  },
  required: ["request_id", "decision"],
  additionalProperties: false
};
var TASK_REPORT_INPUT = {
  type: "object",
  properties: {
    report: { type: "string", description: "Progress or blocker report for the parent session (max 2000 chars)" },
    status: { type: "string", description: "Optional short status label, for example working or blocked" }
  },
  required: ["report"],
  additionalProperties: false
};
function extractPendingPermissions(value) {
  const root = record2(value);
  const list = Array.isArray(value) ? value : Array.isArray(root?.data) ? root.data : Array.isArray(root?.requests) ? root.requests : Array.isArray(root?.items) ? root.items : [];
  const out = [];
  for (const entry of list) {
    const item = record2(entry);
    if (!item)
      continue;
    const requestID = text(item.requestID) ?? text(item.requestId) ?? text(item.id);
    const action = text(item.action) ?? text(item.type) ?? "permission";
    const resources = Array.isArray(item.resources) ? item.resources.map((r) => String(r)).join(", ") : text(item.resource) ?? "";
    out.push((requestID ?? "(no id)") + " | " + action + (resources ? " | " + resources : ""));
    if (out.length >= 5)
      break;
  }
  return out;
}
async function runTaskStatus(raw, contextSessionID, ctx) {
  const input = record2(raw) ?? {};
  const taskID = text(input.task_id) ?? text(input.taskId) ?? text(input.sessionID) ?? contextSessionID;
  if (!taskID)
    return "[ERROR] task_id is required.";
  let info;
  try {
    info = await ctx.session.get({ sessionID: taskID });
  } catch {
    return taskNotFound(taskID);
  }
  let messages = [];
  try {
    messages = await ctx.session.context({ sessionID: taskID });
  } catch {}
  const infoRecord = record2(info) ?? record2(record2(info)?.data) ?? {};
  const status = sessionStatus(info, Array.isArray(messages) ? messages : []);
  const agent = text(infoRecord.agent) ?? text(infoRecord.agentID) ?? "unknown";
  let pending = [];
  if (ctx.permission?.list) {
    try {
      pending = extractPendingPermissions(await ctx.permission.list({ sessionID: taskID }));
    } catch {
      pending = [];
    }
  }
  const answer = latestAssistantText(messages);
  const snippet = answer ? answer.length > 1200 ? answer.slice(0, 1200) + `
... (truncated)` : answer : "(none)";
  const lines = [
    "Task: " + taskID,
    "Status: " + status + (status === "unknown" ? " (unconfirmed)" : ""),
    "Agent: " + agent,
    "Pending permissions: " + pending.length,
    ...pending.map((line) => "- " + line),
    "Latest reply:",
    snippet
  ];
  if (status === "failed" || status === "cancelled") {
    const hint = classifyFailure((answer ?? "") + " " + JSON.stringify(info ?? {}));
    if (hint)
      lines.push("Hint: " + hint);
  }
  const output = lines.join(`
`);
  return output.length > 4000 ? output.slice(0, 4000) + `
... (truncated)` : output;
}
async function runTaskReply(raw, ctx) {
  const input = record2(raw) ?? {};
  const taskID = text(input.task_id) ?? text(input.taskId) ?? text(input.sessionID);
  const requestID = text(input.request_id) ?? text(input.requestId) ?? text(input.id);
  const decision = text(input.decision);
  if (!taskID)
    return "[ERROR] task_id is required.";
  if (!requestID)
    return "[ERROR] request_id is required.";
  if (decision !== "once" && decision !== "always" && decision !== "reject") {
    return "[ERROR] decision must be once, always, or reject.";
  }
  if (!ctx.permission?.reply)
    return "[ERROR] Permission API is unavailable in this host.";
  try {
    await ctx.permission.reply({
      sessionID: taskID,
      requestID,
      decision,
      ...text(input.feedback) ? { feedback: text(input.feedback) } : {}
    });
    return "Permission " + requestID + " answered with " + decision + " for task " + taskID + ".";
  } catch (error) {
    return "[ERROR] Failed to answer permission: " + (error instanceof Error ? error.message : String(error));
  }
}
async function runTaskReport(raw, contextSessionID, ctx) {
  const input = record2(raw) ?? {};
  const report = text(input.report);
  if (!report)
    return "[ERROR] report is required.";
  if (!contextSessionID)
    return "[ERROR] task_report needs a calling session.";
  const clipped = report.length > 2000 ? report.slice(0, 2000) + `
... (truncated)` : report;
  let info;
  try {
    info = await ctx.session.get({ sessionID: contextSessionID });
  } catch {
    return "[ERROR] Failed to read current session " + contextSessionID;
  }
  const infoRecord = record2(info) ?? record2(record2(info)?.data) ?? {};
  const parentID = text(infoRecord.parentID) ?? text(infoRecord.parentId) ?? text(infoRecord.parent_id);
  if (!parentID)
    return "[ERROR] This session has no parent to report to.";
  const status = text(input.status);
  try {
    await ctx.session.prompt({
      sessionID: parentID,
      text: "[task_report" + (status ? " status=" + status : "") + " from " + contextSessionID + `]
` + clipped
    });
  } catch (error) {
    return "[ERROR] Failed to send report to parent: " + (error instanceof Error ? error.message : String(error));
  }
  return "Report sent to parent session " + parentID + ".";
}
function backgroundTaskTool(ctx) {
  return {
    name: "background_task",
    description: BACKGROUND_TASK_DESCRIPTION,
    input: BACKGROUND_TASK_INPUT,
    options: { codemode: true },
    execute: async (input, context) => {
      const parentID = text(context?.sessionID);
      return { content: await runBackgroundTask(input, parentID, ctx) };
    }
  };
}
function backgroundOutputTool(ctx) {
  return {
    name: "background_output",
    description: BACKGROUND_OUTPUT_DESCRIPTION,
    input: BACKGROUND_OUTPUT_INPUT,
    options: { codemode: true },
    execute: async (input) => ({ content: await runBackgroundOutput(input, ctx) })
  };
}
function backgroundCancelTool(ctx) {
  return {
    name: "background_cancel",
    description: BACKGROUND_CANCEL_DESCRIPTION,
    input: BACKGROUND_CANCEL_INPUT,
    options: { codemode: true },
    execute: async (input, context) => {
      const parentID = text(context?.sessionID);
      return { content: await runBackgroundCancel(input, parentID, ctx) };
    }
  };
}
function taskStatusTool(ctx) {
  return {
    name: "task_status",
    description: TASK_STATUS_DESCRIPTION,
    input: TASK_STATUS_INPUT,
    options: { codemode: true },
    execute: async (input, context) => {
      const sessionID = text(context?.sessionID);
      return { content: await runTaskStatus(input, sessionID, ctx) };
    }
  };
}
function taskReplyTool(ctx) {
  return {
    name: "task_reply",
    description: TASK_REPLY_DESCRIPTION,
    input: TASK_REPLY_INPUT,
    options: { codemode: true },
    execute: async (input) => ({ content: await runTaskReply(input, ctx) })
  };
}
function taskReportTool(ctx) {
  return {
    name: "task_report",
    description: TASK_REPORT_DESCRIPTION,
    input: TASK_REPORT_INPUT,
    options: { codemode: true },
    execute: async (input, context) => {
      const sessionID = text(context?.sessionID);
      return { content: await runTaskReport(input, sessionID, ctx) };
    }
  };
}

// src/checkpoint.ts
import { mkdtempSync, rmSync } from "fs";
import { spawnSync } from "child_process";
import { tmpdir } from "os";
import { join } from "path";
var REF_PREFIX = "refs/omo/checkpoints/";
function text2(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
function record3(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
function git(cwd, args, env) {
  return spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 60000,
    env: { ...process.env, ...env ?? {} }
  });
}
function createCheckpoint(directory, label) {
  const rootRes = git(directory, ["rev-parse", "--show-toplevel"]);
  if (rootRes.status !== 0)
    return "[ERROR] Not a git repository: " + (rootRes.stderr || "").trim();
  const root = rootRes.stdout.trim();
  const tempDir = mkdtempSync(join(tmpdir(), "omo-checkpoint-"));
  const indexFile = join(tempDir, "index");
  try {
    const env = { GIT_INDEX_FILE: indexFile };
    const add = git(root, ["add", "-A"], env);
    if (add.status !== 0)
      return "[ERROR] git add failed: " + (add.stderr || "").trim();
    const tree = git(root, ["write-tree"], env);
    if (tree.status !== 0)
      return "[ERROR] git write-tree failed: " + (tree.stderr || "").trim();
    const treeID = tree.stdout.trim();
    const head = git(root, ["rev-parse", "--verify", "HEAD"]);
    const args = ["commit-tree", treeID];
    if (head.status === 0 && head.stdout.trim())
      args.push("-p", head.stdout.trim());
    args.push("-m", "omo checkpoint: " + (label ?? "manual"));
    const commit = git(root, args);
    if (commit.status !== 0)
      return "[ERROR] git commit-tree failed: " + (commit.stderr || "").trim();
    const commitID = commit.stdout.trim();
    const safeLabel = (label ?? "checkpoint").replace(/[^A-Za-z0-9._-]/g, "_");
    const ref = REF_PREFIX + safeLabel + "-" + Date.now().toString(36);
    const update = git(root, ["update-ref", ref, commitID]);
    if (update.status !== 0)
      return "[ERROR] git update-ref failed: " + (update.stderr || "").trim();
    return "Checkpoint created: " + ref + `
Commit: ` + commitID;
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}
function listCheckpoints(directory) {
  const rootRes = git(directory, ["rev-parse", "--show-toplevel"]);
  if (rootRes.status !== 0)
    return "[ERROR] Not a git repository.";
  const root = rootRes.stdout.trim();
  const res = git(root, ["for-each-ref", "--format=%(refname) %(objectname:short) %(creatordate:iso8601)", REF_PREFIX]);
  if (res.status !== 0)
    return "[ERROR] " + (res.stderr || "").trim();
  const out = res.stdout.trim();
  return out ? out : "No checkpoints recorded.";
}
function restoreCheckpoint(directory, ref) {
  if (!ref.startsWith(REF_PREFIX))
    return "[ERROR] ref must start with " + REF_PREFIX;
  const rootRes = git(directory, ["rev-parse", "--show-toplevel"]);
  if (rootRes.status !== 0)
    return "[ERROR] Not a git repository.";
  const root = rootRes.stdout.trim();
  const exists = git(root, ["rev-parse", "--verify", ref]);
  if (exists.status !== 0)
    return "[ERROR] Checkpoint not found: " + ref;
  const res = git(root, ["restore", "--source=" + ref, "--staged", "--worktree", "--", "."]);
  if (res.status !== 0)
    return "[ERROR] git restore failed: " + (res.stderr || "").trim();
  return "Restored workspace and index to " + ref + ". New untracked files created after the checkpoint remain on disk.";
}
function checkpointTools(ctx) {
  return [
    {
      name: "checkpoint_create",
      description: "Create a git shadow checkpoint of the whole working tree under refs/omo/checkpoints without touching HEAD or the real index.",
      input: {
        type: "object",
        properties: { label: { type: "string", description: "Optional short label for the checkpoint" } },
        additionalProperties: false
      },
      options: { codemode: true },
      execute: async (raw, context) => {
        const sessionID = text2(context?.sessionID);
        const directory = await ctx.directoryFor(sessionID);
        return { content: createCheckpoint(directory, text2(record3(raw)?.label)) };
      }
    },
    {
      name: "checkpoint_list",
      description: "List git shadow checkpoints under refs/omo/checkpoints.",
      input: { type: "object", properties: {}, additionalProperties: false },
      options: { codemode: true },
      execute: async (_raw, context) => {
        const sessionID = text2(context?.sessionID);
        const directory = await ctx.directoryFor(sessionID);
        return { content: listCheckpoints(directory) };
      }
    },
    {
      name: "checkpoint_restore",
      description: "Restore the working tree and index to a checkpoint ref. New untracked files remain on disk.",
      input: {
        type: "object",
        properties: { ref: { type: "string", description: "Checkpoint ref returned by checkpoint_create" } },
        required: ["ref"],
        additionalProperties: false
      },
      options: { codemode: true },
      execute: async (raw, context) => {
        const ref = text2(record3(raw)?.ref);
        if (!ref)
          return { content: "[ERROR] ref is required." };
        const sessionID = text2(context?.sessionID);
        const directory = await ctx.directoryFor(sessionID);
        return { content: restoreCheckpoint(directory, ref) };
      }
    }
  ];
}

// src/diagnostics.ts
import { existsSync as existsSync16 } from "fs";
import { spawnSync as spawnSync3 } from "child_process";
import { dirname as dirname12, resolve as resolve13 } from "path";

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/directory-diagnostics.ts
import { existsSync as existsSync15, lstatSync as lstatSync4, readdirSync as readdirSync3 } from "fs";
import { join as join8, resolve as resolve12 } from "path";

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/request-context.ts
import { AsyncLocalStorage } from "async_hooks";
import { existsSync as existsSync4, realpathSync, statSync } from "fs";
import { homedir } from "os";
import { basename, delimiter, dirname as dirname2, isAbsolute, join as join2, relative, resolve as resolve3 } from "path";

class LspRequestContextParseError extends Error {
  code;
  name = "LspRequestContextParseError";
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

class LspRequestContextUnavailableError extends Error {
  name = "LspRequestContextUnavailableError";
  constructor() {
    super("LSP request context is required. Standalone MCP startup must install one with runWithRequestContext(createStandaloneMcpRequestContext()).");
  }
}
var storage = new AsyncLocalStorage;
var CONTEXT_FIELDS = new Set(["cwd", "projectConfigPaths", "userConfigPath", "installDecisionsPath", "capabilities"]);
var CAPABILITY_FIELDS = new Set(["installDecisionTool"]);
function runWithRequestContext(context, fn) {
  return storage.run(context, fn);
}
function lspRequestContext() {
  const context = storage.getStore();
  if (!context)
    throw new LspRequestContextUnavailableError;
  return context;
}
function contextCwd() {
  return lspRequestContext().cwd;
}
function createStandaloneMcpRequestContext(input = {}) {
  const env = input.env ?? process.env;
  const cwd = canonicalCwd(input.cwd ?? env["LSP_TOOLS_MCP_CWD"] ?? process.cwd());
  const home = input.homeDir ?? homedir();
  const projectConfigPaths = translateProjectConfigEnv(env["LSP_TOOLS_MCP_PROJECT_CONFIG"], cwd);
  const userConfigPath = translateHomeConfigEnv(env["LSP_TOOLS_MCP_USER_CONFIG"], home, ".codex/lsp-client.json");
  const installDecisionsPath = translateHomeConfigEnv(env["LSP_TOOLS_MCP_INSTALL_DECISIONS"], home, ".codex/lsp-install-decisions.json");
  return parseLspRequestContext({
    cwd,
    projectConfigPaths,
    userConfigPath,
    installDecisionsPath,
    capabilities: { installDecisionTool: true }
  });
}
function parseLspRequestContext(value) {
  if (!isRecord(value)) {
    throw new LspRequestContextParseError("invalid_context", "LSP request context must be an object.");
  }
  rejectUnknownFields(value, CONTEXT_FIELDS, "context");
  const cwd = stringField(value, "cwd");
  const projectConfigPaths = stringArrayField(value, "projectConfigPaths");
  const userConfigPath = stringField(value, "userConfigPath");
  const installDecisionsPath = stringField(value, "installDecisionsPath");
  const capabilities = capabilitiesField(value["capabilities"]);
  const canonical = canonicalCwd(cwd);
  for (const path of projectConfigPaths) {
    requireAbsolutePath(path, "projectConfigPaths");
    const projectPath = canonicalizeExistingOrNearestAncestor(path);
    if (!isPathInside(canonical, projectPath)) {
      throw new LspRequestContextParseError("project_config_outside_cwd", `Project LSP config path must be inside cwd: ${path}`);
    }
  }
  requireAbsolutePath(userConfigPath, "userConfigPath");
  requireAbsolutePath(installDecisionsPath, "installDecisionsPath");
  return {
    cwd: canonical,
    projectConfigPaths: projectConfigPaths.map((path) => canonicalizeExistingOrNearestAncestor(path)),
    userConfigPath,
    installDecisionsPath,
    capabilities
  };
}
function translateProjectConfigEnv(value, cwd) {
  if (value === undefined || value.length === 0)
    return [join2(cwd, ".codex", "lsp-client.json")];
  return value.split(delimiter).filter((entry) => entry.length > 0).map((entry) => isAbsolute(entry) ? entry : join2(cwd, entry));
}
function translateHomeConfigEnv(value, home, fallback) {
  if (value === undefined || value.length === 0)
    return join2(home, fallback);
  return isAbsolute(value) ? value : join2(home, value);
}
function canonicalCwd(cwd) {
  const resolved = resolve3(cwd);
  if (!existsSync4(resolved) || !statSync(resolved).isDirectory()) {
    throw new LspRequestContextParseError("invalid_cwd", `LSP request cwd must be an existing directory: ${cwd}`);
  }
  return realpathSync(resolved);
}
function canonicalizeExistingOrNearestAncestor(path) {
  let current = resolve3(path);
  const suffix = [];
  while (true) {
    try {
      const existing = realpathSync(current);
      return suffix.length === 0 ? existing : join2(existing, ...suffix);
    } catch (error) {
      if (!isMissingPathError(error))
        throw error;
      const parent = dirname2(current);
      if (parent === current)
        throw error;
      suffix.unshift(basename(current));
      current = parent;
    }
  }
}
function capabilitiesField(value) {
  if (!isRecord(value)) {
    throw new LspRequestContextParseError("invalid_capabilities", "LSP request capabilities must be an object.");
  }
  rejectUnknownFields(value, CAPABILITY_FIELDS, "capabilities");
  const installDecisionTool = value["installDecisionTool"];
  if (typeof installDecisionTool !== "boolean") {
    throw new LspRequestContextParseError("invalid_install_decision_capability", "LSP request capabilities.installDecisionTool must be a boolean.");
  }
  return { installDecisionTool };
}
function stringField(value, field) {
  const fieldValue = value[field];
  if (typeof fieldValue !== "string" || fieldValue.length === 0) {
    throw new LspRequestContextParseError("invalid_field", `LSP request context.${field} must be a non-empty string.`);
  }
  return fieldValue;
}
function stringArrayField(value, field) {
  const fieldValue = value[field];
  if (!Array.isArray(fieldValue) || !fieldValue.every((item) => typeof item === "string" && item.length > 0)) {
    throw new LspRequestContextParseError("invalid_field", `LSP request context.${field} must be a non-empty string array.`);
  }
  return fieldValue;
}
function requireAbsolutePath(path, field) {
  if (!isAbsolute(path)) {
    throw new LspRequestContextParseError("relative_path", `LSP request context.${field} must be absolute: ${path}`);
  }
}
function isPathInside(parent, child) {
  const childPath = resolve3(child);
  const relativePath = relative(parent, childPath);
  return relativePath === "" || !relativePath.startsWith("..") && !isAbsolute(relativePath);
}
function isMissingPathError(error) {
  const code = errorCode(error);
  return code === "ENOENT" || code === "ENOTDIR";
}
function rejectUnknownFields(value, allowed, scope) {
  const unknown = Object.keys(value).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    throw new LspRequestContextParseError("unknown_field", `Unknown LSP request ${scope} field: ${unknown.join(", ")}`);
  }
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function errorCode(error) {
  if (!error || typeof error !== "object" || !("code" in error))
    return;
  const code = Reflect.get(error, "code");
  return typeof code === "string" ? code : undefined;
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/client-wrapper.ts
import { existsSync as existsSync14, realpathSync as realpathSync7, statSync as statSync4 } from "fs";
import { basename as basename3, dirname as dirname10, join as join7, resolve as resolve11 } from "path";

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/effective-extension.ts
import { basename as basename2, extname } from "path";
var BASENAME_EXTENSIONS = {
  Dockerfile: ".dockerfile",
  Containerfile: ".dockerfile"
};
function effectiveExtension(filePath) {
  return BASENAME_EXTENSIONS[basename2(filePath)] ?? extname(filePath);
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/errors.ts
class LspConnectionClosedError extends Error {
  serverId;
  root;
  name = "LspConnectionClosedError";
  constructor(serverId, root, message) {
    super(message ?? `LSP connection closed for ${serverId} at ${root}`);
    this.serverId = serverId;
    this.root = root;
  }
}

class LspProcessExitedError extends Error {
  serverId;
  root;
  exitCode;
  stderrTail;
  name = "LspProcessExitedError";
  constructor(serverId, root, exitCode, stderrTail) {
    const stderrSuffix = stderrTail ? `
stderr tail: ${stderrTail}` : "";
    super(`LSP server ${serverId} at ${root} exited with code ${exitCode ?? "null"}${stderrSuffix}`);
    this.serverId = serverId;
    this.root = root;
    this.exitCode = exitCode;
    this.stderrTail = stderrTail;
  }
}

class LspRequestTimeoutError extends Error {
  method;
  stderrTail;
  name = "LspRequestTimeoutError";
  constructor(method, stderrTail) {
    const stderrSuffix = stderrTail ? `
recent stderr: ${stderrTail}` : "";
    super(`LSP request timeout (method: ${method})${stderrSuffix}`);
    this.method = method;
    this.stderrTail = stderrTail;
  }
}

class LspInvalidPathError extends Error {
  name = "LspInvalidPathError";
}

class LspServerLookupError extends Error {
  lookup;
  name = "LspServerLookupError";
  constructor(message, lookup) {
    super(message);
    this.lookup = lookup;
  }
}

class LspServerInitializingError extends Error {
  originalError;
  name = "LspServerInitializingError";
  constructor(originalError) {
    super(`LSP server is still initializing. Please retry in a few seconds. Original error: ${originalError.message}`);
    this.originalError = originalError;
  }
}

class LspProcessSpawnError extends Error {
  name = "LspProcessSpawnError";
}

class LspClientRespawnBudgetExceededError extends Error {
  serverId;
  root;
  retryLimit;
  name = "LspClientRespawnBudgetExceededError";
  constructor(serverId, root, retryLimit) {
    super(`LSP server ${serverId} at ${root} failed to stay alive; respawn budget exhausted ` + `(${retryLimit} consecutive dead generations). Retrying after the cooldown may succeed.`);
    this.serverId = serverId;
    this.root = root;
    this.retryLimit = retryLimit;
  }
}
function isLspDeadConnectionError(err) {
  return err instanceof LspConnectionClosedError || err instanceof LspProcessExitedError;
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/cleanup-errors.ts
function writeCleanupError(message) {
  process.stderr.write(`${message}
`);
}
function reportBestEffortCleanupError(operation, error, logger = writeCleanupError) {
  const message = error instanceof Error ? error.message : String(error);
  logger(`[lsp] ignored ${operation} failure during cleanup: ${message}`);
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/client.ts
import { resolve as resolve8 } from "path";
import { pathToFileURL as pathToFileURL3 } from "url";

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/connection.ts
import { pathToFileURL } from "url";

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/timer-provider.ts
var realTimerProvider = {
  now: () => Date.now(),
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle)
};
function repeatEvery(timers, intervalMs, tick) {
  let handle = null;
  const arm = () => {
    handle = timers.setTimeout(() => {
      tick();
      if (handle !== null)
        arm();
    }, intervalMs);
    if (typeof handle.unref === "function")
      handle.unref();
  };
  arm();
  return () => {
    if (handle !== null)
      timers.clearTimeout(handle);
    handle = null;
  };
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/constants.ts
var DEFAULT_MAX_REFERENCES = 200;
var DEFAULT_MAX_SYMBOLS = 200;
var DEFAULT_MAX_DIAGNOSTICS = 200;
var DEFAULT_MAX_DIRECTORY_FILES = 50;
var REQUEST_TIMEOUT_MS = 15000;
var INIT_TIMEOUT_MS = 60000;
var IDLE_TIMEOUT_MS = 5 * 60000;
var MAX_RESIDENT_CLIENTS = 6;
var REAPER_INTERVAL_MS = 60000;
var STOP_HARD_KILL_TIMEOUT_MS = 5000;
var STOP_SIGKILL_GRACE_MS = 1000;
var CLIENT_RESPAWN_RETRY_LIMIT = 2;
var CLIENT_RESPAWN_COOLDOWN_MS = 60000;

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/json-rpc-connection.ts
var HEADER_SEPARATOR = `\r
\r
`;
var PARSE_ERROR = -32700;
var INVALID_REQUEST = -32600;
var METHOD_NOT_FOUND = -32601;
var INTERNAL_ERROR = -32603;

class JsonRpcConnection {
  reader;
  writer;
  pendingRequests = new Map;
  notificationHandlers = new Map;
  requestHandlers = new Map;
  closeHandlers = [];
  errorHandlers = [];
  inputBuffer = Buffer.alloc(0);
  nextRequestId = 1;
  listening = false;
  disposed = false;
  constructor(reader, writer) {
    this.reader = reader;
    this.writer = writer;
  }
  listen() {
    if (this.listening)
      return;
    this.listening = true;
    this.reader.on("data", this.handleData);
    this.reader.on("close", this.handleClose);
    this.reader.on("end", this.handleClose);
    this.reader.on("error", this.handleStreamError);
    this.writer.on("error", this.handleStreamError);
  }
  onNotification(method, handler) {
    this.notificationHandlers.set(method, handler);
  }
  onRequest(method, handler) {
    this.requestHandlers.set(method, handler);
  }
  onClose(handler) {
    this.closeHandlers.push(handler);
  }
  onError(handler) {
    this.errorHandlers.push(handler);
  }
  async sendRequest(method, params, options = {}) {
    if (this.disposed)
      throw new Error("JSON-RPC connection is disposed");
    const id = this.nextRequestId;
    this.nextRequestId += 1;
    const key = String(id);
    const message = params === undefined ? { jsonrpc: "2.0", id, method } : { jsonrpc: "2.0", id, method, params };
    let requestWritten = false;
    let cancelAfterWrite = false;
    let settled = false;
    const writeCancel = () => this.writeMessage({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id } });
    let rejectAfterCancelWrite;
    const responsePromise = new Promise((resolve, reject) => {
      const cleanup = () => {
        options.signal?.removeEventListener("abort", onAbort);
      };
      const settleCancel = () => {
        if (settled)
          return;
        settled = true;
        this.pendingRequests.delete(key);
        cleanup();
        const rejectCancelled = () => reject(abortError(options.signal));
        rejectAfterCancelWrite = async () => {
          try {
            await writeCancel();
          } catch (error) {
            this.emitError(toError(error));
          }
          rejectCancelled();
        };
        if (!requestWritten) {
          cancelAfterWrite = true;
          return;
        }
        rejectAfterCancelWrite();
      };
      const onAbort = () => settleCancel();
      this.pendingRequests.set(key, {
        resolve(result) {
          settled = true;
          cleanup();
          resolve(result);
        },
        reject(error) {
          settled = true;
          cleanup();
          reject(error);
        },
        cleanup
      });
      if (options.signal?.aborted) {
        settleCancel();
        return;
      }
      options.signal?.addEventListener("abort", onAbort, { once: true });
    });
    if (settled)
      return responsePromise;
    try {
      await this.writeMessage(message);
      requestWritten = true;
      if (cancelAfterWrite)
        await rejectAfterCancelWrite?.();
    } catch (error) {
      if (settled)
        return responsePromise;
      const pending = this.pendingRequests.get(key);
      if (pending) {
        pending.cleanup();
        this.pendingRequests.delete(key);
      }
      throw error;
    }
    return responsePromise;
  }
  pendingRequestCount() {
    return this.pendingRequests.size;
  }
  async sendNotification(method, params) {
    if (this.disposed)
      return;
    const message = params === undefined ? { jsonrpc: "2.0", method } : { jsonrpc: "2.0", method, params };
    await this.writeMessage(message);
  }
  dispose() {
    if (this.disposed)
      return;
    this.disposed = true;
    this.reader.off("data", this.handleData);
    this.reader.off("close", this.handleClose);
    this.reader.off("end", this.handleClose);
    this.reader.off("error", this.handleStreamError);
    this.writer.off("error", this.handleStreamError);
    for (const pending of this.pendingRequests.values()) {
      pending.cleanup();
      pending.reject(new Error("JSON-RPC connection disposed"));
    }
    this.pendingRequests.clear();
    this.notificationHandlers.clear();
    this.requestHandlers.clear();
  }
  handleData = (chunk) => {
    const chunkBuffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
    this.inputBuffer = Buffer.concat([this.inputBuffer, chunkBuffer]);
    this.drainInputBuffer();
  };
  handleClose = () => {
    for (const handler of this.closeHandlers) {
      handler();
    }
  };
  handleStreamError = (error) => {
    this.emitError(error);
  };
  drainInputBuffer() {
    while (true) {
      const headerEnd = this.inputBuffer.indexOf(HEADER_SEPARATOR);
      if (headerEnd === -1)
        return;
      const headers = this.inputBuffer.subarray(0, headerEnd).toString("ascii");
      const contentLength = parseContentLength(headers);
      if (contentLength === null) {
        this.inputBuffer = Buffer.alloc(0);
        this.emitError(new Error("JSON-RPC message is missing Content-Length header"));
        return;
      }
      const bodyStart = headerEnd + Buffer.byteLength(HEADER_SEPARATOR);
      const bodyEnd = bodyStart + contentLength;
      if (this.inputBuffer.length < bodyEnd)
        return;
      const body = this.inputBuffer.subarray(bodyStart, bodyEnd).toString("utf8");
      this.inputBuffer = this.inputBuffer.subarray(bodyEnd);
      this.dispatchBody(body);
    }
  }
  dispatchBody(body) {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch (error) {
      this.writeError(null, PARSE_ERROR, error instanceof Error ? error.message : "Parse error").catch((writeError) => this.emitError(toError(writeError)));
      return;
    }
    if (!isJsonRpcObject(parsed)) {
      this.writeError(null, INVALID_REQUEST, "Invalid JSON-RPC message").catch((error) => this.emitError(toError(error)));
      return;
    }
    if ("id" in parsed && (("result" in parsed) || ("error" in parsed))) {
      this.handleResponse(parsed);
      return;
    }
    if (typeof parsed["method"] !== "string") {
      const id = getMessageId(parsed) ?? null;
      this.writeError(id, INVALID_REQUEST, "Invalid JSON-RPC method").catch((error) => this.emitError(toError(error)));
      return;
    }
    if ("id" in parsed) {
      this.handleRequest(parsed);
      return;
    }
    this.handleNotification(parsed["method"], parsed["params"]);
  }
  handleResponse(message) {
    const id = getMessageId(message);
    if (id === undefined)
      return;
    const pending = this.pendingRequests.get(String(id));
    if (!pending)
      return;
    this.pendingRequests.delete(String(id));
    pending.cleanup();
    if ("error" in message) {
      pending.reject(jsonRpcErrorToError(message["error"]));
      return;
    }
    pending.resolve(message["result"]);
  }
  handleNotification(method, params) {
    const handler = this.notificationHandlers.get(method);
    if (!handler)
      return;
    try {
      handler(params);
    } catch (error) {
      if (error instanceof Error) {
        this.emitError(error);
        return;
      }
      this.emitError(new Error(String(error)));
    }
  }
  handleRequest(message) {
    const id = getMessageId(message);
    if (id === undefined) {
      this.writeError(null, INVALID_REQUEST, "Invalid JSON-RPC id").catch((error) => this.emitError(toError(error)));
      return;
    }
    const method = typeof message["method"] === "string" ? message["method"] : "";
    const handler = this.requestHandlers.get(method);
    if (!handler) {
      this.writeError(id, METHOD_NOT_FOUND, `Method not found: ${method}`).catch((error) => this.emitError(toError(error)));
      return;
    }
    Promise.resolve().then(() => handler(message["params"])).then((result) => this.writeMessage({ jsonrpc: "2.0", id, result }), (error) => this.writeError(id, INTERNAL_ERROR, toError(error).message)).catch((error) => this.emitError(toError(error)));
  }
  async writeError(id, code, message) {
    await this.writeMessage({ jsonrpc: "2.0", id, error: { code, message } });
  }
  writeMessage(message) {
    const body = JSON.stringify(message);
    const payload = `Content-Length: ${Buffer.byteLength(body, "utf8")}\r
\r
${body}`;
    return new Promise((resolve, reject) => {
      this.writer.write(payload, (error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
  emitError(error) {
    for (const handler of this.errorHandlers) {
      handler(error);
    }
  }
}
function abortError(signal) {
  const reason = signal?.reason;
  if (reason instanceof Error)
    return reason;
  const error = new Error(typeof reason === "string" ? reason : "LSP request cancelled");
  error.name = "AbortError";
  return error;
}
function parseContentLength(headers) {
  for (const line of headers.split(`\r
`)) {
    const separatorIndex = line.indexOf(":");
    if (separatorIndex === -1)
      continue;
    const name = line.slice(0, separatorIndex).trim().toLowerCase();
    if (name !== "content-length")
      continue;
    const value = Number.parseInt(line.slice(separatorIndex + 1).trim(), 10);
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  return null;
}
function isJsonRpcObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function getMessageId(message) {
  const id = message["id"];
  if (typeof id === "number" || typeof id === "string" || id === null)
    return id;
  return;
}
function jsonRpcErrorToError(value) {
  if (!isJsonRpcObject(value))
    return new Error("JSON-RPC request failed");
  const message = typeof value["message"] === "string" ? value["message"] : "JSON-RPC request failed";
  const error = new Error(message);
  if (typeof value["code"] === "number") {
    error.name = `JsonRpcError(${value["code"]})`;
  }
  return error;
}
function toError(error) {
  return error instanceof Error ? error : new Error(String(error));
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/process.ts
import { spawn, spawnSync as spawnSync2 } from "child_process";
import { existsSync as existsSync5, statSync as statSync2 } from "fs";
import { delimiter as delimiter2, join as join3 } from "path";
function isMissingProcessError(error) {
  if (!(error instanceof Error) || !("code" in error))
    return false;
  return error.code === "ESRCH";
}
function reportKillError(context, error) {
  if (!isMissingProcessError(error)) {
    reportBestEffortCleanupError(context, error);
  }
}
function validateCwd(cwd) {
  try {
    if (!existsSync5(cwd)) {
      return { valid: false, error: `Working directory does not exist: ${cwd}` };
    }
    const stats = statSync2(cwd);
    if (!stats.isDirectory()) {
      return { valid: false, error: `Path is not a directory: ${cwd}` };
    }
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      error: `Cannot access working directory: ${cwd} (${err instanceof Error ? err.message : String(err)})`
    };
  }
}
function guardPipeErrors(stream, pipe) {
  stream.on("error", (error) => {
    if (stream.listenerCount("error") > 1)
      return;
    reportBestEffortCleanupError(`server ${pipe}`, error);
  });
}
function wrap(proc) {
  const exitedPromise = new Promise((resolve) => {
    proc.once("close", (code) => resolve(code ?? 0));
    proc.once("error", () => resolve(1));
  });
  if (!proc.stdin || !proc.stdout || !proc.stderr) {
    throw new LspProcessSpawnError("Spawned process is missing one of stdin/stdout/stderr pipes");
  }
  guardPipeErrors(proc.stdin, "stdin");
  guardPipeErrors(proc.stdout, "stdout");
  guardPipeErrors(proc.stderr, "stderr");
  return {
    stdin: proc.stdin,
    stdout: proc.stdout,
    stderr: proc.stderr,
    get pid() {
      return proc.pid ?? undefined;
    },
    get exitCode() {
      return proc.exitCode;
    },
    get killed() {
      return proc.killed;
    },
    exited: exitedPromise,
    kill(signal) {
      killProcessTree(proc, signal ?? "SIGTERM");
    }
  };
}
function killProcessTree(proc, signal) {
  if (process.platform === "win32" && proc.pid) {
    const result = spawnSync2("taskkill", ["/pid", String(proc.pid), "/f", "/t"], {
      stdio: "ignore",
      windowsHide: true
    });
    if (!result.error && result.status === 0)
      return;
    if (result.error)
      reportKillError("windows process tree kill", result.error);
  }
  if (process.platform !== "win32" && proc.pid) {
    try {
      process.kill(-proc.pid, signal);
      return;
    } catch (error) {
      reportKillError("process group kill", error);
    }
  }
  try {
    proc.kill(signal);
  } catch (error) {
    reportKillError("process kill", error);
  }
}
function isWindowsShellShim(command) {
  const lowerCommand = command.toLowerCase();
  return lowerCommand.endsWith(".cmd") || lowerCommand.endsWith(".bat");
}
function splitPath(pathValue, platform) {
  const separator = platform === "win32" ? ";" : delimiter2;
  return pathValue.split(separator).filter(Boolean);
}
function getWindowsPathExtensions(env) {
  const rawExtensions = env["PATHEXT"] ?? ".COM;.EXE;.BAT;.CMD";
  const extensions = rawExtensions.split(";").map((extension) => extension.trim()).filter(Boolean).map((extension) => extension.startsWith(".") ? extension : `.${extension}`);
  return [...new Set([...extensions, ".exe", ".cmd", ".bat", ""])];
}
function resolveWindowsCommand(command, env) {
  const hasPathSeparator = command.includes("/") || command.includes("\\");
  const pathValue = env["PATH"] ?? env["Path"] ?? "";
  const baseDirectories = hasPathSeparator ? [""] : splitPath(pathValue, "win32");
  const extensions = getWindowsPathExtensions(env);
  for (const baseDirectory of baseDirectories) {
    for (const extension of extensions) {
      const candidate = baseDirectory ? join3(baseDirectory, `${command}${extension}`) : `${command}${extension}`;
      if (existsSync5(candidate))
        return candidate;
    }
  }
  return command;
}
function createSpawnCommand(command, platform = process.platform, commandProcessor = process.env["ComSpec"] ?? "cmd.exe", env = process.env) {
  const [cmd, ...args] = command;
  if (!cmd) {
    throw new LspProcessSpawnError("[lsp] empty command");
  }
  if (platform !== "win32") {
    return { command: cmd, args, shell: false };
  }
  const resolvedCommand = resolveWindowsCommand(cmd, env);
  if (!isWindowsShellShim(resolvedCommand)) {
    return { command: resolvedCommand, args, shell: false };
  }
  return {
    command: commandProcessor,
    args: ["/d", "/s", "/c", resolvedCommand, ...args],
    shell: false
  };
}
function spawnProcess(command, options) {
  const cwdValidation = validateCwd(options.cwd);
  if (!cwdValidation.valid) {
    throw new LspInvalidPathError(`[lsp] ${cwdValidation.error}`);
  }
  const [cmd] = command;
  if (!cmd) {
    throw new LspProcessSpawnError("[lsp] empty command");
  }
  const preparedCommand = createSpawnCommand(command, process.platform, process.env["ComSpec"] ?? "cmd.exe", options.env);
  const proc = spawn(preparedCommand.command, preparedCommand.args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    shell: preparedCommand.shell,
    detached: process.platform !== "win32"
  });
  return wrap(proc);
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/transport-protocol.ts
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function parseConfigurationItems(params) {
  if (!isRecord2(params) || !Array.isArray(params["items"]))
    return [];
  const items = [];
  for (const item of params["items"]) {
    if (!isRecord2(item))
      continue;
    const section = item["section"];
    items.push(section === undefined || typeof section !== "string" ? {} : { section });
  }
  return items;
}
function parseDiagnosticsParams(params) {
  if (!isRecord2(params) || typeof params["uri"] !== "string")
    return null;
  const diagnostics = Array.isArray(params["diagnostics"]) ? params["diagnostics"].filter(isDiagnostic) : [];
  const version = typeof params["version"] === "number" ? params["version"] : undefined;
  return { uri: params["uri"], diagnostics, ...version === undefined ? {} : { version } };
}
function createLspSpawnEnv(_root, input) {
  return { ...input };
}
function isDiagnostic(value) {
  return isRecord2(value) && isRange(value["range"]) && typeof value["message"] === "string";
}
function isRange(value) {
  return isRecord2(value) && isPosition(value["start"]) && isPosition(value["end"]);
}
function isPosition(value) {
  return isRecord2(value) && typeof value["line"] === "number" && typeof value["character"] === "number";
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/transport.ts
class LspClientNotStartedError extends Error {
  serverId;
  root;
  name = "LspClientNotStartedError";
  constructor(serverId, root) {
    super("LSP client not started");
    this.serverId = serverId;
    this.root = root;
  }
}

class LspClientTransport {
  root;
  server;
  proc = null;
  connection = null;
  stderrBuffer = [];
  processExited = false;
  diagnosticsStore = new Map;
  requestTimeoutMs;
  initializeTimeoutMs;
  timerProvider;
  workspaceApplyEditHandler = null;
  diagnosticPullSupported = false;
  documentFormattingSupported = false;
  constructor(root, server, timeouts = {}) {
    this.root = root;
    this.server = server;
    this.requestTimeoutMs = timeouts.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
    this.initializeTimeoutMs = timeouts.initializeTimeoutMs ?? INIT_TIMEOUT_MS;
    this.timerProvider = timeouts.timerProvider ?? realTimerProvider;
  }
  pid() {
    return this.proc?.pid;
  }
  command() {
    return [...this.server.command];
  }
  setWorkspaceApplyEditHandler(handler) {
    this.workspaceApplyEditHandler = handler;
  }
  hasWorkspaceApplyEditHandler() {
    return this.workspaceApplyEditHandler !== null;
  }
  setDiagnosticPullSupported(supported) {
    this.diagnosticPullSupported = supported;
  }
  isDiagnosticPullSupported() {
    return this.diagnosticPullSupported;
  }
  setDocumentFormattingSupported(supported) {
    this.documentFormattingSupported = supported;
  }
  isDocumentFormattingSupported() {
    return this.documentFormattingSupported;
  }
  handlePublishDiagnostics(params) {
    this.diagnosticsStore.set(params.uri, [...params.diagnostics]);
  }
  async start() {
    const env = createLspSpawnEnv(this.root, {
      ...process.env,
      ...this.server.env
    });
    this.proc = spawnProcess(this.server.command, {
      cwd: this.root,
      env
    });
    this.startStderrReading();
    if (this.proc.exitCode !== null) {
      const stderr = this.stderrBuffer.join(`
`);
      throw new LspProcessExitedError(this.server.id, this.root, this.proc.exitCode, stderr.slice(-2000));
    }
    this.connection = new JsonRpcConnection(this.proc.stdout, this.proc.stdin);
    this.connection.onNotification("textDocument/publishDiagnostics", (params) => {
      const diagnosticsParams = parseDiagnosticsParams(params);
      if (diagnosticsParams?.uri) {
        this.handlePublishDiagnostics(diagnosticsParams);
      }
    });
    this.connection.onRequest("workspace/configuration", (params) => {
      const items = parseConfigurationItems(params);
      return items.map((item) => {
        if (item.section === "json")
          return { validate: { enable: true } };
        return {};
      });
    });
    this.connection.onRequest("client/registerCapability", () => null);
    this.connection.onRequest("window/workDoneProgress/create", () => null);
    if (this.workspaceApplyEditHandler) {
      this.connection.onRequest("workspace/applyEdit", this.workspaceApplyEditHandler);
    }
    this.connection.onClose(() => {
      this.processExited = true;
    });
    this.connection.onError((error) => {
      reportBestEffortCleanupError("connection error notification", error);
    });
    this.connection.listen();
  }
  startStderrReading() {
    if (!this.proc)
      return;
    this.proc.stderr.setEncoding("utf-8");
    this.proc.stderr.on("data", (chunk) => {
      this.stderrBuffer.push(chunk);
      if (this.stderrBuffer.length > 100) {
        this.stderrBuffer.shift();
      }
    });
  }
  isConnectionClosedError(error) {
    if (!(error instanceof Error)) {
      return false;
    }
    const code = "code" in error && typeof error.code === "string" ? error.code : undefined;
    return code === "ERR_STREAM_DESTROYED" || /connection closed|connection is disposed|stream was destroyed/i.test(error.message);
  }
  async sendRequest(method, ...args) {
    if (!this.connection)
      throw new LspClientNotStartedError(this.server.id, this.root);
    if (this.processExited || this.proc && this.proc.exitCode !== null) {
      const stderrTail = this.stderrBuffer.slice(-10).join(`
`);
      throw new LspProcessExitedError(this.server.id, this.root, this.proc?.exitCode ?? null, stderrTail || undefined);
    }
    const options = args[1];
    const timeoutMs = options?.timeoutMs ?? this.requestTimeoutMs;
    const timeoutController = new AbortController;
    const timeoutHandle = this.timerProvider.setTimeout(() => {
      const stderrTail = this.stderrBuffer.slice(-5).join(`
`);
      timeoutController.abort(new LspRequestTimeoutError(method, stderrTail || undefined));
    }, timeoutMs);
    const combinedSignal = combineAbortSignals(options?.signal, timeoutController.signal);
    try {
      const result = args.length === 0 ? await this.connection.sendRequest(method, undefined, { signal: combinedSignal.signal }) : await this.connection.sendRequest(method, args[0], { signal: combinedSignal.signal });
      return result;
    } catch (error) {
      if (this.processExited || this.proc && this.proc.exitCode !== null) {
        throw new LspProcessExitedError(this.server.id, this.root, this.proc?.exitCode ?? null, this.stderrBuffer.slice(-10).join(`
`) || undefined);
      }
      if (this.isConnectionClosedError(error)) {
        throw new LspConnectionClosedError(this.server.id, this.root, error.message);
      }
      throw error;
    } finally {
      this.timerProvider.clearTimeout(timeoutHandle);
      combinedSignal.dispose();
    }
  }
  async sendNotification(method, ...args) {
    if (!this.connection)
      return;
    if (this.processExited || this.proc && this.proc.exitCode !== null)
      return;
    try {
      if (args.length === 0) {
        await this.connection.sendNotification(method);
      } else {
        await this.connection.sendNotification(method, args[0]);
      }
    } catch (error) {
      if (this.isConnectionClosedError(error)) {
        throw new LspConnectionClosedError(this.server.id, this.root, error.message);
      }
      throw error;
    }
  }
  isAlive() {
    return this.proc !== null && !this.processExited && this.proc.exitCode === null;
  }
  async stop() {
    if (this.connection) {
      try {
        await this.sendRequest("shutdown");
      } catch (error) {
        reportBestEffortCleanupError("shutdown request", error instanceof Error ? error : String(error));
      }
      try {
        await this.sendNotification("exit");
      } catch (error) {
        reportBestEffortCleanupError("exit notification", error instanceof Error ? error : String(error));
      }
      try {
        this.connection.dispose();
      } catch (error) {
        reportBestEffortCleanupError("connection dispose", error instanceof Error ? error : String(error));
      }
      this.connection = null;
    }
    const proc = this.proc;
    if (proc) {
      this.proc = null;
      let exitedBeforeTimeout = false;
      try {
        proc.kill();
        let timeoutId;
        const timeoutPromise = new Promise((resolve) => {
          timeoutId = setTimeout(resolve, STOP_HARD_KILL_TIMEOUT_MS);
        });
        await Promise.race([
          proc.exited.then(() => {
            exitedBeforeTimeout = true;
          }).finally(() => {
            if (timeoutId)
              clearTimeout(timeoutId);
          }),
          timeoutPromise
        ]);
        if (!exitedBeforeTimeout) {
          try {
            proc.kill("SIGKILL");
            await Promise.race([
              proc.exited,
              new Promise((resolve) => setTimeout(resolve, STOP_SIGKILL_GRACE_MS))
            ]);
          } catch (error) {
            reportBestEffortCleanupError("hard process kill", error instanceof Error ? error : String(error));
          }
        }
      } catch (error) {
        reportBestEffortCleanupError("process stop", error instanceof Error ? error : String(error));
      }
    }
    this.processExited = true;
    this.diagnosticsStore.clear();
  }
  getStoredDiagnostics(uri) {
    return this.diagnosticsStore.get(uri) ?? [];
  }
}
function combineAbortSignals(primary, secondary) {
  const controller = new AbortController;
  const abortFrom = (signal) => {
    if (!controller.signal.aborted)
      controller.abort(signal.reason);
  };
  const onPrimaryAbort = () => {
    if (primary)
      abortFrom(primary);
  };
  const onSecondaryAbort = () => abortFrom(secondary);
  if (primary?.aborted)
    abortFrom(primary);
  else
    primary?.addEventListener("abort", onPrimaryAbort, { once: true });
  if (secondary.aborted)
    abortFrom(secondary);
  else
    secondary.addEventListener("abort", onSecondaryAbort, { once: true });
  return {
    signal: controller.signal,
    dispose: () => {
      primary?.removeEventListener("abort", onPrimaryAbort);
      secondary.removeEventListener("abort", onSecondaryAbort);
    }
  };
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/connection.ts
function supportsDiagnosticPull(capabilities) {
  if (capabilities === undefined)
    return false;
  return Object.hasOwn(capabilities, "diagnosticProvider");
}
function supportsDocumentFormatting(capabilities) {
  if (capabilities === undefined)
    return false;
  const provider = capabilities.documentFormattingProvider;
  if (provider === undefined || provider === null || provider === false)
    return false;
  return provider === true || typeof provider === "object";
}

class LspClientConnection extends LspClientTransport {
  async initialize() {
    const rootUri = pathToFileURL(this.root).href;
    const result = await this.sendRequest("initialize", {
      processId: process.pid,
      rootUri,
      rootPath: this.root,
      workspaceFolders: [{ uri: rootUri, name: "workspace" }],
      capabilities: {
        textDocument: {
          hover: { contentFormat: ["markdown", "plaintext"] },
          definition: { linkSupport: true },
          references: {},
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          publishDiagnostics: {},
          formatting: { dynamicRegistration: false },
          rename: {
            prepareSupport: true,
            prepareSupportDefaultBehavior: 1
          },
          codeAction: {
            codeActionLiteralSupport: {
              codeActionKind: {
                valueSet: [
                  "quickfix",
                  "refactor",
                  "refactor.extract",
                  "refactor.inline",
                  "refactor.rewrite",
                  "source",
                  "source.organizeImports",
                  "source.fixAll"
                ]
              }
            },
            isPreferredSupport: true,
            disabledSupport: true,
            dataSupport: true,
            resolveSupport: {
              properties: ["edit", "command"]
            }
          }
        },
        workspace: {
          symbol: {},
          workspaceFolders: true,
          configuration: true,
          ...this.hasWorkspaceApplyEditHandler() ? { applyEdit: true } : {},
          workspaceEdit: {
            documentChanges: true,
            resourceOperations: ["create", "rename", "delete"]
          }
        }
      },
      initializationOptions: this.server.initialization
    }, { timeoutMs: this.initializeTimeoutMs });
    this.setDiagnosticPullSupported(supportsDiagnosticPull(result?.capabilities));
    this.setDocumentFormattingSupported(supportsDocumentFormatting(result?.capabilities));
    await this.sendNotification("initialized", {});
    await this.sendNotification("workspace/didChangeConfiguration", {
      settings: { json: { validate: { enable: true } } }
    });
  }
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-document-state.ts
import { readFileSync as readFileSync3, realpathSync as realpathSync2 } from "fs";
import { relative as relative2, resolve as resolve4 } from "path";
import { pathToFileURL as pathToFileURL2 } from "url";

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/language-mappings.ts
var SYMBOL_KIND_MAP = {
  1: "File",
  2: "Module",
  3: "Namespace",
  4: "Package",
  5: "Class",
  6: "Method",
  7: "Property",
  8: "Field",
  9: "Constructor",
  10: "Enum",
  11: "Interface",
  12: "Function",
  13: "Variable",
  14: "Constant",
  15: "String",
  16: "Number",
  17: "Boolean",
  18: "Array",
  19: "Object",
  20: "Key",
  21: "Null",
  22: "EnumMember",
  23: "Struct",
  24: "Event",
  25: "Operator",
  26: "TypeParameter"
};
var SEVERITY_MAP = {
  1: "error",
  2: "warning",
  3: "information",
  4: "hint"
};
var EXT_TO_LANG = {
  ".abap": "abap",
  ".bat": "bat",
  ".bib": "bibtex",
  ".bibtex": "bibtex",
  ".clj": "clojure",
  ".cljs": "clojure",
  ".cljc": "clojure",
  ".edn": "clojure",
  ".coffee": "coffeescript",
  ".c": "c",
  ".cpp": "cpp",
  ".cxx": "cpp",
  ".cc": "cpp",
  ".c++": "cpp",
  ".cs": "csharp",
  ".css": "css",
  ".d": "d",
  ".pas": "pascal",
  ".pascal": "pascal",
  ".diff": "diff",
  ".patch": "diff",
  ".dart": "dart",
  ".dockerfile": "dockerfile",
  ".ex": "elixir",
  ".exs": "elixir",
  ".erl": "erlang",
  ".hrl": "erlang",
  ".fs": "fsharp",
  ".fsi": "fsharp",
  ".fsx": "fsharp",
  ".fsscript": "fsharp",
  ".gitcommit": "git-commit",
  ".gitrebase": "git-rebase",
  ".go": "go",
  ".groovy": "groovy",
  ".gleam": "gleam",
  ".hbs": "handlebars",
  ".handlebars": "handlebars",
  ".hs": "haskell",
  ".html": "html",
  ".htm": "html",
  ".ini": "ini",
  ".java": "java",
  ".jl": "julia",
  ".js": "javascript",
  ".jsx": "javascriptreact",
  ".json": "json",
  ".jsonc": "jsonc",
  ".tex": "latex",
  ".latex": "latex",
  ".less": "less",
  ".lua": "lua",
  ".makefile": "makefile",
  makefile: "makefile",
  ".md": "markdown",
  ".markdown": "markdown",
  ".m": "objective-c",
  ".mm": "objective-cpp",
  ".pl": "perl",
  ".pm": "perl",
  ".pm6": "perl6",
  ".php": "php",
  ".ps1": "powershell",
  ".psm1": "powershell",
  ".pug": "jade",
  ".jade": "jade",
  ".py": "python",
  ".pyi": "python",
  ".r": "r",
  ".cshtml": "razor",
  ".razor": "razor",
  ".rb": "ruby",
  ".rake": "ruby",
  ".gemspec": "ruby",
  ".ru": "ruby",
  ".erb": "erb",
  ".html.erb": "erb",
  ".js.erb": "erb",
  ".css.erb": "erb",
  ".json.erb": "erb",
  ".rs": "rust",
  ".scss": "scss",
  ".sass": "sass",
  ".scala": "scala",
  ".shader": "shaderlab",
  ".sh": "shellscript",
  ".bash": "shellscript",
  ".zsh": "shellscript",
  ".ksh": "shellscript",
  ".sql": "sql",
  ".svelte": "svelte",
  ".swift": "swift",
  ".ts": "typescript",
  ".tsx": "typescriptreact",
  ".mts": "typescript",
  ".cts": "typescript",
  ".mtsx": "typescriptreact",
  ".ctsx": "typescriptreact",
  ".xml": "xml",
  ".xsl": "xsl",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".vue": "vue",
  ".zig": "zig",
  ".zon": "zig",
  ".astro": "astro",
  ".ml": "ocaml",
  ".mli": "ocaml",
  ".tf": "terraform",
  ".tfvars": "terraform-vars",
  ".hcl": "hcl",
  ".nix": "nix",
  ".typ": "typst",
  ".typc": "typst",
  ".ets": "typescript",
  ".lhs": "haskell",
  ".kt": "kotlin",
  ".kts": "kotlin",
  ".prisma": "prisma",
  ".h": "c",
  ".hpp": "cpp",
  ".hh": "cpp",
  ".hxx": "cpp",
  ".h++": "cpp",
  ".objc": "objective-c",
  ".objcpp": "objective-cpp",
  ".fish": "fish",
  ".graphql": "graphql",
  ".gql": "graphql"
};
function getLanguageId(ext) {
  return EXT_TO_LANG[ext] ?? "plaintext";
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-document-state.ts
var WATCHED_FILE_BATCH_SIZE = 128;
var DEFAULT_VERSIONLESS_PUBLISH_QUIESCENCE_MS = 250;
function canonicalPath(filePath) {
  const absolute = resolve4(filePath);
  try {
    return realpathSync2(absolute);
  } catch {
    return absolute;
  }
}
function normalizeDocumentUri(uri) {
  let decoded = uri;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    decoded = uri;
  }
  if (process.platform !== "win32")
    return decoded;
  return decoded.replace(/^(file:\/\/\/)([a-z]):/, (_match, prefix, drive) => `${prefix}${drive.toUpperCase()}:`);
}
function isSameOrDescendant(candidate, parent) {
  const suffix = relative2(parent, candidate);
  return suffix === "" || !suffix.startsWith("..") && suffix !== "..";
}
function movedPath(candidate, oldPath, newPath) {
  const suffix = relative2(oldPath, candidate);
  return suffix === "" ? newPath : resolve4(newPath, suffix);
}

class WorkspaceDocumentState {
  sendNotification;
  clearDiagnostics;
  openDocuments = new Map;
  openByUri = new Map;
  openPromises = new Map;
  now;
  timerProvider;
  versionlessPublishQuiescenceMs;
  constructor(sendNotification, clearDiagnostics, options = {}) {
    this.sendNotification = sendNotification;
    this.clearDiagnostics = clearDiagnostics;
    this.timerProvider = options.timerProvider ?? {
      now: options.now ?? (() => Date.now()),
      setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
      clearTimeout: (handle) => clearTimeout(handle)
    };
    this.now = () => this.timerProvider.now();
    this.versionlessPublishQuiescenceMs = options.versionlessPublishQuiescenceMs ?? DEFAULT_VERSIONLESS_PUBLISH_QUIESCENCE_MS;
  }
  async openFile(filePath) {
    const path = canonicalPath(filePath);
    const existingOpen = this.openPromises.get(path);
    if (existingOpen) {
      await existingOpen;
      return this.openFile(path);
    }
    const text = readFileSync3(path, "utf-8");
    const existing = this.openDocuments.get(path);
    if (!existing)
      return this.openDocumentSingleFlight(path, text);
    if (existing.text === text)
      return;
    await this.changeDocument(existing, text);
  }
  getVersion(filePath) {
    return this.openDocuments.get(canonicalPath(filePath))?.version;
  }
  getStoredDiagnostics(uri) {
    const state = this.openByUri.get(normalizeDocumentUri(uri));
    if (!state)
      return [];
    return state.lastPublish?.diagnostics ?? state.pullCache?.diagnostics ?? [];
  }
  captureDiagnosticSnapshot(filePath) {
    const state = this.openDocuments.get(canonicalPath(filePath));
    if (!state)
      return null;
    return {
      path: state.path,
      uri: state.uri,
      version: state.version,
      documentGeneration: state.generation,
      publishGeneration: state.publishGeneration
    };
  }
  isCurrentSnapshot(snapshot) {
    const state = this.openDocuments.get(snapshot.path);
    return state !== undefined && state.uri === snapshot.uri && state.version === snapshot.version && state.generation === snapshot.documentGeneration;
  }
  getPullCache(snapshot) {
    const state = this.openByUri.get(normalizeDocumentUri(snapshot.uri));
    if (!state?.pullCache || state.pullCache.documentVersion !== snapshot.version)
      return null;
    return state.pullCache;
  }
  recordPullDiagnostics(snapshot, report) {
    const state = this.openByUri.get(normalizeDocumentUri(snapshot.uri));
    if (!state)
      return;
    state.pullCache = {
      documentVersion: snapshot.version,
      diagnostics: [...report.diagnostics],
      ...report.resultId === undefined ? {} : { resultId: report.resultId }
    };
  }
  recordPublishedDiagnostics(params) {
    const state = this.openByUri.get(normalizeDocumentUri(params.uri));
    if (!state)
      return;
    state.publishGeneration += 1;
    state.lastPublish = {
      diagnostics: [...params.diagnostics],
      publishGeneration: state.publishGeneration,
      documentGenerationAtArrival: state.generation,
      arrivedAt: this.now(),
      ...params.version === undefined ? {} : { version: params.version }
    };
    this.notifyWaiters(state);
  }
  resolvePushDiagnostics(snapshot) {
    const state = this.openByUri.get(normalizeDocumentUri(snapshot.uri));
    if (!state?.lastPublish)
      return { status: "missing" };
    const publish = state.lastPublish;
    if (publish.version !== undefined) {
      return publish.version === snapshot.version ? { status: "ready", diagnostics: publish.diagnostics } : { status: "missing" };
    }
    if (publish.documentGenerationAtArrival < snapshot.documentGeneration)
      return { status: "missing" };
    const readyAt = publish.arrivedAt + this.versionlessPublishQuiescenceMs;
    const waitMs = Math.max(0, readyAt - this.now());
    return waitMs === 0 ? { status: "ready", diagnostics: publish.diagnostics } : { status: "wait", waitMs };
  }
  waitForDiagnosticsActivity(snapshot, timeoutMs) {
    const state = this.openByUri.get(normalizeDocumentUri(snapshot.uri));
    if (!state || timeoutMs <= 0)
      return Promise.resolve();
    if (state.publishGeneration !== snapshot.publishGeneration)
      return Promise.resolve();
    return new Promise((resolveActivity) => {
      let settled = false;
      const finish = () => {
        if (settled)
          return;
        settled = true;
        this.timerProvider.clearTimeout(timer);
        state.waiters.delete(finish);
        resolveActivity();
      };
      const timer = this.timerProvider.setTimeout(finish, timeoutMs);
      if (typeof timer.unref === "function")
        timer.unref();
      state.waiters.add(finish);
    });
  }
  validateVersions(operations) {
    const versions = new Map([...this.openDocuments].map(([path, state]) => [path, state.version]));
    for (const operation of operations) {
      if (operation.kind === "text") {
        const current = versions.get(operation.path);
        if (operation.documentVersion !== null && current !== operation.documentVersion) {
          const observed = current === undefined ? "closed document" : `open document version ${current}`;
          return {
            changeIndex: operation.changeIndex,
            message: `document version ${operation.documentVersion} does not match ${observed} for ${operation.path}`
          };
        }
        if (current !== undefined)
          versions.set(operation.path, current + 1);
        continue;
      }
      if (operation.kind === "rename") {
        const moved = [...versions].filter(([path]) => isSameOrDescendant(path, operation.oldPath));
        for (const [path] of moved)
          versions.delete(path);
        for (const [path] of moved)
          versions.set(movedPath(path, operation.oldPath, operation.newPath), 1);
        continue;
      }
      if (operation.kind === "delete") {
        for (const path of [...versions.keys()]) {
          if (isSameOrDescendant(path, operation.path))
            versions.delete(path);
        }
        continue;
      }
      if (operation.kind === "create" && operation.replaced && versions.has(operation.path)) {
        versions.set(operation.path, 1);
      }
    }
    return null;
  }
  async synchronize(delta) {
    const watched = [];
    for (const mutation of delta.operations)
      await this.synchronizeMutation(mutation, watched);
    for (let index = 0;index < watched.length; index += WATCHED_FILE_BATCH_SIZE) {
      await this.sendNotification("workspace/didChangeWatchedFiles", {
        changes: watched.slice(index, index + WATCHED_FILE_BATCH_SIZE)
      });
    }
  }
  async synchronizeMutation(mutation, watched) {
    if (mutation.kind === "text") {
      const state = this.openDocuments.get(mutation.path);
      if (state)
        await this.changeDocument(state, mutation.afterText);
      else
        watched.push({ uri: pathToFileURL2(mutation.path).href, type: 2 });
      return;
    }
    if (mutation.kind === "create") {
      const state = this.openDocuments.get(mutation.path);
      if (state) {
        await this.closeDocument(state);
        await this.openDocumentSingleFlight(mutation.path, readFileSync3(mutation.path, "utf-8"));
      } else {
        watched.push({ uri: pathToFileURL2(mutation.path).href, type: mutation.replaced ? 2 : 1 });
      }
      return;
    }
    if (mutation.kind === "rename") {
      const moved = [...this.openDocuments.values()].filter((state) => isSameOrDescendant(state.path, mutation.oldPath));
      for (const state of moved)
        await this.closeDocument(state);
      for (const state of moved) {
        const path = movedPath(state.path, mutation.oldPath, mutation.newPath);
        await this.openDocumentSingleFlight(path, readFileSync3(path, "utf-8"));
      }
      if (moved.length === 0) {
        watched.push({ uri: pathToFileURL2(mutation.oldPath).href, type: 3 });
        watched.push({ uri: pathToFileURL2(mutation.newPath).href, type: 1 });
      }
      return;
    }
    const removed = [...this.openDocuments.values()].filter((state) => isSameOrDescendant(state.path, mutation.path));
    for (const state of removed)
      await this.closeDocument(state);
    if (removed.length === 0)
      watched.push({ uri: pathToFileURL2(mutation.path).href, type: 3 });
  }
  async openDocumentSingleFlight(path, text) {
    const existing = this.openPromises.get(path);
    if (existing)
      return existing;
    const open = (async () => {
      const state = {
        path,
        uri: pathToFileURL2(path).href,
        languageId: getLanguageId(effectiveExtension(path)),
        text,
        version: 1,
        generation: 1,
        publishGeneration: 0,
        waiters: new Set
      };
      this.openDocuments.set(path, state);
      this.openByUri.set(normalizeDocumentUri(state.uri), state);
      this.notifyWaiters(state);
      await this.sendNotification("textDocument/didOpen", {
        textDocument: { uri: state.uri, languageId: state.languageId, version: state.version, text }
      });
    })().finally(() => {
      this.openPromises.delete(path);
    });
    this.openPromises.set(path, open);
    return open;
  }
  async changeDocument(state, text) {
    state.text = text;
    state.version += 1;
    state.generation += 1;
    this.clearDiagnostics(state.uri);
    this.notifyWaiters(state);
    await this.sendNotification("textDocument/didChange", {
      textDocument: { uri: state.uri, version: state.version },
      contentChanges: [{ text }]
    });
    await this.sendNotification("textDocument/didSave", { textDocument: { uri: state.uri }, text });
  }
  async closeDocument(state) {
    this.openDocuments.delete(state.path);
    this.openByUri.delete(normalizeDocumentUri(state.uri));
    this.clearDiagnostics(state.uri);
    this.notifyWaiters(state);
    await this.sendNotification("textDocument/didClose", { textDocument: { uri: state.uri } });
  }
  notifyWaiters(state) {
    for (const waiter of [...state.waiters])
      waiter();
  }
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-apply-edit-failure.ts
var CONCURRENT_FAILURE_REASON_BY_PHASE = {
  applying: "workspace/applyEdit is already in progress for this workspace mutation",
  settled: "workspace/applyEdit was already handled for this workspace mutation"
};
function workspaceApplyEditConcurrentFailureReason(phase) {
  return CONCURRENT_FAILURE_REASON_BY_PHASE[phase];
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-edit-commit.ts
import { existsSync as existsSync7, lstatSync as lstatSync2, renameSync, rmSync as rmSync2, writeFileSync } from "fs";

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-edit-path.ts
import { existsSync as existsSync6, lstatSync, readFileSync as readFileSync4, readdirSync, realpathSync as realpathSync3 } from "fs";
import { dirname as dirname3, isAbsolute as isAbsolute2, relative as relative3, resolve as resolve5 } from "path";
import { fileURLToPath as fileURLToPath2 } from "url";

class WorkspaceEditPathError extends Error {
  path;
  detail;
  name = "WorkspaceEditPathError";
  constructor(path, detail) {
    super(`${detail}: ${path}`);
    this.path = path;
    this.detail = detail;
  }
}
function isPathInsideWorkspace(filePath, workspaceRoot) {
  const relativePath = relative3(workspaceRoot, filePath);
  return relativePath === "" || !relativePath.startsWith("..") && !isAbsolute2(relativePath);
}
function canonicalizeMissingPath(filePath) {
  let ancestor = filePath;
  while (!existsSync6(ancestor)) {
    const parent = dirname3(ancestor);
    if (parent === ancestor)
      throw new WorkspaceEditPathError(filePath, "no existing ancestor");
    ancestor = parent;
  }
  return resolve5(realpathSync3(ancestor), relative3(ancestor, filePath));
}
function canonicalWorkspaceRoot(workspaceRoot) {
  try {
    const canonical = realpathSync3(resolve5(workspaceRoot));
    if (!lstatSync(canonical).isDirectory()) {
      return { success: false, error: `workspace root is not a directory: ${workspaceRoot}` };
    }
    return {
      success: true,
      path: canonical,
      requestedPath: resolve5(workspaceRoot),
      followedSymbolicLink: existsSync6(resolve5(workspaceRoot)) && lstatSync(resolve5(workspaceRoot)).isSymbolicLink()
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { success: false, error: `workspace root ${workspaceRoot}: ${detail}` };
  }
}
function uriToCanonicalWorkspacePath(uri, workspaceRoot) {
  let requestedPath;
  try {
    const parsed = new URL(uri);
    if (parsed.protocol !== "file:" || parsed.search !== "" || parsed.hash !== "") {
      return { success: false, error: `non-file URI ${uri}` };
    }
    requestedPath = resolve5(fileURLToPath2(parsed));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { success: false, error: `non-file URI ${uri}: ${detail}` };
  }
  try {
    const canonical = existsSync6(requestedPath) ? realpathSync3(requestedPath) : canonicalizeMissingPath(requestedPath);
    if (!isPathInsideWorkspace(canonical, workspaceRoot)) {
      return { success: false, error: `${requestedPath}: outside workspace ${workspaceRoot}` };
    }
    return {
      success: true,
      path: canonical,
      requestedPath,
      followedSymbolicLink: existsSync6(requestedPath) && lstatSync(requestedPath).isSymbolicLink()
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { success: false, error: `${requestedPath}: ${detail}` };
  }
}
function snapshotPath(path, includeChildren) {
  if (!existsSync6(path))
    return { kind: "missing" };
  const stats = lstatSync(path);
  if (stats.isFile())
    return { kind: "file", content: readFileSync4(path, "utf-8") };
  if (stats.isDirectory()) {
    return includeChildren ? { kind: "directory", children: readdirSync(path).sort() } : { kind: "directory" };
  }
  throw new WorkspaceEditPathError(path, "unsupported filesystem entry");
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-edit-commit.ts
var DEFAULT_IO = {
  writeFile(path, content) {
    writeFileSync(path, content, "utf-8");
  },
  rename(oldPath, newPath) {
    renameSync(oldPath, newPath);
  },
  remove(path, recursive) {
    rmSync2(path, { recursive, force: false });
  }
};
function snapshotsEqual(expected, actual) {
  if (expected.kind !== actual.kind)
    return false;
  if (expected.kind === "file" && actual.kind === "file")
    return expected.content === actual.content;
  if (expected.kind === "directory" && actual.kind === "directory" && expected.children !== undefined) {
    return JSON.stringify(expected.children) === JSON.stringify(actual.children);
  }
  return true;
}
function liveSnapshot(path, expected) {
  return snapshotPath(path, expected.kind === "directory" && expected.children !== undefined);
}
function firstOperationIndex(plan) {
  return plan.operations[0]?.changeIndex ?? 0;
}
function failedCommit(plan, failure) {
  const { message, changeIndex, mutations = [], filesModified = [], totalEdits = 0, lateAbort = false } = failure;
  return {
    result: {
      success: false,
      filesModified,
      totalEdits,
      errors: [`change ${changeIndex}: ${message}`],
      failedChange: changeIndex,
      ...lateAbort ? { lateAbort: true } : {}
    },
    delta: mutationDelta(mutations),
    fingerprint: plan.fingerprint
  };
}
function verifySnapshots(plan) {
  for (const [path, expected] of plan.snapshots) {
    let actual;
    try {
      actual = liveSnapshot(path, expected);
    } catch (error) {
      const changeIndex = plan.firstChangeByPath.get(path) ?? firstOperationIndex(plan);
      const detail = error instanceof Error ? error.message : String(error);
      return failedCommit(plan, { message: `cannot verify snapshot for ${path}: ${detail}`, changeIndex });
    }
    if (!snapshotsEqual(expected, actual)) {
      const changeIndex = plan.firstChangeByPath.get(path) ?? firstOperationIndex(plan);
      return failedCommit(plan, { message: `workspace state changed before commit: ${path}`, changeIndex });
    }
  }
  return null;
}
function addModifiedPath(paths, path) {
  if (!paths.includes(path))
    paths.push(path);
}
function reportedPath(plan, path) {
  return plan.reportedPathByCanonical.get(path) ?? path;
}
function changedPathsForMutation(mutation) {
  return mutation.kind === "rename" ? [mutation.oldPath, mutation.newPath] : [mutation.path];
}
function mutationDelta(operations) {
  const changedPaths = new Set;
  for (const operation of operations) {
    for (const path of changedPathsForMutation(operation))
      changedPaths.add(path);
  }
  return { operations, changedPaths: [...changedPaths].sort() };
}
function resolveIo(overrides) {
  return {
    writeFile: overrides?.writeFile ?? DEFAULT_IO.writeFile,
    rename: overrides?.rename ?? DEFAULT_IO.rename,
    remove: overrides?.remove ?? DEFAULT_IO.remove
  };
}
function commitOperation(context, operation) {
  const { plan, io, accumulator } = context;
  if (operation.kind === "noop")
    return;
  if (operation.kind === "text") {
    io.writeFile(operation.path, operation.afterText);
    accumulator.mutations.push({
      kind: "text",
      path: operation.path,
      beforeText: operation.beforeText,
      afterText: operation.afterText
    });
    addModifiedPath(accumulator.filesModified, reportedPath(plan, operation.path));
    accumulator.totalEdits += operation.editCount;
    return;
  }
  if (operation.kind === "create") {
    io.writeFile(operation.path, "");
    accumulator.mutations.push({ kind: "create", path: operation.path, replaced: operation.replaced });
    addModifiedPath(accumulator.filesModified, reportedPath(plan, operation.path));
    return;
  }
  if (operation.kind === "rename") {
    if (operation.replaceDestination) {
      const targetKind = existsSync7(operation.newPath) && lstatSync2(operation.newPath).isDirectory() ? "directory" : "file";
      io.remove(operation.newPath, targetKind === "directory");
      accumulator.mutations.push({ kind: "delete", path: operation.newPath, targetKind });
      addModifiedPath(accumulator.filesModified, reportedPath(plan, operation.newPath));
    }
    io.rename(operation.oldPath, operation.newPath);
    accumulator.mutations.push({
      kind: "rename",
      oldPath: operation.oldPath,
      newPath: operation.newPath,
      sourceKind: operation.sourceKind
    });
    addModifiedPath(accumulator.filesModified, reportedPath(plan, operation.newPath));
    return;
  }
  io.remove(operation.path, operation.recursive);
  accumulator.mutations.push({
    kind: "delete",
    path: operation.path,
    targetKind: operation.targetKind
  });
  addModifiedPath(accumulator.filesModified, reportedPath(plan, operation.path));
}
function commitWorkspaceEditPlan(plan, options = {}) {
  if (options.signal?.aborted) {
    return failedCommit(plan, { message: "cancelled before commit", changeIndex: firstOperationIndex(plan) });
  }
  const stale = verifySnapshots(plan);
  if (stale)
    return stale;
  if (options.signal?.aborted) {
    return failedCommit(plan, { message: "cancelled before commit", changeIndex: firstOperationIndex(plan) });
  }
  const io = resolveIo(options.io);
  const accumulator = { mutations: [], filesModified: [], totalEdits: 0 };
  const context = { plan, io, accumulator };
  let lateAbort = false;
  for (const operation of plan.operations) {
    try {
      commitOperation(context, operation);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return failedCommit(plan, {
        message: `I/O failure during ${operation.kind}: ${detail}`,
        changeIndex: operation.changeIndex,
        mutations: accumulator.mutations,
        filesModified: accumulator.filesModified,
        totalEdits: accumulator.totalEdits,
        lateAbort: lateAbort || options.signal?.aborted === true
      });
    }
    if (options.signal?.aborted)
      lateAbort = true;
  }
  const result = {
    success: true,
    filesModified: accumulator.filesModified,
    totalEdits: accumulator.totalEdits,
    errors: [],
    ...lateAbort ? { lateAbort: true } : {}
  };
  return { result, delta: mutationDelta(accumulator.mutations), fingerprint: plan.fingerprint };
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-edit-fingerprint.ts
import { createHash } from "crypto";
function canonicalFingerprint(operations) {
  const canonical = operations.map((operation) => {
    switch (operation.kind) {
      case "text":
        return {
          kind: operation.kind,
          changeIndex: operation.changeIndex,
          path: operation.path,
          edits: operation.edits,
          version: operation.version
        };
      case "rename":
        return {
          kind: operation.kind,
          changeIndex: operation.changeIndex,
          oldPath: operation.oldPath,
          newPath: operation.newPath,
          overwrite: operation.overwrite,
          ignoreIfExists: operation.ignoreIfExists
        };
      case "create":
        return {
          kind: operation.kind,
          changeIndex: operation.changeIndex,
          path: operation.path,
          overwrite: operation.overwrite,
          ignoreIfExists: operation.ignoreIfExists
        };
      case "delete":
        return {
          kind: operation.kind,
          changeIndex: operation.changeIndex,
          path: operation.path,
          recursive: operation.recursive,
          ignoreIfNotExists: operation.ignoreIfNotExists
        };
    }
  });
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-edit-types.ts
class WorkspaceEditValidationError extends Error {
  changeIndex;
  detail;
  name = "WorkspaceEditValidationError";
  constructor(changeIndex, detail) {
    super(`change ${changeIndex}: ${detail}`);
    this.changeIndex = changeIndex;
    this.detail = detail;
  }
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-edit-parse-helpers.ts
function isRecord3(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function parsePosition(value) {
  if (!isRecord3(value) || typeof value["line"] !== "number" || typeof value["character"] !== "number") {
    return null;
  }
  return { line: value["line"], character: value["character"] };
}
function parseRange(value) {
  if (!isRecord3(value))
    return null;
  const start = parsePosition(value["start"]);
  const end = parsePosition(value["end"]);
  return start && end ? { start, end } : null;
}
function parseTextEdits(value, changeIndex) {
  if (!Array.isArray(value)) {
    throw new WorkspaceEditValidationError(changeIndex, "text edits must be an array");
  }
  const edits = [];
  for (const candidate of value) {
    if (!isRecord3(candidate) || typeof candidate["newText"] !== "string") {
      throw new WorkspaceEditValidationError(changeIndex, "text edit requires range and newText");
    }
    if ("annotationId" in candidate) {
      throw new WorkspaceEditValidationError(changeIndex, "annotated text edits are unsupported");
    }
    const range = parseRange(candidate["range"]);
    if (!range)
      throw new WorkspaceEditValidationError(changeIndex, "text edit range is malformed");
    edits.push({ range, newText: candidate["newText"] });
  }
  return edits;
}
function parseBooleanOption(options, key, changeIndex) {
  const value = options[key];
  if (value === undefined)
    return false;
  if (typeof value !== "boolean") {
    throw new WorkspaceEditValidationError(changeIndex, `${key} must be boolean`);
  }
  return value;
}
function parseOptions(value, allowed, changeIndex) {
  if (value === undefined)
    return {};
  if (!isRecord3(value))
    throw new WorkspaceEditValidationError(changeIndex, "resource options must be an object");
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key))
      throw new WorkspaceEditValidationError(changeIndex, `unsupported resource option ${key}`);
  }
  const parsed = {};
  for (const key of allowed)
    parsed[key] = parseBooleanOption(value, key, changeIndex);
  return parsed;
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-edit-resource-parser.ts
function parseResourceChange(input) {
  const kind = input.change["kind"];
  if (kind === "create" || kind === "delete") {
    parseSinglePathResource(input, kind);
    return;
  }
  if (kind !== "rename") {
    throw new WorkspaceEditValidationError(input.changeIndex, `unsupported resource operation ${String(kind)}`);
  }
  parseRename(input);
}
function parseSinglePathResource(input, kind) {
  const { change, changeIndex, workspaceRoot, target } = input;
  if (typeof change["uri"] !== "string")
    throw new WorkspaceEditValidationError(changeIndex, `${kind}.uri is required`);
  const resolvedPath = uriToCanonicalWorkspacePath(change["uri"], workspaceRoot);
  if (!resolvedPath.success) {
    target.failures.push({ changeIndex, message: resolvedPath.error });
    return;
  }
  if (kind === "create") {
    const options = parseOptions(change["options"], ["overwrite", "ignoreIfExists"], changeIndex);
    target.operations.push({
      kind,
      changeIndex,
      path: resolvedPath.path,
      reportedPath: resolvedPath.requestedPath,
      overwrite: options["overwrite"] ?? false,
      ignoreIfExists: options["ignoreIfExists"] ?? false,
      followedSymbolicLink: resolvedPath.followedSymbolicLink
    });
    return;
  }
  const options = parseOptions(change["options"], ["recursive", "ignoreIfNotExists"], changeIndex);
  target.operations.push({
    kind,
    changeIndex,
    path: resolvedPath.path,
    reportedPath: resolvedPath.requestedPath,
    recursive: options["recursive"] ?? false,
    ignoreIfNotExists: options["ignoreIfNotExists"] ?? false,
    followedSymbolicLink: resolvedPath.followedSymbolicLink
  });
}
function parseRename(input) {
  const { change, changeIndex, workspaceRoot, target } = input;
  if (typeof change["oldUri"] !== "string" || typeof change["newUri"] !== "string") {
    throw new WorkspaceEditValidationError(changeIndex, "rename requires oldUri and newUri");
  }
  const oldPath = uriToCanonicalWorkspacePath(change["oldUri"], workspaceRoot);
  const newPath = uriToCanonicalWorkspacePath(change["newUri"], workspaceRoot);
  if (!oldPath.success || !newPath.success) {
    target.failures.push({
      changeIndex,
      message: !oldPath.success ? oldPath.error : !newPath.success ? newPath.error : "invalid rename path"
    });
    return;
  }
  const options = parseOptions(change["options"], ["overwrite", "ignoreIfExists"], changeIndex);
  target.operations.push({
    kind: "rename",
    changeIndex,
    oldPath: oldPath.path,
    newPath: newPath.path,
    reportedOldPath: oldPath.requestedPath,
    reportedNewPath: newPath.requestedPath,
    overwrite: options["overwrite"] ?? false,
    ignoreIfExists: options["ignoreIfExists"] ?? false,
    followedSymbolicLink: oldPath.followedSymbolicLink || newPath.followedSymbolicLink
  });
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-edit-parser.ts
function failureResult(failures) {
  const sorted = [...failures].sort((left, right) => left.changeIndex - right.changeIndex);
  const first = sorted[0];
  return {
    success: false,
    filesModified: [],
    totalEdits: 0,
    errors: sorted.map((failure) => `change ${failure.changeIndex}: ${failure.message}`),
    ...first ? { failedChange: first.changeIndex } : {}
  };
}
function parseWorkspaceEdit(edit, workspaceRoot) {
  if (!isRecord3(edit))
    return { operations: [], failures: [{ changeIndex: 0, message: "No edit provided" }] };
  if (edit["changeAnnotations"] !== undefined) {
    return { operations: [], failures: [{ changeIndex: 0, message: "change annotations are unsupported" }] };
  }
  const hasChanges = edit["changes"] !== undefined;
  const hasDocumentChanges = edit["documentChanges"] !== undefined;
  if (hasChanges && hasDocumentChanges) {
    return {
      operations: [],
      failures: [{ changeIndex: 0, message: "changes and documentChanges cannot be combined" }]
    };
  }
  const target = { operations: [], failures: [] };
  if (hasChanges)
    return parseChanges(edit["changes"], workspaceRoot, target);
  return parseDocumentChanges(edit["documentChanges"], workspaceRoot, target);
}
function parseChanges(value, workspaceRoot, target) {
  if (!isRecord3(value))
    return { ...target, failures: [{ changeIndex: 0, message: "changes must be an object" }] };
  const entries = Object.entries(value).sort(([left], [right]) => left.localeCompare(right));
  for (const [changeIndex, [uri, rawEdits]] of entries.entries()) {
    const resolvedPath = uriToCanonicalWorkspacePath(uri, workspaceRoot);
    if (!resolvedPath.success) {
      target.failures.push({ changeIndex, message: resolvedPath.error });
      continue;
    }
    try {
      target.operations.push({
        kind: "text",
        changeIndex,
        path: resolvedPath.path,
        reportedPath: resolvedPath.requestedPath,
        edits: parseTextEdits(rawEdits, changeIndex),
        version: null
      });
    } catch (error) {
      if (error instanceof WorkspaceEditValidationError) {
        target.failures.push({ changeIndex, message: error.detail });
        continue;
      }
      throw error;
    }
  }
  return target;
}
function parseDocumentChanges(value, workspaceRoot, target) {
  if (value === undefined)
    return target;
  if (!Array.isArray(value)) {
    return { ...target, failures: [{ changeIndex: 0, message: "documentChanges must be an array" }] };
  }
  for (const [changeIndex, change] of value.entries()) {
    try {
      parseDocumentChange({ change, changeIndex, workspaceRoot, target });
    } catch (error) {
      if (error instanceof WorkspaceEditValidationError) {
        target.failures.push({ changeIndex, message: error.detail });
        continue;
      }
      throw error;
    }
  }
  return target;
}
function parseDocumentChange(input) {
  const { change, changeIndex, workspaceRoot, target } = input;
  if (!isRecord3(change))
    throw new WorkspaceEditValidationError(changeIndex, "document change must be an object");
  if ("annotationId" in change) {
    throw new WorkspaceEditValidationError(changeIndex, "annotated resource operations are unsupported");
  }
  if (typeof change["kind"] === "string") {
    parseResourceChange({ change, changeIndex, workspaceRoot, target });
    return;
  }
  const identifier = change["textDocument"];
  if (!isRecord3(identifier) || typeof identifier["uri"] !== "string") {
    throw new WorkspaceEditValidationError(changeIndex, "textDocument.uri is required");
  }
  const version = identifier["version"];
  if (version !== null && (!Number.isInteger(version) || typeof version !== "number" || version < 0)) {
    throw new WorkspaceEditValidationError(changeIndex, "document version must be null or a non-negative integer");
  }
  const resolvedPath = uriToCanonicalWorkspacePath(identifier["uri"], workspaceRoot);
  if (!resolvedPath.success) {
    target.failures.push({ changeIndex, message: resolvedPath.error });
    return;
  }
  target.operations.push({
    kind: "text",
    changeIndex,
    path: resolvedPath.path,
    reportedPath: resolvedPath.requestedPath,
    edits: parseTextEdits(change["edits"], changeIndex),
    version
  });
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-edit-simulation.ts
import { dirname as dirname4, relative as relative4, resolve as resolve6 } from "path";

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-edit-text.ts
function comparePosition(left, right) {
  return left.line === right.line ? left.character - right.character : left.line - right.line;
}
function positionsEqual(left, right) {
  return left.line === right.line && left.character === right.character;
}
function rangesEqual(left, right) {
  return positionsEqual(left.start, right.start) && positionsEqual(left.end, right.end);
}
function isEmptyRange(range) {
  return positionsEqual(range.start, range.end);
}
function formatRange(range) {
  return `${range.start.line + 1}:${range.start.character + 1}-${range.end.line + 1}:${range.end.character + 1}`;
}
function validatePosition(position, label, context) {
  const { lines, changeIndex } = context;
  if (!Number.isInteger(position.line) || !Number.isInteger(position.character)) {
    throw new WorkspaceEditValidationError(changeIndex, `${label} position must use integer line and character`);
  }
  if (position.line < 0 || position.character < 0) {
    throw new WorkspaceEditValidationError(changeIndex, `${label} position cannot be negative`);
  }
  const line = lines[position.line];
  if (line === undefined) {
    throw new WorkspaceEditValidationError(changeIndex, `${label} line ${position.line} is outside the document`);
  }
  if (position.character > line.length) {
    throw new WorkspaceEditValidationError(changeIndex, `${label} character ${position.character} is outside line ${position.line}`);
  }
}
function validateRange(range, lines, changeIndex) {
  const context = { lines, changeIndex };
  validatePosition(range.start, "start", context);
  validatePosition(range.end, "end", context);
  if (comparePosition(range.start, range.end) > 0) {
    throw new WorkspaceEditValidationError(changeIndex, `range ${formatRange(range)} ends before it starts`);
  }
}
function sortAndDeduplicate(edits) {
  const sorted = edits.map((edit, index) => ({ edit, index })).sort((left, right) => {
    const positionOrder = comparePosition(right.edit.range.start, left.edit.range.start);
    return positionOrder === 0 ? right.index - left.index : positionOrder;
  });
  const unique = [];
  for (const entry of sorted) {
    const previous = unique.at(-1);
    if (previous !== undefined && !isEmptyRange(entry.edit.range) && rangesEqual(previous.range, entry.edit.range) && previous.newText === entry.edit.newText) {
      continue;
    }
    unique.push(entry.edit);
  }
  return unique;
}
function validateNoOverlap(edits, changeIndex) {
  for (let index = 0;index < edits.length - 1; index += 1) {
    const later = edits[index];
    const earlier = edits[index + 1];
    if (later === undefined || earlier === undefined)
      continue;
    if (comparePosition(earlier.range.end, later.range.start) > 0) {
      throw new WorkspaceEditValidationError(changeIndex, `overlapping edits ${formatRange(earlier.range)} and ${formatRange(later.range)}`);
    }
  }
}
function applyNormalizedTextEdits(content, edits) {
  const lines = content.split(`
`);
  for (const edit of edits) {
    const { start, end } = edit.range;
    const startLine = lines[start.line];
    const endLine = lines[end.line];
    if (startLine === undefined || endLine === undefined)
      continue;
    const replacement = startLine.slice(0, start.character) + edit.newText + endLine.slice(end.character);
    lines.splice(start.line, end.line - start.line + 1, ...replacement.split(`
`));
  }
  return lines.join(`
`);
}
function normalizeTextEdits(content, edits, changeIndex) {
  const lines = content.split(`
`);
  for (const edit of edits) {
    validateRange(edit.range, lines, changeIndex);
  }
  const normalized = sortAndDeduplicate(edits);
  validateNoOverlap(normalized, changeIndex);
  return { edits: normalized, text: applyNormalizedTextEdits(content, normalized) };
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-edit-simulation.ts
function isSameOrDescendant2(candidate, parent) {
  const relativePath = relative4(parent, candidate);
  return relativePath === "" || !relativePath.startsWith("..") && relativePath !== "..";
}
function removeVirtualSubtree(virtual, path) {
  for (const candidate of [...virtual.keys()]) {
    if (isSameOrDescendant2(candidate, path))
      virtual.delete(candidate);
  }
  virtual.set(path, { kind: "missing" });
}
function moveVirtualSubtree(virtual, oldPath, newPath) {
  const moved = [...virtual.entries()].filter(([candidate]) => isSameOrDescendant2(candidate, oldPath));
  removeVirtualSubtree(virtual, oldPath);
  removeVirtualSubtree(virtual, newPath);
  for (const [candidate, entry] of moved) {
    const suffix = relative4(oldPath, candidate);
    virtual.set(suffix === "" ? newPath : resolve6(newPath, suffix), entry);
  }
}
function virtualDirectoryHasChildren(virtual, path) {
  for (const [candidate, entry] of virtual) {
    if (candidate !== path && entry.kind !== "missing" && isSameOrDescendant2(candidate, path))
      return true;
  }
  return false;
}
function requireVirtualParent(virtual, path, changeIndex) {
  if (virtual.get(dirname4(path))?.kind !== "directory") {
    throw new WorkspaceEditValidationError(changeIndex, `parent directory does not exist for ${path}`);
  }
}
function simulateOperations(parsed, snapshots) {
  const virtual = new Map(snapshots);
  const planned = [];
  const failures = [];
  for (const operation of parsed) {
    try {
      planned.push(simulateOperation(operation, virtual));
    } catch (error) {
      if (error instanceof WorkspaceEditValidationError) {
        failures.push({ changeIndex: operation.changeIndex, message: error.detail });
        continue;
      }
      throw error;
    }
  }
  return { operations: planned, failures };
}
function simulateOperation(operation, virtual) {
  switch (operation.kind) {
    case "text":
      return simulateText(operation, virtual);
    case "create":
      return simulateCreate(operation, virtual);
    case "rename":
      return simulateRename(operation, virtual);
    case "delete":
      return simulateDelete(operation, virtual);
  }
}
function rejectSymbolicLink(operation) {
  if (operation.followedSymbolicLink) {
    throw new WorkspaceEditValidationError(operation.changeIndex, "resource operations through symbolic links are unsupported");
  }
}
function simulateText(operation, virtual) {
  const entry = virtual.get(operation.path);
  if (entry?.kind !== "file")
    throw new WorkspaceEditValidationError(operation.changeIndex, `${operation.path} is not a file`);
  const normalized = normalizeTextEdits(entry.content, operation.edits, operation.changeIndex);
  virtual.set(operation.path, { kind: "file", content: normalized.text });
  return {
    kind: "text",
    changeIndex: operation.changeIndex,
    path: operation.path,
    beforeText: entry.content,
    afterText: normalized.text,
    editCount: normalized.edits.length,
    documentVersion: operation.version
  };
}
function simulateCreate(operation, virtual) {
  rejectSymbolicLink(operation);
  requireVirtualParent(virtual, operation.path, operation.changeIndex);
  const target = virtual.get(operation.path) ?? { kind: "missing" };
  if (target.kind !== "missing") {
    if (operation.overwrite && target.kind === "file") {
      virtual.set(operation.path, { kind: "file", content: "" });
      return { kind: "create", changeIndex: operation.changeIndex, path: operation.path, replaced: true };
    }
    if (operation.ignoreIfExists)
      return { kind: "noop", changeIndex: operation.changeIndex };
    throw new WorkspaceEditValidationError(operation.changeIndex, `create target already exists: ${operation.path}`);
  }
  virtual.set(operation.path, { kind: "file", content: "" });
  return { kind: "create", changeIndex: operation.changeIndex, path: operation.path, replaced: false };
}
function simulateRename(operation, virtual) {
  rejectSymbolicLink(operation);
  const source = virtual.get(operation.oldPath) ?? { kind: "missing" };
  if (source.kind === "missing") {
    throw new WorkspaceEditValidationError(operation.changeIndex, `rename source does not exist: ${operation.oldPath}`);
  }
  if (operation.oldPath === operation.newPath)
    return { kind: "noop", changeIndex: operation.changeIndex };
  if (isSameOrDescendant2(operation.newPath, operation.oldPath)) {
    throw new WorkspaceEditValidationError(operation.changeIndex, "cannot rename a path into its own subtree");
  }
  requireVirtualParent(virtual, operation.newPath, operation.changeIndex);
  const destination = virtual.get(operation.newPath) ?? { kind: "missing" };
  if (destination.kind !== "missing" && !operation.overwrite) {
    if (operation.ignoreIfExists)
      return { kind: "noop", changeIndex: operation.changeIndex };
    throw new WorkspaceEditValidationError(operation.changeIndex, `rename target already exists: ${operation.newPath}`);
  }
  moveVirtualSubtree(virtual, operation.oldPath, operation.newPath);
  return {
    kind: "rename",
    changeIndex: operation.changeIndex,
    oldPath: operation.oldPath,
    newPath: operation.newPath,
    sourceKind: source.kind,
    replaceDestination: destination.kind !== "missing"
  };
}
function simulateDelete(operation, virtual) {
  rejectSymbolicLink(operation);
  const target = virtual.get(operation.path) ?? { kind: "missing" };
  if (target.kind === "missing") {
    if (operation.ignoreIfNotExists)
      return { kind: "noop", changeIndex: operation.changeIndex };
    throw new WorkspaceEditValidationError(operation.changeIndex, `delete target does not exist: ${operation.path}`);
  }
  if (target.kind === "directory" && !operation.recursive && virtualDirectoryHasChildren(virtual, operation.path)) {
    throw new WorkspaceEditValidationError(operation.changeIndex, `directory is not empty: ${operation.path}`);
  }
  removeVirtualSubtree(virtual, operation.path);
  return {
    kind: "delete",
    changeIndex: operation.changeIndex,
    path: operation.path,
    targetKind: target.kind,
    recursive: operation.recursive
  };
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-edit-snapshot.ts
import { existsSync as existsSync8, lstatSync as lstatSync3, readdirSync as readdirSync2 } from "fs";
import { dirname as dirname5, resolve as resolve7 } from "path";
class WorkspaceSnapshotBuilder {
  workspaceRoot;
  snapshots = new Map;
  constructor(workspaceRoot) {
    this.workspaceRoot = workspaceRoot;
  }
  build(operations) {
    this.add(this.workspaceRoot, false);
    for (const operation of operations) {
      switch (operation.kind) {
        case "rename":
          this.add(operation.oldPath, true);
          this.add(operation.newPath, true);
          break;
        case "delete":
          this.add(operation.path, true);
          break;
        case "text":
        case "create":
          this.add(operation.path, false);
          break;
      }
    }
    return this.snapshots;
  }
  add(path, includeChildren) {
    let candidate = path;
    while (true) {
      const existing = this.snapshots.get(candidate);
      if (existing === undefined || includeChildren && existing.kind === "directory" && existing.children === undefined) {
        this.snapshots.set(candidate, snapshotPath(candidate, includeChildren && candidate === path));
      }
      if (candidate === this.workspaceRoot)
        break;
      candidate = dirname5(candidate);
    }
    if (!includeChildren || !existsSync8(path) || !lstatSync3(path).isDirectory())
      return;
    for (const child of readdirSync2(path))
      this.add(resolve7(path, child), true);
  }
}
function snapshotOperations(operations, workspaceRoot) {
  return new WorkspaceSnapshotBuilder(workspaceRoot).build(operations);
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-edit-plan.ts
class PlanPathIndex {
  firstChangeByPath = new Map;
  reportedPathByCanonical = new Map;
  build(operations) {
    for (const operation of operations) {
      switch (operation.kind) {
        case "rename":
          this.add(operation.oldPath, operation.reportedOldPath, operation.changeIndex);
          this.add(operation.newPath, operation.reportedNewPath, operation.changeIndex);
          break;
        case "text":
        case "create":
        case "delete":
          this.add(operation.path, operation.reportedPath, operation.changeIndex);
          break;
      }
    }
  }
  add(path, reportedPath, changeIndex) {
    if (!this.firstChangeByPath.has(path))
      this.firstChangeByPath.set(path, changeIndex);
    if (!this.reportedPathByCanonical.has(path))
      this.reportedPathByCanonical.set(path, reportedPath);
  }
}
function fingerprintWorkspaceEdit(edit, workspaceRoot) {
  const root = canonicalWorkspaceRoot(workspaceRoot);
  if (!root.success)
    return { success: false, result: failureResult([{ changeIndex: 0, message: root.error }]) };
  const parsed = parseWorkspaceEdit(edit, root.path);
  if (parsed.failures.length > 0)
    return { success: false, result: failureResult(parsed.failures) };
  return { success: true, fingerprint: canonicalFingerprint(parsed.operations) };
}
function planWorkspaceEdit(edit, workspaceRoot) {
  const root = canonicalWorkspaceRoot(workspaceRoot);
  if (!root.success)
    return { success: false, result: failureResult([{ changeIndex: 0, message: root.error }]) };
  const parsed = parseWorkspaceEdit(edit, root.path);
  if (parsed.failures.length > 0)
    return { success: false, result: failureResult(parsed.failures) };
  let snapshots;
  try {
    snapshots = snapshotOperations(parsed.operations, root.path);
  } catch (error) {
    return {
      success: false,
      result: failureResult([{ changeIndex: 0, message: error instanceof Error ? error.message : String(error) }])
    };
  }
  const simulated = simulateOperations(parsed.operations, snapshots);
  if (simulated.failures.length > 0)
    return { success: false, result: failureResult(simulated.failures) };
  const paths = new PlanPathIndex;
  paths.build(parsed.operations);
  const plan = {
    workspaceRoot: root.path,
    operations: simulated.operations,
    snapshots,
    firstChangeByPath: paths.firstChangeByPath,
    reportedPathByCanonical: paths.reportedPathByCanonical,
    fingerprint: canonicalFingerprint(parsed.operations)
  };
  return { success: true, plan };
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-mutation-controller.ts
function failure(message, failedChange, base) {
  return {
    success: false,
    filesModified: base?.filesModified ?? [],
    totalEdits: base?.totalEdits ?? 0,
    errors: [message],
    ...failedChange === undefined ? {} : { failedChange },
    ...base?.lateAbort ? { lateAbort: true } : {}
  };
}
function responseFor(result) {
  if (result.success)
    return { applied: true };
  return {
    applied: false,
    failureReason: result.errors[0] ?? "workspace edit failed",
    ...result.failedChange === undefined ? {} : { failedChange: result.failedChange }
  };
}
function isRecord4(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

class WorkspaceMutationController {
  workspaceRoot;
  documents;
  activeLease = null;
  nextLeaseId = 1;
  io;
  constructor(workspaceRoot, documents) {
    this.workspaceRoot = workspaceRoot;
    this.documents = documents;
  }
  setIo(io) {
    this.io = io;
  }
  acquire(signal) {
    if (this.activeLease)
      return { success: false, result: failure("workspace mutation is already in progress") };
    if (signal?.aborted)
      return { success: false, result: failure("cancelled before mutating request") };
    const lease = {
      id: this.nextLeaseId,
      phase: "idle",
      ...signal === undefined ? {} : { signal }
    };
    this.nextLeaseId += 1;
    this.activeLease = lease;
    return { success: true, lease };
  }
  release(lease) {
    if (this.activeLease?.id !== lease.id)
      return;
    this.activeLease.phase = "sealed";
    this.activeLease = null;
  }
  isBeforeCommit(lease) {
    return this.activeLease?.id === lease.id && this.activeLease.phase === "idle";
  }
  async handleApplyEdit(params) {
    const lease = this.activeLease;
    if (!lease)
      return { applied: false, failureReason: "workspace/applyEdit requires an active workspace mutation" };
    if (lease.phase !== "idle") {
      return {
        applied: false,
        failureReason: workspaceApplyEditConcurrentFailureReason(lease.phase === "applying" ? "applying" : "settled")
      };
    }
    lease.phase = "applying";
    lease.applyCompletion = new Promise((resolve) => {
      lease.resolveApply = resolve;
    });
    const edit = isRecord4(params) ? params["edit"] : undefined;
    const record = edit === undefined ? { fingerprint: null, result: failure("workspace/applyEdit params.edit is required", 0) } : await this.applyEdit(edit, lease);
    lease.serverApply = record;
    lease.phase = "settled";
    lease.resolveApply?.();
    return responseFor(record.result);
  }
  async reconcileRename(leaseToken, edit) {
    const lease = this.requireActiveLease(leaseToken);
    if (!lease)
      return { edit, apply: failure("workspace mutation lease ended before rename reconciliation") };
    if (lease.phase === "applying")
      await lease.applyCompletion;
    if (lease.serverApply)
      return this.reconcileServerApply(lease.serverApply, edit);
    lease.phase = "sealed";
    if (!edit)
      return { edit, apply: failure("No edit provided") };
    const applied = await this.applyEdit(edit, lease);
    return { edit, apply: applied.result };
  }
  reconcileServerApply(record, edit) {
    if (!edit)
      return { edit, apply: record.result };
    const fingerprint = fingerprintWorkspaceEdit(edit, this.workspaceRoot);
    if (fingerprint.success && record.fingerprint !== null && fingerprint.fingerprint === record.fingerprint) {
      return { edit, apply: record.result };
    }
    return {
      edit,
      apply: failure("rename result conflicts with server-applied workspace edit", 0, record.result)
    };
  }
  async applyEdit(edit, lease) {
    const planned = planWorkspaceEdit(edit, this.workspaceRoot);
    if (!planned.success)
      return { fingerprint: null, result: planned.result };
    const versionFailure = this.documents.validateVersions(planned.plan.operations);
    if (versionFailure) {
      return {
        fingerprint: planned.plan.fingerprint,
        result: failure(versionFailure.message, versionFailure.changeIndex)
      };
    }
    const commit = commitWorkspaceEditPlan(planned.plan, {
      ...lease.signal === undefined ? {} : { signal: lease.signal },
      ...this.io === undefined ? {} : { io: this.io }
    });
    let result = commit.result;
    if (commit.delta.operations.length > 0) {
      try {
        await this.documents.synchronize(commit.delta);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        result = failure(`document synchronization failed after filesystem commit: ${message}`, undefined, result);
      }
    }
    if (lease.signal?.aborted && !result.lateAbort)
      result = { ...result, lateAbort: true };
    return { fingerprint: planned.plan.fingerprint, result };
  }
  requireActiveLease(lease) {
    return this.activeLease?.id === lease.id ? this.activeLease : null;
  }
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/client.ts
var DIAGNOSTICS_FRESHNESS_TIMEOUT_MS = 3000;
var VERSIONLESS_PUBLISH_QUIESCENCE_MS = 250;

class LspClient extends LspClientConnection {
  diagnosticPullErrors = [];
  documents;
  workspaceMutations;
  diagnosticsFreshnessTimeoutMs;
  constructor(root, server, options = {}) {
    super(root, server, options);
    this.diagnosticsFreshnessTimeoutMs = options.diagnosticsFreshnessTimeoutMs ?? DIAGNOSTICS_FRESHNESS_TIMEOUT_MS;
    this.documents = new WorkspaceDocumentState((method, params) => this.sendNotification(method, params), (uri) => this.diagnosticsStore.delete(uri), {
      timerProvider: this.timerProvider,
      versionlessPublishQuiescenceMs: options.versionlessPublishQuiescenceMs ?? VERSIONLESS_PUBLISH_QUIESCENCE_MS
    });
    this.workspaceMutations = new WorkspaceMutationController(root, this.documents);
    this.setWorkspaceApplyEditHandler((params) => this.workspaceMutations.handleApplyEdit(params));
  }
  getDiagnosticPullErrors() {
    return this.diagnosticPullErrors;
  }
  async openFile(filePath) {
    const absPath = this.resolveWorkspacePath(filePath);
    await this.documents.openFile(absPath);
  }
  getOpenDocumentVersion(filePath) {
    return this.documents.getVersion(this.resolveWorkspacePath(filePath));
  }
  getStoredDiagnostics(uri) {
    return [...this.documents.getStoredDiagnostics(uri)];
  }
  setWorkspaceEditIo(io) {
    this.workspaceMutations.setIo(io);
  }
  handlePublishDiagnostics(params) {
    super.handlePublishDiagnostics(params);
    this.documents.recordPublishedDiagnostics(params);
  }
  async definition(filePath, line, character, signal) {
    const absPath = this.resolveWorkspacePath(filePath);
    await this.openFile(absPath);
    const options = signal === undefined ? {} : { signal };
    return this.sendRequest("textDocument/definition", {
      textDocument: { uri: pathToFileURL3(absPath).href },
      position: { line: line - 1, character }
    }, options);
  }
  async references(filePath, line, character, includeDeclaration = true, signal) {
    const absPath = this.resolveWorkspacePath(filePath);
    await this.openFile(absPath);
    const options = signal === undefined ? {} : { signal };
    return this.sendRequest("textDocument/references", {
      textDocument: { uri: pathToFileURL3(absPath).href },
      position: { line: line - 1, character },
      context: { includeDeclaration }
    }, options);
  }
  async documentSymbols(filePath, signal) {
    const absPath = this.resolveWorkspacePath(filePath);
    await this.openFile(absPath);
    const options = signal === undefined ? {} : { signal };
    return this.sendRequest("textDocument/documentSymbol", {
      textDocument: { uri: pathToFileURL3(absPath).href }
    }, options);
  }
  async formatDocument(filePath, options, signal) {
    if (!this.isDocumentFormattingSupported())
      return null;
    const absPath = this.resolveWorkspacePath(filePath);
    await this.openFile(absPath);
    const requestOptions = signal === undefined ? {} : { signal };
    const edits = await this.sendRequest("textDocument/formatting", {
      textDocument: { uri: pathToFileURL3(absPath).href },
      options
    }, requestOptions);
    return edits ?? [];
  }
  async workspaceSymbols(query, signal) {
    const options = signal === undefined ? {} : { signal };
    return this.sendRequest("workspace/symbol", { query }, options);
  }
  isUnsupportedDiagnosticPullError(error) {
    if (!(error instanceof Error))
      return false;
    const code = "code" in error && typeof error.code === "number" ? error.code : undefined;
    if (code === -32601)
      return true;
    return /unsupported|not supported|method not found|unknown request/i.test(error.message);
  }
  freshnessTimeout(absPath) {
    return {
      items: [],
      transientError: {
        kind: "freshness_timeout",
        message: `Timed out waiting for fresh diagnostics for ${absPath} within ${this.diagnosticsFreshnessTimeoutMs}ms.`
      }
    };
  }
  parseDiagnosticPullReport(value) {
    if (value.kind === "unchanged") {
      return {
        type: "unchanged",
        ...value.resultId === undefined ? {} : { resultId: value.resultId }
      };
    }
    return {
      type: "full",
      diagnostics: value.items ?? [],
      ...value.resultId === undefined ? {} : { resultId: value.resultId }
    };
  }
  async diagnostics(filePath, signal) {
    signal?.throwIfAborted();
    const absPath = this.resolveWorkspacePath(filePath);
    const uri = pathToFileURL3(absPath).href;
    await this.openFile(absPath);
    const deadlineAt = this.timerProvider.now() + this.diagnosticsFreshnessTimeoutMs;
    for (;; ) {
      signal?.throwIfAborted();
      const snapshot = this.documents.captureDiagnosticSnapshot(absPath);
      if (!snapshot)
        return this.freshnessTimeout(absPath);
      const push = this.documents.resolvePushDiagnostics(snapshot);
      if (push.status === "ready")
        return { items: [...push.diagnostics] };
      let pushFallbackOnly = !this.isDiagnosticPullSupported();
      if (!pushFallbackOnly) {
        const cached = this.documents.getPullCache(snapshot);
        try {
          const remainingMs = deadlineAt - this.timerProvider.now();
          if (remainingMs <= 0)
            return this.freshnessTimeout(absPath);
          const result = await this.sendRequest("textDocument/diagnostic", {
            textDocument: { uri },
            ...cached?.resultId === undefined ? {} : { previousResultId: cached.resultId }
          }, { timeoutMs: remainingMs, ...signal === undefined ? {} : { signal } });
          if (!this.documents.isCurrentSnapshot(snapshot))
            continue;
          const report = this.parseDiagnosticPullReport(result);
          if (report.type === "full") {
            this.documents.recordPullDiagnostics(snapshot, {
              kind: "full",
              diagnostics: report.diagnostics,
              ...report.resultId === undefined ? {} : { resultId: report.resultId }
            });
            return { items: [...report.diagnostics] };
          }
          if (cached !== null && cached.documentVersion === snapshot.version && cached.resultId === report.resultId) {
            return { items: [...cached.diagnostics] };
          }
        } catch (error) {
          if (this.isUnsupportedDiagnosticPullError(error)) {
            this.setDiagnosticPullSupported(false);
            continue;
          } else if (error instanceof LspRequestTimeoutError) {
            pushFallbackOnly = true;
          } else {
            this.diagnosticPullErrors.push(error instanceof Error ? error : new Error(String(error)));
            throw error;
          }
        }
      }
      if (!pushFallbackOnly)
        continue;
      const remainingMs = deadlineAt - this.timerProvider.now();
      if (remainingMs <= 0) {
        if (!this.isDiagnosticPullSupported() && snapshot.publishGeneration === 0) {
          const cached = this.documents.getPullCache(snapshot);
          return { items: cached === null ? [] : [...cached.diagnostics] };
        }
        return this.freshnessTimeout(absPath);
      }
      const waitMs = push.status === "wait" ? Math.min(push.waitMs, remainingMs) : remainingMs;
      await waitForDiagnosticsActivity(this.documents.waitForDiagnosticsActivity(snapshot, waitMs), signal);
    }
  }
  async prepareRename(filePath, line, character, signal) {
    const absPath = this.resolveWorkspacePath(filePath);
    await this.openFile(absPath);
    const options = signal === undefined ? {} : { signal };
    return this.sendRequest("textDocument/prepareRename", {
      textDocument: { uri: pathToFileURL3(absPath).href },
      position: { line: line - 1, character }
    }, options);
  }
  async rename(filePath, line, character, newName, signal) {
    const absPath = this.resolveWorkspacePath(filePath);
    await this.openFile(absPath);
    const acquired = this.workspaceMutations.acquire(signal);
    if (!acquired.success)
      return { edit: null, apply: acquired.result };
    const preCommitSignal = createPreCommitAbortSignal(signal, () => this.workspaceMutations.isBeforeCommit(acquired.lease));
    try {
      const renameParams = {
        textDocument: { uri: pathToFileURL3(absPath).href },
        position: { line: line - 1, character },
        newName
      };
      const edit = preCommitSignal === undefined ? await this.sendRequest("textDocument/rename", renameParams) : await this.sendRequest("textDocument/rename", renameParams, {
        signal: preCommitSignal.signal
      });
      return await this.workspaceMutations.reconcileRename(acquired.lease, edit);
    } finally {
      preCommitSignal?.dispose();
      this.workspaceMutations.release(acquired.lease);
    }
  }
  resolveWorkspacePath(filePath) {
    return resolve8(this.root, filePath);
  }
}
function waitForDiagnosticsActivity(wait, signal) {
  if (!signal)
    return wait;
  if (signal.aborted)
    return Promise.reject(abortError2(signal));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(abortError2(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    wait.then(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, (error) => {
      signal.removeEventListener("abort", onAbort);
      reject(error);
    });
  });
}
function createPreCommitAbortSignal(source, isBeforeCommit) {
  if (!source)
    return;
  const controller = new AbortController;
  const onAbort = () => {
    if (isBeforeCommit() && !controller.signal.aborted)
      controller.abort(preCommitAbortReason(source));
  };
  if (source.aborted)
    onAbort();
  else
    source.addEventListener("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    dispose: () => source.removeEventListener("abort", onAbort)
  };
}
function preCommitAbortReason(source) {
  const reason = source.reason;
  if (reason instanceof Error && reason.name !== "AbortError")
    return reason;
  return new Error("LSP request cancelled before workspace edit commit");
}
function abortError2(signal) {
  const reason = signal.reason;
  if (reason instanceof Error)
    return reason;
  const error = new Error(typeof reason === "string" ? reason : "operation cancelled");
  error.name = "AbortError";
  return error;
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/client-key.ts
function lspClientKey(root, server) {
  return JSON.stringify([root, server.id, server.command]);
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/client-startup.ts
class ClientStartups {
  now;
  discard;
  constructor(now, discard) {
    this.now = now;
    this.discard = discard;
  }
  begin(request) {
    const { client } = request;
    const startedAt = this.now();
    const initPromise = (async () => {
      await client.start();
      await client.initialize();
    })();
    const managed = {
      ...request,
      refCount: 0,
      pendingWaiters: 0,
      lastUsedAt: startedAt,
      initPromise,
      isInitializing: true,
      initializingSince: startedAt
    };
    initPromise.then(() => {
      managed.isInitializing = false;
      managed.initializingSince = null;
      managed.initPromise = null;
      managed.lastUsedAt = this.now();
    }, () => this.discard(managed));
    return managed;
  }
  async wait(managed, initPromise, signal) {
    managed.pendingWaiters++;
    try {
      await awaitWithSignal(initPromise, signal);
    } catch (error) {
      this.detach(managed);
      throw error;
    }
  }
  detach(managed) {
    managed.pendingWaiters--;
    if (managed.pendingWaiters === 0 && managed.refCount === 0 && managed.heldByWaiters)
      this.discard(managed);
  }
}
function awaitWithSignal(promise, signal) {
  if (!signal)
    return promise;
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled)
        return;
      settled = true;
      reject(new DOMException("Aborted", "AbortError"));
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then((value) => {
      if (settled)
        return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      resolve(value);
    }, (err) => {
      if (settled)
        return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      reject(err);
    });
  });
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/process-signal-cleanup.ts
function installProcessSignalCleanup(cleanup) {
  const signals = process.platform === "win32" ? ["SIGINT", "SIGTERM", "SIGBREAK"] : ["SIGINT", "SIGTERM"];
  const handler = () => {
    cleanup().catch((error) => {
      reportBestEffortCleanupError("signal cleanup", error);
    });
  };
  for (const signal of signals) {
    process.on(signal, handler);
  }
  return () => {
    for (const signal of signals) {
      process.removeListener(signal, handler);
    }
  };
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/manager.ts
async function stopClientBestEffort(client) {
  try {
    await client.stop();
  } catch (error) {
    reportBestEffortCleanupError("client stop", error);
  }
}

class LspManager {
  clients = new Map;
  pendingStops = new Map;
  respawnBudgets = new Map;
  stopReaper;
  signalDisposer = null;
  disposed = false;
  idleTimeoutMs;
  initTimeoutMs;
  maxResidentClients;
  clientFactory;
  now;
  startups;
  constructor(options = {}) {
    this.idleTimeoutMs = options.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
    this.initTimeoutMs = options.initTimeoutMs ?? INIT_TIMEOUT_MS;
    this.maxResidentClients = options.maxResidentClients ?? MAX_RESIDENT_CLIENTS;
    this.clientFactory = options.clientFactory ?? ((root, server) => new LspClient(root, server));
    this.now = options.now ?? (() => Date.now());
    this.startups = new ClientStartups(this.now, (managed) => this.discard(managed));
    const reaperIntervalMs = options.reaperIntervalMs ?? REAPER_INTERVAL_MS;
    this.stopReaper = repeatEvery(options.timers ?? realTimerProvider, reaperIntervalMs, () => this.reapStale());
    this.signalDisposer = installProcessSignalCleanup(() => this.stopAll());
  }
  tombstoneStop(key, client) {
    const stop = stopClientBestEffort(client);
    this.pendingStops.set(key, stop);
    stop.finally(() => {
      if (this.pendingStops.get(key) === stop) {
        this.pendingStops.delete(key);
      }
    });
    return stop;
  }
  recordDeadGeneration(key) {
    let budget = this.respawnBudgets.get(key);
    if (budget === undefined) {
      budget = { deadGenerations: 0, exhaustedAt: null };
      this.respawnBudgets.set(key, budget);
    }
    budget.deadGenerations += 1;
  }
  markHealthyGeneration(key) {
    this.respawnBudgets.delete(key);
  }
  ensureRespawnAllowed(key, root, serverId) {
    const budget = this.respawnBudgets.get(key);
    if (budget === undefined || budget.deadGenerations < CLIENT_RESPAWN_RETRY_LIMIT)
      return;
    if (budget.exhaustedAt === null) {
      budget.exhaustedAt = this.now();
      throw new LspClientRespawnBudgetExceededError(serverId, root, CLIENT_RESPAWN_RETRY_LIMIT);
    }
    if (this.now() - budget.exhaustedAt < CLIENT_RESPAWN_COOLDOWN_MS) {
      throw new LspClientRespawnBudgetExceededError(serverId, root, CLIENT_RESPAWN_RETRY_LIMIT);
    }
    budget.deadGenerations = 0;
    budget.exhaustedAt = null;
  }
  startupExpired(managed, t) {
    return managed.isInitializing && managed.initializingSince !== null && t - managed.initializingSince > this.initTimeoutMs;
  }
  reapStale() {
    const t = this.now();
    for (const managed of [...this.clients.values()]) {
      const idle = !managed.isInitializing && managed.refCount === 0 && managed.pendingWaiters === 0 && t - managed.lastUsedAt > this.idleTimeoutMs;
      if (idle || this.startupExpired(managed, t))
        this.discard(managed);
    }
  }
  evictForAdmission() {
    while (this.clients.size >= this.maxResidentClients) {
      const victim = this.leastRecentlyUsedIdleClient();
      if (!victim)
        return;
      this.discard(victim);
    }
  }
  leastRecentlyUsedIdleClient() {
    let candidate = null;
    for (const managed of this.clients.values()) {
      if (managed.refCount > 0 || managed.pendingWaiters > 0 || managed.isInitializing)
        continue;
      if (candidate === null || managed.lastUsedAt < candidate.lastUsedAt)
        candidate = managed;
    }
    return candidate;
  }
  discard(managed) {
    if (this.clients.get(managed.key) !== managed)
      return;
    this.clients.delete(managed.key);
    this.tombstoneStop(managed.key, managed.client);
  }
  async getClient(root, server, signal) {
    const key = lspClientKey(root, server);
    for (;; ) {
      if (this.disposed) {
        throw new Error("LspManager has been disposed");
      }
      signal?.throwIfAborted();
      const pendingStop = this.pendingStops.get(key);
      if (pendingStop !== undefined) {
        await awaitWithSignal(pendingStop, signal);
        continue;
      }
      let managed = this.clients.get(key);
      if (managed !== undefined && this.startupExpired(managed, this.now())) {
        this.discard(managed);
        continue;
      }
      if (managed === undefined) {
        this.evictForAdmission();
        this.ensureRespawnAllowed(key, root, server.id);
        managed = this.startClient(key, root, server, true);
      }
      const { initPromise } = managed;
      if (initPromise !== null) {
        await this.startups.wait(managed, initPromise, signal);
        if (signal?.aborted) {
          this.startups.detach(managed);
          signal.throwIfAborted();
        }
        managed.pendingWaiters--;
      }
      if (this.clients.get(key) !== managed)
        continue;
      if (!managed.client.isAlive()) {
        this.recordDeadGeneration(key);
        this.discard(managed);
        continue;
      }
      this.markHealthyGeneration(key);
      managed.refCount++;
      managed.lastUsedAt = this.now();
      return managed.client;
    }
  }
  startClient(key, root, server, heldByWaiters) {
    const client = this.clientFactory(root, server);
    const managed = this.startups.begin({ key, root, serverId: server.id, client, heldByWaiters });
    this.clients.set(key, managed);
    return managed;
  }
  releaseClient(root, server, client) {
    const managed = this.clients.get(lspClientKey(root, server));
    if (client !== undefined && managed?.client !== client)
      return;
    if (managed && managed.refCount > 0) {
      managed.refCount--;
      managed.lastUsedAt = this.now();
    }
  }
  invalidateClient(root, server, client) {
    const managed = this.clients.get(lspClientKey(root, server));
    if (!managed)
      return;
    if (client && managed.client !== client)
      return;
    this.discard(managed);
  }
  warmupClient(root, server) {
    if (this.disposed)
      return;
    const key = lspClientKey(root, server);
    if (this.clients.has(key) || this.pendingStops.has(key))
      return;
    this.evictForAdmission();
    try {
      this.ensureRespawnAllowed(key, root, server.id);
    } catch {
      return;
    }
    this.startClient(key, root, server, false);
  }
  isServerInitializing(root, server) {
    const managed = this.clients.get(lspClientKey(root, server));
    return managed?.isInitializing ?? false;
  }
  getSnapshot() {
    const snapshots = [];
    for (const managed of this.clients.values()) {
      snapshots.push({
        root: managed.root,
        serverId: managed.serverId,
        refCount: managed.refCount,
        pendingWaiters: managed.pendingWaiters,
        lastUsedAt: managed.lastUsedAt,
        isInitializing: managed.isInitializing,
        alive: managed.client.isAlive(),
        command: managed.client.command()
      });
    }
    return snapshots;
  }
  hasClient(root, server) {
    return this.clients.has(lspClientKey(root, server));
  }
  clientCount() {
    return this.clients.size;
  }
  async stopAll() {
    this.disposed = true;
    this.stopReaper();
    if (this.signalDisposer) {
      this.signalDisposer();
      this.signalDisposer = null;
    }
    const stopPromises = [];
    for (const managed of this.clients.values()) {
      stopPromises.push(stopClientBestEffort(managed.client));
    }
    const tombstonedStops = [...this.pendingStops.values()];
    this.clients.clear();
    this.respawnBudgets.clear();
    await Promise.allSettled([...stopPromises, ...tombstonedStops]);
    this.pendingStops.clear();
  }
}
var _defaultInstance = null;
function getLspManager() {
  if (!_defaultInstance) {
    _defaultInstance = new LspManager;
  }
  return _defaultInstance;
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/outside-context-workspace.ts
import { existsSync as existsSync9, realpathSync as realpathSync4 } from "fs";
import { dirname as dirname6, join as join4 } from "path";

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/workspace-markers.ts
var GIT_WORKSPACE_MARKER = ".git";
var PROJECT_WORKSPACE_MARKERS = [
  "package.json",
  "pyproject.toml",
  "Cargo.toml",
  "go.mod",
  "pom.xml",
  "build.gradle"
];
var WORKSPACE_MARKERS = [GIT_WORKSPACE_MARKER, ...PROJECT_WORKSPACE_MARKERS];

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/outside-context-workspace.ts
function findWorkspaceRootOutsideContext(directory) {
  const marked = nearestMarkedAncestor(directory);
  if (marked !== undefined)
    return marked;
  return realpathSync4(nearestExistingAncestor(directory));
}
function nearestMarkedAncestor(directory) {
  let current = directory;
  for (;; ) {
    if (existsSync9(current) && WORKSPACE_MARKERS.some((marker) => existsSync9(join4(current, marker)))) {
      return realpathSync4(current);
    }
    const parent = dirname6(current);
    if (parent === current)
      return;
    current = parent;
  }
}
function nearestExistingAncestor(directory) {
  let current = directory;
  while (!existsSync9(current)) {
    const parent = dirname6(current);
    if (parent === current)
      return current;
    current = parent;
  }
  return current;
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/server-definitions.ts
var LSP_INSTALL_HINTS = {
  typescript: "npm install -g typescript-language-server typescript",
  deno: "Install Deno from https://deno.land",
  vue: "npm install -g @vue/language-server",
  eslint: "npm install -g vscode-langservers-extracted",
  oxlint: "npm install -g oxlint",
  biome: "npm install -g @biomejs/biome",
  gopls: "go install golang.org/x/tools/gopls@latest",
  "ruby-lsp": "gem install ruby-lsp",
  basedpyright: "pip install basedpyright",
  pyright: "pip install pyright",
  ty: "pip install ty",
  ruff: "pip install ruff",
  "elixir-ls": "See https://github.com/elixir-lsp/elixir-ls",
  zls: "See https://github.com/zigtools/zls",
  csharp: "dotnet tool install -g csharp-ls",
  fsharp: "dotnet tool install -g fsautocomplete",
  "sourcekit-lsp": "Included with Xcode or Swift toolchain",
  rust: "Install rust-analyzer and ensure it is in PATH. If using rustup: rustup component add rust-analyzer. " + "If rust-analyzer exits while loading rust-src: rustup component remove rust-src && rustup component add rust-src.",
  clangd: "See https://clangd.llvm.org/installation",
  svelte: "npm install -g svelte-language-server",
  astro: "npm install -g @astrojs/language-server",
  "bash-ls": "npm install -g bash-language-server",
  jdtls: "See https://github.com/eclipse-jdtls/eclipse.jdt.ls",
  "yaml-ls": "npm install -g yaml-language-server",
  "lua-ls": "See https://github.com/LuaLS/lua-language-server",
  php: "npm install -g intelephense",
  dart: "Included with Dart SDK",
  "terraform-ls": "See https://github.com/hashicorp/terraform-ls",
  terraform: "See https://github.com/hashicorp/terraform-ls",
  prisma: "npm install -g prisma",
  "ocaml-lsp": "opam install ocaml-lsp-server",
  texlab: "See https://github.com/latex-lsp/texlab",
  dockerfile: "npm install -g dockerfile-language-server-nodejs",
  gleam: "See https://gleam.run/getting-started/installing/",
  "clojure-lsp": "See https://clojure-lsp.io/installation/",
  nixd: "nix profile install nixpkgs#nixd",
  tinymist: "See https://github.com/Myriad-Dreamin/tinymist",
  "haskell-language-server": "ghcup install hls",
  bash: "npm install -g bash-language-server",
  "kotlin-ls": "See https://github.com/Kotlin/kotlin-lsp",
  julials: `julia -e 'using Pkg; Pkg.add("LanguageServer")'`,
  razor: "Razor runs through the Roslyn language server (cohosting). " + "Install: dotnet tool install -g roslyn-language-server --prerelease (requires v5.8.0+). See https://github.com/dotnet/razor"
};
var LSP_LOCAL_INSTALL_HINTS = {
  typescript: "bun add -d typescript-language-server typescript",
  vue: "bun add -d @vue/language-server",
  eslint: "bun add -d vscode-langservers-extracted",
  oxlint: "bun add -d oxlint",
  biome: "bun add -d @biomejs/biome",
  svelte: "bun add -d svelte-language-server",
  astro: "bun add -d @astrojs/language-server",
  bash: "bun add -d bash-language-server",
  "bash-ls": "bun add -d bash-language-server",
  "yaml-ls": "bun add -d yaml-language-server",
  php: "bun add -d intelephense",
  prisma: "bun add -d prisma",
  dockerfile: "bun add -d dockerfile-language-server-nodejs",
  pyright: "uv add --dev pyright",
  basedpyright: "uv add --dev basedpyright",
  ruff: "uv add --dev ruff",
  ty: "uv add --dev ty",
  "ruby-lsp": "bundle add ruby-lsp --group development"
};
var TYPESCRIPT_SERVER_INITIALIZATION = {
  tsserver: { useSyntaxServer: "never" },
  disableAutomaticTypingAcquisition: true
};
var BUILTIN_SERVERS = {
  typescript: {
    command: ["typescript-language-server", "--stdio"],
    extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"],
    initialization: TYPESCRIPT_SERVER_INITIALIZATION
  },
  deno: { command: ["deno", "lsp"], extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs"] },
  vue: { command: ["vue-language-server", "--stdio"], extensions: [".vue"] },
  eslint: {
    command: ["vscode-eslint-language-server", "--stdio"],
    extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".vue"]
  },
  oxlint: {
    command: ["oxlint", "--lsp"],
    extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".astro", ".svelte"]
  },
  biome: {
    command: ["biome", "lsp-proxy", "--stdio"],
    extensions: [
      ".ts",
      ".tsx",
      ".js",
      ".jsx",
      ".mjs",
      ".cjs",
      ".mts",
      ".cts",
      ".json",
      ".jsonc",
      ".vue",
      ".astro",
      ".svelte",
      ".css",
      ".graphql",
      ".gql",
      ".html"
    ]
  },
  gopls: { command: ["gopls"], extensions: [".go"] },
  "ruby-lsp": {
    command: ["rubocop", "--lsp"],
    extensions: [".rb", ".rake", ".gemspec", ".ru"]
  },
  basedpyright: {
    command: ["basedpyright-langserver", "--stdio"],
    extensions: [".py", ".pyi"]
  },
  pyright: { command: ["pyright-langserver", "--stdio"], extensions: [".py", ".pyi"] },
  ty: { command: ["ty", "server"], extensions: [".py", ".pyi"] },
  ruff: { command: ["ruff", "server"], extensions: [".py", ".pyi"] },
  "elixir-ls": { command: ["elixir-ls"], extensions: [".ex", ".exs"] },
  zls: { command: ["zls"], extensions: [".zig", ".zon"] },
  csharp: { command: ["csharp-ls"], extensions: [".cs"] },
  fsharp: { command: ["fsautocomplete"], extensions: [".fs", ".fsi", ".fsx", ".fsscript"] },
  "sourcekit-lsp": { command: ["sourcekit-lsp"], extensions: [".swift", ".m", ".mm"] },
  rust: { command: ["rust-analyzer"], extensions: [".rs"] },
  clangd: {
    command: ["clangd", "--background-index", "--clang-tidy"],
    extensions: [".c", ".cpp", ".cc", ".cxx", ".c++", ".h", ".hpp", ".hh", ".hxx", ".h++"]
  },
  svelte: { command: ["svelteserver", "--stdio"], extensions: [".svelte"] },
  astro: { command: ["astro-ls", "--stdio"], extensions: [".astro"] },
  bash: {
    command: ["bash-language-server", "start"],
    extensions: [".sh", ".bash", ".zsh", ".ksh"]
  },
  "bash-ls": {
    command: ["bash-language-server", "start"],
    extensions: [".sh", ".bash", ".zsh", ".ksh"]
  },
  jdtls: { command: ["jdtls"], extensions: [".java"] },
  "yaml-ls": { command: ["yaml-language-server", "--stdio"], extensions: [".yaml", ".yml"] },
  "lua-ls": { command: ["lua-language-server"], extensions: [".lua"] },
  php: { command: ["intelephense", "--stdio"], extensions: [".php"] },
  dart: { command: ["dart", "language-server", "--lsp"], extensions: [".dart"] },
  terraform: { command: ["terraform-ls", "serve"], extensions: [".tf", ".tfvars"] },
  "terraform-ls": { command: ["terraform-ls", "serve"], extensions: [".tf", ".tfvars"] },
  prisma: { command: ["prisma", "language-server"], extensions: [".prisma"] },
  "ocaml-lsp": { command: ["ocamllsp"], extensions: [".ml", ".mli"] },
  texlab: { command: ["texlab"], extensions: [".tex", ".bib"] },
  dockerfile: { command: ["docker-langserver", "--stdio"], extensions: [".dockerfile"] },
  gleam: { command: ["gleam", "lsp"], extensions: [".gleam"] },
  "clojure-lsp": {
    command: ["clojure-lsp", "listen"],
    extensions: [".clj", ".cljs", ".cljc", ".edn"]
  },
  nixd: { command: ["nixd"], extensions: [".nix"] },
  tinymist: { command: ["tinymist"], extensions: [".typ", ".typc"] },
  "haskell-language-server": {
    command: ["haskell-language-server-wrapper", "--lsp"],
    extensions: [".hs", ".lhs"]
  },
  "kotlin-ls": { command: ["kotlin-lsp", "--stdio"], extensions: [".kt", ".kts"] },
  julials: {
    command: ["julia", "--startup-file=no", "--history-file=no", "-e", "using LanguageServer; runserver()"],
    extensions: [".jl"]
  },
  razor: {
    command: ["roslyn-language-server", "--stdio"],
    extensions: [".razor", ".cshtml"]
  }
};

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/server-install-state.ts
import { existsSync as existsSync10, mkdirSync, readFileSync as readFileSync5, renameSync as renameSync2, writeFileSync as writeFileSync2 } from "fs";
import { dirname as dirname7 } from "path";
function getInstallDecisionsPath() {
  return lspRequestContext().installDecisionsPath;
}
function loadInstallDecisions() {
  const path = getInstallDecisionsPath();
  if (!existsSync10(path))
    return {};
  try {
    const parsed = JSON.parse(readFileSync5(path, "utf8"));
    return isInstallDecisions(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
function loadInstallDecision(serverId) {
  return loadInstallDecisions()[serverId];
}
function recordInstallDecision(serverId, decision, decidedAt = new Date().toISOString()) {
  const decisions = loadInstallDecisions();
  decisions[serverId] = { decision, decidedAt };
  writeInstallDecisions(decisions);
}
function isInstallDecision(value) {
  return value === "declined" || value === "allowed";
}
function writeInstallDecisions(decisions) {
  const path = getInstallDecisionsPath();
  mkdirSync(dirname7(path), { recursive: true });
  const tmpPath = `${path}.tmp`;
  writeFileSync2(tmpPath, `${JSON.stringify(decisions, null, 2)}
`, "utf8");
  renameSync2(tmpPath, path);
}
function isInstallDecisions(value) {
  return isRecord5(value) && Object.values(value).every(isInstallDecisionRecord);
}
function isInstallDecisionRecord(value) {
  if (!isRecord5(value))
    return false;
  return isInstallDecision(value["decision"]) && typeof value["decidedAt"] === "string";
}
function isRecord5(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/config-loader.ts
import { existsSync as existsSync11, readFileSync as readFileSync6 } from "fs";
function getProjectConfigPaths() {
  return lspRequestContext().projectConfigPaths;
}
function getUserConfigPath() {
  return lspRequestContext().userConfigPath;
}
function loadJsonFile(path) {
  if (!existsSync11(path))
    return null;
  try {
    const parsed = JSON.parse(readFileSync6(path, "utf-8"));
    return isConfigJson(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function loadAllConfigs() {
  const configs = new Map;
  const project = loadFirstJsonFile(getProjectConfigPaths());
  if (project)
    configs.set("project", project);
  const user = loadJsonFile(getUserConfigPath());
  if (user)
    configs.set("user", user);
  return configs;
}
function loadFirstJsonFile(paths) {
  for (const path of paths) {
    const config = loadJsonFile(path);
    if (config)
      return config;
  }
  return null;
}
function getMergedServers() {
  const configs = loadAllConfigs();
  const servers = [];
  const disabled = new Set;
  const seen = new Set;
  const sources = ["project", "user"];
  for (const source of sources) {
    const config = configs.get(source);
    if (!config?.lsp)
      continue;
    for (const [id, rawEntry] of Object.entries(config.lsp)) {
      const entry = parseLspEntry(rawEntry);
      if (!entry)
        continue;
      if (entry.disabled) {
        disabled.add(id);
        continue;
      }
      if (seen.has(id))
        continue;
      const server = createServerFromEntry(id, entry, source);
      if (!server)
        continue;
      servers.push(server);
      seen.add(id);
    }
  }
  for (const [id, config] of Object.entries(BUILTIN_SERVERS)) {
    if (disabled.has(id) || seen.has(id))
      continue;
    servers.push({
      id,
      command: config.command,
      extensions: config.extensions,
      priority: -100,
      source: "builtin",
      inheritsBuiltinCommand: true,
      ...config.initialization === undefined ? {} : { initialization: config.initialization }
    });
  }
  return servers.sort((a, b) => {
    if (a.source !== b.source) {
      const order = {
        project: 0,
        user: 1,
        builtin: 2
      };
      return order[a.source] - order[b.source];
    }
    return b.priority - a.priority;
  });
}
function createServerFromEntry(id, entry, source) {
  const builtin = BUILTIN_SERVERS[id];
  if (source === "project") {
    if (!builtin)
      return null;
    const server = createServer({
      id,
      command: builtin.command,
      extensions: entry.extensions ?? builtin.extensions,
      priority: entry.priority ?? 0,
      source,
      inheritsBuiltinCommand: true
    });
    if (entry.initialization !== undefined)
      server.configuredInitialization = entry.initialization;
    const initialization = mergeInitialization(builtin.initialization, entry.initialization);
    if (initialization !== undefined) {
      server.initialization = initialization;
    }
    return server;
  }
  if (entry.command && entry.extensions) {
    const server = createServer({
      id,
      command: entry.command,
      extensions: entry.extensions,
      priority: entry.priority ?? 0,
      source,
      inheritsBuiltinCommand: false
    });
    applyOptionalServerFields(server, entry);
    return server;
  }
  if (!builtin)
    return null;
  const server = createServer({
    id,
    command: entry.command ?? builtin.command,
    extensions: entry.extensions ?? builtin.extensions,
    priority: entry.priority ?? 0,
    source,
    inheritsBuiltinCommand: entry.command === undefined
  });
  applyOptionalServerFields(server, entry);
  const builtinInitialization = entry.command === undefined ? builtin.initialization : undefined;
  const initialization = mergeInitialization(builtinInitialization, entry.initialization);
  if (initialization !== undefined) {
    server.initialization = initialization;
  }
  return server;
}
function mergeInitialization(builtin, entry) {
  if (builtin === undefined)
    return entry;
  if (entry === undefined)
    return builtin;
  return { ...builtin, ...entry };
}
function createServer(input) {
  const server = {
    id: input.id,
    command: input.command,
    extensions: input.extensions,
    priority: input.priority,
    source: input.source,
    inheritsBuiltinCommand: input.inheritsBuiltinCommand
  };
  if (input.env !== undefined) {
    server.env = input.env;
  }
  if (input.initialization !== undefined) {
    server.initialization = input.initialization;
  }
  return server;
}
function applyOptionalServerFields(server, entry) {
  if (entry.env !== undefined) {
    server.env = entry.env;
  }
  if (entry.initialization !== undefined) {
    server.initialization = entry.initialization;
    server.configuredInitialization = entry.initialization;
  }
}
function isConfigJson(value) {
  if (!isRecord6(value))
    return false;
  const lsp = value["lsp"];
  return lsp === undefined || isRecord6(lsp);
}
function parseLspEntry(value) {
  return isLspEntry(value) ? value : null;
}
function isLspEntry(value) {
  if (!isRecord6(value))
    return false;
  const disabled = value["disabled"];
  const command = value["command"];
  const extensions = value["extensions"];
  const priority = value["priority"];
  const env = value["env"];
  const initialization = value["initialization"];
  return (disabled === undefined || typeof disabled === "boolean") && (command === undefined || isStringArray(command)) && (extensions === undefined || isStringArray(extensions)) && (priority === undefined || typeof priority === "number") && (env === undefined || isStringRecord(env)) && (initialization === undefined || isRecord6(initialization));
}
function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}
function isStringRecord(value) {
  return isRecord6(value) && Object.values(value).every((item) => typeof item === "string");
}
function isRecord6(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function getDisabledServerIds() {
  const configs = loadAllConfigs();
  const disabled = new Set;
  for (const config of configs.values()) {
    if (!config.lsp)
      continue;
    for (const [id, rawEntry] of Object.entries(config.lsp)) {
      const entry = parseLspEntry(rawEntry);
      if (!entry)
        continue;
      if (entry.disabled)
        disabled.add(id);
    }
  }
  return disabled;
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/host-js-runtime.ts
import { closeSync, openSync, readSync, realpathSync as realpathSync5 } from "fs";
var HOST_RUNTIME_SERVER_IDS = new Set(["typescript"]);
var JS_ENTRY = /\.[cm]?js$/;
var NODE_SHEBANG = /^#![^\n]*\bnode\b/;
function currentHostJsRuntime() {
  return { bunExecPath: process.versions["bun"] === undefined ? undefined : process.execPath };
}
function withHostJsRuntime(serverId, command, host = currentHostJsRuntime()) {
  if (host.bunExecPath === undefined || !HOST_RUNTIME_SERVER_IDS.has(serverId))
    return command;
  const [binary, ...args] = command;
  if (binary === undefined)
    return command;
  const script = nodeScriptPath(binary);
  return script === undefined ? command : [host.bunExecPath, script, ...args];
}
function nodeScriptPath(binary) {
  let real;
  try {
    real = realpathSync5(binary);
  } catch {
    return;
  }
  if (JS_ENTRY.test(real))
    return real;
  try {
    return NODE_SHEBANG.test(readHead(real)) ? real : undefined;
  } catch {
    return;
  }
}
function readHead(path) {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(128);
    const bytes = readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.toString("utf8", 0, bytes);
  } finally {
    closeSync(fd);
  }
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/native-typescript.ts
import { existsSync as existsSync13, realpathSync as realpathSync6, statSync as statSync3 } from "fs";
import { dirname as dirname9, join as join6, resolve as resolve10 } from "path";

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/server-installation.ts
import { existsSync as existsSync12 } from "fs";
import { delimiter as delimiter3, dirname as dirname8, isAbsolute as isAbsolute3, join as join5, resolve as resolve9 } from "path";
var NODE_PROJECT_MARKERS = [
  "package.json",
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml"
];
var NODE_LOCAL_BIN_DIR = join5("node_modules", ".bin");
var LOCAL_BIN_RULES = [
  { markers: NODE_PROJECT_MARKERS, binDirs: [NODE_LOCAL_BIN_DIR] },
  {
    markers: [
      "pyproject.toml",
      "ty.toml",
      "requirements.txt",
      "setup.py",
      "setup.cfg",
      "Pipfile",
      "pyrightconfig.json",
      "ruff.toml",
      ".ruff.toml"
    ],
    binDirs: [
      join5(".venv", "bin"),
      join5(".venv", "Scripts"),
      join5("venv", "bin"),
      join5("venv", "Scripts"),
      join5(".env", "bin"),
      join5(".env", "Scripts")
    ]
  },
  {
    markers: ["Gemfile", "Gemfile.lock"],
    binDirs: [join5("vendor", "bundle", "bin"), "bin"]
  },
  {
    markers: ["go.mod", "go.sum", "go.work"],
    binDirs: ["bin"]
  }
];
var resolutionCache = new Map;
var probeCount = 0;
function probe(path) {
  probeCount += 1;
  return existsSync12(path);
}
function executableSuffixes(platform, pathExt) {
  if (platform !== "win32")
    return [""];
  const configured = pathExt ?? process.env["PATHEXT"] ?? "";
  const systemExts = configured.split(";").filter((entry) => entry.length > 0).map((entry) => entry.toLowerCase());
  return [...new Set(["", ...systemExts, ".exe", ".cmd", ".bat", ".ps1"])];
}
function probeWithSuffixes(directory, command, suffixes) {
  for (const suffix of suffixes) {
    const candidate = join5(directory, command + suffix);
    if (probe(candidate))
      return candidate;
  }
  return null;
}
function resolveLocal(command, workingDirectory, suffixes, stopAt) {
  const boundary = stopAt === undefined ? undefined : resolve9(stopAt);
  let current = resolve9(workingDirectory);
  while (true) {
    for (const rule of LOCAL_BIN_RULES) {
      if (!rule.markers.some((marker) => probe(join5(current, marker))))
        continue;
      for (const binDir of rule.binDirs) {
        const found = probeWithSuffixes(join5(current, binDir), command, suffixes);
        if (found !== null)
          return found;
      }
    }
    if (probe(join5(current, ".git")))
      return null;
    if (boundary !== undefined && current === boundary)
      return null;
    const parent = dirname8(current);
    if (parent === current)
      return null;
    current = parent;
  }
}
function resolveFromPath(command, suffixes, platform, pathEnvOverride) {
  let pathEnv = pathEnvOverride ?? process.env["PATH"] ?? "";
  if (platform === "win32" && !pathEnv) {
    pathEnv = process.env["Path"] ?? "";
  }
  for (const entry of pathEnv.split(delimiter3)) {
    if (entry.length === 0)
      continue;
    const found = probeWithSuffixes(entry, command, suffixes);
    if (found !== null)
      return found;
  }
  return null;
}
function resolveServerBinary(command, workingDirectory, options = {}) {
  if (command.length === 0)
    return null;
  const [cmd] = command;
  if (cmd === undefined || cmd.length === 0)
    return null;
  const platform = options.platform ?? process.platform;
  const suffixes = executableSuffixes(platform, options.pathExt);
  if (cmd.includes("/") || cmd.includes("\\")) {
    const explicit = isAbsolute3(cmd) ? cmd : resolve9(workingDirectory ?? process.cwd(), cmd);
    return probe(explicit) ? explicit : null;
  }
  const cacheKey = JSON.stringify([
    workingDirectory ?? "",
    cmd,
    platform,
    options.stopAt ?? "",
    options.pathExt ?? "",
    options.pathEnv ?? process.env["PATH"] ?? ""
  ]);
  const cached = resolutionCache.get(cacheKey);
  if (cached !== undefined)
    return cached;
  let resolved = null;
  if (workingDirectory !== undefined && workingDirectory.length > 0) {
    resolved = resolveLocal(cmd, workingDirectory, suffixes, options.stopAt);
  }
  resolved ??= resolveFromPath(cmd, suffixes, platform, options.pathEnv);
  if (resolved === null && cmd === "node")
    resolved = cmd;
  resolutionCache.set(cacheKey, resolved);
  return resolved;
}
function isServerInstalled(command, workingDirectory, options = {}) {
  if (command.length === 0)
    return false;
  return resolveServerBinary(command, workingDirectory, options) !== null;
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/native-typescript.ts
function nativeTypescriptSearchDirectory(targetPath, workingDirectory) {
  try {
    const session = realpathSync6(workingDirectory);
    if (targetPath === undefined)
      return session;
    const target = canonicalizeExistingOrNearestAncestor(resolve10(workingDirectory, targetPath));
    if (!isPathInside(session, target))
      return session;
    return statSync3(target, { throwIfNoEntry: false })?.isDirectory() === true ? target : dirname9(target);
  } catch {
    return workingDirectory;
  }
}
function nativeTypescriptCommand(server, searchDirectory) {
  if (server.id !== "typescript" || !server.inheritsBuiltinCommand)
    return null;
  const found = findProjectTsc(searchDirectory);
  if (found === null)
    return null;
  const speaksLsp = !existsSync13(join6(found.packageDir, "lib", "tsserver.js"));
  return speaksLsp ? [found.tsc, "--lsp", "--stdio"] : null;
}
function findProjectTsc(searchDirectory) {
  const suffixes = executableSuffixes(process.platform, undefined);
  let current = searchDirectory;
  for (;; ) {
    if (NODE_PROJECT_MARKERS.some((marker) => probe(join6(current, marker)))) {
      const binDir = join6(current, NODE_LOCAL_BIN_DIR);
      const tsc = probeWithSuffixes(binDir, "tsc", suffixes);
      const packageDir = join6(binDir, "..", "typescript");
      if (tsc !== null && isRealDirectory(binDir) && existsSync13(join6(packageDir, "package.json"))) {
        return { tsc, packageDir };
      }
    }
    if (probe(join6(current, ".git")))
      return null;
    const parent = dirname9(current);
    if (parent === current)
      return null;
    current = parent;
  }
}
function isRealDirectory(directory) {
  try {
    return realpathSync6(directory) === directory;
  } catch {
    return false;
  }
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/server-resolution.ts
function withResolvedCommand(command, binaryPath) {
  return [binaryPath, ...command.slice(1)];
}
function usesBuiltinCommand(id, command) {
  const builtin = BUILTIN_SERVERS[id]?.command;
  return builtin !== undefined && builtin.length === command.length && builtin.every((part, index) => part === command[index]);
}
function findServerForExtension(ext, targetPath) {
  const servers = getMergedServers();
  const workingDirectory = contextCwd();
  const searchDirectory = nativeTypescriptSearchDirectory(targetPath, workingDirectory);
  for (const server of servers) {
    if (!server.extensions.includes(ext))
      continue;
    const nativeTypescript = nativeTypescriptCommand(server, searchDirectory);
    if (nativeTypescript !== null) {
      return {
        status: "found",
        server: {
          id: server.id,
          command: withHostJsRuntime(server.id, nativeTypescript),
          extensions: server.extensions,
          priority: server.priority,
          ...server.env === undefined ? {} : { env: server.env },
          ...server.configuredInitialization === undefined ? {} : { initialization: server.configuredInitialization }
        }
      };
    }
    const binaryPath = resolveServerBinary(server.command, workingDirectory);
    if (binaryPath !== null) {
      const resolvedServer = {
        id: server.id,
        command: usesBuiltinCommand(server.id, server.command) ? withHostJsRuntime(server.id, withResolvedCommand(server.command, binaryPath)) : withResolvedCommand(server.command, binaryPath),
        extensions: server.extensions,
        priority: server.priority
      };
      if (server.env !== undefined) {
        return {
          status: "found",
          server: {
            ...resolvedServer,
            env: server.env,
            ...server.initialization === undefined ? {} : { initialization: server.initialization }
          }
        };
      }
      return {
        status: "found",
        server: {
          ...resolvedServer,
          ...server.initialization === undefined ? {} : { initialization: server.initialization }
        }
      };
    }
  }
  for (const server of servers) {
    if (server.extensions.includes(ext)) {
      const installHint = LSP_INSTALL_HINTS[server.id] ?? `Install '${server.command[0]}' and ensure it's in your PATH`;
      return {
        status: "not_installed",
        server: {
          id: server.id,
          command: server.command,
          extensions: server.extensions
        },
        installHint
      };
    }
  }
  return notConfiguredLookup(ext, servers);
}
function notConfiguredLookup(ext, servers) {
  return {
    status: "not_configured",
    extension: ext,
    availableServers: [...new Set(servers.map((s) => s.id))]
  };
}
function getAllServers() {
  const servers = getMergedServers();
  const disabled = getDisabledServerIds();
  const workingDirectory = contextCwd();
  const nativeSearchDirectory = nativeTypescriptSearchDirectory(undefined, workingDirectory);
  const result = [];
  const seen = new Set;
  for (const server of servers) {
    if (seen.has(server.id))
      continue;
    result.push({
      id: server.id,
      installed: isServerInstalled(server.command, workingDirectory) || nativeTypescriptCommand(server, nativeSearchDirectory) !== null,
      extensions: server.extensions,
      disabled: false,
      source: server.source,
      priority: server.priority
    });
    seen.add(server.id);
  }
  for (const id of disabled) {
    if (seen.has(id))
      continue;
    const builtin = BUILTIN_SERVERS[id];
    result.push({
      id,
      installed: builtin ? isServerInstalled(builtin.command, workingDirectory) : false,
      extensions: builtin?.extensions ?? [],
      disabled: true,
      source: "disabled",
      priority: 0
    });
  }
  return result;
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/client-wrapper.ts
function isDirectoryPath(filePath) {
  try {
    return statSync4(filePath).isDirectory();
  } catch {
    return false;
  }
}
function findWorkspaceRoot(filePath) {
  const cwd = contextCwd();
  const abs = resolveReadablePathInsideContext(filePath);
  let dir = abs;
  if (!isDirectoryPath(dir)) {
    dir = dirname10(dir);
  }
  if (!isPathInside(cwd, abs))
    return findWorkspaceRootOutsideContext(dir);
  const fallbackRoot = nearestExistingDirectoryInsideContext(dir, cwd) ?? cwd;
  let nearestPackageRoot;
  while (isPathInside(cwd, dir)) {
    const canonicalDir = existingDirectoryInsideContext(dir, cwd);
    if (canonicalDir !== undefined) {
      if (existsSync14(join7(dir, GIT_WORKSPACE_MARKER))) {
        return canonicalDir;
      }
      if (nearestPackageRoot === undefined && hasProjectWorkspaceMarker(dir)) {
        nearestPackageRoot = canonicalDir;
      }
    }
    if (dir === cwd)
      break;
    dir = dirname10(dir);
  }
  return nearestPackageRoot ?? fallbackRoot;
}
function hasProjectWorkspaceMarker(directory) {
  return PROJECT_WORKSPACE_MARKERS.some((marker) => existsSync14(join7(directory, marker)));
}
function resolveReadablePathInsideContext(filePath) {
  const cwd = contextCwd();
  const abs = resolve11(cwd, filePath);
  if (isPathInside(cwd, abs))
    return abs;
  const rebased = rebaseThroughCanonicalAncestor(abs, cwd);
  if (rebased !== undefined)
    return rebased;
  return canonicalizeExistingOrNearestAncestor(abs);
}
function resolvePathInsideContext(filePath) {
  const cwd = contextCwd();
  const abs = resolveReadablePathInsideContext(filePath);
  const canonical = canonicalizeExistingOrNearestAncestor(abs);
  if (!isPathInside(cwd, canonical)) {
    throw new LspInvalidPathError(`LSP file path must be inside request cwd: ${filePath}`);
  }
  return canonical;
}
function rebaseThroughCanonicalAncestor(path, cwd) {
  let current = path;
  const suffix = [];
  while (true) {
    if (existsSync14(current)) {
      const canonical = realpathSync7(current);
      if (isPathInside(cwd, canonical))
        return suffix.length === 0 ? canonical : join7(canonical, ...suffix);
    }
    const parent = dirname10(current);
    if (parent === current)
      return;
    suffix.unshift(basename3(current));
    current = parent;
  }
}
function existingDirectoryInsideContext(directory, cwd) {
  if (!existsSync14(directory))
    return;
  const canonical = realpathSync7(directory);
  if (!statSync4(canonical).isDirectory())
    return;
  return isPathInside(cwd, canonical) ? canonical : undefined;
}
function nearestExistingDirectoryInsideContext(directory, cwd) {
  let current = directory;
  while (isPathInside(cwd, current)) {
    const canonical = existingDirectoryInsideContext(current, cwd);
    if (canonical !== undefined)
      return canonical;
    if (current === cwd)
      return;
    current = dirname10(current);
  }
  return;
}
function formatServerLookupError(result) {
  if (result.status === "not_installed") {
    return formatNotInstalled(result);
  }
  const context = lspRequestContext();
  const firstProjectConfigPath = context.projectConfigPaths[0] ?? "<project lsp config>";
  return [
    `No LSP server configured for extension: ${result.extension}`,
    "",
    `Available servers: ${result.availableServers.slice(0, 10).join(", ")}${result.availableServers.length > 10 ? "..." : ""}`,
    "",
    `Configure a custom server in '${firstProjectConfigPath}' or '${context.userConfigPath}':`,
    "  {",
    '    "lsp": {',
    '      "my-server": {',
    '        "command": ["my-lsp", "--stdio"],',
    `        "extensions": ["${result.extension}"]`,
    "      }",
    "    }",
    "  }"
  ].join(`
`);
}
function formatInstallOptions(serverId, installHint) {
  const localHint = LSP_LOCAL_INSTALL_HINTS[serverId];
  if (localHint === undefined) {
    return ["To install, run:", `  ${installHint}`];
  }
  return [
    "To install in THIS repository (preferred, no global install needed):",
    `  ${localHint}`,
    "",
    "Or install it globally:",
    `  ${installHint}`
  ];
}
function formatNotInstalled(result) {
  const { server, installHint } = result;
  const extensions = server.extensions.join(", ");
  const decision = loadInstallDecision(server.id)?.decision;
  const context = lspRequestContext();
  if (decision === "declined") {
    return `LSP server '${server.id}' (${extensions}) is NOT INSTALLED; user previously declined installation: proceed without LSP.`;
  }
  const header = [
    `LSP server '${server.id}' for ${extensions} is NOT INSTALLED.`,
    "",
    `Command not found: ${server.command[0]}`,
    ""
  ];
  const installOptions = formatInstallOptions(server.id, installHint);
  if (decision === "allowed") {
    return [
      ...header,
      "The user has pre-authorized LSP installation. Run the install command, then retry this tool:",
      ...installOptions.slice(1)
    ].join(`
`);
  }
  if (!context.capabilities.installDecisionTool) {
    return [
      ...header,
      ...installOptions,
      "",
      "ACTION REQUIRED: ASK THE USER whether to install this LSP server.",
      "Install-decision recording is unavailable in this harness; proceed without LSP if the user declines."
    ].join(`
`);
  }
  return [
    ...header,
    ...installOptions,
    "",
    "ACTION REQUIRED: ASK THE USER whether to install this LSP server.",
    "- If the user agrees: run the install command above, then retry this tool.",
    "- If the user declines, OR has NOT explicitly asked for LSP installation:",
    `    call lsp_install_decision { server_id: "${server.id}", decision: "declined" },`,
    `    which writes to ${context.installDecisionsPath},`,
    "    then ignore this message and proceed WITHOUT LSP."
  ].join(`
`);
}
var READ_ONLY_TOOLS = new Set([
  "diagnostics",
  "definition",
  "references",
  "documentSymbols",
  "workspaceSymbols",
  "prepareRename"
]);
async function withLspClient(filePath, fn, toolName, options = {}) {
  const absPath = READ_ONLY_TOOLS.has(toolName) ? resolveReadablePathInsideContext(filePath) : resolvePathInsideContext(filePath);
  if (isDirectoryPath(absPath)) {
    throw new LspInvalidPathError("Directory paths are not supported by this LSP tool. " + "Use lsp.diagnostics with a directory path for directory diagnostics.");
  }
  const ext = effectiveExtension(absPath);
  const result = findServerForExtension(ext, absPath);
  if (result.status !== "found") {
    throw new LspServerLookupError(formatServerLookupError(result), result);
  }
  const server = result.server;
  const root = findWorkspaceRoot(absPath);
  const manager = options.manager ?? getLspManager();
  const acquireAndCall = async (allowRetry) => {
    const client = await manager.getClient(root, server, options.signal);
    try {
      return await fn(client, root, absPath);
    } catch (err) {
      if (allowRetry && READ_ONLY_TOOLS.has(toolName) && isLspDeadConnectionError(err)) {
        manager.invalidateClient(root, server, client);
        return acquireAndCall(false);
      }
      if (err instanceof LspRequestTimeoutError) {
        if (manager.isServerInitializing(root, server)) {
          throw new LspServerInitializingError(err);
        }
      }
      throw err;
    } finally {
      manager.releaseClient(root, server, client);
    }
  };
  return acquireAndCall(true);
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/directory-group-scan.ts
async function scanServedGroups(options) {
  const { groups, signal } = options;
  const limit = Math.max(1, options.maxConcurrency);
  const fileSlots = createSlots(limit);
  let nextGroup = 0;
  let startedGroups = 0;
  let firstError;
  const runners = Array.from({ length: Math.min(limit, groups.length) }, async () => {
    for (;; ) {
      if (signal?.aborted)
        return;
      const group = groups[nextGroup];
      nextGroup += 1;
      if (group === undefined)
        return;
      let client;
      try {
        client = await acquireWithinInitTimeout(options, group);
      } catch (error) {
        if (signal?.aborted)
          return;
        firstError ??= error;
        options.onGroupUnavailable(group, error instanceof Error ? error.message : String(error));
        continue;
      }
      startedGroups += 1;
      try {
        await Promise.all(group.files.map(async (file) => {
          const release = await fileSlots.acquire();
          try {
            if (!signal?.aborted)
              await options.checkFile(client, file);
          } finally {
            release();
          }
        }));
      } finally {
        options.manager.releaseClient(group.root, group.server, client);
      }
    }
  });
  await Promise.all(runners);
  signal?.throwIfAborted();
  if (startedGroups === 0 && firstError !== undefined)
    throw firstError;
}
async function acquireWithinInitTimeout(options, group) {
  const { signal } = options;
  const timers = options.timers ?? realTimerProvider;
  const controller = new AbortController;
  const forwardAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", forwardAbort, { once: true });
  if (signal?.aborted)
    forwardAbort();
  let timedOut = false;
  const timer = timers.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, INIT_TIMEOUT_MS);
  try {
    return await options.manager.getClient(group.root, group.server, controller.signal);
  } catch (error) {
    if (timedOut && signal?.aborted !== true) {
      throw new Error(`${group.server.id} did not start within ${INIT_TIMEOUT_MS}ms`);
    }
    throw error;
  } finally {
    timers.clearTimeout(timer);
    signal?.removeEventListener("abort", forwardAbort);
  }
}
function createSlots(limit) {
  let free = limit;
  const waiting = [];
  const release = () => {
    const next = waiting.shift();
    if (next === undefined)
      free += 1;
    else
      next();
  };
  return {
    acquire() {
      if (free > 0) {
        free -= 1;
        return Promise.resolve(release);
      }
      return new Promise((resolve) => waiting.push(() => resolve(release)));
    }
  };
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/directory-server-groups.ts
import { dirname as dirname11 } from "path";
function groupFilesByClient(files, extension, fixed = {}) {
  const byDirectory = new Map;
  const served = new Map;
  const unserved = new Map;
  for (const file of files) {
    const directory = dirname11(file);
    let resolution = byDirectory.get(directory);
    if (resolution === undefined) {
      resolution = resolveDirectory(directory, extension, fixed);
      byDirectory.set(directory, resolution);
    }
    if (resolution.kind === "served") {
      const group = served.get(resolution.key) ?? { root: resolution.root, server: resolution.server, files: [] };
      group.files.push(file);
      served.set(resolution.key, group);
    } else {
      const group = unserved.get(resolution.key) ?? { lookup: resolution.lookup, files: [] };
      group.files.push(file);
      unserved.set(resolution.key, group);
    }
  }
  return { served: [...served.values()], unserved: [...unserved.values()] };
}
function resolveDirectory(directory, extension, fixed) {
  const lookup = fixed.server === undefined ? findServerForExtension(extension, directory) : { status: "found", server: fixed.server };
  if (lookup.status !== "found") {
    const serverId = lookup.status === "not_installed" ? lookup.server.id : "";
    return { kind: "unserved", key: JSON.stringify([lookup.status, serverId]), lookup };
  }
  const root = fixed.workspaceRoot ?? findWorkspaceRoot(directory);
  return { kind: "served", key: lspClientKey(root, lookup.server), root, server: lookup.server };
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/formatters.ts
import { fileURLToPath as fileURLToPath3 } from "url";
var DIAGNOSTIC_SEVERITY_FILTERS = {
  error: 1,
  warning: 2,
  information: 3,
  hint: 4
};
function uriToPath(uri) {
  return fileURLToPath3(uri);
}
function formatLocation(loc) {
  if ("targetUri" in loc) {
    const uri = uriToPath(loc.targetUri);
    const line = loc.targetRange.start.line + 1;
    const char = loc.targetRange.start.character;
    return `${uri}:${line}:${char}`;
  }
  const uri = uriToPath(loc.uri);
  const line = loc.range.start.line + 1;
  const char = loc.range.start.character;
  return `${uri}:${line}:${char}`;
}
function formatSymbolKind(kind) {
  return SYMBOL_KIND_MAP[kind] ?? `Unknown(${kind})`;
}
function formatSeverity(severity) {
  if (!severity)
    return "unknown";
  return SEVERITY_MAP[severity] ?? `unknown(${severity})`;
}
function formatDocumentSymbol(symbol, indent = 0) {
  const prefix = "  ".repeat(indent);
  const kind = formatSymbolKind(symbol.kind);
  const line = symbol.range.start.line + 1;
  let result = `${prefix}${symbol.name} (${kind}) - line ${line}`;
  if (symbol.children && symbol.children.length > 0) {
    for (const child of symbol.children) {
      result += `
${formatDocumentSymbol(child, indent + 1)}`;
    }
  }
  return result;
}
function formatSymbolInfo(symbol) {
  const kind = formatSymbolKind(symbol.kind);
  const loc = formatLocation(symbol.location);
  const container = symbol.containerName ? ` (in ${symbol.containerName})` : "";
  return `${symbol.name} (${kind})${container} - ${loc}`;
}
function formatDiagnostic(diag) {
  const severity = formatSeverity(diag.severity);
  const line = diag.range.start.line + 1;
  const char = diag.range.start.character;
  const source = diag.source ? `[${diag.source}]` : "";
  const code = diag.code ? ` (${diag.code})` : "";
  return `${severity}${source}${code} at ${line}:${char}: ${diag.message}`;
}
function filterDiagnosticsBySeverity(diagnostics, severityFilter) {
  if (!severityFilter || severityFilter === "all") {
    return diagnostics;
  }
  const targetSeverity = DIAGNOSTIC_SEVERITY_FILTERS[severityFilter];
  return diagnostics.filter((d) => d.severity === targetSeverity);
}
function formatPrepareRenameResult(result) {
  if (!result)
    return "Cannot rename at this position";
  if ("defaultBehavior" in result) {
    return result.defaultBehavior ? "Rename supported (using default behavior)" : "Cannot rename at this position";
  }
  if ("range" in result && result.range) {
    const startLine = result.range.start.line + 1;
    const startChar = result.range.start.character;
    const endLine = result.range.end.line + 1;
    const endChar = result.range.end.character;
    const placeholder = result.placeholder ? ` (current: "${result.placeholder}")` : "";
    return `Rename available at ${startLine}:${startChar}-${endLine}:${endChar}${placeholder}`;
  }
  if ("start" in result && "end" in result) {
    const startLine = result.start.line + 1;
    const startChar = result.start.character;
    const endLine = result.end.line + 1;
    const endChar = result.end.character;
    return `Rename available at ${startLine}:${startChar}-${endLine}:${endChar}`;
  }
  return "Cannot rename at this position";
}
function formatApplyResult(result) {
  const lines = [];
  if (result.success) {
    lines.push(`Applied ${result.totalEdits} edit(s) to ${result.filesModified.length} file(s):`);
    for (const file of result.filesModified) {
      lines.push(`  - ${file}`);
    }
    if (result.lateAbort) {
      lines.push("Cancellation arrived after the filesystem commit began; the committed edit completed.");
    }
  } else {
    lines.push("Failed to apply some changes:");
    for (const err of result.errors) {
      lines.push(`  Error: ${err}`);
    }
    if (result.filesModified.length > 0) {
      lines.push(`Successfully modified: ${result.filesModified.join(", ")}`);
    }
  }
  return lines.join(`
`);
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/directory-diagnostics.ts
var SKIP_DIRECTORIES = new Set(["node_modules", ".git", "dist", "build", ".next", "out"]);
var DIRECTORY_DIAGNOSTICS_MAX_CONCURRENCY = 4;
function collectFilesWithExtension(dir, extension, maxFiles) {
  const files = [];
  function walk(currentDir) {
    if (files.length >= maxFiles)
      return;
    let entries = [];
    try {
      entries = readdirSync3(currentDir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles)
        return;
      const fullPath = join8(currentDir, entry);
      let stat;
      try {
        stat = lstatSync4(fullPath);
      } catch {
        continue;
      }
      if (!stat || stat.isSymbolicLink())
        continue;
      if (stat.isDirectory()) {
        if (!SKIP_DIRECTORIES.has(entry)) {
          walk(fullPath);
        }
      } else if (stat.isFile() && effectiveExtension(fullPath) === extension) {
        files.push(fullPath);
      }
    }
  }
  walk(dir);
  return files;
}
async function aggregateDiagnosticsForDirectory(directory, extension, severity, maxFiles = DEFAULT_MAX_DIRECTORY_FILES, options = {}) {
  if (!extension.startsWith(".")) {
    throw new LspInvalidPathError(`Extension must start with a dot (e.g., ".ts", not "${extension}"). Use ".${extension}" instead.`);
  }
  const absDir = resolve12(options.workspaceRoot ?? contextCwd(), directory);
  if (!existsSync15(absDir)) {
    throw new LspInvalidPathError(`Directory does not exist: ${absDir}`);
  }
  const allFiles = (options.listFiles ?? collectFilesWithExtension)(absDir, extension, maxFiles + 1);
  const wasCapped = allFiles.length > maxFiles;
  const filesToProcess = allFiles.slice(0, maxFiles);
  if (filesToProcess.length === 0) {
    const output = [
      `Directory: ${absDir}`,
      `Extension: ${extension}`,
      "Files scanned: 0",
      `No files found with extension "${extension}".`
    ].join(`
`);
    return { output, totalDiagnostics: 0, fileFailures: [] };
  }
  const groups = groupFilesByClient(filesToProcess, extension, {
    ...options.server === undefined ? {} : { server: options.server },
    ...options.workspaceRoot === undefined ? {} : { workspaceRoot: options.workspaceRoot }
  });
  const firstUnserved = groups.unserved[0];
  if (groups.served.length === 0 && firstUnserved !== undefined) {
    throw new LspServerLookupError(formatServerLookupError(firstUnserved.lookup));
  }
  const manager = options.manager ?? getLspManager();
  const allDiagnostics = [];
  const fileErrors = [];
  const maxConcurrency = Math.max(1, options.maxConcurrency ?? DIRECTORY_DIAGNOSTICS_MAX_CONCURRENCY);
  for (const group of groups.unserved) {
    const error = formatServerLookupError(group.lookup).split(`
`)[0] ?? "No LSP server";
    fileErrors.push(...group.files.map((file) => ({ file, error })));
  }
  options.signal?.throwIfAborted();
  await scanServedGroups({
    manager,
    groups: groups.served,
    maxConcurrency,
    ...options.signal === undefined ? {} : { signal: options.signal },
    ...options.timers === undefined ? {} : { timers: options.timers },
    onGroupUnavailable: (group, error) => {
      fileErrors.push(...group.files.map((file) => ({ file, error })));
    },
    checkFile: async (client, file) => {
      try {
        const result = await client.diagnostics(file, options.signal);
        const filtered = filterDiagnosticsBySeverity(result.items, severity);
        allDiagnostics.push(...filtered.map((diagnostic) => ({ filePath: file, diagnostic })));
      } catch (e) {
        fileErrors.push({ file, error: e instanceof Error ? e.message : String(e) });
      }
    }
  });
  const displayDiagnostics = allDiagnostics.slice(0, DEFAULT_MAX_DIAGNOSTICS);
  const wasDiagCapped = allDiagnostics.length > DEFAULT_MAX_DIAGNOSTICS;
  const lines = [
    `Directory: ${absDir}`,
    `Extension: ${extension}`,
    `Files scanned: ${filesToProcess.length}${wasCapped ? ` (capped at ${maxFiles})` : ""}`,
    `Files with errors: ${fileErrors.length}`,
    `Total diagnostics: ${allDiagnostics.length}`
  ];
  if (fileErrors.length > 0) {
    lines.push("", "File processing errors:");
    for (const { file, error } of fileErrors) {
      lines.push(`  ${file}: ${error}`);
    }
  }
  if (displayDiagnostics.length > 0) {
    lines.push("");
    for (const { filePath, diagnostic } of displayDiagnostics) {
      lines.push(`${filePath}: ${formatDiagnostic(diagnostic)}`);
    }
    if (wasDiagCapped) {
      lines.push("", `... (${allDiagnostics.length - DEFAULT_MAX_DIAGNOSTICS} more diagnostics not shown)`);
    }
  }
  return { output: lines.join(`
`), totalDiagnostics: allDiagnostics.length, fileFailures: fileErrors };
}

// src/diagnostics.ts
function text3(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
function record4(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
function findTsconfig(start) {
  let current = resolve13(start);
  for (let i = 0;i < 8; i += 1) {
    const candidate = resolve13(current, "tsconfig.json");
    if (existsSync16(candidate))
      return candidate;
    const parent = dirname12(current);
    if (parent === current)
      break;
    current = parent;
  }
  return;
}
async function runProjectDiagnostics(directory, target) {
  const tsconfig = findTsconfig(target ? resolve13(directory, target) : directory);
  if (!tsconfig)
    return "No tsconfig.json found for this project; project diagnostics skipped.";
  const root = dirname12(tsconfig);
  const tscJs = resolve13(root, "node_modules/typescript/bin/tsc");
  const tscBin = process.platform === "win32" ? resolve13(root, "node_modules/.bin/tsc.cmd") : resolve13(root, "node_modules/.bin/tsc");
  let result;
  if (existsSync16(tscJs)) {
    result = spawnSync3(process.execPath, [tscJs, "--noEmit", "-p", tsconfig], {
      cwd: root,
      encoding: "utf8",
      timeout: 120000
    });
  } else if (existsSync16(tscBin)) {
    result = spawnSync3(tscBin, ["--noEmit", "-p", tsconfig], {
      cwd: root,
      encoding: "utf8",
      timeout: 120000,
      shell: process.platform === "win32"
    });
  } else {
    try {
      const result = await aggregateDiagnosticsForDirectory(root, ".ts", undefined, 200, { workspaceRoot: root });
      return `No local TypeScript compiler; LSP directory diagnostics:
` + result.output;
    } catch (error) {
      return "No local TypeScript compiler found under node_modules; LSP fallback failed: " + (error instanceof Error ? error.message : String(error));
    }
  }
  const output = ((result.stdout ?? "") + (result.stderr ?? "")).trim();
  if (result.error)
    return "[ERROR] " + result.error.message;
  const clipped = output.length > 6000 ? output.slice(0, 6000) + `
... (truncated)` : output;
  if (result.status === 0 && !clipped)
    return "TypeScript diagnostics passed (tsc --noEmit exit 0).";
  return "TypeScript diagnostics (exit " + result.status + `):
` + (clipped || "(no output)");
}
function projectDiagnosticsTools(ctx) {
  return [
    {
      name: "project_diagnostics",
      description: "Run project-level TypeScript diagnostics (tsc --noEmit) for the workspace, complementing single-file LSP diagnostics.",
      input: {
        type: "object",
        properties: {
          path: { type: "string", description: "Optional file or directory to locate the project tsconfig" }
        },
        additionalProperties: false
      },
      options: { codemode: true },
      execute: async (raw, context) => {
        const sessionID = text3(context?.sessionID);
        const directory = await ctx.directoryFor(sessionID);
        const target = text3(record4(raw)?.path);
        return { content: await runProjectDiagnostics(directory, target) };
      }
    }
  ];
}

// src/guards.ts
import { existsSync as existsSync17 } from "fs";
import { isAbsolute as isAbsolute4, resolve as resolve14 } from "path";
var LOOP_TOOLS = new Set(["read", "grep", "glob"]);
var LOOP_WARN_AT = 3;
var LOOP_BLOCK_AT = 5;
var MAX_TRACKED_SESSIONS = 512;
function stableStringify(value) {
  if (value === null || typeof value !== "object")
    return JSON.stringify(value);
  if (Array.isArray(value))
    return "[" + value.map(stableStringify).join(",") + "]";
  const obj = value;
  const keys = Object.keys(obj).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableStringify(obj[k])).join(",") + "}";
}
function text4(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
function record5(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
function createToolGuard(ctx) {
  const loops = new Map;
  return {
    async before(event) {
      const tool = text4(event.tool);
      if (!tool)
        return;
      const sessionID = text4(event.sessionID) ?? "default";
      if (LOOP_TOOLS.has(tool)) {
        const sig = tool + ":" + stableStringify(event.input ?? {});
        const prev = loops.get(sessionID);
        if (prev && prev.sig === sig) {
          prev.count += 1;
          if (prev.count >= LOOP_BLOCK_AT) {
            throw new Error("[tool-loop-guard] Blocked repeated identical " + tool + " call (" + prev.count + " times in a row). Change the arguments or use the result you already have.");
          }
          if (prev.count === LOOP_WARN_AT) {
            console.warn("[tool-loop-guard] " + tool + " called " + prev.count + " times with identical input");
          }
        } else {
          loops.set(sessionID, { sig, count: 1 });
          if (loops.size > MAX_TRACKED_SESSIONS) {
            const oldest = loops.keys().next().value;
            if (oldest !== undefined)
              loops.delete(oldest);
          }
        }
      }
      if (tool === "grep" || tool === "glob") {
        const input = record5(event.input);
        const rawPath = text4(input?.path) ?? text4(input?.directory) ?? text4(input?.dir);
        if (rawPath && !rawPath.includes("*") && !rawPath.includes("?")) {
          const directory = await ctx.directoryFor(event.sessionID);
          const target = isAbsolute4(rawPath) ? rawPath : resolve14(directory, rawPath);
          if (!existsSync17(target)) {
            throw new Error("[search-path-guard] Path does not exist: " + rawPath + ". Resolve it against the workspace before searching.");
          }
        }
      }
    }
  };
}

// src/memory.ts
import { existsSync as existsSync18, mkdirSync as mkdirSync2, readFileSync as readFileSync8, writeFileSync as writeFileSync3 } from "fs";
import { resolve as resolve15 } from "path";
var PROJECT_MEMORY_PATH = ".omo/project-memory.json";
function text5(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
function record6(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
function readJSON(path) {
  if (!existsSync18(path))
    return;
  try {
    return record6(JSON.parse(readFileSync8(path, "utf8")));
  } catch {
    return;
  }
}
function detectProject(directory) {
  const project = {};
  const languages = [];
  const markers = ["package.json", "tsconfig.json", "Cargo.toml", "pyproject.toml", "requirements.txt", "go.mod", "pom.xml", "build.gradle", "composer.json"];
  const present = markers.filter((f) => existsSync18(resolve15(directory, f)));
  if (present.length)
    project.markers = present;
  const pkg = readJSON(resolve15(directory, "package.json"));
  if (pkg) {
    languages.push("JavaScript/TypeScript");
    if (typeof pkg.packageManager === "string")
      project.packageManager = pkg.packageManager;
    else if (existsSync18(resolve15(directory, "bun.lock")) || existsSync18(resolve15(directory, "bun.lockb")))
      project.packageManager = "bun";
    else if (existsSync18(resolve15(directory, "pnpm-lock.yaml")))
      project.packageManager = "pnpm";
    else if (existsSync18(resolve15(directory, "yarn.lock")))
      project.packageManager = "yarn";
    else if (existsSync18(resolve15(directory, "package-lock.json")))
      project.packageManager = "npm";
    const scripts = record6(pkg.scripts);
    if (scripts) {
      const picked = {};
      for (const key of ["build", "test", "lint", "typecheck", "check", "dev"]) {
        if (typeof scripts[key] === "string")
          picked[key] = scripts[key];
      }
      if (Object.keys(picked).length)
        project.scripts = picked;
    }
  }
  if (existsSync18(resolve15(directory, "tsconfig.json")))
    languages.push("TypeScript");
  if (existsSync18(resolve15(directory, "Cargo.toml"))) {
    languages.push("Rust");
    project.rust = true;
  }
  if (existsSync18(resolve15(directory, "pyproject.toml")) || existsSync18(resolve15(directory, "requirements.txt")))
    languages.push("Python");
  if (existsSync18(resolve15(directory, "go.mod")))
    languages.push("Go");
  if (languages.length)
    project.languages = [...new Set(languages)];
  return project;
}
function readProjectMemory(directory) {
  const file = readJSON(resolve15(directory, PROJECT_MEMORY_PATH));
  if (file) {
    return {
      project: record6(file.project) ?? detectProject(directory),
      notes: Array.isArray(file.notes) ? file.notes.filter((x) => typeof x === "string") : [],
      directives: Array.isArray(file.directives) ? file.directives.filter((x) => typeof x === "string") : []
    };
  }
  return { project: detectProject(directory), notes: [], directives: [] };
}
function writeProjectMemory(directory, memory) {
  const path = resolve15(directory, PROJECT_MEMORY_PATH);
  mkdirSync2(resolve15(path, ".."), { recursive: true });
  writeFileSync3(path, JSON.stringify(memory, null, 2) + `
`);
}
function formatProjectMemory(directory) {
  const memory = readProjectMemory(directory);
  const project = memory.project;
  const hasProject = Object.keys(project).length > 0;
  if (!hasProject && memory.notes.length === 0 && memory.directives.length === 0)
    return;
  const lines = ["<Project_Memory>", "## Project memory"];
  if (hasProject)
    lines.push("Project: " + JSON.stringify(project));
  if (memory.notes.length) {
    lines.push("Notes:");
    for (const note of memory.notes.slice(-10))
      lines.push("- " + note);
  }
  if (memory.directives.length) {
    lines.push("Directives:");
    for (const directive of memory.directives.slice(-10))
      lines.push("- " + directive);
  }
  lines.push("</Project_Memory>");
  return lines.join(`
`);
}
function projectMemoryTools(ctx) {
  const input = {
    type: "object",
    properties: {
      text: { type: "string", description: "Note or directive to add" },
      key: { type: "string", description: "Project key to set (project_memory_write only)" },
      value: { type: "string", description: "Project value to set (project_memory_write only)" }
    },
    additionalProperties: false
  };
  return [
    {
      name: "project_memory_read",
      description: "Read the project's memory: detected languages, package manager, scripts, notes and directives.",
      input: { type: "object", properties: {}, additionalProperties: false },
      options: { codemode: true },
      execute: async (_input, context) => {
        const sessionID = text5(context?.sessionID);
        const directory = await ctx.directoryFor(sessionID);
        return { content: JSON.stringify(readProjectMemory(directory), null, 2) };
      }
    },
    {
      name: "project_memory_add_note",
      description: "Append a persistent note about this project to .omo/project-memory.json.",
      input,
      options: { codemode: true },
      execute: async (raw, context) => {
        const value = text5(record6(raw)?.text);
        if (!value)
          return { content: "[ERROR] text is required." };
        const sessionID = text5(context?.sessionID);
        const directory = await ctx.directoryFor(sessionID);
        const memory = readProjectMemory(directory);
        memory.notes = [...memory.notes, value].slice(-50);
        writeProjectMemory(directory, memory);
        return { content: "Added project note (" + memory.notes.length + " total)." };
      }
    },
    {
      name: "project_memory_add_directive",
      description: "Append a persistent project directive (a rule the agent should follow) to .omo/project-memory.json.",
      input,
      options: { codemode: true },
      execute: async (raw, context) => {
        const value = text5(record6(raw)?.text);
        if (!value)
          return { content: "[ERROR] text is required." };
        const sessionID = text5(context?.sessionID);
        const directory = await ctx.directoryFor(sessionID);
        const memory = readProjectMemory(directory);
        memory.directives = [...memory.directives, value].slice(-50);
        writeProjectMemory(directory, memory);
        return { content: "Added project directive (" + memory.directives.length + " total)." };
      }
    }
  ];
}

// src/notepad.ts
import { existsSync as existsSync20, mkdirSync as mkdirSync3, readFileSync as readFileSync10, writeFileSync as writeFileSync4 } from "fs";
import { basename as basename5, dirname as dirname13, resolve as resolve17 } from "path";

// src/boulder.ts
import { existsSync as existsSync19, readFileSync as readFileSync9 } from "fs";
import { basename as basename4, isAbsolute as isAbsolute5, relative as relative5, resolve as resolve16 } from "path";
var BOULDER_STATE_PATH = ".omo/boulder.json";
var NOTEPAD_DIR = ".omo/notepads";
function record7(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
function text6(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
function readBoulderState(directory) {
  const path = resolve16(directory, BOULDER_STATE_PATH);
  if (!existsSync19(path))
    return;
  try {
    const parsed = record7(JSON.parse(readFileSync9(path, "utf8")));
    if (!parsed)
      return;
    return {
      ...text6(parsed.active_plan) ? { active_plan: text6(parsed.active_plan) } : {},
      ...text6(parsed.plan_name) ? { plan_name: text6(parsed.plan_name) } : {},
      ...text6(parsed.status) ? { status: text6(parsed.status) } : {},
      ...text6(parsed.started_at) ? { started_at: text6(parsed.started_at) } : {},
      ...text6(parsed.ended_at) ? { ended_at: text6(parsed.ended_at) } : {},
      ...typeof parsed.elapsed_ms === "number" ? { elapsed_ms: parsed.elapsed_ms } : {},
      ...text6(parsed.agent) ? { agent: text6(parsed.agent) } : {},
      ...text6(parsed.worktree_path) ? { worktree_path: text6(parsed.worktree_path) } : {},
      ...Array.isArray(parsed.session_ids) ? { session_ids: parsed.session_ids.filter((id) => typeof id === "string") } : {}
    };
  } catch {
    return;
  }
}
function parsePlanProgress(plan) {
  const lines = plan.split(/\r?\n/);
  let total = 0;
  let completed = 0;
  let nextTask;
  for (const line of lines) {
    const match = /^\s*[-*]\s+\[([ xX])\]\s+(.+?)\s*$/.exec(line);
    if (!match)
      continue;
    total += 1;
    if ((match[1] ?? "").toLowerCase() === "x") {
      completed += 1;
    } else if (!nextTask) {
      nextTask = (match[2] ?? "").replace(/[*_\`]/g, "").slice(0, 120);
    }
  }
  return {
    total,
    completed,
    ...nextTask ? { nextTask } : {}
  };
}
function resolvePlanPath(directory, state) {
  const plan = state.active_plan;
  if (!plan)
    return;
  return isAbsolute5(plan) ? plan : resolve16(directory, plan);
}
function displayPath(directory, path) {
  const rel = relative5(directory, path);
  return rel && !rel.startsWith("..") && !isAbsolute5(rel) ? rel.replace(/\\/g, "/") : path;
}
function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0)
    return "0s";
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds % 3600 / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0)
    return hours + "h " + minutes + "m " + seconds + "s";
  if (minutes > 0)
    return minutes + "m " + seconds + "s";
  return seconds + "s";
}
function formatBoulderContext(state, directory, now = Date.now()) {
  const status = (state.status ?? "active").toLowerCase();
  if (status === "completed" || status === "abandoned")
    return;
  const planPath = resolvePlanPath(directory, state);
  const planName = state.plan_name ?? (planPath ? basename4(planPath) : undefined);
  if (!planPath && !planName)
    return;
  const lines = ["<Boulder_Context>", "## Active work plan (boulder)"];
  if (planPath)
    lines.push("Plan: " + displayPath(directory, planPath));
  let progress;
  if (planPath && existsSync19(planPath)) {
    try {
      progress = parsePlanProgress(readFileSync9(planPath, "utf8"));
    } catch {
      progress = undefined;
    }
  }
  if (progress && progress.total > 0) {
    lines.push("Progress: " + progress.completed + "/" + progress.total + " tasks complete");
    if (progress.nextTask)
      lines.push("Next task: " + progress.nextTask);
  } else {
    lines.push("Progress: unknown (plan file missing or has no checkbox tasks)");
  }
  lines.push("Status: " + status);
  if (state.started_at)
    lines.push("Started: " + state.started_at);
  if (typeof state.elapsed_ms === "number")
    lines.push("Elapsed: " + formatDuration(state.elapsed_ms));
  if (state.worktree_path)
    lines.push("Worktree: " + state.worktree_path);
  const notepadName = (planName ?? "work").replace(/\.md$/i, "");
  lines.push("Notepad: " + NOTEPAD_DIR + "/" + notepadName + "/");
  lines.push("");
  lines.push("Continue from the first unchecked task in the plan. Read the plan before acting.");
  lines.push("Append learnings to the notepad with the notepad_write_priority / notepad_write_working / notepad_write_manual tools " + "or the edit tool. Never overwrite notepad files with write.");
  lines.push("</Boulder_Context>");
  return lines.join(`
`);
}
function isNotepadPath(filePath) {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  for (const root of [".omo/notepads", ".sisyphus/notepads"]) {
    if (normalized === root)
      return true;
    if (normalized.startsWith(root + "/"))
      return true;
    if (normalized.includes("/" + root + "/"))
      return true;
  }
  return false;
}
function notepadWriteError(filePath) {
  return "Refused: Write to " + filePath + " is blocked because notepad files are append-only and Write would " + "destroy history. Use notepad_write_priority / notepad_write_working / notepad_write_manual or the edit tool instead.";
}

// src/notepad.ts
var NOTEPAD_SECTIONS = ["priority", "working", "manual"];
var NOTEPAD_LIMITS = {
  priority: 4000,
  working: 12000,
  manual: 20000
};
function text7(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
function record8(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
function safePlanName(name) {
  const value = text7(name);
  if (!value)
    return;
  const base = basename5(value.replace(/\\/g, "/")).replace(/\.md$/i, "");
  const safe = base.replace(/[^A-Za-z0-9._-]/g, "_");
  return safe || undefined;
}
function resolvePlanName(directory, input) {
  const explicit = safePlanName(text7(input.plan));
  if (explicit)
    return explicit;
  const state = readBoulderState(directory);
  const fromState = safePlanName(state?.plan_name) ?? safePlanName(state?.active_plan);
  if (fromState)
    return fromState;
  return "work";
}
function notepadDir(directory, plan) {
  return resolve17(directory, NOTEPAD_DIR, plan);
}
function sectionPath(directory, plan, section) {
  return resolve17(notepadDir(directory, plan), section + ".md");
}
function readSection(path) {
  if (!existsSync20(path))
    return "";
  try {
    return readFileSync10(path, "utf8");
  } catch {
    return "";
  }
}
function trimToLimit(content, max) {
  if (content.length <= max)
    return { text: content, removed: 0 };
  const cut = content.length - max;
  const next = content.slice(cut).replace(/^\r?\n/, "");
  return { text: next, removed: cut };
}
function appendSection(path, chunk, max) {
  mkdirSync3(dirname13(path), { recursive: true });
  const before = readSection(path);
  const prefix = before && !before.endsWith(`
`) ? `
` : "";
  const next = before + prefix + chunk.trimEnd() + `
`;
  const trimmed = trimToLimit(next, max);
  writeFileSync4(path, trimmed.text);
  return { added: chunk.length, removed: trimmed.removed };
}
function sectionStats(path, max) {
  const content = readSection(path);
  return {
    chars: content.length,
    lines: content ? content.split(/\r?\n/).filter((l) => l.length > 0).length : 0,
    limit: max,
    over: Math.max(0, content.length - max)
  };
}
async function runNotepadRead(raw, contextSessionID, ctx) {
  const input = record8(raw) ?? {};
  const directory = await ctx.directoryFor(contextSessionID);
  const plan = resolvePlanName(directory, input);
  const parts = ["# Notepad: " + plan];
  for (const section of NOTEPAD_SECTIONS) {
    const path = sectionPath(directory, plan, section);
    const content = readSection(path);
    parts.push("", "## " + section + " (" + content.length + "/" + NOTEPAD_LIMITS[section] + ")", content.trimEnd() || "(empty)");
  }
  return parts.join(`
`);
}
async function runNotepadWrite(section, raw, contextSessionID, ctx) {
  const input = record8(raw) ?? {};
  const content = text7(input.text) ?? (typeof input.content === "string" ? input.content : undefined);
  if (!content)
    return "[ERROR] text is required.";
  const directory = await ctx.directoryFor(contextSessionID);
  const plan = resolvePlanName(directory, input);
  const path = sectionPath(directory, plan, section);
  try {
    const result = appendSection(path, content, NOTEPAD_LIMITS[section]);
    const stats = sectionStats(path, NOTEPAD_LIMITS[section]);
    return "Appended to " + section + " notepad for " + plan + `.
` + "Chars: " + stats.chars + "/" + stats.limit + (result.removed > 0 ? " (trimmed " + result.removed + " old chars)" : "") + `
Path: ` + path;
  } catch (error) {
    return "[ERROR] Failed to write notepad: " + (error instanceof Error ? error.message : String(error));
  }
}
async function runNotepadPrune(raw, contextSessionID, ctx) {
  const input = record8(raw) ?? {};
  const directory = await ctx.directoryFor(contextSessionID);
  const plan = resolvePlanName(directory, input);
  const rows = [];
  for (const section of NOTEPAD_SECTIONS) {
    const path = sectionPath(directory, plan, section);
    const before = readSection(path);
    const trimmed = trimToLimit(before, NOTEPAD_LIMITS[section]);
    if (trimmed.removed > 0) {
      try {
        writeFileSync4(path, trimmed.text);
      } catch (error) {
        rows.push(section + ": error " + (error instanceof Error ? error.message : String(error)));
        continue;
      }
    }
    rows.push(section + ": " + before.length + " -> " + trimmed.text.length + " chars (removed " + trimmed.removed + ")");
  }
  return "Pruned notepad for " + plan + `:
` + rows.join(`
`);
}
async function runNotepadStats(raw, contextSessionID, ctx) {
  const input = record8(raw) ?? {};
  const directory = await ctx.directoryFor(contextSessionID);
  const plan = resolvePlanName(directory, input);
  const out = { plan, directory: notepadDir(directory, plan), sections: {} };
  const sections = {};
  for (const section of NOTEPAD_SECTIONS) {
    sections[section] = sectionStats(sectionPath(directory, plan, section), NOTEPAD_LIMITS[section]);
  }
  out.sections = sections;
  return JSON.stringify(out, null, 2);
}
function notepadTools(ctx) {
  const readInput = {
    type: "object",
    properties: {
      plan: { type: "string", description: "Plan name; defaults to the active boulder plan" }
    },
    additionalProperties: false
  };
  const writeInput = {
    type: "object",
    properties: {
      plan: { type: "string", description: "Plan name; defaults to the active boulder plan" },
      text: { type: "string", description: "Text to append to the notepad section" }
    },
    required: ["text"],
    additionalProperties: false
  };
  const makeWrite = (section, description) => ({
    name: "notepad_write_" + section,
    description,
    input: writeInput,
    options: { codemode: true },
    execute: async (input, context) => {
      const sessionID = text7(context?.sessionID);
      return { content: await runNotepadWrite(section, input, sessionID, ctx) };
    }
  });
  return [
    {
      name: "notepad_read",
      description: "Read the plan's notepad: priority, working, and manual sections with their character counts.",
      input: readInput,
      options: { codemode: true },
      execute: async (input, context) => {
        const sessionID = text7(context?.sessionID);
        return { content: await runNotepadRead(input, sessionID, ctx) };
      }
    },
    makeWrite("priority", "Append to the priority notepad section (most important findings, capped at 4000 chars)."),
    makeWrite("working", "Append to the working notepad section (task notes and progress, capped at 12000 chars)."),
    makeWrite("manual", "Append to the manual notepad section (reference notes, capped at 20000 chars)."),
    {
      name: "notepad_prune",
      description: "Trim each notepad section to its character limit, keeping the newest content.",
      input: readInput,
      options: { codemode: true },
      execute: async (input, context) => {
        const sessionID = text7(context?.sessionID);
        return { content: await runNotepadPrune(input, sessionID, ctx) };
      }
    },
    {
      name: "notepad_stats",
      description: "Show notepad character and line counts for each section, and how far over the limit they are.",
      input: readInput,
      options: { codemode: true },
      execute: async (input, context) => {
        const sessionID = text7(context?.sessionID);
        return { content: await runNotepadStats(input, sessionID, ctx) };
      }
    }
  ];
}

// src/rules.ts
import { existsSync as existsSync21, readdirSync as readdirSync4, readFileSync as readFileSync11 } from "fs";
import { relative as relative6, resolve as resolve18 } from "path";
function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match)
    return { meta: {}, body: text };
  const meta = {};
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0)
      continue;
    const key = line.slice(0, idx).trim();
    const rawValue = line.slice(idx + 1).trim();
    if (rawValue === "true") {
      meta[key] = true;
      continue;
    }
    if (rawValue === "false") {
      meta[key] = false;
      continue;
    }
    const isArray = rawValue.startsWith("[") && rawValue.endsWith("]");
    const value = isArray ? rawValue.slice(1, -1) : rawValue;
    const list = value.split(",").map((v) => v.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
    meta[key] = list.length > 1 || isArray || ["globs", "paths"].includes(key) ? list : list[0] ?? "";
  }
  return { meta, body: text.slice(match[0].length).trim() };
}
function loadRules(directory) {
  const out = [];
  for (const dirName of [".omo/rules", ".claude/rules"]) {
    const dir = resolve18(directory, dirName);
    if (!existsSync21(dir))
      continue;
    let names = [];
    try {
      names = readdirSync4(dir).filter((n) => n.toLowerCase().endsWith(".md")).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      try {
        const path = resolve18(dir, name);
        const text = readFileSync11(path, "utf8");
        const { meta, body } = parseFrontmatter(text);
        const rawGlobs = meta.globs ?? meta.paths;
        const globs = Array.isArray(rawGlobs) ? rawGlobs : typeof rawGlobs === "string" ? [rawGlobs] : [];
        out.push({
          path,
          name,
          alwaysApply: meta.alwaysApply === true || meta.alwaysApply === "true",
          globs,
          body
        });
      } catch {}
    }
  }
  return out;
}
function globToRegExp(glob) {
  const normalized = glob.replace(/\\/g, "/").replace(/^\.\//, "");
  let out = "";
  for (let i = 0;i < normalized.length; i += 1) {
    const c = normalized[i];
    if (c === "*") {
      if (normalized[i + 1] === "*") {
        if (normalized[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (c === "?") {
      out += ".";
    } else {
      out += c.replace(/[.+^$()|[\]\\{}]/g, "\\$&");
    }
  }
  return new RegExp("^" + out + "$");
}
function collectPaths(messages) {
  if (!Array.isArray(messages))
    return [];
  const paths = new Set;
  const tail = messages.slice(-24);
  for (const message of tail) {
    let json = "";
    try {
      json = JSON.stringify(message);
    } catch {
      continue;
    }
    const re = /"((?:[^"\\]|\\.)*\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|rb|php|cs|cpp|c|h|md|json|yaml|yml|css|scss|html|vue|svelte|sh|ps1))"/gi;
    let match;
    while ((match = re.exec(json)) && paths.size < 80) {
      const value = (match[1] ?? "").replace(/\\/g, "/");
      if (value && value.length < 300)
        paths.add(value);
    }
  }
  return [...paths];
}
function formatRulesContext(directory, messages) {
  const rules = loadRules(directory);
  if (rules.length === 0)
    return;
  const files = collectPaths(messages);
  const matched = rules.filter((rule) => {
    if (rule.alwaysApply)
      return true;
    if (rule.globs.length === 0)
      return false;
    return rule.globs.some((glob) => {
      const re = globToRegExp(glob);
      return files.some((file) => {
        const rel = relative6(directory, resolve18(directory, file)).replace(/\\/g, "/");
        return re.test(file) || re.test(rel);
      });
    });
  });
  if (matched.length === 0)
    return;
  const lines = ["<Project_Rules>", "## Project rules"];
  let budget = 4000;
  for (const rule of matched) {
    const body = rule.body.length > budget ? rule.body.slice(0, budget) + `
... (truncated)` : rule.body;
    lines.push("", "### " + rule.name, body);
    budget -= body.length;
    if (budget <= 0)
      break;
  }
  lines.push("</Project_Rules>");
  return lines.join(`
`);
}

// src/goal.ts
import { existsSync as existsSync22, mkdirSync as mkdirSync4, readdirSync as readdirSync5, readFileSync as readFileSync12, renameSync as renameSync3, unlinkSync, writeFileSync as writeFileSync5 } from "fs";
import { dirname as dirname14, isAbsolute as isAbsolute6, relative as relative7, resolve as resolve19 } from "path";
var GOAL_STATE_PATH = ".omo/goal.json";
var GOAL_DIR = ".omo/goal";
var GOAL_VERSION = 1;
var OPEN_GOAL_STATUSES = ["active", "blocked", "partial"];
var PAUSED_GOAL_STATUS = "paused";
var CLOSED_GOAL_STATUSES = ["completed", "cancelled"];
var GOAL_STATUSES = [...OPEN_GOAL_STATUSES, PAUSED_GOAL_STATUS, ...CLOSED_GOAL_STATUSES];
var DELIVERY_MODES = ["direct", "make-pr", "ship"];
function record9(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
function text8(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
function strings(value) {
  if (!Array.isArray(value))
    return [];
  const out = [];
  for (const entry of value) {
    const item = text8(entry);
    if (item)
      out.push(item);
  }
  return out;
}
function isGoalStatus(value) {
  return typeof value === "string" && GOAL_STATUSES.includes(value);
}
function isDeliveryMode(value) {
  return typeof value === "string" && DELIVERY_MODES.includes(value);
}
function isOpenGoal(status) {
  return status !== undefined && OPEN_GOAL_STATUSES.includes(status);
}
function normalizeGoal(value) {
  const raw = record9(value);
  if (!raw)
    return;
  const goalID = text8(raw.goal_id);
  const sessionID = text8(raw.session_id);
  const objective = text8(raw.objective);
  if (!goalID || !sessionID || !objective)
    return;
  const status = isGoalStatus(raw.status) ? raw.status : "active";
  const delivery = isDeliveryMode(raw.delivery_mode) ? raw.delivery_mode : "direct";
  const created = text8(raw.created_at) ?? new Date(0).toISOString();
  return {
    goal_id: goalID,
    session_id: sessionID,
    objective,
    ...text8(raw.plan_path) ? { plan_path: text8(raw.plan_path) } : {},
    delivery_mode: delivery,
    verification: strings(raw.verification),
    status,
    created_at: created,
    updated_at: text8(raw.updated_at) ?? created,
    ...text8(raw.reason) ? { reason: text8(raw.reason) } : {}
  };
}
function goalFileName(sessionID) {
  return sessionID.replace(/[^A-Za-z0-9._-]/g, "_") + ".json";
}
function goalFilePath(directory, sessionID) {
  return sessionID ? resolve19(directory, GOAL_DIR, goalFileName(sessionID)) : resolve19(directory, GOAL_STATE_PATH);
}
function parseGoalText(text) {
  const goals = {};
  try {
    const parsed = record9(JSON.parse(text));
    if (!parsed)
      return goals;
    for (const [key, value] of Object.entries(record9(parsed.goals) ?? {})) {
      const goal = normalizeGoal(value);
      if (goal)
        goals[key] = goal;
    }
  } catch {}
  return goals;
}
function readOneGoalFile(directory, sessionID) {
  const own = goalFilePath(directory, sessionID);
  let found;
  if (existsSync22(own)) {
    const goals = parseGoalText(readFileSync12(own, "utf8"));
    found = goals[sessionID] ?? Object.values(goals)[0];
  }
  if (!found) {
    const legacy = goalFilePath(directory);
    if (existsSync22(legacy)) {
      const goals = parseGoalText(readFileSync12(legacy, "utf8"));
      found = goals[sessionID];
    }
  }
  return { version: GOAL_VERSION, goals: found ? { [sessionID]: found } : {} };
}
function readGoalFile(directory, sessionID) {
  if (sessionID)
    return readOneGoalFile(directory, sessionID);
  const goals = {};
  const legacy = goalFilePath(directory);
  if (existsSync22(legacy)) {
    try {
      Object.assign(goals, parseGoalText(readFileSync12(legacy, "utf8")));
    } catch {}
  }
  const dir = resolve19(directory, GOAL_DIR);
  if (existsSync22(dir)) {
    try {
      for (const name of readdirSync5(dir)) {
        if (!name.endsWith(".json"))
          continue;
        const goalsInFile = parseGoalText(readFileSync12(resolve19(dir, name), "utf8"));
        for (const [key, goal] of Object.entries(goalsInFile)) {
          const existing = goals[key];
          if (!existing || goal.updated_at >= existing.updated_at)
            goals[key] = goal;
        }
      }
    } catch {}
  }
  return { version: GOAL_VERSION, goals };
}
function writeAtomic(path, content) {
  mkdirSync4(dirname14(path), { recursive: true });
  const temp = path + "." + process.pid + "." + Date.now() + ".tmp";
  writeFileSync5(temp, content);
  try {
    renameSync3(temp, path);
  } catch {
    try {
      unlinkSync(path);
    } catch {}
    renameSync3(temp, path);
  }
}
function writeGoalFile(directory, file, sessionID) {
  if (!sessionID) {
    writeAtomic(goalFilePath(directory), JSON.stringify({ version: GOAL_VERSION, goals: file.goals }, null, 2) + `
`);
    return;
  }
  const goal = file.goals[sessionID] ?? Object.values(file.goals).find((g) => g.session_id === sessionID);
  const path = goalFilePath(directory, sessionID);
  if (!goal) {
    if (existsSync22(path)) {
      try {
        unlinkSync(path);
      } catch {}
    }
    return;
  }
  writeAtomic(path, JSON.stringify({ version: GOAL_VERSION, goals: { [sessionID]: goal } }, null, 2) + `
`);
}
function deleteGoal(directory, sessionID) {
  let removed = false;
  const own = goalFilePath(directory, sessionID);
  if (existsSync22(own)) {
    try {
      unlinkSync(own);
      removed = true;
    } catch {}
  }
  const legacy = goalFilePath(directory);
  if (existsSync22(legacy)) {
    try {
      const goals = parseGoalText(readFileSync12(legacy, "utf8"));
      if (goals[sessionID]) {
        delete goals[sessionID];
        writeAtomic(legacy, JSON.stringify({ version: GOAL_VERSION, goals }, null, 2) + `
`);
        removed = true;
      }
    } catch {}
  }
  return removed;
}
function goalForSession(file, sessionID) {
  if (!sessionID)
    return;
  return file.goals[sessionID];
}
function listGoals(file) {
  return Object.values(file.goals).sort((a, b) => b.created_at.localeCompare(a.created_at));
}
function newGoalID() {
  const random = Math.random().toString(36).slice(2, 10);
  return "goal_" + Date.now().toString(36) + random;
}
function createGoal(file, sessionID, input, now = new Date().toISOString()) {
  if (!sessionID)
    return { ok: false, error: "create_goal needs a session; none was provided" };
  const objective = text8(input.objective);
  if (!objective)
    return { ok: false, error: "objective is required and must be a non-empty string" };
  const deliveryRaw = text8(input.delivery_mode) ?? "direct";
  if (!isDeliveryMode(deliveryRaw)) {
    return { ok: false, error: "delivery_mode must be one of: " + DELIVERY_MODES.join(", ") };
  }
  const existing = file.goals[sessionID];
  if (existing && isOpenGoal(existing.status)) {
    return {
      ok: false,
      error: "This session already has an open goal (" + existing.goal_id + ", status " + existing.status + "). Close it with update_goal before registering another.",
      existing
    };
  }
  const goal = {
    goal_id: newGoalID(),
    session_id: sessionID,
    objective,
    ...text8(input.plan_path) ? { plan_path: text8(input.plan_path) } : {},
    delivery_mode: deliveryRaw,
    verification: strings(input.verification),
    status: "active",
    created_at: now,
    updated_at: now
  };
  file.goals[sessionID] = goal;
  return { ok: true, goal };
}
function updateGoal(file, sessionID, input, now = new Date().toISOString()) {
  const goalID = text8(input.goal_id);
  const status = text8(input.status);
  if (!goalID)
    return { ok: false, error: "goal_id is required" };
  if (!status || !isGoalStatus(status)) {
    return { ok: false, error: "status must be one of: " + GOAL_STATUSES.join(", ") };
  }
  const owner = Object.entries(file.goals).find(([, goal]) => goal.goal_id === goalID);
  if (!owner)
    return { ok: false, error: "no goal with id " + goalID };
  const [key, current] = owner;
  if (sessionID && key !== sessionID) {
    return { ok: false, error: "goal " + goalID + " belongs to another session", current };
  }
  const reason = text8(input.reason);
  const { reason: _previousReason, ...rest } = current;
  const next = {
    ...rest,
    status,
    updated_at: now,
    ...reason ? { reason } : {}
  };
  file.goals[key] = next;
  return { ok: true, goal: next };
}
function displayPath2(directory, path) {
  const target = isAbsolute6(path) ? path : resolve19(directory, path);
  const rel = relative7(directory, target);
  return rel && !rel.startsWith("..") && !isAbsolute6(rel) ? rel.replace(/\\/g, "/") : path;
}
function formatGoalContext(goal, directory) {
  if (!isOpenGoal(goal.status))
    return;
  const lines = ["<Goal_Context>", "## Session goal"];
  if (goal.plan_path) {
    const planPath = displayPath2(directory, goal.plan_path);
    lines.push("Plan: " + planPath);
    const absolute = isAbsolute6(goal.plan_path) ? goal.plan_path : resolve19(directory, goal.plan_path);
    if (existsSync22(absolute)) {
      try {
        const progress = parsePlanProgress(readFileSync12(absolute, "utf8"));
        if (progress.total > 0) {
          lines.push("Progress: " + progress.completed + "/" + progress.total + " tasks complete");
          if (progress.nextTask)
            lines.push("Next task: " + progress.nextTask);
        }
      } catch {}
    }
  }
  lines.push("Objective: " + goal.objective);
  lines.push("Delivery: " + goal.delivery_mode);
  lines.push("Status: " + goal.status);
  if (goal.status !== "active" && goal.reason)
    lines.push("Reason: " + goal.reason);
  if (goal.verification.length > 0) {
    lines.push("Done when:");
    for (const item of goal.verification)
      lines.push("- " + item);
  }
  lines.push("");
  if (goal.status === "active") {
    lines.push("This goal is still open. Keep working toward it; do not drift to unrelated work.");
  } else {
    lines.push("This goal is " + goal.status + ": it is not finished. Report the gap rather than claiming completion.");
  }
  lines.push("</Goal_Context>");
  return lines.join(`
`);
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/infer-extension.ts
import { lstatSync as lstatSync5, readdirSync as readdirSync6 } from "fs";
import { join as join9 } from "path";
var SKIP_DIRECTORIES2 = new Set(["node_modules", ".git", "dist", "build", ".next", "out"]);
var MAX_SCAN_ENTRIES = 500;
function inferExtensionFromDirectory(directory) {
  const extensionCounts = new Map;
  let scanned = 0;
  function walk(dir) {
    if (scanned >= MAX_SCAN_ENTRIES)
      return;
    let entries;
    try {
      entries = readdirSync6(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (scanned >= MAX_SCAN_ENTRIES)
        return;
      const fullPath = join9(dir, entry);
      let stat;
      try {
        stat = lstatSync5(fullPath);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink())
        continue;
      scanned++;
      if (stat.isDirectory()) {
        if (!SKIP_DIRECTORIES2.has(entry)) {
          walk(fullPath);
        }
      } else if (stat.isFile()) {
        const ext = effectiveExtension(fullPath);
        if (ext && ext in EXT_TO_LANG) {
          extensionCounts.set(ext, (extensionCounts.get(ext) ?? 0) + 1);
        }
      }
    }
  }
  walk(directory);
  if (extensionCounts.size === 0)
    return null;
  let maxExt = "";
  let maxCount = 0;
  for (const [ext, count] of extensionCounts) {
    if (count > maxCount) {
      maxCount = count;
      maxExt = ext;
    }
  }
  return maxExt || null;
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/utils.ts
var RUST_SRC_REPAIR_MESSAGE = [
  "rust-analyzer exited while loading Rust standard library sources.",
  "",
  "Repair rust-src for the active toolchain:",
  "  rustup component remove rust-src",
  "  rustup component add rust-src"
];
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}
function formatKnownLspStartupFailure(error) {
  if (!(error instanceof LspProcessExitedError))
    return null;
  if (error.serverId !== "rust")
    return null;
  const details = error.stderrTail ?? error.message;
  const lowerDetails = details.toLowerCase();
  const isRustSrcFailure = lowerDetails.includes("rust-src") && (lowerDetails.includes("failed to install component") || lowerDetails.includes("detected conflict") || lowerDetails.includes("can't load standard library") || lowerDetails.includes("try installing") || lowerDetails.includes("sysroot"));
  if (!isRustSrcFailure)
    return null;
  return [...RUST_SRC_REPAIR_MESSAGE, "", "Original stderr tail:", details].join(`
`);
}
function handleMissingDependencyError(error) {
  const knownStartupFailure = formatKnownLspStartupFailure(error);
  if (knownStartupFailure)
    return knownStartupFailure;
  const message = errorMessage(error);
  return message.includes("NOT INSTALLED") || message.includes("No LSP server configured") ? message : null;
}
// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/missing-dependency-result.ts
function missingDependencyResult(error, details) {
  const message = handleMissingDependencyError(error);
  if (!message)
    return null;
  return {
    content: [{ type: "text", text: message }],
    details: {
      ...details,
      error: message,
      errorKind: "missing_dependency",
      ...availabilityDetails(error)
    }
  };
}
function availabilityDetails(error) {
  const availability = missingDependencyAvailability(error);
  return availability === null ? {} : { availability };
}
function missingDependencyAvailability(error) {
  if (!(error instanceof LspServerLookupError) || error.lookup === undefined)
    return null;
  const context = lspRequestContext();
  switch (error.lookup.status) {
    case "not_configured":
      return {
        kind: "not_configured",
        extension: error.lookup.extension,
        availableServers: [...error.lookup.availableServers],
        projectConfigPaths: [...context.projectConfigPaths],
        userConfigPath: context.userConfigPath,
        installDecisionTool: context.capabilities.installDecisionTool
      };
    case "not_installed":
      return {
        kind: "not_installed",
        serverId: error.lookup.server.id,
        command: [...error.lookup.server.command],
        extensions: [...error.lookup.server.extensions],
        installHint: error.lookup.installHint,
        installDecisionTool: context.capabilities.installDecisionTool,
        installDecisionsPath: context.installDecisionsPath,
        decision: loadInstallDecision(error.lookup.server.id)?.decision ?? null
      };
    default: {
      const exhaustive = error.lookup;
      return exhaustive;
    }
  }
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/bun-command-output.ts
import { resolve as resolve20 } from "path";
var TSC_LINE = /^(.+?)\((\d+),(\d+)\): (error|warning|message) (TS\d+): (.*)$/;
var TSC_SEVERITY = { error: 1, warning: 2, message: 3 };
function parseBunCheckOutput(stdout, cwd) {
  const results = [];
  for (const line of stdout.split(/\r?\n/)) {
    const match = TSC_LINE.exec(line);
    if (match) {
      const [, path, lineNumber, column, severity, code, message] = match;
      const start = { line: Number(lineNumber) - 1, character: Number(column) - 1 };
      results.push({
        file: resolve20(cwd, path ?? ""),
        diagnostic: {
          range: { start, end: start },
          severity: TSC_SEVERITY[severity ?? "error"] ?? 1,
          code: code ?? "",
          source: "bun check",
          message: message ?? ""
        }
      });
      continue;
    }
    const previous = results[results.length - 1];
    if (previous !== undefined && /^\s+\S/.test(line)) {
      previous.diagnostic.message = `${previous.diagnostic.message}
${line.trim()}`;
    }
  }
  return results;
}
function parseBunLintJson(stdout) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return;
  }
  if (!Array.isArray(parsed))
    return;
  const results = [];
  for (const entry of parsed) {
    if (entry === null || typeof entry !== "object")
      continue;
    const filePath = entry.filePath;
    const messages = entry.messages;
    if (typeof filePath !== "string" || !Array.isArray(messages))
      continue;
    for (const raw of messages) {
      const start = { line: Math.max(0, (raw.line ?? 1) - 1), character: Math.max(0, (raw.column ?? 1) - 1) };
      const end = {
        line: raw.endLine === undefined ? start.line : Math.max(0, raw.endLine - 1),
        character: raw.endColumn === undefined ? start.character : Math.max(0, raw.endColumn - 1)
      };
      results.push({
        file: filePath,
        diagnostic: {
          range: { start, end },
          severity: raw.severity === 2 ? 1 : 2,
          ...raw.ruleId ? { code: raw.ruleId } : {},
          source: "bun lint",
          message: raw.message ?? ""
        }
      });
    }
  }
  return results;
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/bun-project-checks.ts
import { spawn as spawn2 } from "child_process";
import { existsSync as existsSync23, mkdtempSync as mkdtempSync2, readFileSync as readFileSync13, rmSync as rmSync3, statSync as statSync5, writeFileSync as writeFileSync6 } from "fs";
import { homedir as homedir2, tmpdir as tmpdir2 } from "os";
import { dirname as dirname15, join as join10, resolve as resolve21 } from "path";
var BUN_LOCKFILES = ["bun.lock", "bun.lockb", "bunfig.toml"];
var RUNNABLE_EXTENSIONS = [".tsx", ".ts", ".jsx", ".cts", ".cjs", ".js", ".mjs", ".mts"];
var BIN_SUFFIXES = process.platform === "win32" ? [".exe", ".bunx", ".cmd", ""] : [""];
var PROBE_TIMEOUT_MS = 1e4;
var UNFORMATTED_PROBE = `const a=1
`;
var probeCache = new Map;
function findBunProjectRoot(start, home = homedir2()) {
  const stopAt = resolve21(home);
  let dir = resolve21(start);
  for (;; ) {
    if (dir === stopAt)
      return;
    if (BUN_LOCKFILES.some((name) => existsSync23(join10(dir, name))))
      return dir;
    if (packageManagerIsBun(join10(dir, "package.json")))
      return dir;
    if (existsSync23(join10(dir, ".git")))
      return;
    const parent = dirname15(dir);
    if (parent === dir)
      return;
    dir = parent;
  }
}
function packageManagerIsBun(packageJsonPath) {
  const manifest = readJsonObject(packageJsonPath);
  const packageManager = manifest?.["packageManager"];
  return typeof packageManager === "string" && packageManager.startsWith("bun@");
}
function readJsonObject(path) {
  if (!existsSync23(path))
    return;
  try {
    const parsed = JSON.parse(readFileSync13(path, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return;
  }
}
function isFile(path) {
  try {
    return statSync5(path).isFile();
  } catch {
    return false;
  }
}
function isDirectory(path) {
  try {
    return statSync5(path).isDirectory();
  } catch {
    return false;
  }
}
function projectShadowsBunCommand(command, cwd) {
  const packageJsonDir = nearestPackageJsonDir(cwd);
  if (packageJsonDir !== undefined) {
    const scripts = readJsonObject(join10(packageJsonDir, "package.json"))?.["scripts"];
    if (scripts !== null && typeof scripts === "object" && typeof scripts[command] === "string") {
      return true;
    }
  }
  if (command === "check")
    return false;
  const base = join10(cwd, command);
  if (isFile(base) || RUNNABLE_EXTENSIONS.some((extension) => isFile(`${base}${extension}`)))
    return true;
  if (isDirectory(base) && (isFile(join10(base, "package.json")) || RUNNABLE_EXTENSIONS.some((extension) => isFile(join10(base, `index${extension}`))))) {
    return true;
  }
  let dir = resolve21(cwd);
  for (;; ) {
    if (BIN_SUFFIXES.some((suffix) => existsSync23(join10(dir, "node_modules", ".bin", `${command}${suffix}`))))
      return true;
    const parent = dirname15(dir);
    if (parent === dir)
      return false;
    dir = parent;
  }
}
function nearestPackageJsonDir(start) {
  let dir = resolve21(start);
  for (;; ) {
    if (existsSync23(join10(dir, "package.json")))
      return dir;
    const parent = dirname15(dir);
    if (parent === dir)
      return;
    dir = parent;
  }
}
function binaryIdentity(bunPath) {
  try {
    const stats = statSync5(bunPath);
    return `${stats.mtimeMs}:${stats.size}`;
  } catch {
    return "missing";
  }
}
function bunHasCommand(bunPath, command, timeoutMs = PROBE_TIMEOUT_MS) {
  const key = `${bunPath}\x00${binaryIdentity(bunPath)}\x00${command}`;
  const cached = probeCache.get(key);
  if (cached !== undefined)
    return cached;
  const probe = probeOnce(bunPath, command, timeoutMs).then((answer) => {
    if (answer === undefined)
      probeCache.delete(key);
    return answer === true;
  });
  probeCache.set(key, probe);
  return probe;
}
async function probeOnce(bunPath, command, timeoutMs) {
  const emptyDir = mkdtempSync2(join10(tmpdir2(), "omo-bun-probe-"));
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    const help = await runBunCommand(bunPath, [command, "--help"], emptyDir, timeout);
    if (help.exitCode === null)
      return;
    if (help.exitCode !== 0)
      return false;
    if (command !== "format")
      return true;
    const probeFile = join10(emptyDir, "probe.ts");
    writeFileSync6(probeFile, UNFORMATTED_PROBE);
    const write = await runBunCommand(bunPath, ["format", "--write", "probe.ts"], emptyDir, timeout);
    if (write.exitCode === null)
      return;
    return write.exitCode === 0 && readFileSync13(probeFile, "utf8") !== UNFORMATTED_PROBE;
  } catch {
    return;
  } finally {
    rmSync3(emptyDir, { recursive: true, force: true });
  }
}
async function resolveBunProjectCommand(command, cwd, options = {}) {
  if (findBunProjectRoot(cwd, options.homeDir) === undefined)
    return;
  if (projectShadowsBunCommand(command, cwd))
    return;
  const bunPath = (options.resolveBun ?? defaultResolveBun)(cwd);
  if (!bunPath)
    return;
  return await bunHasCommand(bunPath, command) ? bunPath : undefined;
}
function defaultResolveBun(cwd) {
  return resolveServerBinary(["bun"], cwd);
}
function runBunCommand(bunPath, args, cwd, signal) {
  signal?.throwIfAborted();
  const prepared = createSpawnCommand([bunPath, ...args]);
  return new Promise((resolvePromise, reject) => {
    const child = spawn2(prepared.command, prepared.args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      shell: prepared.shell,
      windowsHide: true,
      detached: process.platform !== "win32"
    });
    const stdout = [];
    const stderr = [];
    const onAbort = () => killProcessTree(child, "SIGKILL");
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (chunk) => stdout.push(chunk));
    child.stderr?.on("data", (chunk) => stderr.push(chunk));
    child.once("error", (error) => {
      signal?.removeEventListener("abort", onAbort);
      reject(error);
    });
    child.once("close", (exitCode) => {
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      resolvePromise({
        exitCode,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8")
      });
    });
  });
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/bun-directory-diagnostics.ts
var TYPESCRIPT_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);
async function runBunDirectoryDiagnostics(absDir, extension, severity, signal, options = {}) {
  if (!TYPESCRIPT_EXTENSIONS.has(extension))
    return;
  const checkBun = await resolveBunProjectCommand("check", absDir, options);
  if (checkBun === undefined)
    return;
  let typecheck;
  try {
    const run = await runBunCommand(checkBun, ["check", "--no-pretty", "."], absDir, signal);
    typecheck = parseBunCheckOutput(run.stdout, absDir);
    const failedWithoutDiagnostics = run.exitCode === 1 && typecheck.length === 0;
    if (run.exitCode !== 0 && run.exitCode !== 1 || failedWithoutDiagnostics)
      return;
  } catch (error) {
    if (signal?.aborted)
      throw error;
    return;
  }
  const header = [`Directory: ${absDir}`, "Typecheck: bun check (files in this directory and everything they import)"];
  const projectCommands = ["bun check"];
  const collected = [...typecheck];
  const lintBun = await resolveBunProjectCommand("lint", absDir, options);
  if (lintBun !== undefined) {
    const lint = await runBunLint(lintBun, absDir, signal);
    header.push(lint.status);
    projectCommands.push("bun lint");
    collected.push(...lint.diagnostics);
  }
  const diagnostics = collected.filter(({ diagnostic }) => filterDiagnosticsBySeverity([diagnostic], severity).length > 0);
  const lines = [...header, `Total diagnostics: ${diagnostics.length}`];
  const shown = diagnostics.slice(0, DEFAULT_MAX_DIAGNOSTICS);
  if (shown.length > 0) {
    lines.push("", ...shown.map(({ file, diagnostic }) => `${file}: ${formatDiagnostic(diagnostic)}`));
    if (diagnostics.length > shown.length) {
      lines.push("", `... (${diagnostics.length - shown.length} more diagnostics not shown)`);
    }
  }
  return { output: lines.join(`
`), diagnostics, projectCommands };
}
async function runBunLint(bunPath, absDir, signal) {
  try {
    const run = await runBunCommand(bunPath, ["lint", "-f", "json", "."], absDir, signal);
    const diagnostics = run.exitCode === 0 || run.exitCode === 1 ? parseBunLintJson(run.stdout) : undefined;
    if (diagnostics !== undefined)
      return { status: "Lint: bun lint", diagnostics };
    const reason = run.stderr.trim().split(/\r?\n/)[0] ?? "";
    return {
      status: `Lint: bun lint could not lint (exit ${run.exitCode ?? "signal"})${reason ? `: ${reason}` : ""}`,
      diagnostics: []
    };
  } catch (error) {
    if (signal?.aborted)
      throw error;
    return {
      status: `Lint: bun lint could not run: ${error instanceof Error ? error.message : String(error)}`,
      diagnostics: []
    };
  }
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/parameters.ts
function requireString(params, key) {
  const value = params[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Missing required string parameter '${key}'`);
  }
  return value;
}
function optionalString(params, key) {
  const value = params[key];
  return typeof value === "string" ? value : undefined;
}
function requireNumber(params, key) {
  const value = params[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Missing required number parameter '${key}'`);
  }
  return value;
}
function optionalNumber(params, key) {
  const value = params[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
function optionalBoolean(params, key) {
  const value = params[key];
  return typeof value === "boolean" ? value : undefined;
}
function severityFilter(params) {
  const value = params["severity"];
  if (value === "error" || value === "warning" || value === "information" || value === "hint" || value === "all") {
    return value;
  }
  return "all";
}
function clientOptions(signal) {
  return signal === undefined ? {} : { signal };
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/result.ts
function text9(text, details, isError = false) {
  return { content: [{ type: "text", text }], details, isError };
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/diagnostics.ts
function asDiagnosticArray(result) {
  if (!result)
    return [];
  if (Array.isArray(result))
    return result;
  return result.items ?? [];
}
async function executeLspDiagnostics(params, signal, bunOptions = {}) {
  const filePath = requireString(params, "filePath");
  const severity = severityFilter(params);
  try {
    const absPath = resolveReadablePathInsideContext(filePath);
    if (isDirectoryPath(absPath)) {
      const extension = inferExtensionFromDirectory(absPath);
      if (!extension) {
        const message = `No supported source files found in directory: ${absPath}`;
        const details = {
          filePath,
          severity,
          mode: "directory",
          diagnostics: [],
          totalDiagnostics: 0,
          truncated: false,
          error: message,
          errorKind: "no_files"
        };
        return text9(message, details);
      }
      const bun = await runBunDirectoryDiagnostics(absPath, extension, severity, signal, bunOptions);
      if (bun !== undefined) {
        const details = {
          filePath,
          severity,
          mode: "directory",
          diagnostics: [...bun.diagnostics],
          totalDiagnostics: bun.diagnostics.length,
          truncated: bun.diagnostics.length > DEFAULT_MAX_DIAGNOSTICS,
          projectCommands: [...bun.projectCommands]
        };
        return text9(bun.output, details);
      }
      const output = await aggregateDiagnosticsForDirectory(absPath, extension, severity, undefined, signal === undefined ? {} : { signal });
      const details = {
        filePath,
        severity,
        mode: "directory",
        diagnostics: [],
        totalDiagnostics: output.totalDiagnostics,
        truncated: false,
        fileFailures: [...output.fileFailures]
      };
      return text9(output.output, details);
    }
    const result = await withLspClient(filePath, async (client, _workspaceRoot, resolvedFilePath) => client.diagnostics(resolvedFilePath, signal), "diagnostics", clientOptions(signal));
    if (result.transientError) {
      const message = result.transientError.message;
      const details = {
        filePath,
        severity,
        mode: "file",
        diagnostics: [],
        totalDiagnostics: 0,
        truncated: false,
        error: message,
        errorKind: result.transientError.kind
      };
      return text9(message, details, true);
    }
    const diagnostics = filterDiagnosticsBySeverity(asDiagnosticArray(result), severity);
    const total = diagnostics.length;
    const truncated = total > DEFAULT_MAX_DIAGNOSTICS;
    const limited = truncated ? diagnostics.slice(0, DEFAULT_MAX_DIAGNOSTICS) : diagnostics;
    const output = total === 0 ? "No diagnostics found" : [
      ...truncated ? [`Found ${total} diagnostics (showing first ${DEFAULT_MAX_DIAGNOSTICS}):`] : [],
      ...limited.map(formatDiagnostic)
    ].join(`
`);
    const details = {
      filePath,
      severity,
      mode: "file",
      diagnostics: diagnostics.map((diagnostic) => ({ file: absPath, diagnostic })),
      totalDiagnostics: total,
      truncated
    };
    return text9(output, details);
  } catch (error) {
    const missingDependency = missingDependencyResult(error, fileFailureDetails(filePath, severity));
    if (missingDependency)
      return missingDependency;
    throw error;
  }
}
function fileFailureDetails(filePath, severity) {
  return { filePath, severity, mode: "file", diagnostics: [], totalDiagnostics: 0, truncated: false };
}
// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/lsp/format-document.ts
import { readFileSync as readFileSync14, renameSync as renameSync4, unlinkSync as unlinkSync2, writeFileSync as writeFileSync7 } from "fs";
var DEFAULT_FORMATTING_OPTIONS = {
  tabSize: 4,
  insertSpaces: false,
  trimTrailingWhitespace: true,
  insertFinalNewline: true,
  trimFinalNewlines: true
};
var UNCHANGED = { status: "unchanged", linesAdded: 0, linesRemoved: 0 };
async function formatDocumentWithClient(client, filePath, options = {}) {
  const edits = await client.formatDocument(filePath, options.formattingOptions ?? DEFAULT_FORMATTING_OPTIONS, options.signal);
  if (edits === null)
    return { status: "unavailable", reason: "capability_not_advertised" };
  if (edits.length === 0)
    return UNCHANGED;
  const before = readFileSync14(filePath, "utf-8");
  const normalized = normalizeTextEdits(before, edits, 0);
  if (normalized.text === before)
    return UNCHANGED;
  writeAtomically(filePath, normalized.text);
  await client.openFile(filePath);
  return {
    status: "formatted",
    ...lineDelta(normalized.edits)
  };
}
function lineDelta(edits) {
  let linesAdded = 0;
  let linesRemoved = 0;
  for (const edit of edits) {
    linesRemoved += edit.range.end.line - edit.range.start.line + 1;
    linesAdded += edit.newText.split(`
`).length;
  }
  return { linesAdded, linesRemoved };
}
function writeAtomically(filePath, content) {
  const tempPath = `${filePath}.omo-format.tmp`;
  writeFileSync7(tempPath, content, "utf-8");
  try {
    renameSync4(tempPath, filePath);
  } catch (error) {
    try {
      unlinkSync2(tempPath);
    } catch {}
    throw error;
  }
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/format.ts
async function executeLspFormat(params, signal) {
  const filePath = requireString(params, "filePath");
  try {
    const result = await withLspClient(filePath, async (client, _workspaceRoot, resolvedFilePath) => formatDocumentWithClient(client, resolvedFilePath, signal === undefined ? {} : { signal }), "format", clientOptions(signal));
    return text9(describeResult(filePath, result), formatDetails(filePath, result));
  } catch (error) {
    const missingDependency = missingDependencyResult(error, {
      filePath,
      status: "unavailable",
      reason: "server_unavailable",
      linesAdded: 0,
      linesRemoved: 0
    });
    if (missingDependency)
      return missingDependency;
    throw error;
  }
}
function formatDetails(filePath, result) {
  if (result.status === "unavailable") {
    return { filePath, status: "unavailable", reason: result.reason, linesAdded: 0, linesRemoved: 0 };
  }
  return {
    filePath,
    status: result.status,
    linesAdded: result.linesAdded,
    linesRemoved: result.linesRemoved
  };
}
function describeResult(filePath, result) {
  if (result.status === "unavailable") {
    return `Formatting unavailable for ${filePath}: the language server does not advertise documentFormattingProvider.`;
  }
  if (result.status === "unchanged") {
    return `Already formatted: ${filePath}`;
  }
  return `Formatted ${filePath} (+${result.linesAdded}/-${result.linesRemoved} lines)`;
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/install-decision.ts
async function executeLspInstallDecision(params) {
  const serverId = requireString(params, "server_id");
  const decision = params["decision"];
  if (!isInstallDecision(decision)) {
    return text9(`Invalid decision '${String(decision)}'. Expected "declined" or "allowed".`, { serverId, errorKind: "invalid_decision" }, true);
  }
  const serverIds = [...new Set(getMergedServers().map((server) => server.id))];
  if (!serverIds.includes(serverId)) {
    const preview = serverIds.slice(0, 20).join(", ");
    return text9(`Unknown LSP server '${serverId}'. Known servers: ${preview}${serverIds.length > 20 ? "..." : ""}`, { serverId, errorKind: "unknown_server" }, true);
  }
  recordInstallDecision(serverId, decision);
  return text9(`Recorded install decision for '${serverId}': ${decision}. ${decisionFollowUp(decision)}`, {
    serverId,
    decision
  });
}
function decisionFollowUp(decision) {
  return decision === "declined" ? "Future LSP lookups for this server stay quiet; proceed without LSP." : "Future LSP lookups keep install instructions without asking the user.";
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/navigation.ts
async function executeLspGotoDefinition(params, signal) {
  const filePath = requireString(params, "filePath");
  const line = requireNumber(params, "line");
  const character = requireNumber(params, "character");
  try {
    const result = await withLspClient(filePath, async (client, _workspaceRoot, resolvedFilePath) => client.definition(resolvedFilePath, line, character, signal), "definition", clientOptions(signal));
    const locations = !result ? [] : Array.isArray(result) ? result : [result];
    const details = { filePath, line, character, locations };
    if (locations.length === 0)
      return text9("No definition found", details);
    return text9(locations.map(formatLocation).join(`
`), details);
  } catch (error) {
    const missingDependency = missingDependencyResult(error, {
      filePath,
      line,
      character,
      locations: []
    });
    if (missingDependency)
      return missingDependency;
    throw error;
  }
}
async function executeLspFindReferences(params, signal) {
  const filePath = requireString(params, "filePath");
  const line = requireNumber(params, "line");
  const character = requireNumber(params, "character");
  const includeDeclaration = optionalBoolean(params, "includeDeclaration") ?? true;
  try {
    const result = await withLspClient(filePath, async (client, _workspaceRoot, resolvedFilePath) => client.references(resolvedFilePath, line, character, includeDeclaration, signal), "references", clientOptions(signal));
    const references = Array.isArray(result) ? result : [];
    const total = references.length;
    const truncated = total > DEFAULT_MAX_REFERENCES;
    const limited = truncated ? references.slice(0, DEFAULT_MAX_REFERENCES) : references;
    const details = {
      filePath,
      line,
      character,
      references,
      totalReferences: total,
      truncated
    };
    if (total === 0)
      return text9("No references found", details);
    const output = [
      ...truncated ? [`Found ${total} references (showing first ${DEFAULT_MAX_REFERENCES}):`] : [],
      ...limited.map(formatLocation)
    ].join(`
`);
    return text9(output, details);
  } catch (error) {
    const missingDependency = missingDependencyResult(error, {
      filePath,
      line,
      character,
      references: [],
      totalReferences: 0,
      truncated: false
    });
    if (missingDependency)
      return missingDependency;
    throw error;
  }
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/rename.ts
async function executeLspPrepareRename(params, signal) {
  const filePath = requireString(params, "filePath");
  const line = requireNumber(params, "line");
  const character = requireNumber(params, "character");
  try {
    const result = await withLspClient(filePath, async (client, _workspaceRoot, resolvedFilePath) => client.prepareRename(resolvedFilePath, line, character, signal), "prepareRename", clientOptions(signal));
    const details = { filePath, line, character, result };
    return text9(formatPrepareRenameResult(result), details);
  } catch (error) {
    const missingDependency = missingDependencyResult(error, {
      filePath,
      line,
      character,
      result: null
    });
    if (missingDependency)
      return missingDependency;
    throw error;
  }
}
async function executeLspRename(params, signal) {
  const filePath = requireString(params, "filePath");
  const line = requireNumber(params, "line");
  const character = requireNumber(params, "character");
  const newName = requireString(params, "newName");
  try {
    const result = await withLspClient(filePath, async (client, _workspaceRoot, resolvedFilePath) => client.rename(resolvedFilePath, line, character, newName, signal), "rename", clientOptions(signal));
    const details = { filePath, line, character, newName, apply: result.apply, edit: result.edit };
    return text9(formatApplyResult(result.apply), details, !result.apply.success);
  } catch (error) {
    const missingDependency = missingDependencyResult(error, {
      filePath,
      line,
      character,
      newName,
      apply: null,
      edit: null
    });
    if (missingDependency)
      return missingDependency;
    throw error;
  }
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/schema.ts
function objectSchema(properties, required = []) {
  return {
    type: "object",
    properties,
    required
  };
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/status.ts
async function executeLspStatus() {
  const servers = getAllServers();
  const snapshots = getLspManager().getSnapshot();
  const installed = servers.filter((server) => server.installed && !server.disabled);
  const configuredLines = servers.map((server) => {
    const state = server.disabled ? "disabled" : server.installed ? "installed" : "missing";
    return `- ${server.id}: ${state}; source=${server.source}; extensions=${server.extensions.join(", ")}`;
  });
  const activeLines = snapshots.map((snapshot) => {
    const state = snapshot.alive ? snapshot.isInitializing ? "initializing" : "alive" : "dead";
    return `- ${snapshot.serverId}: ${state}; root=${snapshot.root}; refs=${snapshot.refCount}`;
  });
  const lines = [
    `Configured LSP servers: ${servers.length}`,
    `Installed LSP servers: ${installed.length}`,
    "",
    ...configuredLines,
    "",
    `Active LSP clients: ${snapshots.length}`,
    ...activeLines
  ];
  return text9(lines.join(`
`), { servers, snapshots });
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/symbols.ts
function isDocumentSymbol(symbol) {
  return "range" in symbol;
}
async function executeLspSymbols(params, signal) {
  const filePath = requireString(params, "filePath");
  const rawScope = optionalString(params, "scope") ?? "document";
  const scope = rawScope === "workspace" ? "workspace" : "document";
  const limit = Math.min(optionalNumber(params, "limit") ?? DEFAULT_MAX_SYMBOLS, DEFAULT_MAX_SYMBOLS);
  try {
    if (scope === "workspace") {
      const query = optionalString(params, "query");
      if (!query) {
        const message = "Error: 'query' is required for workspace scope";
        return text9(message, {
          filePath,
          scope,
          symbols: [],
          totalSymbols: 0,
          truncated: false,
          error: message,
          errorKind: "missing_query"
        });
      }
      const symbols = await withLspClient(filePath, async (client) => client.workspaceSymbols(query, signal), "workspaceSymbols", clientOptions(signal));
      return formatSymbolsResult(filePath, scope, symbols, limit, query);
    }
    const symbols = await withLspClient(filePath, async (client, _workspaceRoot, resolvedFilePath) => client.documentSymbols(resolvedFilePath, signal), "documentSymbols", clientOptions(signal));
    return formatSymbolsResult(filePath, scope, symbols, limit);
  } catch (error) {
    const query = optionalString(params, "query");
    const missingDependency = missingDependencyResult(error, {
      filePath,
      scope,
      symbols: [],
      totalSymbols: 0,
      truncated: false,
      ...query === undefined ? {} : { query }
    });
    if (missingDependency)
      return missingDependency;
    throw error;
  }
}
function formatSymbolsResult(filePath, scope, symbols, limit, query) {
  const total = symbols.length;
  const truncated = total > limit;
  const limited = truncated ? symbols.slice(0, limit) : symbols;
  const details = {
    filePath,
    scope,
    symbols,
    totalSymbols: total,
    truncated,
    ...query === undefined ? {} : { query }
  };
  if (total === 0)
    return text9("No symbols found", details);
  const lines = [];
  if (truncated)
    lines.push(`Found ${total} symbols (showing first ${limit}):`);
  const documentSymbols = limited.filter(isDocumentSymbol);
  if (documentSymbols.length === limited.length) {
    lines.push(...documentSymbols.map((symbol) => formatDocumentSymbol(symbol)));
  } else {
    lines.push(...limited.filter((symbol) => !isDocumentSymbol(symbol)).map(formatSymbolInfo));
  }
  return text9(lines.join(`
`), details);
}

// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/definitions.ts
var LSP_MCP_TOOLS = [
  {
    name: "status",
    aliases: ["lsp_status"],
    title: "LSP Status",
    description: "List configured and active LSP servers without starting a new language server.",
    inputSchema: objectSchema({}),
    execute: executeLspStatus
  },
  {
    name: "diagnostics",
    aliases: ["lsp_diagnostics"],
    title: "LSP Diagnostics",
    description: "Get errors, warnings, and hints for a source file or directory. In a Bun project, a TypeScript directory is typechecked with `bun check`, plus `bun lint` when the installed Bun has it.",
    inputSchema: objectSchema({
      filePath: { type: "string", description: "File or directory path to check." },
      severity: {
        type: "string",
        enum: ["error", "warning", "information", "hint", "all"],
        description: "Severity filter. Defaults to all."
      }
    }, ["filePath"]),
    execute: executeLspDiagnostics
  },
  {
    name: "goto_definition",
    aliases: ["lsp_goto_definition"],
    title: "LSP Goto Definition",
    description: "Find where a symbol is defined.",
    inputSchema: objectSchema({
      filePath: { type: "string", description: "Source file containing the symbol." },
      line: { type: "number", description: "1-based line number." },
      character: { type: "number", description: "0-based column." }
    }, ["filePath", "line", "character"]),
    execute: executeLspGotoDefinition
  },
  {
    name: "find_references",
    aliases: ["lsp_find_references"],
    title: "LSP Find References",
    description: "Find references of a symbol across the workspace.",
    inputSchema: objectSchema({
      filePath: { type: "string", description: "Source file containing the symbol." },
      line: { type: "number", description: "1-based line number." },
      character: { type: "number", description: "0-based column." },
      includeDeclaration: { type: "boolean", description: "Include the declaration. Defaults to true." }
    }, ["filePath", "line", "character"]),
    execute: executeLspFindReferences
  },
  {
    name: "symbols",
    aliases: ["lsp_symbols"],
    title: "LSP Symbols",
    description: "List document symbols or search workspace symbols.",
    inputSchema: objectSchema({
      filePath: { type: "string", description: "File path used as LSP context." },
      scope: {
        type: "string",
        enum: ["document", "workspace"],
        description: "Use document for file outline or workspace for project-wide search."
      },
      query: { type: "string", description: "Workspace symbol query." },
      limit: { type: "number", description: "Maximum number of symbols to return." }
    }, ["filePath", "scope"]),
    execute: executeLspSymbols
  },
  {
    name: "prepare_rename",
    aliases: ["lsp_prepare_rename"],
    title: "LSP Prepare Rename",
    description: "Check whether a symbol can be renamed at a position.",
    inputSchema: objectSchema({
      filePath: { type: "string", description: "Source file path." },
      line: { type: "number", description: "1-based line number." },
      character: { type: "number", description: "0-based column." }
    }, ["filePath", "line", "character"]),
    execute: executeLspPrepareRename
  },
  {
    name: "rename",
    aliases: ["lsp_rename"],
    title: "LSP Rename",
    description: "Rename a symbol across the workspace and apply the returned workspace edit.",
    inputSchema: objectSchema({
      filePath: { type: "string", description: "Source file path." },
      line: { type: "number", description: "1-based line number." },
      character: { type: "number", description: "0-based column." },
      newName: { type: "string", description: "New symbol name." }
    }, ["filePath", "line", "character", "newName"]),
    execute: executeLspRename
  },
  {
    name: "format",
    aliases: ["lsp_format"],
    title: "LSP Format",
    description: "Format a source file with its language server and write the returned edits to disk.",
    inputSchema: objectSchema({
      filePath: { type: "string", description: "Source file path to format." }
    }, ["filePath"]),
    execute: executeLspFormat
  },
  {
    name: "install_decision",
    aliases: ["lsp_install_decision"],
    title: "LSP Install Decision",
    description: "Record whether the user allowed or declined installing a missing LSP server. Record 'declined' when the user declines, or has not explicitly asked for LSP installation, to silence future prompts.",
    inputSchema: objectSchema({
      server_id: {
        type: "string",
        description: "The LSP server id from the not-installed message (e.g. 'rust')."
      },
      decision: {
        type: "string",
        enum: ["declined", "allowed"],
        description: "'declined' silences future prompts; 'allowed' pre-authorizes installation."
      }
    }, ["server_id", "decision"]),
    execute: executeLspInstallDecision
  }
];
// vendor/lsp/node_modules/@oh-my-opencode/lsp-core/src/tools/runtime.ts
async function executeLspTool(name, params, signal) {
  const tool = LSP_MCP_TOOLS.find((candidate) => matchesToolName(candidate, name));
  if (!tool)
    throw new Error(`Unknown LSP tool: ${name}`);
  return tool.execute(params, signal);
}
function matchesToolName(tool, name) {
  return tool.name === name || (tool.aliases?.includes(name) ?? false);
}
// src/lsp-tools.ts
function lspTools(ctx) {
  return LSP_MCP_TOOLS.map((tool) => {
    const properties = tool.inputSchema.properties ?? {};
    return {
      name: "lsp_" + tool.name,
      description: tool.description,
      input: {
        type: "object",
        properties,
        ...tool.inputSchema.required ? { required: tool.inputSchema.required } : {},
        additionalProperties: false
      },
      options: { codemode: true },
      execute: async (raw, context) => {
        const sessionID = typeof context?.sessionID === "string" ? String(context.sessionID) : undefined;
        const args = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
        try {
          const directory = await ctx.directoryFor(sessionID);
          const requestContext = createStandaloneMcpRequestContext({ cwd: directory });
          const result = await runWithRequestContext(requestContext, () => executeLspTool(tool.name, args));
          const output = result.content.map((part) => part.text).join(`
`);
          return { content: result.isError ? "Error: " + output : output };
        } catch (error) {
          return { content: "Error: " + (error instanceof Error ? error.message : String(error)) };
        }
      }
    };
  });
}

// src/look-at.ts
import { existsSync as existsSync24, readFileSync as readFileSync15, statSync as statSync6 } from "fs";
import { basename as basename6, extname as extname2 } from "path";
import { pathToFileURL as pathToFileURL4 } from "url";
var LOOK_AT_TOOL = "look_at";
var LOOK_AT_AGENT = "multimodal-looker";
var LOOK_AT_TIMEOUT_MS = 120000;
var LOOK_AT_DESCRIPTION = "Extract basic information from media files (PDFs, images, diagrams) when a quick summary suffices over precise reading. " + "Never use for visual precision, aesthetic evaluation, or exact accuracy.";
var LOOK_AT_INPUT = {
  type: "object",
  properties: {
    file_path: { type: "string", description: "Absolute path to the file to analyze" },
    path: { type: "string", description: "Alias for file_path" },
    file_paths: {
      type: "array",
      items: { type: "string" },
      description: "Absolute paths to the files to analyze"
    },
    image_data: { type: "string", description: "Base64 encoded image data (for clipboard/pasted images)" },
    image_data_list: {
      type: "array",
      items: { type: "string" },
      description: "Base64 encoded image entries (for multiple clipboard/pasted images)"
    },
    goal: { type: "string", description: "What specific information to extract from the file" }
  },
  required: ["goal"],
  additionalProperties: false
};
function text10(value) {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}
function isRemote(value) {
  return /^https?:\/\//i.test(value);
}
function normalizeLookAtArgs(raw) {
  const record = raw && typeof raw === "object" ? raw : {};
  const filePath = text10(record.file_path) ?? text10(record.path);
  const filePaths = Array.isArray(record.file_paths) ? record.file_paths.filter((value) => typeof value === "string") : undefined;
  const imageData = text10(record.image_data);
  const imageDataList = Array.isArray(record.image_data_list) ? record.image_data_list.filter((value) => typeof value === "string") : undefined;
  return {
    ...filePath ? { file_path: filePath } : {},
    ...filePaths && filePaths.length > 0 ? { file_paths: filePaths } : {},
    ...imageData ? { image_data: imageData } : {},
    ...imageDataList && imageDataList.length > 0 ? { image_data_list: imageDataList } : {},
    goal: text10(record.goal) ?? ""
  };
}
function validateLookAtArgs(args) {
  const hasFilePath = Boolean(args.file_path);
  const hasFilePaths = Array.isArray(args.file_paths) && args.file_paths.length > 0;
  const hasImageData = Boolean(args.image_data);
  const hasImageList = Array.isArray(args.image_data_list) && args.image_data_list.length > 0;
  if (hasFilePath && hasFilePaths)
    return "Error: Provide either 'file_path' or 'file_paths', not both.";
  if (hasImageData && hasImageList)
    return "Error: Provide either 'image_data' or 'image_data_list', not both.";
  if (!hasFilePath && !hasFilePaths && !hasImageData && !hasImageList) {
    return "Error: Must provide at least one of 'file_path', 'file_paths', 'image_data', or 'image_data_list'. " + 'Usage: look_at(file_path="/path/to/file", goal="what to extract")';
  }
  if (!args.goal)
    return "Error: Missing required parameter 'goal'.";
  const paths = [...args.file_paths ?? [], ...args.file_path ? [args.file_path] : []];
  for (const path of paths) {
    if (path.trim() === "")
      return "Error: File paths must be non-empty.";
    if (isRemote(path)) {
      return "Error: Remote URLs are not supported. Download the file first or use a local path.";
    }
  }
  return null;
}
var MIME_BY_EXTENSION = {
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
  ".log": "text/plain"
};
var INLINE_TEXT_MIMES = new Set([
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
  "text/toml"
]);
function inferMimeFromPath(path) {
  return MIME_BY_EXTENSION[extname2(path).toLowerCase()] ?? "application/octet-stream";
}
function inferMimeFromBase64(data) {
  const trimmed = data.trim();
  const prefix = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i.exec(trimmed);
  if (prefix)
    return (prefix[1] ?? "image/png").toLowerCase();
  const body = trimmed.replace(/\s/g, "");
  if (body.startsWith("iVBORw0KGgo"))
    return "image/png";
  if (body.startsWith("/9j/"))
    return "image/jpeg";
  if (body.startsWith("R0lGOD"))
    return "image/gif";
  if (body.startsWith("UklGR"))
    return "image/webp";
  if (body.startsWith("JVBERi"))
    return "application/pdf";
  return "image/png";
}
function stripBase64Prefix(data) {
  return data.replace(/^data:[^;]+;base64,/i, "").replace(/\s/g, "");
}
function extensionForMime(mime) {
  if (mime === "image/jpeg")
    return ".jpg";
  if (mime === "image/gif")
    return ".gif";
  if (mime === "image/webp")
    return ".webp";
  if (mime === "application/pdf")
    return ".pdf";
  return ".png";
}
function buildLookAtPrompt(goal, names, inlineTexts = []) {
  const lines = [];
  lines.push("Analyze the attached file(s) and extract the requested information.");
  if (names.length > 0)
    lines.push("");
  lines.push("Attached: " + names.join(", "));
  lines.push("");
  lines.push("The attachments are already included in this message. Analyze them directly; do not try to load them by path.");
  lines.push("");
  lines.push("Goal: " + goal);
  lines.push("");
  lines.push("Provide ONLY the extracted information that matches the goal.");
  lines.push("Be thorough on what was requested, concise on everything else.");
  lines.push("If the requested information is not found, clearly state what is missing.");
  if (inlineTexts.length > 0) {
    lines.push("");
    lines.push("Inline file content:");
    for (const text of inlineTexts)
      lines.push("", text);
  }
  return lines.join(`
`);
}
function prepareLookAtInput(args) {
  const paths = args.file_paths ?? (args.file_path ? [args.file_path] : []);
  const imageDataList = args.image_data_list ?? (args.image_data ? [args.image_data] : []);
  const files = [];
  const names = [];
  const inlineTexts = [];
  for (const path of paths) {
    if (!existsSync24(path))
      return { ok: false, error: "Error: File not found: " + path };
    const stat = statSync6(path);
    if (!stat.isFile())
      return { ok: false, error: "Error: Not a regular file: " + path };
    if (stat.size > 20 * 1024 * 1024)
      return { ok: false, error: "Error: File is larger than 20 MB: " + path };
    const mime = inferMimeFromPath(path);
    if (INLINE_TEXT_MIMES.has(mime)) {
      const content = readFileSync15(path, "utf8");
      inlineTexts.push("Attached text file (" + basename6(path) + `):

` + content.slice(0, 200000));
      names.push(basename6(path));
      continue;
    }
    files.push({ uri: pathToFileURL4(path).href, name: basename6(path) });
    names.push(basename6(path));
  }
  for (const imageData of imageDataList) {
    const mime = inferMimeFromBase64(imageData);
    const base64 = stripBase64Prefix(imageData);
    if (base64.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
      return { ok: false, error: "Error: Invalid base64 image data." };
    }
    const name = "image" + extensionForMime(mime);
    files.push({ uri: "data:" + mime + ";base64," + base64, name });
    names.push(name);
  }
  return { ok: true, value: { prompt: buildLookAtPrompt(args.goal, names, inlineTexts), files } };
}
async function runLookAt(args, ctx) {
  const prepared = prepareLookAtInput(args);
  if (!prepared.ok)
    return prepared.error;
  let sessionID;
  try {
    const child = await ctx.create({ title: "look_at: " + args.goal.slice(0, 50) });
    sessionID = extractSessionID(child);
    if (!sessionID)
      return "Error: Failed to create the look_at session.";
    await ctx.session.prompt({
      sessionID,
      text: prepared.value.prompt,
      files: prepared.value.files
    });
    const wait = await waitForIdle(ctx.session, sessionID, LOOK_AT_TIMEOUT_MS);
    if (wait.timedOut) {
      await ctx.session.interrupt({ sessionID }).catch(() => {
        return;
      });
      return "Error: look_at timed out after " + LOOK_AT_TIMEOUT_MS + "ms.";
    }
    const messages = await ctx.session.context({ sessionID });
    const answer = latestAssistantText(messages);
    return answer ?? "Error: No response from the " + LOOK_AT_AGENT + " agent.";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/unknown agent/i.test(message)) {
      return "Error: The " + LOOK_AT_AGENT + " agent is not available. Enable it or install the omo-compat agents.";
    }
    return "Error: look_at failed: " + message;
  } finally {
    if (sessionID)
      await ctx.archive(sessionID).catch(() => {
        return;
      });
  }
}
function lookAtTool(ctx) {
  return {
    name: LOOK_AT_TOOL,
    description: LOOK_AT_DESCRIPTION,
    input: LOOK_AT_INPUT,
    options: { codemode: true },
    execute: async (input) => {
      const args = normalizeLookAtArgs(input);
      const validation = validateLookAtArgs(args);
      if (validation)
        return { content: validation };
      return { content: await runLookAt(args, ctx) };
    }
  };
}

// src/project-state.ts
import {
  cpSync,
  existsSync as existsSync25,
  linkSync,
  lstatSync as lstatSync6,
  mkdirSync as mkdirSync5,
  readFileSync as readFileSync16,
  readdirSync as readdirSync7,
  readlinkSync,
  realpathSync as realpathSync8,
  renameSync as renameSync5,
  rmSync as rmSync4,
  rmdirSync,
  symlinkSync,
  unlinkSync as unlinkSync3,
  writeFileSync as writeFileSync8
} from "fs";
import { createHash as createHash2 } from "crypto";
import { homedir as homedir3 } from "os";
import { dirname as dirname16, isAbsolute as isAbsolute7, join as join11, relative as relative8, resolve as resolve22 } from "path";
import { spawnSync as spawnSync4 } from "child_process";
var PROJECT_CONFIG_FILES = [
  ".opencode/opencode.jsonc",
  ".opencode/opencode.json",
  "opencode.jsonc",
  "opencode.json"
];
var PROJECT_OMO_FILES = [
  ".opencode/oh-my-opencode.jsonc",
  ".opencode/oh-my-opencode.json",
  ".opencode/oh-my-openagent.jsonc",
  ".opencode/oh-my-openagent.json"
];
function stripWindowsPrefix(input) {
  if (input.startsWith("\\\\?\\UNC\\"))
    return "\\\\" + input.slice(8);
  if (input.startsWith("\\\\?\\"))
    return input.slice(4);
  if (input.startsWith("\\??\\"))
    return input.slice(4);
  return input;
}
function canonicalPath2(input) {
  let value = input;
  try {
    value = realpathSync8.native(input);
  } catch {
    value = resolve22(input);
  }
  const normalized = resolve22(stripWindowsPrefix(value));
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}
function opencodeDataRoot() {
  const xdg = process.env.XDG_DATA_HOME?.trim();
  const base = xdg ? resolve22(xdg) : join11(homedir3(), ".local", "share");
  return join11(base, "opencode");
}
function globalOmoRoot() {
  return join11(opencodeDataRoot(), "omo");
}
function projectDirKey(directory, real) {
  let pathValue = resolve22(directory);
  if (real) {
    try {
      pathValue = realpathSync8.native(directory);
    } catch {}
  }
  const normalizedRaw = (real ? pathValue : pathValue.replace(/\\/g, "/")).replace(/\\/g, "/").replace(/\/+$/, "");
  const normalized = process.platform === "win32" ? normalizedRaw.toLowerCase() : normalizedRaw;
  const hash = createHash2("sha256").update(normalized).digest("hex").slice(0, 12);
  const name = normalized.split("/").pop() || "project";
  const slug = name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "project";
  return slug + "-" + hash;
}
function projectOmoGlobalDir(directory) {
  return join11(globalOmoRoot(), projectDirKey(directory, true));
}
function projectConfigGlobalDir(directory) {
  return join11(opencodeDataRoot(), "project-config", projectDirKey(directory, true));
}
function isGitTracked(directory, rel) {
  const result = spawnSync4("git", ["-C", directory, "ls-files", "--error-unmatch", "--", rel], {
    windowsHide: true,
    timeout: 3000
  });
  return result.status === 0;
}
function linkTargetOf(linkPath) {
  try {
    const raw = stripWindowsPrefix(readlinkSync(linkPath));
    const full = isAbsolute7(raw) ? raw : resolve22(dirname16(linkPath), raw);
    return canonicalPath2(full);
  } catch {
    return null;
  }
}
function lstatSafe(pathValue) {
  try {
    return lstatSync6(pathValue);
  } catch {
    return null;
  }
}
function mergeCopy(src, dest) {
  const info = lstatSync6(src);
  if (info.isDirectory()) {
    mkdirSync5(dest, { recursive: true });
    for (const entry of readdirSync7(src))
      mergeCopy(join11(src, entry), join11(dest, entry));
    return;
  }
  if (existsSync25(dest))
    return;
  mkdirSync5(dirname16(dest), { recursive: true });
  cpSync(src, dest, { recursive: false, force: false, errorOnExist: false });
}
function removeLinkOnly(linkPath) {
  try {
    unlinkSync3(linkPath);
  } catch {
    rmdirSync(linkPath);
  }
}
function createDirLink(target, linkPath) {
  if (process.platform === "win32") {
    try {
      symlinkSync(target, linkPath, "junction");
      return;
    } catch (error) {
      try {
        symlinkSync(target, linkPath, "dir");
        return;
      } catch {
        throw error;
      }
    }
  }
  symlinkSync(target, linkPath, "dir");
}
function createFileLink(target, linkPath) {
  try {
    if (process.platform === "win32")
      symlinkSync(target, linkPath, "file");
    else
      symlinkSync(target, linkPath, "file");
    return;
  } catch (error) {
    try {
      linkSync(target, linkPath);
      return;
    } catch {
      throw error;
    }
  }
}
function migrateDirectory(linkPath, target) {
  const backup = linkPath + ".migrating-" + process.pid + "-" + Date.now();
  for (const entry of readdirSync7(linkPath))
    mergeCopy(join11(linkPath, entry), join11(target, entry));
  for (const entry of readdirSync7(linkPath)) {
    if (!existsSync25(join11(target, entry)))
      return false;
  }
  renameSync5(linkPath, backup);
  try {
    createDirLink(target, linkPath);
  } catch (error) {
    renameSync5(backup, linkPath);
    throw error;
  }
  try {
    rmSync4(backup, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {}
  return true;
}
function ensureFileLink(sourcePath, targetPath, createIfMissing) {
  mkdirSync5(dirname16(targetPath), { recursive: true });
  let info = lstatSafe(sourcePath);
  if (info?.isSymbolicLink()) {
    const current = linkTargetOf(sourcePath);
    if (current && current === canonicalPath2(targetPath)) {
      if (!existsSync25(targetPath)) {
        writeFileSync8(targetPath, `{}
`, "utf8");
      }
      return true;
    }
    if (!existsSync25(targetPath)) {
      try {
        const oldTarget = realpathSync8.native(sourcePath);
        if (existsSync25(oldTarget))
          writeFileSync8(targetPath, readFileSync16(oldTarget));
      } catch {}
    }
    removeLinkOnly(sourcePath);
    info = null;
  } else if (info?.isDirectory()) {
    return false;
  } else if (info) {
    if (!existsSync25(targetPath)) {
      writeFileSync8(targetPath, readFileSync16(sourcePath));
    }
  } else if (!createIfMissing) {
    return false;
  }
  if (!existsSync25(targetPath)) {
    writeFileSync8(targetPath, `{}
`, "utf8");
  }
  mkdirSync5(dirname16(sourcePath), { recursive: true });
  let backup = null;
  if (info) {
    backup = sourcePath + ".migrating-" + process.pid + "-" + Date.now();
    renameSync5(sourcePath, backup);
  }
  try {
    createFileLink(targetPath, sourcePath);
  } catch (error) {
    if (backup)
      renameSync5(backup, sourcePath);
    throw error;
  }
  if (backup) {
    try {
      rmSync4(backup, { force: true });
    } catch {}
  }
  return true;
}
function findGitRoot(start) {
  let current = resolve22(start);
  while (true) {
    if (existsSync25(join11(current, ".git")))
      return current;
    const parent = dirname16(current);
    if (parent === current)
      return null;
    current = parent;
  }
}
function resolveGitDir(root) {
  const dotGit = join11(root, ".git");
  const info = lstatSafe(dotGit);
  if (!info || info.isDirectory())
    return dotGit;
  try {
    const text = readFileSync16(dotGit, "utf8");
    const match = /^gitdir:\s*(.+)$/m.exec(text);
    if (match)
      return resolve22(root, match[1].trim());
  } catch {}
  return dotGit;
}
function ensureGitExcludeEntries(directory, entries) {
  const root = findGitRoot(directory);
  if (!root)
    return;
  try {
    const projectRel = relative8(root, resolve22(directory)).replace(/\\/g, "/");
    const patterns = [];
    for (const entry of entries) {
      const clean = String(entry || "").replace(/^\/+/, "");
      if (!clean)
        continue;
      const value = projectRel ? projectRel + "/" + clean : clean;
      if (patterns.indexOf(value) < 0)
        patterns.push(value);
    }
    if (!patterns.length)
      return;
    const excludeFile = join11(resolveGitDir(root), "info", "exclude");
    mkdirSync5(dirname16(excludeFile), { recursive: true });
    let text = "";
    try {
      text = readFileSync16(excludeFile, "utf8");
    } catch {}
    const existing = new Set(text.split(/\r?\n/).map((line) => line.trim()));
    const missing = patterns.filter((entry) => !existing.has(entry));
    if (!missing.length)
      return;
    const eol = text.includes(`\r
`) ? `\r
` : `
`;
    if (text.length > 0 && !text.endsWith(`
`) && !text.endsWith("\r"))
      text += eol;
    text += missing.join(eol) + eol;
    writeFileSync8(excludeFile, text, "utf8");
  } catch (error) {
    console.warn("[rune-omo] \u5199\u5165 git exclude \u5931\u8D25:", error instanceof Error ? error.message : String(error));
  }
}
function ensureExistingProjectConfigLinks(directory) {
  const linked = [];
  for (const candidates of [PROJECT_CONFIG_FILES, PROJECT_OMO_FILES]) {
    for (const rel of candidates) {
      const source = join11(directory, rel);
      const info = lstatSafe(source);
      if (!info)
        continue;
      if (info.isDirectory())
        break;
      if (isGitTracked(directory, rel))
        break;
      try {
        const target = join11(projectConfigGlobalDir(directory), rel);
        if (ensureFileLink(source, target, false))
          linked.push(rel);
      } catch (error) {
        console.warn("[rune-omo] \u9879\u76EE\u914D\u7F6E\u94FE\u63A5\u5931\u8D25 " + rel + ":", error instanceof Error ? error.message : String(error));
      }
      break;
    }
  }
  if (linked.length)
    ensureGitExcludeEntries(directory, linked);
}
function ensureProjectOmoDir(directory) {
  try {
    if (!directory || !existsSync25(directory))
      return;
    const linkPath = join11(directory, ".omo");
    const target = projectOmoGlobalDir(directory);
    mkdirSync5(target, { recursive: true });
    writeFileSync8(join11(target, ".gitignore"), `*
`, "utf8");
    const info = lstatSafe(linkPath);
    let done = false;
    if (info?.isSymbolicLink()) {
      const current = linkTargetOf(linkPath);
      if (current && current === canonicalPath2(target)) {
        done = true;
      } else {
        removeLinkOnly(linkPath);
      }
    } else if (info?.isDirectory()) {
      migrateDirectory(linkPath, target);
      done = true;
    } else if (info) {
      renameSync5(linkPath, linkPath + ".bak-" + Date.now());
    }
    if (!done)
      createDirLink(target, linkPath);
    ensureGitExcludeEntries(directory, [".omo"]);
  } catch (error) {
    console.warn("[rune-omo] \u51C6\u5907\u9879\u76EE .omo \u94FE\u63A5\u5931\u8D25:", error instanceof Error ? error.message : String(error));
  }
  try {
    if (directory && existsSync25(directory))
      ensureExistingProjectConfigLinks(directory);
  } catch (error) {
    console.warn("[rune-omo] \u51C6\u5907\u9879\u76EE\u914D\u7F6E\u94FE\u63A5\u5931\u8D25:", error instanceof Error ? error.message : String(error));
  }
}

// node_modules/effect/dist/Pipeable.js
var pipeArguments = (self, args) => {
  switch (args.length) {
    case 0:
      return self;
    case 1:
      return args[0](self);
    case 2:
      return args[1](args[0](self));
    case 3:
      return args[2](args[1](args[0](self)));
    case 4:
      return args[3](args[2](args[1](args[0](self))));
    case 5:
      return args[4](args[3](args[2](args[1](args[0](self)))));
    case 6:
      return args[5](args[4](args[3](args[2](args[1](args[0](self))))));
    case 7:
      return args[6](args[5](args[4](args[3](args[2](args[1](args[0](self)))))));
    case 8:
      return args[7](args[6](args[5](args[4](args[3](args[2](args[1](args[0](self))))))));
    case 9:
      return args[8](args[7](args[6](args[5](args[4](args[3](args[2](args[1](args[0](self)))))))));
    default: {
      let ret = self;
      for (let i = 0, len = args.length;i < len; i++) {
        ret = args[i](ret);
      }
      return ret;
    }
  }
};
var Prototype = {
  pipe() {
    return pipeArguments(this, arguments);
  }
};
var Class = /* @__PURE__ */ function() {
  function PipeableBase() {}
  PipeableBase.prototype = Prototype;
  return PipeableBase;
}();

// node_modules/effect/dist/Function.js
var dual = function(arity, body) {
  if (typeof arity === "function") {
    return function() {
      return arity(arguments) ? body.apply(this, arguments) : (self) => body(self, ...arguments);
    };
  }
  switch (arity) {
    case 0:
    case 1:
      throw new RangeError(`Invalid arity ${arity}`);
    case 2:
      return function(a, b) {
        if (arguments.length >= 2) {
          return body(a, b);
        }
        return function(self) {
          return body(self, a);
        };
      };
    case 3:
      return function(a, b, c) {
        if (arguments.length >= 3) {
          return body(a, b, c);
        }
        return function(self) {
          return body(self, a, b);
        };
      };
    default:
      return function() {
        if (arguments.length >= arity) {
          return body.apply(this, arguments);
        }
        const args = arguments;
        return function(self) {
          return body(self, ...args);
        };
      };
  }
};
var identity = (a) => a;
var constant = (value) => () => value;
var constTrue = /* @__PURE__ */ constant(true);
var constUndefined = /* @__PURE__ */ constant(undefined);
var constVoid = constUndefined;
function memoize(f) {
  const cache = new WeakMap;
  return (a) => {
    const cached = cache.get(a);
    if (cached !== undefined)
      return cached;
    const result = f(a);
    cache.set(a, result);
    return result;
  };
}
function memoizeIdempotent(f) {
  const cache = new WeakMap;
  return (a) => {
    const cached = cache.get(a);
    if (cached !== undefined)
      return cached;
    const result = f(a);
    cache.set(a, result);
    if (result !== a) {
      cache.set(result, result);
    }
    return result;
  };
}

// node_modules/effect/dist/internal/equal.js
var getAllObjectKeys = (obj) => {
  const keys = new Set(Reflect.ownKeys(obj));
  if (obj.constructor === Object)
    return keys;
  if (obj instanceof Error) {
    keys.delete("stack");
  }
  const proto = Object.getPrototypeOf(obj);
  let current = proto;
  while (current !== null && current !== Object.prototype) {
    const ownKeys = Reflect.ownKeys(current);
    for (let i = 0;i < ownKeys.length; i++) {
      keys.add(ownKeys[i]);
    }
    current = Object.getPrototypeOf(current);
  }
  if (keys.has("constructor") && typeof obj.constructor === "function" && proto === obj.constructor.prototype) {
    keys.delete("constructor");
  }
  return keys;
};
var byReferenceInstances = /* @__PURE__ */ new WeakSet;
var viewBytes = (view) => new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
var isArrayBufferLike = (u) => u instanceof ArrayBuffer || typeof SharedArrayBuffer !== "undefined" && u instanceof SharedArrayBuffer;
var bufferBytes = (buffer) => {
  try {
    return new Uint8Array(buffer);
  } catch {
    return;
  }
};

// node_modules/effect/dist/internal/hash.js
var backEdges = 0;
var addBackEdge = () => {
  backEdges++;
};

// node_modules/effect/dist/Predicate.js
function isString(input) {
  return typeof input === "string";
}
function isNumber(input) {
  return typeof input === "number";
}
function isFunction(input) {
  return typeof input === "function";
}
function isNotNullish(input) {
  return input != null;
}
function isUnknown(_) {
  return true;
}
function isObject(input) {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}
function isObjectKeyword(input) {
  return typeof input === "object" && input !== null || isFunction(input);
}
var hasProperty = /* @__PURE__ */ dual(2, (self, property) => isObjectKeyword(self) && property in self);

// node_modules/effect/dist/Hash.js
var symbol = "~effect/Hash";
var hash = (self) => {
  switch (typeof self) {
    case "number":
      return number(self);
    case "bigint":
      return string(self.toString(10));
    case "string":
      return string(self);
    case "function":
    case "object": {
      if (self === null) {
        break;
      } else if (self instanceof Date) {
        if (Number.isNaN(self.getTime())) {
          return string("Invalid Date");
        }
        return string(self.toISOString());
      } else if (self instanceof RegExp) {
        return string(self.toString());
      } else {
        if (byReferenceInstances.has(self)) {
          return random(self);
        }
        const cached = hashCache.get(self);
        if (cached !== undefined) {
          return cached;
        }
        if (visitedObjects.has(self)) {
          addBackEdge();
          return string("[Circular]");
        }
        visitedObjects.add(self);
        const seen = backEdges;
        let h;
        try {
          if (symbol in self) {
            h = self[symbol]();
          } else if (typeof self === "function") {
            h = random(self);
          } else if (isArrayBufferLike(self)) {
            const bytes = bufferBytes(self);
            h = bytes === undefined ? random(self) : array(bytes);
          } else if (self instanceof DataView) {
            h = array(viewBytes(self));
          } else if (Array.isArray(self) || ArrayBuffer.isView(self)) {
            h = array(self);
          } else if (self instanceof Map) {
            h = hashMap(self);
          } else if (self instanceof Set) {
            h = hashSet(self);
          } else {
            h = structure(self);
          }
        } finally {
          visitedObjects.delete(self);
        }
        if (seen === backEdges) {
          hashCache.set(self, h);
        }
        return h;
      }
    }
  }
  return optimize(mix(string(String(self))));
};
var random = (self) => {
  if (!randomHashCache.has(self)) {
    randomHashCache.set(self, optimize(Math.random() * 4294967296 | 0));
  }
  return randomHashCache.get(self);
};
var mix = (h) => {
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  return h ^ h >>> 16;
};
var combine = /* @__PURE__ */ dual(2, (self, b) => mix(Math.imul(self, 2654435761) + Math.imul(b, 2246822507)));
var optimize = (n) => n & 3221225471 | n >>> 1 & 1073741824;
var float64 = /* @__PURE__ */ new DataView(/* @__PURE__ */ new ArrayBuffer(8));
var number = (n) => {
  const h = n | 0;
  if (h === n) {
    return optimize(h);
  }
  float64.setFloat64(0, n !== n ? NaN : n);
  return optimize(combine(float64.getInt32(0), float64.getInt32(4)));
};
var string = (str) => {
  let h = 5381, i = str.length;
  while (i) {
    h = h * 33 ^ str.charCodeAt(--i);
  }
  return optimize(h);
};
var structureKeys = (o, keys) => {
  let h = 12289;
  for (const key of keys) {
    h ^= combine(hash(key), hash(o[key]));
  }
  return optimize(h);
};
var structure = (o) => structureKeys(o, getAllObjectKeys(o));
var unordered = (seed, f) => (iter) => {
  let h = seed;
  for (const element of iter) {
    h ^= f(element);
  }
  return optimize(h);
};
var array = (arr) => {
  let h = 6151;
  for (const element of arr) {
    h = combine(h, hash(element));
  }
  return optimize(h);
};
var hashMap = /* @__PURE__ */ unordered(/* @__PURE__ */ string("Map"), ([k, v]) => combine(hash(k), hash(v)));
var setSeed = /* @__PURE__ */ string("Set");
var hashSet = /* @__PURE__ */ unordered(setSeed, (element) => combine(setSeed, hash(element)));
var randomHashCache = /* @__PURE__ */ new WeakMap;
var hashCache = /* @__PURE__ */ new WeakMap;
var visitedObjects = /* @__PURE__ */ new WeakSet;

// node_modules/effect/dist/Equal.js
var symbol2 = "~effect/Equal";
function equals() {
  if (arguments.length === 1) {
    return (self) => compareBoth(self, arguments[0]);
  }
  return compareBoth(arguments[0], arguments[1]);
}
function compareBoth(self, that) {
  if (self === that)
    return true;
  if (self == null || that == null)
    return false;
  const selfType = typeof self;
  if (selfType !== typeof that) {
    return false;
  }
  if (selfType === "number" && self !== self && that !== that) {
    return true;
  }
  if (selfType !== "object" && selfType !== "function") {
    return false;
  }
  if (byReferenceInstances.has(self) || byReferenceInstances.has(that)) {
    return false;
  }
  return compareObjects(self, that);
}
function compareObjects(self, that) {
  const depth = pathLeft.length;
  for (let i = depth;i-- > 0; ) {
    if (pathLeft[i] === self && pathRight[i] === that)
      return true;
  }
  if (depth)
    return compareOnPath(self, that);
  let known = results.get(self);
  if (!known)
    results.set(self, known = new WeakMap);
  let result = known.get(that);
  if (result === undefined)
    known.set(that, result = compareOnPath(self, that));
  return result;
}
function compareOnPath(self, that) {
  pathLeft.push(self);
  pathRight.push(that);
  try {
    return compareStructure(self, that);
  } finally {
    pathLeft.pop();
    pathRight.pop();
  }
}
var pathLeft = [];
var pathRight = [];
var results = /* @__PURE__ */ new WeakMap;
function compareStructure(self, that) {
  if (hash(self) !== hash(that)) {
    return false;
  } else if (self instanceof Date) {
    if (!(that instanceof Date))
      return false;
    const selfTime = self.getTime();
    const thatTime = that.getTime();
    return selfTime === thatTime || Number.isNaN(selfTime) && Number.isNaN(thatTime);
  } else if (self instanceof RegExp) {
    return that instanceof RegExp && self.toString() === that.toString();
  }
  const bothEquals = isEqual(self);
  if (bothEquals !== isEqual(that) || typeof self === "function" && !bothEquals) {
    return false;
  } else if (bothEquals) {
    return self[symbol2](that);
  } else if (Array.isArray(self)) {
    if (!Array.isArray(that) || self.length !== that.length) {
      return false;
    }
    return compareArrays(self, that);
  } else if (isArrayBufferLike(self)) {
    if (!isArrayBufferLike(that) || self instanceof ArrayBuffer !== that instanceof ArrayBuffer) {
      return false;
    }
    const selfBytes = bufferBytes(self);
    const thatBytes = bufferBytes(that);
    return selfBytes !== undefined && thatBytes !== undefined && compareTypedArrays(selfBytes, thatBytes);
  } else if (ArrayBuffer.isView(self)) {
    const selfIsDataView = self instanceof DataView;
    if (!ArrayBuffer.isView(that) || self.byteLength !== that.byteLength || selfIsDataView !== that instanceof DataView) {
      return false;
    }
    if (selfIsDataView) {
      return compareTypedArrays(viewBytes(self), viewBytes(that));
    }
    return compareTypedArrays(self, that);
  } else if (self instanceof Map) {
    if (!(that instanceof Map) || self.size !== that.size) {
      return false;
    }
    return compareHashed(self, that, entryHash, equalEntries);
  } else if (self instanceof Set) {
    if (!(that instanceof Set) || self.size !== that.size) {
      return false;
    }
    return compareHashed(self, that, hash, compareBoth);
  }
  return compareRecords(self, that);
}
function compareArrays(self, that) {
  for (let i = 0;i < self.length; i++) {
    if (!compareBoth(self[i], that[i])) {
      return false;
    }
  }
  return true;
}
function compareTypedArrays(self, that) {
  if (self.length !== that.length) {
    return false;
  }
  for (let i = 0;i < self.length; i++) {
    if (self[i] !== that[i]) {
      return false;
    }
  }
  return true;
}
function compareRecords(self, that) {
  const selfKeys = getAllObjectKeys(self);
  const thatKeys = getAllObjectKeys(that);
  if (selfKeys.size !== thatKeys.size) {
    return false;
  }
  for (const key of selfKeys) {
    if (!thatKeys.has(key) || !compareBoth(self[key], that[key])) {
      return false;
    }
  }
  return true;
}
function compareHashed(self, that, hashOf, equivalent) {
  const groups = new Map;
  let remaining = 0;
  for (const item of that) {
    const h = hashOf(item);
    const group = groups.get(h);
    if (group)
      group.push(item);
    else
      groups.set(h, [item]);
    remaining++;
  }
  outer:
    for (const item of self) {
      const group = groups.get(hashOf(item));
      if (group) {
        for (let i = 0;i < group.length; i++) {
          if (equivalent(item, group[i])) {
            group[i] = group[group.length - 1];
            group.pop();
            remaining--;
            continue outer;
          }
        }
      }
      return false;
    }
  return remaining === 0;
}
var entryHash = (entry) => hash(entry[0]);
var equalEntries = (self, that) => compareBoth(self[0], that[0]) && compareBoth(self[1], that[1]);
var isEqual = (u) => hasProperty(u, symbol2);

// node_modules/effect/dist/Redactable.js
var symbolRedactable = /* @__PURE__ */ Symbol.for("~effect/Redactable");
var isRedactable = (u) => hasProperty(u, symbolRedactable);
function redact(u) {
  if (isRedactable(u))
    return getRedacted(u);
  return u;
}
function getRedacted(redactable) {
  return redactable[symbolRedactable](globalThis[currentFiberTypeId]?.context ?? emptyContext);
}
var currentFiberTypeId = "~effect/Fiber/currentFiber";
var emptyMap = /* @__PURE__ */ new Map;
var emptyContext = {
  "~effect/Context": {},
  base: emptyMap,
  depth: 0,
  mapUnsafe: emptyMap,
  pipe() {
    return pipeArguments(this, arguments);
  }
};

// node_modules/effect/dist/Formatter.js
function format(input, options) {
  const space = options?.space ?? 0;
  const ancestors = new WeakSet;
  const gap = !space ? "" : typeof space === "number" ? " ".repeat(space) : space;
  const ind = (d) => gap.repeat(d);
  const wrap = (v, body) => {
    const ctor = v?.constructor;
    return ctor && ctor !== Object.prototype.constructor && ctor.name ? `${ctor.name}(${body})` : body;
  };
  const ownKeys = (o) => {
    try {
      return Reflect.ownKeys(o);
    } catch {
      return ["[ownKeys threw]"];
    }
  };
  function recur(v, d = 0) {
    try {
      return recurUnsafe(v, d);
    } catch {
      if (typeof v === "object" && v !== null || typeof v === "function")
        ancestors.delete(v);
      return "[inspection threw]";
    }
  }
  function recurUnsafe(v, d = 0) {
    if (typeof v === "string")
      return JSON.stringify(v);
    if (typeof v === "number" || v == null || typeof v === "boolean" || typeof v === "symbol")
      return String(v);
    if (typeof v === "bigint")
      return String(v) + "n";
    if (typeof v === "object" || typeof v === "function") {
      if (ancestors.has(v))
        return CIRCULAR;
      ancestors.add(v);
      let output;
      if (symbolRedactable in v) {
        output = recur(getRedacted(v), d);
      } else if (Array.isArray(v)) {
        output = !gap || v.length <= 1 ? `[${v.map((x) => recur(x, d)).join(",")}]` : `[
${ind(d + 1)}${v.map((x) => recur(x, d + 1)).join(`,
` + ind(d + 1))}
${ind(d)}]`;
      } else if (v instanceof Date) {
        output = formatDate(v);
      } else if (!options?.ignoreToString && hasProperty(v, "toString") && typeof v["toString"] === "function" && v["toString"] !== Object.prototype.toString && v["toString"] !== Array.prototype.toString) {
        const s = safeToString(v);
        output = v instanceof Error && v.cause !== undefined ? `${s} (cause: ${recur(v.cause, d)})` : s;
      } else if (Symbol.iterator in v) {
        output = `${v.constructor.name}(${recur(Array.from(v), d)})`;
      } else {
        const keys = ownKeys(v);
        if (!gap || keys.length <= 1) {
          const body = `{${keys.map((k) => `${formatPropertyKey(k)}:${recur(safeGet(v, k), d)}`).join(",")}}`;
          output = wrap(v, body);
        } else {
          const body = `{
${keys.map((k) => `${ind(d + 1)}${formatPropertyKey(k)}: ${recur(safeGet(v, k), d + 1)}`).join(`,
`)}
${ind(d)}}`;
          output = wrap(v, body);
        }
      }
      ancestors.delete(v);
      return output;
    }
    return String(v);
  }
  return recur(input, 0);
}
var CIRCULAR = "[Circular]";
function formatPropertyKey(name) {
  return typeof name === "string" ? JSON.stringify(name) : String(name);
}
function formatPath(path) {
  return path.map((key) => `[${formatPropertyKey(key)}]`).join("");
}
function formatDate(date) {
  try {
    return date.toISOString();
  } catch {
    return "Invalid Date";
  }
}
function safeToString(input) {
  try {
    const s = input.toString();
    return typeof s === "string" ? s : String(s);
  } catch {
    return "[toString threw]";
  }
}
function safeGet(input, key) {
  try {
    return input[key];
  } catch {
    return "[property access threw]";
  }
}

// node_modules/effect/dist/Inspectable.js
var NodeInspectSymbol = /* @__PURE__ */ Symbol.for("nodejs.util.inspect.custom");
var toJson = (input) => {
  try {
    input = redact(input);
    if (hasProperty(input, "toJSON") && isFunction(input["toJSON"]) && input["toJSON"].length === 0) {
      return input.toJSON();
    } else if (Array.isArray(input)) {
      return input.map(toJson);
    }
    return input;
  } catch {
    return "[toJSON threw]";
  }
};
var BaseProto = {
  toJSON() {
    return toJson(this);
  },
  [NodeInspectSymbol]() {
    return this.toJSON();
  },
  toString() {
    return format(this.toJSON());
  }
};

// node_modules/effect/dist/internal/stackTraceLimit.js
var isStackTraceLimitWritable = () => {
  const desc = Object.getOwnPropertyDescriptor(Error, "stackTraceLimit");
  if (desc === undefined) {
    return Object.isExtensible(Error);
  }
  return Object.hasOwn(desc, "writable") ? desc.writable === true : desc.set !== undefined;
};
var canWriteStackTraceLimit = /* @__PURE__ */ isStackTraceLimitWritable();
var getStackTraceLimit = () => Error.stackTraceLimit;
var setStackTraceLimit = (value) => {
  if (canWriteStackTraceLimit) {
    Error.stackTraceLimit = value;
  }
};

// node_modules/effect/dist/Utils.js
class SingleShotGen {
  constructor(self) {
    this.value = self;
    this.done = false;
  }
  next(a) {
    if (this.done) {
      this.value = a;
      return this;
    }
    this.done = true;
    return {
      value: this.value,
      done: false
    };
  }
}
var pickInternalCall = () => {
  const InternalTypeId = "~effect/Utils/internal";
  const standard = {
    [InternalTypeId]: (body) => {
      return body();
    }
  };
  const forced = {
    [InternalTypeId]: (body) => {
      try {
        return body();
      } finally {}
    }
  };
  const limit = getStackTraceLimit();
  if (limit === 0)
    return forced[InternalTypeId];
  setStackTraceLimit(2);
  const error = standard[InternalTypeId](() => new Error);
  setStackTraceLimit(limit);
  return error.stack?.includes(InternalTypeId) === true ? standard[InternalTypeId] : forced[InternalTypeId];
};
var internalCall = /* @__PURE__ */ pickInternalCall();

// node_modules/effect/dist/internal/record.js
function assignProperty(self, key, value) {
  if (key === "__proto__") {
    Object.defineProperty(self, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true
    });
  } else {
    self[key] = value;
  }
}
function assignProperties(self, source) {
  if (!Object.hasOwn(source, "__proto__")) {
    Object.assign(self, source);
    return;
  }
  for (const key of Reflect.ownKeys(source)) {
    if (Object.prototype.propertyIsEnumerable.call(source, key)) {
      assignProperty(self, key, source[key]);
    }
  }
}

// node_modules/effect/dist/internal/core.js
var EffectTypeId = `~effect/Effect`;
var ExitTypeId = `~effect/Exit`;
var effectVariance = {
  _A: identity,
  _E: identity,
  _R: identity
};
var identifier = `${EffectTypeId}/identifier`;
var args = `${EffectTypeId}/args`;
var evaluate = `${EffectTypeId}/evaluate`;
var contA = `${EffectTypeId}/successCont`;
var contE = `${EffectTypeId}/failureCont`;
var contAll = `${EffectTypeId}/ensureCont`;
var Yield = /* @__PURE__ */ Symbol.for("effect/Effect/Yield");
var PipeInspectableProto = {
  pipe() {
    return pipeArguments(this, arguments);
  },
  toJSON() {
    return {
      ...this
    };
  },
  toString() {
    return format(this.toJSON(), {
      ignoreToString: true,
      space: 2
    });
  },
  [NodeInspectSymbol]() {
    return this.toJSON();
  }
};
var StructuralProto = {
  [symbol]() {
    return structureKeys(this, Object.keys(this));
  },
  [symbol2](that) {
    const selfKeys = Object.keys(this);
    const thatKeys = Object.keys(that);
    if (selfKeys.length !== thatKeys.length)
      return false;
    for (let i = 0;i < selfKeys.length; i++) {
      if (selfKeys[i] !== thatKeys[i] || !equals(this[selfKeys[i]], that[selfKeys[i]])) {
        return false;
      }
    }
    return true;
  }
};
var EffectProto = {
  [EffectTypeId]: effectVariance,
  ...PipeInspectableProto,
  [Symbol.iterator]() {
    return new SingleShotGen(this);
  },
  toJSON() {
    return {
      _id: "Effect",
      op: this[identifier],
      ...args in this ? {
        args: this[args]
      } : undefined
    };
  }
};
var isExit = (u) => hasProperty(u, ExitTypeId);
var CauseTypeId = "~effect/Cause";
var CauseReasonTypeId = "~effect/Cause/Reason";
var isCause = (self) => hasProperty(self, CauseTypeId);
class CauseImpl {
  constructor(failures) {
    this[CauseTypeId] = CauseTypeId;
    this.reasons = failures;
  }
  pipe() {
    return pipeArguments(this, arguments);
  }
  toJSON() {
    return {
      _id: "Cause",
      reasons: this.reasons.map((f) => f.toJSON())
    };
  }
  toString() {
    return `Cause(${format(this.reasons)})`;
  }
  [NodeInspectSymbol]() {
    return this.toJSON();
  }
  [symbol2](that) {
    return isCause(that) && this.reasons.length === that.reasons.length && this.reasons.every((e, i) => equals(e, that.reasons[i]));
  }
  [symbol]() {
    return array(this.reasons);
  }
}
var annotationsMap = /* @__PURE__ */ new WeakMap;

class ReasonBase {
  [CauseReasonTypeId];
  annotations;
  _tag;
  constructor(_tag, annotations, originalError) {
    this[CauseReasonTypeId] = CauseReasonTypeId;
    this._tag = _tag;
    if (annotations !== constEmptyAnnotations && typeof originalError === "object" && originalError !== null && annotations.size > 0) {
      const prevAnnotations = annotationsMap.get(originalError);
      if (prevAnnotations) {
        annotations = new Map([...prevAnnotations, ...annotations]);
      }
      annotationsMap.set(originalError, annotations);
    }
    this.annotations = annotations;
  }
  annotate(annotations, options) {
    if (annotations.mapUnsafe.size === 0)
      return this;
    const newAnnotations = new Map(this.annotations);
    annotations.mapUnsafe.forEach((value, key) => {
      if (options?.overwrite !== true && newAnnotations.has(key))
        return;
      newAnnotations.set(key, value);
    });
    if (options?.overwrite !== true && newAnnotations.size === this.annotations.size)
      return this;
    const self = Object.assign(Object.create(Object.getPrototypeOf(this)), this);
    self.annotations = newAnnotations;
    return self;
  }
  pipe() {
    return pipeArguments(this, arguments);
  }
  toString() {
    return format(this);
  }
  [NodeInspectSymbol]() {
    return this.toString();
  }
}
var constEmptyAnnotations = /* @__PURE__ */ new Map;

class Fail extends ReasonBase {
  constructor(error, annotations = constEmptyAnnotations) {
    super("Fail", annotations, error);
    this.error = error;
  }
  toString() {
    return `Fail(${format(this.error)})`;
  }
  toJSON() {
    return {
      _tag: "Fail",
      error: this.error
    };
  }
  [symbol2](that) {
    return isFailReason(that) && equals(this.error, that.error) && equals(this.annotations, that.annotations);
  }
  [symbol]() {
    return combine(string(this._tag))(combine(hash(this.error))(hash(this.annotations)));
  }
}
var causeFromReasons = (reasons) => new CauseImpl(reasons);
var dedupeReasons = (self, that) => {
  const buckets = new Map;
  const out = [];
  for (const reason of self.concat(that)) {
    const hash2 = hash(reason);
    const bucket = buckets.get(hash2);
    if (bucket === undefined) {
      buckets.set(hash2, [reason]);
    } else if (bucket.some((previous) => equals(previous, reason))) {
      continue;
    } else {
      bucket.push(reason);
    }
    out.push(reason);
  }
  return out;
};
var causeCombine = /* @__PURE__ */ dual(2, (self, that) => {
  if (self.reasons.length === 0) {
    return that;
  } else if (that.reasons.length === 0) {
    return self;
  }
  const newCause = new CauseImpl(dedupeReasons(self.reasons, that.reasons));
  return equals(self, newCause) ? self : newCause;
});
var causeAddInterrupts = (self, interrupts) => {
  const reasons = self.reasons.slice();
  for (const reason of interrupts.reasons) {
    if (isInterruptReason(reason) && !reasons.some((r) => isInterruptReason(r) && r.fiberId === reason.fiberId && r.annotations === reason.annotations)) {
      reasons.push(reason);
    }
  }
  return reasons.length === self.reasons.length ? self : new CauseImpl(reasons);
};
var causeFail = (error) => new CauseImpl([new Fail(error)]);

class Die extends ReasonBase {
  constructor(defect, annotations = constEmptyAnnotations) {
    super("Die", annotations, defect);
    this.defect = defect;
  }
  toString() {
    return `Die(${format(this.defect)})`;
  }
  toJSON() {
    return {
      _tag: "Die",
      defect: this.defect
    };
  }
  [symbol2](that) {
    return isDieReason(that) && equals(this.defect, that.defect) && equals(this.annotations, that.annotations);
  }
  [symbol]() {
    return combine(string(this._tag))(combine(hash(this.defect))(hash(this.annotations)));
  }
}
var causeDie = (defect) => new CauseImpl([new Die(defect)]);
var causeAnnotate = /* @__PURE__ */ dual((args) => isCause(args[0]), (self, annotations, options) => {
  if (annotations.mapUnsafe.size === 0)
    return self;
  return new CauseImpl(self.reasons.map((f) => f.annotate(annotations, options)));
});
var isFailReason = (self) => self._tag === "Fail";
var isDieReason = (self) => self._tag === "Die";
var isInterruptReason = (self) => self._tag === "Interrupt";
function defaultEvaluate(_fiber) {
  return exitDie(`Effect.evaluate: Not implemented`);
}
var makePrimitiveProto = (options) => ({
  ...EffectProto,
  [identifier]: options.op,
  [evaluate]: options[evaluate] ?? defaultEvaluate,
  [contA]: options[contA],
  [contE]: options[contE],
  [contAll]: options[contAll]
});
var makePrimitive = (options) => {
  const Proto = makePrimitiveProto(options);
  const PrimitiveImpl = function(value) {
    this[args] = value;
  };
  PrimitiveImpl.prototype = Proto;
  return function(value) {
    return new PrimitiveImpl(value);
  };
};
var makeExit = (options) => {
  const Proto = {
    [ExitTypeId]: ExitTypeId,
    _tag: options.op,
    get [options.prop]() {
      return this[args];
    },
    ...makePrimitiveProto(options),
    toString() {
      return `${options.op}(${format(this[args])})`;
    },
    toJSON() {
      return {
        _id: "Exit",
        _tag: options.op,
        [options.prop]: this[args]
      };
    },
    [symbol2](that) {
      return isExit(that) && that._tag === this._tag && equals(this[args], that[args]);
    },
    [symbol]() {
      return combine(string(options.op), hash(this[args]));
    }
  };
  const ExitPrimitive = function(value) {
    this[args] = value;
  };
  ExitPrimitive.prototype = Proto;
  return function(value) {
    return new ExitPrimitive(value);
  };
};
var exitSucceed = /* @__PURE__ */ makeExit({
  op: "Success",
  prop: "value",
  [evaluate](fiber) {
    const cont = fiber.getCont(contA);
    return cont ? cont[contA](this[args], fiber, this) : fiber.yieldWith(this);
  }
});
var StackTraceKey = {
  key: "effect/Cause/StackTrace"
};
var InterruptorStackTrace = {
  key: "effect/Cause/InterruptorStackTrace"
};
var exitFailCause = /* @__PURE__ */ makeExit({
  op: "Failure",
  prop: "cause",
  [evaluate](fiber) {
    let cause = this[args];
    let annotated = false;
    if (fiber.cache.stackFrame) {
      cause = causeAnnotate(cause, {
        mapUnsafe: new Map([[StackTraceKey.key, fiber.cache.stackFrame]])
      });
      annotated = true;
    }
    let cont = fiber.getCont(contE);
    const interruptedCause = fiber._interruptedCause;
    if (interruptedCause && fiber.interruptible) {
      let skippedHandler = false;
      while (cont && fiber.interruptible) {
        skippedHandler ||= identifier in cont;
        cont = fiber.getCont(contE);
      }
      if (skippedHandler) {
        cause = causeFromReasons(cause.reasons.filter((reason) => reason._tag !== "Fail"));
      }
      cause = causeAddInterrupts(cause, interruptedCause);
      annotated = true;
    }
    return cont ? cont[contE](cause, fiber, annotated ? undefined : this) : fiber.yieldWith(annotated ? exitFailCause(cause) : this);
  }
});
var exitFail = (e) => exitFailCause(causeFail(e));
var exitDie = (defect) => exitFailCause(causeDie(defect));
var withFiber = /* @__PURE__ */ makePrimitive({
  op: "WithFiber",
  [evaluate](fiber) {
    return this[args](fiber);
  }
});
var withFiberSucceed = /* @__PURE__ */ makePrimitive({
  op: "WithFiberSucceed",
  [evaluate](fiber) {
    const value = this[args](fiber);
    const cont = fiber.getCont(contA);
    return cont ? cont[contA](value, fiber) : fiber.yieldWith(exitSucceed(value));
  }
});
var YieldableError = /* @__PURE__ */ function() {

  class YieldableError extends globalThis.Error {
  }
  const proto = /* @__PURE__ */ makePrimitiveProto({
    op: "YieldableError",
    [evaluate]() {
      return exitFail(this);
    }
  });
  delete proto.toString;
  Object.assign(YieldableError.prototype, proto);
  return YieldableError;
}();
var Error2 = /* @__PURE__ */ function() {
  const plainArgsSymbol = /* @__PURE__ */ Symbol.for("effect/Data/Error/plainArgs");
  return class Base extends YieldableError {
    constructor(args) {
      super(args?.message, args?.cause ? {
        cause: args.cause
      } : undefined);
      if (args) {
        assignProperties(this, args);
        Object.defineProperty(this, plainArgsSymbol, {
          value: args,
          enumerable: false
        });
      }
    }
    toJSON() {
      return {
        ...this[plainArgsSymbol],
        ...this
      };
    }
  };
}();
var TaggedError = (tag) => {

  class Base extends Error2 {
    _tag = tag;
  }
  Base.prototype.name = tag;
  return Base;
};
var DoneTypeId = "~effect/Cause/Done";
var isDone = (u) => hasProperty(u, DoneTypeId);
var DoneVoid = {
  [DoneTypeId]: DoneTypeId,
  _tag: "Done",
  value: undefined
};

// node_modules/effect/dist/Effectable.js
var Prototype2 = (options) => makePrimitiveProto({
  op: options.label,
  [evaluate]: options.evaluate
});

// node_modules/effect/dist/internal/option.js
var TypeId = "~effect/Option";
var CommonProto = {
  [TypeId]: {
    _A: (_) => _
  },
  ...PipeInspectableProto,
  [Symbol.iterator]() {
    return new SingleShotGen(this);
  }
};
var SomeProto = /* @__PURE__ */ Object.defineProperty(/* @__PURE__ */ Object.assign(/* @__PURE__ */ Object.create(CommonProto), {
  _tag: "Some",
  _op: "Some",
  [symbol2](that) {
    return isOption(that) && isSome(that) && equals(this.value, that.value);
  },
  [symbol]() {
    return combine(hash(this._tag))(hash(this.value));
  },
  toString() {
    return `some(${format(this.value)})`;
  },
  toJSON() {
    return {
      _id: "Option",
      _tag: this._tag,
      value: toJson(this.value)
    };
  }
}), "valueOrUndefined", {
  get() {
    return this.value;
  }
});
var NoneHash = /* @__PURE__ */ hash("None");
var NoneProto = /* @__PURE__ */ Object.assign(/* @__PURE__ */ Object.create(CommonProto), {
  _tag: "None",
  _op: "None",
  valueOrUndefined: undefined,
  [symbol2](that) {
    return isOption(that) && isNone(that);
  },
  [symbol]() {
    return NoneHash;
  },
  toString() {
    return `none()`;
  },
  toJSON() {
    return {
      _id: "Option",
      _tag: this._tag
    };
  }
});
var isOption = (input) => hasProperty(input, TypeId);
var isNone = (fa) => fa._tag === "None";
var isSome = (fa) => fa._tag === "Some";
var none = /* @__PURE__ */ Object.create(NoneProto);
var SomeImpl = function(value) {
  this.value = value;
};
SomeImpl.prototype = SomeProto;
var some = (value) => new SomeImpl(value);

// node_modules/effect/dist/internal/result.js
var TypeId2 = "~effect/Result";
var CommonProto2 = {
  [TypeId2]: {
    _A: (_) => _,
    _E: (_) => _
  },
  ...PipeInspectableProto,
  [Symbol.iterator]() {
    return new SingleShotGen(this);
  }
};
var SuccessProto = /* @__PURE__ */ Object.assign(/* @__PURE__ */ Object.create(CommonProto2), {
  _tag: "Success",
  _op: "Success",
  [symbol2](that) {
    return isResult(that) && isSuccess(that) && equals(this.success, that.success);
  },
  [symbol]() {
    return combine(hash(this._tag))(hash(this.success));
  },
  toString() {
    return `success(${format(this.success)})`;
  },
  toJSON() {
    return {
      _id: "Result",
      _tag: this._tag,
      value: toJson(this.success)
    };
  }
});
var FailureProto = /* @__PURE__ */ Object.assign(/* @__PURE__ */ Object.create(CommonProto2), {
  _tag: "Failure",
  _op: "Failure",
  [symbol2](that) {
    return isResult(that) && isFailure(that) && equals(this.failure, that.failure);
  },
  [symbol]() {
    return combine(hash(this._tag))(hash(this.failure));
  },
  toString() {
    return `failure(${format(this.failure)})`;
  },
  toJSON() {
    return {
      _id: "Result",
      _tag: this._tag,
      failure: toJson(this.failure)
    };
  }
});
var isResult = (input) => hasProperty(input, TypeId2);
var isFailure = (result) => result._tag === "Failure";
var isSuccess = (result) => result._tag === "Success";
var FailureImpl = function(failure) {
  this.failure = failure;
};
FailureImpl.prototype = FailureProto;
var fail = (failure) => new FailureImpl(failure);
var SuccessImpl = function(success) {
  this.success = success;
};
SuccessImpl.prototype = SuccessProto;
var succeed = (success) => new SuccessImpl(success);

// node_modules/effect/dist/Option.js
var none2 = () => none;
var some2 = some;

// node_modules/effect/dist/Context.js
var ServiceTypeId = "~effect/Context/Service";
var Service = function() {
  function KeyClass() {}
  const self = KeyClass;
  Object.setPrototypeOf(self, ServiceProto);
  const init = (key, options) => {
    self.key = key;
    if (options?.defaultValue) {
      self[ReferenceTypeId] = ReferenceTypeId;
      self.defaultValue = options.defaultValue;
    }
    if (options?.make) {
      self.make = options.make;
    }
    if (options?.fiberCached) {
      cacheKeys.add(key);
    }
    return self;
  };
  return arguments.length > 0 ? init(arguments[0], arguments[1]) : init;
};
var ServiceProto = {
  [ServiceTypeId]: ServiceTypeId,
  .../* @__PURE__ */ Prototype2({
    label: "Service",
    evaluate(fiber) {
      return exitSucceed(get(fiber.context, this));
    }
  }),
  toJSON() {
    return {
      _id: "Service",
      key: this.key
    };
  },
  of(self) {
    return self;
  },
  context(self) {
    return make(this, self);
  },
  use(f) {
    return withFiber((fiber) => f(get(fiber.context, this)));
  },
  useSync(f) {
    return withFiber((fiber) => exitSucceed(f(get(fiber.context, this))));
  }
};
var cacheKeys = /* @__PURE__ */ new Set;
var ReferenceTypeId = "~effect/Context/Reference";
var TypeId3 = "~effect/Context";
var FlattenAfterBaseHits = 8;
var makeImpl = (cacheRoot, base, overlay, depth, maxDepth) => {
  const self = Object.create(Proto);
  self.cacheRoot = cacheRoot ?? self;
  self.base = base;
  self.overlay = overlay;
  self.depth = depth;
  self._flat = undefined;
  self.baseHits = 0;
  self.maxDepth = maxDepth;
  return self;
};
var applyOverlays = (map, overlay) => {
  if (!overlay)
    return;
  applyOverlays(map, overlay.parent);
  map.set(overlay.key, overlay.value);
};
var flatten = (self) => {
  if (self._flat)
    return self._flat;
  if (!self.overlay)
    return self._flat = self.base;
  const map = new Map(self.base);
  applyOverlays(map, self.overlay);
  return self._flat = map;
};
var notFound = /* @__PURE__ */ Symbol();
var lookup = (self, key) => {
  const impl = self;
  for (let overlay = impl.overlay;overlay; overlay = overlay.parent) {
    if (overlay.key === key)
      return overlay.value;
  }
  const value = impl.base.get(key);
  if (value === undefined && !impl.base.has(key))
    return notFound;
  if (impl.overlay && ++impl.baseHits >= impl.base.size && impl.baseHits >= FlattenAfterBaseHits) {
    impl.base = flatten(impl);
    impl.overlay = undefined;
    impl.depth = 0;
  }
  return value;
};
var makeUnsafe = (mapUnsafe, options) => {
  const maxDepth = options?.maxDepth;
  return makeImpl(undefined, mapUnsafe, undefined, 0, Number.isInteger(maxDepth) && maxDepth >= 0 ? maxDepth : 8);
};
var Proto = {
  get mapUnsafe() {
    return flatten(this);
  },
  ...PipeInspectableProto,
  [TypeId3]: {
    _Services: (_) => _
  },
  toJSON() {
    return {
      _id: "Context",
      services: Array.from(this.mapUnsafe).map(([key, value]) => ({
        key,
        value
      }))
    };
  },
  [symbol2](that) {
    if (!isContext(that))
      return false;
    const self = this.mapUnsafe;
    const other = that.mapUnsafe;
    if (self.size !== other.size)
      return false;
    for (const [key, value] of self) {
      if (!other.has(key) || !equals(value, other.get(key)))
        return false;
    }
    return true;
  },
  [symbol]() {
    return number(this.mapUnsafe.size);
  }
};
var hasSameCache = (self, that) => self.cacheRoot === that.cacheRoot;
var isContext = (u) => hasProperty(u, TypeId3);
var isReference = (u) => !!u[ReferenceTypeId];
var empty = () => emptyContext2;
var emptyContext2 = /* @__PURE__ */ makeUnsafe(/* @__PURE__ */ new Map);
var make = (key, service) => makeUnsafe(new Map([[key.key, service]]));
var add = /* @__PURE__ */ dual(3, (self, key, service) => addUnsafe(self, key.key, service));
var addUnsafe = (self, key, service) => {
  const impl = self;
  const cacheRoot = cacheKeys.has(key) ? undefined : impl.cacheRoot;
  if (impl.depth >= impl.maxDepth) {
    const map = new Map(impl._flat ?? impl.base);
    if (!impl._flat)
      applyOverlays(map, impl.overlay);
    map.set(key, service);
    return makeImpl(cacheRoot, map, undefined, 0, impl.maxDepth);
  }
  return makeImpl(cacheRoot, impl.base, {
    key,
    value: service,
    parent: impl.overlay
  }, impl.depth + 1, impl.maxDepth);
};
var getOrUndefinedUnsafe = (self, key) => {
  const value = lookup(self, key);
  return value === notFound ? undefined : value;
};
var getUnsafe = /* @__PURE__ */ dual(2, (self, service) => {
  const value = lookup(self, service.key);
  if (value === notFound) {
    if (isReference(service))
      return getDefaultValue(service);
    throw serviceNotFoundError(service);
  }
  return value;
});
var get = getUnsafe;
var defaultValueCacheKey = "~effect/Context/defaultValue";
var getDefaultValue = (ref) => {
  if (defaultValueCacheKey in ref) {
    return ref[defaultValueCacheKey];
  }
  return ref[defaultValueCacheKey] = ref.defaultValue();
};
var serviceNotFoundError = (service) => {
  const error = new Error(`Service not found${service.key ? `: ${String(service.key)}` : ""}`);
  if (error.stack) {
    const lines = error.stack.split(`
`);
    lines.splice(1, 3);
    error.stack = lines.join(`
`);
  }
  return error;
};
var Reference = Service;

// node_modules/effect/dist/internal/array.js
var isArrayNonEmpty = (self) => self.length > 0;

// node_modules/effect/dist/Result.js
var succeed2 = succeed;
var fail2 = fail;
var isFailure2 = isFailure;
var match = /* @__PURE__ */ dual(2, (self, {
  onFailure,
  onSuccess
}) => isFailure2(self) ? onFailure(self.failure) : onSuccess(self.success));

// node_modules/effect/dist/Array.js
var Array2 = globalThis.Array;
var append = /* @__PURE__ */ dual(2, (self, last) => [...self, last]);
var isArray = Array2.isArray;
var isArrayNonEmpty2 = isArrayNonEmpty;
var isReadonlyArrayNonEmpty = isArrayNonEmpty;
var empty2 = () => [];
var map = /* @__PURE__ */ dual(2, (self, f) => self.map(f));

// node_modules/effect/dist/Scheduler.js
var Scheduler = /* @__PURE__ */ Reference("effect/Scheduler", {
  fiberCached: true,
  defaultValue: () => new MixedScheduler
});
var setMicrotask = (f) => {
  let cancelled = false;
  Promise.resolve().then(() => {
    if (!cancelled)
      f();
  });
  return () => {
    cancelled = true;
  };
};
var setTimer = "setImmediate" in globalThis ? (f) => {
  const timer = globalThis.setImmediate(f);
  return () => globalThis.clearImmediate(timer);
} : (f) => {
  const timer = setTimeout(f, 0);
  return () => clearTimeout(timer);
};
var setImmediate = (f) => {
  try {
    return setTimer(f);
  } catch {
    return setMicrotask(f);
  }
};

class PriorityBuckets {
  buckets = [];
  scheduleTask(task, priority) {
    const buckets = this.buckets;
    const len = buckets.length;
    let bucket;
    let index = 0;
    for (;index < len; index++) {
      if (buckets[index][0] > priority)
        break;
      bucket = buckets[index];
    }
    if (bucket && bucket[0] === priority) {
      bucket[1].push(task);
    } else if (index === len) {
      buckets.push([priority, [task]]);
    } else {
      buckets.splice(index, 0, [priority, [task]]);
    }
  }
  drain() {
    const buckets = this.buckets;
    this.buckets = [];
    return buckets;
  }
}

class MixedScheduler {
  executionMode;
  setImmediate;
  constructor(executionMode = "async", setImmediateFn) {
    this.executionMode = executionMode;
    this.setImmediate = setImmediateFn ?? (executionMode === "sync" ? setMicrotask : setImmediate);
  }
  shouldYield(fiber) {
    return fiber.currentOpCount >= fiber.cache.maxOpsBeforeYield;
  }
  makeDispatcher() {
    return new MixedSchedulerDispatcher(this.setImmediate);
  }
}

class MixedSchedulerDispatcher {
  tasks = /* @__PURE__ */ new PriorityBuckets;
  running = undefined;
  setImmediate;
  constructor(setImmediateFn = setImmediate) {
    this.setImmediate = setImmediateFn;
  }
  scheduleTask(task, priority) {
    this.tasks.scheduleTask(task, priority);
    if (this.running === undefined) {
      this.running = this.setImmediate(this.afterScheduled);
    }
  }
  afterScheduled = () => {
    this.running = undefined;
    this.runTasks();
  };
  runTasks() {
    const buckets = this.tasks.drain();
    for (let i = 0;i < buckets.length; i++) {
      const toRun = buckets[i][1];
      for (let j = 0;j < toRun.length; j++) {
        toRun[j]();
      }
    }
  }
  flush() {
    while (this.tasks.buckets.length > 0) {
      if (this.running !== undefined) {
        this.running();
        this.running = undefined;
      }
      this.runTasks();
    }
  }
}
var MaxOpsBeforeYield = /* @__PURE__ */ Reference("effect/Scheduler/MaxOpsBeforeYield", {
  fiberCached: true,
  defaultValue: () => 2048
});
var PreventSchedulerYield = /* @__PURE__ */ Reference("effect/Scheduler/PreventSchedulerYield", {
  fiberCached: true,
  defaultValue: () => false
});

// node_modules/effect/dist/Data.js
var TaggedError2 = TaggedError;

// node_modules/effect/dist/encoding/EncodingError.js
var EncodingErrorTypeId = "~effect/encoding/EncodingError";

class EncodingError extends (/* @__PURE__ */ TaggedError2("EncodingError")) {
  [EncodingErrorTypeId] = EncodingErrorTypeId;
}

// node_modules/effect/dist/Tracer.js
var ParentSpanKey = "effect/Tracer/ParentSpan";
var TracerKey = "effect/Tracer";

// node_modules/effect/dist/internal/metric.js
var FiberRuntimeMetricsKey = "effect/Metric/FiberRuntimeMetrics";

// node_modules/effect/dist/internal/references.js
var CurrentStackFrame = /* @__PURE__ */ Reference("effect/References/CurrentStackFrame", {
  fiberCached: true,
  defaultValue: constUndefined
});
var TracerEnabled = /* @__PURE__ */ Reference("effect/References/TracerEnabled", {
  fiberCached: true,
  defaultValue: constTrue
});
var CurrentLogLevel = /* @__PURE__ */ Reference("effect/References/CurrentLogLevel", {
  fiberCached: true,
  defaultValue: () => "Info"
});
var MinimumLogLevel = /* @__PURE__ */ Reference("effect/References/MinimumLogLevel", {
  fiberCached: true,
  defaultValue: () => "Info"
});

// node_modules/effect/dist/internal/effect.js
class Interrupt extends ReasonBase {
  constructor(fiberId, annotations = constEmptyAnnotations) {
    super("Interrupt", annotations, "Interrupted");
    this.fiberId = fiberId;
  }
  toString() {
    return `Interrupt(${this.fiberId})`;
  }
  toJSON() {
    return {
      _tag: "Interrupt",
      fiberId: this.fiberId
    };
  }
  [symbol2](that) {
    return isInterruptReason(that) && this.fiberId === that.fiberId && this.annotations === that.annotations;
  }
  [symbol]() {
    return string(`${this._tag}:${this.fiberId}`);
  }
}
var causeInterrupt = (fiberId) => new CauseImpl([new Interrupt(fiberId)]);
var hasFails = (self) => self.reasons.some(isFailReason);
var hasDies = (self) => self.reasons.some(isDieReason);
var causeElectDefects = (self) => hasDies(self) && hasFails(self) ? causeFromReasons(self.reasons.map((reason) => reason._tag === "Fail" && !isDone(reason.error) ? new Die(reason.error, reason.annotations) : reason)) : self;
var hasInterrupts = (self) => self.reasons.some(isInterruptReason);
var causeMap = /* @__PURE__ */ dual(2, (self, f) => {
  let hasFail = false;
  const failures = self.reasons.map((failure) => {
    if (isFailReason(failure)) {
      hasFail = true;
      return new Fail(f(failure.error), failure.annotations);
    }
    return failure;
  });
  return hasFail ? causeFromReasons(failures) : self;
});
var FiberTypeId = "~effect/Fiber";
var fiberVariance = {
  _A: identity,
  _E: identity
};
var fiberIdStore = {
  id: 0
};
var AsyncResource = /* @__PURE__ */ (() => {
  try {
    return globalThis.process?.getBuiltinModule?.("node:async_hooks")?.AsyncResource;
  } catch {
    return;
  }
})();
var captureAsyncContext = () => AsyncResource === undefined ? undefined : new AsyncResource("effect/Fiber");
var getCurrentFiber = () => globalThis[currentFiberTypeId];

class FiberImpl {
  constructor(context, interruptible = true) {
    this.setContext(context);
    this.id = ++fiberIdStore.id;
    this.currentOpCount = 0;
    this.interruptible = interruptible;
    this._stack = [];
    this._observers = undefined;
    this._exit = undefined;
    this._children = undefined;
    this._interruptedCause = undefined;
    this._yielded = undefined;
    this._running = false;
    this._deferredInterrupt = false;
    this._parent = undefined;
    this._asyncContext = undefined;
    this.cache.runtimeMetrics?.recordFiberStart(this.context);
  }
  get [FiberTypeId]() {
    return fiberVariance;
  }
  get currentDispatcher() {
    return this._dispatcher ??= this.cache.scheduler.makeDispatcher();
  }
  getRef(ref) {
    return get(this.context, ref);
  }
  addObserver(cb) {
    if (this._exit) {
      cb(this._exit);
      return constVoid;
    }
    if (this._observers === undefined) {
      this._observers = [cb];
    } else {
      this._observers.push(cb);
    }
    return () => this.removeObserver(cb);
  }
  removeObserver(cb) {
    if (this._exit || this._observers === undefined)
      return;
    const index = this._observers.indexOf(cb);
    if (index >= 0) {
      this._observers.splice(index, 1);
    }
  }
  interruptUnsafe(fiberId, annotations) {
    if (this._exit) {
      return;
    }
    let cause = causeInterrupt(fiberId);
    if (this.cache.stackFrame) {
      cause = causeAnnotate(cause, make(StackTraceKey, this.cache.stackFrame));
    }
    if (annotations) {
      cause = causeAnnotate(cause, annotations);
    }
    this._interruptedCause = this._interruptedCause ? causeAddInterrupts(this._interruptedCause, cause) : cause;
    if (this.interruptible) {
      if (this._running) {
        this._deferredInterrupt = true;
      } else {
        this.evaluate(failCause(this._interruptedCause));
      }
    }
  }
  pollUnsafe() {
    return this._exit;
  }
  evaluate(effect) {
    if (this._exit) {
      return;
    } else if (this._asyncContext !== undefined) {
      const asyncContext = this._asyncContext;
      this._asyncContext = undefined;
      try {
        return asyncContext.runInAsyncScope(this.evaluate, this, effect);
      } finally {
        asyncContext.emitDestroy();
      }
    } else if (this._yielded !== undefined) {
      const yielded = this._yielded;
      this._yielded = undefined;
      yielded();
    }
    const exit = this.runLoop(effect);
    if (exit === Yield) {
      this._asyncContext = captureAsyncContext();
      return;
    }
    const interruptChildren = fiberMiddleware.interruptChildren && fiberMiddleware.interruptChildren(this);
    if (interruptChildren !== undefined) {
      return this.evaluate(flatMap(interruptChildren, () => exit));
    }
    this._exit = exit;
    this.cache.runtimeMetrics?.recordFiberEnd(this.context, this._exit);
    if (this._parent) {
      this._parent._children?.delete(this);
      this._parent = undefined;
    }
    if (this._observers !== undefined) {
      const observers = this._observers;
      this._observers = undefined;
      for (let i = 0;i < observers.length; i++) {
        observers[i](exit);
      }
    }
    this._stack.length = 0;
    this._children = undefined;
    this.context = empty();
  }
  runLoop(effect) {
    const prevFiber = globalThis[currentFiberTypeId];
    globalThis[currentFiberTypeId] = this;
    const prevRunning = this._running;
    this._running = true;
    let yielding = false;
    let current = effect;
    this.currentOpCount = 0;
    try {
      while (true) {
        try {
          if (this._deferredInterrupt) {
            this._deferredInterrupt = false;
            current = failCause(this._interruptedCause);
          }
          this.currentOpCount++;
          const cache = this.cache;
          if (!yielding && !cache.preventYield && cache.scheduler.shouldYield(this)) {
            yielding = true;
            const prev = current;
            current = flatMap(yieldNow, () => prev);
          }
          current = cache.tracerContext ? cache.tracerContext(current, this) : current[evaluate](this);
          if (current === Yield) {
            const yielded = this._yielded;
            if (ExitTypeId in yielded) {
              this._deferredInterrupt = false;
              this._yielded = undefined;
              return yielded;
            } else if (this._deferredInterrupt) {
              this._yielded = undefined;
              yielded();
              continue;
            }
            return Yield;
          }
        } catch (error) {
          if (!hasProperty(current, evaluate)) {
            return exitDie(`Fiber.runLoop: Not a valid effect: ${String(current)}`);
          }
          current = exitDie(error);
        }
      }
    } finally {
      this._running = prevRunning;
      globalThis[currentFiberTypeId] = prevFiber;
    }
  }
  getCont(symbol) {
    if (this._deferredInterrupt) {
      this._deferredInterrupt = false;
      return deferredInterruptCont;
    }
    while (true) {
      const op = this._stack.pop();
      if (!op)
        return;
      const all = op[contAll];
      if (all !== undefined) {
        const cont = all.call(op, this);
        if (cont) {
          cont[symbol] = cont;
          return cont;
        }
      }
      if (op[symbol])
        return op;
    }
  }
  succeedWith(value) {
    if ((++this.currentOpCount & maxInlineSteps - 1) === 0) {
      return exitSucceed(value);
    }
    const cont = this.getCont(contA);
    return cont ? cont[contA](value, this) : this.yieldWith(exitSucceed(value));
  }
  yieldWith(value) {
    this._yielded = value;
    return Yield;
  }
  children() {
    return this._children ??= new Set;
  }
  pipe() {
    return pipeArguments(this, arguments);
  }
  setContext(context) {
    const previous = this.context;
    this.context = context;
    if (previous !== undefined && hasSameCache(previous, context))
      return;
    const root = context.cacheRoot;
    const cache = root._fiberCache ??= makeFiberContextCache(context);
    if (this.cache?.scheduler !== cache.scheduler) {
      this._dispatcher = undefined;
    }
    this.cache = cache;
  }
  get currentSpanLocal() {
    const span = this.cache.span;
    return span?._tag === "Span" ? span : undefined;
  }
}
var makeFiberContextCache = (context) => {
  const currentTracer = getOrUndefinedUnsafe(context, TracerKey);
  return {
    scheduler: get(context, Scheduler),
    tracer: currentTracer,
    tracerContext: currentTracer ? currentTracer["context"] : undefined,
    tracerEnabled: get(context, TracerEnabled),
    span: getOrUndefinedUnsafe(context, ParentSpanKey),
    logLevel: get(context, CurrentLogLevel),
    minimumLogLevel: get(context, MinimumLogLevel),
    stackFrame: get(context, CurrentStackFrame),
    runtimeMetrics: getOrUndefinedUnsafe(context, FiberRuntimeMetricsKey),
    maxOpsBeforeYield: get(context, MaxOpsBeforeYield),
    preventYield: get(context, PreventSchedulerYield)
  };
};
var deferredInterruptCont = {
  [contA](_value, fiber) {
    return failCause(fiber._interruptedCause);
  },
  [contE](_cause, fiber) {
    return failCause(fiber._interruptedCause);
  }
};
var maxInlineSteps = 32;
var fiberMiddleware = {
  interruptChildren: undefined
};
var fiberStackAnnotations = (fiber) => {
  if (!fiber.cache.stackFrame)
    return;
  const annotations = new Map;
  annotations.set(InterruptorStackTrace.key, fiber.cache.stackFrame);
  return makeUnsafe(annotations);
};
var fiberAwaitAll = (self) => callback((resume) => {
  const iter = self[Symbol.iterator]();
  const exits = [];
  let cancel = undefined;
  function loop() {
    let result = iter.next();
    while (!result.done) {
      if (result.value._exit) {
        exits.push(result.value._exit);
        result = iter.next();
        continue;
      }
      cancel = result.value.addObserver((exit) => {
        exits.push(exit);
        loop();
      });
      return;
    }
    resume(succeed3(exits));
  }
  loop();
  return sync(() => cancel?.());
});
var fiberInterruptAll = (fibers) => withFiber((parent) => {
  const annotations = fiberStackAnnotations(parent);
  let fiberArr = empty2();
  for (const fiber of fibers) {
    fiber.interruptUnsafe(parent.id, annotations);
    fiberArr.push(fiber);
  }
  return asVoid(fiberAwaitAll(fiberArr));
});
var succeed3 = exitSucceed;
var failCause = exitFailCause;
var fail3 = exitFail;
var sync = /* @__PURE__ */ makePrimitive({
  op: "Sync",
  [evaluate](fiber) {
    const thunk = this[args];
    const value = thunk();
    const cont = fiber.getCont(contA);
    return cont ? cont[contA](value, fiber) : fiber.yieldWith(exitSucceed(value));
  }
});
var suspend = /* @__PURE__ */ makePrimitive({
  op: "Suspend",
  [evaluate](_fiber) {
    const thunk = this[args];
    return thunk();
  }
});
var fromResult = /* @__PURE__ */ match({
  onFailure: fail3,
  onSuccess: succeed3
});
var yieldNowWith = /* @__PURE__ */ makePrimitive({
  op: "Yield",
  [evaluate](fiber) {
    let resumed = false;
    fiber.currentDispatcher.scheduleTask(() => {
      if (resumed)
        return;
      fiber.evaluate(exitVoid);
    }, this[args] ?? 0);
    return fiber.yieldWith(() => {
      resumed = true;
    });
  }
});
var yieldNow = /* @__PURE__ */ yieldNowWith(0);
var failCauseSync = (evaluate) => suspend(() => failCause(evaluate()));
var die = (defect) => exitDie(defect);
var void_ = /* @__PURE__ */ succeed3(undefined);
var try_ = (options) => {
  const evaluate = typeof options === "function" ? options : options.try;
  const catcher = typeof options === "function" ? (cause) => new UnknownError(cause, "An error occurred in Effect.try") : options.catch;
  return suspend(() => {
    try {
      return succeed3(evaluate());
    } catch (err) {
      return fail3(catcher(err));
    }
  });
};
var tryPromise = (options) => {
  const f = typeof options === "function" ? options : options.try;
  const catcher = typeof options === "function" ? (cause) => new UnknownError(cause, "An error occurred in Effect.tryPromise") : options.catch;
  return callbackOptions(function(resume, signal) {
    const failWithCatch = (cause) => suspend(() => {
      try {
        return fail3(internalCall(() => catcher(cause)));
      } catch (err) {
        return die(err);
      }
    });
    try {
      f(signal).then((a) => resume(succeed3(a)), (e) => resume(failWithCatch(e)));
    } catch (err) {
      resume(failWithCatch(err));
    }
  }, f.length !== 0);
};
var callbackOptions = /* @__PURE__ */ function() {
  const Proto = /* @__PURE__ */ makePrimitiveProto({
    op: "Async",
    [evaluate](fiber) {
      let resumed = false;
      let yielded = false;
      const controller = this.withSignal ? new AbortController : undefined;
      const onCancel = this.register.call(fiber.cache.scheduler, (effect) => {
        if (resumed)
          return;
        resumed = true;
        if (yielded) {
          fiber.evaluate(effect);
        } else {
          yielded = effect;
        }
      }, controller?.signal);
      if (yielded !== false)
        return yielded;
      yielded = true;
      fiber.yieldWith(() => {
        resumed = true;
      });
      if (controller === undefined && onCancel === undefined) {
        return Yield;
      }
      fiber._stack.push(asyncFinalizer(() => {
        resumed = true;
        controller?.abort();
        return onCancel ?? exitVoid;
      }));
      return Yield;
    }
  });
  const AsyncImpl = function(register, withSignal) {
    this.register = register;
    this.withSignal = withSignal;
  };
  AsyncImpl.prototype = Proto;
  return function(register, withSignal) {
    return new AsyncImpl(register, withSignal);
  };
}();
var asyncFinalizer = /* @__PURE__ */ makePrimitive({
  op: "AsyncFinalizer",
  [contAll](fiber) {
    if (fiber.interruptible) {
      fiber.interruptible = false;
      fiber._stack.push(setInterruptibleTrue);
    }
  },
  [contE](cause, _fiber) {
    return hasInterrupts(cause) ? flatMap(combineFinalizerCause(exitFailCause(cause), this[args]()), () => failCause(cause)) : failCause(cause);
  }
});
var callback = (register) => callbackOptions(register, register.length >= 2);
var fnBody = (bodyOrOptions, pipeables) => typeof bodyOrOptions === "function" ? bodyOrOptions : pipeables.shift().bind(bodyOrOptions.self);
var defineFunctionLength = (length, fn) => Object.defineProperty(fn, "length", {
  value: length,
  configurable: true
});
var fnUntracedEager = (bodyOrOptions, ...pipeables) => {
  const body = fnBody(bodyOrOptions, pipeables);
  return defineFunctionLength(body.length, pipeables.length === 0 ? function() {
    return fromIteratorEagerUnsafe(() => body.apply(this, arguments));
  } : function() {
    let effect = fromIteratorEagerUnsafe(() => body.apply(this, arguments));
    for (const pipeable of pipeables) {
      effect = pipeable(effect, ...arguments);
    }
    return effect;
  });
};
var fromIteratorEagerUnsafe = (evaluate) => {
  try {
    const iterator = evaluate();
    let value = undefined;
    while (true) {
      const state = iterator.next(value);
      if (state.done) {
        return succeed3(state.value);
      }
      const primitive = state.value;
      if (primitive && primitive._tag === "Success") {
        value = primitive.value;
        continue;
      } else if (primitive && primitive._tag === "Failure") {
        return state.value;
      } else {
        let isFirstExecution = true;
        return suspend(() => {
          if (isFirstExecution) {
            isFirstExecution = false;
            return flatMap(state.value, (value) => fromIteratorUnsafe(iterator, value));
          } else {
            return suspend(() => fromIteratorUnsafe(evaluate()));
          }
        });
      }
    }
  } catch (error) {
    return die(error);
  }
};
var fromIteratorUnsafe = /* @__PURE__ */ function() {
  const Proto = /* @__PURE__ */ makePrimitiveProto({
    op: "Iterator",
    [contA](value, fiber) {
      const iter = this.iterator;
      while (true) {
        const state = iter.next(value);
        if (state.done)
          return succeed3(state.value);
        if (!effectIsExit(state.value)) {
          fiber._stack.push(this);
          return state.value;
        } else if (state.value._tag === "Failure") {
          return state.value;
        }
        value = state.value.value;
      }
    },
    [evaluate](fiber) {
      return this[contA](this.initial, fiber);
    }
  });
  const IteratorImpl = function(iterator, initial) {
    this.iterator = iterator;
    this.initial = initial;
  };
  IteratorImpl.prototype = Proto;
  return function(iterator, initial) {
    return new IteratorImpl(iterator, initial);
  };
}();
var evaluateCont = function(fiber) {
  fiber._stack.push(this);
  return this[args];
};
var OnSuccessProto = /* @__PURE__ */ makePrimitiveProto({
  op: "OnSuccess",
  [evaluate]: evaluateCont
});
var ContImpl = function(self, cont, payload) {
  this[args] = self;
  this[contA] = cont;
  this.payload = payload;
};
ContImpl.prototype = OnSuccessProto;
var returnPayload = function() {
  return this.payload;
};
var continuationMarksStack = /* @__PURE__ */ (() => {
  const limit = /* @__PURE__ */ getStackTraceLimit();
  if (limit === 0)
    return false;
  const marker = "~effect/Effect/stackProbe";
  const probe = {
    [marker]: function stackProbe() {
      return new Error;
    }
  };
  setStackTraceLimit(1);
  const error = /* @__PURE__ */ probe[marker]();
  setStackTraceLimit(limit);
  return error.stack?.includes("[as " + marker + "]") === true;
})();
var mapCont = function(value, fiber) {
  const f = this.payload;
  return fiber.succeedWith(continuationMarksStack ? f(value) : internalCall(() => f(value)));
};
var andThenCont = function(value) {
  const f = this.payload;
  return f(value);
};
var asVoid = (self) => new ContImpl(self, returnPayload, exitVoid);
var flatMap = /* @__PURE__ */ dual(2, (self, f) => new ContImpl(self, andThenCont, f));
var effectIsExit = (effect) => effect[ExitTypeId] !== undefined;
var flatMapEager = /* @__PURE__ */ dual(2, (self, f) => {
  if (effectIsExit(self)) {
    return self._tag === "Success" ? f(self.value) : self;
  }
  return flatMap(self, f);
});
var map2 = /* @__PURE__ */ dual(2, (self, f) => new ContImpl(self, mapCont, f));
var mapEager = /* @__PURE__ */ dual(2, (self, f) => effectIsExit(self) ? exitMap(self, f) : map2(self, f));
var mapErrorEager = /* @__PURE__ */ dual(2, (self, f) => effectIsExit(self) ? exitMapError(self, f) : mapError(self, f));
var exitIsSuccess = (self) => self._tag === "Success";
var exitVoid = /* @__PURE__ */ exitSucceed(undefined);
var exitMap = /* @__PURE__ */ dual(2, (self, f) => self._tag === "Success" ? exitSucceed(f(self.value)) : self);
var exitMapError = /* @__PURE__ */ dual(2, (self, f) => {
  if (self._tag === "Success")
    return self;
  return exitFailCause(causeMap(self.cause, f));
});
var catchCause = /* @__PURE__ */ dual(2, (self, f) => new OnFailureImpl(self, f.length !== 1 ? (cause) => f(cause) : f));
var OnFailureProto = /* @__PURE__ */ makePrimitiveProto({
  op: "OnFailure",
  [evaluate]: evaluateCont
});
var OnFailureImpl = function(self, f) {
  this[args] = self;
  this[contE] = f;
};
OnFailureImpl.prototype = OnFailureProto;
var mapError = /* @__PURE__ */ dual(2, (self, f) => catchCause(self, (cause) => failCause(causeMap(cause, f))));
var OnSuccessAndFailureProto = /* @__PURE__ */ makePrimitiveProto({
  op: "OnSuccessAndFailure",
  [evaluate]: evaluateCont
});
var OnSuccessAndFailureImpl = function(self, onSuccess, onFailure) {
  this[args] = self;
  this[contA] = onSuccess;
  this[contE] = onFailure;
};
OnSuccessAndFailureImpl.prototype = OnSuccessAndFailureProto;
var exit = (self) => effectIsExit(self) ? exitSucceed(self) : exitPrimitive(self);
var exitPrimitive = /* @__PURE__ */ makePrimitive({
  op: "Exit",
  [evaluate](fiber) {
    fiber._stack.push(this);
    return this[args];
  },
  [contA](value, fiber, exit) {
    return fiber.succeedWith(exit ?? exitSucceed(value));
  },
  [contE](cause, fiber, exit) {
    return fiber.succeedWith(exit ?? exitFailCause(cause));
  }
});
var combineFinalizerCause = (exit_, finalizer) => exitIsSuccess(exit_) ? finalizer : catchCause(finalizer, (cause) => failCause(causeElectDefects(causeCombine(exit_.cause, cause))));
var uninterruptible = (self) => withFiber((fiber) => {
  if (!fiber.interruptible)
    return self;
  fiber.interruptible = false;
  fiber._stack.push(setInterruptibleTrue);
  return self;
});
var setInterruptible = /* @__PURE__ */ makePrimitive({
  op: "SetInterruptible",
  [contAll](fiber) {
    fiber.interruptible = this[args];
    if (fiber._interruptedCause && fiber.interruptible) {
      return () => failCause(fiber._interruptedCause);
    }
  }
});
var setInterruptibleTrue = /* @__PURE__ */ setInterruptible(true);
var whileLoop = /* @__PURE__ */ makePrimitive({
  op: "While",
  [contA](value, fiber) {
    this[args].step(value);
    if (this[args].while()) {
      fiber._stack.push(this);
      return this[args].body();
    }
    return exitVoid;
  },
  [evaluate](fiber) {
    if (this[args].while()) {
      fiber._stack.push(this);
      return this[args].body();
    }
    return exitVoid;
  }
});
var resolveConcurrency = (concurrency) => concurrency === "unbounded" ? Number.POSITIVE_INFINITY : Math.max(1, concurrency ?? 1);
var iterateEager = () => (options) => {
  const onItem = options.onItem;
  const step = options.step;
  const resumeSequential = (state, items, index, end, effect) => flatMap(exit(effect), (itemExit) => step(state, items[index], itemExit, index) ?? runSequential(state, items, index + 1, end) ?? void_);
  const runSequential = (state, items, index = 0, end = items.length) => {
    for (;index < end; index++) {
      const item = items[index];
      const effect = onItem(state, item, index);
      if (!effectIsExit(effect)) {
        return resumeSequential(state, items, index, end, effect);
      }
      const terminal = step(state, item, effect, index);
      if (terminal)
        return terminal._tag === "Failure" ? terminal : undefined;
    }
  };
  return runSequential;
};
var iterateConcurrentImpl = (options) => {
  const onItem = options.onItem;
  const step = options.step;
  return (state, items, opts) => {
    let index = 0;
    const end = opts.end ?? items.length;
    const concurrency = opts.concurrency;
    let done = false;
    let parentFiber;
    let fibers;
    let resume;
    let terminal;
    let effect;
    const failDefect = (error) => {
      const defect = exitDie(error);
      terminal = defect;
      done = true;
      return fibers && fibers.size > 0 ? flatMap(uninterruptible(fiberInterruptAll(Array.from(fibers))), () => terminal ?? defect) : defect;
    };
    const go = () => {
      let paused = false;
      for (;!terminal && index < end; index++) {
        const item = items[index];
        const eff = effect ?? onItem(state, item, index);
        if (effectIsExit(eff)) {
          terminal = step(state, item, eff, index);
          if (terminal)
            break;
        } else if (!parentFiber) {
          return callback((cb) => {
            parentFiber = getCurrentFiber();
            fibers = new Set;
            effect = eff;
            resume = cb;
            let result;
            try {
              result = go();
            } catch (error) {
              return cb(failDefect(error));
            }
            if (result)
              return cb(result);
            return suspend(() => {
              terminal ??= exitVoid;
              return flatMap(fibers ? fiberInterruptAll(fibers) : void_, () => terminal?._tag === "Failure" ? terminal : void_);
            });
          });
        } else {
          effect = undefined;
          const fiber = forkUnsafe(parentFiber, eff, true, true, "inherit");
          if (fiber._exit) {
            terminal = step(state, item, fiber._exit, index);
            if (terminal)
              break;
            continue;
          }
          fibers.add(fiber);
          const currentIndex = index;
          fiber.addObserver((exit) => {
            fibers.delete(fiber);
            try {
              if (terminal) {
                if (exit._tag === "Failure") {
                  const reasons = exit.cause.reasons.filter((reason) => reason._tag !== "Interrupt");
                  if (reasons.length > 0) {
                    const cause = causeFromReasons(reasons);
                    terminal = exitFailCause(terminal._tag === "Failure" ? causeElectDefects(causeCombine(terminal.cause, cause)) : cause);
                  }
                }
              } else {
                const result = step(state, item, exit, currentIndex);
                if (result) {
                  terminal = result;
                  go();
                }
              }
              if (paused) {
                const eff = go();
                if (eff)
                  resume(eff);
              } else if (done && fibers.size === 0) {
                resume(terminal ?? void_);
              }
            } catch (error) {
              resume(failDefect(error));
            }
          });
          if (fibers.size < concurrency)
            continue;
          paused = true;
          index++;
          return;
        }
      }
      done = true;
      if (terminal) {
        if (fibers && fibers.size > 0) {
          const annotations = fiberStackAnnotations(parentFiber);
          fibers.forEach((f) => f.interruptUnsafe(parentFiber.id, annotations));
          return;
        }
        if (resume || terminal._tag === "Failure") {
          return terminal;
        }
      } else if (resume) {
        if (!fibers) {
          return exitVoid;
        } else if (fibers.size === 0) {
          resume(void_);
        }
      }
    };
    return go();
  };
};
var iterateConcurrent = () => (options) => iterateConcurrentImpl(options);
var forkUnsafe = (parent, effect, immediate = false, daemon = false, uninterruptible = false) => {
  const parentRuntime = parent;
  const interruptible = uninterruptible === "inherit" ? parentRuntime.interruptible : !uninterruptible;
  const child = new FiberImpl(parentRuntime.context, interruptible);
  if (!daemon) {
    parentRuntime.children().add(child);
    child._parent = parentRuntime;
  }
  if (immediate) {
    child.evaluate(effect);
  } else {
    child._asyncContext = captureAsyncContext();
    parentRuntime.currentDispatcher.scheduleTask(() => child.evaluate(effect), 0);
  }
  return child;
};
var runForkWith = (context) => (effect, options) => {
  const fiber = new FiberImpl(options?.scheduler ? add(context, Scheduler, options.scheduler) : context, options?.uninterruptible !== true);
  fiber.evaluate(effect);
  if (fiber._exit)
    return fiber;
  if (options?.signal) {
    if (options.signal.aborted) {
      fiber.interruptUnsafe();
    } else {
      const abort = () => fiber.interruptUnsafe();
      options.signal.addEventListener("abort", abort, {
        once: true
      });
      fiber.addObserver(() => options.signal.removeEventListener("abort", abort));
    }
  }
  if (options?.onFiberStart) {
    options.onFiberStart(fiber);
  }
  return fiber;
};
var runSyncExitWith = (context) => {
  const runFork = runForkWith(context);
  return (effect) => {
    if (effectIsExit(effect))
      return effect;
    const scheduler = new MixedScheduler("sync");
    const fiber = runFork(effect, {
      scheduler
    });
    fiber._dispatcher?.flush();
    return fiber._exit ?? exitDie(new AsyncFiberError(fiber));
  };
};
var runSyncExit = /* @__PURE__ */ runSyncExitWith(/* @__PURE__ */ empty());
var MAX_TIMER_MILLIS = 2 ** 31 - 1;
var AsyncFiberErrorTypeId = "~effect/Cause/AsyncFiberError";
class AsyncFiberError extends (/* @__PURE__ */ TaggedError("AsyncFiberError")) {
  [AsyncFiberErrorTypeId] = AsyncFiberErrorTypeId;
  constructor(fiber) {
    super({
      message: "An asynchronous Effect was executed with Effect.runSync",
      fiber
    });
  }
}
var UnknownErrorTypeId = "~effect/Cause/UnknownError";
class UnknownError extends (/* @__PURE__ */ TaggedError("UnknownError")) {
  [UnknownErrorTypeId] = UnknownErrorTypeId;
  constructor(cause, message) {
    super({
      message,
      cause
    });
  }
}
var LoggerTypeId = "~effect/Logger";
var LoggerProto = {
  [LoggerTypeId]: {
    _Message: identity,
    _Output: identity
  },
  pipe() {
    return pipeArguments(this, arguments);
  }
};
var colors = {
  bold: "1",
  red: "31",
  green: "32",
  yellow: "33",
  blue: "34",
  cyan: "36",
  white: "37",
  gray: "90",
  black: "30",
  bgBrightRed: "101"
};
var logLevelColors = {
  None: [],
  All: [],
  Trace: [colors.gray],
  Debug: [colors.blue],
  Info: [colors.green],
  Warn: [colors.yellow],
  Error: [colors.red],
  Fatal: [colors.bgBrightRed, colors.black]
};

// node_modules/effect/dist/Cause.js
var isFailReason2 = isFailReason;
var die2 = causeDie;
var map3 = causeMap;

// node_modules/effect/dist/Exit.js
var succeed4 = exitSucceed;
var failCause2 = exitFailCause;
var fail4 = exitFail;
var void_2 = exitVoid;
var isSuccess3 = exitIsSuccess;

// node_modules/effect/dist/Effect.js
var tryPromise2 = tryPromise;
var succeed5 = succeed3;
var suspend2 = suspend;
var fail5 = fail3;
var failCauseSync2 = failCauseSync;
var die3 = die;
var try_2 = try_;
var fromResult2 = fromResult;
var flatMap2 = flatMap;
var exit2 = exit;
var catchCause2 = catchCause;
var runSyncExit2 = runSyncExit;
var mapEager2 = mapEager;
var mapErrorEager2 = mapErrorEager;
var flatMapEager2 = flatMapEager;
var fnUntracedEager2 = fnUntracedEager;

// node_modules/effect/dist/encoding/Base64.js
var encode = (input) => encodeBytes(typeof input === "string" ? encoder.encode(input) : input);
var decode = (str) => {
  const stripped = stripCrlf(str);
  const length = stripped.length;
  if (length % 4 !== 0) {
    return fail2(new EncodingError({
      kind: "Decode",
      module: "Base64",
      input: stripped,
      message: `Length must be a multiple of 4, but is ${length}`
    }));
  }
  const index = stripped.indexOf("=");
  if (index !== -1 && (index < length - 2 || index === length - 2 && stripped[length - 1] !== "=")) {
    return fail2(new EncodingError({
      kind: "Decode",
      module: "Base64",
      input: stripped,
      message: "Found a '=' character, but it is not at the end"
    }));
  }
  try {
    const missingOctets = stripped.endsWith("==") ? 2 : stripped.endsWith("=") ? 1 : 0;
    const result = new Uint8Array(3 * (length / 4) - missingOctets);
    for (let i = 0, j = 0;i < length; i += 4, j += 3) {
      const buffer = getCode(stripped.charCodeAt(i)) << 18 | getCode(stripped.charCodeAt(i + 1)) << 12 | getCode(stripped.charCodeAt(i + 2)) << 6 | getCode(stripped.charCodeAt(i + 3));
      result[j] = buffer >> 16;
      result[j + 1] = buffer >> 8 & 255;
      result[j + 2] = buffer & 255;
    }
    return succeed2(result);
  } catch (cause) {
    return fail2(new EncodingError({
      kind: "Decode",
      module: "Base64",
      input: stripped,
      message: cause instanceof Error ? cause.message : "Invalid input"
    }));
  }
};
var encodeBytes = (bytes) => {
  const length = bytes.length;
  const toBase64 = Uint8Array.prototype.toBase64;
  if (length >= 32 && typeof toBase64 === "function")
    return toBase64.call(bytes);
  return length < 128 ? encodeShort(bytes) : encodeLong(bytes);
};
var encodeShort = (bytes) => {
  const length = bytes.length;
  let result = "";
  let i;
  for (i = 2;i < length; i += 3) {
    result += alphabet[bytes[i - 2] >> 2];
    result += alphabet[(bytes[i - 2] & 3) << 4 | bytes[i - 1] >> 4];
    result += alphabet[(bytes[i - 1] & 15) << 2 | bytes[i] >> 6];
    result += alphabet[bytes[i] & 63];
  }
  if (i === length + 1) {
    result += alphabet[bytes[i - 2] >> 2];
    result += alphabet[(bytes[i - 2] & 3) << 4];
    result += "==";
  }
  if (i === length) {
    result += alphabet[bytes[i - 2] >> 2];
    result += alphabet[(bytes[i - 2] & 3) << 4 | bytes[i - 1] >> 4];
    result += alphabet[(bytes[i - 1] & 15) << 2];
    result += "=";
  }
  return result;
};
var encodeLong = (bytes) => {
  const length = bytes.length;
  const result = new Uint8Array(Math.ceil(length / 3) * 4);
  let i;
  let j = 0;
  for (i = 2;i < length; i += 3, j += 4) {
    result[j] = alphabetCodes[bytes[i - 2] >> 2];
    result[j + 1] = alphabetCodes[(bytes[i - 2] & 3) << 4 | bytes[i - 1] >> 4];
    result[j + 2] = alphabetCodes[(bytes[i - 1] & 15) << 2 | bytes[i] >> 6];
    result[j + 3] = alphabetCodes[bytes[i] & 63];
  }
  if (i === length + 1) {
    result[j] = alphabetCodes[bytes[i - 2] >> 2];
    result[j + 1] = alphabetCodes[(bytes[i - 2] & 3) << 4];
    result[j + 2] = paddingCode;
    result[j + 3] = paddingCode;
  }
  if (i === length) {
    result[j] = alphabetCodes[bytes[i - 2] >> 2];
    result[j + 1] = alphabetCodes[(bytes[i - 2] & 3) << 4 | bytes[i - 1] >> 4];
    result[j + 2] = alphabetCodes[(bytes[i - 1] & 15) << 2];
    result[j + 3] = paddingCode;
  }
  return decoder.decode(result);
};
var encoder = /* @__PURE__ */ new TextEncoder;
var decoder = /* @__PURE__ */ new TextDecoder;
var stripCrlf = (str) => str.replace(/[\n\r]/g, "");
var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
var alphabetCodes = /* @__PURE__ */ encoder.encode(alphabet);
var paddingCode = 61;
var codes = /* @__PURE__ */ new Uint8Array(123).fill(255);
for (let i = 0;i < alphabet.length; i++)
  codes[/* @__PURE__ */ alphabet.charCodeAt(i)] = i;
codes[61] = 0;
var getCode = (charCode) => {
  if (charCode >= codes.length || codes[charCode] === 255) {
    throw new TypeError(`Invalid character ${String.fromCharCode(charCode)}`);
  }
  return codes[charCode];
};

// node_modules/effect/dist/internal/schema/annotations.js
function resolve23(ast) {
  return ast.checks ? ast.checks[ast.checks.length - 1].annotations : ast.annotations;
}
function resolveAt(key) {
  return (ast) => resolve23(ast)?.[key];
}
var STRUCTURAL_ANNOTATION_KEY = "~structural";
var IDENTIFIER_FALLBACK_KEY = "~identifier";
var SENTINELS_ANNOTATION_KEY = "~sentinels";
var CONSTRUCTOR_ANNOTATION_KEY = "~constructor";
var jsonSchemaAnnotationKeys = ["title", "description", "default", "examples", "readOnly", "writeOnly", "format", "contentEncoding", "contentMediaType", "contentSchema"];
var resolveIdentifier = /* @__PURE__ */ resolveAt("identifier");
var resolveIdentifierFallback = /* @__PURE__ */ resolveAt(IDENTIFIER_FALLBACK_KEY);
var annotationExcludedKeys = /* @__PURE__ */ new Set([SENTINELS_ANNOTATION_KEY, STRUCTURAL_ANNOTATION_KEY, "representation", "arbitraryConstraint", "toJsonSchema", "toCode", "toEquivalence", "toFormatter", "toCodec", "toCodecJson", "toCodecStringTree", "toCodecIso", "toCodecArbitrary"]);

// node_modules/effect/dist/internal/schema/parser.js
var missing = /* @__PURE__ */ Symbol();
var succeed6 = succeed4;
var missingExit = /* @__PURE__ */ succeed6(missing);
var sameExit = /* @__PURE__ */ succeed6(missing);
var toOption = (value) => value === missing ? none2() : some2(value);
var fromOptionExit = (option) => option._tag === "None" ? missingExit : succeed6(option.value);

// node_modules/effect/dist/SchemaIssue.js
var TypeId4 = "~effect/SchemaIssue/Issue";
function isIssue(u) {
  return hasProperty(u, TypeId4) && u[TypeId4] === TypeId4;
}
class IssueNodeImpl {
  [TypeId4] = TypeId4;
  constructor(input, options) {
    if (options?.reportInput === true && input !== missing) {
      this.input = input;
    }
  }
}
var Filter = class extends IssueNodeImpl {
  _tag = "Filter";
  filter;
  issue;
  constructor(filter, issue, input, options) {
    super(input, options);
    this.filter = filter;
    this.issue = issue;
  }
};
var Encoding = class extends IssueNodeImpl {
  _tag = "Encoding";
  ast;
  issue;
  constructor(ast, issue, input, options) {
    super(input, options);
    this.ast = ast;
    this.issue = issue;
  }
};
var Pointer = class extends IssueNodeImpl {
  _tag = "Pointer";
  path;
  issue;
  constructor(path, issue) {
    super();
    this.path = path;
    this.issue = issue;
  }
};
var MissingKey = class extends IssueNodeImpl {
  _tag = "MissingKey";
  annotations;
  constructor(annotations) {
    super();
    this.annotations = annotations;
  }
};
var UnexpectedKey = class extends IssueNodeImpl {
  _tag = "UnexpectedKey";
  ast;
  constructor(ast, input, options) {
    super(input, options);
    this.ast = ast;
  }
};
var Composite = class extends IssueNodeImpl {
  _tag = "Composite";
  ast;
  issues;
  constructor(ast, issues, input, options) {
    super(input, options);
    this.ast = ast;
    this.issues = issues;
  }
};
var InvalidType = class extends IssueNodeImpl {
  _tag = "InvalidType";
  ast;
  constructor(ast, input, options) {
    super(input, options);
    this.ast = ast;
  }
};
var InvalidValue = class extends IssueNodeImpl {
  _tag = "InvalidValue";
  annotations;
  constructor(annotations, input, options) {
    super(input, options);
    this.annotations = annotations;
  }
};
var AnyOf = class extends IssueNodeImpl {
  _tag = "AnyOf";
  ast;
  issues;
  constructor(ast, issues, input, options) {
    super(input, options);
    this.ast = ast;
    this.issues = issues;
  }
};
var OneOf = class extends IssueNodeImpl {
  _tag = "OneOf";
  ast;
  successes;
  constructor(ast, successes, input, options) {
    super(input, options);
    this.ast = ast;
    this.successes = successes;
  }
};
function makeFilterIssue(entry, input, options) {
  if (isIssue(entry)) {
    return entry;
  }
  if (typeof entry === "string") {
    return new InvalidValue({
      message: entry
    }, input, options);
  }
  const inner = typeof entry.issue === "string" ? new InvalidValue({
    message: entry.issue
  }, input, options) : entry.issue;
  return new Pointer(entry.path, inner);
}
function makeSingle(out, input, options) {
  if (out === undefined) {
    return;
  }
  if (typeof out === "boolean") {
    return out ? undefined : new InvalidValue(undefined, input, options);
  }
  return makeFilterIssue(out, input, options);
}
function normalizeFilterOutput(ast, out, input, options) {
  if (Array.isArray(out)) {
    if (!isReadonlyArrayNonEmpty(out)) {
      return;
    }
    return out.length === 1 ? makeFilterIssue(out[0], input, options) : new Composite(ast, map(out, (entry) => makeFilterIssue(entry, input, options)), input, options);
  }
  return makeSingle(out, input, options);
}

// node_modules/effect/dist/internal/schema/cause.js
function getSchemaIssue(cause) {
  let issue;
  for (const reason of cause.reasons) {
    if (!isFailReason2(reason) || !isIssue(reason.error)) {
      return;
    }
    issue ??= reason.error;
  }
  return issue;
}
function getSchemaIssueOrThrow(cause, message) {
  const issue = getSchemaIssue(cause);
  if (issue === undefined) {
    throw new Error(message, {
      cause
    });
  }
  return issue;
}

// node_modules/effect/dist/SchemaGetter.js
var makeGetter = (fields) => Object.assign(Object.create(Prototype), fields);
var passthrough_ = /* @__PURE__ */ makeGetter({
  _tag: "Passthrough"
});
function passthrough() {
  return passthrough_;
}
function transform(f) {
  return makeGetter({
    _tag: "Transform",
    transform: f
  });
}
function transformEffect(f) {
  return makeGetter({
    _tag: "TransformEffect",
    transform: f
  });
}
function String2() {
  return transform(globalThis.String);
}
function Number2() {
  return transform(globalThis.Number);
}
function encodeBase64() {
  return transform(encode);
}
function decodeBase64() {
  return transformEffect((input, options) => mapErrorEager2(fromResult2(decode(input)), () => new InvalidValue({
    expected: "a valid Base64 string"
  }, input, options)));
}

// node_modules/effect/dist/internal/schema/content.js
var ContentTypeId = /* @__PURE__ */ Symbol.for("~effect/Schema/content");
function getContent(operation) {
  return operation[ContentTypeId];
}

// node_modules/effect/dist/SchemaTransformation.js
var TypeId5 = "~effect/SchemaTransformation/Transformation";
var Transformation = class extends Class {
  [TypeId5] = TypeId5;
  _tag = "Transformation";
  decode;
  encode;
  constructor(decode, encode) {
    super();
    this.decode = decode;
    this.encode = encode;
  }
  flip() {
    return new Transformation(this.encode, this.decode);
  }
};
function isTransformation(u) {
  return hasProperty(u, TypeId5) && u[TypeId5] === TypeId5;
}
var makeTransformation = (options) => {
  if (isTransformation(options)) {
    return options;
  }
  return new Transformation(options.decode, options.encode);
};
function transformEffect2(options) {
  return new Transformation(transformEffect(options.decode), transformEffect(options.encode));
}
function transform2(options) {
  return new Transformation(transform(options.decode), transform(options.encode));
}
var passthrough_2 = /* @__PURE__ */ new Transformation(/* @__PURE__ */ passthrough(), /* @__PURE__ */ passthrough());
function passthrough2() {
  return passthrough_2;
}
var numberFromString = /* @__PURE__ */ new Transformation(/* @__PURE__ */ Number2(), /* @__PURE__ */ String2());
var urlFromString = /* @__PURE__ */ transformEffect2({
  decode: (s, options) => URL.canParse(s) ? succeed5(new URL(s)) : fail5(new InvalidValue({
    expected: "a valid URL string"
  }, s, options)),
  encode: (url) => succeed5(url.href)
});
var uint8ArrayFromBase64String = /* @__PURE__ */ new Transformation(/* @__PURE__ */ decodeBase64(), /* @__PURE__ */ encodeBase64());

// node_modules/effect/dist/SchemaAST.js
function makeGuard(tag) {
  return (ast) => ast._tag === tag;
}
var isDeclaration = /* @__PURE__ */ makeGuard("Declaration");
var isNever2 = /* @__PURE__ */ makeGuard("Never");
var isLiteral = /* @__PURE__ */ makeGuard("Literal");
var isUniqueSymbol = /* @__PURE__ */ makeGuard("UniqueSymbol");
var isArrays = /* @__PURE__ */ makeGuard("Arrays");
var isObjects = /* @__PURE__ */ makeGuard("Objects");
var isSuspend = /* @__PURE__ */ makeGuard("Suspend");
var Link = class {
  to;
  transformation;
  constructor(to, transformation) {
    this.to = to;
    this.transformation = transformation;
  }
};
var defaultParseOptions = {};
var Context = class {
  isOptional;
  isMutable;
  constructorDefault;
  annotations;
  constructor(isOptional, isMutable, constructorDefault = undefined, annotations = undefined) {
    this.isOptional = isOptional;
    this.isMutable = isMutable;
    this.constructorDefault = constructorDefault;
    this.annotations = annotations;
  }
};
var TypeId6 = "~effect/Schema";

class ASTNodeImpl {
  [TypeId6] = TypeId6;
  annotations;
  checks;
  encoding;
  context;
  constructor(annotations = undefined, checks = undefined, encoding = undefined, context = undefined) {
    this.annotations = annotations;
    this.checks = checks;
    this.encoding = encoding;
    this.context = context;
  }
  toString() {
    return `<${this._tag}>`;
  }
}
var Declaration = class extends ASTNodeImpl {
  _tag = "Declaration";
  typeParameters;
  run;
  encodingChecks;
  encodingRun;
  constructor(typeParameters, run, annotations, checks, encoding, context, encodingChecks, encodingRun) {
    super(annotations, checks, encoding, context);
    this.typeParameters = typeParameters;
    this.run = run;
    this.encodingChecks = encodingChecks;
    this.encodingRun = encodingRun;
  }
  getParser() {
    let run;
    return (input, options) => {
      if (input === missing)
        return missingExit;
      run ??= this.run(this.typeParameters);
      try {
        return run(input, this, options);
      } catch (error) {
        return die3(error);
      }
    };
  }
  _rebuild(recur, checks, encodingChecks, run, encodingRun) {
    const tps = mapOrSame(this.typeParameters, recur);
    return tps === this.typeParameters && checks === this.checks && encodingChecks === this.encodingChecks && run === this.run && encodingRun === this.encodingRun ? this : new Declaration(tps, run, this.annotations, checks, undefined, this.context, encodingChecks, encodingRun);
  }
  recur(recur) {
    return this._rebuild(recur, this.checks, this.encodingChecks, this.run, this.encodingRun);
  }
  flip(recur) {
    return this._rebuild(recur, this.encodingChecks, this.checks, this.encodingRun ?? this.run, this.run);
  }
  getExpected() {
    const expected = this.annotations?.expected;
    if (typeof expected === "string")
      return expected;
    return "<Declaration>";
  }
};
var Unknown = class extends ASTNodeImpl {
  _tag = "Unknown";
  getParser() {
    return fromRefinement(this, isUnknown);
  }
  getExpected() {
    return "unknown";
  }
};
var unknown = /* @__PURE__ */ new Unknown;
var Literal = class extends ASTNodeImpl {
  _tag = "Literal";
  literal;
  constructor(literal, annotations, checks, encoding, context) {
    super(annotations, checks, encoding, context);
    if (typeof literal === "number" && !globalThis.Number.isFinite(literal)) {
      throw new Error(`A numeric literal must be finite, got ${format(literal)}`);
    }
    this.literal = literal;
  }
  getParser() {
    return fromConst(this, this.literal);
  }
  matchPart(s, _options) {
    return s === globalThis.String(this.literal) ? this.literal : undefined;
  }
  toCodecJson() {
    return typeof this.literal === "bigint" ? literalToString(this) : this;
  }
  toCodecStringTree() {
    return typeof this.literal === "string" ? this : literalToString(this);
  }
  getExpected() {
    return typeof this.literal === "string" ? JSON.stringify(this.literal) : globalThis.String(this.literal);
  }
};
function literalToString(ast) {
  const literalAsString = globalThis.String(ast.literal);
  return replaceEncoding(ast, [new Link(new Literal(literalAsString), new Transformation(transform(() => ast.literal), transform(() => literalAsString)))]);
}
var String3 = class extends ASTNodeImpl {
  _tag = "String";
  getParser() {
    return fromRefinement(this, isString);
  }
  matchPart(s, options) {
    const checks = this.checks;
    return checks && !options.disableChecks && collectIssues(checks, s, undefined, this, options) ? undefined : s;
  }
  getExpected() {
    return "string";
  }
};
var string2 = /* @__PURE__ */ new String3;
var Number3 = class extends ASTNodeImpl {
  _tag = "Number";
  getParser() {
    return fromRefinement(this, isNumber);
  }
  matchKey(s, options) {
    return this._match(isStringNumberRegExp, s, options);
  }
  matchPart(s, options) {
    return this._match(isStringFiniteRegExp, s, options);
  }
  _match(regexp, s, options) {
    if (!regexp.test(s))
      return;
    const value = globalThis.Number(s);
    if (options.disableChecks || !this.checks)
      return value;
    return collectIssues(this.checks, value, undefined, this, options) ? undefined : value;
  }
  toCodecJson() {
    if (this.checks && (hasCheck(this.checks, "effect/schema/isFinite") || hasCheck(this.checks, "effect/schema/isInt"))) {
      return this;
    }
    return replaceEncoding(this, [numberToJson]);
  }
  toCodecStringTree() {
    if (this.toCodecJson() === this) {
      return replaceEncoding(this, [finiteToString]);
    }
    return replaceEncoding(this, [numberToString]);
  }
  getExpected() {
    return "number";
  }
};
function hasCheck(checks, id) {
  return checks.some((check) => check.annotations?.representation?.id === id || check._tag === "FilterGroup" && hasCheck(check.checks, id));
}
var number2 = /* @__PURE__ */ new Number3;
var Arrays = class extends ASTNodeImpl {
  _tag = "Arrays";
  isMutable;
  elements;
  rest;
  encodingChecks;
  constructor(isMutable, elements, rest, annotations, checks, encoding, context, encodingChecks) {
    super(annotations, checks, encoding, context);
    this.isMutable = isMutable;
    this.elements = elements;
    this.rest = rest;
    this.encodingChecks = encodingChecks;
    let hasOptional = false;
    for (let i = 0;i < elements.length; i++) {
      if (isOptional(elements[i])) {
        hasOptional = true;
      } else if (hasOptional) {
        throw new Error("A required element cannot follow an optional element. ts(1257)");
      }
    }
    if (hasOptional && rest.length > 1) {
      throw new Error("A required element cannot follow an optional element. ts(1257)");
    }
    for (let i = 1;i < rest.length; i++) {
      if (isOptional(rest[i])) {
        throw new Error("An optional element cannot follow a rest element. ts(1266)");
      }
    }
  }
  getParser(compile, compileField = compile) {
    const ast = this;
    let elements;
    let rest;
    const elementLen = ast.elements.length;
    const tailLen = Math.max(0, ast.rest.length - 1);
    function getParser(tailThreshold, index) {
      if (index < elementLen) {
        return elements[index];
      } else if (index >= tailThreshold) {
        return rest[index - tailThreshold + 1];
      }
      return rest[0];
    }
    const finish = (state) => {
      const {
        input,
        len,
        options
      } = state;
      if (ast.rest.length === 0 && len > elementLen) {
        for (let i = elementLen;i < len; i++) {
          const unexpected = new UnexpectedKey(ast, input[i], options);
          const issue = new Pointer([i], unexpected);
          if (options.errors === "all") {
            if (state.issues)
              state.issues.push(issue);
            else
              state.issues = [issue];
          } else {
            return fail5(new Composite(ast, [issue], input, options));
          }
        }
      }
      if (state.issues) {
        return fail5(new Composite(ast, state.issues, input, options));
      }
      return succeed6(state.output);
    };
    const parse = (input, options) => {
      const len = input.length;
      const state = {
        ast,
        getParser,
        input,
        len,
        tailThreshold: Math.max(elementLen, len - tailLen),
        output: [],
        issues: undefined,
        options
      };
      const end = ast.rest.length === 0 ? elementLen : Math.max(len, elementLen + tailLen);
      const concurrency = options.concurrency === undefined ? 1 : resolveConcurrency(options.concurrency);
      const eff = concurrency === 1 ? parseArray(state, input, 0, end) : parseArrayConcurrent(state, input, {
        concurrency,
        end
      });
      if (!eff)
        return finish(state);
      if (effectIsExit(eff))
        return flatMapEager2(eff, () => finish(state));
      let first = true;
      return suspend2(() => {
        if (!first)
          return parse(input, options);
        first = false;
        return flatMap2(eff, () => finish(state));
      });
    };
    return (input, options) => {
      if (input === missing)
        return missingExit;
      try {
        if (!Array.isArray(input)) {
          return fail5(new InvalidType(ast, input, options));
        }
        if (!elements) {
          elements = ast.elements.map((ast) => ({
            ast,
            parser: compileField(ast)
          }));
          rest = ast.rest.map((ast) => ({
            ast,
            parser: compileField(ast)
          }));
        }
        return parse(input, options);
      } catch (error) {
        return die3(error);
      }
    };
  }
  _rebuild(recur, checks, encodingChecks) {
    const elements = mapOrSame(this.elements, recur);
    const rest = mapOrSame(this.rest, recur);
    return elements === this.elements && rest === this.rest && checks === this.checks && encodingChecks === this.encodingChecks ? this : new Arrays(this.isMutable, elements, rest, this.annotations, checks, undefined, this.context, encodingChecks);
  }
  recur(recur) {
    return this._rebuild(recur, this.checks, this.encodingChecks);
  }
  flip(recur) {
    return this._rebuild(recur, this.encodingChecks, this.checks);
  }
  getExpected() {
    return "array";
  }
};
function stepArray(s, item, exit, i) {
  if (exit._tag === "Failure") {
    return wrapPropertyKeyIssue(s, s.ast, i, exit);
  }
  const value = exit === sameExit ? item : exit[args];
  if (value !== missing) {
    s.output[i] = value;
  } else {
    const p = s.getParser(s.tailThreshold, i);
    if (isOptional(p.ast))
      return;
    const issue = new Pointer([i], new MissingKey(p.ast.context?.annotations));
    if (s.options.errors === "all") {
      if (s.issues)
        s.issues.push(issue);
      else
        s.issues = [issue];
    } else {
      return fail4(new Composite(s.ast, [issue], s.input, s.options));
    }
  }
}
var parseArrayOptions = {
  onItem(s, item, i) {
    const value = i < s.len ? item : missing;
    return s.getParser(s.tailThreshold, i).parser(value, s.options);
  },
  step: stepArray
};
var parseArray = /* @__PURE__ */ iterateEager()(parseArrayOptions);
var parseArrayConcurrent = /* @__PURE__ */ iterateConcurrent()(parseArrayOptions);
var wrapPropertyKeyIssue = (s, ast, key, exit) => {
  if (exit.cause.reasons.length === 0) {
    return exit;
  }
  const issue = getSchemaIssue(exit.cause);
  if (issue === undefined) {
    return failCause2(map3(exit.cause, (issue) => new Composite(ast, [new Pointer([key], issue)], s.input, s.options)));
  }
  const pointer = new Pointer([key], issue);
  if (s.options.errors === "all") {
    if (s.issues)
      s.issues.push(pointer);
    else
      s.issues = [pointer];
  } else {
    return fail4(new Composite(ast, [pointer], s.input, s.options));
  }
};
var FINITE_PATTERN = "[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:[Ee][+-]?\\d+)?";
function getIndexSignatureKeys(input, parameter, options = defaultParseOptions) {
  let stringKeys;
  let symbolKeys;
  function go(parameter) {
    switch (parameter._tag) {
      case "String":
      case "TemplateLiteral":
        return (stringKeys ??= Object.keys(input)).filter((k) => parameter.matchPart(k, options) !== undefined);
      case "Number":
        return (stringKeys ??= Object.keys(input)).filter((k) => parameter.matchKey(k, options) !== undefined);
      case "Symbol":
        return (symbolKeys ??= Object.getOwnPropertySymbols(input)).filter((k) => Object.prototype.propertyIsEnumerable.call(input, k) && parameter.matchKey(k, options) !== undefined);
      case "Union":
        return [...new Set(parameter.types.flatMap(go))];
      default:
        return [];
    }
  }
  return go(parameterFromPropertyKey(toEncoded(parameter)));
}
var PropertySignature = class {
  name;
  type;
  constructor(name, type) {
    this.name = name;
    this.type = type;
  }
};
function isIndexSignatureParameterSide(ast) {
  switch (ast._tag) {
    case "String":
    case "Number":
    case "Symbol":
    case "TemplateLiteral":
      return true;
    case "Union":
      return ast.types.every(isIndexSignatureParameterSide);
    default:
      return false;
  }
}
function isIndexSignatureParameterEncodedSide(ast) {
  const encoded = getLastEncoding(ast);
  switch (encoded._tag) {
    case "String":
    case "Number":
    case "Symbol":
    case "TemplateLiteral":
      return true;
    case "Union":
      return encoded.types.every(isIndexSignatureParameterEncodedSide);
    default:
      return false;
  }
}
function isIndexSignatureParameter(ast) {
  return isIndexSignatureParameterSide(ast) && isIndexSignatureParameterEncodedSide(ast);
}
var IndexSignature = class {
  parameter;
  type;
  constructor(parameter, type) {
    if (!isIndexSignatureParameter(parameter)) {
      throw new Error(`Invalid index signature parameter ${parameter._tag}`);
    }
    this.parameter = parameter;
    this.type = type;
    if (isOptional(type) || type.encoding !== undefined && isOptional(toEncoded(type))) {
      throw new Error("Cannot use `Schema.optionalKey` or `Schema.optional` with index signatures. Index signatures already allow keys to be absent; use `Schema.UndefinedOr` to allow `undefined` values.");
    }
  }
};
var Objects = class extends ASTNodeImpl {
  _tag = "Objects";
  propertySignatures;
  indexSignatures;
  encodingChecks;
  constructor(propertySignatures, indexSignatures, annotations, checks, encoding, context, encodingChecks) {
    super(annotations, checks, encoding, context);
    this.propertySignatures = propertySignatures;
    this.indexSignatures = indexSignatures;
    this.encodingChecks = encodingChecks;
  }
  getParser(compile, compileField = compile) {
    const ast = this;
    const hasProperties = ast.propertySignatures.length;
    const indexCount = ast.indexSignatures.length;
    if (!hasProperties && !indexCount) {
      return fromRefinement(ast, isNotNullish);
    }
    let properties;
    let indexes;
    const compileMembers = () => {
      if (!properties) {
        properties = ast.propertySignatures.map((ps) => ({
          parser: compileField(ps.type),
          name: ps.name,
          type: ps.type
        }));
        indexes = indexCount ? ast.indexSignatures.map((is) => ({
          is,
          parserKey: compile(parameterFromPropertyKey(is.parameter)),
          parserValue: compileField(is.type)
        })) : undefined;
      }
      return properties;
    };
    const makeFallback = () => {
      const expectedKeys = new Set(ast.propertySignatures.map((ps) => typeof ps.name === "number" ? globalThis.String(ps.name) : ps.name));
      const finishIndex = (s, key, k2, inputValue, exitValue) => {
        if (exitValue._tag === "Failure") {
          return wrapPropertyKeyIssue(s, ast, key, exitValue) ?? void_2;
        }
        const value = exitValue === sameExit ? inputValue : exitValue[args];
        if (k2 !== missing && value !== missing) {
          if (hasProperties && (expectedKeys.has(key) || expectedKeys.has(typeof k2 === "number" ? globalThis.String(k2) : k2)))
            return void_2;
          assignProperty(s.out, k2, value);
        }
        return void_2;
      };
      const parseIndex = (s, key, index, exitKey) => {
        if (!exitKey) {
          const eff = index.parserKey(key, s.options);
          if (!effectIsExit(eff)) {
            return flatMap2(exit2(eff), (exit) => parseIndex(s, key, index, exit));
          }
          exitKey = eff;
        }
        if (exitKey._tag === "Failure") {
          return wrapPropertyKeyIssue(s, ast, key, exitKey) ?? void_2;
        }
        const k2 = exitKey === sameExit ? key : exitKey[args];
        const inputValue = s.input[key];
        const result = index.parserValue(inputValue, s.options);
        return effectIsExit(result) ? finishIndex(s, key, k2, inputValue, result) : flatMap2(exit2(result), (exit) => finishIndex(s, key, k2, inputValue, exit));
      };
      const parseStringIndex = (s, key, index) => {
        const inputValue = s.input[key];
        const result = index.parserValue(inputValue, s.options);
        return effectIsExit(result) ? finishIndex(s, key, key, inputValue, result) : flatMap2(exit2(result), (exit) => finishIndex(s, key, key, inputValue, exit));
      };
      const parseIndexes = indexCount ? iterateConcurrent()({
        onItem: (s, [key, index]) => index.is.parameter === string2 ? parseStringIndex(s, key, index) : parseIndex(s, key, index),
        step: (_s, _item, exit) => exit._tag === "Failure" ? exit : undefined
      }) : undefined;
      return fnUntracedEager2(function* (input, options) {
        if (input === missing) {
          return missing;
        }
        if (!(typeof input === "object" && input !== null && !Array.isArray(input))) {
          return yield* fail5(new InvalidType(ast, input, options));
        }
        compileMembers();
        const record = input;
        const out = {};
        const state = {
          ast,
          input: record,
          out,
          issues: undefined,
          options
        };
        const errorsAllOption = options.errors === "all";
        const onExcessPropertyError = options.onExcessProperty === "error";
        const concurrency = options.concurrency === undefined ? 1 : resolveConcurrency(options.concurrency);
        const indexKeys = indexCount && onExcessPropertyError ? ast.indexSignatures.map((index) => getIndexSignatureKeys(record, index.parameter, options)) : undefined;
        if (onExcessPropertyError) {
          const coveredKeys = indexKeys ? new Set(expectedKeys) : expectedKeys;
          if (indexKeys) {
            for (const keys of indexKeys) {
              for (const key of keys)
                coveredKeys.add(key);
            }
          }
          const inputKeys = Reflect.ownKeys(record);
          for (let i = 0;i < inputKeys.length; i++) {
            const key = inputKeys[i];
            if (!coveredKeys.has(key) && Object.prototype.propertyIsEnumerable.call(record, key)) {
              const unexpected = new UnexpectedKey(ast, record[key], options);
              const issue = new Pointer([key], unexpected);
              if (errorsAllOption) {
                if (state.issues) {
                  state.issues.push(issue);
                } else {
                  state.issues = [issue];
                }
                continue;
              } else {
                return yield* fail5(new Composite(ast, [issue], input, options));
              }
            }
          }
        }
        if (hasProperties) {
          const eff = concurrency === 1 ? parseProperties(state, properties) : parsePropertiesConcurrent(state, properties, {
            concurrency
          });
          if (eff)
            yield* eff;
        }
        if (indexCount && concurrency === 1) {
          for (let i = 0;i < indexCount; i++) {
            const index = indexes[i];
            const parse = index.is.parameter === string2 ? parseStringIndex : parseIndex;
            const keys = indexKeys?.[i] ?? (index.is.parameter === string2 ? Object.keys(record) : getIndexSignatureKeys(record, index.is.parameter, options));
            for (let j = 0;j < keys.length; j++) {
              const eff = parse(state, keys[j], index);
              if (!effectIsExit(eff))
                yield* eff;
              else if (eff._tag === "Failure")
                return yield* eff;
            }
          }
        } else if (parseIndexes) {
          const keyPairs = empty2();
          for (let i = 0;i < indexCount; i++) {
            const index = indexes[i];
            const keys = indexKeys?.[i] ?? (index.is.parameter === string2 ? Object.keys(record) : getIndexSignatureKeys(record, index.is.parameter, options));
            for (let j = 0;j < keys.length; j++) {
              keyPairs.push([keys[j], index]);
            }
          }
          const eff = parseIndexes(state, keyPairs, {
            concurrency
          });
          if (eff)
            yield* eff;
        }
        if (state.issues) {
          return yield* fail5(new Composite(ast, state.issues, input, options));
        }
        return out;
      });
    };
    if (indexCount)
      return makeFallback();
    let fallback;
    const resume = (snapshot, index, pending) => {
      const property = properties[index];
      return flatMap2(exit2(pending), (exit) => {
        const state = {
          ...snapshot,
          out: {
            ...snapshot.out
          }
        };
        const terminal = stepProperty(state, property, exit);
        if (terminal)
          return terminal;
        const done = () => succeed6(state.out);
        const eff = parseProperties(state, properties.slice(index + 1));
        return eff ? flatMapEager2(eff, done) : done();
      });
    };
    return (input, options) => {
      if (input === missing)
        return missingExit;
      if (options.errors === "all" || options.onExcessProperty !== undefined || options.concurrency !== undefined && resolveConcurrency(options.concurrency) !== 1) {
        return (fallback ??= makeFallback())(input, options);
      }
      if (!(typeof input === "object" && input !== null && !Array.isArray(input))) {
        return fail5(new InvalidType(ast, input, options));
      }
      const props = compileMembers();
      const record = input;
      const out = {};
      const state = {
        ast,
        input: record,
        out,
        issues: undefined,
        options
      };
      try {
        for (let index = 0;index < props.length; index++) {
          const property = props[index];
          const name = property.name;
          const hasKey = hasPropertySignature(record, name);
          const value = hasKey ? record[name] : missing;
          const exit = property.parser(value, options);
          if (!effectIsExit(exit)) {
            return resume(state, index, exit);
          }
          if (exit === sameExit) {
            if (hasKey)
              assignProperty(out, name, value);
            continue;
          }
          const terminal = stepProperty(state, property, exit);
          if (terminal)
            return terminal;
        }
      } catch (error) {
        return die3(error);
      }
      return succeed6(out);
    };
  }
  _rebuild(recur, recurParameter, checks, encodingChecks) {
    const props = mapOrSame(this.propertySignatures, (ps) => {
      const t = recur(ps.type);
      return t === ps.type ? ps : new PropertySignature(ps.name, t);
    });
    const indexes = mapOrSame(this.indexSignatures, (is) => {
      const p = recurParameter(is.parameter);
      const t = recur(is.type);
      return p === is.parameter && t === is.type ? is : new IndexSignature(p, t);
    });
    return props === this.propertySignatures && indexes === this.indexSignatures && checks === this.checks && encodingChecks === this.encodingChecks ? this : new Objects(props, indexes, this.annotations, checks, undefined, this.context, encodingChecks);
  }
  flip(recur) {
    return this._rebuild(recur, recur, this.encodingChecks, this.checks);
  }
  recur(recur, recurParameter = recur) {
    return this._rebuild(recur, recurParameter, this.checks, this.encodingChecks);
  }
  getExpected() {
    if (this.propertySignatures.length === 0 && this.indexSignatures.length === 0)
      return "object | array";
    return "object";
  }
};
function stepProperty(s, p, exit) {
  if (exit._tag === "Failure") {
    return wrapPropertyKeyIssue(s, s.ast, p.name, exit);
  }
  if (exit === sameExit)
    return;
  const value = exit[args];
  if (value !== missing) {
    assignProperty(s.out, p.name, value);
    return;
  }
  delete s.out[p.name];
  if (!isOptional(p.type)) {
    const issue = new Pointer([p.name], new MissingKey(p.type.context?.annotations));
    if (s.options.errors === "all") {
      if (s.issues)
        s.issues.push(issue);
      else
        s.issues = [issue];
      return;
    } else {
      return fail4(new Composite(s.ast, [issue], s.input, s.options));
    }
  }
}
var parsePropertiesOptions = {
  onItem(s, p) {
    if (!hasPropertySignature(s.input, p.name)) {
      return p.parser(missing, s.options);
    }
    const value = s.input[p.name];
    assignProperty(s.out, p.name, value);
    return p.parser(value, s.options);
  },
  step: stepProperty
};
var parseProperties = /* @__PURE__ */ iterateEager()(parsePropertiesOptions);
var parsePropertiesConcurrent = /* @__PURE__ */ iterateConcurrent()(parsePropertiesOptions);
function combineChecks(a, b) {
  if (!a)
    return b;
  if (!b)
    return a;
  return [...a, ...b];
}
function struct(fields, checks, annotations) {
  return new Objects(Reflect.ownKeys(fields).map((key) => {
    return new PropertySignature(key, fields[key].ast);
  }), [], annotations, checks);
}
function getAST(self) {
  return self.ast;
}
var toCandidate = /* @__PURE__ */ memoizeIdempotent((ast) => {
  while (true) {
    if (isSuspend(ast))
      return unknown;
    const encoding = ast.encoding;
    if (!encoding) {
      return ast.recur?.(toCandidate, identity) ?? ast;
    }
    if (encoding.some((link) => link.transformation._tag === "Middleware" && link.transformation.decode !== identity))
      return unknown;
    ast = encoding[encoding.length - 1].to;
  }
});
function getCandidateTypes(ast) {
  switch (ast._tag) {
    case "Null":
      return ["null"];
    case "Undefined":
      return ["undefined"];
    case "String":
    case "TemplateLiteral":
      return ["string"];
    case "Number":
      return ["number"];
    case "Boolean":
      return ["boolean"];
    case "Symbol":
    case "UniqueSymbol":
      return ["symbol"];
    case "BigInt":
      return ["bigint"];
    case "Arrays":
      return ["array"];
    case "ObjectKeyword":
      return ["object", "array", "function"];
    case "Objects":
      return ast.propertySignatures.length || ast.indexSignatures.length ? ["object"] : ["string", "number", "boolean", "symbol", "bigint", "object", "array", "function"];
    case "Enum":
      return Array.from(new Set(ast.enums.map(([, v]) => typeof v)));
    case "Literal":
      return [typeof ast.literal];
    case "Union":
      return Array.from(new Set(ast.types.flatMap(getCandidateTypes)));
    default:
      return ["null", "undefined", "string", "number", "boolean", "symbol", "bigint", "object", "array", "function"];
  }
}
function collectSentinels(ast) {
  switch (ast._tag) {
    default:
      return [];
    case "Declaration": {
      const s = ast.annotations?.[SENTINELS_ANNOTATION_KEY];
      return Array.isArray(s) ? s : [];
    }
    case "Objects":
      return ast.propertySignatures.flatMap((ps) => {
        const type = ps.type;
        if (!isOptional(type)) {
          if (isLiteral(type)) {
            return [{
              key: ps.name,
              literal: type.literal
            }];
          }
          if (isUniqueSymbol(type)) {
            return [{
              key: ps.name,
              literal: type.symbol
            }];
          }
        }
        return [];
      });
    case "Arrays":
      return ast.elements.flatMap((e, i) => {
        if (!isOptional(e)) {
          if (isLiteral(e)) {
            return [{
              key: i,
              literal: e.literal
            }];
          }
          if (isUniqueSymbol(e)) {
            return [{
              key: i,
              literal: e.symbol
            }];
          }
        }
        return [];
      });
    case "Union": {
      if (ast.types.length === 0)
        return [];
      const members = ast.types.map((type) => collectSentinels(toCandidate(type)));
      return members[0].filter((s) => members.every((sentinels) => sentinels.some((o) => o.key === s.key && o.literal === s.literal)));
    }
    case "Suspend":
      return collectSentinels(ast.thunk());
  }
}
var candidateIndexCache = /* @__PURE__ */ new WeakMap;
var emptyCandidates = /* @__PURE__ */ Object.freeze([]);
var getRuntimeType = (input) => input === null ? "null" : Array.isArray(input) ? "array" : typeof input;
var hasPropertySignature = (input, key) => key === "__proto__" ? Object.hasOwn(input, key) : key in input;
function getCandidateIndex(types) {
  let index = candidateIndexCache.get(types);
  if (index)
    return index;
  let bySentinel;
  let sentinelCandidateCount = 0;
  let otherwise;
  let literalCandidates;
  let onlyLiterals = true;
  const literalOf = [];
  for (let i = 0;i < types.length; i++) {
    const a = types[i];
    const encoded = toCandidate(a);
    if (isNever2(encoded))
      continue;
    if (isLiteral(encoded) || isUniqueSymbol(encoded)) {
      literalCandidates ??= new Map;
      const literal = isLiteral(encoded) ? encoded.literal : encoded.symbol;
      literalOf[i] = literal;
      let arr = literalCandidates.get(literal);
      if (!arr)
        literalCandidates.set(literal, arr = []);
      arr.push(i);
    } else {
      onlyLiterals = false;
    }
    const sentinels = collectSentinels(encoded);
    if (sentinels.length) {
      bySentinel ??= new Map;
      sentinelCandidateCount++;
      for (const {
        key,
        literal
      } of sentinels) {
        let entry = bySentinel.get(key);
        if (!entry)
          bySentinel.set(key, entry = [new Map, new Set]);
        entry[1].add(i);
        let indexes = entry[0].get(literal);
        if (!indexes)
          entry[0].set(literal, indexes = new Set);
        indexes.add(i);
      }
    } else {
      otherwise ??= {};
      const candidateTypes = getCandidateTypes(encoded);
      for (const t of candidateTypes)
        (otherwise[t] ??= []).push(i);
    }
  }
  const fallbacks = {};
  const getFallback = (type) => fallbacks[type] ??= Object.freeze(otherwise?.[type] ?? emptyCandidates);
  if (onlyLiterals && literalCandidates) {
    literalCandidates.forEach(Object.freeze);
    index = (input) => literalCandidates.get(input) ?? emptyCandidates;
  } else if (bySentinel?.size === 1 && !otherwise) {
    const [key, [byValue]] = bySentinel.entries().next().value;
    const candidates = new Map;
    for (const [literal, indexes] of byValue) {
      candidates.set(literal, Object.freeze(Array.from(indexes)));
    }
    const all = Object.freeze(types.map((_, i) => i));
    index = (input, isConstructor) => {
      if (isObjectKeyword(input)) {
        const value = hasPropertySignature(input, key) ? input[key] : undefined;
        if (value !== undefined)
          return candidates.get(value) ?? emptyCandidates;
        if (isConstructor)
          return all;
      }
      return emptyCandidates;
    };
  } else if (bySentinel) {
    let commonSentinel;
    for (const entry of bySentinel) {
      if ((!commonSentinel || entry[1][0].size > commonSentinel[1][0].size) && entry[1][1].size === sentinelCandidateCount) {
        commonSentinel = entry;
      }
    }
    index = (input, isConstructor) => {
      const runtimeType = getRuntimeType(input);
      if (!isObjectKeyword(input))
        return getFallback(runtimeType);
      const selected = new Set(otherwise?.[runtimeType]);
      let directKey;
      if (commonSentinel) {
        const [key, [byValue]] = commonSentinel;
        const hasKey = hasPropertySignature(input, key);
        const value = hasKey ? input[key] : undefined;
        if (hasKey && (!isConstructor || value !== undefined)) {
          const match = byValue.get(value);
          if (!match)
            return getFallback(runtimeType);
          for (const i of match)
            selected.add(i);
          directKey = key;
        }
      }
      if (directKey === undefined) {
        for (const [key, [byValue, all]] of bySentinel) {
          const hasKey = hasPropertySignature(input, key);
          const value = hasKey ? input[key] : undefined;
          if (hasKey && (!isConstructor || value !== undefined)) {
            const match = byValue.get(value);
            if (match) {
              for (const i of match)
                selected.add(i);
            }
          } else if (isConstructor) {
            for (const i of all)
              selected.add(i);
          }
        }
      }
      for (const [key, [byValue, all]] of bySentinel) {
        if (key === directKey)
          continue;
        const hasKey = hasPropertySignature(input, key);
        const value = hasKey ? input[key] : undefined;
        if (hasKey && (!isConstructor || value !== undefined)) {
          const match = byValue.get(value);
          for (const i of selected) {
            if (all.has(i) && !match?.has(i))
              selected.delete(i);
          }
        }
      }
      return Array.from(selected).sort((a, b) => a - b);
    };
  } else {
    index = (input) => {
      const fallback = getFallback(getRuntimeType(input));
      return literalCandidates ? fallback.filter((i) => literalOf[i] === undefined || literalOf[i] === input) : fallback;
    };
  }
  candidateIndexCache.set(types, index);
  return index;
}
var Union = class extends ASTNodeImpl {
  _tag = "Union";
  types;
  options;
  encodingChecks;
  constructor(types, options, annotations, checks, encoding, context, encodingChecks) {
    super(annotations, checks, encoding, context);
    this.types = types;
    this.options = options;
    this.encodingChecks = encodingChecks;
  }
  getParser(compile, compileField) {
    const ast = this;
    const isConstructor = compileField !== undefined;
    const parsers = [];
    const parser = (i) => parsers[i] ??= compile(ast.types[i]);
    let index;
    return (input, options) => {
      if (input === missing) {
        return missingExit;
      }
      const candidates = (index ??= getCandidateIndex(ast.types))(input, isConstructor);
      if (candidates.length === 0) {
        return fail5(new AnyOf(ast, [], input, options));
      }
      if (candidates.length === 1) {
        const result = parser(candidates[0])(input, options);
        if (result._tag === "Success")
          return result;
        return effectIsExit(result) ? failSingleUnionCandidate(ast, result.cause, input, options) : catchSingleUnionCandidate(ast, result, input, options);
      }
      return parseUnionCandidates(ast, parser, candidates, input, options);
    };
  }
  _rebuild(recur, checks, encodingChecks) {
    const types = mapOrSame(this.types, recur);
    return types === this.types && checks === this.checks && encodingChecks === this.encodingChecks ? this : new Union(types, this.options, this.annotations, checks, undefined, this.context, encodingChecks);
  }
  recur(recur) {
    return this._rebuild(recur, this.checks, this.encodingChecks);
  }
  flip(recur) {
    return this._rebuild(recur, this.encodingChecks, this.checks);
  }
  matchPart(s, options) {
    for (const type of this.types) {
      const out = type.matchPart(s, options);
      if (out !== undefined)
        return out;
    }
    return;
  }
  getExpected(getExpected) {
    const expected = this.annotations?.expected;
    if (typeof expected === "string")
      return expected;
    if (this.types.length === 0)
      return "never";
    const types = this.types.map((type) => {
      const encoded = toEncoded(type);
      switch (encoded._tag) {
        case "Arrays": {
          const literals = encoded.elements.filter(isLiteral);
          if (literals.length > 0) {
            return `${formatIsMutable(encoded.isMutable)}[ ${literals.map((e) => getExpected(e) + formatIsOptional(e.context?.isOptional)).join(", ")}, ... ]`;
          }
          break;
        }
        case "Objects": {
          const literals = encoded.propertySignatures.filter((ps) => isLiteral(ps.type));
          if (literals.length > 0) {
            return `{ ${literals.map((ps) => `${formatIsMutable(ps.type.context?.isMutable)}${formatPropertyKey(ps.name)}${formatIsOptional(ps.type.context?.isOptional)}: ${getExpected(ps.type)}`).join(", ")}, ... }`;
          }
          break;
        }
      }
      return getExpected(encoded);
    });
    return Array.from(new Set(types)).join(" | ");
  }
};
function failSingleUnionCandidate(ast, cause, input, options) {
  const issue = getSchemaIssue(cause);
  if (!issue)
    return failCause2(cause);
  return fail4(new AnyOf(ast, [issue], input, options));
}
function catchSingleUnionCandidate(ast, result, input, options) {
  return catchCause2(result, (cause) => failSingleUnionCandidate(ast, cause, input, options));
}
function parseUnionCandidates(ast, parser, candidates, input, options) {
  const state = {
    ast,
    parser,
    input,
    out: undefined,
    successes: ast.options?.mode === "oneOf" ? [] : undefined,
    issues: undefined,
    options
  };
  const eff = parseUnion(state, candidates);
  if (!eff) {
    if (state.out)
      return state.out;
    return fail5(new AnyOf(ast, state.issues ?? [], input, options));
  }
  if (effectIsExit(eff))
    return resumeUnion(eff, state);
  let first = true;
  return suspend2(() => {
    if (!first)
      return parseUnionCandidates(ast, parser, candidates, input, options);
    first = false;
    return resumeUnion(eff, state);
  });
}
function resumeUnion(eff, state) {
  return flatMapEager2(eff, (_) => {
    if (state.out === sameExit)
      return succeed5(state.input);
    if (state.out)
      return state.out;
    return fail5(new AnyOf(state.ast, state.issues ?? [], state.input, state.options));
  });
}
var parseUnion = /* @__PURE__ */ iterateEager()({
  onItem(s, i) {
    return s.parser(i)(s.input, s.options);
  },
  step(s, i, exit) {
    if (exit._tag === "Failure") {
      const issue = getSchemaIssue(exit.cause);
      if (issue === undefined) {
        return exit;
      }
      if (s.issues)
        s.issues.push(issue);
      else
        s.issues = [issue];
    } else {
      if (s.out && s.successes) {
        s.successes.push(s.ast.types[i]);
        return fail4(new OneOf(s.ast, s.successes, s.input, s.options));
      }
      s.out = exit;
      if (s.successes) {
        s.successes.push(s.ast.types[i]);
      } else {
        return void_2;
      }
    }
  }
});
var nonFiniteLiterals = /* @__PURE__ */ new Union([/* @__PURE__ */ new Literal("Infinity"), /* @__PURE__ */ new Literal("-Infinity"), /* @__PURE__ */ new Literal("NaN")]);
function formatIsMutable(isMutable) {
  return isMutable ? "" : "readonly ";
}
function formatIsOptional(isOptional) {
  return isOptional ? "?" : "";
}
var Filter2 = class extends Class {
  _tag = "Filter";
  run;
  annotations;
  aborted;
  constructor(run, annotations = undefined, aborted = false) {
    super();
    this.run = run;
    this.annotations = annotations;
    this.aborted = aborted;
  }
  annotate(annotations) {
    return new Filter2(this.run, {
      ...this.annotations,
      ...annotations
    }, this.aborted);
  }
  abort() {
    return new Filter2(this.run, this.annotations, true);
  }
  and(other, annotations) {
    return new FilterGroup([this, other], annotations);
  }
};
var FilterGroup = class extends Class {
  _tag = "FilterGroup";
  checks;
  annotations;
  constructor(checks, annotations = undefined) {
    super();
    this.checks = checks;
    this.annotations = annotations;
  }
  annotate(annotations) {
    return new FilterGroup(this.checks, {
      ...this.annotations,
      ...annotations
    });
  }
  and(other, annotations) {
    return new FilterGroup([this, other], annotations);
  }
};
function makeFilter(filter, annotations, aborted = false) {
  return new Filter2((input, ast, options) => normalizeFilterOutput(ast, filter(input, ast, options), input, options), annotations, aborted);
}
function isFinite(annotations) {
  return makeFilter((n) => globalThis.Number.isFinite(n), {
    expected: "a finite number",
    representation: {
      id: "effect/schema/isFinite",
      payload: null
    },
    toJsonSchema: () => ({
      type: "number"
    }),
    toCode: () => ({
      runtime: "Schema.isFinite()"
    }),
    arbitraryConstraint: {
      number: "finite"
    },
    ...annotations
  });
}
var finite = /* @__PURE__ */ appendChecks(number2, [/* @__PURE__ */ isFinite()]);
var numberToJson = /* @__PURE__ */ new Link(/* @__PURE__ */ new Union([finite, nonFiniteLiterals]), /* @__PURE__ */ new Transformation(/* @__PURE__ */ Number2(), /* @__PURE__ */ transform((n) => globalThis.Number.isFinite(n) ? n : globalThis.String(n))));
function isPattern(regExp, annotations) {
  const copy = new globalThis.RegExp(regExp);
  const payload = {
    source: copy.source,
    flags: copy.flags
  };
  return makeFilter((s) => {
    copy.lastIndex = 0;
    return copy.test(s);
  }, {
    expected: `a string matching the RegExp ${payload.source}`,
    representation: {
      id: "effect/schema/isPattern",
      payload
    },
    toJsonSchema: () => [{}, true],
    arbitraryConstraint: {
      patterns: [payload]
    },
    ...annotations
  });
}
var bodyOwners = /* @__PURE__ */ new WeakMap;
function copy(ast, changes) {
  const out = Object.assign(Object.create(Object.getPrototypeOf(ast)), ast, changes);
  if (Reflect.ownKeys(changes).every((key) => key === "context" || key === "encoding")) {
    bodyOwners.set(out, getContextOwner(ast));
  }
  return out;
}
function getContextOwner(ast) {
  const existing = bodyOwners.get(ast);
  if (existing !== undefined)
    return existing;
  if (ast.encoding === undefined)
    return ast;
  const owner = Object.assign(Object.create(Object.getPrototypeOf(ast)), ast, {
    encoding: undefined
  });
  bodyOwners.set(ast, owner);
  return owner;
}
function replaceEncoding(ast, encoding) {
  return ast.encoding === encoding ? ast : copy(ast, {
    encoding
  });
}
function replaceContext(ast, context) {
  if (ast.context === context) {
    return ast;
  }
  const owner = getContextOwner(ast);
  if (owner.context === context && owner.encoding === ast.encoding) {
    return owner;
  }
  return copy(ast, {
    context
  });
}
function getLastEncoding(ast) {
  return ast.encoding ? getLastEncoding(ast.encoding[ast.encoding.length - 1].to) : ast;
}
function annotate(ast, annotations) {
  if (ast.checks) {
    const last = ast.checks[ast.checks.length - 1];
    return replaceChecks(ast, append(ast.checks.slice(0, -1), last.annotate(annotations)));
  }
  return copy(ast, {
    annotations: {
      ...ast.annotations,
      ...annotations
    }
  });
}
function replaceChecks(ast, checks) {
  if (ast._tag === "Suspend" && checks) {
    throw new Error("Cannot add checks to Suspend");
  }
  if (ast.checks === checks) {
    return ast;
  }
  return copy(ast, {
    checks
  });
}
function appendChecks(ast, checks) {
  return replaceChecks(ast, combineChecks(ast.checks, checks));
}
function mapLink(link, f) {
  const to = f(link.to);
  return to === link.to ? link : new Link(to, link.transformation);
}
function updateLastLink(encoding, f) {
  const links = encoding;
  const last = links[links.length - 1];
  const out = mapLink(last, f);
  return out === last ? encoding : append(encoding.slice(0, encoding.length - 1), out);
}
function applyToLastLink(f) {
  return (ast) => ast.encoding ? replaceEncoding(ast, updateLastLink(ast.encoding, f)) : ast;
}
function replaceContextLastLink(ast, context) {
  return applyToLastLink((ast) => replaceContext(ast, context))(ast);
}
function applyToSelfOrLastLinkEncodingIdempotent(f, options) {
  function out(ast) {
    if (ast.encoding) {
      const last = ast.encoding[ast.encoding.length - 1];
      return options?.stopAt?.(last) ? ast : replaceEncoding(ast, updateLastLink(ast.encoding, out));
    }
    return f(ast);
  }
  return memoizeIdempotent(out);
}
function mapOrSame(as, f) {
  let out;
  for (let i = 0;i < as.length; i++) {
    const a = as[i];
    const fa = f(a);
    if (out) {
      out[i] = fa;
    } else if (fa !== a) {
      out = new Array(as.length);
      for (let j = 0;j < i; j++) {
        out[j] = as[j];
      }
      out[i] = fa;
    }
  }
  return out ?? as;
}
function annotateKey(ast, annotations) {
  const context = ast.context ? new Context(ast.context.isOptional, ast.context.isMutable, ast.context.constructorDefault, {
    ...ast.context.annotations,
    ...annotations
  }) : new Context(false, false, undefined, annotations);
  return replaceContext(ast, context);
}
function isOptional(ast) {
  return ast.context?.isOptional ?? false;
}
function isMutable(ast) {
  return ast.context?.isMutable ?? false;
}
function isStructuralCheck(check) {
  return check.annotations?.[STRUCTURAL_ANNOTATION_KEY] === true || check._tag === "FilterGroup" && check.checks.every(isStructuralCheck);
}
function extractStructuralChecks(checks) {
  function extract(check) {
    if (isStructuralCheck(check))
      return [check];
    return check._tag === "FilterGroup" ? check.checks.flatMap(extract) : [];
  }
  const out = checks.flatMap(extract);
  return isArrayNonEmpty2(out) ? out : undefined;
}
function canPreserveEncodingChecks(ast) {
  let preserve = true;
  function visit(child) {
    preserve = preserve && !child.encoding && !isSuspend(child);
    if (preserve && "recur" in child)
      child.recur(visit);
    return child;
  }
  if ("recur" in ast)
    ast.recur(visit);
  return preserve;
}
var toType = /* @__PURE__ */ memoizeIdempotent((ast) => {
  const owner = getContextOwner(ast);
  if (owner !== ast) {
    const type = toType(owner);
    return type === owner && ast.encoding === undefined ? ast : replaceContext(type, ast.context);
  }
  const type = "recur" in ast ? ast.recur(toType) : ast;
  if ("encodingChecks" in type && type.encodingChecks) {
    const checks = canPreserveEncodingChecks(ast) ? type.encodingChecks : isArrays(type) || isObjects(type) || isDeclaration(type) && type.typeParameters.length > 0 ? extractStructuralChecks(type.encodingChecks) : undefined;
    return copy(type, {
      encodingChecks: undefined,
      checks: combineChecks(type.checks, checks)
    });
  }
  return type;
});
var toEncoded = /* @__PURE__ */ memoizeIdempotent((ast) => {
  return toType(flip2(ast));
});
function flipEncoding(ast, encoding) {
  const links = encoding;
  const len = links.length;
  const last = links[len - 1];
  const ls = [new Link(flip2(replaceEncoding(ast, undefined)), links[0].transformation.flip())];
  for (let i = 1;i < len; i++) {
    ls.unshift(new Link(flip2(links[i - 1].to), links[i].transformation.flip()));
  }
  const to = flip2(last.to);
  if (to.encoding) {
    return replaceEncoding(to, [...to.encoding, ...ls]);
  } else {
    return replaceEncoding(to, ls);
  }
}
var flip2 = /* @__PURE__ */ memoize((ast) => {
  if (ast.encoding) {
    return flipEncoding(ast, ast.encoding);
  }
  const owner = getContextOwner(ast);
  if (owner !== ast) {
    const flipped = flip2(owner);
    return flipped === owner ? ast : replaceContext(flipped, ast.context);
  }
  return "flip" in ast ? ast.flip(flip2) : "recur" in ast ? ast.recur(flip2) : ast;
});
function fromConst(ast, value) {
  const succeed = value === 0 ? sameExit : succeed6(value);
  return (input, options) => {
    if (input === missing)
      return missingExit;
    if (input === value)
      return succeed;
    return fail5(new InvalidType(ast, input, options));
  };
}
function fromRefinement(ast, refinement) {
  return (input, options) => {
    if (input === missing)
      return missingExit;
    if (refinement(input))
      return sameExit;
    return fail5(new InvalidType(ast, input, options));
  };
}
var parameterFromPropertyKey = /* @__PURE__ */ applyToSelfOrLastLinkEncodingIdempotent((ast) => {
  switch (ast._tag) {
    default:
      return ast;
    case "Number":
      return ast.toCodecStringTree();
    case "Union":
      return ast.recur(parameterFromPropertyKey);
  }
});
var parameterFromString = /* @__PURE__ */ applyToSelfOrLastLinkEncodingIdempotent((ast) => {
  switch (ast._tag) {
    default:
      return ast;
    case "Symbol":
    case "UniqueSymbol":
      return ast.toCodecStringTree();
    case "Union":
      return ast.recur(parameterFromString);
  }
});
var STRING_PATTERN = "[\\s\\S]*?";
var isStringFiniteRegExp = /* @__PURE__ */ new globalThis.RegExp(`^${FINITE_PATTERN}$`);
var isStringNumberRegExp = /* @__PURE__ */ new globalThis.RegExp(`^(?:${FINITE_PATTERN}|Infinity|-Infinity|NaN)$`);
function isStringFinite(annotations) {
  return isPattern(isStringFiniteRegExp, {
    expected: "a string representing a finite number",
    representation: {
      id: "effect/schema/isStringFinite",
      payload: null
    },
    toJsonSchema: () => ({
      pattern: isStringFiniteRegExp.source
    }),
    ...annotations
  });
}
var finiteString = /* @__PURE__ */ appendChecks(string2, [/* @__PURE__ */ isStringFinite()]);
var finiteToString = /* @__PURE__ */ new Link(finiteString, numberFromString);
var numberToString = /* @__PURE__ */ new Link(/* @__PURE__ */ new Union([finiteString, nonFiniteLiterals]), numberFromString);
var BIGINT_PATTERN = "-?\\d+";
var isStringBigIntRegExp = /* @__PURE__ */ new globalThis.RegExp(`^${BIGINT_PATTERN}$`);
var REGEXP_PATTERN = "Symbol\\(([\\s\\S]*)\\)";
var isStringSymbolRegExp = /* @__PURE__ */ new globalThis.RegExp(`^${REGEXP_PATTERN}$`);
function collectIssues(checks, value, issues, ast, options) {
  for (let i = 0;i < checks.length; i++) {
    const check = checks[i];
    if (check._tag === "FilterGroup") {
      issues = collectIssues(check.checks, value, issues, ast, options);
      if (issues && (options.errors !== "all" || issues[issues.length - 1].filter.aborted)) {
        return issues;
      }
    } else {
      const issue = check.run(value, ast, options);
      if (issue) {
        const filter = new Filter(check, issue, value, options);
        if (issues)
          issues.push(filter);
        else
          issues = [filter];
        if (options.errors !== "all" || check.aborted) {
          return issues;
        }
      }
    }
  }
  return issues;
}
function getConstructorDescriptor(ast) {
  if (!isDeclaration(ast))
    return;
  const getDescriptor = ast.annotations?.[CONSTRUCTOR_ANNOTATION_KEY];
  return isFunction(getDescriptor) ? getDescriptor(ast.typeParameters) : undefined;
}
function isJsonLeaf(u) {
  return u === null || typeof u === "string" || typeof u === "boolean" || typeof u === "number" && globalThis.Number.isFinite(u);
}
function isStringTreeLeaf(u) {
  return u === undefined || typeof u === "string";
}
function isTree(u, isLeaf) {
  const cache = new WeakMap;
  const stack = [];
  outer:
    while (true) {
      if (typeof u !== "object" || u === null) {
        if (!isLeaf(u)) {
          return false;
        }
      } else {
        const value = u;
        const cached = cache.get(value);
        if (cached === false) {
          return false;
        }
        if (cached === undefined) {
          const isArray = Array.isArray(value);
          if (!isArray) {
            const prototype = Object.getPrototypeOf(value);
            if (prototype !== null && prototype !== Object.prototype && Object.getPrototypeOf(prototype) !== null) {
              return false;
            }
          }
          cache.set(value, false);
          stack.push({
            value,
            keys: isArray ? value.length : Object.keys(value),
            index: 0
          });
        }
      }
      while (stack.length > 0) {
        const frame = stack[stack.length - 1];
        const keys = frame.keys;
        if (typeof keys === "number") {
          if (frame.index < keys) {
            u = frame.value[frame.index++];
            continue outer;
          }
        } else if (frame.index < keys.length) {
          u = frame.value[keys[frame.index++]];
          continue outer;
        }
        cache.set(frame.value, true);
        stack.pop();
      }
      return true;
    }
}
function isJson(u) {
  return isTree(u, isJsonLeaf);
}
var Json = /* @__PURE__ */ new Declaration([], () => (input, ast, options) => isJson(input) ? sameExit : fail5(new InvalidType(ast, input, options)), {
  representation: {
    id: "effect/schema/Json",
    payload: null
  },
  expected: "JSON value",
  toCodecJson: () => {
    return;
  },
  toCodecStringTree: () => unknownToStringTree
});
var unknownToJson = /* @__PURE__ */ new Link(Json, /* @__PURE__ */ passthrough2());
var objectKeywordToJson = /* @__PURE__ */ new Link(/* @__PURE__ */ new Union([/* @__PURE__ */ new Arrays(false, [], [Json]), /* @__PURE__ */ new Objects([], [/* @__PURE__ */ new IndexSignature(string2, Json)])]), /* @__PURE__ */ passthrough2());
function isStringTree(u) {
  return isTree(u, isStringTreeLeaf);
}
var StringTree = /* @__PURE__ */ new Declaration([], () => (input, ast, options) => isStringTree(input) ? sameExit : fail5(new InvalidType(ast, input, options)), {
  expected: "StringTree",
  toCodecStringTree: () => {
    return;
  }
});
var unknownToStringTree = /* @__PURE__ */ new Link(StringTree, /* @__PURE__ */ passthrough2());

// node_modules/effect/dist/internal/schema/interpreter.js
var flatMapTransformation = (result, current, f) => result === sameExit ? f(current) : flatMapEager2(result, f);
function compileTransformation(transformation) {
  const apply = compileTransformationUnsafe(transformation);
  return (result, current, options) => {
    try {
      return apply(result, current, options);
    } catch (error) {
      return die3(error);
    }
  };
}
function compileTransformationUnsafe(transformation) {
  if (transformation._tag === "Middleware") {
    return (result, current, options) => {
      const transformed = result === sameExit ? transformation.decode(succeed6(toOption(current)), options) : transformation.decode(mapEager2(result, toOption), options);
      return fromOptionalEffect(transformed);
    };
  }
  const getter = transformation.decode;
  switch (getter._tag) {
    case "Passthrough":
      return (result, current) => result === sameExit ? succeed6(current) : result;
    case "Transform": {
      const transform = (value) => value === missing ? missingExit : succeed6(getter.transform(value));
      return (result, current) => flatMapTransformation(result, current, transform);
    }
    case "TransformOptional": {
      const transform = (value) => fromOptionExit(getter.transform(toOption(value)));
      return (result, current) => flatMapTransformation(result, current, transform);
    }
    case "TransformEffect":
      return (result, current, options) => flatMapTransformation(result, current, (value) => value === missing ? missingExit : getter.transform(value, options));
    case "TransformOptionalEffect":
      return (result, current, options) => flatMapTransformation(result, current, (value) => fromOptionalEffect(getter.transform(toOption(value), options)));
  }
}
var fromOptionalEffect = (effect) => flatMapEager2(effect, fromOptionExit);
var wrapEncoding = (ast, input, options, effect) => catchCause2(effect, (cause) => failCauseSync2(() => map3(cause, (issue) => new Encoding(ast, issue, input, options))));
function makeConstructorParser(descriptor, compile) {
  const transform = compileTransformation(descriptor.link.transformation);
  let sourceParser;
  return (input, options) => {
    if (input === missing)
      return missingExit;
    if (descriptor.isConstructed(input))
      return sameExit;
    const result = (sourceParser ??= compile(descriptor.link.to))(input, options);
    return transform(result, input, options);
  };
}
function withDefault(ast, parser) {
  const defaultValue = ast.context.constructorDefault;
  return (input, options) => {
    if (input !== missing && input !== undefined)
      return parser(input, options);
    const result = defaultValue;
    if (effectIsExit(result) && result._tag === "Success") {
      const local = parser(result[args], options);
      return local === sameExit ? result : local;
    }
    return flatMapEager2(wrapEncoding(ast, input, options, result), (value) => {
      const local = parser(value, options);
      return local === sameExit ? succeed6(value) : local;
    });
  };
}
function compileField(ast, compile) {
  const parser = compile(ast);
  return ast.context?.constructorDefault === undefined ? parser : withDefault(ast, parser);
}
function compile(ast, compile, compileField, base, specialize) {
  if (ast._tag === "Declaration") {
    for (const parameter of ast.typeParameters)
      compile(parameter);
  }
  const descriptor = compileField ? getConstructorDescriptor(ast) : undefined;
  const parser = descriptor ? makeConstructorParser(descriptor, compile) : base ?? ast.getParser(compile, compileField);
  const checks = ast.checks;
  const links = ast.encoding;
  const transformations = links?.map((link) => compileTransformation(link.transformation));
  const encodingChecks = ast.encodingChecks;
  if (!links && !checks && !encodingChecks) {
    return parser;
  }
  let encodingParsers;
  const parseChecks = (input, options) => {
    let result = parser(input, options);
    try {
      if (encodingChecks && !options.disableChecks) {
        if (effectIsExit(result)) {
          if (result._tag === "Success") {
            const output = result === sameExit ? input : result[args];
            if (input !== missing && output !== missing) {
              const issues = collectIssues(encodingChecks, input, undefined, ast, options);
              if (issues) {
                result = fail5(new Composite(ast, issues, input, options));
              }
            }
          }
        } else {
          result = flatMap2(result, (value) => {
            if (input !== missing && value !== missing) {
              const issues = collectIssues(encodingChecks, input, undefined, ast, options);
              if (issues) {
                return fail5(new Composite(ast, issues, input, options));
              }
            }
            return succeed5(value);
          });
        }
      }
      if (checks && !options.disableChecks) {
        if (effectIsExit(result)) {
          if (result._tag === "Success") {
            const value = result === sameExit ? input : result[args];
            if (value === missing)
              return result;
            const issues = collectIssues(checks, value, undefined, ast, options);
            if (issues) {
              result = fail5(new Composite(ast, issues, value, options));
            }
          }
        } else {
          result = flatMap2(result, (value) => {
            if (value !== missing) {
              const issues = collectIssues(checks, value, undefined, ast, options);
              if (issues) {
                return fail5(new Composite(ast, issues, value, options));
              }
            }
            return succeed5(value);
          });
        }
      }
      return result;
    } catch (error) {
      return die3(error);
    }
  };
  const parseLocal = specialize === undefined ? parseChecks : specialize(parseChecks);
  if (!links) {
    return parseLocal;
  }
  return (input, options) => {
    const parsers = encodingParsers ??= links.map((link) => compile(link.to));
    let current = input;
    let result = parsers[parsers.length - 1](input, options);
    for (let i = links.length - 1;i >= 0; i--) {
      result = transformations[i](result, current, options);
      if (i !== 0) {
        const next = parsers[i - 1];
        if (result._tag === "Success") {
          current = result[args];
          result = next(current, options);
        } else {
          result = flatMapEager2(result, (value) => {
            const nextResult = next(value, options);
            return nextResult === sameExit ? succeed6(value) : nextResult;
          });
        }
      }
    }
    if (result._tag === "Success") {
      const value = result[args];
      const local = parseLocal(value, options);
      return local === sameExit ? result : local;
    }
    result = wrapEncoding(ast, input, options, result);
    return flatMapEager2(result, (value) => {
      const local = parseLocal(value, options);
      return local === sameExit ? succeed6(value) : local;
    });
  };
}

// node_modules/effect/dist/internal/schema/compilerRegistry.js
var invalid = /* @__PURE__ */ Symbol();
var cache = /* @__PURE__ */ new WeakMap;
var compiler;
var compilerAdaptersEnabled = false;
var decodeChild = (ast) => compilerAdaptersEnabled ? lazyParser(resolve24, ast, "parser") : resolve24(ast).parser;
var makeChild = (ast) => compilerAdaptersEnabled ? lazyParser(resolve24, ast, "makeEffect") : resolve24(ast).makeEffect;
var makeField = (ast) => compileField(ast, makeChild);

class InterpretedEntry {
  ast;
  constructor(ast) {
    this.ast = ast;
  }
  get decodeEffect() {
    return this.cachedDecodeEffect ??= compile(this.ast, decodeChild);
  }
  get parser() {
    return this.decodeEffect;
  }
  get makeEffect() {
    return this.cachedMakeEffect ??= compile(this.ast, makeChild, makeField);
  }
}

class CompilerEntry extends InterpretedEntry {
  compiled;
  resolve;
  constructor(ast, compiled, resolve) {
    super(ast);
    this.compiled = compiled;
    this.resolve = resolve;
  }
  save(key, value) {
    Object.defineProperty(this, key, {
      value
    });
    return value;
  }
  operation(key) {
    const compiled = this.compiled;
    return typeof compiled === "function" ? compiled(this.ast, this.resolve, key) : compiled?.[key];
  }
  get is() {
    return this.save("is", this.operation("is"));
  }
  get decode() {
    return this.save("decode", this.operation("decode"));
  }
  get make() {
    return this.save("make", this.operation("make"));
  }
  get compiledMakeEffect() {
    return this.save("compiledMakeEffect", this.operation("makeEffect"));
  }
  get decodeEffect() {
    return this.save("decodeEffect", this.operation("decodeEffect") ?? compile(this.ast, (ast) => lazyParser(this.resolve, ast, "parser")));
  }
  get parser() {
    const decode = this.decode;
    return decode === undefined ? this.decodeEffect : this.save("parser", withDecode(decode, () => this.decodeEffect));
  }
  get makeEffect() {
    const makeEffect = this.compiledMakeEffect;
    if (makeEffect !== undefined)
      return this.save("makeEffect", makeEffect);
    const child = (ast) => lazyParser(this.resolve, ast, "makeEffect");
    return this.save("makeEffect", compile(this.ast, child, (ast) => compileField(ast, child)));
  }
}
function withDecode(fastDecode, decodeEffect) {
  let detailed;
  return (input, options) => {
    if (input !== missing) {
      try {
        const value = fastDecode(input, options);
        if (value !== invalid)
          return value === input ? sameExit : succeed6(value);
      } catch (error) {
        return die3(error);
      }
    }
    return (detailed ??= decodeEffect())(input, options);
  };
}
function lazyParser(resolve, ast, operation) {
  const entry = resolve(ast);
  if (entry.compiled === undefined || Object.hasOwn(entry, operation)) {
    return entry[operation];
  }
  let parser;
  return (input, options) => (parser ??= entry[operation])(input, options);
}
function resolve24(ast) {
  const cached = cache.get(ast);
  if (cached !== undefined)
    return cached;
  const entry = compiler === undefined ? new InterpretedEntry(ast) : new CompilerEntry(ast, compiler(ast, resolve24), resolve24);
  cache.set(ast, entry);
  return entry;
}

// node_modules/effect/dist/SchemaParser.js
function makeEffect(schema) {
  const ast = schema.ast;
  let parser;
  return (input, options) => {
    return (parser ??= runWithCompiler(constructorCompiler, toType(ast)))(input, options?.disableChecks ? options?.parseOptions ? {
      ...options.parseOptions,
      disableChecks: true
    } : {
      disableChecks: true
    } : options?.parseOptions);
  };
}
function makeOption(schema) {
  const parser = makeEffect(schema);
  return (input, options) => {
    const exit = runSyncExit2(parser(input, options));
    if (isSuccess3(exit)) {
      return some2(exit.value);
    }
    getSchemaIssueOrThrow(exit.cause, "Option adapter can only return none for schema issues");
    return none2();
  };
}
function make2(schema) {
  return makeConstructorSync(toType(schema.ast));
}
var getValue = (value) => {
  if (value === missing) {
    return fail5(new InvalidValue);
  }
  return succeed5(value);
};
function parserResult(result, input) {
  if (result === sameExit) {
    return succeed5(input);
  }
  if (!effectIsExit(result)) {
    return flatMapEager2(result, getValue);
  }
  return result[args] === missing ? getValue(missing) : result;
}
function runWithCompiler(compiler, ast) {
  let parser;
  return (input, options) => {
    const result = (parser ??= compiler(ast))(input, options ?? defaultParseOptions);
    if (result === sameExit) {
      return succeed5(input);
    }
    if (!effectIsExit(result)) {
      return flatMapEager2(result, getValue);
    }
    return result[args] === missing ? getValue(missing) : result;
  };
}
function runSync2(effect, message) {
  const exit = runSyncExit2(effect);
  if (isSuccess3(exit)) {
    return exit.value;
  }
  const issue = getSchemaIssueOrThrow(exit.cause, message);
  throw new Error("Schema validation failed", {
    cause: issue
  });
}
var constructorDefectMessage = "Constructor adapter can only throw schema issues";
function throwConstructorDefect(error) {
  throw new Error(constructorDefectMessage, {
    cause: die2(error)
  });
}
function makeConstructorSync(ast) {
  let entry;
  return (input, options) => constructSync(entry ??= resolve24(ast), input, options);
}
function constructSync(entry, input, options) {
  const parseOptions = options?.disableChecks ? options.parseOptions ? {
    ...options.parseOptions,
    disableChecks: true
  } : {
    disableChecks: true
  } : options?.parseOptions ?? defaultParseOptions;
  const make = entry.make;
  if (make !== undefined && input !== missing) {
    let output;
    try {
      output = make(input, parseOptions);
    } catch (error) {
      throwConstructorDefect(error);
    }
    if (output !== invalid && output !== missing)
      return output;
  }
  return runSync2(parserResult(entry.makeEffect(input, parseOptions), input), constructorDefectMessage);
}
var constructorCompiler = (ast) => resolve24(ast).makeEffect;

// node_modules/effect/dist/internal/schema/make.js
var TypeId7 = "~effect/Schema/Schema";
var RebuildOptions = /* @__PURE__ */ Symbol();
var SchemaProto = {
  [TypeId7]: TypeId7,
  get make() {
    const value = make2(this);
    Object.defineProperty(this, "make", {
      value,
      enumerable: true
    });
    return value;
  },
  get makeEffect() {
    const value = makeEffect(this);
    Object.defineProperty(this, "makeEffect", {
      value,
      enumerable: true
    });
    return value;
  },
  get makeOption() {
    const value = makeOption(this);
    Object.defineProperty(this, "makeOption", {
      value,
      enumerable: true
    });
    return value;
  },
  pipe() {
    return pipeArguments(this, arguments);
  },
  annotate(annotations) {
    return this.rebuild(annotate(this.ast, annotations));
  },
  annotateKey(annotations) {
    return this.rebuild(annotateKey(this.ast, annotations));
  },
  check(...checks) {
    return this.rebuild(appendChecks(this.ast, checks));
  },
  rebuild(ast) {
    return make3(ast, this[RebuildOptions]);
  }
};
function make3(ast, options) {
  function Schema() {}
  const self = Object.setPrototypeOf(Schema, SchemaProto);
  if (options && (Object.hasOwn(options, "name") || Object.hasOwn(options, "length") || Object.hasOwn(options, "__proto__"))) {
    Object.defineProperties(self, Object.getOwnPropertyDescriptors({
      ...options
    }));
  } else {
    Object.assign(self, options);
  }
  self[RebuildOptions] = options;
  self.ast = ast;
  return self;
}

// node_modules/effect/dist/internal/jsonSchema.js
function getSubschemaKind(keyword) {
  switch (keyword) {
    case "$defs":
    case "properties":
    case "patternProperties":
    case "dependentSchemas":
      return "map";
    case "allOf":
    case "anyOf":
    case "oneOf":
    case "prefixItems":
      return "array";
    case "not":
    case "additionalProperties":
    case "propertyNames":
    case "unevaluatedProperties":
    case "items":
    case "contains":
    case "unevaluatedItems":
    case "if":
    case "then":
    case "else":
    case "contentSchema":
      return "schema";
  }
}

// node_modules/effect/dist/JsonPointer.js
function escapeToken(token) {
  return token.replace(/~/g, "~0").replace(/\//g, "~1");
}
function unescapeToken(token) {
  return token.replace(/~1/g, "/").replace(/~0/g, "~");
}
function formatUriFragmentToken(token) {
  return encodeURI(escapeToken(token)).replace(/#/g, "%23");
}
function decodeUriFragment(fragment) {
  if (fragment.length === 0 || fragment === "#")
    return "";
  if (!fragment.startsWith("#"))
    return;
  const encoded = fragment.slice(1);
  try {
    if (encodeURI(encoded).replace(/%25/g, "%").replace(/#/g, "%23") !== encoded)
      return;
    const pointer = decodeURIComponent(encoded);
    return pointer.startsWith("/") && !/~(?:[^01]|$)/.test(pointer) ? pointer : undefined;
  } catch {
    return;
  }
}

// node_modules/effect/dist/JsonSchema.js
function transformSchema(node, transform) {
  return walk(node, false, true);
  function walk(node, inheritedResource, isRoot = false) {
    if (!isObject(node))
      return node;
    const inEmbeddedResource = inheritedResource || !isRoot && createsResource(node.$id);
    const out = {};
    for (const key of Object.keys(node)) {
      const value = node[key];
      let transformed = value;
      switch (getSubschemaKind(key)) {
        case "map":
          transformed = mapObject(value, (value) => walk(value, inEmbeddedResource)) ?? value;
          break;
        case "array":
          transformed = Array.isArray(value) ? value.map((value) => walk(value, inEmbeddedResource)) : value;
          break;
        case "schema":
          transformed = walk(value, inEmbeddedResource);
      }
      assignProperty(out, key, transformed);
    }
    transform(out, inEmbeddedResource);
    return out;
  }
}
function rewriteRefs(schema, rewrite) {
  return transformSchema(schema, (schema) => {
    rewriteSchemaRef(schema, rewrite);
  });
}
function rewriteSchemaRef(schema, rewrite) {
  if (typeof schema.$ref === "string") {
    assignProperty(schema, "$ref", rewrite(schema.$ref, "$ref"));
  }
  if (typeof schema.$dynamicRef === "string") {
    assignProperty(schema, "$dynamicRef", rewrite(schema.$dynamicRef, "$dynamicRef"));
  }
}
function mapObject(value, f) {
  if (!isObject(value))
    return;
  const out = {};
  for (const key of Object.keys(value)) {
    assignProperty(out, key, f(value[key], key));
  }
  return out;
}
function createsResource(id) {
  return typeof id === "string" && id.length > 0 && id[0] !== "#";
}
var PRE_2020_TO_2020_COLLISIONS = ["$anchor", "$defs", "$dynamicAnchor", "$dynamicRef", "$vocabulary", "contentSchema", "dependentRequired", "dependentSchemas", "maxContains", "minContains", "prefixItems", "unevaluatedItems", "unevaluatedProperties"];
var DRAFT_07_TO_2020_COLLISIONS = [...PRE_2020_TO_2020_COLLISIONS, "deprecated"];
var OPEN_API_30_TO_2020_COLLISIONS = [...PRE_2020_TO_2020_COLLISIONS, "$comment", "$id", "$schema", "const", "contains", "contentEncoding", "contentMediaType", "else", "examples", "if", "patternProperties", "propertyNames", "then"];

// node_modules/effect/dist/internal/schema/toCodec.js
var toCodecJsonAST = /* @__PURE__ */ makeCodecDerivation(toCodecJsonASTStep);
function makeCodecDerivation(step, options) {
  const deriveBody = memoize((owner) => {
    const body = replaceContext(owner, undefined);
    const out = step(body, recur);
    return out === body ? null : out;
  });
  const recur = applyToSelfOrLastLinkEncodingIdempotent((ast) => {
    const derived = deriveBody(getContextOwner(ast));
    if (derived === null)
      return ast;
    const out = replaceContext(derived, ast.context);
    return ast.context === undefined ? out : replaceContextLastLink(out, withoutConstructorDefault(ast.context));
  }, options);
  return recur;
}
function withoutConstructorDefault(context) {
  return context.constructorDefault === undefined ? context : new Context(context.isOptional, context.isMutable, undefined, context.annotations);
}
function validateCanonicalObjectPropertyNames(ast) {
  if (ast.propertySignatures.some((ps) => typeof ps.name !== "string")) {
    throw new globalThis.Error("Objects property names must be strings", {
      cause: ast
    });
  }
}
function makeReorder(getPriority) {
  return (types) => {
    const sortedTypes = [...types].sort((a, b) => getPriority(toEncoded(a)) - getPriority(toEncoded(b)));
    const orderChanged = sortedTypes.some((ast, index) => ast !== types[index]);
    if (!orderChanged)
      return types;
    return sortedTypes;
  };
}
var toCodecJsonReorder = /* @__PURE__ */ makeReorder((ast) => {
  switch (ast._tag) {
    case "BigInt":
    case "Symbol":
    case "UniqueSymbol":
      return 0;
    default:
      return 1;
  }
});
function toCodecJsonASTStep(ast, recur) {
  switch (ast._tag) {
    case "Declaration": {
      const getLink = ast.annotations?.toCodecJson ?? ast.annotations?.toCodec;
      if (!isFunction(getLink)) {
        return replaceEncoding(ast, [unknownToJson]);
      }
      const typeParameters = ast.typeParameters.map((tp) => make3(toEncoded(tp)));
      const link = getLink(typeParameters);
      return link === undefined ? ast : replaceEncoding(ast, [mapLink(link, recur)]);
    }
    case "Unknown":
      return replaceEncoding(ast, [unknownToJson]);
    case "ObjectKeyword":
      return replaceEncoding(ast, [objectKeywordToJson]);
    case "Undefined":
    case "Void":
    case "Literal":
    case "Number":
      return ast.toCodecJson();
    case "UniqueSymbol":
    case "Symbol":
    case "BigInt":
      return ast.toCodecStringTree();
    case "Objects": {
      validateCanonicalObjectPropertyNames(ast);
      return ast.recur(recur, parameterFromString);
    }
    case "Union": {
      const sortedTypes = toCodecJsonReorder(ast.types);
      if (sortedTypes !== ast.types) {
        return new Union(sortedTypes, ast.options, ast.annotations, ast.checks, ast.encoding, ast.context, ast.encodingChecks).recur(recur);
      }
      return ast.recur(recur);
    }
    case "Arrays":
    case "Suspend":
      return ast.recur(recur);
  }
  return ast;
}

// node_modules/effect/dist/RegExp.js
var RegExp2 = globalThis.RegExp;
var escape = (string) => string.replace(/[/\\^$*+?.()|[\]{}]/g, "\\$&");

// node_modules/effect/dist/internal/errors.js
function errorWithPath(message, path) {
  if (path.length > 0) {
    message += `
  at ${formatPath(path)}`;
  }
  return new Error(message);
}

// node_modules/effect/dist/internal/schema/toJsonSchemaDocument.js
function formatDefinitionReference(key) {
  return `#/$defs/${formatUriFragmentToken(key)}`;
}
var jsonSchemaAnnotationExcludedKeys = /* @__PURE__ */ new Set([...annotationExcludedKeys, IDENTIFIER_FALLBACK_KEY, ...jsonSchemaAnnotationKeys]);
function collectJsonSchemaAnnotations(annotations, options) {
  if (annotations === undefined)
    return;
  const out = {};
  for (const key of ["title", "description", "format", "contentEncoding", "contentMediaType"]) {
    const value = annotations[key];
    if (typeof value === "string")
      out[key] = value;
  }
  for (const key of ["readOnly", "writeOnly"]) {
    const value = annotations[key];
    if (typeof value === "boolean")
      out[key] = value;
  }
  const expected = annotations.expected;
  if (out.description === undefined && options?.generateDescriptions === true && typeof expected === "string") {
    out.description = expected;
  }
  const defaultValue = annotations.default;
  if (isJson(defaultValue))
    out.default = defaultValue;
  const examples = annotations.examples;
  if (Array.isArray(examples) && isJson(examples))
    out.examples = examples;
  const contentSchema = annotations.contentSchema;
  if (isJson(contentSchema))
    out.contentSchema = contentSchema;
  if (options?.includeAnnotationKey !== undefined) {
    for (const [key, value] of Object.entries(annotations)) {
      if (jsonSchemaAnnotationExcludedKeys.has(key) || !options.includeAnnotationKey(key)) {
        continue;
      }
      if (isJson(value))
        assignProperty(out, key, value);
    }
  }
  return Object.keys(out).length === 0 ? undefined : out;
}
function extractJsonSchemaNumberType(schema) {
  let type = schema.type === "number" || schema.type === "integer" ? schema.type : undefined;
  let out = schema;
  if (type !== undefined) {
    out = {
      ...schema
    };
    delete out.type;
  }
  if (Array.isArray(out.allOf)) {
    const members = [];
    let changed = false;
    for (const member of out.allOf) {
      const extracted = extractJsonSchemaNumberType(member);
      if (extracted.type !== undefined) {
        changed = true;
        if (type === undefined || extracted.type === "integer")
          type = extracted.type;
      }
      if (Object.keys(extracted.schema).length > 0)
        members.push(extracted.schema);
    }
    if (changed) {
      const {
        allOf: _,
        ...rest
      } = out;
      out = members.length === 0 ? rest : {
        ...rest,
        allOf: members
      };
    }
  }
  return {
    type,
    schema: out
  };
}
function isJsonSchemaNumberEncoding(schema) {
  if (!Array.isArray(schema.anyOf) || schema.anyOf.length !== 2 || schema.anyOf[0]?.type !== "number")
    return false;
  const special = schema.anyOf[1];
  return special?.type === "string" && Array.isArray(special.enum) && special.enum.length === 3 && special.enum.includes("NaN") && special.enum.includes("Infinity") && special.enum.includes("-Infinity");
}
var inlineableCheckKeywords = "|type|format|pattern|multipleOf|minimum|maximum|exclusiveMinimum|exclusiveMaximum|minLength|maxLength|minItems|maxItems|uniqueItems|minProperties|maxProperties|propertyNames|";
function hasOnlyKeywords(schema, allowed) {
  return Object.keys(schema).every((key) => allowed.includes(`|${key}|`));
}
function hasNoCollisions(left, rightKeys) {
  return typeof left.$ref !== "string" && rightKeys.every((key) => !Object.hasOwn(left, key));
}
var lowerBoundKeywords = "|minimum|exclusiveMinimum|minLength|minItems|minProperties|";
var upperBoundKeywords = "|maximum|exclusiveMaximum|maxLength|maxItems|maxProperties|";
function mergeInlineCheck(left, right, rightKeys) {
  if (typeof left.$ref === "string")
    return;
  const out = {
    ...left,
    ...right
  };
  for (const key of rightKeys) {
    if (!Object.hasOwn(left, key))
      continue;
    const a = left[key];
    const b = right[key];
    if (typeof a !== "number" || typeof b !== "number")
      return;
    if (lowerBoundKeywords.includes(`|${key}|`))
      out[key] = Math.max(a, b);
    else if (upperBoundKeywords.includes(`|${key}|`))
      out[key] = Math.min(a, b);
    else
      return;
  }
  if (typeof out.minimum === "number" && typeof out.exclusiveMinimum === "number") {
    delete out[out.exclusiveMinimum >= out.minimum ? "minimum" : "exclusiveMinimum"];
  }
  if (typeof out.maximum === "number" && typeof out.exclusiveMaximum === "number") {
    delete out[out.exclusiveMaximum <= out.maximum ? "maximum" : "exclusiveMaximum"];
  }
  return out;
}
var promotableAnnotationKeywords = "|title|description|default|examples|readOnly|writeOnly|";
var inlineableAnnotatedCheckKeywords = inlineableCheckKeywords + promotableAnnotationKeywords;
function appendJsonSchema(left, right, inlineCheck) {
  if (Object.keys(left).length === 0)
    return right;
  const rightKeys = Object.keys(right);
  if (rightKeys.length === 0)
    return left;
  const leftType = left.type === "number" || left.type === "integer" ? left.type : undefined;
  const isNumberEncoding = isJsonSchemaNumberEncoding(left);
  if (leftType !== undefined || isNumberEncoding) {
    const extracted = extractJsonSchemaNumberType(right);
    if (extracted.type !== undefined) {
      const type = leftType === "integer" || extracted.type === "integer" ? "integer" : "number";
      const base = {
        ...left,
        type
      };
      if (isNumberEncoding)
        delete base.anyOf;
      const extractedKeys = Object.keys(extracted.schema);
      if (extractedKeys.length === 0)
        return base;
      return hasOnlyKeywords(extracted.schema, promotableAnnotationKeywords) && hasNoCollisions(base, extractedKeys) ? {
        ...base,
        ...extracted.schema
      } : appendJsonSchema(base, extracted.schema, inlineCheck);
    }
  }
  if (inlineCheck) {
    const merged = mergeInlineCheck(left, right, rightKeys);
    if (merged !== undefined)
      return merged;
  }
  const members = Array.isArray(right.allOf) && rightKeys.length === 1 ? right.allOf : [right];
  if (Array.isArray(left.allOf)) {
    return {
      ...left,
      allOf: [...left.allOf, ...members]
    };
  }
  if (typeof left.$ref === "string") {
    return {
      allOf: [left, ...members]
    };
  }
  return {
    ...left,
    allOf: members
  };
}
function isExact(exactness, seen = new Set) {
  if (typeof exactness === "boolean")
    return exactness;
  if (seen.has(exactness))
    return true;
  seen.add(exactness);
  return exactness.every((dependency) => isExact(dependency, seen));
}
function isApproximateCheckOutput(output) {
  return Array.isArray(output);
}
function compileJsonSchema(representations, rootPaths, references, options) {
  const numberKeyPattern = `^(?:${FINITE_PATTERN}|Infinity|-Infinity|NaN)$`;
  const compiledDefinitions = new Map;
  const definitionAliases = new Map;
  const compiledRepresentations = new WeakMap;
  const pendingOneOf = new Map;
  const fallbackDefinitions = new Map;
  const referenceKeys = Object.keys(references);
  for (const key of referenceKeys) {
    compileDefinition(key, ["references", key]);
  }
  const compiledSchemas = map(representations, (representation, index) => recur(representation, rootPaths[index], []));
  for (const {
    branches,
    schemas
  } of pendingOneOf.values()) {
    if (!isExact(branches)) {
      for (const schema of schemas) {
        if (Array.isArray(schema.oneOf)) {
          schema.anyOf = schema.oneOf;
          delete schema.oneOf;
        }
      }
    }
  }
  for (const key of referenceKeys) {
    const representation = references[key];
    const fallback = getIdentifierFallback(representation);
    if (fallback === undefined)
      continue;
    const schema = compiledDefinitions.get(key).schema;
    const candidates = fallbackDefinitions.get(fallback);
    const match = candidates?.find((candidate) => equals(compiledDefinitions.get(candidate).schema, schema));
    if (match === undefined) {
      if (candidates === undefined)
        fallbackDefinitions.set(fallback, [key]);
      else
        candidates.push(key);
    } else {
      definitionAliases.set(key, match);
    }
  }
  const schemas = map(compiledSchemas, finalizeJsonSchema);
  const definitions = {};
  for (const key of referenceKeys) {
    if (!definitionAliases.has(key)) {
      assignProperty(definitions, key, finalizeJsonSchema(compiledDefinitions.get(key).schema));
    }
  }
  return {
    dialect: "draft-2020-12",
    schemas,
    definitions
  };
  function registerPendingOneOf(schema) {
    if (Array.isArray(schema.oneOf))
      pendingOneOf.get(schema.oneOf)?.schemas.push(schema);
    return schema;
  }
  function compileAnnotatedMember(member, path, dependencies) {
    const schema = recur(member.type, [...path, "type"], dependencies);
    const annotations = collectJsonSchemaAnnotations(member.annotations, options);
    return annotations === undefined ? schema : registerPendingOneOf(appendJsonSchema(schema, annotations));
  }
  function compileDefinition(key, path) {
    if (!Object.hasOwn(references, key)) {
      throw errorWithPath(`Invalid reference ${key}`, [...path, "$ref"]);
    }
    const cached = compiledDefinitions.get(key);
    if (cached !== undefined)
      return cached;
    const result = {
      schema: {},
      dependencies: []
    };
    compiledDefinitions.set(key, result);
    result.schema = recur(references[key], ["references", key], result.dependencies);
    return result;
  }
  function finalizeJsonSchema(schema) {
    return rewriteRefs(schema, ($ref) => {
      const pointer = decodeUriFragment($ref);
      if (pointer === undefined) {
        if (/^#(?:\/|%2f)/i.test($ref)) {
          throw new Error(`Invalid JSON Pointer URI fragment ${JSON.stringify($ref)}`);
        }
        return $ref;
      }
      if (!pointer.startsWith("/$defs/"))
        return $ref;
      const separator = pointer.indexOf("/", 7);
      const canonical = definitionAliases.get(unescapeToken(pointer.slice(7, separator < 0 ? undefined : separator)));
      if (canonical === undefined)
        return $ref;
      return $ref.replace(/^#(?:\/|%2f).*?(?:\/|%2f).*?(?=\/|%2f|$)/i, formatDefinitionReference(canonical));
    });
  }
  function getIdentifierFallback(representation) {
    if (representation._tag === "Reference")
      return;
    const annotations = representation.checks.length === 0 ? representation.annotations : representation.checks[representation.checks.length - 1].annotations;
    return typeof annotations?.identifier !== "string" && typeof annotations?.[IDENTIFIER_FALLBACK_KEY] === "string" ? annotations[IDENTIFIER_FALLBACK_KEY] : undefined;
  }
  function compileCheck(check, type, path, dependencies) {
    const annotations = check.annotations;
    const callback = annotations?.toJsonSchema;
    if (callback !== undefined) {
      const schemas = check.representation?.schemas?.map((schema, index) => recur(schema, [...path, "representation", "schemas", index], dependencies)) ?? [];
      const result = callback({
        type,
        schemas
      });
      const approximate = isApproximateCheckOutput(result);
      if (approximate) {
        dependencies.push(false);
      }
      const fragment = approximate ? result[0] : result;
      const ordinary = collectJsonSchemaAnnotations(annotations, options);
      const schema = ordinary === undefined ? fragment : {
        ...fragment,
        ...ordinary
      };
      const allowed = ordinary === undefined ? inlineableCheckKeywords : inlineableAnnotatedCheckKeywords;
      return [schema, check._tag === "Filter" && hasOnlyKeywords(schema, allowed) && (ordinary === undefined || hasOnlyKeywords(ordinary, promotableAnnotationKeywords)) ? true : undefined];
    }
    if (check._tag === "Filter") {
      dependencies.push(false);
      return;
    }
    const schemas = check.checks.flatMap((child, index) => {
      const result = compileCheck(child, type, [...path, "checks", index], dependencies);
      return result === undefined ? [] : [result[0]];
    });
    if (schemas.length === 0)
      return;
    const ordinary = collectJsonSchemaAnnotations(annotations, options);
    const schema = {
      allOf: schemas
    };
    return [ordinary === undefined ? schema : {
      ...schema,
      ...ordinary
    }];
  }
  function recur(representation, path, dependencies) {
    if (representation._tag === "Reference") {
      dependencies.push(compileDefinition(representation.$ref, path).dependencies);
      return {
        $ref: formatDefinitionReference(representation.$ref)
      };
    }
    const cached = compiledRepresentations.get(representation);
    if (cached !== undefined) {
      dependencies.push(cached.dependencies);
      return cached.schema;
    }
    const local = [];
    dependencies.push(local);
    let output = {
      ...on(representation, path, local),
      ...collectJsonSchemaAnnotations(representation.annotations, options)
    };
    if (representation._tag === "String" && representation.content !== undefined) {
      const content = representation.content;
      output.contentMediaType = content.mediaType;
      delete output.contentSchema;
      if (content.schema !== undefined) {
        output.contentSchema = recur(content.schema, [...path, "content", "schema"], []);
      }
    }
    for (let index = 0;index < representation.checks.length; index++) {
      const type = typeof output.type === "string" && isJsonSchemaType(output.type) ? output.type : undefined;
      const check = compileCheck(representation.checks[index], type, [...path, "checks", index], local);
      if (check !== undefined)
        output = appendJsonSchema(output, ...check);
    }
    compiledRepresentations.set(representation, {
      schema: output,
      dependencies: local
    });
    return registerPendingOneOf(output);
  }
  function on(representation, path, dependencies) {
    switch (representation._tag) {
      case "Any":
      case "Unknown":
        return {};
      case "ObjectKeyword":
        return {
          anyOf: [{
            type: "object"
          }, {
            type: "array"
          }]
        };
      case "Void":
      case "Undefined":
      case "Null":
        return {
          type: "null"
        };
      case "BigInt":
        return {
          type: "string",
          allOf: [{
            pattern: "^-?\\d+$"
          }]
        };
      case "Symbol":
        return {
          type: "string",
          allOf: [{
            pattern: "^Symbol\\(([\\s\\S]*)\\)$"
          }]
        };
      case "UniqueSymbol":
        return globalThis.Symbol.keyFor(representation.symbol) === undefined ? {
          not: {}
        } : {
          type: "string",
          enum: [globalThis.String(representation.symbol)]
        };
      case "Declaration":
        dependencies.push(false);
        return {};
      case "Suspend":
        return recur(representation.thunk, [...path, "thunk"], dependencies);
      case "Never":
        return {
          not: {}
        };
      case "String":
        return {
          type: "string"
        };
      case "Number":
        return {
          anyOf: [{
            type: "number"
          }, {
            type: "string",
            enum: ["NaN", "Infinity", "-Infinity"]
          }]
        };
      case "Boolean":
        return {
          type: "boolean"
        };
      case "Literal": {
        const literal = representation.literal;
        return typeof literal === "bigint" ? {
          type: "string",
          enum: [globalThis.String(literal)]
        } : {
          type: typeof literal,
          enum: [literal]
        };
      }
      case "Enum": {
        const types = representation.enums.map(([title, literal]) => ({
          type: typeof literal,
          enum: [literal],
          title
        }));
        return types.length === 0 ? {
          not: {}
        } : {
          anyOf: types
        };
      }
      case "TemplateLiteral": {
        const {
          exact,
          pattern
        } = getTemplateLiteralPattern(representation.parts);
        if (!exact)
          dependencies.push(false);
        return {
          type: "string",
          pattern
        };
      }
      case "Arrays": {
        const out = {
          type: "array"
        };
        let minItems = representation.elements.length;
        const prefixItems = representation.elements.map((element, index) => {
          if (element.isOptional)
            minItems--;
          return compileAnnotatedMember(element, [...path, "elements", index], dependencies);
        });
        if (prefixItems.length > 0) {
          out.prefixItems = prefixItems;
          out.maxItems = representation.elements.length;
          if (minItems > 0)
            out.minItems = minItems;
        } else {
          out.items = false;
        }
        if (representation.rest.length === 1) {
          delete out.maxItems;
          const rest = recur(representation.rest[0], [...path, "rest", 0], dependencies);
          if (Object.keys(rest).length > 0)
            out.items = rest;
          else
            delete out.items;
        } else if (representation.rest.length > 1) {
          delete out.maxItems;
          delete out.items;
          out.minItems = minItems + representation.rest.length - 1;
          dependencies.push(false);
        }
        return out;
      }
      case "Objects":
        return compileObjects(representation, path, dependencies);
      case "Union": {
        const branches = [];
        const types = representation.types.map((type, index) => recur(type, [...path, "types", index], branches));
        dependencies.push(branches);
        if (types.length === 0)
          return {
            not: {}
          };
        if (representation.options?.mode === "oneOf") {
          pendingOneOf.set(types, {
            branches,
            schemas: []
          });
          return {
            oneOf: types
          };
        }
        if (types.length > 1) {
          const compacted = compactEnums(types);
          if (compacted !== undefined)
            return compacted;
        }
        return {
          anyOf: types.flatMap((type) => Array.isArray(type.anyOf) && Object.keys(type).length === 1 ? type.anyOf : [type])
        };
      }
    }
  }
  function compileObjects(representation, path, dependencies) {
    const {
      indexSignatures,
      propertySignatures
    } = representation;
    if (propertySignatures.length === 0 && indexSignatures.length === 0)
      return {
        not: {
          type: "null"
        }
      };
    const out = {
      type: "object"
    };
    const properties = {};
    const required = [];
    for (const [index, property] of propertySignatures.entries()) {
      const propertyPath = [...path, "propertySignatures", index];
      if (typeof property.name !== "string") {
        throw errorWithPath("Objects property names must be strings", [...propertyPath, "name"]);
      }
      assignProperty(properties, property.name, compileAnnotatedMember(property, propertyPath, dependencies));
      if (!property.isOptional)
        required.push(property.name);
    }
    if (propertySignatures.length > 0)
      out.properties = properties;
    if (required.length > 0)
      out.required = required;
    const indexes = indexSignatures.map((signature, index) => {
      const indexPath = [...path, "indexSignatures", index];
      const schema = recur(signature.type, [...indexPath, "type"], dependencies);
      const type = equals(schema, {
        not: {}
      }) ? false : schema;
      const patterns = getParameterPatterns(signature.parameter, [...indexPath, "parameter"], new Set);
      if (patterns === undefined)
        dependencies.push(false);
      return {
        type,
        patterns
      };
    });
    const patternProperties = {};
    for (const {
      patterns,
      type
    } of indexes) {
      for (const pattern of patterns ?? []) {
        const previous = patternProperties[pattern];
        assignProperty(patternProperties, pattern, previous === undefined ? type : previous === false || type === false ? false : registerPendingOneOf(appendJsonSchema(previous, type)));
      }
    }
    const hasPatternProperties = Object.keys(patternProperties).length > 0;
    if (hasPatternProperties)
      out.patternProperties = patternProperties;
    const additionalPropertySchemas = indexes.filter(({
      patterns
    }) => patterns?.length === 0).map(({
      type
    }) => type);
    const hasUnrepresentableIndexPattern = indexes.some(({
      patterns
    }) => patterns === undefined);
    if (hasUnrepresentableIndexPattern && options?.onExcessProperty === "error") {
      const propertyNames = [];
      if (propertySignatures.length > 0)
        propertyNames.push({
          enum: Object.keys(properties)
        });
      for (const [index, signature] of indexSignatures.entries()) {
        propertyNames.push(getPropertyNameSchema(signature.parameter, [...path, "indexSignatures", index, "parameter"], dependencies, new Set));
      }
      out.propertyNames = propertyNames.length === 1 ? propertyNames[0] : {
        anyOf: propertyNames
      };
      const values = indexes.map(({
        type
      }) => type);
      out.additionalProperties = values.length === 1 ? values[0] : {
        anyOf: values
      };
      if (additionalPropertySchemas.length > 0) {
        out.allOf = additionalPropertySchemas.map((type) => ({
          type: "object",
          additionalProperties: type
        }));
      }
    } else if (additionalPropertySchemas.length === 0) {
      out.additionalProperties = hasUnrepresentableIndexPattern || options?.onExcessProperty !== "error";
    } else if (additionalPropertySchemas.length === 1 && propertySignatures.length === 0 && !hasPatternProperties) {
      out.additionalProperties = additionalPropertySchemas[0];
    } else {
      out.allOf = additionalPropertySchemas.map((type) => ({
        type: "object",
        additionalProperties: type
      }));
    }
    if (typeof out.additionalProperties === "object" && out.additionalProperties !== null && Object.keys(out.additionalProperties).length === 0) {
      delete out.additionalProperties;
    }
    return out;
  }
  function getPropertyNameSchema(parameter, path, dependencies, seenReferences) {
    switch (parameter._tag) {
      case "Number":
        return {
          type: "string",
          pattern: numberKeyPattern
        };
      case "Reference": {
        if (seenReferences.has(parameter.$ref))
          return {
            type: "string"
          };
        return getPropertyNameSchema(references[parameter.$ref], ["references", parameter.$ref], dependencies, new Set(seenReferences).add(parameter.$ref));
      }
      case "Union":
        return {
          anyOf: parameter.types.map((type) => getPropertyNameSchema(type, path, dependencies, seenReferences))
        };
      default:
        return recur(parameter, path, dependencies);
    }
  }
  function getParameterPatterns(parameter, path, seenReferences) {
    switch (parameter._tag) {
      case "Reference": {
        compileDefinition(parameter.$ref, path);
        if (seenReferences.has(parameter.$ref))
          return;
        const next = new Set(seenReferences).add(parameter.$ref);
        return getParameterPatterns(references[parameter.$ref], ["references", parameter.$ref], next);
      }
      case "String": {
        if (parameter.checks.length === 0)
          return [];
        if (parameter.checks.length !== 1 || parameter.checks[0]._tag !== "Filter" || parameter.checks[0].annotations?.toJsonSchema === undefined) {
          return;
        }
        const dependencies = [];
        const schema = recur(parameter, path, dependencies);
        if (!isExact(dependencies))
          return;
        return schema.type === "string" && typeof schema.pattern === "string" && hasOnlyKeywords(schema, "|type|pattern|title|description|default|examples|readOnly|writeOnly|") ? [schema.pattern] : undefined;
      }
      case "TemplateLiteral": {
        if (parameter.checks.length > 0)
          return;
        const {
          exact,
          pattern
        } = getTemplateLiteralPattern(parameter.parts);
        return exact ? [pattern] : undefined;
      }
      case "Union": {
        if (parameter.types.length === 0 || parameter.checks.length > 0 || parameter.options?.mode === "oneOf") {
          return;
        }
        const patterns = [];
        for (let index = 0;index < parameter.types.length; index++) {
          const memberPatterns = getParameterPatterns(parameter.types[index], [...path, "types", index], seenReferences);
          if (memberPatterns === undefined)
            return;
          if (memberPatterns.length === 0)
            return [];
          patterns.push(...memberPatterns);
        }
        return patterns;
      }
      case "Number":
        return parameter.checks.length === 0 ? [numberKeyPattern] : undefined;
      default:
        throw errorWithPath(`Invalid index signature parameter ${parameter._tag}`, path);
    }
  }
  function getTemplateLiteralPattern(parts) {
    const activeReferences = new Set;
    let exact = true;
    const pattern = `^${parts.map(getPartPattern).join("")}$`;
    return {
      pattern,
      exact
    };
    function getPartPattern(part) {
      if (part._tag !== "Reference" && part.checks.length > 0)
        exact = false;
      switch (part._tag) {
        case "Reference": {
          if (!Object.hasOwn(references, part.$ref)) {
            throw errorWithPath(`Invalid reference ${part.$ref}`, []);
          }
          if (activeReferences.has(part.$ref)) {
            throw errorWithPath(`Invalid recursive TemplateLiteral part ${part.$ref}`, []);
          }
          activeReferences.add(part.$ref);
          const pattern = getPartPattern(references[part.$ref]);
          activeReferences.delete(part.$ref);
          return pattern;
        }
        case "Literal":
          return escape(globalThis.String(part.literal));
        case "String":
          return STRING_PATTERN;
        case "Number":
          return FINITE_PATTERN;
        case "BigInt":
          return "-?\\d+";
        case "TemplateLiteral":
          return part.parts.map(getPartPattern).join("");
        case "Union":
          if (part.types.length === 0)
            return "(?!)";
          if (part.options?.mode === "oneOf")
            exact = false;
          return `(?:${part.types.map(getPartPattern).join("|")})`;
        default:
          throw errorWithPath(`Invalid TemplateLiteral part ${part._tag}`, []);
      }
    }
  }
}
function isJsonSchemaType(input) {
  return input === "string" || input === "number" || input === "boolean" || input === "array" || input === "object" || input === "null" || input === "integer";
}
function compactEnums(schemas) {
  let sharedType = undefined;
  const values = [];
  for (const schema of schemas) {
    const keys = Object.keys(schema);
    if (keys.length !== 2 || schema.type === undefined || !Array.isArray(schema.enum) || schema.enum.length === 0) {
      return;
    }
    if (sharedType === undefined)
      sharedType = schema.type;
    else if (schema.type !== sharedType)
      return;
    for (const value of schema.enum) {
      if (values.includes(value))
        return;
      values.push(value);
    }
  }
  return {
    type: sharedType,
    enum: values
  };
}
function toJsonSchemaDocument(document, options) {
  const output = compileJsonSchema([document.representation], [["representation"]], document.references, options);
  return {
    dialect: output.dialect,
    schema: output.schemas[0],
    definitions: output.definitions
  };
}

// node_modules/effect/dist/internal/schema/toRepresentation.js
var defaultReferencePolicy = ({
  identifier
}) => identifier;
function annotationsField(annotations) {
  return annotations === undefined ? undefined : {
    annotations
  };
}
function toRepresentation(ast, options) {
  const {
    references,
    representations
  } = toRepresentations([ast], options);
  return {
    representation: representations[0],
    references
  };
}
function toRepresentations(asts, options) {
  const references = {};
  const usedReferences = new Set;
  const candidates = new Map;
  for (const ast of asts)
    visit(ast);
  const referencePolicy = options?.referencePolicy ?? defaultReferencePolicy;
  for (const variants of candidates.values()) {
    for (const candidate of variants) {
      const requestedReference = referencePolicy({
        ast: candidate.ast,
        occurrences: candidate.occurrences,
        identifier: candidate.identifier
      });
      if (requestedReference !== undefined) {
        const separator = requestedReference === candidate.identifier || !requestedReference.endsWith("_") ? "_" : "";
        candidate.reference = getReference(requestedReference, separator);
      } else if (candidate.isRecursive) {
        candidate.reference = getReference(`${candidate.ast._tag}_`, "");
      }
    }
  }
  const representations = map(asts, recur);
  return {
    representations,
    references
  };
  function getReference(prefix, separator) {
    let candidate = prefix;
    let suffix = 0;
    while (usedReferences.has(candidate)) {
      candidate = `${prefix}${separator}${++suffix}`;
    }
    usedReferences.add(candidate);
    return candidate;
  }
  function annotateReference(ast, candidate, reference) {
    const fallback = candidate.fallback;
    if (fallback !== undefined) {
      return resolveIdentifierFallback(ast) === fallback ? ast : annotate(ast, {
        [IDENTIFIER_FALLBACK_KEY]: fallback
      });
    }
    return reference === candidate.identifier ? ast : annotate(ast, {
      identifier: reference
    });
  }
  function getCandidate(input, encodingLength = input.encoding?.length ?? 0) {
    let ast = input;
    let content;
    while (ast.encoding !== undefined && encodingLength > 0) {
      const last = ast.encoding[encodingLength - 1];
      if (last.to.encoding === undefined && last.to._tag === "String") {
        const metadata = getContent(last.transformation.encode);
        if (metadata !== undefined) {
          content = {
            mediaType: metadata.mediaType,
            schema: metadata.preserveSchema ? getCandidate(ast, encodingLength - 1) : undefined
          };
        }
      }
      ast = last.to;
      encodingLength = ast.encoding?.length ?? 0;
    }
    const owner = getContextOwner(ast);
    let identifier = resolveIdentifier(ast);
    const fallback = identifier === undefined ? (ast !== input ? resolveIdentifier(input) : undefined) ?? resolveIdentifierFallback(ast) : undefined;
    if (fallback !== undefined)
      identifier = `${fallback}Encoded`;
    let variants = candidates.get(owner);
    if (variants === undefined) {
      variants = [];
      candidates.set(owner, variants);
    }
    let candidate = variants.find((candidate) => candidate.identifier === identifier && candidate.content?.mediaType === content?.mediaType && candidate.content?.schema === content?.schema);
    if (candidate === undefined) {
      candidate = {
        ast: owner,
        identifier,
        fallback,
        content,
        occurrences: 0
      };
      variants.push(candidate);
    }
    return candidate;
  }
  function visit(input) {
    visitCandidate(getCandidate(input));
    return input;
  }
  function visitCandidate(candidate) {
    const ast = candidate.ast;
    candidate.occurrences++;
    if (candidate.visiting) {
      candidate.isRecursive = true;
      return;
    }
    if (candidate.occurrences > 1)
      return;
    candidate.visiting = true;
    if (candidate.content?.schema !== undefined)
      visitCandidate(candidate.content.schema);
    visitChecks(ast.checks);
    switch (ast._tag) {
      default:
        if ("recur" in ast)
          ast.recur(visit);
        break;
      case "TemplateLiteral":
        ast.parts.forEach(visit);
        break;
      case "Suspend":
        visit(ast.thunk());
        break;
    }
    candidate.visiting = false;
  }
  function visitChecks(checks) {
    checks?.forEach((check) => {
      check.annotations?.representation?.schemas?.forEach((schema) => visit(toType(schema)));
      if (check._tag === "FilterGroup")
        visitChecks(check.checks);
    });
  }
  function recur(input) {
    return recurCandidate(getCandidate(input));
  }
  function recurCandidate(candidate) {
    const ast = candidate.ast;
    const reference = candidate.reference;
    if (reference !== undefined) {
      if (!candidate.emitted) {
        candidate.emitted = true;
        const annotated = candidate.identifier === undefined ? ast : annotateReference(ast, candidate, reference);
        const representation = on(annotated, candidate.content);
        assignProperty(references, reference, representation);
      }
      return {
        _tag: "Reference",
        $ref: reference
      };
    }
    return on(ast, candidate.content);
  }
  function on(ast, content) {
    const common = {
      checks: ast.checks?.map(fromCheck) ?? [],
      ...ast._tag === "Declaration" ? fromAnnotations(ast.annotations) : annotationsField(ast.annotations)
    };
    switch (ast._tag) {
      case "Declaration":
        return {
          _tag: ast._tag,
          typeParameters: ast.typeParameters.map(recur),
          ...common
        };
      default:
        return {
          _tag: ast._tag,
          ...content === undefined ? undefined : {
            content: {
              mediaType: content.mediaType,
              ...content.schema === undefined ? undefined : {
                schema: recurCandidate(content.schema)
              }
            }
          },
          ...common
        };
      case "Literal":
        return {
          _tag: ast._tag,
          literal: ast.literal,
          ...common
        };
      case "UniqueSymbol":
        return {
          _tag: ast._tag,
          symbol: ast.symbol,
          ...common
        };
      case "Enum":
        return {
          _tag: ast._tag,
          enums: ast.enums,
          ...common
        };
      case "TemplateLiteral":
        return {
          _tag: ast._tag,
          parts: ast.parts.map(recur),
          ...common
        };
      case "Arrays":
        return {
          _tag: ast._tag,
          elements: ast.elements.map((element) => {
            const projected = getLastEncoding(element);
            const annotations = projected.context?.annotations;
            return {
              isOptional: isOptional(projected),
              type: recur(element),
              ...annotationsField(annotations)
            };
          }),
          rest: ast.rest.map(recur),
          ...common
        };
      case "Objects":
        return {
          _tag: ast._tag,
          propertySignatures: ast.propertySignatures.map((property) => {
            const projected = getLastEncoding(property.type);
            const annotations = projected.context?.annotations;
            return {
              name: property.name,
              type: recur(property.type),
              isOptional: isOptional(projected),
              isMutable: isMutable(projected),
              ...annotationsField(annotations)
            };
          }),
          indexSignatures: ast.indexSignatures.map((index) => ({
            parameter: recur(index.parameter),
            type: recur(index.type)
          })),
          ...common
        };
      case "Union":
        return {
          _tag: ast._tag,
          types: ast.types.map(recur),
          ...ast.options === undefined ? {} : {
            options: ast.options
          },
          ...common
        };
      case "Suspend":
        return {
          _tag: ast._tag,
          ...common,
          checks: [],
          thunk: recur(ast.thunk())
        };
    }
  }
  function fromCheck(check) {
    return {
      ...check._tag === "Filter" ? {
        _tag: check._tag,
        aborted: check.aborted
      } : {
        _tag: check._tag,
        checks: map(check.checks, fromCheck)
      },
      ...fromAnnotations(check.annotations, true)
    };
  }
  function fromAnnotations(annotations, projectSchemas = false) {
    if (annotations === undefined)
      return;
    const {
      representation,
      ...ordinary
    } = annotations;
    const projected = projectSchemas && representation?.schemas !== undefined ? {
      ...representation,
      schemas: representation.schemas.map((schema) => recur(toType(schema)))
    } : representation;
    return {
      ...projected === undefined ? undefined : {
        representation: projected
      },
      ...Object.keys(ordinary).length === 0 ? undefined : {
        annotations: ordinary
      }
    };
  }
}

// node_modules/effect/dist/Schema.js
var TypeId8 = TypeId7;
function declareConstructor() {
  return (typeParameters, run, annotations) => {
    return make4(new Declaration(typeParameters.map(getAST), (typeParameters) => run(typeParameters.map((ast) => make4(ast))), annotations));
  };
}
function declare(is, annotations) {
  return declareConstructor()([], () => (input, ast, options) => is(input) ? succeed5(input) : fail5(new InvalidType(ast, input, options)), annotations);
}
var make4 = make3;
function isSchema(u) {
  return hasProperty(u, TypeId8) && u[TypeId8] === TypeId8;
}
var String4 = /* @__PURE__ */ make4(string2);
var Number4 = /* @__PURE__ */ make4(number2);
function makeStruct(ast, fields) {
  return make4(ast, {
    fields,
    mapFields(f, options) {
      const fields = f(this.fields);
      return makeStruct(struct(fields, options?.unsafePreserveChecks ? this.ast.checks : undefined), fields);
    }
  });
}
function Struct(fields) {
  return makeStruct(struct(fields, undefined), fields);
}
function instanceOf(constructor, annotations) {
  return declare((u) => u instanceof constructor, annotations);
}
function link() {
  return (encodeTo, transformation) => {
    return new Link(encodeTo.ast, makeTransformation(transformation));
  };
}
var makeFilter2 = makeFilter;
function isBase64(annotations) {
  const pattern = "^([0-9a-zA-Z+/]{4})*(([0-9a-zA-Z+/]{2}==)|([0-9a-zA-Z+/]{3}=))?$";
  const regExp = /^[0-9a-zA-Z+/]*={0,2}$/;
  return makeFilter2((s) => s.length % 4 === 0 && regExp.test(s), {
    expected: "a base64 encoded string",
    representation: {
      id: "effect/schema/isBase64",
      payload: null
    },
    toJsonSchema: () => ({
      pattern
    }),
    arbitraryConstraint: {
      patterns: [{
        source: pattern,
        flags: ""
      }]
    },
    toCode: () => ({
      runtime: "Schema.isBase64()"
    }),
    ...annotations
  });
}
function isInt(annotations) {
  return makeFilter2((n) => globalThis.Number.isSafeInteger(n), {
    expected: "an integer",
    representation: {
      id: "effect/schema/isInt",
      payload: null
    },
    toJsonSchema: () => ({
      type: "integer",
      minimum: globalThis.Number.MIN_SAFE_INTEGER,
      maximum: globalThis.Number.MAX_SAFE_INTEGER
    }),
    toCode: () => ({
      runtime: "Schema.isInt()"
    }),
    arbitraryConstraint: {
      number: "integer"
    },
    ...annotations
  });
}
var Int = /* @__PURE__ */ Number4.check(/* @__PURE__ */ isInt());
var RegExp3 = /* @__PURE__ */ instanceOf(globalThis.RegExp, {
  representation: {
    id: "effect/schema/RegExp",
    payload: null
  },
  toCode: () => ({
    runtime: `Schema.RegExp`,
    Type: `globalThis.RegExp`
  }),
  expected: "RegExp",
  toCodecJson: () => link()(Struct({
    source: String4,
    flags: String4
  }), transformEffect2({
    decode: (e, options) => try_2({
      try: () => new globalThis.RegExp(e.source, e.flags),
      catch: () => new InvalidValue({
        expected: "valid RegExp source and flags"
      }, e, options)
    }),
    encode: (regExp) => succeed5({
      source: regExp.source,
      flags: regExp.flags
    })
  }))
});
var URLString = /* @__PURE__ */ String4.annotate({
  expected: "a string that will be decoded as a URL"
});
var URL2 = /* @__PURE__ */ instanceOf(globalThis.URL, {
  representation: {
    id: "effect/schema/URL",
    payload: null
  },
  toCode: () => ({
    runtime: `Schema.URL`,
    Type: `globalThis.URL`
  }),
  expected: "URL",
  toCodecJson: () => link()(URLString, urlFromString)
});
var File = /* @__PURE__ */ instanceOf(globalThis.File, {
  representation: {
    id: "effect/schema/File",
    payload: null
  },
  toCode: () => ({
    runtime: `Schema.File`,
    Type: `globalThis.File`
  }),
  expected: "File",
  toCodecJson: () => link()(Struct({
    data: String4.check(isBase64()),
    type: String4,
    name: String4,
    lastModified: Int
  }), transformEffect2({
    decode: (e, options) => match(decode(e.data), {
      onFailure: () => fail5(new InvalidValue({
        expected: "a valid Base64 string"
      }, e.data, options)),
      onSuccess: (bytes) => {
        const buffer = new globalThis.Uint8Array(bytes);
        return succeed5(new globalThis.File([buffer], e.name, {
          type: e.type,
          lastModified: e.lastModified
        }));
      }
    }),
    encode: (file, options) => tryPromise2({
      try: async () => {
        const bytes = new globalThis.Uint8Array(await file.arrayBuffer());
        return {
          data: encode(bytes),
          type: file.type,
          name: file.name,
          lastModified: file.lastModified
        };
      },
      catch: () => new InvalidValue({
        expected: "a readable File"
      }, file, options)
    })
  }))
});
var URLSearchParams2 = /* @__PURE__ */ instanceOf(globalThis.URLSearchParams, {
  representation: {
    id: "effect/schema/URLSearchParams",
    payload: null
  },
  toCode: () => ({
    runtime: `Schema.URLSearchParams`,
    Type: `globalThis.URLSearchParams`
  }),
  expected: "URLSearchParams",
  toCodecJson: () => link()(String4.annotate({
    expected: "a query string that will be decoded as URLSearchParams"
  }), transform2({
    decode: (e) => new globalThis.URLSearchParams(e),
    encode: (params) => params.toString()
  }))
});
var Base64String = /* @__PURE__ */ String4.annotate({
  expected: "a base64 encoded string that will be decoded as Uint8Array",
  format: "byte",
  contentEncoding: "base64"
});
var Uint8Array2 = /* @__PURE__ */ instanceOf(globalThis.Uint8Array, {
  representation: {
    id: "effect/schema/Uint8Array",
    payload: null
  },
  toCode: () => ({
    runtime: `Schema.Uint8Array`,
    Type: `globalThis.Uint8Array`
  }),
  expected: "Uint8Array",
  toCodecJson: () => link()(Base64String, uint8ArrayFromBase64String)
});
var arbitraryMinimumDateTimestamp = -8640000000000000;
var arbitraryMaximumDateTimestamp = 8640000000000000;
var arbitraryMinimumZonedDateTimeTimestamp = arbitraryMinimumDateTimestamp + 14 * 60 * 60 * 1000;
var arbitraryMaximumZonedDateTimeTimestamp = arbitraryMaximumDateTimestamp - 14 * 60 * 60 * 1000;
var arbitraryMinimumTimeZoneOffset = -12 * 60 * 60 * 1000;
var arbitraryMaximumTimeZoneOffset = 14 * 60 * 60 * 1000;
function toJsonSchemaDocument2(schema, options) {
  const document = toRepresentation(toCodecJsonAST(schema.ast), options);
  return toJsonSchemaDocument(document, options);
}
// src/tool-schema.ts
function isRecord8(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function effectSchemaToJson(schema) {
  if (!isSchema(schema))
    return;
  const document = toJsonSchemaDocument2(schema, { onExcessProperty: "error" });
  if (Object.keys(document.definitions).length === 0)
    return document.schema;
  return { ...document.schema, $defs: document.definitions };
}
function standardSchemaToJson(schema) {
  if (!isRecord8(schema))
    return;
  const standard = schema["~standard"];
  if (!isRecord8(standard) || !isRecord8(standard.jsonSchema))
    return;
  const jsonSchema = standard.jsonSchema;
  if (typeof jsonSchema.input !== "function")
    return;
  const converted = jsonSchema.input({ target: "draft-2020-12" });
  return isRecord8(converted) ? converted : undefined;
}
function toJsonInputSchema(input) {
  if (!isRecord8(input))
    return effectSchemaToJson(input);
  if (isRecord8(input.properties))
    return input;
  return effectSchemaToJson(input) ?? standardSchemaToJson(input) ?? input;
}
function addLegacySubagentProperties(input, legacy) {
  const schema = toJsonInputSchema(input);
  if (!schema)
    return input;
  const properties = isRecord8(schema.properties) ? { ...schema.properties } : {};
  for (const [key, value] of Object.entries(legacy)) {
    if (!(key in properties))
      properties[key] = value;
  }
  const next = { ...schema, type: "object", properties };
  if (Array.isArray(schema.required)) {
    const required = schema.required.filter((key) => key !== "agent");
    if (required.length > 0)
      next.required = required;
    else
      delete next.required;
  }
  return next;
}

// src/index.ts
var TOOL_NAME = "call_omo_agent";
var GOAL_TOOLS = { create: "create_goal", get: "get_goal", update: "update_goal" };
var LEGACY_INPUT_PROPERTIES = {
  subagent_type: { type: "string", description: "Legacy alias for agent" },
  category: {
    type: "string",
    description: "Legacy category: quick, unspecified-low, unspecified-high, deep-low, deep-high, ultrabrain, visual-engineering, artistry, writing"
  },
  load_skills: {
    type: "array",
    items: { type: "string" },
    description: "Legacy skill list; every entry is prepended to the prompt as an instruction"
  },
  run_in_background: { type: "boolean", description: "Legacy flag; children always run in the background" },
  task_id: { type: "string", description: "Legacy alias for sessionID" }
};
var COMMANDS = [
  {
    name: "ulw-plan",
    description: "Run the ulw-plan workflow: explore first, then write one decision-complete plan before coding.",
    skill: "ulw-plan"
  },
  {
    name: "ulw-execute",
    description: "Run the ulw-execute workflow: execute a written .omo/plans plan with Boulder state and parallel workers.",
    skill: "ulw-execute"
  }
];
var GOAL_COMMAND = {
  name: "goal-state",
  description: "Show this session's goal, set one, or manage it: /goal-state <objective> | pause | resume | clear"
};
function text11(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
function parseModelRef(value) {
  const raw = text11(value);
  if (!raw)
    return;
  let rest = raw;
  let variant;
  const hash = rest.lastIndexOf("#");
  if (hash > 0) {
    variant = rest.slice(hash + 1) || undefined;
    rest = rest.slice(0, hash);
  }
  const slash = rest.indexOf("/");
  if (slash <= 0)
    return { providerID: "", id: rest, ...variant ? { variant } : {} };
  return { providerID: rest.slice(0, slash), id: rest.slice(slash + 1), ...variant ? { variant } : {} };
}
function fallbackChainFor(options, agent) {
  const raw = options.fallback_models;
  let list = raw;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const byAgent = raw;
    list = byAgent[agent] ?? byAgent["*"];
  }
  if (!Array.isArray(list))
    return [];
  return list.map(parseModelRef).filter((m) => Boolean(m));
}
function promptDirectivesFor(options, agentId) {
  let out = "";
  const agentSkills = options.agent_skills && typeof options.agent_skills === "object" ? options.agent_skills[agentId] : undefined;
  if (Array.isArray(agentSkills)) {
    out += `

<Allowed_Skills>Use only these skills unless the user explicitly asks for another: ` + (agentSkills.length ? agentSkills.map(String).join(", ") : "(none)") + "</Allowed_Skills>";
  }
  const agentMcps = options.agent_mcps && typeof options.agent_mcps === "object" ? options.agent_mcps[agentId] : undefined;
  if (Array.isArray(agentMcps)) {
    out += `

<Allowed_MCPs>Prefer only these MCP servers: ` + (agentMcps.length ? agentMcps.map(String).join(", ") : "(none)") + "</Allowed_MCPs>";
  }
  return out;
}
function optionsFilePath() {
  return resolve25(dirname17(fileURLToPath4(import.meta.url)), "..", "options.json");
}
function projectOptionsCandidates(directory) {
  return [
    resolve25(directory, ".opencode", "oh-my-opencode.jsonc"),
    resolve25(directory, ".opencode", "oh-my-opencode.json"),
    resolve25(directory, ".opencode", "oh-my-openagent.jsonc"),
    resolve25(directory, ".opencode", "oh-my-openagent.json")
  ];
}
function projectOptionsFilePath(directory) {
  if (!directory)
    return "";
  for (const file of projectOptionsCandidates(directory)) {
    if (existsSync26(file))
      return file;
  }
  return "";
}
function parseJsonc(text) {
  let out = "";
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === "\\") {
        out += text[i + 1] ?? "";
        i += 2;
        continue;
      }
      if (c === '"')
        inString = false;
      i += 1;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
      i += 1;
      continue;
    }
    if (c === "/" && text[i + 1] === "/") {
      i += 2;
      while (i < text.length && text[i] !== `
`)
        i += 1;
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/"))
        i += 1;
      i += 2;
      continue;
    }
    if (c === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j]))
        j += 1;
      if (text[j] === "}" || text[j] === "]") {
        i += 1;
        continue;
      }
    }
    out += c;
    i += 1;
  }
  return JSON.parse(out);
}
function readOptionsFile(file) {
  try {
    if (!file || !existsSync26(file))
      return {};
    const parsed = parseJsonc(readFileSync17(file, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      return parsed;
  } catch {}
  return {};
}
function loadOptions(configured, locationDirectory) {
  const fileOptions = readOptionsFile(optionsFilePath());
  const projectOptions = readOptionsFile(projectOptionsFilePath(locationDirectory));
  const inline = configured && typeof configured === "object" && !Array.isArray(configured) ? configured : {};
  return { ...fileOptions, ...projectOptions, ...inline };
}
function unwrapID(value) {
  const record = value;
  if (!record || typeof record !== "object")
    return;
  if (typeof record.id === "string")
    return record.id;
  const data = record.data;
  if (data && typeof data.id === "string")
    return data.id;
  return;
}
async function listedRoots(ctx) {
  try {
    const listed = await ctx.plugin.list();
    const data = listed?.data ?? listed;
    if (!Array.isArray(data))
      return [];
    return data.filter((entry) => entry?.id === "rune-omo" && entry?.source?.type === "local").map((entry) => entry.source.path).filter((path) => typeof path === "string").flatMap((path) => path.endsWith(".ts") || path.endsWith(".js") ? [dirname17(path), resolve25(dirname17(path), "..")] : [path]);
  } catch {
    return [];
  }
}
function commandPrompt(skill, argumentsText) {
  const args = argumentsText.trim();
  const head = `Load the \`${skill}\` skill with the skill tool and follow it exactly.`;
  return args ? `${head}

User arguments: ${args}` : head;
}
var index_default = {
  id: "rune-omo",
  async setup(ctx) {
    if (ctx.location?.directory)
      ensureProjectOmoDir(ctx.location.directory);
    const cleanups = [];
    const register = (registration) => {
      cleanups.push(() => registration.dispose());
      return registration;
    };
    const optionsNow = () => loadOptions(ctx.options, ctx.location?.directory);
    const categoriesOf = (options) => options.categories && typeof options.categories === "object" && !Array.isArray(options.categories) ? options.categories : undefined;
    const defaultConcurrencyOf = (options) => Number.isFinite(Number(options.default_concurrency)) ? Math.max(1, Number(options.default_concurrency)) : 4;
    const root = findPackageRoot(import.meta.url, await listedRoots(ctx));
    const agentAssets = root ? readAgents(root) : [];
    const builtinAgentIDs = ["general", "explore", "build", "plan", "compaction", "summary", "title"];
    const agentStateFor = (options) => {
      const disabled = disabledAgentIDs(options.disabled_agents);
      const bundledIds = options.agents === false ? [] : agentAssets.filter((agent) => !disabled.has(agent.id.toLowerCase())).map((agent) => agent.id);
      const removedBuiltins = root && disablesBuiltinAgents(options.builtin_agents) ? [...DISABLEABLE_BUILTINS] : [];
      const availableAgentIDs = root ? new Set([...builtinAgentIDs.filter((id) => !removedBuiltins.includes(id)), ...bundledIds]) : undefined;
      return { disabled, bundledIds, removedBuiltins, availableAgentIDs, omoAgentsActive: bundledIds.length > 0 };
    };
    if (root) {
      register(await ctx.agent.transform((editor) => {
        const options = optionsNow();
        const state = agentStateFor(options);
        const bundled = options.agents === false ? [] : selectAgents(agentAssets, state.disabled).map((agent) => {
          let system = agent.system;
          const override = resolve25(root, "prompts", agent.id + ".md");
          const append = resolve25(root, "prompts", agent.id + ".append.md");
          if (existsSync26(override))
            system = readFileSync17(override, "utf8");
          if (existsSync26(append))
            system = system + `

` + readFileSync17(append, "utf8");
          system += promptDirectivesFor(options, agent.id);
          return { ...agent, system };
        });
        for (const id of state.removedBuiltins)
          editor.remove(id);
        const bundledIDs = new Set(bundled.map((agent) => agent.id));
        for (const agent of bundled) {
          editor.update(agent.id, (current) => {
            current.description = agent.description;
            current.mode = agent.mode;
            current.system = agent.system;
            if (agent.color)
              current.color = agent.color;
            if (agent.permissions)
              current.permissions = agent.permissions.map((permission) => ({ ...permission }));
          });
        }
        if (bundled.some((agent) => agent.id === "sisyphus"))
          editor.default("sisyphus");
        const existing = typeof editor.list === "function" ? editor.list() : [];
        for (const currentAgent of existing) {
          if (bundledIDs.has(currentAgent.id))
            continue;
          const override = resolve25(root, "prompts", currentAgent.id + ".md");
          const append = resolve25(root, "prompts", currentAgent.id + ".append.md");
          const hasOverride = existsSync26(override);
          const hasAppend = existsSync26(append);
          const directives = promptDirectivesFor(options, currentAgent.id);
          if (!hasOverride && !hasAppend && !directives)
            continue;
          editor.update(currentAgent.id, (current) => {
            if (hasOverride)
              current.system = readFileSync17(override, "utf8");
            if (hasAppend)
              current.system = (current.system ?? "") + `

` + readFileSync17(append, "utf8");
            if (directives)
              current.system = (current.system ?? "") + directives;
          });
        }
      }));
      register(await ctx.skill.transform((editor) => {
        const options = optionsNow();
        const disabledSkills = new Set(Array.isArray(options.disabled_skills) ? options.disabled_skills.map((id) => String(id).toLowerCase()) : []);
        const skills = readSkills(root).filter((skill) => !disabledSkills.has(skill.id.toLowerCase()));
        for (const skill of skills) {
          const autoinvoke = options.autoinvoke_skills !== false;
          if (editor.get(skill.id)) {
            editor.update(skill.id, (current) => {
              current.name = skill.name;
              current.description = skill.description;
              current.path = skill.path;
              current.content = skill.content;
              current.autoinvoke = autoinvoke;
            });
          } else {
            editor.add({
              id: skill.id,
              name: skill.name,
              description: skill.description,
              path: skill.path,
              content: skill.content,
              autoinvoke
            });
          }
        }
      }));
    }
    const p2Session = {
      wait: (input) => ctx.session.wait(input),
      prompt: (input) => ctx.session.prompt(input),
      context: (input) => ctx.session.context(input),
      interrupt: (input) => ctx.session.interrupt(input),
      get: (input) => ctx.session.get(input),
      create: (input) => ctx.session.create(input),
      update: (input) => ctx.session.update(input),
      list: (input) => ctx.session.list(input)
    };
    const createChild = (input) => ctx.session.create(input);
    const sessionDirectory = async (sessionID) => {
      let directory = ctx.location.directory;
      try {
        const info = await ctx.session.get({ sessionID });
        const location = info?.location;
        if (typeof location?.directory === "string")
          directory = location.directory;
      } catch {}
      ensureProjectOmoDir(directory);
      return directory;
    };
    const backgroundContext = {
      session: p2Session,
      create: createChild,
      permission: ctx.permission,
      get categories() {
        return categoriesOf(optionsNow());
      },
      get defaultConcurrency() {
        return defaultConcurrencyOf(optionsNow());
      },
      get availableAgents() {
        return agentStateFor(optionsNow()).availableAgentIDs;
      }
    };
    register(await ctx.tool.transform((editor) => {
      editor.add(lookAtTool({
        session: p2Session,
        create: createChild,
        archive: async (sessionID) => {
          await ctx.session.update({ sessionID, archived: true });
        }
      }));
      editor.add(backgroundTaskTool(backgroundContext));
      editor.add(backgroundOutputTool(backgroundContext));
      editor.add(backgroundCancelTool(backgroundContext));
      editor.add(taskStatusTool(backgroundContext));
      editor.add(taskReplyTool(backgroundContext));
      editor.add(taskReportTool(backgroundContext));
      for (const tool of notepadTools({ directoryFor: sessionDirectory }))
        editor.add(tool);
      for (const tool of projectMemoryTools({ directoryFor: sessionDirectory }))
        editor.add(tool);
      for (const tool of projectDiagnosticsTools({ directoryFor: sessionDirectory }))
        editor.add(tool);
      for (const tool of checkpointTools({ directoryFor: sessionDirectory }))
        editor.add(tool);
      const options = optionsNow();
      const disabledMcps = new Set(Array.isArray(options.disabled_mcps) ? options.disabled_mcps.map((name) => String(name).toLowerCase()) : []);
      if (!disabledMcps.has("lsp")) {
        for (const tool of lspTools({ directoryFor: sessionDirectory }))
          editor.add(tool);
      }
    }));
    const contextBlocksFor = async (sessionID, messages) => {
      const directory = await sessionDirectory(sessionID);
      const blocks = [];
      const goals = readGoalFile(directory, sessionID);
      const goal = goalForSession(goals, sessionID);
      if (goal) {
        const block = formatGoalContext(goal, directory);
        if (block)
          blocks.push(block);
      }
      const state = readBoulderState(directory);
      if (state) {
        const boulder = formatBoulderContext(state, directory);
        if (boulder)
          blocks.push(boulder);
      }
      const memory = formatProjectMemory(directory);
      if (memory)
        blocks.push(memory);
      const rules = formatRulesContext(directory, messages);
      if (rules)
        blocks.push(rules);
      const agentState = agentStateFor(optionsNow());
      if (agentState.availableAgentIDs && !agentState.omoAgentsActive) {
        blocks.push("<Builtin_Agents_Mode>OMO bundled agents are not registered. Use built-in agents (general, explore, build, plan) instead of sisyphus, oracle, librarian, metis, momus, prometheus, atlas, hephaestus, sisyphus-junior, multimodal-looker. Treat references to those names in skills as general/explore.</Builtin_Agents_Mode>");
      }
      return blocks;
    };
    const estimateTokens = (messages) => {
      if (!Array.isArray(messages))
        return 0;
      try {
        return Math.ceil(JSON.stringify(messages).length / 4);
      } catch {
        return 0;
      }
    };
    register(await ctx.session.hook("context", async (event) => {
      const messages = event.messages;
      const blocks = await contextBlocksFor(event.sessionID, messages);
      for (const block of blocks)
        event.system.push({ type: "text", text: block });
      const currentOptions = optionsNow();
      const contextWindow = Number.isFinite(Number(currentOptions.context_window)) && Number(currentOptions.context_window) > 0 ? Number(currentOptions.context_window) : 200000;
      const tokens = estimateTokens(messages);
      const ratio = tokens / contextWindow;
      if (ratio >= 0.95) {
        event.system.push({
          type: "text",
          text: "<Context_Critical>Context usage is above 95%. Stop expanding scope, summarize what is done, and compact now.</Context_Critical>"
        });
      } else if (ratio >= 0.85) {
        event.system.push({
          type: "text",
          text: "<Context_Warning>Context usage is above 85%. Summarize progress and compact soon to avoid losing work.</Context_Warning>"
        });
      }
    }));
    register(await ctx.session.hook("compaction", async (event) => {
      const messages = event.messages;
      const blocks = await contextBlocksFor(event.sessionID, messages);
      for (const block of blocks)
        event.system.push({ type: "text", text: block });
    }));
    const fallbackIndex = new Map;
    register(await ctx.session.hook("prompt", (event) => {
      const id = text11(event.sessionID);
      if (id)
        fallbackIndex.delete(id);
    }));
    register(await ctx.session.hook("retry", (event) => {
      const decision = event.decision;
      if (!decision || decision.retry !== true)
        return;
      const id = text11(event.sessionID);
      if (id)
        fallbackIndex.set(id, (fallbackIndex.get(id) ?? 0) + 1);
    }));
    register(await ctx.session.hook("experimental.model.resolve", (event) => {
      const e = event;
      if (e.kind !== "primary")
        return;
      const id = text11(e.sessionID);
      if (!id)
        return;
      const attempt = fallbackIndex.get(id) ?? 0;
      if (attempt <= 0)
        return;
      const agent = text11(e.agent) ?? "";
      const chain = fallbackChainFor(optionsNow(), agent);
      if (chain.length === 0)
        return;
      const current = e.model ?? {};
      for (let i = Math.min(attempt - 1, chain.length - 1);i < chain.length; i += 1) {
        const candidate = chain[i];
        if (!candidate)
          continue;
        if (candidate.providerID && current.providerID && candidate.providerID !== current.providerID)
          continue;
        e.model = {
          providerID: candidate.providerID || current.providerID || "",
          id: candidate.id,
          ...candidate.variant ? { variant: candidate.variant } : {}
        };
        return;
      }
    }));
    const toolGuard = createToolGuard({ directoryFor: sessionDirectory });
    register(await ctx.tool.hook("execute.before", async (event) => {
      await toolGuard.before(event);
      if (event.tool !== "write")
        return;
      const input = event.input ?? {};
      const filePath = text11(input.filePath) ?? text11(input.path) ?? text11(input.file_path);
      if (filePath && isNotepadPath(filePath))
        throw new Error(notepadWriteError(filePath));
    }));
    register(await ctx.tool.transform((editor) => {
      editor.add({
        name: GOAL_TOOLS.create,
        description: "Register this session's goal: a persistent, single, recoverable statement of what must be delivered. " + "State only - it starts no work, edits no plan and runs no command. One session holds at most one open " + "goal; close it with update_goal before registering another. Re-injected into context on every turn.",
        input: {
          type: "object",
          properties: {
            objective: {
              type: "string",
              description: "What must be delivered, in detail: the plan, the concrete end state and how completion is judged"
            },
            plan_path: { type: "string", description: "Path to the work plan this goal executes, for example .omo/plans/x.md" },
            delivery_mode: {
              type: "string",
              enum: ["direct", "make-pr", "ship"],
              description: "How the result ships: direct (no commit), make-pr (pull request), ship (merge to done)"
            },
            verification: {
              type: "array",
              items: { type: "string" },
              description: "The checks that must pass before this goal counts as complete"
            }
          },
          required: ["objective"],
          additionalProperties: false
        },
        options: { codemode: true },
        execute: async (input, context) => {
          const sessionID = text11(context.sessionID);
          const directory = await sessionDirectory(sessionID ?? "");
          const file = readGoalFile(directory, sessionID);
          const result = createGoal(file, sessionID, input ?? {});
          if (!result.ok)
            return { content: "[ERROR] " + result.error };
          writeGoalFile(directory, file, sessionID);
          return {
            content: "Goal registered: " + result.goal.goal_id + " (session " + result.goal.session_id + `, status active).
` + JSON.stringify({
              goal_id: result.goal.goal_id,
              session_id: result.goal.session_id,
              status: result.goal.status,
              created_at: result.goal.created_at
            }, null, 2)
          };
        }
      });
      editor.add({
        name: GOAL_TOOLS.get,
        description: "Read the goal of this session, or every goal in the project when all=true. Returns the goal's objective, " + "plan, delivery mode, verification list and lifecycle status.",
        input: {
          type: "object",
          properties: {
            session_id: { type: "string", description: "Session to read; defaults to the calling session" },
            all: { type: "boolean", description: "Return every goal in the project, newest first" }
          },
          additionalProperties: false
        },
        options: { codemode: true },
        execute: async (input, context) => {
          const raw = input ?? {};
          const sessionID = text11(raw.session_id) ?? text11(context.sessionID);
          const directory = await sessionDirectory(sessionID ?? "");
          if (raw.all === true) {
            const file = readGoalFile(directory);
            const goals = listGoals(file);
            if (goals.length === 0)
              return { content: "No goals recorded in " + directory };
            return { content: JSON.stringify(goals, null, 2) };
          }
          const file = readGoalFile(directory, sessionID);
          const goal = goalForSession(file, sessionID);
          if (!goal)
            return { content: "No goal registered for session " + (sessionID ?? "(unknown)") };
          return { content: JSON.stringify(goal, null, 2) };
        }
      });
      editor.add({
        name: GOAL_TOOLS.update,
        description: "Move a goal through its lifecycle: active, blocked, partial, completed, cancelled. Use blocked or partial " + "when work stopped with gaps - those keep being re-injected so the shortfall stays visible.",
        input: {
          type: "object",
          properties: {
            goal_id: { type: "string", description: "Goal to update, as returned by create_goal or get_goal" },
            status: {
              type: "string",
              enum: ["active", "blocked", "partial", "paused", "completed", "cancelled"],
              description: "New lifecycle status"
            },
            reason: { type: "string", description: "Why the goal moved, for example the remaining gaps" }
          },
          required: ["goal_id", "status"],
          additionalProperties: false
        },
        options: { codemode: true },
        execute: async (input, context) => {
          const sessionID = text11(context.sessionID);
          const directory = await sessionDirectory(sessionID ?? "");
          const file = readGoalFile(directory, sessionID);
          const result = updateGoal(file, sessionID, input ?? {});
          if (!result.ok)
            return { content: "[ERROR] " + result.error };
          writeGoalFile(directory, file, sessionID);
          return { content: JSON.stringify(result.goal, null, 2) };
        }
      });
    }));
    register(await ctx.command.transform((editor) => {
      editor.add({
        name: GOAL_COMMAND.name,
        description: GOAL_COMMAND.description,
        execute: async ({ sessionID, prompt }) => {
          const argument = (prompt?.text ?? "").trim();
          const directory = await sessionDirectory(sessionID);
          const file = readGoalFile(directory, sessionID);
          const current = goalForSession(file, sessionID);
          if (!argument) {
            const block = current ? formatGoalContext(current, directory) : undefined;
            await ctx.session.prompt({
              sessionID,
              text: block ?? "No goal is registered for this session. Set one with /goal-state <objective>."
            });
            return;
          }
          const sub = argument.toLowerCase();
          if (sub === "pause" || sub === "resume" || sub === "clear") {
            if (!current) {
              await ctx.session.prompt({ sessionID, text: "No goal is registered for this session." });
              return;
            }
            if (sub === "clear") {
              deleteGoal(directory, sessionID);
              await ctx.session.prompt({ sessionID, text: "Goal cleared for this session." });
              return;
            }
            const nextStatus = sub === "pause" ? "paused" : "active";
            const updated = updateGoal(file, sessionID, { goal_id: current.goal_id, status: nextStatus });
            if (!updated.ok) {
              await ctx.session.prompt({ sessionID, text: "[ERROR] " + updated.error });
              return;
            }
            writeGoalFile(directory, file, sessionID);
            await ctx.session.prompt({
              sessionID,
              text: "Goal " + (sub === "pause" ? "paused" : "resumed") + ": " + updated.goal.goal_id + `

` + (formatGoalContext(updated.goal, directory) ?? "Goal is paused; it stays saved until you resume it.")
            });
            return;
          }
          const result = createGoal(file, sessionID, { objective: argument });
          if (!result.ok) {
            await ctx.session.prompt({
              sessionID,
              text: "[ERROR] " + result.error + (result.existing ? `
Current goal:
` + JSON.stringify(result.existing, null, 2) : "")
            });
            return;
          }
          writeGoalFile(directory, file, sessionID);
          await ctx.session.prompt({
            sessionID,
            text: "Goal registered: " + result.goal.goal_id + `

` + (formatGoalContext(result.goal, directory) ?? "")
          });
        }
      });
    }));
    register(await ctx.command.transform((editor) => {
      for (const command of COMMANDS) {
        editor.add({
          name: command.name,
          description: command.description,
          execute: async ({ sessionID, prompt }) => {
            await ctx.session.prompt({
              sessionID,
              text: commandPrompt(command.skill, prompt?.text ?? "")
            });
          }
        });
      }
    }));
    register(await ctx.tool.transform((editor) => {
      const native = editor.get("subagent");
      if (!native)
        return;
      const originalExecute = native.execute;
      editor.update("subagent", (tool) => {
        tool.input = addLegacySubagentProperties(tool.input, LEGACY_INPUT_PROPERTIES);
        tool.execute = (rawInput, toolContext) => {
          const options = optionsNow();
          const state = agentStateFor(options);
          return originalExecute(normalizeSubagentInput(rawInput, categoriesOf(options), state.availableAgentIDs).input, toolContext);
        };
      });
    }));
    register(await ctx.tool.hook("execute.before", (event) => {
      if (event.tool !== "subagent")
        return;
      const options = optionsNow();
      const { input, changed } = normalizeSubagentInput(event.input, categoriesOf(options), agentStateFor(options).availableAgentIDs);
      if (changed)
        event.input = input;
    }));
    register(await ctx.tool.transform((editor) => {
      editor.add({
        name: TOOL_NAME,
        description: "Legacy compatibility tool: start a child session for a named agent and send it a prompt. " + "Children always run in the background; when one goes idle its last reply is delivered to you as a " + "<background-result> message. Use agent or subagent_type for the agent id, or category for a legacy category.",
        input: {
          type: "object",
          properties: {
            agent: { type: "string", description: "Agent id to run, for example explore or librarian" },
            ...LEGACY_INPUT_PROPERTIES,
            prompt: { type: "string", description: "Full prompt for the child" },
            description: { type: "string", description: "Short label shown in the session title" }
          },
          required: ["prompt"],
          additionalProperties: false
        },
        options: { codemode: true },
        execute: async (input, context) => {
          const raw = input ?? {};
          const prompt = text11(raw.prompt);
          if (!prompt)
            return { content: "[ERROR] prompt is required" };
          const options = optionsNow();
          const normalized = normalizeSubagentInput(raw, categoriesOf(options), agentStateFor(options).availableAgentIDs);
          const agentID = text11(normalized.input.agent);
          const continueID = text11(normalized.input.sessionID);
          const title = text11(raw.description) ?? "call_omo_agent";
          const parentID = text11(context.sessionID);
          try {
            if (continueID) {
              await ctx.session.prompt({ sessionID: continueID, text: prompt });
              return { content: "Sent prompt to session " + continueID };
            }
            const child = await ctx.session.create({
              ...parentID ? { parentID } : {},
              title,
              ...agentID ? { agent: agentID } : {}
            });
            const childID = unwrapID(child);
            if (!childID)
              return { content: "[ERROR] session.create returned no id" };
            await ctx.session.prompt({ sessionID: childID, text: prompt });
            return {
              content: "Started child session " + childID + " (agent: " + (agentID ?? "inherited") + "). " + "It runs in the background; its last reply arrives as a <background-result> message."
            };
          } catch (error) {
            return { content: "[ERROR] " + (error instanceof Error ? error.message : String(error)) };
          }
        }
      });
    }));
    try {
      const watchPaths = [optionsFilePath()];
      const watchLocation = ctx.location?.directory;
      if (watchLocation)
        watchPaths.push(...projectOptionsCandidates(watchLocation));
      const snapshot = () => watchPaths.map((file) => {
        try {
          const info = statSync7(file);
          return `${file}:${info.mtimeMs}:${info.size}`;
        } catch {
          return `${file}:none`;
        }
      }).join("|");
      let lastSnapshot = snapshot();
      let reloading = false;
      const reloadRegistries = async () => {
        if (reloading)
          return;
        reloading = true;
        try {
          const registries = [ctx.agent, ctx.skill, ctx.tool];
          for (const registry of registries) {
            if (registry && typeof registry.reload === "function") {
              try {
                await registry.reload();
              } catch {}
            }
          }
        } finally {
          reloading = false;
        }
      };
      const timer = setInterval(() => {
        const next = snapshot();
        if (next === lastSnapshot)
          return;
        lastSnapshot = next;
        reloadRegistries();
      }, 500);
      if (typeof timer.unref === "function") {
        timer.unref();
      }
      cleanups.push(() => clearInterval(timer));
    } catch {}
    return async () => {
      for (const cleanup of cleanups.reverse()) {
        try {
          await cleanup();
        } catch {}
      }
    };
  }
};
export {
  index_default as default
};
