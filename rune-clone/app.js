// 克隆仓库 —— app 半（每个进程一份，菜单栏在这里）
//
// 菜单项只能从 app 半加。点击后把「打开克隆弹窗」的请求写进 Store，
// window 半监听这个值，收到就弹窗。

const plugin = require("@opencode/plugin");

module.exports = plugin.defineApp(function (ctx) {
  const store = ctx.GetService("Store");
  const i18n = ctx.GetService("I18n");

  // 每点一次菜单就 +1，window 半靠这个数字变化知道该弹窗了
  const request = store.Value("cloneRequest", 0);

  // 菜单标签是注册时的静态字符串，切语言后要撤掉重注册
  let item = null;

  // 注册菜单项（重复调用会先撤掉旧的）
  function register() {
    if (item) {
      try { item.Withdraw(); } catch (e) {}
    }
    item = ctx.AddMenubarItem({
      menu: "file",
      id: "clone-repo",
      label: i18n.T("menubar.clone"),
      order: 10,
      bind: "mod+shift+g",
      run: function () {
        request.Set(request.Get() + 1);
      },
    });
  }

  register();
  i18n.Changed.Connect(register);
});
