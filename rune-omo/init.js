// Agent 模型设置页 —— 给 Rune 补上「给任意 agent 指定模型」的界面
//
// Rune 自带的「角色」页只覆盖 general / explore / title 三个，且模型选择是平铺的。
// 这个插件列出全部 agent，按 Rune 的服务器列表（含 WSL）分开配置，
// 模型选择做成「提供商 → 模型」两级，跟 Rune 自带的样式一致。

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { probeWsl, probeWindows } = require("./envs");
const { applyAgentModel, applyAgentModels, readConfig, writeConfig, reloadConfig, psQuote, resolveProjectPaths, ensureProjectConfigLinks, envPath } = require("./config");
const { removePluginEntries } = require("./jsonc");
const omo = require("./omo");

const PAGE_ID = "agent-models";
// 右侧标签里的设置面板 id（跟设置页共用同一套页面）
const PANEL_ID = "settings";
const PLUGIN_ID = "rune-omo";
// 刚启动的服务器（尤其 WSL）读 /api/agent 和 /api/model 可能先返回 200 空列表，
// 过一会儿才有数据。拿到空列表时按这些间隔（秒）自动重读，避免把空结果当成最终状态。
const EMPTY_RETRY_DELAYS = [0.4, 0.8, 1.5, 3];
// 选「跟随会话」时写进配置的值（删掉 model 键）
const INHERIT = null;
// omo-compat 自带的 11 个 agent（id + 模式），设置页用来画逐个开关
const OMO_AGENTS = [
  { id: "atlas", mode: "primary" },
  { id: "explore", mode: "subagent" },
  { id: "hephaestus", mode: "primary" },
  { id: "librarian", mode: "subagent" },
  { id: "metis", mode: "subagent" },
  { id: "momus", mode: "subagent" },
  { id: "multimodal-looker", mode: "subagent" },
  { id: "oracle", mode: "subagent" },
  { id: "prometheus", mode: "primary" },
  { id: "sisyphus-junior", mode: "subagent" },
  { id: "sisyphus", mode: "primary" },
];
// OMO agent 预设：完整 / 日常 / 极简，一键切换启用哪些 agent
const OMO_PRESETS = [
  {
    id: "full",
    labelKey: "omo.presetFull",
    ids: OMO_AGENTS.map(function (a) { return a.id; }),
  },
  {
    id: "daily",
    labelKey: "omo.presetDaily",
    ids: ["sisyphus", "explore", "librarian", "oracle", "multimodal-looker", "metis", "momus"],
  },
  {
    id: "minimal",
    labelKey: "omo.presetMinimal",
    ids: ["sisyphus", "explore", "librarian", "oracle"],
  },
];
// 旧版 category 到 agent 的映射，设置页可以覆盖
const CATEGORY_IDS = [
  "visual-engineering",
  "artistry",
  "ultrabrain",
  "deep-low",
  "deep-high",
  "quick",
  "unspecified-low",
  "unspecified-high",
  "writing",
];
// OpenCode 自带的 agent（explore 在没装 omo 时也归到下面这组）
const BUILTIN_AGENTS = [
  { id: "general", name: "General", mode: "subagent" },
  { id: "build", name: "Build", mode: "primary" },
  { id: "compaction", name: "Compaction", mode: "primary" },
  { id: "plan", name: "Plan", mode: "primary" },
  { id: "summary", name: "Summary", mode: "primary" },
  { id: "title", name: "Title", mode: "primary" },
];

