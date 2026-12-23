// The routed session's family as the panel shows it: loading, live states, prompts and activity, kept up to date from
// server events and a visible-only poll. Every server call runs in a task; renders only read the fields here.

const Model = require("./model");
const Activity = require("./activity");
const Hierarchy = require("./hierarchy");
const Timeline = require("./timeline");

const POLL_SECONDS = 3;
// 启动时服务端可能还没就绪：首次加载失败后按这些间隔自动重试（秒），不用手动点重试
const LOAD_RETRY_DELAYS = [0.5, 1, 2, 3];
const SYNC_DEBOUNCE = 0.4;
const LIST_CONCURRENCY = 4;
const READ_CONCURRENCY = 6;
// Families kept though no surface shows them, so going back to one costs nothing.
const SPARE_FAMILIES = 3;
// A surface draws again right after `changed` fires: a family nobody asked for this long after is on no surface.
const UNSEEN_MS = 2000;
const CACHE_LIMIT = 1000;
const PROMPT_LIMIT = 4000;
const PROMPT_CACHE_SIZE = 2 * 1024 * 1024;
const PROMPT_RETRY_MS = 5000;
const SIDE_CHATS_TTL_MS = 30 * 1000;
// Side chats are found in the lists of all sessions: how many pages of 200 to go back at most.
const SIDE_CHAT_PAGES = 10;
const SIDE_CHAT_PAGE = 200;
// Tool history for the timeline: small pages, two sessions at a time, since one message can carry megabytes of output.
const TOOL_PAGE = 20;
const TOOL_PAGES = 50;
const TOOL_CONCURRENCY = 2;
const ROUND_LIMIT = 200;
const TIMING_RETRY_MS = 30 * 1000;

const FamilyModule = {};

function isTable(value) {
  return typeof value === "object" && value !== null;
}

function clearObject(map) {
  for (const key of Object.keys(map)) {
    delete map[key];
  }
}

function hasAny(map) {
  return Object.keys(map).length > 0;
}

function sameValue(a, b) {
  if (a === b) {
    return true;
  }
  if (!isTable(a) || !isTable(b)) {
    return false;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key) || !sameValue(a[key], b[key])) {
      return false;
    }
  }
  return true;
}

const INFO_KEYS = ["id", "parentID", "title", "agent", "model", "outcome", "tokens", "time", "metadata"];
function sameInfo(a, b) {
  return INFO_KEYS.every((key) => sameValue(a[key], b[key]));
}

/** The session an event or a record names: events say `sessionID`, records `id`. */
function idOf(data) {
  const id = isTable(data) ? (data.sessionID ?? data.id) : undefined;
  return typeof id === "string" ? id : undefined;
}

/** Changes when a session starts or ends a run: what was read for one stamp holds until the next. */
function stampOf(info) {
  const time = isTable(info) && isTable(info.time) ? info.time : {};
  return `${time.busy ?? 0}:${time.idle ?? 0}`;
}

/**
 * One family, from its root down:
 * { id, version, sessionId, asked, root?, infos, sideChats, running, attention, prompts, details, loading, failed,
 *   partial, stats?, refresh(), ensurePolling(sessionId), wantContent(), readContentFor(ids), getTree(),
 *   timingVersion, rounds, tools, wantRounds(), wantTools(id) }
 * `version` and `timingVersion` change with the data and are never shared by two families: they go in memo versions.
 * Structure and live states are kept for every family on screen; prompts and activity are read only while something
 * draws them (the panel, its popover and dialog, "Summarize subagents").
 */
