// 背景图插件 —— server 部分
// 这里只声明插件 id；窗口部分在 gui-experimental.cjs，由桌面端单独加载
import { Plugin } from "@opencode/plugin"

export default Plugin.define({
  id: "rune-wallpaper",
  setup() {
    // 服务端无需做事，保持空实现
  },
})
