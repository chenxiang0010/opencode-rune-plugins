// 每个 bot 的工作区里放一份项目级 OpenCode 配置：隐藏所有 agent，连带隐藏 Bot 聊天里的 Agent 下拉列表。
// 普通项目不受影响，bot agent 在全局 agent 文件里仍然 hidden: true，所以不会出现在普通会话的下拉列表。

const AgentFile = require("./agentfile");
const Workspace = require("./workspace");

const S = {};

// 生成项目级配置对象：禁用其他 bot 和全局可见的非子 agent 主 agent，只把当前 bot 的 agent 设为可见。
S.configFor = function configFor(agentId, otherIds, listed) {
  const agents = {};
  function disable(id) {
    if (typeof id === "string" && id !== "" && id !== agentId) {
      agents[id] = { disabled: true };
    }
  }
  for (const id of Array.isArray(otherIds) ? otherIds : []) {
    disable(id);
  }
  for (const a of Array.isArray(listed) ? listed : []) {
    if (a == null || typeof a !== "object") continue;
    const id = typeof a.id === "string" ? a.id : typeof a.name === "string" ? a.name : "";
    if (id === "" || id === agentId) continue;
    if (a.mode === "subagent") continue;
    if (a.hidden === true) continue;
    disable(id);
  }
  // 当前 bot 也设为 hidden: true：这个工作区没有可选主 agent，Rune 就不会显示 Agent 下拉列表
  agents[agentId] = { hidden: true };
  return { $schema: "https://opencode.ai/config.json", agents };
};

// 写入 <directory>/.opencode/opencode.jsonc。已有可解析的 JSON 会保留其他字段；内容没变化时不重写，避免触发重载。
S.write = async function write(process, directory, agentId, otherIds, listed) {
  if (typeof directory !== "string" || directory.trim() === "" || typeof agentId !== "string" || agentId.trim() === "") {
    return "bad path";
  }
  let config = S.configFor(agentId, otherIds, listed);
  const dir = Workspace.join(directory, ".opencode");
  const file = Workspace.join(dir, "opencode.jsonc");
  let current = "";
  try {
    const [text, err] = await AgentFile.readTextFile(process, file);
    if (err == null) current = text;
  } catch (e) {
    current = "";
  }
  if (current.trim() !== "") {
    try {
      const previous = JSON.parse(current);
      if (previous != null && typeof previous === "object" && !Array.isArray(previous)) {
        const mergedAgents = Object.assign({}, previous.agents || {}, config.agents);
        config = Object.assign({}, previous, config, { agents: mergedAgents });
      }
    } catch (e) {
      return "existing config is not plain JSON";
    }
  }
  const content = JSON.stringify(config, null, 2) + "\n";
  if (current === content) {
    return undefined;
  }
  const made = await Workspace.ensure(process, dir);
  if (made != null) {
    return made;
  }
  return await Workspace.writeText(process, file, content);
};

module.exports = S;