function createFamily(hub, sessionId) {
  const { server, layout, system, options, fetch, encode, rememberPrompt, rememberDetail } = hub;

  const self = {
    id: hub.tick(),
    version: hub.tick(),
    sessionId: sessionId,
    // The sessions surfaces asked this family for: also one it does not list, such as an Evolve reviewer.
    asked: { [sessionId]: true },
    // When `changed` fired without a surface asking for this family since.
    missedAt: undefined,
    root: undefined,
    infos: {},
    sideChats: {},
    running: {},
    // Sessions waiting for the user's permission or answer.
    attention: {},
    prompts: hub.prompts,
    details: hub.details,
    // Timeline data, read only while that view asks for it: `{ [id]: { key, list } }` and `{ [id]: { calls, state } }`.
    timingVersion: hub.tick(),
    rounds: {},
    tools: {},
    loading: true,
    failed: false,
    partial: false,
    stats: undefined,
  };

  let generation = 0;
  let disposed = false;
  // The session whose panel drew this family last.
  let panelSession;
  let polling = false;
  let pollQueued = false;
  let firePending = false;
  let tree;
  let treeStale = true;
  let wordsShown;
  const { promptRetry, detailRetry, emptyAt } = hub;
  const partialFlags = { infos: false, hierarchy: false, sides: false, active: false, prompts: false, details: false };

  // An answer must not undo an event that came after its request: events are numbered, and a read keeps what is newer.
  let eventSeq = 0;
  const liveSeq = {};
  const usageSeq = {};

  // What the next sync has to do.
  const dirty = {};
  const activityDirty = {};
  let familyDirty = true;
  let loadLoud = true;
  // 首次加载服务端未就绪时的重试次数
  let loadAttempt = 0;
  let activeDue = false;
  let contentDue = false;
  let pollDue = false;
  let syncQueued = false;
  // Sessions that joined or left while the family was being listed; undefined outside a load.
  let meanwhile;

  function fire() {
    if (firePending || disposed) {
      return;
    }
    firePending = true;
    task.defer(() => {
      firePending = false;
      if (!disposed) {
        self.version = hub.tick();
        hub.pulse();
      }
    });
  }

  /** The tree's data changed. `fire` alone is for loading, failed and partial. */
  function touch() {
    treeStale = true;
    fire();
  }

  function setPartial(scope, failed) {
    if (partialFlags[scope] === failed) {
      return;
    }
    partialFlags[scope] = failed;
    const next = Object.values(partialFlags).includes(true);
    if (self.partial !== next) {
      self.partial = next;
      fire();
    }
  }

  function resetPartial() {
    for (const scope of Object.keys(partialFlags)) {
      partialFlags[scope] = false;
    }
    self.partial = false;
  }

  function panelShows() {
    try {
      return panelSession !== undefined && !hub.unseen(self) && layout.PanelState(options.panelId, panelSession) === "visible";
    } catch (e) {
      return false;
    }
  }

  // ----------------------------------------------------------------------------------------------------------------
  // Live states.

  function heldSession(id) {
    try {
      return hub.sessions.Get(id);
    } catch (e) {
      return undefined;
    }
  }

  function setMark(map, id, on) {
    if ((map[id] === true) === on) {
      return false;
    }
    if (on) {
      map[id] = true;
    } else {
      delete map[id];
    }
    return true;
  }

  /** An event's word on a session: whether it works, and whether it waits for the user. True when either changed. */
  function setLive(id, live, attention) {
    eventSeq += 1;
    liveSeq[id] = eventSeq;
    const running = setMark(self.running, id, live);
    return setMark(self.attention, id, attention) || running;
  }

  /** The server's active list, plus what this window holds of each session. */
  async function refreshActive(cancelled) {
    const since = eventSeq;
    const [json, err] = await fetch("/api/session/active");
    if (cancelled()) {
      return;
    }
    if (err || !isTable(json)) {
      setPartial("active", true);
      return;
    }
    const data = isTable(json.data) ? json.data : json;
    let changed = false;
    for (const id of Object.keys(self.infos)) {
      if (liveSeq[id] > since) {
        continue;
      }
      const value = data[id];
      const type = isTable(value) ? value.type : undefined;
      const held = heldSession(id);
      const attention = Activity.isAttention(type) || (!!held && Activity.isAttention(held.status));
      const listed =
        value !== undefined && value !== null && (!isTable(value) || type === undefined || type === null || type === "running" || type === "busy");
      const live = listed || attention || (!!held && held.busy === true);
      if (setMark(self.running, id, live)) {
        changed = true;
      }
      if (setMark(self.attention, id, attention)) {
        changed = true;
      }
    }
    setPartial("active", false);
    if (changed) {
      touch();
    }
  }

  // ----------------------------------------------------------------------------------------------------------------
  // Prompts and activity.

  /** `named`: only the subagents without a title of their own, whose name is their prompt wherever they are listed. */
  function duePrompts(named) {
    const now = system.Now();
    return Object.keys(self.infos).filter((id) => {
      if (self.sideChats[id] || (named && ((self.root && self.root.id === id) || !Model.genericTitle(self.infos[id].title)))) {
        return false;
      }
      const held = self.prompts[id];
      if (held !== undefined && (held !== "" || (!self.running[id] && emptyAt[id] === stampOf(self.infos[id])))) {
        return false;
      }
      return !(now - promptRetry[id] < PROMPT_RETRY_MS);
    });
  }

  async function readPrompts(ids, cancelled) {
    if (ids.length === 0) {
      return;
    }
    const stamps = ids.map((id) => stampOf(self.infos[id]));
    let hadError = false;
    const values = await Hierarchy.mapLimit(
      ids,
      READ_CONCURRENCY,
      async (id) => {
        const [json, err] = await fetch(`/api/session/${encode(id)}/message?type=user&order=asc&limit=1`);
        const list = !err && isTable(json) ? (json.data ?? json) : undefined;
        if (!isTable(list)) {
          hadError = true;
          return undefined;
        }
        for (const message of Object.values(list)) {
          if (isTable(message) && message.type === "user") {
            const text = Model.cleanPrompt(message.text, PROMPT_LIMIT);
            if (text !== "") {
              return text;
            }
          }
        }
        return "";
      },
      cancelled
    );
    if (cancelled()) {
      return;
    }
    let changed = false;
    const now = system.Now();
    ids.forEach((id, i) => {
      const value = values[i];
      if (value) {
        delete promptRetry[id];
        delete emptyAt[id];
        changed = rememberPrompt(id, value) || changed;
        return;
      }
      promptRetry[id] = now;
      if (value === "") {
        emptyAt[id] = stamps[i];
        if (self.prompts[id] === undefined) {
          self.prompts[id] = "";
          changed = true;
        }
      }
    });
    setPartial("prompts", hadError);
    if (changed) {
      touch();
    }
  }

  /** Never read, read before its last run changed, or (`tick`, `activityDirty`) still at work. */
  function dueDetails(tick) {
    const now = system.Now();
    return Object.keys(self.infos).filter((id) => {
      if (now - detailRetry[id] < PROMPT_RETRY_MS) {
        return false;
      }
      const held = self.details[id];
      const live = self.running[id] === true;
      return !held || held.live !== live || held.stamp !== stampOf(self.infos[id]) || (live && (tick || activityDirty[id] === true));
    });
  }

  async function readDetails(ids, cancelled) {
    if (ids.length === 0) {
      return;
    }
    const asked = ids.map((id) => ({ live: self.running[id] === true, stamp: stampOf(self.infos[id]) }));
    let hadError = false;
    const values = await Hierarchy.mapLimit(
      ids,
      READ_CONCURRENCY,
      async (id) => {
        const [json, err] = await fetch(`/api/session/${encode(id)}/message?type=assistant&order=desc&limit=4`);
        const list = !err && isTable(json) ? (json.data ?? json) : undefined;
        if (!isTable(list)) {
          hadError = true;
          return undefined;
        }
        const held = self.tools[id];
        if (held && !cancelled() && Timeline.absorb(held.calls, list)) {
          held.version += 1;
          fireTiming();
        }
        return Activity.read(list);
      },
      cancelled
    );
    if (cancelled()) {
      return;
    }
    let changed = false;
    const now = system.Now();
    ids.forEach((id, i) => {
      const raw = values[i];
      if (!raw) {
        detailRetry[id] = now;
        return;
      }
      delete detailRetry[id];
      const held = self.details[id];
      if (!held || !sameValue(held.raw, raw)) {
        changed = true;
      }
      rememberDetail(id, { raw: raw, live: asked[i].live, stamp: asked[i].stamp });
    });
    setPartial("details", hadError);
    if (changed) {
      touch();
    }
  }

  // ----------------------------------------------------------------------------------------------------------------
  // The family's members.

  /** Hangs a new session (a record, or an event's data) under its parent in `infos`. False when it is not of the family. */
  function join(data, infos, sideChats) {
    const id = idOf(data);
    const side = Model.sideChatOf(data);
    const isSide = side !== undefined && infos[side.parent] !== undefined;
    const parent = isSide ? side.parent : data.parentID;
    if (!id || id === parent || infos[id] || typeof parent !== "string" || !infos[parent] || Model.isEvolveReviewer(data)) {
      return false;
    }
    const info = Object.assign({}, data, { id: id, parentID: parent });
    // `session.created` carries no times: the record read next has them.
    if (!isTable(info.time)) {
      info.time = { created: system.Now() };
    }
    infos[id] = info;
    if (isSide) {
      sideChats[id] = true;
      rememberPrompt(id, Model.cleanPrompt(side.asked, PROMPT_LIMIT));
    }
    return true;
  }

  function drop(id) {
    delete self.infos[id];
    delete self.sideChats[id];
    delete self.running[id];
    delete self.attention[id];
    delete dirty[id];
    touch();
  }

  /** `info` with the token counts of a usage event that came after `since`. */
  function withNewerUsage(info, since) {
    const usage = usageSeq[info.id];
    return usage && usage.seq > since ? Object.assign({}, info, { tokens: usage.tokens }) : info;
  }

  /** Lists the whole family of `self.sessionId`. Resolves to false when it could not (or was cancelled). */
  async function load(quiet, cancelled) {
    const since = eventSeq;
    const news = { joined: [], left: {} };
    meanwhile = news;
    self.loading = true;
    self.failed = false;
    resetPartial();
    if (!quiet) {
      fire();
    }

    const trackedFetch = async (path) => {
      const result = await fetch(path);
      if (!cancelled() && result[1]) {
        setPartial("hierarchy", true);
      }
      return result;
    };

    const [root] = await Hierarchy.resolveRoot(trackedFetch, encode, self.sessionId);
    if (cancelled()) {
      return false;
    }
    if (!root) {
      const retryDelay = LOAD_RETRY_DELAYS[loadAttempt];
      if (retryDelay !== undefined && !disposed) {
        // 服务端可能还在启动：保持加载状态静默重试，期间不显示失败提示
        loadAttempt += 1;
        meanwhile = undefined;
        task.delay(retryDelay, () => {
          if (cancelled()) {
            return;
          }
          familyDirty = true;
          sync();
        });
        return false;
      }
      meanwhile = undefined;
      self.loading = false;
      self.failed = true;
      fire();
      return false;
    }
    loadAttempt = 0;
    const born = isTable(root.time) && typeof root.time.created === "number" ? root.time.created : Infinity;
    const [family, sides] = await Promise.all([
      Hierarchy.loadSessionFamily(trackedFetch, encode, root, LIST_CONCURRENCY, cancelled),
      hub.readSideChats(born),
    ]);
    if (cancelled()) {
      return false;
    }
    setPartial("sides", sides.failed);
    const infos = {};
    const sideChats = {};
    for (const info of family) {
      infos[info.id] = withNewerUsage(info, since);
    }
    for (const info of sides.items) {
      join(info, infos, sideChats);
    }
    for (const data of news.joined) {
      if (join(data, infos, sideChats)) {
        dirty[idOf(data)] = true;
        schedule();
      }
    }
    for (const id of Object.keys(news.left)) {
      delete infos[id];
      delete sideChats[id];
    }
    meanwhile = undefined;
    if (self.root && self.root.id !== root.id) {
      clearTiming();
    }
    self.root = infos[root.id] ?? root;
    self.infos = infos;
    self.sideChats = sideChats;
    for (const map of [self.running, self.attention]) {
      for (const id of Object.keys(map)) {
        if (!infos[id]) {
          delete map[id];
        }
      }
    }
    await refreshActive(cancelled);
    if (cancelled()) {
      return false;
    }
    self.loading = false;
    touch();
    hub.settle(self);
    return !cancelled();
  }

  /** Re-reads single members: their title, outcome, times and model. */
  async function readInfos(ids, cancelled) {
    const since = eventSeq;
    let hadError = false;
    const values = await Hierarchy.mapLimit(
      ids,
      LIST_CONCURRENCY,
      async (id) => {
        const [json, err] = await fetch(`/api/session/${encode(id)}`);
        const value = !err && isTable(json) ? (json.data ?? json) : undefined;
        if (!isTable(value)) {
          hadError = true;
          return undefined;
        }
        return value;
      },
      cancelled
    );
    if (cancelled()) {
      return;
    }
    setPartial("infos", hadError);
    ids.forEach((id, i) => {
      const value = values[i];
      const held = self.infos[id];
      if (!held || !isTable(value) || value.id !== id) {
        return;
      }
      if (Model.isEvolveReviewer(value)) {
        drop(id);
        return;
      }
      // A side chat keeps the parent the graph hangs it under.
      const info = Object.assign({}, withNewerUsage(value, since), { parentID: held.parentID });
      if (!sameInfo(held, info)) {
        self.infos[id] = info;
        if (self.root && self.root.id === id) {
          self.root = info;
        }
        touch();
      }
    });
  }

  // ----------------------------------------------------------------------------------------------------------------
  // Syncing: one loop per family, so two reads of the same thing never overlap and the older answer never wins.

  async function syncOnce(cancelled) {
    if (familyDirty) {
      const quiet = !loadLoud;
      familyDirty = false;
      loadLoud = false;
      activeDue = false;
      clearObject(dirty);
      if (!(await load(quiet, cancelled))) {
        return;
      }
    } else {
      const ids = Object.keys(dirty).filter((id) => self.infos[id]);
      const active = activeDue;
      clearObject(dirty);
      activeDue = false;
      if (ids.length > 0) {
        await readInfos(ids, cancelled);
      }
      if (active && !cancelled()) {
        await refreshActive(cancelled);
      }
      if (cancelled()) {
        return;
      }
    }
    const everything = contentDue || panelShows();
    const tick = pollDue;
    contentDue = false;
    pollDue = false;
    await readPrompts(duePrompts(!everything), cancelled);
    if (cancelled() || !everything) {
      return;
    }
    const due = dueDetails(tick);
    clearObject(activityDirty);
    await readDetails(due, cancelled);
  }

  let loopOf = -1;
  let again = false;
  function sync() {
    if (disposed) {
      return;
    }
    if (!self.loading && hub.unseen(self)) {
      // Reading for nobody: whoever shows it next loads it again.
      hub.drop(self);
      return;
    }
    if (loopOf === generation) {
      again = true;
      return;
    }
    const mine = generation;
    const cancelled = () => disposed || generation !== mine;
    loopOf = mine;
    again = false;
    task.spawn(async () => {
      try {
        while (true) {
          await syncOnce(cancelled);
          if (cancelled() || !again) {
            break;
          }
          again = false;
        }
      } finally {
        if (loopOf === mine) {
          loopOf = -1;
        }
      }
    });
  }

  function schedule() {
    if (!syncQueued) {
      syncQueued = true;
      task.delay(SYNC_DEBOUNCE, () => {
        syncQueued = false;
        sync();
      });
    }
  }

  self.start = function () {
    task.defer(sync);
  };

  /** Reads the family again without showing it as loading. */
  self.reload = function () {
    familyDirty = true;
    schedule();
  };

  self.dispose = function () {
    disposed = true;
    generation += 1;
  };

  self.refresh = function () {
    generation += 1;
    for (const id of Object.keys(self.infos)) {
      if (self.details[id]) {
        self.details[id].stamp = undefined;
      }
      delete promptRetry[id];
      delete detailRetry[id];
      delete emptyAt[id];
    }
    clearTiming();
    hub.forgetSideChats();
    familyDirty = true;
    loadLoud = true;
    loadAttempt = 0;
    contentDue = true;
    sync();
  };

  /** Asks for the prompts and activity still missing. Safe in a render: whatever draws them calls it. */
  let contentCheckedAt = -1;
  let quietUsage = false;
  self.wantContent = function () {
    if (quietUsage) {
      // Token counts that came while nothing showed them.
      quietUsage = false;
      touch();
    }
    const version = self.version;
    if (version === contentCheckedAt) {
      return;
    }
    contentCheckedAt = version;
    if (!contentDue && (duePrompts(false).length > 0 || dueDetails(false).length > 0)) {
      contentDue = true;
      // An event's own sync is already on its way, late enough for the server to have written the session's record.
      if (!syncQueued) {
        task.defer(sync);
      }
    }
  };

  /** Reads what is missing of these members, and resolves once it is in (or could not be read). */
  self.readContentFor = async function (ids) {
    const mine = generation;
    const cancelled = () => disposed || generation !== mine;
    const wanted = (id) => ids.includes(id);
    await Promise.all([
      readPrompts(duePrompts(false).filter(wanted), cancelled),
      readDetails(dueDetails(false).filter(wanted), cancelled),
    ]);
  };

  // ----------------------------------------------------------------------------------------------------------------
  // Server events.

  function refreshMember(id) {
    dirty[id] = true;
    activeDue = true;
    schedule();
  }

  function onStart(event) {
    const id = idOf(event.data);
    if (id && self.infos[id] && setLive(id, true, self.attention[id] === true)) {
      touch();
      refreshMember(id);
    }
  }
  function onSettle(event) {
    const id = idOf(event.data);
    if (id && self.infos[id]) {
      if (setLive(id, false, false)) {
        touch();
      }
      refreshMember(id);
    }
  }
  function onChange(event) {
    const id = idOf(event.data);
    if (id && self.infos[id]) {
      dirty[id] = true;
      schedule();
    }
  }
  function onStatus(event) {
    const data = event.data;
    const id = idOf(data);
    if (!id || !self.infos[id] || !isTable(data.status)) {
      return;
    }
    const type = data.status.type;
    const live = type !== "idle";
    // The server's "busy" does not say that a permission is pending; the window may know.
    const held = live && !Activity.isAttention(type) ? heldSession(id) : undefined;
    if (setLive(id, live, Activity.isAttention(type) || (!!held && Activity.isAttention(held.status)))) {
      touch();
      refreshMember(id);
    }
  }
  function onUsage(event) {
    const data = event.data;
    const id = idOf(data);
    if (!id || (!self.infos[id] && !meanwhile)) {
      return;
    }
    if (!isTable(data.tokens)) {
      onChange(event);
      return;
    }
    eventSeq += 1;
    usageSeq[id] = { seq: eventSeq, tokens: data.tokens };
    const info = self.infos[id];
    if (!info || sameValue(info.tokens, data.tokens)) {
      return;
    }
    self.infos[id] = Object.assign({}, info, { tokens: data.tokens });
    if (self.root && self.root.id === id) {
      self.root = self.infos[id];
    }
    // Only the panel shows tokens and activity: closed, they wait for it. A surface that drew the last change counts
    // too, for a panel the host shows in its narrow layout or a popover on its own.
    if (panelShows() || contentCheckedAt === self.version) {
      touch();
      activityDirty[id] = true;
      contentDue = true;
      schedule();
    } else {
      quietUsage = true;
    }
  }
  function onJoin(data) {
    if (meanwhile) {
      meanwhile.joined.push(data);
    }
    if (join(data, self.infos, self.sideChats)) {
      touch();
      refreshMember(idOf(data));
    }
  }
  function onCreated(event) {
    const data = event.data;
    if (!isTable(data) || typeof data.parentID !== "string") {
      return;
    }
    onJoin(data);
  }
  function onRemoved(event) {
    const id = idOf(event.data);
    if (id && (self.infos[id] || meanwhile)) {
      if (meanwhile) {
        meanwhile.left[id] = true;
      }
      if (self.infos[id]) {
        if (id === self.sessionId && self.root && self.root.id !== id) {
          self.sessionId = self.root.id;
        }
        self.reload();
      }
    }
  }
  function onMetadata(event) {
    const data = event.data;
    const id = idOf(data);
    if (!id) {
      return;
    }
    if (Model.isEvolveReviewer(data)) {
      // A member marked as an Evolve reviewer leaves the family.
      if (meanwhile) {
        meanwhile.left[id] = true;
      }
      if (self.infos[id]) {
        drop(id);
      }
      return;
    }
    if (!self.infos[id] && Model.sideChatOf(data)) {
      onJoin(data);
      return;
    }
    onChange(event);
  }

  function onSession(session) {
    const id = session.id;
    const attention = Activity.isAttention(session.status);
    const live = session.busy === true || attention;
    if (self.infos[id] && ((self.running[id] === true) !== live || (self.attention[id] === true) !== attention)) {
      setLive(id, live, attention);
      touch();
      refreshMember(id);
    }
  }

  self.on = { start: onStart, settle: onSettle, change: onChange, status: onStatus, usage: onUsage, created: onCreated, removed: onRemoved, metadata: onMetadata, session: onSession };

  /** Polls the activity of running sessions every 3 s while the panel shows; stops as soon as it doesn't. */
  self.ensurePolling = function (session) {
    panelSession = session;
    if (polling || pollQueued || disposed) {
      return;
    }
    pollQueued = true;
    task.defer(async () => {
      pollQueued = false;
      if (polling || disposed) {
        return;
      }
      polling = true;
      // What went by while the panel was closed.
      pollDue = true;
      contentDue = true;
      sync();
      let tick = 0;
      while (!disposed) {
        await task.wait(POLL_SECONDS);
        if (disposed || !panelShows()) {
          break;
        }
        if (!hub.routes(self)) {
          // Nothing else tells when a panel beside the routed session closes: one still there asks again.
          hub.pulse();
        }
        tick += 1;
        const live = hasAny(self.running);
        if (live) {
          pollDue = true;
        }
        if (live || tick % 5 === 0) {
          activeDue = true;
        }
        if (!syncQueued && (activeDue || duePrompts(false).length > 0 || dueDetails(false).length > 0)) {
          sync();
        }
      }
      polling = false;
    });
  };
  // ----------------------------------------------------------------------------------------------------------------
  // Timeline data.

  let timingPending = false;
  let timingGen = 0;
  let roundsBusy = false;
  let toolWorkers = 0;
  const toolQueue = [];

  function fireTiming() {
    if (timingPending || disposed) {
      return;
    }
    timingPending = true;
    task.defer(() => {
      timingPending = false;
      if (!disposed) {
        self.timingVersion = hub.tick();
        hub.timing.Fire();
      }
    });
  }

  function clearTiming() {
    timingGen += 1;
    self.rounds = {};
    self.tools = {};
    toolQueue.length = 0;
  }

  function isLive(id) {
    return self.running[id] === true;
  }

  function roundKey(info) {
    return isTable(info.time) && typeof info.time.idle === "number" ? info.time.idle : 0;
  }
  function dueRounds() {
    const now = system.Now();
    return Object.keys(self.infos).filter((id) => {
      const held = self.rounds[id];
      const key = roundKey(self.infos[id]);
      return key > 0 && (!held || held.key !== key) && !(held && held.retryAt > now);
    });
  }

  async function readRounds(id) {
    const info = self.infos[id];
    if (!info) {
      return undefined;
    }
    const read = async (type) => {
      const [json, err] = await fetch(`/api/session/${encode(id)}/message?type=${type}&order=desc&limit=${ROUND_LIMIT}`);
      return !err && isTable(json) && Array.isArray(json.data) ? json.data : undefined;
    };
    const idles = await read("idle");
    if (!idles) {
      return undefined;
    }
    let wakes = [];
    if (idles.length > 1) {
      const [asked, woken] = [await read("user"), await read("synthetic")];
      if (!asked || !woken) {
        return undefined;
      }
      wakes = asked.concat(woken);
    }
    return Timeline.roundsOf(info, idles, wakes, idles.length >= ROUND_LIMIT);
  }

  /** Reads when each session of the family worked, for those whose last `idle` is not read yet. Safe in a render. */
  self.wantRounds = function () {
    if (roundsBusy || disposed || dueRounds().length === 0) {
      return;
    }
    roundsBusy = true;
    task.defer(async () => {
      const mine = timingGen;
      const cancelled = () => disposed || timingGen !== mine;
      const due = dueRounds();
      const keys = due.map((id) => roundKey(self.infos[id]));
      let lists = [];
      try {
        lists = await Hierarchy.mapLimit(due, READ_CONCURRENCY, readRounds, cancelled);
      } finally {
        roundsBusy = false;
      }
      if (cancelled()) {
        // The family changed meanwhile: the next draw asks again.
        fireTiming();
        return;
      }
      due.forEach((id, i) => {
        const list = lists[i];
        const held = self.rounds[id];
        self.rounds[id] = list
          ? { key: keys[i], list: list }
          : { key: held ? held.key : undefined, list: held ? held.list : undefined, retryAt: system.Now() + TIMING_RETRY_MS };
      });
      fireTiming();
    });
  };

  /**
   * Oldest first until the whole history was read once. After that newest first, down to where that read ended
   * (`held.mark`, the newest message it saw) and to every call that was still open.
   */
  async function readTools(id, held, cancelled) {
    const mark = held.mark;
    let open = mark === undefined ? [] : Object.keys(held.calls).filter((call) => held.calls[call][1] === undefined);
    let cursor;
    let newest = mark;
    const used = {};
    for (let n = 0; n < TOOL_PAGES; n++) {
      const next = cursor === undefined ? `&order=${mark === undefined ? "asc" : "desc"}` : `&cursor=${encode(cursor)}`;
      const [json, err] = await fetch(`/api/session/${encode(id)}/message?type=assistant&limit=${TOOL_PAGE}${next}`);
      if (cancelled()) {
        return false;
      }
      if (err || !isTable(json) || !Array.isArray(json.data)) {
        return false;
      }
      if (Timeline.absorb(held.calls, json.data)) {
        held.version += 1;
        fireTiming();
      }
      const span = Timeline.spanOf(json.data);
      if (span) {
        newest = Math.max(newest ?? 0, span[1]);
      }
      if (open.length > 0) {
        const seen = Timeline.callIds(json.data);
        open = open.filter((call) => !seen[call]);
      }
      cursor = isTable(json.cursor) ? json.cursor.next : undefined;
      const reached = mark !== undefined && span !== undefined && span[0] < mark && open.length === 0;
      if (reached || json.data.length < TOOL_PAGE || typeof cursor !== "string" || used[cursor]) {
        held.mark = newest;
        return true;
      }
      used[cursor] = true;
    }
    return true;
  }
  async function toolWorker() {
    while (toolQueue.length > 0 && !disposed) {
      const id = toolQueue.shift();
      const held = self.tools[id];
      if (!held) {
        continue;
      }
      const mine = timingGen;
      const live = isLive(id);
      held.stamp = stampOf(self.infos[id]);
      let ok = false;
      try {
        ok = await readTools(id, held, () => disposed || timingGen !== mine);
      } catch (e) {
        ok = false;
      }
      held.state = ok ? (live ? "live" : "done") : "failed";
      held.retryAt = system.Now() + TIMING_RETRY_MS;
    }
    toolWorkers -= 1;
  }

  /**
   * Reads a session's tool calls once, and what is new once more each time it settles (the poll adds the newest ones
   * meanwhile). Safe in a render: only the rows that are drawn ask.
   */
  self.wantTools = function (id) {
    let held = self.tools[id];
    if (!held) {
      held = { calls: {}, version: 0, state: "new" };
      self.tools[id] = held;
    } else if (held.state === "queued") {
      return;
    } else if (held.state === "done") {
      if (isLive(id)) {
        held.state = "live";
        return;
      }
      if (held.stamp === stampOf(self.infos[id])) {
        return;
      }
      // It ran again while nothing drew it.
    } else if (held.state === "live" && isLive(id)) {
      return;
    } else if (held.state === "failed" && held.retryAt > system.Now()) {
      return;
    }
    held.state = "queued";
    toolQueue.push(id);
    if (toolWorkers < TOOL_CONCURRENCY) {
      toolWorkers += 1;
      task.defer(toolWorker);
    }
  };

  /** The task tree, the same object until the family's data or the language changes. Pure: safe in a render. */
  self.getTree = function () {
    // Read even when nothing changed: it is what redraws a surface that shows the tree.
    hub.changed.Version();
    const words = hub.words();
    if (words !== wordsShown) {
      wordsShown = words;
      treeStale = true;
    }
    if (!treeStale) {
      return tree;
    }
    treeStale = false;
    const root = self.root;
    if (!root) {
      tree = undefined;
      self.stats = undefined;
      return undefined;
    }
    const details = {};
    for (const id of Object.keys(self.infos)) {
      const held = self.details[id];
      if (held || self.attention[id]) {
        details[id] = Activity.describe(held ? held.raw : Activity.NOTHING, self.running[id] === true, words.activity, self.attention[id] === true);
      }
    }
    tree = Model.buildTaskTree({
      root: self.infos[root.id] ?? root,
      sessions: Object.values(self.infos),
      summaries: self.prompts,
      running: self.running,
      attention: self.attention,
      sideChats: self.sideChats,
      details: details,
      words: words.tree,
    });
    self.stats = Model.collectStats(tree, false);
    return tree;
  };

  return self;
}

