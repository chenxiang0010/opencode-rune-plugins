---
name: project-goals
description: 本仓库及核心子系统的可量化成功标准。设计、实现、验证、发布或做校准判断时使用；没有达到这里的阈值或没有真实证据就不算完成。
---

# 项目目标与成功标准

所有数字都来自当前仓库事实和实测；通用原则：**真实产物、真实接口、真实文件 diff，不接受代理指标。**

## 整个项目

| 目标 | 阈值 | 怎么测 |
| --- | --- | --- |
| 插件可加载交付 | 改动涉及的 JS 全部 `node --check` 通过；locale JSON 可解析；重启后在信任框点「启用」且页面能打开，0 个加载错误 | 运行检查 + 实际打开 Rune 对应页面/设置页 |
| 配置安全 | 目标文件之外改动字节数 = 0；git tracked 配置改动 = 0；项目 `.gitignore` 改动 = 0；链接仍是 SymbolicLink/Junction | 写前保存哈希/内容，写后 diff；检查 `Get-Item` 的 LinkType/Target；测试后还原并复核 |
| 多语言同步 | 自研插件 `zh/en/zht` 键集合差异 = 0；社区插件保留原有 `zh/zht` 键 | 对 `locales/*.json` 做键集合比较 |
| 社区插件同步 | `README.md` 上游基准提交不落后且不写错；本地改动清单全部保留；`rune-bots` 的 `remote-server/companion.test.mjs` 通过（依赖可用时） | 对照上游基准做 diff；跑 `bun test`；检查 README 表格 |
| 极简 | 新功能只新增必要入口；被合并/删除的旧入口引用数 = 0；无新增运行时依赖（可选外部工具除外） | `git diff` 审查 + `rg` 查旧名称 |
| 实测交付 | 每项声称都有至少一个真实证据（API 返回、文件内容/diff、截图/UI 观察）；测试配置还原 = true；未验证项明确列出 | 交付前逐条核对；不确定就标未验证 |

## 核心子系统

### rune-omo（含 `.server` 服务端半）

- **作用域隔离**：全局设置只改全局 `opencode.jsonc`；右侧面板只改项目 `.opencode/opencode.jsonc` 指向的 `project-config/<项目名>-<哈希>/` 文件；另一层文件哈希不变。
- **项目链接**：`.opencode/opencode.jsonc`、`.opencode/oh-my-opencode.jsonc` 保持符号链接；`.git/info/exclude` 有对应条目；被 git 跟踪的配置不替换、不忽略。
- **模型/档位完整**：加载完成后右侧面板模型数 = `/api/model` 总数且缺少的配置 provider 数 = 0（本机当前 79：magpie 70 + opencode 9）；有 variants 的模型必须出现档位下拉；选 `max` 保存后项目配置里 `agents.<id>.model.variant == "max"`。reload 后要等 provider 加载完（实测约 1-2 秒从 9 变 79），不完整结果不写缓存。
- **恢复默认**：全局和项目都只删当前作用域的 `model` 覆盖，回到与会话相同；保留 `disabled` 等字段；agent 删空后文件回到 `{}`，不留下 `{"agents":{}}`。
- **远程/只读**：非本机且非 WSL 的远程服务器写入必须被拒绝，不能偷偷改本地。
- **服务端半**：安装把 `.server/` 复制到服务器 `~/.config/opencode/plugins/rune-omo/` 并清掉旧 git omo-compat 条目；卸载删目录；`rune-omo/.server` 的 `bun run typecheck` 0 错误（依赖存在时）。

### rune-new-session

- `Ctrl+Alt+N` 或命令面板「新建会话到…」能打开；只列当前服务器的项目。
- 搜索输入停约 200ms 自动过滤，路径输入停约 400ms 自动跳转，回车立即生效。
- 「克隆仓库…」显示 git 进度；取消/Esc 回到新建会话弹窗；克隆成功登记项目并开新会话；目标目录按服务器记住（Windows `D:\code`、WSL `~/code`）。
- WSL 发行版即使未启动也能枚举到；项目多时可滚动，搜索框和底部按钮固定。

### rune-wallpaper

- 选图后：有 `magick` 时转 WebP，长边 ≤ 2560、质量 82；没有 `magick` 时原样复制、不报错。
- 「恢复默认」后 `src/fadedSrc/baked` 清空，不透明度回到 15%；滑杆范围 5%–50%，松手保存。
- LRU 压力下靠 1 秒心跳保活；句柄失效时整张重载，旧图在新图就绪前继续显示，不出现空帧。

### 社区插件（rune-go-usage / rune-taskgraph / rune-bots）

- 同步上游后本地保留项一个不丢：中文化、rune-go-usage 会话统计/本地配置、rune-taskgraph 启动重试/去重快捷键/Ctrl+滚轮交给宿主、rune-bots 中英提示词/隐藏 bot 会话与工作区 Agent 下拉/EdgeDock 修复。
- locale 键集合检查通过；taskgraph 光栅缓存最大 1024；bots companion 测试通过。

### 部署与安装

- `deploy.ps1` 给已存在的渠道（dev/stable/beta）和 `.config/opencode/plugins` 建 junction，可重复执行不报错。
- `install.ps1` 增量复制不删目标已有文件（壁纸能保住）；卸载在存在仓库里没有的文件且未加 `-Force` 时拦住。

## 前期人工校准清单（3 个节点）

1. **方案/原则门（写代码前）**
   - Agent 提交：匹配的原则编号、A/B 选择、将改文件、是否碰用户项目文件（必须为 0）、删除/合并哪些旧入口、最便宜实证探针。
   - 人工 eval：2 = 原样通过；1 = 小改；0 = 打回。
   - 移交条件：连续 5 次得 2 且 0 次配置安全违规，之后只抽查。

2. **实证证据门（说完成前）**
   - Agent 必须给出真实证据：API 输出、文件内容/哈希、截图/UI 观察；附还原结果和未验证项。
   - 人工 eval：每次抽查 3 条声称，重跑命令或看文件；出现代理指标/自报/未还原记 0。
   - 移交条件：连续 3 次 0 个虚假或不可复现声称，之后人工只抽查 1 条。

3. **交付/破坏性变更门（提交或推送前）**
   - 删除/合并入口、改链接/配置结构、同步上游插件时必须人工确认；Agent 列出计划改动 vs 实际 `git diff`、实测结果、未验证项。
   - 人工 eval：计划外文件数 = 0；误改用户配置 = 0；还原复核 = true；不自动提交/推送。
   - 移交条件：连续 5 次干净交付后，常规修复可自动验证；破坏性变更和社区同步仍保留人工确认，提交/推送继续等用户说。
