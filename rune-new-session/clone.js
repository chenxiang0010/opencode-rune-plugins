// 克隆仓库 —— rune-new-session 的克隆模块（窗口部分）
//
// 由 init.js 通过 setupClone(ctx, hooks) 装配：粘贴 git 地址 → 克隆到指定父目录 →
// 登记项目并交给 hooks.openProject(serverKey, dir) 开一个新会话。

const ui = require("@opencode/ui");

// 默认克隆到哪个父目录（store 里没有值时用这个）
const DEFAULT_PARENT = "D:\\code";
// git 最长跑多久（秒），大仓库留足时间
const CLONE_TIMEOUT = 1800;
// 浅克隆勾上时默认取最近几层提交
const DEFAULT_DEPTH = "1";

// 从仓库地址里推断目录名：取最后一段，去掉 .git 和结尾斜杠
function repoName(url) {
  const clean = String(url || "").trim().replace(/[\\/]+$/, "");
  if (!clean) return "";
  const last = clean.split(/[\\/:]+/).pop() || "";
  return last.endsWith(".git") ? last.slice(0, -4) : last;
}

// 拼出目标路径，避免重复分隔符。Windows 用反斜杠，WSL 用正斜杠
function joinPath(parent, name) {
  const p = String(parent || "").replace(/[\\/]+$/, "");
  const sep = p.indexOf("\\") >= 0 || /^[A-Za-z]:/.test(p) ? "\\" : "/";
  return p + sep + name;
}

// 给 shell 用的单引号转义（WSL 里跑 git 要拼命令行）
function shQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

// git clone --progress 的阶段名 → i18n key 后缀
const PROGRESS_PHASES = {
  "Enumerating objects": "enumerate",
  "Counting objects": "count",
  "Compressing objects": "compress",
  "Receiving objects": "receive",
  "Resolving deltas": "deltas",
  "Updating files": "update",
};

// git 只报当前阶段的百分比，不报总进度。
// 按经验把各阶段折到一条总进度上：接收对象占大头（5%~80%），其余阶段只占一点。
function overallPercent(p) {
  if (!p) return 0;
  const pct = p.pct === null ? 0 : p.pct;
  let v;
  switch (p.phase) {
    case "enumerate": v = 1; break;
    case "count": v = 2; break;
    case "compress": v = 3; break;
    case "receive": v = 5 + pct * 0.75; break;
    case "deltas": v = 80 + pct * 0.15; break;
    case "update": v = 95 + pct * 0.05; break;
    default: v = 0;
  }
  return Math.max(0, Math.min(100, v));
}

