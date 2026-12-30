# OpenCode Rune 插件

给 [OpenCode Rune](https://github.com/anomalyco/opencode)（桌面版）写的八个插件。

| 插件 | 作用 | 来源 |
| --- | --- | --- |
| **rune-omo** | 给每个 agent 指定模型和思考档位；按服务器安装/卸载 OMO 插件并改它的选项 | 自研 |
| **rune-go-usage** | 会话统计、Go 额度标签和用量报表 | [anak1n-twelf/opencode-rune-usage](https://github.com/anak1n-twelf/opencode-rune-usage) |
| **rune-taskgraph** | 把子 agent 层级画成树或卡片图 | [anak1n-twelf/rune-taskgraph](https://github.com/anak1n-twelf/rune-taskgraph) |
| **rune-wallpaper** | 给窗口铺一层半透明背景图，可换图、调浓淡 | 自研 |
| **rune-new-session** | 加一个「新建会话到…」命令和快捷键，从所有服务器（含 WSL）的项目列表选目录开新会话，也能添加新项目或克隆 git 仓库 | 自研 |
| **rune-bots** | 持久化 bot：连续聊天、头像、定时任务和记忆 | [anak1n-twelf/rune-bots](https://github.com/anak1n-twelf/rune-bots) |
| **rune-betterui** | 给回复画原生交互卡片（图表、表格、表单、选择等），可选画板、表情回应和梗图 | [anak1n-twelf/rune-betterui](https://github.com/anak1n-twelf/rune-betterui) |
| **rune-sidechat** | 在右侧栏开第二个聊天，可看任意项目；也能从当前会话派生侧边聊天 | [anak1n-twelf/rune-sidechat](https://github.com/anak1n-twelf/rune-sidechat) |

rune-go-usage、rune-taskgraph、rune-bots、rune-betterui、rune-sidechat 来自社区开源插件（原作者与许可证见各自目录），已统一升级到 contract 1.22、补上中文语言包。

## 社区插件同步

五个社区插件抄进来时的上游基准如下，后续同步上游更新时对照这里；旧克隆仓库（带 .git）在 `%APPDATA%\rune-opencode.stable\plugins-upstream-backup`，可以直接 `git pull` 或和这里做 diff。

| 本仓库目录 | 上游仓库 | 基准提交 |
| --- | --- | --- |
| rune-go-usage | https://github.com/anak1n-twelf/opencode-rune-usage | `b668655`（0.10.1） |
| rune-taskgraph | https://github.com/anak1n-twelf/rune-taskgraph | `e702394`（0.7.1） |
| rune-bots | https://github.com/anak1n-twelf/rune-bots | `af00802`（0.18.0） |
| rune-betterui | https://github.com/anak1n-twelf/rune-betterui | `752924a`（0.13.1） |
| rune-sidechat | https://github.com/anak1n-twelf/rune-sidechat | `d24a35b`（0.5.2） |

本地改动（相对上游）：补 `locales/zh.json` 和 `locales/zht.json`、精简掉 docs/test；rune-go-usage 保留本会话统计面板与本地配置；rune-taskgraph 保留启动自动重试、去掉重复快捷键、Ctrl+滚轮交给宿主缩放；rune-bots 增加中英文提示词模板选择、隐藏 bot 会话与工作区 Agent 下拉、修复 EdgeDock 开关/启动提示，并应用 `bots-0.12.0-local-fixes` 本地补丁；rune-betterui 精简掉 docs/test 并补中文语言包；rune-sidechat 精简掉 docs/dev 并补中文语言包。

## rune-omo

**设置 → OMO**，或 Ctrl+K 输入「OMO 设置」。只保留全局设置页：读写各服务器的全局 `opencode.jsonc` 和插件目录下的 `options.json`；不支持项目级设置，不提供右侧标签面板，也不再给项目 `.omo` 或配置文件建指向全局目录的软链接。WSL 下全局配置优先用 `~/.config/opencode/opencode.jsonc`（存在 jsonc 时不再误改 `opencode.json`）。

- 顶部是 OMO 插件安装区：选一台服务器，点「安装到服务器」会把插件目录里的 `.server/` 复制到这台服务器的 `~/.config/opencode/plugins/rune-omo/`，并清掉 `opencode.jsonc` 里旧的 git omo-compat 条目；点「卸载」删掉这个目录。OpenCode v2 会自动扫描 `plugins/` 目录加载，无需再往 `plugins` 配置数组里写条目。本机走 PowerShell，WSL 走 `wsl.exe`，远程服务器只读。
- 装好后可以改 OMO 选项：`agents`（全部 11 个自带 agent）、`builtin_agents`（保留自带 build/plan）、LSP 代码工具（给模型提供诊断、跳转定义、查找引用、符号、重命名和格式化；在服务进程内共享 LSP 管理器，不再每个会话各起一个 MCP 进程，不用可以关掉）和逐个 agent 开关；支持「完整（11）/ 日常（7）/ 极简（4）」三组预设一键切换；还有 9 个旧版 category 到 agent 的映射下拉。选项写在服务器插件目录下的 `options.json`，保存后自动重载配置。
- OMO 的 11 个 agent 直接在「OMO agent」那组里改：每行有模型按钮、思考档位下拉（兼容读取 `reasoning` / `reasoningEffort`）和启用开关。
- 下面的「Built In Agent」组列出 OpenCode 默认 agent（General、Build、Compaction、Plan、Summary、Title，未装 OMO 时还有 Explore），渲染方式和 OMO 行一样，每行也有模型、档位和启用开关；关闭会写 `agents.<id>.disabled: true`。保存时把所有变更的 model/disabled 合并成一次读、一次写和一次 `bun fmt`，再统一重载配置；本机和 WSL 的文件读写都走 `bun`（Windows 不再逐个 agent 起 PowerShell）。
- 底部的「恢复默认」按钮：只改当前服务器的全局 `opencode.jsonc`，删掉各 agent 的 `model` 覆盖，把模型改回「与会话相同」，保留 `disabled` 等其它字段。
- 每个服务器的数据会缓存，切回同一台服务器时直接使用缓存；快速连续切换时旧请求的返回会被丢弃。
- 只用内置 agent 也能用：关掉 OMO 总开关后，工具、技能、hooks、goal、项目记忆、规则、检查点等继续工作；category 映射和显式写出的 OMO agent 名（oracle、librarian 等）会自动回退到内置 `general`，上下文会提示模型忽略技能里的 OMO 角色名；`prompts/<agent>.md` 覆盖和 `agent_skills` / `agent_mcps` 指令也支持内置 agent。
- 服务端半新增：更严格的 agent 权限（只读角色禁用 shell/edit/subagent/question）；`task_status` / `task_reply` / `task_report` 子任务控制；goal 按会话存到 `.omo/goal/<sessionID>.json`（原子写，`/goal-state` 支持 `pause` / `resume` / `clear`）；notepad 读写/裁剪/统计工具；工具循环与搜索路径守卫；项目记忆与 `.omo/rules` / `.claude/rules` 规则注入；85%/95% 上下文阈值提醒与 compaction 上下文保留；后台任务并发队列、循环检测和错误分类提示；`project_diagnostics`（优先 tsc --noEmit，缺失时用 LSP 逐文件聚合兜底）；git 影子检查点；`prompts/<agent>.md` 覆盖 prompt；`fallback_models` 同提供商模型回退；`autoinvoke_skills`、`agent_skills` / `agent_mcps` 和 `disabled_mcps`；同步上游 ulw-plan / ulw-execute 技能，新增 codemap / verification-planning / step-back / simplify 技能。
- 页头右上角是服务器切换，跟 Rune 的服务器列表同步（含 WSL）。

## rune-new-session

**Ctrl+Alt+N**（命令面板里搜「新建会话到」）。

- 从所有服务器（含 WSL）的项目列表里选一个目录，在该目录开新会话。原生 Ctrl+N 只能在「当前项目」和「默认目录」之间二选一，这个插件补上「指定项目」
- 顶部用下拉框切换服务器，下面只列出当前服务器的项目；项目行做成紧凑的单行（字母图标 + 项目名 + 路径），和 Rune 自带的项目列表风格一致
- 搜索框输入停下约 200ms 自动过滤（防抖），回车立即生效
- 「添加新项目…」用插件自带的文件夹浏览弹窗（走 `/api/fs/list`）：Windows 本机和 WSL 都在应用内选目录，不再弹系统文件选择器；本机可以逐级「上一级」退到磁盘列表（「此电脑」，列出 C:、D: 等盘符），再进入其他磁盘；路径框输入停下约 400ms 自动跳转，回车立即跳；支持 `~` 主目录，选定后登记项目并开新会话
- 「克隆仓库…」打开克隆弹窗，服务器沿用新建会话弹窗里当前选中的那个（不再单独选本机还是 WSL）：
  - 克隆目标目录按服务器分开记住：Windows 默认 `D:\code`，WSL 默认 `~/code`，各自记住改过的路径
  - 克隆时有实时进度条（解析 git 的 `--progress` 输出）
  - 可选浅克隆，勾上默认 `--depth 1`，层数可改
  - 克隆完自动注册项目并开一个新会话；点「取消」或按 Esc 返回新建会话弹窗
- WSL 发行版即使没在 Rune 里启动（`Servers.List()` 列不出来）也会被枚举出来显示，保证能给它添加项目；启动后还能列出已打开的项目
- 项目多时弹窗可滚动，搜索框和底部按钮固定
- 原生新建会话行为不变，只是多一个入口

## rune-wallpaper

**设置 → 背景图**。

| 控件 | 作用 |
| --- | --- |
| 选择图片… | 原生文件选择框，选中的图自动转 WebP（长边 2560、质量 82）并立刻生效 |
| 恢复默认 | 清掉背景图，回到 Rune 自带的纯色背景，不透明度也回到 15% |
| 不透明度 | 滑杆 5%–50%，拖动实时预览，松手保存 |

转 WebP 依赖 [ImageMagick](https://imagemagick.org/) 的 `magick`（`scoop install imagemagick`）。没装也能用，会原样复制原格式，只是体积大一些。

## rune-go-usage

在会话标题栏显示会话统计和 Go 额度标签；会话侧边的「Go 用量」面板显示 Go 限额和当前会话的用量（轮次、步数、Token 构成、费用、模型分布、耗时和 TPS）；全局用量（今天/7 天/30 天、热力图、工具等）在设置页的用量报表里，支持导出 Console 数据。

## rune-taskgraph

把当前屏幕上会话的子 agent 层级实时画成树或卡片图，从 `+` 菜单或命令面板打开。

## rune-betterui

在回复下面用原生卡片显示图表、表格、时间线、表单和选择项，用户的选择会作为下一条消息发回模型；设置页「BetterUI」可开关画板、表情回应和梗图，并可保存卡片、导入程序。

## rune-sidechat

在窗口右侧开第二个聊天列，可切换任意项目和会话，宽度与会话会记住；也能从当前会话的菜单或命令派生侧边聊天（fork），在不打扰主会话的情况下提问。

## 安装

Rune 固定从这些目录加载插件，没有设置项可改：

- `%APPDATA%\rune-opencode\plugins\<id>`（窗口插件，dev 渠道）
- `%APPDATA%\rune-opencode.stable\plugins\<id>`（窗口插件，稳定版）
- `%USERPROFILE%\.config\opencode\plugins\<id>`（服务端插件；rune-omo 的 `.server/` 由设置页按服务器复制到这里，不随窗口插件直接放）

`install.ps1` 没传 `-RunePlugins` 时自动选：有 `rune-opencode.stable` 就装稳定版，否则装 dev；`deploy.ps1` 会给已存在的各渠道目录都建 junction。

### 装到别人的电脑

```powershell
.\install.ps1              # 交互选择
.\install.ps1 -All         # 全装
.\install.ps1 -List        # 看装了什么
.\install.ps1 -Uninstall   # 卸载
```

增量复制，不会删目标里已有的文件（自定义壁纸能保住）。卸载前会先列出仓库里没有的文件，不加 `-Force` 就拦住。

### 本地开发

```powershell
.\deploy.ps1
```

建 junction 指向源码目录，改完代码重启 Rune 就能看到效果（或点插件列表里的「重新加载」）。普通用户权限即可，不需要管理员。

详细笔记（API 速查、踩坑记录、壁纸处理脚本、plugin.toml 的 JSON Schema）放在本地 `docs/`，不入库。

## 注意

- 改 `plugin.toml` 里的 `version` 或任何插件文件都会让 Rune 重新弹「启用插件？」信任框，**不点启用插件完全不跑**，界面上也不会有任何提示
- 插件要声明 `capabilities`（contract 1.21 起）：用户安装的插件只能拿到 `plugin.toml` 里写明的能力，默认空
- `plugin.toml` 的 `name` / `description` 显示在插件列表里，不可本地化，只能是静态英文；插件内部的文案走 `locales/`
- Rune 没有插件热重载开关，改了文件得点「重新加载」或重启

## License

MIT
