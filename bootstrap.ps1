param([ValidateSet("mirror","direct","ask")][string]$Source="ask")
$ErrorActionPreference="Stop"
Set-Location -LiteralPath $PSScriptRoot
if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -ne "AMD64") {throw "目前只支持 Windows x64。"}
if ($Source -eq "ask") {
 Write-Host "首次启动会在当前目录安装独立 Python 环境和画布依赖。"
 Write-Host "1  国内镜像（gh-proxy.com、阿里云 PyPI）"
 Write-Host "2  官方直连（GitHub、PyPI）"
 $choice=Read-Host "请选择下载渠道，直接回车使用镜像"
 if ($choice -eq "2") {$Source="direct"} elseif ($choice -in @("1","")) {$Source="mirror"} else {throw "已取消。"}
}
$cache=Join-Path $PSScriptRoot ".packages"
New-Item -ItemType Directory -Force -Path $cache | Out-Null
$env:UV_CACHE_DIR=Join-Path $cache "uv-cache"
$env:UV_PYTHON_INSTALL_DIR=Join-Path $cache "python"
$env:UV_PYTHON_NO_BIN="1"
$env:UV_HTTP_TIMEOUT="60"
$env:UV_LINK_MODE="copy"
$env:TEMP=$cache
$env:TMP=$cache
$index="https://pypi.org/simple"
$prefix=""
if ($Source -eq "mirror") {
 $prefix="https://gh-proxy.com/"
 $index="https://mirrors.aliyun.com/pypi/simple"
 $env:UV_PYTHON_INSTALL_MIRROR=$prefix+"https://github.com/astral-sh/python-build-standalone/releases/download"
}
$uv=Join-Path $cache "uv.exe"
$zip=Join-Path $cache "uv-0.10.4.zip"
$hash="0f0e22d7507633bfb38d9b42fb6a0341f1f74b8e80b070a31231c354812432a3"
if (!(Test-Path -LiteralPath $zip) -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $hash) {
 Write-Host "正在获取安装工具…"
 $ProgressPreference="SilentlyContinue"
 Invoke-WebRequest -Uri ($prefix+"https://github.com/astral-sh/uv/releases/download/0.10.4/uv-x86_64-pc-windows-msvc.zip") -UseBasicParsing -TimeoutSec 180 -OutFile $zip
}
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $hash) {throw "安装包校验失败，请切换下载渠道重试。"}
Expand-Archive -LiteralPath $zip -DestinationPath $cache -Force
$py=Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
if (!(Test-Path -LiteralPath $py)) {
 Write-Host "正在准备 Python 3.13…"
 & $uv venv --python 3.13 .venv
 if ($LASTEXITCODE) {throw "无法创建环境。请切换渠道或安装 Python 3.13 后重试。"}
}
Write-Host "正在安装画布依赖…"
$ErrorActionPreference="Continue"
& $uv pip install --python $py -r requirements.txt --index-url $index --quiet 2> .\bootstrap.log
 $ErrorActionPreference="Stop"
if ($LASTEXITCODE) {throw "画布依赖安装失败，请查看 bootstrap.log 或重新启动并切换渠道。"}
& $py -c "import aiohttp,psutil,PIL,tkinter"
if ($LASTEXITCODE) {throw "请安装包含 Tk 的 Python 3.13。"}
Write-Host "画布环境已就绪。"
