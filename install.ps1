#Requires -Version 5.1
<#
.SYNOPSIS
    把本仓库的插件装到 Rune。复制安装，装完和仓库无关。

.DESCRIPTION
    Rune 固定从这些目录加载插件，没有设置项、也没有 CLI 参数能改：
      窗口插件    %APPDATA%\rune-opencode\plugins\<id>\（dev 渠道；稳定版为 %APPDATA%\rune-opencode.stable\plugins\<id>\）
      服务端插件  %USERPROFILE%\.config\opencode\plugins\<id>\

    开发机请用 deploy.ps1（junction 链接，改一处即生效）；
    给别人装用这个（复制一份过去）。

.PARAMETER Plugins
    要装的插件，写 id 或目录名，逗号分隔。例如 -Plugins rune-omo,rune-new-session

.PARAMETER All
    全部插件。

.PARAMETER Uninstall
    卸载。范围由 -Plugins / -All 决定，不带就交互选择。

.PARAMETER List
    只列状态，不动任何文件。

.PARAMETER Force
    允许两件平时会拦下来的事：把 junction 换成实体拷贝；卸载时连仓库里没有的文件一起删。

.PARAMETER Purge
    镜像复制，删掉目标目录里源目录没有的文件。默认不删——背景图插件的自定义壁纸就存在插件目录里。

.PARAMETER WindowOnly
    只装窗口插件（%APPDATA%），不动 .config\opencode\plugins。

.PARAMETER RunePlugins
    窗口插件目录。默认自动选：存在 %APPDATA%\rune-opencode.stable 就装稳定版，否则装 dev（%APPDATA%\rune-opencode\plugins）。

.PARAMETER DryRun
    只打印将要做什么，不动文件。

.EXAMPLE
    .\install.ps1
    交互选择要装哪些。

.EXAMPLE
    .\install.ps1 -All

.EXAMPLE
    .\install.ps1 -Plugins rune-omo,rune-wallpaper

.EXAMPLE
    .\install.ps1 -List

.EXAMPLE
    .\install.ps1 -Uninstall -Plugins rune-new-session
#>
[CmdletBinding()]
param(
    [string[]]$Plugins,
    [switch]$All,
    [switch]$Uninstall,
    [switch]$List,
    [switch]$Force,
    [switch]$Purge,
    [switch]$WindowOnly,
    [switch]$DryRun,
    [string]$RunePlugins = "",
    [string]$ServerPlugins = (Join-Path $env:USERPROFILE ".config\opencode\plugins")
)

$ErrorActionPreference = "Stop"

# 窗口插件目录随渠道不同：dev 是 %APPDATA%\rune-opencode\plugins，
# 稳定版是 %APPDATA%\rune-opencode.stable\plugins。没传 -RunePlugins 时自动选
if (-not $RunePlugins) {
    $stableData = Join-Path $env:APPDATA "rune-opencode.stable"
    if (Test-Path -LiteralPath $stableData) {
        $RunePlugins = Join-Path $stableData "plugins"
    } else {
        $RunePlugins = Join-Path $env:APPDATA "rune-opencode\plugins"
    }
}

# ---------------- 读 plugin.toml ----------------

# 取 toml 里 key = "字符串" 的值，没有就返回空串
function Get-TomlString {
    param([string]$Text, [string]$Key)
    $m = [regex]::Match($Text, '(?m)^\s*' + [regex]::Escape($Key) + '\s*=\s*"([^"]*)"')
    if ($m.Success) { return $m.Groups[1].Value }
    return ""
}

# 取 toml 里 key = ["a", "b"] 的数组，没有就返回空数组
function Get-TomlArray {
    param([string]$Text, [string]$Key)
    $m = [regex]::Match($Text, '(?m)^\s*' + [regex]::Escape($Key) + '\s*=\s*\[([^\]]*)\]')
    if (-not $m.Success) { return @() }
    $out = @()
    foreach ($item in [regex]::Matches($m.Groups[1].Value, '"([^"]*)"')) {
        $out += $item.Groups[1].Value
    }
    return $out
}

# 扫本脚本所在目录，列出所有带 plugin.toml 的插件
function Get-RepoPlugins {
    $out = @()
    foreach ($dir in (Get-ChildItem -LiteralPath $PSScriptRoot -Directory)) {
        $toml = Join-Path $dir.FullName "plugin.toml"
        if (-not (Test-Path -LiteralPath $toml)) { continue }
        $text = Get-Content -LiteralPath $toml -Raw -Encoding UTF8
        $out += [pscustomobject]@{
            Folder  = $dir.Name
            Dir     = $dir.FullName
            Id      = (Get-TomlString $text "id")
            Name    = (Get-TomlString $text "name")
            Version = (Get-TomlString $text "version")
            Desc    = (Get-TomlString $text "description")
            OS      = (Get-TomlArray $text "os")
        }
    }
    return $out
}

