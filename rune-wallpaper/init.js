// 窗口背景图 —— OpenCode Rune 桌面端 GUI 插件（窗口部分）
//
// 窗口 VM 里只能 require 三个模块：@opencode/plugin、@opencode/ui、@rune/signal。
// 写错模块名会被静默丢弃，所以这里只用这三个。

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

// 插件 id，要跟 plugin.toml 里的一致；换图片时靠它定位插件目录
const PLUGIN_ID = "rune-wallpaper";

// 自带的默认图。Images.Load 按插件目录的相对路径读
// 用 WebP：同样画质下体积只有 PNG 的 1/17，加载和显存占用都更省
const DEFAULT_SRC = "bg.webp";
// 默认不透明度：0.15，压得够低才不挡字
const DEFAULT_OPACITY = 0.15;
// Rune 空闲回收的图片预算是 16 MiB，解码权重按宽 × 高 × 16 / 3 计算。
// 壁纸现在走 Images.FromEncoded 交付（不挂源文件名），不参与这套预算统计，
// 所以这里只管解码后的显存，不承担避免被回收的责任。
const MAX_SIZE = 1728;
// 选图转 WebP 时的画质，82 是体积和画质的平衡点
const WEBP_QUALITY = 82;
// 设置页不透明度滑杆的范围（百分比）。存进 Store 的仍是 0~1 的小数
const OPACITY_MIN_PCT = 5;
const OPACITY_MAX_PCT = 50;
const OPACITY_STEP_PCT = 5;

// 选择图片时允许的扩展名（Images.Load 能解的格式）
const IMAGE_EXTS = ["png", "jpg", "jpeg", "webp", "bmp", "gif", "avif"];

