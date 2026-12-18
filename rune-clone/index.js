// 克隆仓库插件 —— server 部分
// 窗口部分在 init.js，由桌面端单独加载；这里只声明插件 id，让 /api/plugin 能看到它
import { Plugin } from "@opencode/plugin"

export default Plugin.define({
  id: "rune-clone",
  setup() {
    // 服务端无需做事，保持空实现
  },
})
