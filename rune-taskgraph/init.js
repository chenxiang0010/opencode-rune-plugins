// Task graph for OpenCode Rune: the routed session's subagent hierarchy, live, as a tree or a card graph.
// Port of the OpenCode Desktop GUI plugin `opencode-taskgraph` (gui.tsx / graph-view.tsx).

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const Model = require("./model");
const Graph = require("./graph");
const FamilyModule = require("./family");
const ViewModule = require("./view");

const PANEL_ID = "tasks";
/** A subagent's session lands a moment before its title; wait before deciding, as the original does. */
const AUTO_OPEN_DEBOUNCE = 0.5;

const DEFAULT_PREFS = Object.freeze({
  mode: "graph",
  fold: false,
  autofit: true,
  autoOpen: true,
  narrowNoAutoOpen: true,
  composerStrip: true,
  titlebarBadge: true,
});

function isTable(value) {
  return typeof value === "object" && value !== null;
}

module.exports = plugin.defineWindow((ctx) => {
  const i18n = ctx.GetService("I18n");
  const layout = ctx.GetService("Layout");
  const sessions = ctx.GetService("Sessions");
  const commands = ctx.GetService("Commands");
  const popover = ctx.GetService("Popover");
  const dialog = ctx.GetService("Dialog");
  const theme = ctx.GetService("Theme");
  const store = ctx.GetService("Store");
  const server = ctx.GetService("Server");
  let tabs;
  try {
    tabs = ctx.GetService("Tabs");
  } catch (e) {
    tabs = undefined;
  }
  let composer;
  try {
    composer = ctx.GetService("Composer");
  } catch (e) {
    composer = undefined;
  }

  async function isReviewerNow(sessionId) {
    try {
      const response = await server.RequestAsync("GET", "/api/session/" + server.EncodeUri(sessionId));
      const json = response && response.ok ? response.json : undefined;
      return Model.isEvolveReviewer(isTable(json) && isTable(json.data) ? json.data : json);
    } catch (e) {
      return false;
    }
  }

  function T(key, args) {
    return i18n.T(key, args);
  }

  const prefs = store.Value("view", DEFAULT_PREFS);
  function pref(key) {
    const value = prefs.Get();
    if (isTable(value) && value[key] !== undefined && value[key] !== null) {
      return value[key];
    }
    return DEFAULT_PREFS[key];
  }
  function setPref(key, value) {
    const current = prefs.Get();
    const nextValue = Object.assign({}, isTable(current) ? current : DEFAULT_PREFS);
    nextValue[key] = value;
    prefs.Set(nextValue);
  }

  const uiChanged = ctx.CreateSignal();
  let disposed = false;
  ctx.Disposing.Connect(() => {
    disposed = true;
  });

  // Auto-open: only for a NEW direct subagent of the conversation on screen; a Tasks tab already showing stays, a tab
  // the reader is on is not taken over (Tasks is added behind it), and narrow windows are left alone.
  let burst = [];
  let revealScheduled = false;
  function reveal(sessionId) {
    const routed = sessions.Routed();
    if (disposed || !routed || routed.id !== sessionId) {
      return;
    }
    if (layout.Narrow() && pref("narrowNoAutoOpen") !== false) {
      return;
    }
    const state = layout.PanelState(PANEL_ID);
    if (state === "visible") {
      return;
    }
    if (layout.RegionOpen()) {
      if (state === "closed") {
        layout.OpenPanel(PANEL_ID, { background: true });
      }
      return;
    }
    layout.OpenPanel(PANEL_ID);
  }
  function onSubagent(parentId, data) {
    if (disposed || pref("autoOpen") === false) {
      return;
    }
    const routed = sessions.Routed();
    if (!routed || routed.id !== parentId) {
      return;
    }
    // Side chats are forks, not children; a real child is a subagent.
    if (Model.sideChatOf(data) || Model.isEvolveReviewer(data)) {
      return;
    }
    // A burst of creations is judged once, at the end of the window: one real subagent in it is enough.
    burst.push({ parentId: parentId, data: data });
    if (revealScheduled) {
      return;
    }
    revealScheduled = true;
    task.delay(AUTO_OPEN_DEBOUNCE, async () => {
      const created = burst;
      burst = [];
      revealScheduled = false;
      for (const one of created) {
        const now = sessions.Routed();
        if (disposed || !now || now.id !== one.parentId) {
          continue;
        }
        // Evolve marks its reviewer fork right after creating it (a fork takes no metadata): look again first when
        // the event carries no metadata of its own.
        const id = one.data.sessionID ?? one.data.id;
        if (!isTable(one.data.metadata) && typeof id === "string" && (await isReviewerNow(id))) {
          continue;
        }
        reveal(one.parentId);
        return;
      }
    });
  }

  const families = FamilyModule.new(ctx, { panelId: PANEL_ID, t: T, onSubagent: onSubagent });

  function collectSubagents(tree) {
    const out = [];
    function walk(node) {
      const children = node && Array.isArray(node.children) ? node.children : [];
      for (const child of children) {
        if (child.role === "subagent") {
          out.push(child);
        }
        walk(child);
      }
    }
    walk(tree);
    return out;
  }

  function finishedSubagents(tree) {
    return collectSubagents(tree).filter((node) => node.status === "succeeded" || node.status === "failed" || node.status === "interrupted");
  }

  /** The routed session's family, once it is in. */
  function routedFamily() {
    // Read so a menu follows it.
    families.changed.Version();
    const routed = sessions.Routed();
    return routed ? families.find(routed.id) : undefined;
  }
  function routedTree() {
    const family = routedFamily();
    return family ? family.getTree() : undefined;
  }

  /** Synchronous `@task:` suggestions from the family already in memory (host caps at 32 items). */
  function mentionItems(text, context) {
    const sessionId = context && typeof context.sessionId === "string" ? context.sessionId : undefined;
    const family = families.find(sessionId);
    const tree = family ? family.getTree() : undefined;
    if (!tree) {
      return [];
    }
    const needle = typeof text === "string" ? text.trim().toLowerCase() : "";
    const items = [];
    for (const node of collectSubagents(tree)) {
      if (items.length >= 32) {
        break;
      }
      const label = typeof node.title === "string" && node.title !== "" ? node.title : node.id;
      const description = T("state." + Graph.stateOf(node.status)) + " · " + node.agent;
      if (needle !== "" && label.toLowerCase().indexOf(needle) === -1 && description.toLowerCase().indexOf(needle) === -1) {
        continue;
      }
      items.push({ id: node.id, label: label, description: description, text: "@task:" + label });
    }
    return items;
  }

  /** Plain-text summary of the finished subagents: title, state, prompt preview and newest reply preview. */
  function summaryText(tree) {
    const finished = finishedSubagents(tree);
    if (finished.length === 0) {
      return "";
    }
    const lines = [T("summary.heading", { count: finished.length })];
    for (const node of finished) {
      lines.push(T("summary.item", { title: node.title, agent: node.agent, state: T("state." + Graph.stateOf(node.status)) }));
      if (typeof node.summary === "string" && node.summary !== "") {
        lines.push(T("summary.prompt", { text: node.summary }));
      }
      if (typeof node.preview === "string" && node.preview !== "") {
        lines.push(T("summary.result", { text: node.preview }));
      }
    }
    return lines.join("\n");
  }

  // A running clock for the open detail popover (1 Hz, only while it is open; it redraws only for a running node).
  const clock = ctx.CreateSignal();
  let clockRunning = false;
  let detailId;
  function startClock(id) {
    detailId = id;
    if (clockRunning || disposed) {
      return;
    }
    clockRunning = true;
    task.spawn(async () => {
      while (!disposed && popover.IsOpen("detail")) {
        await task.wait(1);
        if (!disposed && families.find(detailId)?.running[detailId] && popover.IsOpen("detail")) {
          clock.Fire();
        }
      }
      clockRunning = false;
    });
  }

  function openPrompt(id) {
    popover.Close();
    dialog.Open("prompt", { id: id });
  }

  // Tabs.Open (since 1.14) opens or focuses a session tab on any connected server: any session, not just open ones.
  let canOpenTabs = false;
  try {
    canOpenTabs = !!tabs && typeof tabs.Open === "function";
  } catch (e) {
    canOpenTabs = false;
  }
  function openTab(id) {
    if (!canOpenTabs) {
      return false;
    }
    try {
      const tabId = tabs.Open({ sessionId: id });
      return tabId !== null && tabId !== undefined;
    } catch (e) {
      return false;
    }
  }
  // Without Tabs, a child or side chat has no tab to focus: the side chat plugin's transcript panel (cross-plugin
  // panels arrived with 1.15) shows any session, read from the same messages API.
  const contractMatch = /^(\d+)\.(\d+)/.exec(String(ctx.contract ?? ""));
  const contractMajor = contractMatch ? Number(contractMatch[1]) : 0;
  const contractMinor = contractMatch ? Number(contractMatch[2]) : 0;
  const canOpenOtherPanels = contractMajor > 1 || (contractMajor === 1 && contractMinor >= 15);
  /** Whether the side chat plugin is loaded, probed through its published command (no side effect). */
  function sideChatAvailable() {
    if (!canOpenOtherPanels) {
      return false;
    }
    try {
      const keybind = commands.Keybind("sidechat.new");
      return typeof keybind === "string" && keybind !== "";
    } catch (e) {
      return false;
    }
  }
  function openSide(id) {
    const routed = sessions.Routed();
    const sessionId = (routed && routed.id) || families.find(id)?.sessionId;
    if (!sessionId) {
      return false;
    }
    try {
      layout.OpenPanel("sidechat:chat", { sessionId: sessionId, instance: id });
      return true;
    } catch (e) {
      return false;
    }
  }

  function openSessions() {
    const open = sessions.Open();
    return isTable(open) ? Object.values(open) : [];
  }

  /**
   * Whether `openMain` can actually reach `id` on this host: the routed session, Tabs.Open, or
   * (fallback) one of the first nine open tabs.
   */
  function reachable(id) {
    const routed = sessions.Routed();
    if (routed && routed.id === id) {
      return true;
    }
    if (canOpenTabs) {
      return true;
    }
    const open = openSessions();
    for (let i = 0; i < open.length; i++) {
      if (open[i].id === id) {
        return i + 1 <= 9;
      }
    }
    return false;
  }

  /**
   * The arrow button of a card or a row opens its conversation, as a press on a subagent in the chat does: `Tabs.Open`
   * with a child's id routes it inside its parent's tab (breadcrumb, Esc back), it does not add a tab. A host that
   * cannot open the node shows the detail popover instead, which says why.
   */
  function openNode(id, anchorKey) {
    const routed = sessions.Routed();
    if (!(routed && routed.id === id) && openTab(id)) {
      popover.Close();
      return;
    }
    openDetail(id, anchorKey);
  }

  /** The node's detail popover, from a press on its card or row. */
  function openDetail(id, anchorKey, side) {
    const node = Model.find(families.find(id)?.getTree(), id);
    const panel = node && node.role !== "main" && sideChatAvailable();
    const routed = sessions.Routed();
    popover.Open({
      id: "detail",
      anchorKey: anchorKey,
      side: side ?? "bottom",
      align: "start",
      gap: 6,
      data: { id: id, current: !!routed && routed.id === id, unreachable: !(panel || reachable(id)) },
    });
    startClock(id);
  }

  /**
   * Opens the transcript: Tabs.Open routes a subagent inside its parent's tab. Without Tabs, a non-main node falls back to the
   * side chat plugin's transcript panel, which can show any session.
   */
  function openTranscript(id, role) {
    popover.Close();
    if (!canOpenTabs && role !== "main" && sideChatAvailable() && openSide(id)) {
      return;
    }
    openMain(id);
  }

  function openMain(id) {
    popover.Close();
    const routed = sessions.Routed();
    if (routed && routed.id === id) {
      return;
    }
    if (canOpenTabs && openTab(id)) {
      return;
    }
    const open = openSessions();
    for (let i = 0; i < open.length; i++) {
      if (open[i].id === id) {
        const index = i + 1;
        if (index <= 9) {
          commands.Run("tab." + index);
        }
        break;
      }
    }
  }

  const view = ViewModule.new({
    ctx: ctx,
    families: families,
    t: T,
    prefs: prefs,
    uiChanged: uiChanged,
    openNode: openNode,
    openDetail: openDetail,
    openTranscript: openTranscript,
    openPrompt: openPrompt,
    openTasks: openTasks,
    panelId: PANEL_ID,
  });

  // Theme and language changes redraw the memoized panel (the edge SVG bakes theme colours in).
  theme.Changed.Connect(() => {
    uiChanged.Fire();
  });
  i18n.Changed.Connect(() => {
    uiChanged.Fire();
  });

  function openTasks() {
    layout.OpenPanel(PANEL_ID);
  }

  ctx.AddPanel({
    id: PANEL_ID,
    // Right after the app's own entries (Review 10, Terminal 20, Open file 30).
    order: 35,
    title: T("panel.title"),
    description: T("panel.description"),
    icon: "task",
    // The New tab card is the menu item below: title and the open command's shortcut, as the app's own cards.
    launcher: false,
    wide: true,
    width: 620,
    fallback: true,
    mobile: { title: T("panel.title"), order: 45, kind: "drawer", icon: "task" },
    tabTitle: () => T("panel.title"),
    render: (v, props) => view.panel(v, props),
  });

  ctx.AddPopover({
    id: "detail",
    width: 300,
    render: (v, props) => view.detail(v, props, clock.Version()),
  });

  ctx.AddDialog({
    id: "prompt",
    size: "large",
    render: (v, props) => view.prompt(v, props),
  });

  ctx.AddCommand({
    id: "open",
    title: T("command.open"),
    description: T("command.description"),
    keywords: "tasks subagents graph tree workflow tareas subagentes grafo arbol",
    group: T("group.view"),
    section: "session",
    requiresSession: true,
    run: openTasks,
  });

  ctx.AddCommand({
    id: "settings",
    title: T("command.settings"),
    group: T("group.view"),
    section: "general",
    run: () => {
      layout.OpenSettings("taskgraph");
    },
  });

  // The New tab card: the title and the open command's shortcut, as Review and Terminal draw theirs.
  ctx.AddMenuItem({
    menu: "session.panel",
    id: "open",
    order: 35,
    title: T("panel.title"),
    icon: "task",
    opened: (sessionId) => layout.PanelState(PANEL_ID, sessionId) !== "closed",
    run: openTasks,
  });

  /** With the panel closed, prompts and replies are not in memory: they are read first. */
  async function insertSummary() {
    const asked = sessions.Routed();
    const family = routedFamily();
    const tree = routedTree();
    if (!composer || !tree) {
      return;
    }
    await family.readContentFor(finishedSubagents(tree).map((node) => node.id));
    const routed = sessions.Routed();
    const ready = routedTree();
    // The composer on screen may be another session's by now.
    if (disposed || !ready || !routed || routed.id !== asked.id) {
      return;
    }
    const text = summaryText(ready);
    if (text !== "") {
      try {
        composer.InsertText(text);
      } catch (e) {}
    }
  }

  // Composer add-menu entry: inserts a plain-text summary of the finished subagents into the active composer.
  try {
    if (typeof ctx.AddMenuItem === "function") {
      ctx.AddMenuItem({
        menu: "composer.add",
        id: "summarize",
        order: 100,
        title: T("composer.summarize"),
        icon: "checklist",
        when: () => {
          const tree = routedTree();
          return !!tree && collectSubagents(tree).length > 0;
        },
        enabled: () => {
          const tree = routedTree();
          return !!tree && finishedSubagents(tree).length > 0;
        },
        run: () => {
          task.spawn(insertSummary);
        },
      });
    }
  } catch (e) {}

  // `@task:` mention provider: subagents of the session already loaded in memory.
  try {
    if (typeof ctx.AddMentionProvider === "function") {
      ctx.AddMentionProvider({
        id: "subagents",
        label: T("mention.label"),
        icon: "checklist",
        prefix: "task:",
        query: (text, context) => mentionItems(text, context),
      });
    }
  } catch (e) {}

  // Composer strip and titlebar badge: optional contributions, so an older host keeps loading the rest.
  try {
    if (typeof ctx.AddSlot === "function") {
      ctx.AddSlot({
        id: "composer-strip",
        at: "composer.before",
        order: 10,
        render: (v, props) => view.composerStrip(v, props),
      });
    }
  } catch (e) {}
  try {
    if (typeof ctx.AddSlot === "function") {
      ctx.AddSlot({
        id: "titlebar-badge",
        at: "titlebar.end",
        order: 10,
        render: (v, props) => view.titlebarBadge(v, props),
      });
    }
  } catch (e) {}

  const SEGMENTS = [
    { id: "graph", icon: "branch" },
    { id: "tree", icon: "bullet-list" },
    { id: "time", icon: "clock" },
  ];
  function renderSettings(v) {
    return v.Memo("settings", `${prefs.Version()}:${i18n.Locale().id}`, () => {
      const items = SEGMENTS.map((item) => ({ id: item.id, icon: item.icon, label: T("mode." + item.id) }));
      function toggle(key, dflt) {
        return ui.switch({
          checked: dflt ? pref(key) !== false : pref(key) === true,
          label: T("settings." + key),
          onChange: (event) => {
            setPref(key, event.checked === true);
          },
        });
      }
      return ui.col({ w: "full", gap: 16 }, [
        ui.settingsList({ title: T("settings.section") }, [
          ui.settingsRow(
            { id: "view", title: T("settings.view"), description: T("settings.view.description") },
            ui.segmented({
              items: items,
              value: Model.modeOf(pref("mode")),
              label: T("settings.view"),
              onChange: (event) => {
                if (Model.MODES.includes(event.value)) {
                  setPref("mode", event.value);
                }
              },
            })
          ),
          ui.settingsRow({ id: "fold", title: T("settings.fold"), description: T("settings.fold.description") }, toggle("fold", false)),
          ui.settingsRow({ id: "autofit", title: T("settings.autofit"), description: T("settings.autofit.description") }, toggle("autofit", true)),
        ]),
        ui.settingsList({ title: T("settings.section.open") }, [
          ui.settingsRow({ id: "autoOpen", title: T("settings.autoOpen"), description: T("settings.autoOpen.description") }, toggle("autoOpen", true)),
          ui.settingsRow(
            { id: "narrowNoAutoOpen", title: T("settings.narrowNoAutoOpen"), description: T("settings.narrowNoAutoOpen.description") },
            toggle("narrowNoAutoOpen", true)
          ),
        ]),
        ui.settingsList({ title: T("settings.section.placement") }, [
          ui.settingsRow(
            { id: "composerStrip", title: T("settings.composerStrip"), description: T("settings.composerStrip.description") },
            toggle("composerStrip", true)
          ),
          ui.settingsRow(
            { id: "titlebarBadge", title: T("settings.titlebarBadge"), description: T("settings.titlebarBadge.description") },
            toggle("titlebarBadge", true)
          ),
        ]),
      ]);
    });
  }

  ctx.AddSettingsPage({
    id: "taskgraph",
    title: T("settings.title"),
    description: T("settings.description"),
    icon: "task",
    entries: [
      { id: "view", title: T("settings.view") },
      { id: "fold", title: T("settings.fold") },
      { id: "autofit", title: T("settings.autofit") },
      { id: "autoOpen", title: T("settings.autoOpen") },
      { id: "narrowNoAutoOpen", title: T("settings.narrowNoAutoOpen") },
      { id: "composerStrip", title: T("settings.composerStrip") },
      { id: "titlebarBadge", title: T("settings.titlebarBadge") },
    ],
    render: (v) => renderSettings(v),
  });
});