# 目标路径的状态：absent 不存在 / link 是链接 / dir 实体目录 / file 是个同名文件
function Get-DestState {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return "absent" }
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.LinkType) { return "link" }
    if ($item.PSIsContainer) { return "dir" }
    return "file"
}

# 读目标目录里已装的版本，没有就返回空串
function Get-InstalledVersion {
    param([string]$Path)
    $toml = Join-Path $Path "plugin.toml"
    if (-not (Test-Path -LiteralPath $toml)) { return "" }
    return (Get-TomlString (Get-Content -LiteralPath $toml -Raw -Encoding UTF8) "version")
}

# 删掉一个链接本身，不动它指向的内容。
# 不能用 Remove-Item -Recurse：PS 5.1 会顺着链接进去把目标目录也删了。
function Remove-Link {
    param([string]$Path)
    try {
        [System.IO.Directory]::Delete($Path, $false)
    } catch {
        cmd /c rmdir "$Path" | Out-Null
        if (Test-Path -LiteralPath $Path) { throw "删不掉链接: $Path" }
    }
}

# 列出目录下所有文件的相对路径（含子目录）。
# 用 Get-ChildItem -Name 而不是自己 Substring：TEMP 之类被重定向过的目录，
# FullName 和传进来的根路径前缀可能对不上，减长度会切错位。
function Get-RelativeFiles {
    param([string]$Root)
    Push-Location -LiteralPath $Root
    try {
        return @(Get-ChildItem -File -Recurse -Force -Name)
    } finally {
        Pop-Location
    }
}

# 列出目标目录里有、源目录里没有的文件（相对路径）。
# 卸载前用来提醒：背景图插件的自定义壁纸就存在插件目录里。
function Get-ExtraFiles {
    param([string]$Repo, [string]$Dest)
    $known = @{}
    foreach ($rel in (Get-RelativeFiles $Repo)) { $known[$rel] = 1 }
    $extra = @()
    foreach ($rel in (Get-RelativeFiles $Dest)) {
        if (-not $known.ContainsKey($rel)) { $extra += $rel }
    }
    return $extra
}

# 用 robocopy 把源目录复制到目标目录。
# /E 是增量覆盖，不删目标里多出来的文件。
function Copy-PluginDir {
    param([string]$From, [string]$To, [bool]$DoPurge, [bool]$DoDryRun)

    if ($DoDryRun) {
        $tail = ''
        if ($DoPurge) { $tail = ' /PURGE' }
        Write-Host ('    [dry-run] robocopy "' + $From + '" "' + $To + '" /E' + $tail) -ForegroundColor DarkGray
        return
    }

    if (-not (Test-Path -LiteralPath $To)) {
        New-Item -ItemType Directory -Path $To -Force | Out-Null
    }

    # 只排除 .git；.server/vendor/lsp/node_modules 是服务端负载的一部分，需要一起复制
    $rcArgs = @($From, $To, "/E", "/R:1", "/W:1", "/NFL", "/NDL", "/NJH", "/NJS", "/XD", ".git")
    if ($DoPurge) { $rcArgs += "/PURGE" }

    $lines = & robocopy @rcArgs
    $code = $LASTEXITCODE
    # robocopy 的 0-7 都算成功，8 及以上才是失败
    if ($code -ge 8) {
        throw "robocopy 失败（退出码 $code）：$($lines -join ' | ')"
    }
}

# 服务端插件的源目录：带 .server 的插件（rune-omo）只把 .server 里的内容装到服务端目录
function Get-ServerSource {
    param($Plugin)
    $srv = Join-Path $Plugin.Dir ".server"
    if (Test-Path -LiteralPath $srv) { return $srv }
    return $Plugin.Dir
}

# 插件有没有服务端插件：有 .server 目录、index.js 或 package.json 之一
function Test-HasServerHalf {
    param($Plugin)
    foreach ($name in @(".server", "index.js", "package.json")) {
        if (Test-Path -LiteralPath (Join-Path $Plugin.Dir $name)) { return $true }
    }
    return $false
}