module.exports = plugin.defineWindow(function (ctx) {
  const images = ctx.GetService("Images");
  const store = ctx.GetService("Store");
  const workspace = ctx.GetService("Workspace");
  const process = ctx.GetService("Process");
  const toast = ctx.GetService("Toast");
  const layout = ctx.GetService("Layout");
  const system = ctx.GetService("System");
  const i18n = ctx.GetService("I18n");

  // 取当前界面语言的文案。key 缺失时 I18n.T 会回退到 locales/en.json，再不行返回 key 本身
  function t(key, args) {
    return i18n.T(key, args);
  }

  // 两个持久化设置：图片文件名、不透明度。存在宿主数据库里，重启后还在
  const src = store.Value("src", DEFAULT_SRC);
  const opacity = store.Value("opacity", DEFAULT_OPACITY);
  // 拖动滑杆时设置页显示的值（0~1）。放内存里不写库，松手提交时才落到 opacity并更新壁纸
  const opacityPreview = store.Memory("opacityPreview", 0);
  // 上次烘焙好的图片信息持久化下来：重启后第一帧就能直接用烘焙图，
  // 不用等 PowerShell 重新生成，也不会先退回 opacity 方案
  const bakedPersisted = store.Value("baked", "");
  // 读取上次保存的烘焙图信息，内容不合法就返回 null
  function readBakedPersisted() {
    try {
      const value = JSON.parse(String(bakedPersisted.Get() || ""));
      if (value && typeof value.name === "string" && value.name) {
        return value;
      }
    } catch (e) {}
    return null;
  }
  const initialBaked = readBakedPersisted();
  // 烘焙好透明度的图片文件名、对应的原图和不透明度。
  // 烘焙图直接带 alpha 像素，渲染时就不需要节点的 opacity，避免整窗离屏图层
  const fadedSrc = store.Memory("fadedSrc", initialBaked ? initialBaked.name : "");
  const fadedFor = store.Memory("fadedFor", initialBaked ? String(initialBaked.source || "") : "");
  const fadedAlpha = store.Memory("fadedAlpha", initialBaked ? Number(initialBaked.alpha) || 0 : 0);
  // 烘焙是否进行中/失败：进行中且还没有可用烘焙图时先不画，避免退回离屏层
  const fadePending = store.Memory("fadePending", false);
  const fadeFailed = store.Memory("fadeFailed", false);
  // 每次重新烘焙时自增，旧的异步结果回来就丢掉
  let fadeToken = 0;
  // 插件目录的真实路径。开发机上是 junction，解析后指回源码目录。
  // 只用于设置页展示，解析失败就退回只显示文件名，不影响功能。
  // 用 Value 不用 Memory：Rune 1.1.0 的 Store 桥只暴露了 Value / SessionValue。
  const dirPath = store.Value("pluginDir", "");

  // 当前生效的不透明度：拖动中用预览值，平时读已保存的设置
  function liveOpacity() {
    const p = Number(opacityPreview.Get());
    return p > 0 ? p : opacity.Get();
  }

  // PowerShell 单引号字符串里，单引号要写两遍
  function psQuote(text) {
    return String(text).replace(/'/g, "''");
  }

  // 窗口插件的插件目录由宿主数据目录决定：dev 渠道是 %APPDATA%\rune-opencode，
  // 稳定版是 %APPDATA%\rune-opencode.stable（beta 等渠道同理），不能写死。
  // App.PluginDataDir() 返回 <data>\plugin-data\<id>，去掉末尾的 plugin-data\<id> 就是 <data>。
  const app = ctx.GetService("App");

  // 取当前渠道对应的 <data>\plugins\<id>；宿主没提供 App.PluginDataDir 时返回空串
  function hostPluginDir() {
    try {
      const pdd = app && app.PluginDataDir ? String(app.PluginDataDir() || "") : "";
      const m = /^(.*)[\\/]+plugin-data[\\/]+[^\\/]+[\\/]*$/i.exec(pdd);
      if (m && m[1]) return m[1].replace(/[\\/]+$/, "") + "\\plugins\\" + PLUGIN_ID;
    } catch (e) {
      // 老宿主没有这个接口，交给 dirExpr 里的兜底
    }
    return "";
  }

  // 给 PowerShell 用的 $dir 赋值语句
  function dirExpr() {
    const real = hostPluginDir();
    if (real) return "$dir = '" + psQuote(real) + "'";
    // 兜底：按渠道优先找存在的目录（稳定版 prod 用 .stable，dev/local 用无后缀）
    let channel = "";
    try { channel = String(app && app.Channel ? app.Channel : ""); } catch (e) {}
    const own = channel === "prod" ? "rune-opencode.stable" : channel === "beta" ? "rune-opencode.beta" : "rune-opencode";
    const candidates = own === "rune-opencode" ? ["rune-opencode", "rune-opencode.stable"] : [own, "rune-opencode"];
    const paths = candidates.map(function (d) {
      return "Join-Path $env:APPDATA '" + d + "\\plugins\\" + PLUGIN_ID + "'";
    });
    return "$dir = @(" + paths.join(", ") + ") | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1";
  }

  // 跑一段 PowerShell，返回 stdout。失败时返回 null，调用方自己决定怎么提示
  async function ps(script, timeout) {
    const result = await process.RunAsync({
      program: "powershell",
      args: ["-NoProfile", "-NonInteractive", "-Command", script],
      timeout: timeout || 60,
    });
    if (!result.ok) {
      const why = (result.stderr || result.error || t("err.unknown")).trim();
      return { ok: false, why: why };
    }
    return { ok: true, out: (result.stdout || "").trim() };
  }

  // 按当前不透明度生成一张带 alpha 的副本：优先用 ImageMagick 转 WebP，
  // 没有就用 WPF 解码后写 PNG。文件名带原图名、不透明度和原图修改时间，
  // 原图或透明度变了都会得到新文件名，Images.Load 按文件名缓存也不会拿到旧图。
  // 失败时静默返回，渲染继续显示上一张烘焙图。
  async function ensureFaded(source, alpha) {
    const pct = Math.round(Number(alpha) * 100);
    if (!source || !(pct > 0)) return;
    const token = ++fadeToken;
    // 不在这里清 failed：之前烘焙失败过的话，新一次尝试期间先继续走 opacity 兜底
    fadePending.Set(true);
    const safeBase = String(source).replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]+/g, "_");
    const base = "fade-" + pct + "-" + safeBase;
    const script = [
      "$ErrorActionPreference = 'Stop'",
      dirExpr(),
      "if (-not (Test-Path -LiteralPath $dir)) { throw (" + psQuote(t("err.pluginDir")) + " + $dir) }",
      "$src = Join-Path $dir '" + psQuote(source) + "'",
      "if (-not (Test-Path -LiteralPath $src)) { throw (" + psQuote(t("err.sourceImage")) + " + $src) }",
      "$alpha = " + String(pct / 100),
      "$stamp = (Get-Item -LiteralPath $src).LastWriteTimeUtc.Ticks",
      "$base = '" + base + "-' + $stamp",
      "$outWebp = Join-Path $dir ($base + '.webp')",
      "$outPng = Join-Path $dir ($base + '.png')",
      "$existing = if ((Test-Path -LiteralPath $outWebp) -and (Get-Item -LiteralPath $outWebp).Length -gt 0) { $outWebp } elseif ((Test-Path -LiteralPath $outPng) -and (Get-Item -LiteralPath $outPng).Length -gt 0) { $outPng } else { $null }",
      "if ($existing) {",
      "  Get-ChildItem -LiteralPath $dir -Filter 'fade-*' -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne (Split-Path -Leaf $existing) } | Remove-Item -Force -ErrorAction SilentlyContinue",
      "  Write-Output ('cached|' + (Split-Path -Leaf $existing))",
      "  exit 0",
      "}",
      "$magick = (Get-Command magick -ErrorAction SilentlyContinue).Source",
      "if ($magick) {",
      "  $ErrorActionPreference = 'Continue'",
      "  & $magick $src -auto-orient -resize '" + MAX_SIZE + "x" + MAX_SIZE + ">' -alpha set -channel A -evaluate multiply $alpha +channel -quality " + WEBP_QUALITY + " $outWebp 2>$null",
      "  $ErrorActionPreference = 'Stop'",
      "  if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $outWebp) -and (Get-Item -LiteralPath $outWebp).Length -gt 0) {",
      "    Get-ChildItem -LiteralPath $dir -Filter 'fade-*' -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne (Split-Path -Leaf $outWebp) } | Remove-Item -Force -ErrorAction SilentlyContinue",
      "    Write-Output ('magick|' + (Split-Path -Leaf $outWebp))",
      "    exit 0",
      "  }",
      "  if (Test-Path -LiteralPath $outWebp) { Remove-Item -LiteralPath $outWebp -Force -ErrorAction SilentlyContinue }",
      "}",
      "Add-Type -AssemblyName PresentationCore",
      "Add-Type -AssemblyName WindowsBase",
      "Add-Type -AssemblyName System.Xaml",
      "$pcRef = [System.Windows.Media.Imaging.BitmapDecoder].Assembly.Location",
      "$wbRef = [System.Windows.Threading.Dispatcher].Assembly.Location",
      "$xamlRef = [System.Xaml.XamlReader].Assembly.Location",
      "Add-Type -ReferencedAssemblies @($pcRef, $wbRef, $xamlRef) -TypeDefinition @\"",
      "using System;",
      "using System.IO;",
      "using System.Windows.Media;",
      "using System.Windows.Media.Imaging;",
      "public static class WallpaperFade {",
      "  public static void Run(string src, string dst, double alpha, int maxSize) {",
      "    using (var fs = File.OpenRead(src)) {",
      "      var dec = BitmapDecoder.Create(fs, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);",
      "      BitmapSource frame = dec.Frames[0];",
      "      double scale = Math.Min(1.0, Math.Min((double)maxSize / frame.PixelWidth, (double)maxSize / frame.PixelHeight));",
      "      if (scale < 1.0) frame = new TransformedBitmap(frame, new ScaleTransform(scale, scale));",
      "      var conv = new FormatConvertedBitmap(frame, PixelFormats.Bgra32, null, 0);",
      "      int w = conv.PixelWidth, h = conv.PixelHeight, stride = w * 4;",
      "      byte[] px = new byte[stride * h];",
      "      conv.CopyPixels(px, stride, 0);",
      "      byte a = (byte)Math.Round(Math.Max(0.0, Math.Min(1.0, alpha)) * 255.0);",
      "      for (int i = 3; i < px.Length; i += 4) px[i] = (byte)((px[i] * a + 127) / 255);",
      "      var bmp = BitmapSource.Create(w, h, 96, 96, PixelFormats.Bgra32, null, px, stride);",
      "      var enc = new PngBitmapEncoder();",
      "      enc.Frames.Add(BitmapFrame.Create(bmp));",
      "      using (var o = File.Create(dst)) enc.Save(o);",
      "    }",
      "  }",
      "}",
      "\"@",
      "[WallpaperFade]::Run($src, $outPng, $alpha, " + MAX_SIZE + ")",
      "if (-not (Test-Path -LiteralPath $outPng) -or (Get-Item -LiteralPath $outPng).Length -le 0) { throw 'fade image failed' }",
      "Get-ChildItem -LiteralPath $dir -Filter 'fade-*' -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne (Split-Path -Leaf $outPng) } | Remove-Item -Force -ErrorAction SilentlyContinue",
      "Write-Output ('wpf|' + (Split-Path -Leaf $outPng))",
    ].join("\n");
    const r = await ps(script, 120);
    if (token !== fadeToken) return;
    if (!r.ok) {
      fadePending.Set(false);
      fadeFailed.Set(true);
      return;
    }
    const parts = r.out.split("|");
    const name = parts[1];
    if (!name) {
      fadePending.Set(false);
      fadeFailed.Set(true);
      return;
    }
    fadedSrc.Set(name);
    fadedFor.Set(String(source));
    fadedAlpha.Set(pct / 100);
    fadePending.Set(false);
    fadeFailed.Set(false);
    // 记下来，下次启动可以直接用
    bakedPersisted.Set(JSON.stringify({ name: name, source: String(source), alpha: pct / 100 }));
  }

  // 解析插件目录的真实路径（junction 会指回源码目录），结果存进设置里。
  // 每次启动都重算一遍：插件目录被挪走时缓存的旧路径会失效，重算比判断是否过期简单。
  async function resolveDir() {
    const r = await ps(
      [
        "$ErrorActionPreference = 'Stop'",
        dirExpr(),
        "if (-not (Test-Path -LiteralPath $dir)) { throw (" + psQuote(t("err.pluginDir")) + " + $dir) }",
        "$item = Get-Item -LiteralPath $dir",
        // junction 的 Target 在 PS 5.1 里是字符串，7 里可能是数组，统一取第一个
        "if ($item.LinkType) { @($item.Target)[0] } else { $item.FullName }",
      ].join("\n"),
      20
    );
    if (r.ok && r.out) dirPath.Set(r.out);
  }

  // 当前背景图的完整路径，给设置页显示用
  function currentPath() {
    const name = src.Get();
    const dir = dirPath.Get();
    if (!dir) return name;
    return dir.replace(/[\\/]+$/, "") + "\\" + name;
  }

  // 打开原生文件选择框，把选中的图转成 WebP 放进插件目录，然后切过去
  async function pickImage() {
    let picked;
    try {
      picked = await workspace.PickFileAsync({
        title: t("pickImage.title"),
        extensions: IMAGE_EXTS,
      });
    } catch (e) {
      toast.Show({ title: t("toast.pickFailed"), description: String(e), variant: "error" });
      return;
    }
    if (!picked || picked.length === 0) return;

    const from = picked[0];
    const extMatch = /\.([A-Za-z0-9]+)$/.exec(from);
    const ext = extMatch ? extMatch[1].toLowerCase() : "png";
    // 每次都用新文件名：Images.Load 按 src 缓存，同名会拿到旧图
    const stamp = system.Now();
    const webpName = "bg-custom-" + stamp + ".webp";
    const rawName = "bg-custom-" + stamp + "." + ext;

    // 有 magick 就转 WebP（体积通常只剩 1/5），没有就原样复制。
    // 两种情况都顺手清掉旧的自定义图，避免插件目录越堆越多。
    const script = [
      "$ErrorActionPreference = 'Stop'",
      dirExpr(),
      "if (-not (Test-Path -LiteralPath $dir)) { throw (" + psQuote(t("err.pluginDir")) + " + $dir) }",
      "$src = '" + psQuote(from) + "'",
      "if (-not (Test-Path -LiteralPath $src)) { throw (" + psQuote(t("err.sourceImage")) + " + $src) }",
      "Get-ChildItem -LiteralPath $dir -Filter 'bg-custom-*' -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue",
      "$magick = (Get-Command magick -ErrorAction SilentlyContinue).Source",
      "if ($magick) {",
      "  $out = Join-Path $dir '" + webpName + "'",
      // 长边缩到 2560 以内，比例不动（画的时候 fit:cover 自己会裁）。
      // 单独把 ErrorActionPreference 放松：magick 往 stderr 写警告时，
      // Stop 模式会把它当成异常抛出，明明转换是成功的。
      "  $ErrorActionPreference = 'Continue'",
      "  & $magick $src -auto-orient -resize '" + MAX_SIZE + "x" + MAX_SIZE + ">' -quality " + WEBP_QUALITY + " $out 2>$null",
      "  $ErrorActionPreference = 'Stop'",
      "  if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $out)) {",
      "    $len = (Get-Item -LiteralPath $out).Length",
      "    $dim = ''",
      "    try { $dim = (& $magick identify -format '%wx%h' $out 2>$null) } catch { }",
      "    Write-Output ('webp|" + webpName + "|' + [math]::Round($len/1KB,1) + '|' + $dim)",
      "    exit 0",
      "  }",
      "}",
      // 没有 magick 或转换失败：原样复制，格式保持不变
      "$raw = Join-Path $dir '" + rawName + "'",
      "Copy-Item -LiteralPath $src -Destination $raw -Force",
      "$len2 = (Get-Item -LiteralPath $raw).Length",
      "Write-Output ('raw|" + rawName + "|' + [math]::Round($len2/1KB,1))",
    ].join("\n");

    const r = await ps(script, 120);
    if (!r.ok) {
      toast.Show({
        title: t("toast.processFailed"),
        description: r.why.slice(Math.max(0, r.why.length - 400)),
        variant: "error",
      });
      return;
    }

    // 输出格式：webp|<文件名>|<KB>|<宽x高>  或  raw|<文件名>|<KB>
    const parts = r.out.split("|");
    const kind = parts[0];
    const name = parts[1];
    if (!name) {
      toast.Show({ title: t("toast.processFailed"), description: t("toast.noOutputName"), variant: "error" });
      return;
    }

    // Set 之后槽位的 render 会自动重跑（它读了 src），新图立刻生效
    src.Set(name);
    ensureFaded(name, liveOpacity()).catch(function () {});
    if (kind === "webp") {
      toast.Show({
        title: t("toast.changed"),
        description: t("toast.changedWebp", { size: parts[2], dim: parts[3] || "" }),
        variant: "success",
      });
    } else {
      toast.Show({
        title: t("toast.changed"),
        description: t("toast.changedRaw", { ext: ext.toUpperCase(), size: parts[2] }),
        variant: "default",
      });
    }
  }

  // 在文件管理器里定位当前背景图，方便手动替换
  function revealCurrent() {
    // 目录还没解析出来时只有文件名，Reveal 会找不到东西，先催一次解析
    if (!dirPath.Get()) {
      resolveDir()
        .then(function () {
          if (dirPath.Get()) system.Reveal(currentPath());
        })
        .catch(function () {});
      toast.Show({ title: t("toast.locatingTitle"), description: t("toast.locatingDesc"), variant: "default" });
      return;
    }
    try {
      system.Reveal(currentPath());
    } catch (e) {
      toast.Show({ title: t("toast.revealFailed"), description: String(e), variant: "error" });
    }
  }

  // 回到插件自带的图和不透明度
  function resetAll() {
    src.Set(DEFAULT_SRC);
    opacity.Set(DEFAULT_OPACITY);
    opacityPreview.Set(0);
    ensureFaded(DEFAULT_SRC, DEFAULT_OPACITY).catch(function () {});
    toast.Show({ title: t("toast.reset"), variant: "success" });
  }

  // setup 阶段异步解析一次目录，拿到后设置页会自己刷新。
  // 解析失败不影响插件本身，设置页退回只显示文件名，所以这里吞掉异常
  resolveDir().catch(function () {});
  // 启动时先按当前设置烘焙一张；没烘焙完之前继续显示上一张烘焙图
  ensureFaded(src.Get(), opacity.Get()).catch(function () {});

  // 交给宿主解码的那张图：handedId 是句柄，handedKey 是它对应的文件名。
  // store.Memory 在热重载后还在，渲染里读它就能在交付完成时自动重画。
  const handedId = store.Memory("handedImageId", 0);
  const handedKey = store.Memory("handedImageKey", "");
  // Memory 会跨热重载存活，但重载后宿主那边的旧句柄已经失效，先清掉等重新交付
  handedId.Set(0);
  handedKey.Set("");

  // 自增令牌：交付是异步的，换图后旧的读取结果回来要丢掉
  let handoverToken = 0;
  // 正在交付的文件名，避免同一个名字重复起 PowerShell
  let handoverFor = "";
  // 交付失败过的文件名，换来新图前不再重试，免得每帧都起一次 PowerShell
  let handoverFailed = "";

  // base64 解码成字节。窗口 VM 里没有 Buffer / atob，只能自己算
  function b64ToBytes(text) {
    const table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const lookup = {};
    for (let i = 0; i < table.length; i++) lookup[table.charAt(i)] = i;
    const clean = String(text).replace(/[^A-Za-z0-9+/]/g, "");
    const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
    let buffer = 0;
    let bits = 0;
    let at = 0;
    for (let i = 0; i < clean.length; i++) {
      buffer = (buffer << 6) | lookup[clean.charAt(i)];
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out[at] = (buffer >> bits) & 0xff;
        at++;
      }
    }
    return out.subarray(0, at);
  }

  // 把插件目录里的烘焙图整块读出来交给宿主解码。
  // 走 Images.FromEncoded 的图不带源文件名，宿主按源 key 回收图片预算时不会把壁纸算进去，
  // 打开侧边栏插件（会生成大尺寸 SVG）时壁纸就不会被挤掉再重新解码——那一下闪就是这么来的。
  async function handOver(name) {
    if (!name) return;
    handoverFor = name;
    handoverFailed = "";
    const token = ++handoverToken;
    const script = [
      "$ErrorActionPreference = 'Stop'",
      dirExpr(),
      "if (-not (Test-Path -LiteralPath $dir)) { throw (" + psQuote(t("err.pluginDir")) + " + $dir) }",
      "$src = Join-Path $dir '" + psQuote(name) + "'",
      "if (-not (Test-Path -LiteralPath $src)) { throw (" + psQuote(t("err.sourceImage")) + " + $src) }",
      "[Convert]::ToBase64String([IO.File]::ReadAllBytes($src))",
    ].join("\n");
    const r = await ps(script, 60);
    // 期间换了图就丢掉这次结果
    if (token !== handoverToken) return;
    if (!r.ok || !r.out) {
      handoverFor = "";
      handoverFailed = name;
      return;
    }
    const bytes = b64ToBytes(r.out);
    if (bytes.length === 0) {
      handoverFor = "";
      handoverFailed = name;
      return;
    }
    const image = images.FromEncoded(bytes);
    if (token !== handoverToken) return;
    if (!image) {
      handoverFor = "";
      handoverFailed = name;
      return;
    }
    console.log("[wallpaper] handed over " + name + " (" + bytes.length + " bytes, id " + image + ")");
    const old = Number(handedId.Get()) || 0;
    handedId.Set(image);
    handedKey.Set(name);
    handoverFor = "";
    // 旧句柄不再画了，交回宿主释放
    if (old && old !== image) {
      try { images.Release(old); } catch (e) {}
    }
    // handedId 是 Store 值，render 读了它，Set 之后会自动重跑，不用额外通知
  }

  // 铺满整窗的背景图层
  ctx.AddSlot({
    id: "wallpaper",
    at: "window.overlay",
    order: -100,
    render: function (view) {
      const bakedName = String(fadedSrc.Get() || "");
      if (!bakedName) return null;

      // 交付句柄对得上当前文件名就用它：这图是 Images.FromEncoded 交进来的，
      // 不挂源文件名，宿主的图片预算回收不会把它算进去，侧边栏一开也不会被挤掉重解码。
      const delivered = String(handedKey.Get() || "") === bakedName ? Number(handedId.Get()) || 0 : 0;
      if (!delivered) {
        // 交付还没完成（或者失败）：先按文件名加载兜底，同时补一次交付
        if (handoverFor !== bakedName && handoverFailed !== bakedName) {
          handOver(bakedName).catch(function () { handoverFor = ""; });
        }
        const fallback = images.Load(bakedName, { maxSize: MAX_SIZE });
        const fallbackState = images.State(fallback);
        const fallbackVersion = "fallback|" + bakedName + "|" + fallbackState.status;
        return view.Memo("wallpaper", fallbackVersion, function () {
          return ui.image({
            key: "wallpaper-bg",
            image: fallback,
            w: "full",
            h: "full",
            fit: "cover",
          });
        });
      }
      const bakedImage = delivered;
      const bakedState = images.State(bakedImage);

      // loading/failed 时也必须保留 slot，返回 null 会把整个壁纸层从 overlay 中卸载。
      // status 加入 version，解码完成后要重建图片节点，不能复用加载中的空节点。
      const version = "handed|" + bakedImage + "|" + bakedState.status;
      return view.Memo("wallpaper", version, function () {
        return ui.image({
          key: "wallpaper-bg",
          image: bakedImage,
          w: "full",
          h: "full",
          fit: "cover",
        });
      });
    },
  });

  // 页面标题、命令名是注册时的静态字符串，切语言后要撤掉重注册；
  // render 里的文案宿主会跟着语言自己重跑，不用管。
  let registered = [];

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
    registered = [
      ctx.AddSettingsPage({
    id: "wallpaper",
    title: t("page.title"),
    description: t("page.description"),
    icon: "image",
    entries: [
      { id: "wallpaper-image", title: t("entry.image"), keywords: "wallpaper 背景 壁纸 图片 路径" },
      { id: "wallpaper-opacity", title: t("entry.opacity"), keywords: "opacity 透明度 浓淡" },
    ],
    render: function (view) {
      // 读三个设置，改完这里跟着刷新。
      // 图片那一行读 src 和 dirPath：换图或目录解析完成后 description 要跟着变
      const alpha = liveOpacity();
      const fullPath = currentPath();

      return ui.col({ key: "wp-page", gap: 20, pad: 4 }, [
        ui.settingsList({ key: "wp-list-image", title: t("list.image") }, [
          ui.settingsRow(
            {
              key: "wp-row-image",
              id: "wallpaper-image",
              title: t("row.image.title"),
              // 直接显示文件路径，悬停也能看到完整的（路径长了会被截断）
              description: fullPath,
              help: fullPath,
            },
            ui.row({ key: "wp-image-actions", gap: 8 }, [
              ui.button({
                key: "wp-pick",
                text: t("action.pick"),
                variant: "primary",
                icon: "image",
                onPress: pickImage,
              }),
              ui.button({
                key: "wp-reset",
                text: t("action.reset"),
                variant: "ghost",
                onPress: resetAll,
              }),
              ui.iconButton({
                key: "wp-reveal",
                icon: "folder",
                help: t("action.reveal"),
                onPress: revealCurrent,
              }),
            ])
          ),
        ]),
        ui.settingsList({ key: "wp-list-look", title: t("list.appearance") }, [
          ui.settingsRow(
            {
              key: "wp-row-opacity",
              id: "wallpaper-opacity",
              title: t("row.opacity.title"),
              description: t("row.opacity.description"),
            },
            ui.slider({
              key: "wp-opacity-slider",
              value: Math.round(alpha * 100),
              min: OPACITY_MIN_PCT,
              max: OPACITY_MAX_PCT,
              step: OPACITY_STEP_PCT,
              showValue: true,
              w: 220,
              onChange: function (event) {
                // 1.22 的滑块事件带 numberValue（数字）和 committed（是否松手提交）
                const next = Number(event.numberValue) / 100;
                if (!(next > 0)) return;
                if (event.committed) {
                  opacity.Set(next);
                  opacityPreview.Set(0);
                  ensureFaded(src.Get(), next).catch(function () {});
                } else {
                  opacityPreview.Set(next);
                }
              },
            })
          ),
        ]),
      ]);
    },
  }),
    ];

    // 命令面板里也能直接跳到这个设置页
    registered.push(ctx.AddCommand({
      id: "settings",
      title: t("command.settings"),
      group: t("group.appearance"),
      run: function () {
        layout.OpenSettings("wallpaper");
      },
    }));
  }

  registerAll();

  // 语言变了：撤掉旧贡献，用新语言重新注册
  i18n.Changed.Connect(function () { registerAll(); });
});