// 由 rune-new-session 的 init.js 调用：传入插件 ctx 和 hooks（openProject 负责开新会话）
module.exports = function setupClone(ctx, hooks) {
  const workspace = ctx.GetService("Workspace");
  const proc = ctx.GetService("Process");
  const toast = ctx.GetService("Toast");
  const server = ctx.GetService("Server");
  const store = ctx.GetService("Store");
  const dialog = ctx.GetService("Dialog");
  const i18n = ctx.GetService("I18n");
  const servers = ctx.GetService("Servers");

  // 取当前界面语言的文案。key 缺失时 I18n.T 会回退到 locales/en.json，再不行返回 key 本身
  function t(key, args) {
    return i18n.T(key, args);
  }

  // 父目录存在插件自己的 store 里，重启后还记得
  const parentDir = store.Value("parentDir", DEFAULT_PARENT);
  // WSL 各发行版各自的父目录：{ "wsl:archlinux": "/home/xxx/code" }
  const parentDirs = store.Value("parentDirs", {});
  // 浅克隆开关和层数，跟父目录一样记在 store 里
  const depthOn = store.Value("depthOn", false);
  const depthSaved = store.Value("depth", DEFAULT_DEPTH);
  // 输入框内容由宿主保管，热重载不丢
  const editor = ctx.CreateEditor("");
  // 浅克隆层数的输入框。setup 里第 n 个 editor 热重载后还是同一个字段
  const depthEditor = ctx.CreateEditor(depthSaved.Get());
  // 自己发信号，让渲染重建（克隆状态变了要重画）
  const changed = ctx.CreateSignal();

  // 克隆是否在跑，按钮靠它禁用
  let running = false;
  // 克隆成功关窗时置真，避免 onDismiss 又把新建会话弹窗打开
  let succeeded = false;
  // 一行状态文字，显示在输入框下面
  let status = "";
  // 状态是不是失败。不用文案判断（换了语言就认不出来了）
  let statusFailed = false;
  // git 当前进度：{ phase, pct, detail }；null 表示还没收到进度
  let progress = null;

  // 克隆目标服务器：local 或 wsl:<distro>，由 open(serverKey) 传入
  let serverKey = "";
  // WSL 服务器的 home 缓存，键是服务器 key
  const homeCache = Object.create(null);
  // 探 home 的请求序号，防止旧结果覆盖新服务器
  let homeSeq = 0;

  // 从服务器 key 判断类型：local、wsl，其它（远程服务器）返回空串
  function serverKind(key) {
    if (key === "local") return "local";
    if (String(key || "").indexOf("wsl:") === 0) return "wsl";
    return "";
  }

  // 异步探 WSL 服务器的 home，探到后刷新界面
  function ensureHome(key) {
    if (serverKind(key) !== "wsl" || homeCache[key]) return;
    const seq = ++homeSeq;
    Promise.resolve(hooks.resolveServerHome(key, "")).then(function (home) {
      if (seq !== homeSeq) return;
      if (home) homeCache[key] = home;
      if (key === serverKey) changed.Fire();
    }).catch(function () {});
  }

  // 当前克隆目标的环境描述；服务器不支持（或还没选）时返回 null
  function currentEnv() {
    const kind = serverKind(serverKey);
    if (!kind) return null;
    return {
      key: serverKey,
      kind: kind,
      distro: kind === "wsl" ? serverKey.slice(4) : "",
      home: homeCache[serverKey] || null,
      serverKey: serverKey,
    };
  }

  // 某台服务器的默认父目录：Windows 是 D:\code，WSL 是 ~/code
  function defaultParent(env) {
    if (env && env.kind === "wsl") return (env.home ? env.home.replace(/\/+$/, "") : "~") + "/code";
    return DEFAULT_PARENT;
  }

  // 当前服务器该克隆到哪：自己设过的 > 默认
  function parentFor(env) {
    if (!env) return DEFAULT_PARENT;
    if (env.kind === "local") return parentDir.Get() || DEFAULT_PARENT;
    const saved = parentDirs.Get()[env.key];
    return saved || defaultParent(env);
  }

  // 记下某台服务器的父目录
  function setParentFor(env, dir) {
    if (!env) return;
    if (env.kind === "local") {
      parentDir.Set(dir);
      return;
    }
    const next = Object.assign({}, parentDirs.Get());
    next[env.key] = dir;
    parentDirs.Set(next);
  }

  // 浅克隆层数：开关没开返回 0（全量克隆），开了返回正整数，填错返回 -1
  function cloneDepth() {
    if (!depthOn.Get()) return 0;
    const n = parseInt(String(depthEditor.Text() || "").trim(), 10);
    if (!isFinite(n) || n < 1) return -1;
    return n;
  }

  // 勾上/取消浅克隆。刚勾上时输入框是空的，填回默认的 1 层
  function setDepthOn(on) {
    if (running) return;
    depthOn.Set(!!on);
    if (on && !String(depthEditor.Text() || "").trim()) depthEditor.SetText(DEFAULT_DEPTH);
    changed.Fire();
  }

  // 换父目录：本机用系统选择框，WSL 没这通道，弹个输入框让用户填
  async function pickParent() {
    const env = currentEnv();
    if (!env) return;
    if (env.kind === "wsl") {
      const typed = await dialog.PromptAsync({
        title: t("pickDir.title"),
        initial: parentFor(env),
        placeholder: "~/code",
        confirmLabel: t("pickDir.ok"),
        cancelLabel: t("dialog.cancel"),
      });
      if (typed && String(typed).trim()) {
        setParentFor(env, String(typed).trim());
        changed.Fire();
      }
      return;
    }
    const dir = await workspace.PickDirectoryAsync({ title: t("pickDir.title") });
    if (dir) {
      setParentFor(env, dir);
      changed.Fire();
    }
  }

  // 打开克隆弹窗，清掉上次的状态文字。
  // 传了 serverKey 就用它（新建会话弹窗里选中的服务器）；不传就用当前选中的或窗口当前服务器
  function openCloneDialog(key) {
    const want = key
      ? String(key)
      : (hooks.currentServerKey() || servers.Current() || "local");
    serverKey = want;
    succeeded = false;
    ensureHome(serverKey);
    status = "";
    statusFailed = false;
    // 克隆没在跑就清掉上次的进度条；在跑的话保留，别一重开就跳回 0
    if (!running) progress = null;
    // 语言变了的话弹窗标题还是旧的，开之前重注册一次
    if (registeredLocale !== i18n.Locale().id) registerAll();
    changed.Fire();
    dialog.Open("clone");
    // 弹窗画完再抢焦点，输入框直接能打字（窗口脚本没有 setTimeout，用宿主的帧时钟）
    task.defer(function () {
      editor.Focus();
    });
  }

  // 把克隆出来的目录登记成项目（服务端行为，已实测）；开新会话交给 rune-new-session 的 openProject
  async function registerProject(env, dir) {
    try {
      // 带上 server 才是那台服务器上的目录
      await server.RequestAsync(
        "GET",
        "/api/location?location%5Bdirectory%5D=" + encodeURIComponent(dir),
        undefined,
        { server: env.serverKey },
      );
    } catch (e) {
      // 登记失败不影响打开目录，只是侧栏可能不出现这个项目
    }
  }

  // 解析一行 git 进度输出，更新 progress 并重绘。
  // 只在阶段或百分比真变了才 Fire，git 一次刷很多行时不会反复重画。
  function applyProgress(raw) {
    const line = String(raw || "").trim();
    if (!line) return;

    // 开头那句 "Cloning into 'x'..." 没有百分比，当作「连接仓库」
    if (/^Cloning into /.test(line)) {
      if (!progress || progress.phase !== "connecting") {
        progress = { phase: "connecting", pct: null, detail: "" };
        changed.Fire();
      }
      return;
    }

    const m = /^(?:remote:\s*)?(Enumerating objects|Counting objects|Compressing objects|Receiving objects|Resolving deltas|Updating files):\s*(?:(\d{1,3})%)?\s*(.*)$/.exec(line);
    if (!m) return;

    const phase = PROGRESS_PHASES[m[1]];
    let pct = m[2] === undefined ? null : Number(m[2]);
    let detail = m[3] || "";
    // 「Enumerating objects: 1234, done.」这种不带百分比，done 了就当 100，也别再显示 "1234, done."
    if (/\bdone\b/.test(detail)) {
      if (pct === null) pct = 100;
      detail = "";
    }

    if (progress && progress.phase === phase && progress.pct === pct && progress.detail === detail) return;
    progress = { phase: phase, pct: pct, detail: detail };
    changed.Fire();
  }

  // 进度条下面那行字：阶段名 + 百分比 + git 自己给的明细
  function progressText() {
    if (!progress) return t("progress.waiting");
    const phase = t("progress." + progress.phase);
    if (progress.pct === null) return phase + "…";
    const head = t("progress.line", { phase: phase, pct: progress.pct });
    return progress.detail ? head + " " + progress.detail : head;
  }

  // 主流程：校验 → git clone → 注册项目
  async function clone(rawUrl) {
    if (running) return;

    const url = String(rawUrl || "").trim();
    if (!url) {
      toast.Error(t("err.emptyUrl.title"), t("err.emptyUrl.desc"));
      return;
    }

    const name = repoName(url);
    if (!name) {
      toast.Error(t("err.noName.title"), t("err.noName.desc"));
      return;
    }

    const env = currentEnv();
    if (!env) {
      toast.Error(t("err.noEnv.title"), t("err.noEnv.desc"));
      return;
    }

    const depth = cloneDepth();
    if (depth < 0) {
      toast.Error(t("err.badDepth.title"), t("err.badDepth.desc"));
      return;
    }

    if (depth > 0) depthSaved.Set(String(depth));

    const parent = parentFor(env);
    const dest = joinPath(parent, name);
    // --depth 必须带 --single-branch（git 会自己补，但显式写出来更清楚）
    const depthArgs = depth > 0 ? ["--depth", String(depth), "--single-branch"] : [];

    running = true;
    status = t("status.cloning", { name: name });
    statusFailed = false;
    progress = null;
    changed.Fire();

    // 常驻 toast，克隆完再改成结果
    const tip = toast.Show({
      title: t("title.clone"),
      description: dest,
      variant: "loading",
      persistent: true,
    });

    // 用 Spawn 而不是 RunAsync：RunAsync 要等进程结束才拿到全部输出，
    // 逐块拿 Output 才能把 git 的进度实时画出来。
    // WSL 里跑 git：先在 WSL 里建父目录，再 clone；本机直接调 git
    const handle = env.kind === "wsl"
      ? proc.Spawn({
          program: "wsl.exe",
          args: [
            // --cd ~ 同上：从 WSL 的家目录起，不要继承 Windows 当前目录（/mnt/...）
            "-d", env.distro, "--cd", "~", "-e", "bash", "-c",
            "mkdir -p " + shQuote(parent) + " && git clone --progress" +
              (depthArgs.length ? " " + depthArgs.join(" ") : "") +
              " " + shQuote(url) + " " + shQuote(dest),
          ],
          timeout: CLONE_TIMEOUT,
        })
      : proc.Spawn({
          program: "git",
          args: ["clone", "--progress"].concat(depthArgs, [url, dest]),
          timeout: CLONE_TIMEOUT,
        });

    let outText = "";
    let errText = "";
    let pending = "";
    handle.Output.Connect(function (stream, text) {
      if (stream === "stdout") {
        outText = (outText + text).slice(-65536);
        return;
      }
      errText = (errText + text).slice(-65536);
      // git 用 \r 原地刷新进度，按 \r 或 \n 切段；最后一段可能没写完，留到下一块
      pending += text;
      const parts = pending.split(/[\r\n]/);
      pending = parts.pop();
      for (const line of parts) applyProgress(line);
    });

    const exit = await handle.WaitAsync();

    running = false;
    progress = null;

    if (exit.code !== 0 || exit.error) {
      // 只留 stderr 最后几行，前面的进度条刷屏没意义
      const detail = (errText || outText || exit.error || t("err.gitExit"))
        .trim()
        .split(/[\r\n]+/)
        .filter(function (s) { return s.trim(); })
        .slice(-4)
        .join("\n");
      tip.Update({
        title: t("toast.failed"),
        description: detail.slice(0, 400),
        variant: "error",
        persistent: true,
      });
      status = t("status.failed", { name: name });
      statusFailed = true;
      changed.Fire();
      return;
    }

    tip.Update({
      title: t("toast.done"),
      description: name,
      variant: "success",
    });
    status = t("status.done", { dest: dest });
    changed.Fire();

    // 清空输入框，方便连着克隆下一个
    editor.SetText("");

    // 弹窗使命完成，先关掉再进项目，免得挡在新会话前面
    succeeded = true;
    dialog.Close();

    await registerProject(env, dest);
    await hooks.openProject(env.serverKey, dest);
  }

  // 弹窗里的界面：输入地址 → 选目录 → 克隆
  // 注意：这里刻意不用 view.Memo。弹窗内容很少，每次重建的开销可以忽略；
  // 而 memo 返回的是上一次的旧节点，宿主给弹窗建立焦点范围时认不到里面的输入框，
  // 就会出现「有焦点框但打不进字」。
  // 弹窗标题、命令名是注册时的静态字符串，切语言后要撤掉重注册；
  // 弹窗开着的时候不撤（撤了正开着的弹窗会没），等下次打开前再重注册。
  let registered = [];
  let registeredLocale = "";

  // 取消克隆：关掉克隆弹窗，回到最开始的新建会话弹窗（跟取消添加新项目一样）
  function backToProjects() {
    dialog.Close();
    if (hooks && typeof hooks.openDialog === "function") hooks.openDialog();
  }

  // 撤回之前注册的全部贡献
  function withdrawAll() {
    for (const c of registered) {
      try { c.Withdraw(); } catch (e) {}
    }
    registered = [];
  }

  // 注册全部贡献
  function registerAll() {
    withdrawAll();
    registeredLocale = i18n.Locale().id;
    registered = [
      ctx.AddDialog({
    id: "clone",
    title: t("title.clone"),
    size: "normal",
    // Esc 或点外面关掉时也回到新建会话弹窗；克隆成功关窗不算
    onDismiss: function () {
      if (!succeeded && hooks && typeof hooks.openDialog === "function") hooks.openDialog();
    },
    render: function (view) {
      const rows = [
        ui.text(t("dialog.hint"), {
          key: "hint",
          size: 12,
          color: "text-weak",
        }),
        ui.field({
          key: "url",
          editor: editor,
          placeholder: "https://github.com/user/repo.git",
          grow: 1,
          clearable: true,
          onSubmit: view.Handler(function (ev) {
            clone(ev.text);
          }),
        }),
        // 目标服务器固定为新建会话弹窗里选中的那台，只读显示
        ui.row({ key: "server-row", gap: 8, align: "center" }, [
          ui.serverIndicator({ key: "server-dot", health: servers.Health(serverKey) }),
          ui.text(hooks.serverLabel(serverKey), {
            key: "server-label",
            size: 12,
            color: "text-weak",
            grow: 1,
            truncate: true,
          }),
        ]),
        ui.row({ key: "dest", gap: 8, align: "center" }, [
          ui.text(t("dialog.dest", { path: parentFor(currentEnv()) }), {
            key: "dest-text",
            size: 12,
            color: "text-weak",
            grow: 1,
          }),
          ui.button({
            key: "pick",
            text: t("dialog.pick"),
            variant: "ghost",
            disabled: running,
            onPress: view.Handler(pickParent),
          }),
        ]),
        // 浅克隆：勾上才画层数输入框，不勾就是全量克隆
        ui.row({ key: "depth-row", gap: 8, align: "center" }, [
          ui.checkbox({
            key: "depth-on",
            text: t("dialog.depth"),
            checked: depthOn.Get(),
            disabled: running,
            onChange: view.Handler(function (ev) { setDepthOn(ev.checked); }),
          }),
          depthOn.Get()
            ? ui.field({
                key: "depth",
                editor: depthEditor,
                placeholder: DEFAULT_DEPTH,
                w: 80,
                disabled: running,
                onSubmit: view.Handler(function (ev) { clone(editor.Text()); }),
              })
            : null,
          depthOn.Get()
            ? ui.text(t("dialog.depthHint"), { key: "depth-hint", size: 11, color: "text-weak", grow: 1 })
            : null,
        ].filter(Boolean)),
      ];

      // 有状态文字才画那一行，省得占位
      if (status) {
        rows.push(
          ui.text(status, {
            key: "status",
            size: 12,
            color: statusFailed ? "status-danger" : "status-success",
          }),
        );
      }

      // 克隆中才画进度条：1.22 起宿主有线性进度条组件，不用再拿两个盒子拼
      if (running) {
        rows.push(
          ui.col({ key: "progress", gap: 4 }, [
            ui.progressBar({
              key: "progress-bar",
              value: overallPercent(progress),
              max: 100,
              tone: "accent",
              height: 6,
            }),
            ui.text(progressText(), { key: "progress-text", size: 11, color: "text-weak" }),
          ]),
        );
      }

      rows.push(
        ui.row({ key: "actions", gap: 8, justify: "end" }, [
          ui.button({
            key: "cancel",
            text: t("dialog.cancel"),
            variant: "ghost",
            onPress: view.Handler(function () {
              backToProjects();
            }),
          }),
          ui.button({
            key: "go",
            text: running ? t("dialog.cloning") : t("dialog.clone"),
            variant: "primary",
            loading: running,
            disabled: running,
            onPress: view.Handler(function () {
              clone(editor.Text());
            }),
          }),
        ]),
      );

      // 宿主只画外框，内容区不留边距，不加 pad 的话文字会贴着边框。
      // pad 是四边统一；pt/pb 会再叠加到 pad 上，别一起用。
      return ui.col({ key: "body", gap: 10, pad: 16 }, rows);
    },
  }),
    ];

    // 命令面板（Ctrl+K）里也能唤起
    registered.push(ctx.AddCommand({
      id: "clone",
      title: t("title.clone"),
      description: t("clone.command.desc"),
      keywords: "clone git repo 克隆 仓库 拉取",
      group: t("group.project"),
      run: function () {
        openCloneDialog();
      },
    }));
  }

  registerAll();

  // 语言变了：弹窗没开就立刻重注册；开着的话等下次打开前（openCloneDialog 里）再重注册
  i18n.Changed.Connect(function () {
    if (!dialog.IsOpen("clone")) registerAll();
  });

  // 暴露给 init.js：open(serverKey) 打开克隆弹窗，serverKey 是新建会话弹窗里选中的服务器
  return { open: openCloneDialog };
};

