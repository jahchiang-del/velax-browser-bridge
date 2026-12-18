param([string]$Version = '')

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$ext = Join-Path $root 'extension'
$srv = Join-Path $root 'server'
$dist = Join-Path $root 'dist'

if (-not $Version) {
  $Version = (Get-Content -LiteralPath (Join-Path $ext 'manifest.json') -Raw | ConvertFrom-Json).version
}
$name = "Velax-Browser-Bridge-v$Version"
$stage = Join-Path $dist $name
$zip = Join-Path $dist "$name.zip"

Write-Host "打包 $name"
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

# 1) 扩展（免安装版直接加载这个目录）
Copy-Item -LiteralPath $ext -Destination (Join-Path $stage 'extension') -Recurse

# 2) 本地桥
$srvStage = Join-Path $stage 'server'
New-Item -ItemType Directory -Force -Path $srvStage | Out-Null
foreach ($f in 'server.js', 'console.html', 'package.json') {
  Copy-Item -LiteralPath (Join-Path $srv $f) -Destination $srvStage
}
$wsDir = Join-Path $srv 'node_modules\ws'
if (Test-Path -LiteralPath $wsDir) {
  New-Item -ItemType Directory -Force -Path (Join-Path $srvStage 'node_modules') | Out-Null
  Copy-Item -LiteralPath $wsDir -Destination (Join-Path $srvStage 'node_modules\ws') -Recurse
} else {
  Write-Warning 'server\node_modules\ws missing; the package will need npm install'
}

# 3) MCP 服务器（任意 AI 客户端接入用，零依赖）
Copy-Item -LiteralPath (Join-Path $root 'mcp') -Destination (Join-Path $stage 'mcp') -Recurse

# 4) 文档 / 技能 / 许可
Copy-Item -LiteralPath (Join-Path $root 'SKILL.md') -Destination $stage
Copy-Item -LiteralPath (Join-Path $root 'README.md') -Destination $stage
if (Test-Path (Join-Path $root 'LICENSE')) { Copy-Item -LiteralPath (Join-Path $root 'LICENSE') -Destination $stage }
Copy-Item -LiteralPath (Join-Path $root 'docs') -Destination (Join-Path $stage 'docs') -Recurse
Copy-Item -LiteralPath (Join-Path $root 'packaging\README.txt') -Destination (Join-Path $stage 'README.txt')
Copy-Item -LiteralPath (Join-Path $root 'packaging\start-bridge.cmd') -Destination $stage

Compress-Archive -LiteralPath $stage -DestinationPath $zip -CompressionLevel Optimal

$hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
$size = (Get-Item -LiteralPath $zip).Length
Set-Content -LiteralPath (Join-Path $dist 'SHA256SUMS.txt') -Value ("{0}  {1}.zip" -f $hash, $name) -Encoding ascii

Write-Host ''
Write-Host ("  file  : dist\{0}.zip" -f $name)
Write-Host ("  size  : {0:N0} bytes" -f $size)
Write-Host ("  sha256: {0}" -f $hash)