/**
 * The families on screen, one per root:
 * { changed (ScriptSignal: some family changed), timing (ScriptSignal: rounds or tool calls were read),
 *   of(sessionId), find(sessionId), dropped (ScriptSignal: a family is gone) }
 * options: { panelId, t(key, args?), onSubagent?(parentId, data) }
 */
FamilyModule.new = function (ctx, options) {
  const server = ctx.GetService("Server");
  const sessions = ctx.GetService("Sessions");
  const system = ctx.GetService("System");
  const i18n = ctx.GetService("I18n");
  const T = options.t;

  const store = { changed: ctx.CreateSignal(), timing: ctx.CreateSignal(), dropped: ctx.CreateSignal() };
  let families = [];
  let disposed = false;
  let ticks = 0;

  const hub = {
    options: options,
    server: server,
    sessions: sessions,
    layout: ctx.GetService("Layout"),
    system: system,
    changed: store.changed,
    timing: store.timing,
    // Prompts ("" once read and found empty) and details ({ raw, live, stamp }) by session: they outlive their family.
    prompts: {},
    details: {},
    promptRetry: {},
    detailRetry: {},
    emptyAt: {},
    tick: () => (ticks += 1),
  };

  /** Resolves to `[json, err]`. */
  async function fetch(path) {
    let response;
    try {
      response = await server.RequestAsync("GET", path);
    } catch (e) {
      return [undefined, String(e)];
    }
    if (response.ok) {
      return [response.json, undefined];
    }
    return [undefined, response.error ?? String(response.status)];
  }
  hub.fetch = fetch;
  hub.encode = (text) => server.EncodeUri(text);

  // ----------------------------------------------------------------------------------------------------------------
  // Caches. What a kept family has is never thrown away for room: it would be read again at once.

  const isKept = (id) => families.some((family) => family.infos[id] !== undefined);

  const promptSizes = new Map();
  let promptChars = 0;
  hub.rememberPrompt = function (id, value) {
    if (typeof value !== "string" || value === "") {
      return false;
    }
    const text = value.length > PROMPT_LIMIT ? value.slice(0, PROMPT_LIMIT) : value;
    const changed = hub.prompts[id] !== text;
    promptChars += text.length - (promptSizes.get(id) ?? 0);
    promptSizes.delete(id);
    promptSizes.set(id, text.length);
    hub.prompts[id] = text;
    if (promptChars > PROMPT_CACHE_SIZE) {
      for (const [old, size] of Array.from(promptSizes)) {
        if (promptChars <= PROMPT_CACHE_SIZE) {
          break;
        }
        if (old !== id && !isKept(old)) {
          promptSizes.delete(old);
          promptChars -= size;
          delete hub.prompts[old];
        }
      }
    }
    return changed;
  };

  let detailCount = 0;
  hub.rememberDetail = function (id, value) {
    if (hub.details[id] === undefined) {
      detailCount += 1;
      if (detailCount > CACHE_LIMIT) {
        for (const old of Object.keys(hub.details)) {
          if (!isKept(old)) {
            delete hub.details[old];
            detailCount -= 1;
          }
        }
      }
    }
    hub.details[id] = value;
  };

  let words;
  /** The words a tree is built with: the same object until the language changes. */
  hub.words = function () {
    const locale = i18n.Locale().id;
    if (words && words.locale === locale) {
      return words;
    }
    const active = {};
    const done = {};
    for (const category of Activity.CATEGORIES) {
      active[category] = T("activity.active." + category);
      done[category] = T("activity.done." + category);
    }
    words = {
      locale: locale,
      activity: { active: active, done: done, thinking: T("activity.thinking"), attention: T("attention") },
      tree: {
        main: T("kind.main"),
        subagent: T("kind.subagent"),
        side: T("kind.side"),
        untitled: T("untitled"),
        noPrompt: T("prompt.none"),
        mainSession: T("main.session"),
      },
    };
    return words;
  };

  // ----------------------------------------------------------------------------------------------------------------
  // Side chats: one read of the lists serves every family at least as young as the one it was made for.

  let sideRead;
  function isSettledBefore(info, since) {
    const time = isTable(info) && isTable(info.time) ? info.time : {};
    return Math.max(time.created ?? 0, time.updated ?? 0) < since;
  }

  async function listSideChats(archived, since) {
    const out = [];
    const used = {};
    let path = `/api/session?archived=${archived}&limit=${SIDE_CHAT_PAGE}&order=desc`;
    for (let n = 0; n < SIDE_CHAT_PAGES && !disposed; n++) {
      const [json, err] = await fetch(path);
      if (err || !isTable(json) || !isTable(json.data)) {
        return { items: out, failed: true };
      }
      const page = Object.values(json.data);
      for (const info of page) {
        if (isTable(info) && typeof info.id === "string" && Model.sideChatOf(info)) {
          out.push(info);
        }
      }
      const cursor = isTable(json.cursor) ? json.cursor.next : undefined;
      if (page.length < SIDE_CHAT_PAGE || typeof cursor !== "string" || cursor === "" || used[cursor] || isSettledBefore(page[page.length - 1], since)) {
        break;
      }
      used[cursor] = true;
      path = `/api/session?cursor=${hub.encode(cursor)}`;
    }
    return { items: out, failed: false };
  }

  /**
   * Resolves to `{ items, failed }`: every side chat that can belong to a family created at `since` (private forks that
   * name their parent in metadata). The lists come newest first, so a page that ends before `since` has the last ones.
   */
  hub.readSideChats = function (since) {
    if (sideRead && sideRead.since <= since && (sideRead.at === undefined || system.Now() - sideRead.at < SIDE_CHATS_TTL_MS)) {
      return sideRead.answer;
    }
    const read = { since: since, at: undefined, answer: undefined };
    sideRead = read;
    read.answer = Promise.all([listSideChats("true", since), listSideChats("false", since)]).then((lists) => {
      const failed = lists.some((list) => list.failed);
      read.at = system.Now();
      if (failed && sideRead === read) {
        sideRead = undefined;
      }
      return { items: lists[0].items.concat(lists[1].items), failed: failed };
    });
    return read.answer;
  };
  hub.forgetSideChats = function () {
    sideRead = undefined;
  };

  // ----------------------------------------------------------------------------------------------------------------
  // Which families are kept.

  function holds(family, id) {
    return family.infos[id] !== undefined || family.asked[id] === true;
  }

  /** The family that has this session, if one is kept. */
  store.find = function (id) {
    if (typeof id !== "string") {
      return undefined;
    }
    return families.find((family) => family.infos[id] !== undefined) ?? families.find((family) => family.asked[id] === true);
  };

  hub.routes = function (family) {
    const routed = sessions.Routed();
    return !!routed && holds(family, routed.id);
  };
  /** No surface shows it. The routed session's is never that: menus and mentions use it too. */
  hub.unseen = function (family) {
    return family.missedAt !== undefined && system.Now() - family.missedAt > UNSEEN_MS && !hub.routes(family);
  };

  hub.drop = function (family) {
    if (!families.includes(family)) {
      return;
    }
    families = families.filter((other) => other !== family);
    family.dispose();
    store.dropped.Fire(family);
  };

  /** Redraws the surfaces, and with that finds out which families they show. */
  hub.pulse = function () {
    const now = system.Now();
    for (const family of families) {
      family.missedAt = family.missedAt ?? now;
    }
    const unseen = families.filter(hub.unseen);
    // Half a family is worth nothing to anybody.
    unseen.filter((family) => family.loading).forEach(hub.drop);
    const spare = unseen.filter((family) => !family.loading).sort((a, b) => a.missedAt - b.missedAt);
    spare.slice(0, Math.max(0, spare.length - SPARE_FAMILIES)).forEach(hub.drop);
    store.changed.Fire();
  };

  /** A family is in: two sessions asked for before either was known can turn out to share it. */
  hub.settle = function (family) {
    for (const other of families.slice()) {
      if (other !== family && other.root && other.root.id === family.root.id) {
        Object.assign(family.asked, other.asked);
        hub.drop(other);
      }
    }
  };

  let routedId;
  /**
   * The family of `sessionId`, loading it when none has it. For renders: whatever shows a family asks for it each time it
   * draws, after reading `changed`. Undefined without a session.
   */
  store.of = function (sessionId) {
    if (typeof sessionId !== "string" || sessionId === "") {
      return undefined;
    }
    const routed = sessions.Routed();
    const now = routed ? routed.id : undefined;
    if (now !== routedId) {
      routedId = now;
      // The family left behind may have no other sign that nobody shows it.
      task.defer(() => {
        if (!disposed) {
          hub.pulse();
        }
      });
    }
    let family = store.find(sessionId);
    if (!family) {
      family = createFamily(hub, sessionId);
      families = families.concat([family]);
      family.start();
      return family;
    }
    const back = family.missedAt !== undefined && system.Now() - family.missedAt > UNSEEN_MS;
    const first = !family.asked[sessionId];
    family.missedAt = undefined;
    family.asked[sessionId] = true;
    if (sessionId === now) {
      family.sessionId = sessionId;
    }
    // What could not be read is tried again when a session is opened, not on every draw.
    if ((back || first) && !family.loading && (family.failed || family.partial)) {
      family.reload();
    }
    return family;
  };

  // ----------------------------------------------------------------------------------------------------------------
  // Server events, heard once for all families.

  const tell = (name) => (event) => {
    for (const family of families) {
      family.on[name](event);
    }
  };
  function noteSideChat(event) {
    if (isTable(event.data) && Model.sideChatOf(event.data)) {
      // The list read before does not have it.
      hub.forgetSideChats();
    }
  }

  // Narrow prefixes keep the text/reasoning delta firehose out of the script.
  server.OnEvent("session.execution.started").Connect(tell("start"));
  server.OnEvent("session.execution.succeeded").Connect(tell("settle"));
  server.OnEvent("session.execution.failed").Connect(tell("settle"));
  server.OnEvent("session.execution.interrupted").Connect(tell("settle"));
  server.OnEvent("session.idle").Connect(tell("settle"));
  server.OnEvent("session.status").Connect(tell("status"));
  server.OnEvent("session.created").Connect((event) => {
    noteSideChat(event);
    tell("created")(event);
    const data = event.data;
    if (options.onSubagent && isTable(data) && typeof data.parentID === "string") {
      options.onSubagent(data.parentID, data);
    }
  });
  for (const type of ["session.deleted", "session.archived"]) {
    server.OnEvent(type).Connect((event) => {
      hub.forgetSideChats();
      tell("removed")(event);
    });
  }
  server.OnEvent("session.renamed").Connect(tell("change"));
  server.OnEvent("session.metadata.updated").Connect((event) => {
    noteSideChat(event);
    tell("metadata")(event);
  });
  server.OnEvent("session.usage.updated").Connect(tell("usage"));
  server.Connected.Connect((up) => {
    if (up) {
      hub.forgetSideChats();
      families.forEach((family) => family.reload());
    }
  });
  // Sessions this window holds report `busy` and what they wait for at once, before any event round trip.
  sessions.Changed.Connect(tell("session"));

  ctx.Disposing.Connect(() => {
    disposed = true;
    families.forEach((family) => family.dispose());
    families = [];
  });

  return store;
};

module.exports = FamilyModule;
