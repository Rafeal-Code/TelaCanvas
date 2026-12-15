param([ValidateSet("mirror", "direct", "ask")][string]$Source = "ask")

$ErrorActionPreference = "Stop"
$log = Join-Path $PSScriptRoot "bootstrap.log"
$venv = Join-Path $PSScriptRoot ".venv"
$repair = "原环境已保留。请关闭画布，将当前目录的 .venv 改成未使用的名称，再双击「启动画布.cmd」重建。"

function Write-SetupLog([string]$Message) {
    # Windows PowerShell 5 previously wrote bootstrap.log as UTF-16.
    if (Test-Path -LiteralPath $log -PathType Leaf) {
        Add-Content -LiteralPath $log -Value $Message
    } else {
        Add-Content -LiteralPath $log -Value $Message -Encoding UTF8
    }
}

function Invoke-SetupStep([string]$Exe, [string[]]$Arguments, [string]$Failure) {
    $ErrorActionPreference = "Continue"
    try {
        $output = & $Exe @Arguments 2>&1
        # PowerShell 5 sets $? to false for uv's normal progress on stderr.
        $code = $LASTEXITCODE
    } catch {
        Write-SetupLog $_.Exception.Message
        throw $Failure
    }
    if ($code -ne 0) {
        $detail = ($output | Where-Object { "$_" -notmatch '^WARN Skipping file for ' }) -join [Environment]::NewLine
        Write-SetupLog "$Exe ($code) $detail"
        if ($detail -match 'Hash mismatch') {
            throw "下载的依赖与校验清单不一致，已停止安装。请核对画布压缩包来源，重新完整解压后使用官方直连。"
        }
        if ($detail -match '(?m)^(ModuleNotFoundError|ImportError):.*\b_?tkinter\b') { throw "Python 缺少 Tk 组件。请使用包含 Tk 的 Python 3.13。" }
        if ($detail -match 'ModuleNotFoundError|ImportError') { throw "画布依赖缺失或无法加载。" }
        throw $Failure
    }
}

function Assert-CanvasEnvironment([string]$Folder) {
    $py = Join-Path $Folder "Scripts\python.exe"
    if (!(Test-Path -LiteralPath $py -PathType Leaf) -or !(Test-Path -LiteralPath (Join-Path $Folder "pyvenv.cfg") -PathType Leaf)) {
        throw "未找到完整的 Python 环境，缺少 python.exe 或 pyvenv.cfg。"
    }
    $probe = "import sys; sys.exit(1) if sys.prefix == sys.base_prefix else None; import aiohttp,psutil,PIL,tkinter"
    Invoke-SetupStep $py @("-I", "-c", $probe) "Python 无法启动，安装目录可能已移动或损坏。"
}

try {
    Set-Location -LiteralPath $PSScriptRoot
    if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -ne "AMD64") {
        throw "目前只支持 Windows x64。"
    }
    if (Test-Path -LiteralPath $venv) {
        try {
            Assert-CanvasEnvironment $venv
        } catch {
            throw ($_.Exception.Message + $repair)
        }
        Write-Host "画布环境已就绪。"
        exit 0
    }
    if (!(Test-Path -LiteralPath ".\requirements-win.lock" -PathType Leaf)) {
        throw "找不到 requirements-win.lock，请完整解压画布安装包。"
    }
    if ($Source -eq "ask") {
        Write-Host "未找到画布环境。将准备独立的 Python 3.13 并安装画布依赖。"
        Write-Host "1  国内镜像（gh-proxy.com、阿里云 PyPI）"
        Write-Host "2  官方直连（GitHub、PyPI）"
        $choice = Read-Host "请选择下载渠道，回车使用镜像，输入其他内容取消"
        if ($choice -eq "2") { $Source = "direct" }
        elseif ($choice -in @("1", "")) { $Source = "mirror" }
        else { throw "已取消安装。重新双击「启动画布.cmd」可再选下载渠道。" }
    }
    $cache = Join-Path $PSScriptRoot ".packages"
    [IO.Directory]::CreateDirectory($cache) | Out-Null
    $env:UV_CACHE_DIR = Join-Path $cache "uv-cache"
    $env:UV_PYTHON_INSTALL_DIR = Join-Path $cache "python"
    $env:UV_PYTHON_NO_BIN = "1"
    $env:UV_HTTP_TIMEOUT = "60"
    $env:UV_LINK_MODE = "copy"
    $env:TEMP = $cache
    $env:TMP = $cache
    $index = "https://pypi.org/simple"
    $prefix = ""
    if ($Source -eq "mirror") {
        $prefix = "https://gh-proxy.com/"
        $index = "https://mirrors.aliyun.com/pypi/simple"
        $env:UV_PYTHON_INSTALL_MIRROR = $prefix + "https://github.com/astral-sh/python-build-standalone/releases/download"
    }
    $uv = Join-Path $cache "uv.exe"
    $zip = Join-Path $cache "uv-0.10.4.zip"
    $hash = "0f0e22d7507633bfb38d9b42fb6a0341f1f74b8e80b070a31231c354812432a3"
    if (!(Test-Path -LiteralPath $zip) -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $hash) {
        Write-Host "正在获取安装工具…"
        $ProgressPreference = "SilentlyContinue"
        try {
            Invoke-WebRequest -Uri ($prefix + "https://github.com/astral-sh/uv/releases/download/0.10.4/uv-x86_64-pc-windows-msvc.zip") -UseBasicParsing -TimeoutSec 180 -OutFile $zip
        } catch {
            Write-SetupLog $_.Exception.Message
            throw "安装工具下载失败，请检查网络或切换下载渠道。"
        }
    }
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $hash) {
        throw "安装包校验失败，请切换下载渠道重试。"
    }
    Expand-Archive -LiteralPath $zip -DestinationPath $cache -Force

    # Never let uv clear an existing environment. Publish only after imports pass.
    $candidate = Join-Path $cache ("canvas-" + [guid]::NewGuid().ToString("N"))
    Write-Host "正在准备 Python 3.13…"
    Invoke-SetupStep $uv @("venv", "--python", "3.13", "--relocatable", $candidate) "无法创建环境。请切换渠道或安装 Python 3.13 后重试。"
    Write-Host "正在安装画布依赖…"
    $py = Join-Path $candidate "Scripts\python.exe"
    Invoke-SetupStep $uv @("pip", "install", "--python", $py, "--require-hashes", "--only-binary", ":all:", "-r", "requirements-win.lock", "--index-url", $index, "--quiet") "画布依赖安装失败，请切换下载渠道重试。"
    Assert-CanvasEnvironment $candidate
    [IO.Directory]::Move($candidate, $venv)
    Write-Host "画布环境已就绪。"
} catch {
    $reason = $_.Exception.Message
    Write-Host "画布环境未就绪。$reason"
    try {
        Write-SetupLog "$(Get-Date -Format s) $reason"
        Write-Host "诊断记录：$log"
    } catch {
        Write-Host "无法写入诊断记录，请将画布完整解压到可写目录。"
    }
    exit 1
}