module.exports = plugin.defineWindow(function (ctx) {
  const proc = ctx.GetService("Process");
  const toast = ctx.GetService("Toast");
  const app = ctx.GetService("App");
  const servers = ctx.GetService("Servers");
  const server = ctx.GetService("Server");
  const popover = ctx.GetService("Popover");
  const layout = ctx.GetService("Layout");
  const dialog = ctx.GetService("Dialog");
  const i18n = ctx.GetService("I18n");
  const sessions = ctx.GetService("Sessions");
  const tabs = ctx.GetService("Tabs");
  const workspace = ctx.GetService("Workspace");
  const store = ctx.GetService("Store");

  // 每台服务器上次选的项目目录，存宿主库里，重启后还在
  const projectDirsValue = store.Value("projectDirs", {});

  // 取当前界面语言的文案。key 缺失时 I18n.T 会回退到 locales/en.json，再不行返回 key 本身
  function t(key, args) {
    return i18n.T(key, args);
  }

  // config.js / jsonc.js 返回的是文案 key，这里翻成当前语言；命令的 stderr 这类普通文本原样返回
  function errText(e) {
    if (!e) return "";
    return i18n.Has(e) ? i18n.T(e) : e;
  }

  // 统一的子进程调用
  function run(program, args, stdin) {
    return proc.RunAsync({
      program: program,
      args: args,
      stdin: stdin,
      timeout: 60,
      stderrFile: true,
    });
  }

  // 状态：render 读，动作改
  const state = {
    envs: [],        // [{key,label,kind,distro,configPath,writable,serverKey}]
    current: "",     // 当前环境 key
    scope: "global", // 当前视图的作用域：设置页固定 global，右侧面板固定 project
    projectDir: "",  // 当前项目作用域对应的项目目录
    projects: [],    // 当前服务器上已知的项目目录
    panelDir: "",    // 右侧面板跟随的会话项目目录
    agents: [],      // [{id,name,description,mode,hidden,model}]
    models: [],      // [{providerID,modelID,name,variants:[]}]
    loading: true,
    busy: false,
    message: "",
    error: "",
    picks: {},       // { [agentId]: {providerID, model, variant} | null }
    original: {},    // 加载时的原值快照
    disabled: {},    // { [agentId]: 是否禁用（Built In Agent 的 switch） }
    originalDisabled: {},
    configHasEntry: {}, // { [agentId]: opencode.jsonc 的 agents 里是否有这个条目 }
    dirty: false,
    omo: {
      installed: false,
      busy: false,
      options: { agents: true, builtin_agents: true, disabled_agents: [] },
      original: "",
      dirty: false,
    },
  };


  const signal = ctx.CreateSignal();
  function touch() { signal.Fire(); }

  function setMessage(text, isError) {
    state.message = text || "";
    state.error = isError ? text : "";
    touch();
  }

  // 当前选中的服务器环境
  function currentEnv() {
    return state.envs.find(function (e) { return e.key === state.current; }) || null;
  }

  // ---------- 作用域（全局 / 项目） ----------

  // 每台服务器上次选的项目目录（存在宿主库里，切服务器各自记住）
  function storedProjectDir(envKey) {
    const map = projectDirsValue.Get();
    if (!map || typeof map !== "object" || Array.isArray(map)) return "";
    return String(map[envKey] || "");
  }

  // 记住某台服务器当前选的项目目录
  function rememberProjectDir(envKey, dir) {
    if (!envKey) return;
    const map = projectDirsValue.Get();
    const next = map && typeof map === "object" && !Array.isArray(map) ? Object.assign({}, map) : {};
    if (dir) next[envKey] = dir;
    else delete next[envKey];
    projectDirsValue.Set(next);
  }

  // 作用域指纹：缓存和过期判断都要带上它
  function scopeKey() {
    return state.scope === "project" ? "project|" + state.projectDir : "global";
  }

  // 某台服务器在当前作用域下的缓存 key
  function cacheKeyOf(envKey) {
    return envKey + "|" + scopeKey();
  }

  // 项目级时请求服务端要带的目录（WSL 里要转成 Linux 路径）
  function requestDirectory(env) {
    if (!env || state.scope !== "project" || !state.projectDir) return "";
    return envPath(env, state.projectDir);
  }

  // 这台服务器上已知的项目目录：当前路由、会话列表、打开的标签页，再加上上次选的
  function knownProjects(env) {
    const out = [];
    function add(dir) {
      const d = String(dir || "");
      if (d && out.indexOf(d) < 0) out.push(d);
    }
    if (!env) return out;
    try {
      const route = app.Route ? app.Route() : null;
      if (route && route.directory && (!route.server || route.server === env.serverKey)) add(route.directory);
    } catch (e) {}
    try {
      const list = sessions.List ? sessions.List({ server: env.serverKey }) : [];
      for (const s of list || []) if (s && s.directory) add(s.directory);
    } catch (e) {}
    try {
      const list = tabs.List ? tabs.List() : [];
      for (const tb of list || []) if (tb && tb.directory && (!tb.server || tb.server === env.serverKey)) add(tb.directory);
    } catch (e) {}
    add(storedProjectDir(env.key));
    add(state.projectDir);
    out.sort(function (a, b) { return a.localeCompare(b); });
    return out;
  }

  // 切到项目作用域但还没选项目时自动挑一个：当前路由 > 已知项目列表第一个
  function ensureProjectDir(env) {
    if (state.projectDir || !env) return;
    let routeDir = "";
    try {
      const route = app.Route ? app.Route() : null;
      if (route && route.directory && (!route.server || route.server === env.serverKey)) routeDir = route.directory;
    } catch (e) {}
    const list = knownProjects(env);
    const picked = routeDir || list[0] || "";
    if (!picked) return;
    state.projectDir = picked;
    rememberProjectDir(env.key, picked);
  }

  // 项目路径解析结果缓存：同一项目不用每次都跑 PowerShell
  const projectPathCache = {};

  // 当前作用域下实际要读写的环境：项目级时把 configPath / optionsPath 换到项目目录
  async function scopedEnvFor(env) {
    if (!env) return env;
    if (state.scope !== "project" || !state.projectDir) return env;
    const key = env.key + "|" + state.projectDir;
    let paths = projectPathCache[key];
    if (!paths) {
      paths = await resolveProjectPaths(run, env, state.projectDir);
      projectPathCache[key] = paths;
    }
    // 项目级配置也放到全局目录，读写前先确保 .opencode 下的文件已经是指向全局的链接
    await ensureProjectConfigLinks(run, env, state.projectDir, [paths.configRel, paths.optionsRel]);
    return Object.assign({}, env, {
      configPath: paths.configPath,
      optionsPath: paths.optionsPath,
      projectDir: state.projectDir,
      scope: "project",
    });
  }

  // 视图想要的作用域；render 里只登记，转到微任务再切换，避免渲染过程中触发重绘
  let scopeWanted = null;
  let scopeScheduled = false;

  // 请求把当前视图切到指定作用域（设置页 global，面板 project）
  function requestScope(scope, projectDir) {
    const nextScope = scope === "project" ? "project" : "global";
    const dir = nextScope === "project" ? String(projectDir || "") : "";
    if (state.scope === nextScope && state.projectDir === dir) {
      scopeWanted = null;
      return;
    }
    scopeWanted = { scope: nextScope, dir: dir };
    if (scopeScheduled) return;
    scopeScheduled = true;
    task.defer(function () {
      scopeScheduled = false;
      const wanted = scopeWanted;
      scopeWanted = null;
      if (wanted) applyScope(wanted.scope, wanted.dir);
    });
  }

  // 真正切换作用域并重新读取当前服务器
  function applyScope(scope, projectDir) {
    if (state.scope === scope && state.projectDir === projectDir) return;
    state.scope = scope;
    state.projectDir = projectDir;
    if (scope === "project") {
      if (!state.projectDir) ensureProjectDir(currentEnv());
      if (state.projectDir) rememberProjectDir(state.current, state.projectDir);
    }
    state.projects = knownProjects(currentEnv());
    touch();
    if (state.current) loadEnv(state.current);
  }

  // 面板打开/选中时，服务器和项目跟着所在会话走，默认看这个项目的设置
  function focusPanel(props) {
    if (!props) return;
    state.panelDir = String(props.directory || "");
    let changed = false;
    let serverKey = "";
    try {
      const sess = props.sessionId && sessions.Get ? sessions.Get(props.sessionId) : null;
      if (sess && sess.serverId) serverKey = sess.serverId;
    } catch (e) {}
    if (serverKey && serverKey !== state.current && state.envs.some(function (e) { return e.key === serverKey; })) {
      state.current = serverKey;
      state.projectDir = storedProjectDir(serverKey);
      state.projects = knownProjects(currentEnv());
      changed = true;
    }
    if (props.directory) {
      if (state.scope !== "project") {
        // 面板固定看当前会话的项目，不改设置页记住的作用域
        state.scope = "project";
        changed = true;
      }
      if (state.projectDir !== props.directory) {
        state.projectDir = props.directory;
        rememberProjectDir(state.current, props.directory);
        changed = true;
      }
      state.projects = knownProjects(currentEnv());
    }
    if (changed) {
      touch();
      loadEnv(state.current);
    }
  }

  // 右侧标签的面板渲染：铺满整栏，固定显示当前会话项目的项目级设置
  function panelPage(view) {
    const dir = state.panelDir || storedProjectDir(state.current) || state.projectDir;
    requestScope("project", dir);
    return ui.col({ key: "omo-panel", w: "full", h: "full" }, [
      ui.col({ key: "omo-panel-scroll", w: "full", grow: 1, minH: 0, scrollY: true }, [
        ui.col({ key: "omo-panel-body", w: "full", pad: 12 }, [page(view)]),
      ]),
    ]);
  }

  // 把选项文件内容整理成固定形状，缺省值都算开启
  function normalizeOmoOptions(raw) {
    const o = raw && typeof raw === "object" ? raw : {};
    const disabled = Array.isArray(o.disabled_agents) ? o.disabled_agents.map(function (x) { return String(x).toLowerCase(); }) : [];
    const base = {
      agents: o.agents !== false,
      builtin_agents: o.builtin_agents !== false,
      disabled_agents: OMO_AGENTS.map(function (a) { return a.id; }).filter(function (id) {
        return disabled.indexOf(id) >= 0;
      }),
    };
    // 保留 options.json 里其它字段（例如 categories、prompt 相关配置），保存时不要丢掉
    const extra = {};
    for (const k of Object.keys(o)) {
      if (!(k in base)) extra[k] = o[k];
    }
    return Object.assign({}, base, extra);
  }

  // 比较两个选项对象是否一致（键顺序固定，直接序列化即可）
  function omoOptionsKey(o) {
    return JSON.stringify(normalizeOmoOptions(o));
  }

  // 判断 /api/agent 返回的是不是 omo 带来的 agent。
  // 未安装时要把它们藏起来；explore 是 OpenCode 自带的，只有描述被 omo 覆盖时才藏。
  function isOmoAgent(a) {
    const known = OMO_AGENTS.some(function (x) { return x.id === a.id; });
    if (!known) return false;
    const builtin = ["general", "explore", "title", "build", "plan"].indexOf(a.id) >= 0;
    if (!builtin) return true;
    return String(a.description || "").indexOf("OhMyOpenCode") >= 0;
  }

  // 下面那份通用 agent 列表里要排除的条目：装好后 OMO 的 agent 统一在上面那组里改
  function isOmoListedAgent(a) {
    if (state.omo.installed) {
      return OMO_AGENTS.some(function (x) { return x.id === a.id; });
    }
    return isOmoAgent(a);
  }

  // 窗口插件目录：优先用宿主数据目录推算，老宿主按渠道名兜底
  function hostPluginDir() {
    try {
      const pdd = app && app.PluginDataDir ? String(app.PluginDataDir() || "") : "";
      const m = /^(.*)[\\/]+plugin-data[\\/]+[^\\/]+[\\/]*$/i.exec(pdd);
      if (m && m[1]) return m[1].replace(/[\\/]+$/, "") + "\\plugins\\" + PLUGIN_ID;
    } catch (e) {}
    let channel = "";
    try { channel = String(app && app.Channel ? app.Channel : ""); } catch (e) {}
    const own = channel === "prod" ? "rune-opencode.stable" : channel === "beta" ? "rune-opencode.beta" : "rune-opencode";
    return "%APPDATA%\\" + own + "\\plugins\\" + PLUGIN_ID;
  }

  // 要复制到服务器的 .server/ 负载目录；用 PowerShell 确认存在
  async function payloadDir() {
    const base = hostPluginDir();
    const candidates = [];
    if (base.indexOf("%APPDATA%") === 0) {
      const tail = base.slice("%APPDATA%".length).replace(/^[\\/]+/, "");
      candidates.push("(Join-Path $env:APPDATA '" + tail.replace(/'/g, "''") + "\\.server')");
    } else {
      candidates.push("'" + base.replace(/'/g, "''") + "\\.server'");
    }
    // 稳定版 / 开发版互相兜底，避免渠道判断偏差
    candidates.push("(Join-Path $env:APPDATA 'rune-opencode.stable\\plugins\\" + PLUGIN_ID + "\\.server')");
    candidates.push("(Join-Path $env:APPDATA 'rune-opencode\\plugins\\" + PLUGIN_ID + "\\.server')");
    const script = "$ErrorActionPreference='SilentlyContinue'; @(" + candidates.join(", ") + ") | Where-Object { Test-Path -LiteralPath (Join-Path $_ 'package.json') } | Select-Object -First 1";
    const out = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script]);
    return (out.stdout || "").trim();
  }

  // ---------- 模型值的拆合 ----------

  // 配置里可能是 "provider/model#variant" 字符串，也可能是对象。
  // 对象有两种形状：
  //   配置文件  { providerID, model, variant }
  //   /api/agent { providerID, id, variant }   ← 字段名是 id，不是 model
  function parseModel(value) {
    if (!value) return null;
    if (typeof value === "string") {
      let rest = value;
      let variant = "";
      const hash = rest.lastIndexOf("#");
      if (hash > 0) {
        variant = rest.slice(hash + 1);
        rest = rest.slice(0, hash);
      }
      const slash = rest.indexOf("/");
      if (slash < 0) return { providerID: "", model: rest, variant: variant };
      return { providerID: rest.slice(0, slash), model: rest.slice(slash + 1), variant: variant };
    }
    if (typeof value === "object") {
      const mid = value.model || value.modelID || value.id || "";
      if (!mid && !value.providerID) return null;
      return {
        providerID: value.providerID || "",
        model: mid,
        // 兼容上游的 reasoning / reasoningEffort 写法，内部仍按 Rune 的 variant 处理
        variant: value.variant || value.reasoning || value.reasoningEffort || "",
      };
    }
    return null;
  }

  // 存进 state.picks 的紧凑串，方便比较是否改过
  function modelKey(m) {
    if (!m) return "";
    return (m.providerID || "") + "/" + (m.model || "") + (m.variant ? "#" + m.variant : "");
  }

  // ---------- 从服务器读 agent 和模型 ----------

  // 请求选项：全局作用域不带 directory，项目级时带上项目目录让服务端按 location 解析
  function requestOptions(serverKey, directory) {
    const o = { server: serverKey };
    if (directory) o.directory = directory;
    return o;
  }

  // 从 /api/agent 拿 agent 列表（带各自当前的 model）
  async function fetchAgents(serverKey, directory) {
    const res = await server.RequestAsync("GET", "/api/agent", undefined, requestOptions(serverKey, directory));
    if (!res.ok) return { ok: false, error: res.error || t("err.fetchAgentsHttp", { status: res.status }) };
    const list = Array.isArray(res.json) ? res.json : (res.json && res.json.data) || [];
    return { ok: true, agents: list };
  }

  // 从 /api/model 拿模型，按提供商分组
  async function fetchModels(serverKey, directory) {
    const res = await server.RequestAsync("GET", "/api/model", undefined, requestOptions(serverKey, directory));
    if (!res.ok) return { ok: false, error: res.error || t("err.fetchModelsHttp", { status: res.status }) };
    const list = Array.isArray(res.json) ? res.json : (res.json && res.json.data) || [];
    const out = [];
    for (const m of list) {
      if (!m || !m.providerID) continue;
      const variants = [];
      if (Array.isArray(m.variants)) {
        for (const v of m.variants) if (v && v.id) variants.push(v.id);
      }
      out.push({
        providerID: m.providerID,
        modelID: m.modelID || m.id,
        name: m.name || m.modelID || m.id,
        variants: variants,
      });
    }
    out.sort(function (a, b) { return a.name.localeCompare(b.name); });
    return { ok: true, models: out };
  }

  // 从 /api/config 里读出配置声明的 provider id。
  // 服务刚启动或 reload 后 /api/model 可能先只返回内置的 opencode 模型，配置里的 provider 还没加载完，
  // 这时不能把只有一部分的模型列表当成最终结果。
  async function fetchConfiguredProviderIds(serverKey, directory) {
    const res = await server.RequestAsync("GET", "/api/config", undefined, requestOptions(serverKey, directory));
    if (!res.ok) return [];
    const list = Array.isArray(res.json) ? res.json : (res.json && res.json.data) || [];
    const ids = [];
    for (const doc of list) {
      if (!doc || doc.type !== "document") continue;
      const info = doc.info || {};
      const maps = [
        info.provider && typeof info.provider === "object" ? info.provider : null,
        info.providers && typeof info.providers === "object" ? info.providers : null,
      ];
      for (const map of maps) {
        if (!map) continue;
        for (const id of Object.keys(map)) if (ids.indexOf(id) < 0) ids.push(id);
      }
    }
    return ids;
  }

  // 模型列表里是否还缺少配置里声明的 provider（说明模型目录只加载了一部分）
  function hasMissingModelProvider(modelsRes, providerIds) {
    if (!modelsRes || !modelsRes.ok || !providerIds || providerIds.length === 0) return false;
    const have = {};
    for (const m of modelsRes.models || []) have[m.providerID] = true;
    return providerIds.some(function (id) { return !have[id]; });
  }

  // 同时读 agent 和模型列表；任一列表为空（服务端刚启动）或模型列表缺少配置里的 provider
  // （reload 后 provider 还没加载完）就按间隔重读。
  // stale() 为 true（切了服务器或又发起了新读取）时立刻停下，避免旧请求拖慢或覆盖新服务器。
  async function fetchServerLists(serverKey, stale, directory) {
    async function readBoth() {
      const [agentsRes, modelsRes, providerIds] = await Promise.all([
        fetchAgents(serverKey, directory),
        fetchModels(serverKey, directory),
        fetchConfiguredProviderIds(serverKey, directory),
      ]);
      return { agentsRes, modelsRes, providerIds };
    }
    let result = await readBoth();
    for (let i = 0; i < EMPTY_RETRY_DELAYS.length; i++) {
      if (stale()) return result;
      const ok = result.agentsRes.ok && result.modelsRes.ok;
      const empty = result.agentsRes.agents.length === 0 || result.modelsRes.models.length === 0;
      const partial = hasMissingModelProvider(result.modelsRes, result.providerIds);
      if (!ok || (!empty && !partial)) return result;
      await task.wait(EMPTY_RETRY_DELAYS[i]);
      if (stale()) return result;
      result = await readBoth();
    }
    return { agentsRes: result.agentsRes, modelsRes: result.modelsRes, partial: hasMissingModelProvider(result.modelsRes, result.providerIds) };
  }

  // 把一条 agents.<id> 配置整理成 { model, disabled }；没写的字段保持 undefined，合并时继承低优先级的
  function normalizeAgentConfigEntry(entry) {
    if (entry && typeof entry === "object") {
      return {
        model: "model" in entry ? entry.model : undefined,
        disabled: "disabled" in entry || "disable" in entry ? (entry.disabled === true || entry.disable === true) : undefined,
      };
    }
    return { model: entry, disabled: undefined };
  }

  // 从 /api/config 拿「服务端解析好的配置」。
  // 它比我们自己读文件可靠：不需要 CLI 路径、不需要文件系统权限。
  // 注意 /api/config 返回的是顶层数组，不是 { data: [...] }。
  // 文档按优先级从低到高返回（全局 → 项目根 → .opencode），逐份合并，后者覆盖前者。
  // 每个 agent 的值是 { model: {providerID, model, variant} }，多包了一层 model。
  // 返回 { agents: { [id]: { model, disabled } } }，拿不到就 null；
  async function fetchConfig(serverKey, directory) {
    const res = await server.RequestAsync("GET", "/api/config", undefined, requestOptions(serverKey, directory));
    if (!res.ok) return null;
    const list = Array.isArray(res.json) ? res.json : (res.json && res.json.data) || [];

    const out = {};
    let any = false;
    for (const doc of list) {
      if (!doc || doc.type !== "document") continue;
      const info = doc.info || {};
      const agents = Object.assign(
        {},
        info.agent && typeof info.agent === "object" ? info.agent : {},
        info.agents && typeof info.agents === "object" ? info.agents : {}
      );
      for (const id of Object.keys(agents)) {
        const next = normalizeAgentConfigEntry(agents[id]);
        const prev = out[id] || {};
        out[id] = {
          model: next.model !== undefined ? next.model : prev.model,
          disabled: next.disabled !== undefined ? next.disabled : prev.disabled,
        };
        any = true;
      }
    }
    return any ? { agents: out } : null;
  }

  // ---------- 环境（服务器） ----------

  // 把 Rune 的服务器列表变成这个插件能用的环境列表。
  // 只有本机和 WSL 能直接读写配置文件；远程服务器只能读。
  async function discoverEnvs() {
    const list = servers.List() || [];

    const envs = [];
    let windowsInfo = null;

    for (const s of list) {
      // local 是本机；wsl:<distro> 是 wsl 插件贡献的
      if (s.key === "local" || s.isLocal) {
        if (!windowsInfo) {
          windowsInfo = await probeWindows(run, app);
        }
        const configPath = windowsInfo ? windowsInfo.configPath : "";
        const configDir = configPath ? configPath.replace(/[\\/][^\\/]*$/, "") : "";
        envs.push({
          key: s.key,
          // Rune 里 local 的名字是电脑名，这里统一叫「此电脑」更好认
          label: t("env.thisPc"),
          kind: "local",
          serverKey: s.key,
          configPath: configPath,
          configDir: configDir,
          pluginsDir: configDir ? configDir + "\\plugins" : "",
          cli: windowsInfo ? windowsInfo.cli : null,
          cliArgs: windowsInfo ? windowsInfo.cliArgs : [],
          writable: !!windowsInfo,
        });
        continue;
      }
      if (s.key.indexOf("wsl:") === 0) {
        const distro = s.key.slice(4);
        const info = await probeWsl(run, distro);
        const configPath = info ? info.configPath : "";
        const configDir = configPath ? configPath.replace(/[\\/][^\\/]*$/, "") : "";
        envs.push({
          key: s.key,
          label: s.name || distro,
          kind: "wsl",
          distro: distro,
          serverKey: s.key,
          configPath: configPath,
          configDir: configDir,
          pluginsDir: configDir ? configDir + "/plugins" : "",
          cli: info ? info.cli : null,
          cliArgs: [],
          writable: !!info,
        });
        continue;
      }
      // 其它（按地址加的远程服务器）：能读配置内容但写不了
      envs.push({
        key: s.key,
        label: s.name || s.key,
        kind: "remote",
        serverKey: s.key,
        configPath: "",
        configDir: "",
        pluginsDir: "",
        cli: null,
        cliArgs: [],
        writable: false,
      });
    }

    return envs;
  }

  // 服务器 key 的指纹。只有服务器增删才重扫，健康状态跳动不重扫——
  // 重扫要跑 PowerShell，健康检查每隔几秒就变一次，不筛的话会一直起进程。
  function envSignature() {
    return (servers.List() || []).map(function (s) { return s.key; }).sort().join("|");
  }

  let lastSignature = "";

  // 刷新环境列表。
  // 选择优先级：本页已经选过的 > 窗口当前服务器（设置里那一组页头切换的就是它）> 第一个。
  async function refresh() {
    state.busy = true;
    setMessage(t("msg.scanningServers"));

    lastSignature = envSignature();
    const envs = await discoverEnvs();
    state.envs = envs;

    function has(key) {
      return !!key && envs.some(function (e) { return e.key === key; });
    }

    const active = servers.Current();
    state.current = has(state.current)
      ? state.current
      : (has(active) ? active : (envs[0] ? envs[0].key : ""));

    // 当前服务器上次选的项目目录；项目作用域还没选时自动挑一个
    state.projectDir = storedProjectDir(state.current);
    state.projects = knownProjects(currentEnv());
    if (state.scope === "project") ensureProjectDir(currentEnv());

    state.busy = false;
    touch();

    if (!state.current) {
      state.loading = false;
      setMessage(t("msg.noServers"), true);
      return;
    }
    // 重新扫描时环境可能变了，清掉缓存并强制重读当前服务器
    clearEnvCache();
    await loadEnv(state.current, { force: true });
  }

  // ---------- 读某个环境 ----------

  // 读某个服务器上的 omo 安装状态和 options.json
  // 按服务器缓存上一次成功读到的数据，切回来时直接用，不再重复请求
  const envCache = {};
  // 每次 loadEnv 的序号，晚返回的旧请求看到序号变了就直接丢弃，避免覆盖新服务器
  let loadSeq = 0;

  // 读某台服务器上的 omo 安装状态和 options.json（只返回结果，不改 state）。
  // 项目级时把全局 options.json 和项目选项合并，项目覆盖全局。
  async function fetchOmoState(env, scoped) {
    const out = { installed: false, options: normalizeOmoOptions(null) };
    if (env && env.writable) {
      out.installed = await omo.checkInstalled(run, env);
      if (out.installed) {
        const use = scoped || env;
        if (use !== env) {
          const g = await omo.readOptions(run, env);
          const p = await omo.readOptions(run, use);
          out.options = normalizeOmoOptions(Object.assign({}, g.ok ? g.options : null, p.ok ? p.options : null));
        } else {
          const r = await omo.readOptions(run, use);
          if (r.ok) out.options = normalizeOmoOptions(r.options);
        }
      }
    }
    return out;
  }

  // 深拷贝一份普通对象，缓存快照和当前状态互不影响
  function cloneJson(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }

  // 把当前状态打包成缓存快照
  function snapshotEnv() {
    return cloneJson({
      agents: state.agents,
      models: state.models,
      picks: state.picks,
      original: state.original,
      disabled: state.disabled,
      originalDisabled: state.originalDisabled,
      omo: {
        installed: state.omo.installed,
        options: state.omo.options,
        original: state.omo.original,
      },
    });
  }

  // 把缓存快照套回 state（用拷贝，避免后续编辑改到缓存本体）
  function applySnapshot(s) {
    const copy = cloneJson(s);
    state.agents = copy.agents;
    state.models = copy.models;
    state.picks = copy.picks;
    state.original = copy.original;
    state.disabled = copy.disabled || {};
    state.originalDisabled = copy.originalDisabled || {};
    state.omo.installed = !!copy.omo.installed;
    state.omo.options = normalizeOmoOptions(copy.omo.options);
    state.omo.original = copy.omo.original || omoOptionsKey(state.omo.options);
    state.omo.dirty = false;
    state.omo.busy = false;
    state.loading = false;
    state.dirty = false;
    setMessage(t("msg.loaded", { agents: state.agents.length, models: state.models.length }));
  }

  // 清掉所有服务器的缓存（重新扫描、安装、卸载、重载、保存后用）
  function clearEnvCache() {
    for (const k of Object.keys(envCache)) delete envCache[k];
    for (const k of Object.keys(projectPathCache)) delete projectPathCache[k];
  }

  // 清掉某台服务器的缓存（全局和项目作用域的都要清）
  function invalidateEnvCache(envKey) {
    for (const k of Object.keys(envCache)) if (k.indexOf(envKey + "|") === 0) delete envCache[k];
    for (const k of Object.keys(projectPathCache)) if (k.indexOf(envKey + "|") === 0) delete projectPathCache[k];
  }

  // 读取某台服务器的 agent / 模型 / 配置；opts.force = true 时跳过缓存强制重读
  async function loadEnv(envKey, opts) {
    const env = state.envs.find(function (e) { return e.key === envKey; });
    if (!env) return;

    // 项目作用域但还没选项目：清空列表，提示先选项目
    if (state.scope === "project" && !state.projectDir) {
      state.loading = false;
      state.busy = false;
      state.agents = [];
      state.models = [];
      state.picks = {};
      state.original = {};
      state.disabled = {};
      state.originalDisabled = {};
      state.configHasEntry = {};
      state.dirty = false;
      state.omo.installed = false;
      state.omo.options = normalizeOmoOptions(null);
      state.omo.original = omoOptionsKey(state.omo.options);
      state.omo.dirty = false;
      setMessage(t("scope.needProject"), true);
      return;
    }

    const cacheKey = cacheKeyOf(envKey);
    const seq = ++loadSeq;
    const force = !!(opts && opts.force);
    // 这次读取是否已经过期（切到了别的服务器、作用域/项目变了，或又发起了新的读取）
    function stale() { return seq !== loadSeq || state.current !== envKey || cacheKeyOf(envKey) !== cacheKey; }

    // 同一台服务器同一作用域已经读过就直接用缓存，不再打接口和 PowerShell；
    // 模型列表为空的缓存是服务端没准备好时留下的，不复用，重新读
    if (!force && envCache[cacheKey] && envCache[cacheKey].models.length > 0) {
      applySnapshot(envCache[cacheKey]);
      return;
    }

    state.loading = true;
    state.agents = [];
    state.models = [];
    state.picks = {};
    state.original = {};
    state.disabled = {};
    state.originalDisabled = {};
    state.dirty = false;
    state.omo.busy = true;
    state.omo.installed = false;
    state.omo.options = normalizeOmoOptions(null);
    state.omo.original = omoOptionsKey(state.omo.options);
    state.omo.dirty = false;
    setMessage(t("msg.loading"));

    // 项目级时算出项目里的配置文件 / OMO 选项文件位置，请求也带上项目目录
    const scoped = await scopedEnvFor(env);
    if (stale()) return;
    const directory = requestDirectory(env);

    // agent 和模型都从这台服务器的 API 拿；服务端刚启动时先返回空列表，会自动重读几次
    const { agentsRes, modelsRes, partial } = await fetchServerLists(env.serverKey, stale, directory);
    if (stale()) return;

    if (!agentsRes.ok) {
      state.loading = false;
      state.omo.busy = false;
      setMessage(agentsRes.error, true);
      return;
    }
    if (!modelsRes.ok) {
      state.loading = false;
      state.omo.busy = false;
      setMessage(modelsRes.error, true);
      return;
    }

    const omoState = await fetchOmoState(env, scoped);
    if (stale()) return;
    state.omo.installed = omoState.installed;
    state.omo.options = omoState.options;
    state.omo.original = omoOptionsKey(omoState.options);
    state.omo.dirty = false;

    // 模型值的来源，优先级从高到低：
    //   1. /api/config 里解析好的 agents.<id>.model —— 不依赖 CLI 和文件权限，最可靠
    //   2. 自己读配置文件（上面那条失败时的退路）
    //   3. /api/agent 里每个 agent 自带的 model —— 服务端算出的生效值
    // 三者都拿不到才算「与会话相同」。
    let fromConfig = null;
    let fromFile = {};

    const cfg = await fetchConfig(env.serverKey, directory);
    if (stale()) return;
    if (cfg) {
      fromConfig = cfg.agents;
    }

    if (!fromConfig && env.writable && scoped.configPath) {
      const read = await readConfig(run, scoped);
      if (stale()) return;
      if (read.ok) fromFile = readModels(read.text);
    }

    const agents = [];
    const disabledInit = {};
    for (const a of agentsRes.agents) {
      if (!a || !a.id) continue;
      // 没装 rune-omo 时隐藏 omo 自带的 agent（旧 git 插件残留的也一起藏掉）
      if (!state.omo.installed && isOmoAgent(a)) continue;
      const cfgEntry = fromConfig ? fromConfig[a.id] : null;
      const parsed =
        parseModel(cfgEntry && cfgEntry.model) ||
        parseModel(fromFile[a.id]) ||
        parseModel(a.model);
      // 上面关闭「保留自带 build/plan」时，OMO 会把 build/plan 从服务端移除，这里也按关闭处理
      const removedByOmo = state.omo.installed && !state.omo.options.builtin_agents && (a.id === "build" || a.id === "plan");
      disabledInit[a.id] = !!(cfgEntry && cfgEntry.disabled) || a.disabled === true || removedByOmo;
      agents.push({
        id: a.id,
        name: a.name || a.id,
        description: a.description || "",
        mode: a.mode || "",
        hidden: !!a.hidden,
        model: parsed,
      });
    }
    const have = {};
    for (const a of agents) have[a.id] = true;

    // 装好 omo 后，被 options 禁用的 agent 不会出现在 /api/agent 里，
    // 这里补一行占位，让上面那组 OMO 行仍能改模型和思考档位。
    if (state.omo.installed) {
      for (const oa of OMO_AGENTS) {
        if (have[oa.id]) continue;
        const cfgEntry = fromConfig ? fromConfig[oa.id] : null;
        const parsed = parseModel((cfgEntry && cfgEntry.model) || fromFile[oa.id]) || null;
        disabledInit[oa.id] = !!(cfgEntry && cfgEntry.disabled);
        agents.push({
          id: oa.id,
          name: oa.id,
          description: "",
          mode: oa.mode,
          hidden: false,
          model: parsed,
        });
        have[oa.id] = true;
      }
    }

    // 内置 agent 补占位：被禁用的内置 agent 不会出现在 /api/agent 里，但开关还要能重新打开
    const builtinDefs = BUILTIN_AGENTS.slice();
    if (!state.omo.installed) builtinDefs.push({ id: "explore", name: "Explore", mode: "subagent" });
    for (const b of builtinDefs) {
      if (have[b.id]) continue;
      const cfgEntry = fromConfig ? fromConfig[b.id] : null;
      const parsed = parseModel(cfgEntry && cfgEntry.model) || parseModel(fromFile[b.id]) || null;
      // 占位的 build/plan 同样跟随 OMO 的「保留自带 build/plan」开关
      const removedByOmo = state.omo.installed && !state.omo.options.builtin_agents && (b.id === "build" || b.id === "plan");
      disabledInit[b.id] = !!(cfgEntry && cfgEntry.disabled) || removedByOmo;
      agents.push({
        id: b.id,
        name: b.name || b.id,
        description: "",
        mode: b.mode || "",
        hidden: false,
        model: parsed,
      });
      have[b.id] = true;
    }

    agents.sort(function (x, y) {
      // 子智能体排前面，主智能体后面
      const mx = x.mode === "subagent" ? 0 : 1;
      const my = y.mode === "subagent" ? 0 : 1;
      if (mx !== my) return mx - my;
      return x.id.localeCompare(y.id);
    });

    const picks = {};
    const original = {};
    const disabled = {};
    const originalDisabled = {};
    const configHasEntry = {};
    if (fromConfig) for (const id of Object.keys(fromConfig)) configHasEntry[id] = true;
    if (fromFile) for (const id of Object.keys(fromFile)) configHasEntry[id] = true;
    for (const a of agents) {
      picks[a.id] = a.model;
      original[a.id] = modelKey(a.model);
      const d = !!disabledInit[a.id];
      disabled[a.id] = d;
      originalDisabled[a.id] = d;
    }
    // OMO agent 的 config disabled 应跟 OMO 选项一致；旧状态不一致时标成待保存，下次保存顺手修正
    if (state.omo.installed) {
      for (const oa of OMO_AGENTS) {
        if (oa.id === "explore" || !(oa.id in originalDisabled)) continue;
        disabled[oa.id] = configHasEntry[oa.id] ? !isOmoAgentEnabled(oa.id) : false;
      }
    }

    state.agents = agents;
    state.models = modelsRes.models;
    state.picks = picks;
    state.original = original;
    state.disabled = disabled;
    state.originalDisabled = originalDisabled;
    state.configHasEntry = configHasEntry;
    state.loading = false;
    state.omo.busy = false;
    state.dirty = false;
    // 模型或 agent 列表仍是空的（服务端还没准备好）就先不缓存，下次切回会重新读
    // 模型列表还缺 provider（重试完仍没加载完）时先不缓存，下次切回来重新读
    if (modelsRes.models.length > 0 && agents.length > 0 && !partial) {
      envCache[cacheKey] = snapshotEnv();
    }
    setMessage(t("msg.loaded", { agents: agents.length, models: modelsRes.models.length }));
  }

  // 从配置文本里粗略抓出 agents.<id>.model（对象或字符串两种写法）
  // 用正则而不是完整解析：只要够用，而且绝不改动文件
  function readModels(text) {
    const out = {};
    const at = text.indexOf('"agents"');
    if (at < 0) return out;
    // 从 agents 的 { 开始，逐层找每个 agent 的 model
    const open = text.indexOf("{", at);
    if (open < 0) return out;

    // 扫出每个 <id>: { ... } 的范围
    let i = open + 1;
    const end = text.length;
    while (i < end) {
      // 跳过空白和逗号
      while (i < end && /[\s,]/.test(text[i])) i++;
      if (i >= end || text[i] === "}") break;
      if (text[i] !== '"') break;
      // 键名
      const keyEnd = text.indexOf('"', i + 1);
      if (keyEnd < 0) break;
      const id = text.slice(i + 1, keyEnd);
      i = keyEnd + 1;
      while (i < end && /\s/.test(text[i])) i++;
      if (text[i] !== ":") break;
      i++;
      while (i < end && /\s/.test(text[i])) i++;
      if (text[i] !== "{") { i++; continue; }

      // 找这个对象的结尾（简易配平，跳过字符串）
      const objStart = i;
      let depth = 0;
      let j = i;
      while (j < end) {
        const c = text[j];
        if (c === '"') {
          j++;
          while (j < end) {
            if (text[j] === "\\") { j += 2; continue; }
            if (text[j] === '"') { j++; break; }
            j++;
          }
          continue;
        }
        if (c === "{") depth++;
        else if (c === "}") {
          depth--;
          if (depth === 0) { j++; break; }
        }
        j++;
      }
      const body = text.slice(objStart, j);
      const m = /"model"\s*:\s*(\{[^}]*\}|"[^"]*")/.exec(body);
      if (m) {
        const raw = m[1];
        if (raw[0] === "{") {
          const pid = /"providerID"\s*:\s*"([^"]*)"/.exec(raw);
          const mid = /"model"\s*:\s*"([^"]*)"/.exec(raw);
          const v = /"(?:variant|reasoning|reasoningEffort)"\s*:\s*"([^"]*)"/.exec(raw);
          if (pid && mid) out[id] = { providerID: pid[1], model: mid[1], variant: v ? v[1] : "" };
        } else {
          out[id] = raw.slice(1, -1);
        }
      }
      i = j;
    }
    return out;
  }

  // ---------- 交互 ----------

  function pickEnv(key) {
    if (state.current === key) return;
    state.current = key;
    state.projectDir = storedProjectDir(key);
    state.projects = knownProjects(currentEnv());
    if (state.scope === "project") ensureProjectDir(currentEnv());
    touch();
    loadEnv(key);
  }

  // 选模型：value 是 "providerID/modelID"
  function pickModel(agentId, value) {
    if (!value) {
      state.picks[agentId] = null;
    } else {
      const slash = value.indexOf("/");
      const prev = state.picks[agentId];
      state.picks[agentId] = {
        providerID: value.slice(0, slash),
        model: value.slice(slash + 1),
        // 换了模型就丢掉旧档位，除非新模型也有同名档位
        variant: "",
      };
    }
    recomputeDirty();
    touch();
  }

  // 选档位
  function pickVariant(agentId, variant) {
    const cur = state.picks[agentId];
    if (!cur) return;
    state.picks[agentId] = { providerID: cur.providerID, model: cur.model, variant: variant || "" };
    recomputeDirty();
    touch();
  }

  // 改一个 omo 总开关（agents / builtin_agents）
  function setOmoOption(key, value) {
    if (key === "agents" || key === "builtin_agents") state.omo.options[key] = value === true;
    // 打开「启用全部 OMO agent」时清掉逐个禁用列表，保证 11 个全部启用
    if (key === "agents" && value === true) state.omo.options.disabled_agents = [];
    // 「保留自带 build/plan」是 build/plan 的总开关：关掉时下面两行也同步关闭，打开时同步打开
    if (key === "builtin_agents" && state.omo.installed) {
      const off = value !== true;
      for (const id of ["build", "plan"]) {
        if (state.agents.some(function (a) { return a.id === id; })) state.disabled[id] = off;
      }
    }
    state.omo.dirty = omoOptionsKey(state.omo.options) !== state.omo.original;
    recomputeDirty();
    touch();
  }

  // 某个 MCP 是否被禁用（options.json 的 disabled_mcps 数组，名字大小写不敏感）
  function isMcpDisabled(name) {
    const list = state.omo.options.disabled_mcps;
    return Array.isArray(list) && list.some(function (x) { return String(x).toLowerCase() === name; });
  }

  // 开/关某个 MCP：写进 options.json 的 disabled_mcps，保存时随选项一起写回
  function setMcpEnabled(name, enabled) {
    const cur = Array.isArray(state.omo.options.disabled_mcps) ? state.omo.options.disabled_mcps.slice() : [];
    const rest = cur.filter(function (x) { return String(x).toLowerCase() !== name; });
    if (!enabled) rest.push(name);
    if (rest.length > 0) state.omo.options.disabled_mcps = rest;
    else delete state.omo.options.disabled_mcps;
    state.omo.dirty = omoOptionsKey(state.omo.options) !== state.omo.original;
    recomputeDirty();
    touch();
  }

  // 读取某个 category 当前映射到的 agent（空串表示用内置默认）
  function categoryAgentValue(cat) {
    const cats = state.omo.options.categories;
    if (!cats || typeof cats !== "object" || Array.isArray(cats)) return "";
    const v = cats[cat];
    if (typeof v === "string") return v;
    if (v && typeof v === "object" && typeof v.agent === "string") return v.agent;
    return "";
  }

  // 修改某个 category 的 agent 映射
  function setCategoryAgent(cat, agent) {
    const cur = state.omo.options.categories && typeof state.omo.options.categories === "object" && !Array.isArray(state.omo.options.categories)
      ? Object.assign({}, state.omo.options.categories)
      : {};
    if (agent) cur[cat] = agent;
    else delete cur[cat];
    state.omo.options.categories = cur;
    state.omo.dirty = omoOptionsKey(state.omo.options) !== state.omo.original;
    recomputeDirty();
    touch();
  }

  // 当前启用的 OMO agent 列表是否正好等于某个预设
  function isPresetActive(preset) {
    const o = state.omo.options;
    if (!o.agents) return false;
    const disabled = o.disabled_agents;
    return OMO_AGENTS.every(function (a) {
      const enabled = disabled.indexOf(a.id) < 0;
      return enabled === (preset.ids.indexOf(a.id) >= 0);
    });
  }

  // 应用一个 OMO agent 预设：清空逐个禁用列表，只关掉预设之外的 agent
  function applyOmoPreset(preset) {
    state.omo.options.agents = true;
    state.omo.options.disabled_agents = OMO_AGENTS.map(function (a) { return a.id; }).filter(function (id) {
      return preset.ids.indexOf(id) < 0;
    });
    state.omo.dirty = omoOptionsKey(state.omo.options) !== state.omo.original;
    recomputeDirty();
    touch();
  }

  // 逐个开关某个 omo agent（checked = 启用）
  function toggleOmoAgent(id, enabled) {
    const disabled = state.omo.options.disabled_agents.slice();
    const at = disabled.indexOf(id);
    if (enabled && at >= 0) disabled.splice(at, 1);
    if (!enabled && at < 0) disabled.push(id);
    state.omo.options.disabled_agents = OMO_AGENTS.map(function (a) { return a.id; }).filter(function (x) {
      return disabled.indexOf(x) >= 0;
    });
    state.omo.dirty = omoOptionsKey(state.omo.options) !== state.omo.original;
    recomputeDirty();
    touch();
  }

  // 开关某个内置 agent（checked = 启用，关掉时写 disabled: true）
  function toggleBuiltinAgent(id, enabled) {
    // 在下面单独打开 build/plan 时，如果上面总开关是关的，也把总开关一起打开
    if (enabled && (id === "build" || id === "plan") && state.omo.installed && state.omo.options.builtin_agents === false) {
      state.omo.options.builtin_agents = true;
      state.omo.dirty = omoOptionsKey(state.omo.options) !== state.omo.original;
    }
    state.disabled[id] = !enabled;
    recomputeDirty();
    touch();
  }

  // 某个 OMO agent 当前是否启用（受总开关和逐个禁用列表控制）
  function isOmoAgentEnabled(id) {
    const o = state.omo.options;
    if (o.agents === false) return false;
    const list = Array.isArray(o.disabled_agents) ? o.disabled_agents : [];
    return list.indexOf(id) < 0;
  }

  // 这个 id 是不是需要跟随 OMO 开关写 config disabled 的 agent（explore 是内置，不动）
  function isManagedOmoAgent(id) {
    if (!state.omo.installed || id === "explore") return false;
    return OMO_AGENTS.some(function (oa) { return oa.id === id; });
  }

  function recomputeDirty() {
    let dirty = false;
    for (const a of state.agents) {
      const modelDiff = modelKey(state.picks[a.id]) !== state.original[a.id];
      const disabledDiff = !!state.disabled[a.id] !== !!state.originalDisabled[a.id];
      if (modelDiff || disabledDiff) { dirty = true; break; }
    }
    state.dirty = dirty || state.omo.dirty;
  }

  // 保存：只写真正改过的 agent 和 omo 选项
  async function saveAll() {
    if (state.busy) return;
    const env = state.envs.find(function (e) { return e.key === state.current; });
    if (!env) return;
    if (!env.writable) {
      setMessage(t("msg.readOnlyServer"), true);
      return;
    }
    if (state.scope === "project" && !state.projectDir) {
      setMessage(t("scope.needProject"), true);
      return;
    }

    state.busy = true;
    setMessage(t("msg.saving"));

    // 项目级时把读写目标换成项目里的配置文件 / 项目选项文件
    const scoped = await scopedEnvFor(env);

    let changed = 0;
    const failures = [];
    for (const a of state.agents) {
      const want = modelKey(state.picks[a.id]);
      const modelChanged = want !== state.original[a.id];
      const value = state.picks[a.id];
      let wantDisabled = !!state.disabled[a.id];
      // OMO agent 的 config disabled 跟着 OMO 选项走：关掉时给配置里的 agents.<id>
      // 打上 disabled:true，否则只剩 model 的条目会被 OpenCode 当成独立 agent 建出来
      if (isManagedOmoAgent(a.id)) {
        const shouldDisable = !isOmoAgentEnabled(a.id);
        const hasEntry = !!state.configHasEntry[a.id] || !!value;
        wantDisabled = shouldDisable && hasEntry;
      }
      const disabledChanged = wantDisabled !== !!state.originalDisabled[a.id];
      if (!modelChanged && !disabledChanged) continue;

      const r = await applyAgentModel(run, scoped, a.id, value || INHERIT, wantDisabled);
      if (r.ok) {
        if (!r.unchanged) changed++;
        state.original[a.id] = want;
        state.disabled[a.id] = wantDisabled;
        state.originalDisabled[a.id] = wantDisabled;
        if (want || wantDisabled) state.configHasEntry[a.id] = true;
        else if (r.action === "removed-agent") state.configHasEntry[a.id] = false;
      } else {
        failures.push(a.id + ": " + (errText(r.error) || t("err.unknown")));
      }
    }

    let optionsChanged = false;
    if (state.omo.installed && state.omo.dirty) {
      const r = await omo.writeOptions(run, scoped, state.omo.options);
      if (r.ok) {
        optionsChanged = true;
        state.omo.original = omoOptionsKey(state.omo.options);
        state.omo.dirty = false;
      } else {
        failures.push(t("omo.options") + ": " + (errText(r.error) || t("err.unknown")));
      }
    }

    state.busy = false;
    let reloadError = "";
    if (failures.length === 0 && (changed > 0 || optionsChanged)) {
      // 写完配置和 options.json 后让服务器重新加载，否则新开关要等重启才生效
      const rr = await reloadConfig(run, env);
      if (!rr.ok) reloadError = errText(rr.error) || t("err.reloadFailed");
      invalidateEnvCache(env.key);
    }
    recomputeDirty();
    touch();

    if (failures.length > 0) {
      setMessage(failures[0], true);
      toast.Show({ title: t("toast.saveFailed"), description: failures[0], variant: "error" });
      return;
    }
    if (reloadError) {
      // 文件已经写入，但重载命令失败；明确告诉用户，避免以为设置已经生效
      const msg = t("msg.savedReloadFailed", { error: reloadError });
      setMessage(msg, true);
      toast.Show({ title: t("toast.saved"), description: msg, variant: "error" });
      return;
    }
    setMessage(changed > 0 || optionsChanged ? t("msg.savedCount", { count: changed }) : t("toast.noChanges"));
    toast.Show({
      title: changed > 0 || optionsChanged ? t("toast.saved") : t("toast.noChanges"),
      description: changed > 0 ? t("toast.savedDesc", { count: changed }) : (optionsChanged ? t("omo.optionsSavedDesc") : ""),
      variant: "success",
    });
  }

  // 把当前作用域的 agent 模型恢复默认：删掉当前配置文件里对应的 model 覆盖，
  // 也就是改回「与会话相同」。项目级和全局的行为一致，只改当前作用域那一份配置。
  async function resetDefaults() {
    if (state.busy) return;
    const env = currentEnv();
    if (!env) return;
    if (!env.writable) {
      setMessage(t("msg.readOnlyServer"), true);
      return;
    }
    if (state.scope === "project" && !state.projectDir) {
      setMessage(t("scope.needProject"), true);
      return;
    }

    state.busy = true;
    setMessage(t("msg.resetting"));
    touch();

    const scoped = await scopedEnvFor(env);
    const edits = [];
    for (const a of state.agents) {
      // 只处理当前有模型值的 agent，没设模型的本来就是「与会话相同」
      const had = !!state.original[a.id] || !!state.picks[a.id];
      if (!had) continue;
      edits.push({ id: a.id, model: INHERIT });
    }

    const r = edits.length ? await applyAgentModels(run, scoped, edits) : { ok: true, changed: 0, changedIds: [] };
    state.busy = false;
    if (!r.ok) {
      const msg = errText(r.error) || t("err.writeFailed");
      setMessage(msg, true);
      toast.Show({ title: t("toast.saveFailed"), description: msg, variant: "error" });
      return;
    }
    if (!r.changed) {
      setMessage(t("toast.noChanges"));
      toast.Show({ title: t("toast.noChanges") });
      return;
    }

    const rr = await reloadConfig(run, env);
    invalidateEnvCache(env.key);
    if (!rr.ok) {
      const msg = t("msg.savedReloadFailed", { error: errText(rr.error) || t("err.reloadFailed") });
      setMessage(msg, true);
      toast.Show({ title: t("toast.saved"), description: msg, variant: "error" });
      return;
    }
    // 不立刻重读整份列表（reload 后模型目录还要过几秒才加载完），只补读一次 /api/config，
    // 让界面拿到当前作用域合并后的生效值：项目里删掉覆盖后仍可能继承全局的模型。
    const fresh = await fetchConfig(env.serverKey, requestDirectory(env));
    if (fresh) {
      for (const a of state.agents) {
        const parsed = parseModel(fresh.agents[a.id] && fresh.agents[a.id].model);
        state.picks[a.id] = parsed;
        state.original[a.id] = modelKey(parsed);
      }
    } else {
      for (const id of r.changedIds || []) {
        state.picks[id] = null;
        state.original[id] = "";
      }
    }
    recomputeDirty();
    setMessage(t("toast.defaultsRestored"));
    toast.Show({
      title: t("toast.defaultsRestored"),
      description: t("toast.defaultsRestoredDesc", { count: r.changed }),
      variant: "success",
    });
    touch();
  }

  // 安装 omo 到当前服务器：复制 .server/ 到 plugins/rune-omo，清掉旧配置条目，再重载
  async function installOmo() {
    const env = currentEnv();
    if (!env) return;
    if (!env.writable) {
      setMessage(t("msg.readOnlyServer"), true);
      return;
    }
    state.busy = true;
    state.omo.busy = true;
    setMessage(t("omo.installing"));
    touch();

    const src = await payloadDir();
    if (!src) {
      state.busy = false;
      state.omo.busy = false;
      setMessage(t("omo.payloadMissing"), true);
      toast.Show({ title: t("omo.installFailed"), description: t("omo.payloadMissing"), variant: "error" });
      return;
    }

    // 清掉 opencode.jsonc 里旧的 git omo-compat / 手写 rune-omo 条目，避免加载两份
    const read = await readConfig(run, env);
    if (read.ok) {
      const edited = removePluginEntries(read.text, ["omo-compat", "rune-omo"]);
      if (edited.removed > 0) {
        const wrote = await writeConfig(run, env, edited.text);
        if (!wrote.ok) {
          state.busy = false;
          state.omo.busy = false;
          setMessage(errText(wrote.error) || t("err.writeFailed"), true);
          return;
        }
      }
    }

    const r = await omo.install(run, env, src);
    if (!r.ok) {
      state.busy = false;
      state.omo.busy = false;
      setMessage(errText(r.error) || t("omo.installFailed"), true);
      toast.Show({ title: t("omo.installFailed"), description: errText(r.error), variant: "error" });
      return;
    }

    const rr = await reloadConfig(run, env);
    state.busy = false;
    state.omo.busy = false;
    clearEnvCache();
    await loadEnv(state.current, { force: true });
    if (rr.ok) {
      toast.Show({ title: t("omo.installed"), description: t("omo.installedDesc"), variant: "success" });
    } else {
      toast.Show({ title: t("omo.installed"), description: errText(rr.error) || t("err.reloadFailed"), variant: "error" });
    }
  }

  // 从当前服务器卸载 omo
  async function uninstallOmo() {
    const env = currentEnv();
    if (!env) return;
    if (!env.writable) {
      setMessage(t("msg.readOnlyServer"), true);
      return;
    }
    state.busy = true;
    state.omo.busy = true;
    setMessage(t("omo.uninstalling"));
    touch();

    const r = await omo.uninstall(run, env);
    if (!r.ok) {
      state.busy = false;
      state.omo.busy = false;
      setMessage(errText(r.error) || t("omo.uninstallFailed"), true);
      toast.Show({ title: t("omo.uninstallFailed"), description: errText(r.error), variant: "error" });
      return;
    }

    const rr = await reloadConfig(run, env);
    state.busy = false;
    state.omo.busy = false;
    clearEnvCache();
    await loadEnv(state.current, { force: true });
    if (rr.ok) {
      toast.Show({ title: t("omo.uninstalled"), description: t("omo.uninstalledDesc"), variant: "success" });
    } else {
      toast.Show({ title: t("omo.uninstalled"), description: errText(rr.error) || t("err.reloadFailed"), variant: "error" });
    }
  }

  // 重载服务器配置
  async function reload() {
    const env = state.envs.find(function (e) { return e.key === state.current; });
    if (!env) return;
    state.busy = true;
    setMessage(t("msg.reloading"));
    const r = await reloadConfig(run, env);
    state.busy = false;
    if (r.ok) {
      setMessage(t("msg.reloaded"));
      toast.Show({ title: t("toast.reloaded"), variant: "success" });
      clearEnvCache();
      await loadEnv(state.current, { force: true });
    } else {
      setMessage(errText(r.error) || t("err.reloadFailed"), true);
      toast.Show({ title: t("toast.reloadFailed"), description: errText(r.error), variant: "error" });
    }
  }

  // ---------- 界面 ----------

  // 提供商 → 模型的两级菜单。跟 Rune 自带的模型选择器同一套交互：
  // 第一级列提供商，鼠标移上去展开第二级列模型。
  function providerGroups() {
    const map = {};
    const order = [];
    for (const m of state.models) {
      if (!map[m.providerID]) { map[m.providerID] = []; order.push(m.providerID); }
      map[m.providerID].push(m);
    }
    order.sort(function (a, b) { return a.localeCompare(b); });
    return order.map(function (pid) { return { id: pid, models: map[pid] }; });
  }

  // 模型名太长会把按钮撑破、压到右边的档位下拉上。
  // 超过 max 个字符就保留头尾、中间用省略号，保证按钮宽度可控。
  function shortModelName(name, max) {
    if (name.length <= max) return name;
    const keep = max - 1;
    const head = Math.ceil(keep / 2);
    const tail = keep - head;
    return name.slice(0, head) + "…" + name.slice(name.length - tail);
  }

  // 模型选择：直接用宿主自己的选择弹窗。
  // 设了 placeholder 就有实时搜索框，选项按 group 分组显示——
  // 跟设置里的「模型」页同一套交互，模型多的时候也能搜。
  async function openModelPicker(agentId) {
    if (state.models.length === 0) {
      // 模型列表可能当时还没准备好：单独重读模型，不动已经改过但未保存的设置
      const key = state.current;
      const env = state.envs.find(function (e) { return e.key === key; });
      const res = env
        ? await fetchServerLists(env.serverKey, function () { return state.current !== key; }, requestDirectory(env))
        : null;
      if (state.current !== key) return;
      if (res && res.modelsRes.ok && res.modelsRes.models.length > 0) {
        state.models = res.modelsRes.models;
        if (envCache[key]) envCache[key].models = cloneJson(state.models);
        touch();
      } else {
        toast.Show({ title: t("toast.noModels"), description: t("toast.noModelsDesc"), variant: "error" });
        return;
      }
    }

    const cur = state.picks[agentId];
    const options = [
      {
        value: "",
        label: t("model.sameAsSession"),
        description: t("model.sameAsSessionDesc"),
        group: t("model.groupDefault"),
      },
    ];

    for (const g of providerGroups()) {
      for (const m of g.models) {
        options.push({
          value: g.id + "/" + m.modelID,
          label: m.name,
          description: m.variants.length > 0 ? t("model.variants", { list: m.variants.join(" / ") }) : "",
          group: g.id,
        });
      }
    }

    const picked = await dialog.SelectAsync({
      title: t("model.pickTitle"),
      placeholder: t("model.searchPlaceholder"),
      value: cur ? cur.providerID + "/" + cur.model : "",
      options: options,
    });

    // 取消（Esc / 点外面）返回 null，什么都不改
    if (picked === null || picked === undefined) return;
    pickModel(agentId, picked);
  }

  // 一个 agent 行的模型选择按钮。
  // 注意：档位不写进按钮文字——右边已经有档位下拉，写进来会变成「lowow」叠字。
  function modelButton(view, a) {
    const cur = state.picks[a.id];
    const label = cur ? shortModelName(cur.model.split("/").pop(), 26) : t("model.sameAsSession");

    return ui.button({
      key: "model-" + a.id,
      text: label,
      variant: cur ? "neutral" : "ghost",
      size: "small",
      // 固定宽度而不是 grow：名字已经截断过，固定宽度能让整列对齐，
      // 又不会因为 grow 抢走档位下拉的空间
      w: 200,
      onPress: function () { openModelPicker(a.id); },
    });
  }

  // 档位下拉，只在当前模型有档位时出现
  function variantSelect(view, a) {
    const cur = state.picks[a.id];
    if (!cur) return null;
    const m = state.models.find(function (x) {
      return x.providerID === cur.providerID && x.modelID === cur.model;
    });
    if (!m || m.variants.length === 0) return null;

    const options = [{ value: "", label: t("model.defaultVariant") }];
    for (const v of m.variants) options.push({ value: v, label: v });

    return ui.select({
      key: "variant-" + a.id,
      value: cur.variant || "",
      options: options,
      w: 110,
      minW: 110,
      onChange: function (event) { pickVariant(a.id, event.value); },
    });
  }

  // Built In Agent 这一组要显示的 agent：已知内置 agent + 其它非 OMO agent
  function builtinAgents() {
    const defs = BUILTIN_AGENTS.slice();
    if (!state.omo.installed) defs.push({ id: "explore", name: "Explore", mode: "subagent" });
    const out = [];
    for (const d of defs) {
      const a = state.agents.find(function (x) { return x.id === d.id; });
      if (a) out.push(a);
    }
    for (const a of state.agents) {
      if (isOmoListedAgent(a)) continue;
      if (out.indexOf(a) >= 0) continue;
      out.push(a);
    }
    return out;
  }

  // Built In Agent 的一行：跟上面的 OMO 行一样有模型、档位和启用开关
  function builtinAgentRow(view, a) {
    const parts = [modelButton(view, a)];
    const v = variantSelect(view, a);
    if (v) parts.push(v);
    parts.push(ui.switch({
      key: "builtin-agent-switch-" + a.id,
      checked: !state.disabled[a.id],
      disabled: state.busy,
      onChange: function (event) { toggleBuiltinAgent(a.id, event.checked === true); },
    }));

    // 和上面的 OMO 行保持一致：只显示模式，不显示各 agent 自带的描述
    const desc = a.mode === "subagent" ? t("agent.modeSubagent") : t("agent.modePrimary");

    return ui.settingsRow(
      {
        key: "builtin-agent-row-" + a.id,
        id: "builtin-agent-" + a.id,
        title: a.name,
        description: desc,
      },
      ui.row({ key: "builtin-agent-ctl-" + a.id, gap: 8, align: "center" }, parts)
    );
  }

  // 页头右上角的服务器切换。
  // 外观照抄 Rune 自带页头：一个健康点 + 「服务器 <名字>」的胶囊，
  // 点开才是完整列表，位置和形状跟「角色」等宿主页一致。
  function serverSwitcher(view) {
    const env = state.envs.find(function (e) { return e.key === state.current; });
    const name = env ? env.label : t("env.noServer");
    const health = env ? servers.Health(env.serverKey) : null;
    const anchorKey = "srv-anchor";

    return ui.row({ key: "srv-switch", gap: 6, align: "center" }, [
      // 重新扫描放在胶囊左边，让胶囊本身保持跟宿主一样的极简外观
      ui.button({
        key: "srv-rescan",
        icon: "refresh",
        variant: "ghost",
        size: "small",
        label: t("header.rescan"),
        loading: state.busy,
        onPress: function () { refresh(); },
      }),
      // 胶囊本体：整块可点，点开服务器列表
      ui.row({
        key: anchorKey,
        gap: 6,
        align: "center",
        px: 10,
        py: 4,
        radius: 999,
        border: "border-weak",
        hover: "surface-hover",
        // 圆角胶囊要 clip，否则 hover 底色还是方的
        clip: true,
        cursor: "pointer",
        onPress: function () {
          popover.Toggle({ id: "server-picker", anchorKey: anchorKey });
        },
      }, [
        ui.serverIndicator({ key: "dot", health: health }),
        ui.text(t("header.server"), { key: "lbl", size: 12, color: "text-weak" }),
        ui.text(name, { key: "name", size: 12, color: "text-strong" }),
        ui.text("▾", { key: "chev", size: 10, color: "text-weak" }),
      ]),
    ]);
  }

  // 底部动作条
  function actions(view) {
    const env = state.envs.find(function (e) { return e.key === state.current; });
    const canWrite = !!(env && env.writable && (state.scope !== "project" || state.projectDir));

    return ui.row({ key: "actions", gap: 8, align: "center" }, [
      ui.button({
        key: "save",
        text: t("action.save"),
        variant: "primary",
        size: "small",
        disabled: !state.dirty || state.busy || !canWrite,
        onPress: function () { saveAll(); },
      }),
      ui.button({
        key: "reload",
        text: t("action.reload"),
        variant: "neutral",
        size: "small",
        disabled: state.busy || !canWrite,
        onPress: function () { reload(); },
      }),
      ui.button({
        key: "reset-default",
        text: t("action.resetDefault"),
        variant: "neutral",
        size: "small",
        disabled: state.busy || state.loading || !canWrite || state.agents.length === 0,
        onPress: function () { resetDefaults(); },
      }),
      ui.text(state.message || "", {
        key: "status",
        size: 12,
        color: state.error ? "status-danger" : "text-weak",
      }),
    ]);
  }

  // omo 安装状态 + 选项开关。只在可写服务器上给安装按钮；装好后才能改选项
  function omoSection(view) {
    const env = currentEnv();
    const canWrite = !!(env && env.writable && (state.scope !== "project" || state.projectDir));
    const o = state.omo;
    const busy = state.busy || o.busy;

    const statusDesc = !canWrite
      ? t("env.readOnly")
      : (o.installed ? t("omo.installedState") : t("omo.notInstalledState"));

    const buttons = [];
    if (o.installed) {
      buttons.push(ui.button({
        key: "omo-reinstall",
        text: t("omo.reinstall"),
        variant: "neutral",
        size: "small",
        disabled: busy || !canWrite,
        onPress: function () { installOmo(); },
      }));
      buttons.push(ui.button({
        key: "omo-uninstall",
        text: t("omo.uninstall"),
        variant: "danger",
        size: "small",
        disabled: busy || !canWrite,
        onPress: function () { uninstallOmo(); },
      }));
    } else {
      buttons.push(ui.button({
        key: "omo-install",
        text: t("omo.install"),
        variant: "primary",
        size: "small",
        loading: busy,
        disabled: busy || !canWrite,
        onPress: function () { installOmo(); },
      }));
    }

    const blocks = [];
    blocks.push(ui.settingsList({ key: "omo-install-list", title: t("omo.sectionTitle") }, [
      ui.settingsRow(
        {
          key: "omo-status",
          id: "omo-plugin",
          title: t("omo.title"),
          description: statusDesc,
        },
        ui.row({ key: "omo-ctl", gap: 8, align: "center" }, buttons)
      ),
    ]));

    if (!o.installed) return blocks;

    blocks.push(ui.settingsList({ key: "omo-options-list", title: t("omo.optionsTitle") }, [
      ui.settingsRow(
        {
          key: "omo-agents-row",
          id: "omo-agents",
          title: t("omo.agents"),
          description: t("omo.agentsDesc"),
        },
        ui.switch({
          key: "omo-agents-switch",
          // 只要下面有任意一个 OMO agent 被关掉，总开关就显示为关闭
          checked: o.options.agents && o.options.disabled_agents.length === 0,
          disabled: busy,
          onChange: function (event) { setOmoOption("agents", event.checked === true); },
        })
      ),
      ui.settingsRow(
        {
          key: "omo-builtin-row",
          id: "omo-builtin",
          title: t("omo.builtinAgents"),
          description: t("omo.builtinAgentsDesc"),
        },
        ui.switch({
          key: "omo-builtin-switch",
          // Build / Plan 只留了其中一个时，总开关也显示为关闭
          checked: o.options.builtin_agents && !state.disabled.build && !state.disabled.plan,
          disabled: busy,
          onChange: function (event) { setOmoOption("builtin_agents", event.checked === true); },
        })
      ),
      ui.settingsRow(
        {
          key: "omo-lsp-row",
          id: "omo-lsp",
          title: t("omo.lsp"),
          description: t("omo.lspDesc"),
        },
        ui.switch({
          key: "omo-lsp-switch",
          checked: !isMcpDisabled("lsp"),
          disabled: busy,
          onChange: function (event) { setMcpEnabled("lsp", event.checked === true); },
        })
      ),
    ]));

    // 预设按钮行：一键切到完整 / 日常 / 极简
    const presetButtons = OMO_PRESETS.map(function (preset) {
      const active = isPresetActive(preset);
      return ui.button({
        key: "omo-preset-" + preset.id,
        text: t(preset.labelKey),
        help: preset.ids.join(", "),
        variant: active ? "primary" : "neutral",
        size: "small",
        disabled: busy,
        onPress: function () { applyOmoPreset(preset); },
      });
    });
    blocks.push(ui.settingsList({ key: "omo-presets-list", title: t("omo.presetsTitle") }, [
      ui.settingsRow(
        {
          key: "omo-presets-row",
          id: "omo-presets",
          title: t("omo.presetsTitle"),
          description: t("omo.presetsDesc"),
        },
        ui.row({ key: "omo-presets-ctl", gap: 8, align: "center" }, presetButtons)
      ),
    ]));

    // category 映射行：旧版 category 参数路由到哪个 agent；只用内置 agent 时不列出 OMO agent
    const disabledOmo = state.omo.options.disabled_agents || [];
    const omoCategoryIds = state.omo.options.agents === false
      ? []
      : OMO_AGENTS.map(function (a) { return a.id; }).filter(function (id) { return disabledOmo.indexOf(id) < 0; });
    const categoryIds = omoCategoryIds.concat(["general", "explore"]).filter(function (id, i, arr) {
      return arr.indexOf(id) === i;
    });
    const categoryRows = CATEGORY_IDS.map(function (cat) {
      const options = [{ value: "", label: t("omo.categoryDefault") }];
      for (const id of categoryIds) options.push({ value: id, label: id });
      return ui.settingsRow(
        {
          key: "omo-category-row-" + cat,
          id: "omo-category-" + cat,
          title: cat,
          description: t("omo.categoryDesc"),
        },
        ui.select({
          key: "omo-category-" + cat,
          value: categoryAgentValue(cat),
          options: options,
          w: 180,
          minW: 180,
          onChange: function (event) { setCategoryAgent(cat, String(event.value || "")); },
        })
      );
    });
    blocks.push(ui.settingsList({ key: "omo-categories-list", title: t("omo.categoriesTitle") }, categoryRows));

    const agentRows = OMO_AGENTS.map(function (oa) {
      const disabled = o.options.disabled_agents.indexOf(oa.id) >= 0;
      const a = state.agents.find(function (x) { return x.id === oa.id; });
      const parts = [];
      if (a) {
        parts.push(modelButton(view, a));
        const v = variantSelect(view, a);
        if (v) parts.push(v);
      }
      parts.push(ui.switch({
        key: "omo-agent-switch-" + oa.id,
        checked: !disabled && o.options.agents,
        disabled: busy || !o.options.agents,
        onChange: function (event) { toggleOmoAgent(oa.id, event.checked === true); },
      }));
      return ui.settingsRow(
        {
          key: "omo-agent-row-" + oa.id,
          id: "omo-agent-" + oa.id,
          title: oa.id,
          description: oa.mode === "subagent" ? t("agent.modeSubagent") : t("agent.modePrimary"),
        },
        ui.row({ key: "omo-agent-ctl-" + oa.id, gap: 8, align: "center" }, parts)
      );
    });
    blocks.push(ui.settingsList({ key: "omo-agents-list", title: t("omo.agentsListTitle") }, agentRows));

    return blocks;
  }

  // 页面主体（设置页和右侧面板共用，作用域由调用方通过 requestScope 指定）
  function page(view) {
    const blocks = [];

    if (state.loading) {
      blocks.push(ui.row({ key: "loading", gap: 8, align: "center" }, [
        ui.loader({ key: "spinner" }),
        ui.text(t("msg.loading"), { key: "loading-text", size: 13, color: "text-weak" }),
      ]));
      return ui.col({ key: "page", gap: 16, pad: 4, scrollY: true }, blocks);
    }

    for (const b of omoSection(view)) blocks.push(b);

    if (state.agents.length === 0) {
      blocks.push(ui.box({ key: "empty", py: 20 }, [
        ui.text(state.error || t("msg.noAgents"), {
          key: "empty-text", size: 13, color: state.error ? "status-danger" : "text-weak",
        }),
      ]));
      blocks.push(actions(view));
      return ui.col({ key: "page", gap: 16, pad: 4, scrollY: true }, blocks);
    }

    // 内置 agent 单独一组，渲染方式和上面的 OMO 行一致，每行带自己的启用开关
    const builtins = builtinAgents();
    if (builtins.length > 0) {
      blocks.push(ui.settingsList(
        { key: "list-builtin", title: t("list.builtin") },
        builtins.map(function (a) { return builtinAgentRow(view, a); })
      ));
    }

    blocks.push(actions(view));
    return ui.col({ key: "page", gap: 16, pad: 4, scrollY: true }, blocks);
  }

  // ---------- 注册 ----------

  // 服务器列表弹层：点页头那个胶囊打开。
  // 每行带健康点，只读的服务器右侧标一下。
  let registered = [];

  // 记下贡献句柄，切语言时要撤回重注册
  function track(c) {
    registered.push(c);
    return c;
  }

  // 撤回之前注册的全部贡献
  function withdrawAll() {
    for (const c of registered) {
      try { c.Withdraw(); } catch (e) {}
    }
    registered = [];
  }

  // 注册全部贡献。页面标题、命令名是注册时的静态字符串，切语言后要重新注册才会变
  function registerAll() {
    withdrawAll();
    track(ctx.AddPopover({
    id: "server-picker",
    title: t("header.server"),
    width: 280,
    render: function (view) {
      // 弹层根节点必须自己画背景：宿主不给 popover 铺底色，不画就会跟背后正文叠在一起
      const shell = {
        key: "srv-picker",
        gap: 2,
        w: "full",
        minW: 240,
        maxH: 420,
        pad: 4,
        fill: "surface-2",
        border: "border-weak",
        radius: 8,
        shadow: "overlay",
        scrollY: true,
      };

      if (state.envs.length === 0) {
        return ui.col(shell, [
          ui.box({ key: "none", px: 10, py: 7 }, [
            ui.text(t("env.noServer"), { key: "t", size: 13, color: "text-weak" }),
          ]),
        ]);
      }

      const rows = state.envs.map(function (e) {
        const picked = e.key === state.current;
        return ui.box(
          {
            key: "srv-" + e.key,
            w: "full",
            px: 10,
            py: 7,
            radius: 6,
            hover: "surface-hover",
            cursor: "pointer",
            selected: picked,
            onPress: function () {
              pickEnv(e.key);
              popover.Close();
            },
          },
          [
            ui.row({ key: "r", gap: 8, align: "center", w: "full" }, [
              ui.serverIndicator({ key: "dot", health: servers.Health(e.serverKey) }),
              ui.text(e.label, {
                key: "n",
                size: 13,
                color: picked ? "text-strong" : "text-base",
                grow: 1,
              }),
              e.writable
                ? null
                : ui.text(t("env.readOnly"), { key: "ro", size: 11, color: "text-weaker" }),
            ].filter(Boolean)),
          ]
        );
      });

      return ui.col(shell, rows);
    },
  }));

    track(ctx.AddSettingsPage({
    id: PAGE_ID,
    title: t("page.title"),
    description: t("page.description"),
    icon: "settings",
    entries: [
      { id: "omo-plugin", title: t("entry.omo"), keywords: "omo plugin install 安装" },
      { id: "agent-general", title: t("entry.general"), keywords: "general subagent 子智能体" },
      { id: "agent-explore", title: t("entry.explore"), keywords: "explore subagent 子智能体" },
      { id: "agent-title", title: t("entry.title"), keywords: "title 后台" },
    ],
    render: function (view) {
      // 设置页固定改全局配置，不跟项目走
      requestScope("global", "");
      return page(view);
    },
    // 服务器选择器放页头右上角，跟 Rune 自带的角色页一致
    renderActions: function (view) {
      return serverSwitcher(view);
    },
  }));

    // 右侧标签里的设置面板：跟设置页共用同一套页面，固定显示当前会话项目的项目级设置
    track(ctx.AddPanel({
      id: PANEL_ID,
      title: t("panel.title"),
      description: t("panel.description"),
      icon: "settings",
      order: 70,
      width: 520,
      mobile: { title: t("panel.title"), order: 70, kind: "drawer", icon: "settings" },
      render: function (view) { return panelPage(view); },
      onFocus: function (props) { focusPanel(props); },
    }));

    track(ctx.AddCommand({
    id: "open",
    title: t("command.open"),
    group: t("group.models"),
    run: function () { layoutOpen(); },
  }));

    track(ctx.AddCommand({
      id: "open-panel",
      title: t("command.openPanel"),
      group: t("group.models"),
      requiresSession: true,
      run: function () { layout.OpenPanel(PANEL_ID); },
    }));
  }

  registerAll();

  // 语言变了：撤掉旧贡献，用新语言重新注册（render 里的文案宿主会自己重跑）
  i18n.Changed.Connect(function () { registerAll(); });

  function layoutOpen() {
    layout.OpenSettings(PAGE_ID);
  }

  // 服务器列表变了（在别的设置页加了服务器、或 WSL 发行版增减）就重扫。
  // 只比 key 指纹：健康状态每几秒跳一次，跟着重扫会一直起 PowerShell。
  servers.Changed.Connect(function () {
    if (state.busy) return;
    if (envSignature() === lastSignature) return;
    refresh();
  });

  // 启动时扫一次
  task.defer(function () { refresh(); });
});