# 交互式挑插件，返回选中的插件对象数组
function Select-PluginsInteractive {
    param($Available)

    Write-Host ""
    Write-Host "可装的插件：" -ForegroundColor Cyan
    for ($i = 0; $i -lt $Available.Count; $i++) {
        $p = $Available[$i]
        Write-Host ("  [{0}] {1,-16} v{2,-8} {3}" -f ($i + 1), $p.Folder, $p.Version, $p.Name)
        if ($p.Desc) { Write-Host ("       " + $p.Desc) -ForegroundColor DarkGray }
    }
    Write-Host ""

    while ($true) {
        $ans = Read-Host "选哪几个（逗号分隔编号，a=全部，回车=取消）"
        if ($null -eq $ans) { return @() }
        $ans = $ans.Trim()
        if ($ans -eq "") { return @() }
        if ($ans -match '^(a|all|\*)$') { return $Available }

        $picked = @()
        $ok = $true
        foreach ($token in ($ans -split '[,，\s]+')) {
            if ($token -eq "") { continue }
            if ($token -match '^(\d+)-(\d+)$') {
                for ($n = [int]$Matches[1]; $n -le [int]$Matches[2]; $n++) {
                    if ($n -ge 1 -and $n -le $Available.Count) { $picked += $Available[$n - 1] }
                }
                continue
            }
            $n = 0
            if (-not [int]::TryParse($token, [ref]$n)) { $ok = $false; break }
            if ($n -lt 1 -or $n -gt $Available.Count) { $ok = $false; break }
            $picked += $Available[$n - 1]
        }

        if (-not $ok) { Write-Host "编号不对，再来一次。" -ForegroundColor Yellow; continue }
        if ($picked.Count -eq 0) { Write-Host "一个都没选。" -ForegroundColor Yellow; continue }

        # 去重
        $seen = @{}
        $uniq = @()
        foreach ($p in $picked) {
            if (-not $seen.ContainsKey($p.Folder)) { $seen[$p.Folder] = 1; $uniq += $p }
        }
        return $uniq
    }
}

# ---------------- 主流程 ----------------

$available = Get-RepoPlugins
if ($available.Count -eq 0) {
    Write-Host "这个目录下没有找到带 plugin.toml 的插件。" -ForegroundColor Red
    exit 1
}

# 按平台过滤，不是 windows 的插件直接剔掉
$supported = @()
foreach ($p in $available) {
    if ($p.OS.Count -eq 0 -or ($p.OS -contains "windows")) {
        $supported += $p
    } else {
        Write-Host ("跳过 {0}：只支持 {1}" -f $p.Folder, ($p.OS -join ", ")) -ForegroundColor DarkGray
    }
}
$available = $supported

$destinations = @($RunePlugins)
if (-not $WindowOnly) { $destinations += $ServerPlugins }

# --- 只列状态 ---
if ($List) {
    Write-Host ""
    Write-Host ("窗口插件    " + $RunePlugins) -ForegroundColor DarkGray
    if (-not $WindowOnly) { Write-Host ("服务端插件  " + $ServerPlugins) -ForegroundColor DarkGray }
    Write-Host ""
    foreach ($p in $available) {
        $path = Join-Path $RunePlugins $p.Folder
        $state = Get-DestState $path
        $installed = Get-InstalledVersion $path
        $flag = switch ($state) {
            "absent" { "未安装" }
            "link"   { "已装（junction，开发模式）" }
            "dir"    { "已装（复制）" }
            "file"   { "冲突：同名文件" }
        }
        $verText = ""
        if ($installed) { $verText = "v" + $installed }
        Write-Host ("  {0,-16} 仓库 v{1,-8} {2} {3}" -f $p.Id, $p.Version, $flag, $verText)
    }
    Write-Host ""
    exit 0
}

# --- 决定装/卸哪些 ---
if ($All) {
    $chosen = $available
} elseif ($Plugins) {
    $chosen = @()
    foreach ($name in $Plugins) {
        $hit = @($available | Where-Object { $_.Id -eq $name -or $_.Folder -eq $name })
        if ($hit.Count -eq 0) {
            Write-Host "找不到插件: $name" -ForegroundColor Red
            exit 1
        }
        $chosen += $hit[0]
    }
} else {
    $chosen = Select-PluginsInteractive $available
}

if ($chosen.Count -eq 0) {
    Write-Host "没选插件，退出。"
    exit 0
}

$failed = 0

