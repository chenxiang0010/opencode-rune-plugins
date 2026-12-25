// 新建会话到指定项目 —— OpenCode Rune 桌面端 GUI 插件（窗口部分）
//
// 原生 Ctrl+N 和工具栏「+」走 Rune 内部逻辑，只能在「当前项目」和「服务器默认目录」之间二选一，
// 插件拦不住。这里另加一个命令和快捷键：按服务器下拉选择，列出该服务器的项目，可搜索、可添加新项目，
// 再在选中的目录开新草稿。添加新项目用插件自带的文件夹浏览弹窗（走 /api/fs/list），
// Windows 本机也像 WSL 一样在应用内选目录，不弹系统文件选择器。

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const setupClone = require("./clone");

// 每个服务器最多列多少个项目，避免弹窗过长
const MAX_PROJECTS = 300;

module.exports = plugin.defineWindow(function (ctx) {
  const servers = ctx.GetService("Servers");
  const server = ctx.GetService("Server");
  const dialog = ctx.GetService("Dialog");
  const toast = ctx.GetService("Toast");
  const tabs = ctx.GetService("Tabs");
  const i18n = ctx.GetService("I18n");
  // 跑 wsl.exe / powershell 枚举发行版和主目录
  const proc = ctx.GetService("Process");

  // 已探到的 WSL 发行版，避免每次开弹窗都跑一遍 wsl.exe
  let wslDistros = null;
  // 枚举 WSL 失败时的错误文本，显示在弹窗里方便排查
  let wslError = "";
  // 各服务器主目录缓存，键是服务器 key
  const homeCache = Object.create(null);

  // 按服务器分组的项目：[{ key, label, projects }]
  let groups = [];
  // 当前下拉选中的服务器 key
  let selectedServerKey = "";
  // 搜索框里的关键词
  let search = "";
  // 搜索框由宿主保管内容，热重载不丢
  const searchEditor = ctx.CreateEditor("");
  // 数据变了就触发弹窗重绘
  const changed = ctx.CreateSignal();

  // 搜索框自动过滤：输入停下 200ms 后再刷新列表；回车立刻生效
  let searchTimer = null;
  let searchSeq = 0;
  searchEditor.Changed.Connect(function (text) {
    if (searchTimer) { searchTimer.cancel(); searchTimer = null; }
    const seq = ++searchSeq;
    const value = String(text || "");
    // 文本没变（比如程序回填）就不重绘
    if (value === search) return;
    searchTimer = task.delay(0.2, function () {
      if (seq !== searchSeq) return;
      searchTimer = null;
      search = value;
      changed.Fire();
    });
  });

  // 文件夹浏览弹窗的状态
  let browseServerKey = "";
  let browseServerLabel = "";
  // 当前所在目录（绝对路径）
  let browseDir = "";
  // 当前目录的子目录：[{ name, path }]
  let browseEntries = [];
  // 是否正在加载目录
  let browseLoading = false;
  // 加载失败时的错误文本
  let browseError = "";
  // 当前服务器的主目录（用于 ~ 快捷）
  let browseHome = "";
  // 本机 Windows 退到盘符根目录后再往上时的虚拟顶层，列出所有磁盘
  const DRIVES_ROOT = "::drives::";
  // 盘符列表缓存，按服务器 key 存
  const driveCache = Object.create(null);
  // 路径输入框
  const browseEditor = ctx.CreateEditor("");
  // 路径自动跳转的防抖计时器和目录请求序号（避免旧请求覆盖新结果）
  let browseTimer = null;
  let browseSeq = 0;

  // 取当前界面语言的文案；key 缺失时宿主会回退到 en.json，再不行返回 key 本身
  function t(key, args) {
    return i18n.T(key, args);
  }

  // 从 /api/project 的返回项里取一个能用来开草稿的目录
  function projectDirectory(p) {
    if (!p || typeof p !== "object") return "";
    const candidates = [p.canonical, p.worktree, p.directory, p.path, p.id];
    for (const c of candidates) {
      if (typeof c === "string" && c.trim()) return c.trim();
    }
    return "";
  }

  // 取项目名：优先用 name，没有就取目录最后一段
  function projectName(p) {
    const name = p && typeof p.name === "string" ? p.name.trim() : "";
    if (name) return name;
    const dir = projectDirectory(p);
    const parts = dir.split(/[\\/]+/).filter(Boolean);
    return parts[parts.length - 1] || dir || "(unnamed)";
  }

  // 服务器 key 的显示名：本机显示「本机」，WSL 等显示原始 key
  function serverLabel(key) {
    if (key === "local") return t("server.local");
    return key || "?";
  }

  // 取路径最后一段作为名字
  function basename(dir) {
    const parts = String(dir || "").split(/[\\/]+/).filter(Boolean);
    return parts[parts.length - 1] || String(dir || "");
  }

  // 判断路径是不是绝对路径（/ 开头、盘符开头或 UNC）
  function isAbsolutePath(p) {
    return /^\//.test(p) || /^[A-Za-z]:[\\/]/.test(p) || /^\\\\/.test(p);
  }

  // 拼接目录和相对路径；rel 本身是绝对路径就直接返回
  function joinPath(base, rel) {
    if (isAbsolutePath(rel)) return rel;
    const sep = String(base || "").indexOf("\\") >= 0 ? "\\" : "/";
    const trimmed = String(base || "").replace(/[\\/]+$/, "");
    return (trimmed || sep) + sep + String(rel || "").replace(/^[\\/]+/, "");
  }

  // 取上一级目录；已经是根目录就返回原值（Windows 盘符根目录的上一级是磁盘列表顶层）
  function parentPath(dir) {
    if (dir === DRIVES_ROOT) return DRIVES_ROOT;
    const s = String(dir || "").replace(/[\\/]+$/, "");
    if (!s || s === "/") return dir;
    if (/^[A-Za-z]:$/.test(s)) return DRIVES_ROOT;
    const i = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
    if (i < 0) return dir;
    if (i === 0) return "/";
    const parent = s.slice(0, i);
    if (/^[A-Za-z]:$/.test(parent)) return parent + (s.indexOf("\\") >= 0 ? "\\" : "/");
    return parent;
  }

  // 按 Rune 自带逻辑从目录推断主目录：/root、/home/<你>、/Users/<你>、C:\Users\<你>
  function inferHome(dir) {
    const s = String(dir || "");
    if (!s) return "";
    const win = s.indexOf("\\") >= 0;
    const sep = win ? "\\" : "/";
    const parts = s.split(/[\\/]+/);
    if (parts[0] === "" && parts[1] === "root") return sep + "root";
    if (parts[0] === "" && (parts[1] === "Users" || parts[1] === "home") && parts[2]) {
      return sep + parts[1] + sep + parts[2];
    }
    if (/^[A-Za-z]:$/.test(parts[0] || "") && parts[1] === "Users" && parts[2]) {
      return parts[0] + sep + "Users" + sep + parts[2];
    }
    return "";
  }

  // 把输入框里的 ~ 展开成主目录，并去掉首尾空白；只输入盘符时补上反斜杠
  function normalizeDirInput(input) {
    let s = String(input || "").trim();
    if (!s) return "";
    if (browseHome && (s === "~" || s.indexOf("~/") === 0 || s.indexOf("~\\") === 0)) {
      s = browseHome + s.slice(1);
    }
    if (/^[A-Za-z]:$/.test(s)) s += "\\";
    return s;
  }

  // 列出本机 Windows 的可用盘符（如 C:\、D:\），失败时回退到当前盘符
  async function listWindowsDrives(serverKey) {
    if (driveCache[serverKey]) return driveCache[serverKey];
    let drives = [];
    try {
      const res = await proc.RunAsync({
        program: "powershell",
        args: [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "[System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady } | ForEach-Object { $_.RootDirectory.FullName }",
        ],
        encoding: "utf8",
        timeout: 15,
      });
      if (res && res.ok) {
        const lines = String(res.stdout || "").replace(/\u0000/g, "").split(/\r?\n/);
        for (const line of lines) {
          const d = line.trim();
          if (/^[A-Za-z]:[\\/]$/.test(d) && drives.indexOf(d) < 0) {
            drives.push(d.replace("/", "\\"));
          }
        }
      }
    } catch (e) {
      drives = [];
    }
    drives.sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0; });
    if (drives.length) driveCache[serverKey] = drives;
    return drives;
  }

  // 拉一台服务器的项目；失败返回空数组，不影响其它服务器
  async function projectsOf(key) {
    try {
      const res = await server.RequestAsync("GET", "/api/project", undefined, { server: key });
      if (!res || !res.ok) return [];
      const body = res.json;
      const list = Array.isArray(body)
        ? body
        : Array.isArray(body && body.projects) ? body.projects
        : Array.isArray(body && body.data) ? body.data
        : [];
      const seen = Object.create(null);
      const result = [];
      for (const p of list) {
        const dir = projectDirectory(p);
        if (!dir || seen[dir]) continue;
        seen[dir] = true;
        result.push(p);
        if (result.length >= MAX_PROJECTS) break;
      }
      return result;
    } catch (e) {
      return [];
    }
  }

  // 用 wsl.exe 枚举已安装的发行版：Servers.List 只列「已启动」的 WSL 服务器，
  // 没启动的（如刚装好、或没开过 opencode serve）列不出来，这里补上，保证能添加项目
  async function discoverWslDistros() {
    if (wslDistros) return wslDistros;
    try {
      // 显式指定 utf16le，跟官方 wsl-lite 样例一致
      const res = await proc.RunAsync({ program: "wsl.exe", args: ["-l", "-q"], encoding: "utf16le", timeout: 30 });
      if (!res || res.ok === false) {
        wslError = String((res && (res.error || res.stderr)) || "").trim();
        wslDistros = [];
        return wslDistros;
      }
      const text = String((res && res.stdout) || "").replace(/\u0000/g, "").replace(/\r/g, "");
      const names = text.split("\n").map(function (s) { return s.trim(); }).filter(Boolean);
      wslError = "";
      wslDistros = names;
    } catch (e) {
      wslError = e && e.message ? String(e.message) : String(e || "");
      wslDistros = [];
    }
    return wslDistros;
  }

  // 解析一台服务器的主目录：先缓存，再从基准目录推断，最后按类型跑命令兜底
  async function resolveServerHome(serverKey, baseDir) {
    if (homeCache[serverKey]) return homeCache[serverKey];
    const guessed = inferHome(baseDir || "");
    if (guessed) {
      homeCache[serverKey] = guessed;
      return guessed;
    }
    let home = "";
    try {
      if (serverKey === "local") {
        // 本机 Windows 直接问 USERPROFILE
        const res = await proc.RunAsync({
          program: "powershell",
          args: ["-NoProfile", "-NonInteractive", "-Command", "$env:USERPROFILE"],
          timeout: 15,
        });
        if (res && res.ok) home = String(res.stdout || "").trim();
      } else if (serverKey.indexOf("wsl:") === 0) {
        // WSL 发行版里问 $HOME
        const distro = serverKey.slice(4);
        const res = await proc.RunAsync({
          program: "wsl.exe",
          args: ["-d", distro, "--", "sh", "-c", "echo $HOME"],
          encoding: "utf8",
          timeout: 15,
        });
        if (res && res.ok) {
          home = String(res.stdout || "").replace(/\u0000/g, "").trim().split(/\r?\n/)[0] || "";
        }
      }
    } catch (e) {
      home = "";
    }
    if (home) homeCache[serverKey] = home;
    return home;
  }

  // 拉所有服务器的项目，按服务器分组后触发重绘。
  // 除了 Servers.List 里的，还补上 wsl.exe 枚举到但没 listed 的发行版
  async function loadGroups() {
    const list = servers.List() || [];
    const seen = Object.create(null);
    const entries = [];
    for (const s of list) {
      seen[s.key] = true;
      entries.push({ key: s.key, label: serverLabel(s.key) });
    }
    // 补上未启动的 WSL 发行版
    const distros = await discoverWslDistros();
    for (const d of distros) {
      const key = "wsl:" + d;
      if (seen[key]) continue;
      seen[key] = true;
      entries.push({ key: key, label: d });
    }
    groups = await Promise.all(entries.map(async function (e) {
      const items = await projectsOf(e.key);
      return { key: e.key, label: e.label, projects: items };
    }));
    // 选中的服务器不在列表里时，优先本机，其次第一个
    if (!groups.some(function (g) { return g.key === selectedServerKey; })) {
      const local = groups.find(function (g) { return g.key === "local"; });
      selectedServerKey = local ? local.key : (groups.length ? groups[0].key : "");
    }
    changed.Fire();
  }

  // 按搜索词过滤项目：项目名或目录命中即可
  function filterProjects(items) {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(function (p) {
      return projectName(p).toLowerCase().indexOf(q) >= 0 || projectDirectory(p).toLowerCase().indexOf(q) >= 0;
    });
  }

  // 在指定服务器的目录开新草稿，成功就关掉弹窗
  function openProject(serverKey, directory) {
    const ok = tabs.Open({ server: serverKey, directory: directory, focus: true });
    if (!ok) {
      toast.Error(t("toast.openFailed"), directory);
      return;
    }
    dialog.Close();
  }

  // 挂上克隆模块：克隆完把目标目录交给上面的 openProject 开新会话
  const cloneApi = setupClone(ctx, {
    openProject: openProject,
    // 克隆弹窗取消/Esc 时回到新建会话弹窗
    openDialog: openDialog,
    serverLabel: serverLabel,
    resolveServerHome: resolveServerHome,
    // 命令面板唤起克隆时，默认用新建会话弹窗当前选中的服务器
    currentServerKey: function () { return selectedServerKey; },
  });

  // 打开主弹窗：先清空搜索、拉数据，再显示
  async function openDialog() {
    search = "";
    searchEditor.SetText("");
    await loadGroups();
    dialog.Open("newSessionIn");
  }

  // 项目行：像 Rune 自带项目列表那样紧凑，字母方块 + 名称 + 路径同一行
  function projectRow(view, serverKey, p) {
    const dir = projectDirectory(p);
    const name = projectName(p);
    const letter = name ? name.slice(0, 1).toUpperCase() : "?";
    return ui.row({
      key: "proj-" + serverKey + "-" + dir,
      gap: 10,
      align: "center",
      px: 8,
      py: 6,
      radius: 6,
      hover: "surface-hover",
      press: "surface-press",
      cursor: "pointer",
      focusable: true,
      role: "button",
      label: name,
      onPress: view.Handler(function () { openProject(serverKey, dir); }),
    }, [
      ui.row({
        key: "avatar",
        w: 22,
        h: 22,
        radius: 5,
        fill: "surface-3",
        align: "center",
        justify: "center",
        shrink: false,
      }, [
        ui.text(letter, { key: "letter", size: 11, weight: "medium", color: "text-weak" }),
      ]),
      ui.text(name, { key: "name", size: 13, weight: "medium", color: "text-strong", shrink: false, truncate: true }),
      ui.text(dir, { key: "path", size: 12, color: "text-muted", grow: 1, truncate: true }),
    ]);
  }

  // 拉某台服务器某个目录下的子目录；dir 为空时列出服务器默认位置
  async function listDirs(serverKey, dir) {
    const query = dir ? "?path=" + server.EncodeUri(dir) : "";
    const res = await server.RequestAsync("GET", "/api/fs/list" + query, undefined, { server: serverKey });
    if (!res || !res.ok) {
      const why = (res && (res.error || (res.json && res.json.message) || res.text)) || ("HTTP " + (res ? res.status : "?"));
      throw new Error(String(why).slice(0, 200));
    }
    const body = res.json || {};
    const base = (body.location && body.location.directory) || dir || "";
    const data = Array.isArray(body.data) ? body.data : (Array.isArray(body) ? body : []);
    const dirs = [];
    for (const e of data) {
      if (!e || e.type !== "directory") continue;
      const raw = typeof e.path === "string" ? e.path : "";
      if (!raw) continue;
      const abs = isAbsolutePath(raw) ? raw : joinPath(base, raw);
      dirs.push({ name: basename(abs), path: abs });
    }
    dirs.sort(function (a, b) {
      const an = a.name.toLowerCase();
      const bn = b.name.toLowerCase();
      return an < bn ? -1 : an > bn ? 1 : 0;
    });
    return { base: base, dirs: dirs };
  }

  // 浏览弹窗跳到指定目录并列出子目录；Windows 的虚拟顶层列出所有盘符
  async function browseTo(dir) {
    if (!browseServerKey) return;
    const seq = ++browseSeq;
    if (dir === DRIVES_ROOT) {
      browseLoading = true;
      browseError = "";
      changed.Fire();
      try {
        const drives = browseServerKey === "local" ? await listWindowsDrives(browseServerKey) : [];
        if (seq !== browseSeq) return;
        browseDir = DRIVES_ROOT;
        browseEntries = drives.map(function (d) { return { name: d, path: d }; });
        browseEditor.SetText("");
        if (!browseEntries.length) browseError = t("browse.empty");
      } catch (e) {
        browseError = e && e.message ? String(e.message) : String(e || "");
      } finally {
        browseLoading = false;
        changed.Fire();
      }
      return;
    }
    browseLoading = true;
    browseError = "";
    changed.Fire();
    try {
      const res = await listDirs(browseServerKey, dir);
      // 已经跳到别的目录了，丢掉这次结果
      if (seq !== browseSeq) return;
      // 没指定目录时用服务器返回的默认位置
      browseDir = dir || res.base || "";
      browseEntries = res.dirs;
      browseEditor.SetText(browseDir);
      if (!browseHome) {
        browseHome = await resolveServerHome(browseServerKey, browseDir);
        changed.Fire();
      }
    } catch (e) {
      browseError = e && e.message ? String(e.message) : String(e || "");
    } finally {
      browseLoading = false;
      changed.Fire();
    }
  }

  // 输入路径时自动跳转：只有目录能列出来才跳，输到一半的路径不报错、不闪加载态
  async function autoBrowseTo(dir) {
    if (!browseServerKey) return;
    const seq = ++browseSeq;
    try {
      const res = await listDirs(browseServerKey, dir);
      if (seq !== browseSeq) return;
      browseDir = dir || res.base || "";
      browseEntries = res.dirs;
      browseError = "";
      browseLoading = false;
      browseEditor.SetText(browseDir);
      if (!browseHome) {
        browseHome = await resolveServerHome(browseServerKey, browseDir);
      }
      changed.Fire();
    } catch (e) {
      // 路径还不完整或不存在：保持现状，等用户继续输入
    }
  }

  // 路径输入框输入停下 400ms 后自动跳转；回车仍然立刻跳
  browseEditor.Changed.Connect(function (text) {
    if (browseTimer) { browseTimer.cancel(); browseTimer = null; }
    const raw = String(text || "").trim();
    if (!raw) return;
    browseTimer = task.delay(0.4, function () {
      browseTimer = null;
      const input = normalizeDirInput(raw);
      if (!input || input === browseDir) return;
      autoBrowseTo(input);
    });
  });

  // 打开文件夹浏览弹窗：先看服务器默认位置，能拿到主目录就从主目录开始
  async function openBrowser(serverKey) {
    browseServerKey = serverKey;
    browseServerLabel = serverLabel(serverKey);
    browseDir = "";
    browseEntries = [];
    browseError = "";
    browseLoading = false;
    browseHome = homeCache[serverKey] || "";
    browseEditor.SetText("");
    dialog.Open("projectBrowser");
    changed.Fire();
    await browseTo("");
    if (!browseError && browseHome && browseHome !== browseDir) {
      await browseTo(browseHome);
    }
  }

  // 取消文件夹浏览，回到项目列表弹窗
  function cancelBrowser() {
    openDialog();
  }

  // 选定当前目录：先登记项目，再在该目录开新草稿
  async function pickBrowseDir() {
    const dir = browseDir;
    if (!dir || browseLoading) return;
    try {
      // GET /api/location 会把该目录登记成项目
      await server.RequestAsync(
        "GET",
        "/api/location?location%5Bdirectory%5D=" + server.EncodeUri(dir),
        undefined,
        { server: browseServerKey }
      );
    } catch (e) {
      // 登记失败也尝试直接开草稿
    }
    openProject(browseServerKey, dir);
  }

  // 注册自定义对话框：按服务器分组列项目，每组带「添加项目」按钮
  ctx.AddDialog({
    id: "newSessionIn",
    title: t("dialog.title"),
    size: "tall",
    render: function (view) {
      const rows = [];

      // 搜索框固定在顶部，不随列表滚动
      rows.push(ui.field({
        key: "search",
        editor: searchEditor,
        placeholder: t("dialog.search"),
        icon: "search",
        clearable: true,
        onSubmit: view.Handler(function (ev) {
          if (searchTimer) { searchTimer.cancel(); searchTimer = null; }
          searchSeq++;
          search = String(ev.text || "");
          changed.Fire();
        }),
      }));

      // 当前选中的服务器分组
      const current = groups.find(function (g) { return g.key === selectedServerKey; }) || groups[0] || null;

      // 服务器下拉 + 添加新项目按钮
      rows.push(ui.row({ key: "server-bar", gap: 8, align: "center", mt: 4 }, [
        ui.select({
          key: "server-select",
          value: selectedServerKey,
          options: groups.map(function (g) { return { value: g.key, label: g.label }; }),
          onChange: view.Handler(function (ev) {
            selectedServerKey = String(ev.value || "");
            changed.Fire();
          }),
          grow: 1,
        }),
        ui.button({
          key: "add-project",
          text: t("dialog.add"),
          disabled: !current,
          onPress: view.Handler(function () {
            if (current) openBrowser(current.key);
          }),
        }),
        ui.button({
          key: "clone-repo",
          text: t("menubar.clone"),
          disabled: !current,
          onPress: view.Handler(function () {
            // 克隆弹窗的服务器下拉默认跟当前选中的服务器一致
            if (current) cloneApi.open(current.key);
          }),
        }),
      ]));

      const listRows = [];

      // 枚举 WSL 失败时把原因显示出来，方便排查
      if (wslError) {
        listRows.push(ui.text(t("dialog.wslError", { error: wslError }), { key: "wsl-error", size: 12, color: "status-warning", wrap: true }));
      }

      // 只渲染当前服务器（下拉选中）的项目，项目行紧凑排列
      if (current) {
        const items = filterProjects(current.projects);
        if (!items.length) {
          const key = search.trim() ? "dialog.empty" : "dialog.noProjects";
          listRows.push(ui.text(t(key), { key: "empty-" + current.key, size: 12, color: "text-weak" }));
        } else {
          for (const p of items) {
            listRows.push(projectRow(view, current.key, p));
          }
        }
      }

      // 列表单独一层负责滚动：照内置详情列表的写法，shrink + minH:0 + scrollY，不要加 grow
      rows.push(ui.col({ key: "scroll", gap: 2, w: "full", shrink: true, minH: 0, scrollY: true }, listRows));

      // 底部取消按钮固定在下方，不随列表滚动
      rows.push(ui.row({ key: "footer", gap: 8, align: "center", mt: 12 }, [
        ui.button({ key: "cancel", text: t("dialog.cancel"), onPress: view.Handler(function () { dialog.Close(); }) }),
      ]));

      // 外层限高，搜索框、下拉和底部按钮固定，中间列表滚动
      return ui.col({ key: "body", gap: 6, pad: 16, w: "full", maxH: 520, shrink: true, minH: 0 }, rows);
    },
  });

  // 注册文件夹浏览弹窗：应用内列目录，本机和 WSL 都用它选项目目录
  ctx.AddDialog({
    id: "projectBrowser",
    title: t("browse.title"),
    size: "large",
    render: function (view) {
      const rows = [];

      // 标题和当前服务器名
      rows.push(ui.col({ key: "head", gap: 2 }, [
        ui.text(t("browse.title"), { key: "head-title", size: 15, weight: "medium", color: "text-strong" }),
        ui.text(browseServerLabel, { key: "head-sub", size: 12, color: "text-weak" }),
      ]));

      // 路径输入框：输入停下后自动跳转，回车立刻跳
      rows.push(ui.field({
        key: "browse-path",
        editor: browseEditor,
        placeholder: t("browse.path"),
        icon: "folder",
        onSubmit: view.Handler(function (ev) {
          if (browseTimer) { browseTimer.cancel(); browseTimer = null; }
          const input = normalizeDirInput(String(ev.text || ""));
          if (input) browseTo(input);
        }),
      }));

      // 快捷按钮：主目录、上一级，以及当前路径
      rows.push(ui.row({ key: "browse-nav", gap: 6, align: "center" }, [
        ui.button({
          key: "browse-home",
          text: "~",
          help: browseHome || undefined,
          disabled: !browseHome,
          onPress: view.Handler(function () { if (browseHome) browseTo(browseHome); }),
        }),
        ui.button({
          key: "browse-up",
          text: t("browse.up"),
          disabled: !browseDir || browseDir === DRIVES_ROOT || parentPath(browseDir) === browseDir,
          onPress: view.Handler(function () { browseTo(parentPath(browseDir)); }),
        }),
        ui.text(browseDir === DRIVES_ROOT ? t("browse.drives") : (browseDir || "…"), { key: "browse-cur", size: 12, color: "text-muted", grow: 1, truncate: true }),
      ]));

      // 目录列表
      const listRows = [];
      if (browseError) {
        listRows.push(ui.text(t("browse.error", { error: browseError }), { key: "browse-error", size: 12, color: "status-danger", wrap: true }));
      } else if (browseLoading) {
        listRows.push(ui.text(t("browse.loading"), { key: "browse-loading", size: 12, color: "text-weak" }));
      } else if (!browseEntries.length) {
        listRows.push(ui.text(t("browse.empty"), { key: "browse-empty", size: 12, color: "text-weak" }));
      } else {
        for (const e of browseEntries) {
          listRows.push(ui.row({
            key: "bdir-" + e.path,
            gap: 8,
            align: "center",
            px: 8,
            py: 6,
            radius: 6,
            hover: "surface-hover",
            press: "surface-press",
            cursor: "pointer",
            focusable: true,
            role: "button",
            label: e.name,
            onPress: view.Handler(function () { browseTo(e.path); }),
          }, [
            ui.icon("folder", { key: "icon", size: 15, color: "icon-weak" }),
            ui.text(e.name, { key: "name", size: 13, color: "text-strong", grow: 1, truncate: true }),
          ]));
        }
      }
      rows.push(ui.col({ key: "browse-scroll", gap: 2, w: "full", shrink: true, minH: 0, scrollY: true }, listRows));

      // 底部按钮：取消回项目列表，选定当前目录开新会话
      rows.push(ui.row({ key: "browse-footer", gap: 8, justify: "end", mt: 8 }, [
        ui.button({ key: "browse-cancel", text: t("dialog.cancel"), onPress: view.Handler(function () { cancelBrowser(); }) }),
        ui.button({
          key: "browse-pick",
          text: t("browse.pick"),
          variant: "primary",
          disabled: !browseDir || browseLoading || browseDir === DRIVES_ROOT,
          onPress: view.Handler(function () { pickBrowseDir(); }),
        }),
      ]));

      // 外层限高，中间目录列表滚动
      return ui.col({ key: "browse-body", gap: 8, pad: 16, w: "full", maxH: 520, shrink: true, minH: 0 }, rows);
    },
  });

  // 注册命令：命令面板（Ctrl+K）可搜到，默认快捷键 Ctrl/Cmd+Alt+N
  ctx.AddCommand({
    id: "new-session-in",
    title: t("command.title"),
    description: t("command.desc"),
    keywords: "new session project directory 新建 会话 项目 目录 WSL",
    group: t("command.group"),
    bind: "mod+alt+n",
    run: function () { return openDialog(); },
  });

  // 服务器列表变化时，主弹窗开着就重新拉数据
  servers.Changed.Connect(function () {
    if (dialog.IsOpen("newSessionIn")) loadGroups();
  });
});
