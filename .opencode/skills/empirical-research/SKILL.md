---
name: empirical-research
description: 遇到新需求、想法或改动前使用：先对照 design-principles 和 project-goals，再设计最小成本的实证检验（真实 API、临时项目、真实 Rune UI），用数据下结论，不凭感觉。
---

# 实证研究

1. **先对照原则和目标**
   - 读 `design-principles` / `project-goals`；写 1-3 行：要验证什么假设、哪种行为会证伪、最便宜的探针是什么。
   - 如果现有入口重复或旧兼容挡路，先评估能否按原则 3 删除/合并，再做新实现。

2. **查现成证据**
   - 先看 `git log`、`README.md`、本地 `docs/README-full.md` 的「踩过的坑」、相关代码注释和同子系统实现。
   - 文档只是线索；宿主真实行为以当前 Rune/API/文件为准。

3. **按改动类型选最小探针**
   - **Rune/OpenCode API**：带 `x-opencode-directory` 直接请求真实接口（`/api/config`、`/api/model`、`/api/agent`、`/api/provider`、`/api/fs/list`）；注意 `/api/config` 是顶层数组、按文档优先级合并；reload 后 `/api/model` 可能先 9 个再 79 个，要观察等待过程。
   - **配置/文件写入**：先备份全局和项目配置；用临时项目目录或临时文件测试 `null` / `""` / 省略 / 对象 / variant 的合并语义；写后看真实文件内容和字节 diff；最后还原并核对哈希/链接。
   - **WSL/跨环境**：用 `wsl.exe` 在发行版里跑，显式补 PATH，不依赖 `\\wsl.localhost` 路径，脚本结尾不要用 `&&` 导致退出码 1；确认退出码 0。
   - **Rune UI/宿主**：改插件文件后要重启并实际点「启用插件？」信任框；没有热重载；用真实点击/输入/截图观察设置页、右侧面板、toast 和刷新后的值，不能只看代码。
   - **社区插件同步**：先拉上游基准，列出本地改动清单，再移植；以我们的版本为主，不为追上游删本地功能。
   - **性能/取舍**：先记 baseline（耗时、模型数、帧/内存/文件大小），再做最小改动复测；无数据不宣称优化。

4. **下结论**
   - 预期阈值写在实验前；结果不符合时先怀疑观察方法，再定位代码根因（`pstack` 的 prove-it-works / fix-root-causes）。
   - 只修第一处根因，不做掩盖症状的 guard；同类问题一起查。
   - 新发现如果会长期影响决策，更新 `design-principles` 或 `project-goals` 并同步 `docs/README-full.md`。

5. **交付证据**
   - 说明：假设、实验/命令、实际数据、结论（采纳/放弃/更小方案）、还原情况、未验证项。
   - 可重复脚本只有需要审计时才提交；测试用配置必须还原。