# --- 卸载 ---
if ($Uninstall) {
    Write-Host ""
    foreach ($p in $chosen) {
        foreach ($destRoot in $destinations) {
            $path = Join-Path $destRoot $p.Folder
            $state = Get-DestState $path
            if ($state -eq "absent") { continue }

            if ($state -eq "file") {
                Write-Host ("跳过（同名文件，不是插件目录）: " + $path) -ForegroundColor Yellow
                $failed++
                continue
            }

            if ($state -eq "link") {
                if ($DryRun) {
                    Write-Host ("  [dry-run] 删链接 " + $path) -ForegroundColor DarkGray
                } else {
                    Remove-Link $path
                    Write-Host ("  已删链接 " + $path) -ForegroundColor DarkGray
                }
                continue
            }

            # 实体目录：先看有没有仓库里没有的文件；服务端插件按 .server 目录对比
            $repoDir = $p.Dir
            if ($destRoot -eq $ServerPlugins) { $repoDir = Get-ServerSource $p }
            $extra = Get-ExtraFiles -Repo $repoDir -Dest $path
            if ($extra.Count -gt 0) {
                Write-Host ("  {0} 里有 {1} 个仓库没有的文件（可能是你自己的壁纸）：" -f $path, $extra.Count) -ForegroundColor Yellow
                foreach ($e in ($extra | Select-Object -First 5)) { Write-Host ("    " + $e) -ForegroundColor DarkGray }
                if (-not $Force) {
                    Write-Host "  要一起删就加 -Force；想留着就先自己拷走。" -ForegroundColor Yellow
                    $failed++
                    continue
                }
            }

            if ($DryRun) {
                Write-Host ("  [dry-run] 删目录 " + $path) -ForegroundColor DarkGray
            } else {
                Remove-Item -LiteralPath $path -Recurse -Force
                Write-Host ("  已删 " + $path) -ForegroundColor DarkGray
            }
        }
    }

    Write-Host ""
    if ($failed -gt 0) { Write-Host "有 $failed 项没处理，看上面的提示。" -ForegroundColor Yellow }
    Write-Host "卸载完。重启 OpenCode Rune 生效。" -ForegroundColor Green
    exit 0
}

# --- 安装 ---
Write-Host ""
$attempted = 0
foreach ($p in $chosen) {
    Write-Host ("安装 {0} v{1}  {2}" -f $p.Id, $p.Version, $p.Name) -ForegroundColor Cyan

    $pluginRoots = @($RunePlugins)
    if (-not $WindowOnly -and (Test-HasServerHalf $p)) { $pluginRoots += $ServerPlugins }

    # 只有窗口半的插件不该留在服务端插件目录：旧版本可能留下过占位副本，顺手清掉
    if (-not $WindowOnly -and -not (Test-HasServerHalf $p)) {
        $stale = Join-Path $ServerPlugins $p.Folder
        $staleState = Get-DestState $stale
        if ($staleState -eq "link") {
            if ($DryRun) {
                Write-Host ("  [dry-run] 删除多余的服务端链接 " + $stale) -ForegroundColor DarkGray
            } else {
                Remove-Link $stale
                Write-Host ("  清理多余的服务端链接 " + $stale) -ForegroundColor DarkGray
            }
        } elseif ($staleState -eq "dir") {
            if ($DryRun) {
                Write-Host ("  [dry-run] 删除多余的服务端副本 " + $stale) -ForegroundColor DarkGray
            } else {
                Remove-Item -LiteralPath $stale -Recurse -Force
                Write-Host ("  清理多余的服务端副本 " + $stale) -ForegroundColor DarkGray
            }
        }
    }

    foreach ($destRoot in $pluginRoots) {
        $attempted++
        $path = Join-Path $destRoot $p.Folder
        $state = Get-DestState $path

        if ($state -eq "link") {
            if (-not $Force) {
                Write-Host ("  跳过：{0} 是 junction（开发链接）。开发机用 deploy.ps1；确实要换成复制就加 -Force。" -f $path) -ForegroundColor Yellow
                $failed++
                continue
            }
            if ($DryRun) {
                Write-Host ("  [dry-run] 删链接 " + $path) -ForegroundColor DarkGray
            } else {
                Remove-Link $path
            }
            $state = "absent"
        }

        if ($state -eq "file") {
            Write-Host ("  失败：{0} 是个文件，先自己处理掉" -f $path) -ForegroundColor Red
            $failed++
            continue
        }

        $src = $p.Dir
        if ($destRoot -eq $ServerPlugins) { $src = Get-ServerSource $p }
        Copy-PluginDir -From $src -To $path -DoPurge:$Purge -DoDryRun:$DryRun
        Write-Host ("  -> " + $path) -ForegroundColor DarkGray
    }
}

Write-Host ""
if ($failed -gt 0) {
    Write-Host "有 $failed 项没装成，看上面的提示。" -ForegroundColor Yellow
    if ($failed -lt $attempted) { Write-Host "其余的已经装好。" }
} else {
    Write-Host "装完了。" -ForegroundColor Green
}
Write-Host "重启 OpenCode Rune 生效；版本变过会弹「启用插件？」，点「启用」。" -ForegroundColor Green
if (-not $DryRun) {
    Write-Host ""
    Write-Host "插件目录：" -ForegroundColor DarkGray
    foreach ($d in $destinations) { Write-Host ("  " + $d) -ForegroundColor DarkGray }
}
