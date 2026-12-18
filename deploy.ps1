# 把本目录的插件链接到 Rune 的两个插件目录
# 用 junction 而不是复制，改一处即生效
$ErrorActionPreference = "Stop"

# 真实文件所在目录
$root = $PSScriptRoot
# 窗口插件的宿主目录：dev 渠道是 rune-opencode，稳定版是 rune-opencode.stable（beta 是 rune-opencode.beta）
# 只链接已经存在的数据目录，装了哪个渠道就部署到哪个；一个都没有时退回 dev 的路径
$appPlugins = @("rune-opencode", "rune-opencode.stable", "rune-opencode.beta") |
    ForEach-Object { Join-Path $env:APPDATA "$_\plugins" } |
    Where-Object { Test-Path -LiteralPath (Split-Path $_ -Parent) }
if (@($appPlugins).Count -eq 0) {
    $appPlugins = @(Join-Path $env:APPDATA "rune-opencode\plugins")
}
# 服务端插件的宿主目录
$cfgPlugins = Join-Path $env:USERPROFILE ".config\opencode\plugins"

# 确保宿主目录存在
$hostDirs = @($appPlugins) + @($cfgPlugins)
foreach ($dir in $hostDirs) {
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
}

# 逐个插件建立链接
Get-ChildItem $root -Directory | ForEach-Object {
    $name = $_.Name
    # 跳过非插件目录
    if (-not (Test-Path (Join-Path $_.FullName "plugin.toml"))) {
        Write-Host "skip $name (no plugin.toml)"
        return
    }
    foreach ($host_dir in $hostDirs) {
        $link = Join-Path $host_dir $name
        # 已存在的链接先删掉重建，真实目录则报错避免误删
        if (Test-Path $link) {
            $item = Get-Item $link -Force
            if ($item.LinkType) {
                Remove-Item $link -Force -Recurse
            } else {
                Write-Warning "$link 是真实目录，请手动确认后删除"
                return
            }
        }
        New-Item -ItemType Junction -Path $link -Target $_.FullName | Out-Null
        Write-Host "linked $name -> $($_.FullName)"
    }
}

Write-Host ""
Write-Host "完成。重启 OpenCode Rune，首次会弹「启用插件？」信任框，点「启用」。"
