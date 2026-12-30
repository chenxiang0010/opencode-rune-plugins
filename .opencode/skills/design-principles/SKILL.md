---
name: design-principles
description: 本仓库（OpenCode Rune 插件集合）的长期决策原则。做新需求、重构、社区插件同步、配置/文件读写、入口合并或与上游冲突时自动使用；按「选 A 不选 B」做决定。
---

# 设计原则

每条来自本仓库的提交、代码和踩坑记录；冲突时按编号优先。

1. **我们的版本是主线，上游只是输入**
   - 选 A：保留我们的本地行为、入口、文案和精简（删 docs/test、本地补丁）；选 B：追上游原样或让上游覆盖冲突。
   - 同步 `rune-go-usage` / `rune-taskgraph` / `rune-bots` 时只移植有价值改动，保本地补丁，更新 `README.md` 上游基准表；上游改了类似内容也以我们的为准。
   - 证据：README 基准表与本地改动说明；`708f172`、`89f7678`、`rune-bots` 本地修复。

2. **设置只走全局，项目里不建全局配置软链接**
   - 选 A：rune-omo 只编辑各服务器的全局 `opencode.jsonc` 和插件目录 `options.json`；项目 `.omo` 保持本地实体目录，不链接到 `~/.local/share/opencode/omo`，也不给项目配置建 `project-config` 链接。选 B：恢复项目级设置页/右侧标签，或把 `.omo`、`opencode.jsonc` 软链接到全局目录。
   - 证据：用户明确回退项目级设置、右侧标签和全局软链接（取代 `23389d0`、`3cddbcd`、`8c0bc08`）。

3. **默认减法：旧入口可直接删/合并，不留兼容壳**
   - 选 A：删 `rune-clone` 并入 `rune-new-session`、去掉设置页作用域切换、删壁纸 `FromEncoded` 绕行；选 B：保留旧入口/兼容 stub/投机 guard。
   - 只实现观察到的用法；重复入口默认合并；不为假设场景加 validator/parser。
   - 证据：`89e5c91`、`4db2199`、`7fe31fa`。

4. **每个字段只在当前作用域内改，恢复默认 = 与会话相同**
   - 选 A：改 model 只增删当前作用域的 `model` 键，保留 `disabled` 等其它字段；恢复默认两边都删覆盖回到「与会话相同」，空 `agents` 一起清掉；选 B：把项目值写成默认模型、或顺手改全局/项目另一层。
   - 项目配置默认空并合并全局；读到 `/api/config` 的合并值不等于可以回写。
   - 证据：`01cf57a`、`8c0bc08`、`jsonc.js`。

5. **真实宿主行为 > 文档/缓存/直觉**
   - 选 A：先用真实 Rune API、真实 UI、真实文件证明假设；选 B：相信文档示例、假设缓存完整或只看「编译通过」。
   - 已知反例：reload 后 `/api/model` 会先给 9 个内置模型再变 79 个（`1f2f318`）；项目 `model:null` 不会覆盖全局；改插件会重新弹信任框且不能热重载；`Dialog.SelectAsync` 替代两级 flyout。
   - 缓存只存可确认完整的数据，否则下次重新读。

6. **配置文本保守编辑，可恢复**
   - 选 A：JSONC 用 `jsonc.js` 字符级增删，保留注释/格式/无关字段；重要写操作先另存备份、写完校验并重载；选 B：`JSON.parse/stringify` 整体重写、依赖固定 `.rune-bak`。
   - 写失败和重载失败要分别提示；测试后还原用户配置并确认链接未变。
   - 证据：`jsonc.js`、`writeConfig`、README 坑 19/20。

7. **按环境走正确通道，远程只读**
   - 选 A：rune-omo 配置读写在本机和 WSL 都走 `bun`（内容 base64 走 stdin，写 UTF-8 无 BOM；批量 model/disabled 改动一次读完一次写完再统一 reload）；WSL 用 `wsl.exe`（login PATH、不依赖 UNC 路径）；插件安装/卸载等目录操作 Windows 用 PowerShell；远程按地址服务器只读；选 B：逐 agent 反复起 PowerShell 读写、或把 Windows 写法硬套 WSL。
   - 可选外部工具缺失必须降级（如 `magick` 不存在时保留原格式），不阻塞主流程。
   - Psychoscript 单段同步执行超过 250ms 不 await 会被宿主以 `Stopped drawing` 杀掉：批量 jsonc 编辑不能在一口气循环里全改完，要用 `task.wait(0.001)` 等真定时器 Promise 每几个 agent 让出一次协程；监听 `servers.Changed` 时 busy/loading 不能丢事件（会漏掉启动时才上线的 WSL）。
   - 证据：README 坑 16-18/24，`config.js`/`envs.js`。

8. **宿主已有能力优先，插件小而独立**
   - 选 A：每个功能一个目录，`plugin.toml` 固定 contract `1.22`、只声明必需 capability，优先用 Rune 原生对话框/接口/设置页；选 B：自造弹窗/后台服务/新依赖。
   - 需要的绕行必须是实证后的最小补丁，宿主能力恢复后删掉。
   - 证据：各 `plugin.toml`、`rune-new-session` 用 `Dialog.SelectAsync`/`/api/fs/list`、`rune-wallpaper` 降级与保活。

9. **用户可见文案和验证一起交付**
   - 选 A：新增文案同步 `zh/en/zht`（社区插件保留其语言文件）；改动后真实打开 UI/接口验证；选 B：只改英文/只跑语法检查。
   - 交付说明实测结果和未验证项；测试配置必须还原。
