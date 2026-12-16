<#
.SYNOPSIS
  Windows-only acceptance gate for TelaCanvas RC1.

.DESCRIPTION
  Runs the release gate in a fixed order and keeps the raw log of every step:

    1. npm ci
    2. npm run build                     (SKIP when package.json defines no build script)
    3. npm run check                     (SKIP when package.json defines no check script)
    4. node --test tests/js/*.test.mjs
    5. python -m unittest discover -s tests/py -v
    6. python scripts/host_smoke.py      (falls back to tests/e2e/host_smoke.py)
    7. node tests/e2e/run.mjs            (CHROME_PATH + isolated TEMP/TMP profile)

  A failing step is never skipped, never re-tuned and never retried with weaker
  assertions: every step is recorded with its exit code plus case/assertion
  counts, and the script exits non-zero when any step failed, timed out or was
  blocked. Steps after a failure still run by default so the evidence package
  shows the whole chain (use -StopOnFirstFailure to stop early).

  Evidence is packed into <Output>\Windows-Verify-<timestamp>.zip.
  node_modules, .venv, .packages, model weights, user data and secrets are never
  packed: only whitelisted directories are collected.

.PARAMETER RepoRoot
  Git worktree to verify. Default: current directory. A linked worktree
  (.git as a file) is accepted.

.PARAMETER Python
  Python 3.13 interpreter used by the Python suites. Accepts an absolute path or
  a command name (python, py, python3). Default: <RepoRoot>\.venv\Scripts\python.exe

.PARAMETER Output
  Directory that receives the run folder and the zip. Default:
  <RepoRoot>\output\win-verify

.PARAMETER ChromePath
  chrome.exe used by the E2E suites. Default: CHROME_PATH env var, then the three
  standard Google Chrome install locations.

.PARAMETER TimeoutMinutes
  Per-step timeout. A timed out step is recorded as TIMEOUT and fails the gate.

.PARAMETER StopOnFirstFailure
  Stop after the first FAIL/TIMEOUT/BLOCKED step instead of collecting the rest.

.NOTES
  Compatible with Windows PowerShell 5.1 and PowerShell 7.
  This file is pure ASCII so the two hosts parse it identically, and it is
  stored as UTF-8 with BOM so 5.1 does not fall back to the ANSI code page.
  Exit codes: 0 = PASS, 1 = FAIL/BLOCKED, 2 = usage or precondition error.
#>
[CmdletBinding()]
param(
    [string]$RepoRoot = "",
    [string]$Python = "",
    [string]$Output = "",
    [string]$ChromePath = "",
    [ValidateRange(1, 600)][int]$TimeoutMinutes = 45,
    [switch]$StopOnFirstFailure
)

$ErrorActionPreference = 'Continue'

$utf8NoBom = New-Object System.Text.UTF8Encoding -ArgumentList $false
try {
    [Console]::OutputEncoding = $utf8NoBom
    $OutputEncoding = $utf8NoBom
} catch {
    # Hosts without a real console reject OutputEncoding; logs are still UTF-8.
}

$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'
$env:NO_COLOR = '1'

$script:Warnings = New-Object System.Collections.ArrayList
$script:Steps = New-Object System.Collections.ArrayList
$script:RunStart = Get-Date

function Add-Warning([string]$Message) {
    $null = $script:Warnings.Add($Message)
    Write-Host ("WARN  " + $Message) -ForegroundColor Yellow
}

function Exit-Usage([string]$Message) {
    Write-Host ("ERROR " + $Message) -ForegroundColor Red
    exit 2
}

function Write-TextFile([string]$Path, [string]$Text) {
    [System.IO.File]::WriteAllText($Path, $Text, $utf8NoBom)
}

function Invoke-CaptureText([string]$Exe, [string[]]$Arguments) {
    if ([string]::IsNullOrWhiteSpace($Exe)) { return "" }
    try {
        $out = & $Exe @Arguments 2>&1
        return (($out | ForEach-Object { $_.ToString() }) -join "`n").Trim()
    } catch {
        return ("<failed: " + $_.Exception.Message + ">")
    }
}

function Resolve-Tool([string]$Requested, [string[]]$Candidates) {
    if (-not [string]::IsNullOrWhiteSpace($Requested)) {
        if (Test-Path -LiteralPath $Requested) {
            return (Resolve-Path -LiteralPath $Requested).Path
        }
        $found = Get-Command $Requested -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($found) {
            if ($found.Path) { return $found.Path }
            return $found.Name
        }
        return $null
    }
    foreach ($candidate in $Candidates) {
        if ([string]::IsNullOrWhiteSpace($candidate)) { continue }
        if (Test-Path -LiteralPath $candidate) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }
    return $null
}

# ---------------------------------------------------------------- environment

if ([string]::IsNullOrWhiteSpace($RepoRoot)) { $RepoRoot = (Get-Location).Path }
if (-not (Test-Path -LiteralPath $RepoRoot -PathType Container)) {
    Exit-Usage ("RepoRoot not found: " + $RepoRoot)
}
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

$gitCommand = Get-Command git -ErrorAction SilentlyContinue | Select-Object -First 1
if ($null -eq $gitCommand) { Exit-Usage "git not found on PATH" }
$git = $gitCommand.Path

$null = & $git -C $RepoRoot rev-parse --is-inside-work-tree 2>$null
if ($LASTEXITCODE -ne 0) {
    Exit-Usage ("RepoRoot is not a git worktree: " + $RepoRoot)
}

$pythonCandidates = @(
    (Join-Path $RepoRoot ".venv\Scripts\python.exe"),
    (Join-Path $RepoRoot ".packages\python\python.exe")
)
$pythonExe = Resolve-Tool $Python $pythonCandidates
if ([string]::IsNullOrWhiteSpace($pythonExe)) { $pythonExe = Resolve-Tool "python" @() }
if ([string]::IsNullOrWhiteSpace($pythonExe)) { $pythonExe = Resolve-Tool "py" @() }
if ([string]::IsNullOrWhiteSpace($pythonExe)) { Exit-Usage "Python 3.13 interpreter not found; pass -Python" }

$nodeExe = Resolve-Tool "node" @()
if ([string]::IsNullOrWhiteSpace($nodeExe)) { Exit-Usage "node not found on PATH" }
$npmExe = Resolve-Tool "npm.cmd" @()
if ([string]::IsNullOrWhiteSpace($npmExe)) { $npmExe = Resolve-Tool "npm" @() }
if ([string]::IsNullOrWhiteSpace($npmExe)) { Exit-Usage "npm not found on PATH" }

$chromeCandidates = @($env:CHROME_PATH)
foreach ($prefix in @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA)) {
    if ([string]::IsNullOrWhiteSpace($prefix)) { continue }
    $chromeCandidates += (Join-Path $prefix "Google\Chrome\Application\chrome.exe")
}
$chromeExe = Resolve-Tool $ChromePath $chromeCandidates
if ([string]::IsNullOrWhiteSpace($chromeExe)) {
    Add-Warning "chrome.exe not found; browser steps will be recorded as BLOCKED"
}

if ([string]::IsNullOrWhiteSpace($Output)) { $Output = Join-Path $RepoRoot "output\win-verify" }
$Output = [System.IO.Path]::GetFullPath($Output)
if (-not (Test-Path -LiteralPath $Output -PathType Container)) {
    $null = New-Item -ItemType Directory -Path $Output -Force
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$runDir = Join-Path $Output ("run-" + $stamp)
$logDir = Join-Path $runDir "logs"
$collectDir = Join-Path $runDir "collect"
$tempRoot = Join-Path $Output ("tmp-" + $stamp)
$null = New-Item -ItemType Directory -Path $logDir -Force
$null = New-Item -ItemType Directory -Path $collectDir -Force
$null = New-Item -ItemType Directory -Path $tempRoot -Force
$zipPath = Join-Path $Output ("Windows-Verify-" + $stamp + ".zip")

# Every browser driven step gets a throwaway TEMP/TMP so no profile, cache or
# user data of the operator is read or written.
$env:TEMP = $tempRoot
$env:TMP = $tempRoot

# ---------------------------------------------------------------- versions

function Get-VersionLines {
    $lines = New-Object System.Collections.ArrayList

    $head = Invoke-CaptureText $git @('-C', $RepoRoot, 'rev-parse', 'HEAD')
    $branch = Invoke-CaptureText $git @('-C', $RepoRoot, 'rev-parse', '--abbrev-ref', 'HEAD')
    $describe = Invoke-CaptureText $git @('-C', $RepoRoot, 'log', '-1', '--format=%H %ad %s', '--date=iso')
    $statusText = Invoke-CaptureText $git @('-C', $RepoRoot, 'status', '--porcelain')
    $statusLines = @()
    if (-not [string]::IsNullOrWhiteSpace($statusText)) {
        $statusLines = @($statusText -split "`n" | Where-Object { $_ -match '\S' })
    }
    $shallow = Invoke-CaptureText $git @('-C', $RepoRoot, 'rev-parse', '--is-shallow-repository')

    $null = $lines.Add("run started          : " + $script:RunStart.ToString('yyyy-MM-dd HH:mm:ss'))
    $machineName = $env:COMPUTERNAME
    if ([string]::IsNullOrWhiteSpace($machineName)) {
        try { $machineName = [System.Net.Dns]::GetHostName() } catch { $machineName = "<unknown>" }
    }
    $userName = $env:USERNAME
    if ([string]::IsNullOrWhiteSpace($userName)) { $userName = $env:USER }
    $null = $lines.Add("machine              : " + $machineName)
    $null = $lines.Add("user                 : " + $userName)
    $null = $lines.Add("repo root            : " + $RepoRoot)
    $null = $lines.Add("git HEAD             : " + $head)
    $null = $lines.Add("git branch           : " + $branch)
    $null = $lines.Add("git last commit      : " + $describe)
    $null = $lines.Add("git worktree dirty   : " + $statusLines.Count.ToString() + " entries")
    $null = $lines.Add("git shallow clone    : " + $shallow)
    foreach ($line in $statusLines) { $null = $lines.Add("  dirty: " + $line) }

    try {
        $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop
        $null = $lines.Add("windows caption      : " + $os.Caption)
        $null = $lines.Add("windows version      : " + $os.Version)
        $null = $lines.Add("windows build        : " + $os.BuildNumber)
        $null = $lines.Add("windows architecture : " + $os.OSArchitecture)
    } catch {
        $null = $lines.Add("windows version      : " + [System.Environment]::OSVersion.VersionString + " (Win32_OperatingSystem unavailable)")
    }
    $null = $lines.Add("osversion string     : " + [System.Environment]::OSVersion.VersionString)
    $null = $lines.Add("powershell           : " + $PSVersionTable.PSVersion.ToString() + " (" + $PSVersionTable.PSEdition + ")")

    $null = $lines.Add("python path          : " + $pythonExe)
    $null = $lines.Add("python version       : " + (Invoke-CaptureText $pythonExe @('--version')))
    $null = $lines.Add("node path            : " + $nodeExe)
    $null = $lines.Add("node version         : " + (Invoke-CaptureText $nodeExe @('--version')))
    $null = $lines.Add("npm path             : " + $npmExe)
    $null = $lines.Add("npm version          : " + (Invoke-CaptureText $npmExe @('--version')))

    if (-not [string]::IsNullOrWhiteSpace($chromeExe)) {
        $chromeVersion = "<unknown>"
        try {
            $chromeVersion = (Get-Item -LiteralPath $chromeExe).VersionInfo.ProductVersion
        } catch { }
        $null = $lines.Add("chrome path          : " + $chromeExe)
        $null = $lines.Add("chrome version       : " + $chromeVersion)
    } else {
        $null = $lines.Add("chrome path          : <not found>")
    }

    $expected = "f99020ee0c7b7a73465337d35d61deba6aeb8799"
    $match = "no"
    if (-not [string]::IsNullOrWhiteSpace($head) -and $head.StartsWith($expected)) { $match = "yes" }
    $null = $lines.Add("expected rc1 baseline: " + $expected)
    $null = $lines.Add("head is rc1 baseline : " + $match)
    return $lines
}

$versionLines = Get-VersionLines
Write-TextFile (Join-Path $runDir "versions.txt") (($versionLines -join "`r`n") + "`r`n")

$headSha = Invoke-CaptureText $git @('-C', $RepoRoot, 'rev-parse', 'HEAD')
$branchName = Invoke-CaptureText $git @('-C', $RepoRoot, 'rev-parse', '--abbrev-ref', 'HEAD')
if ($branchName -eq 'HEAD') {
    Add-Warning "detached HEAD; acceptance evidence must name a branch"
}

# ---------------------------------------------------------------- preconditions

$baselineSha = '5d43e7f62a8a28ac77d6ac5360cf7e29110503b6'
$null = & $git -C $RepoRoot cat-file -e ($baselineSha + '^{commit}') 2>$null
$baselineOk = ($LASTEXITCODE -eq 0)

$lockPath = Join-Path $RepoRoot "package-lock.json"
$pkgPath = Join-Path $RepoRoot "package.json"
$scriptNames = @()
if (Test-Path -LiteralPath $pkgPath) {
    try {
        $pkg = Get-Content -LiteralPath $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($null -ne $pkg -and $null -ne $pkg.scripts) {
            $scriptNames = @($pkg.scripts.PSObject.Properties | ForEach-Object { $_.Name })
        }
    } catch {
        Add-Warning ("package.json could not be parsed: " + $_.Exception.Message)
    }
} else {
    Add-Warning "package.json not found; npm steps will be recorded as SKIP"
}

$jsTestDir = Join-Path $RepoRoot "tests\js"
$pyTestDir = Join-Path $RepoRoot "tests\py"
$e2eRunner = Join-Path $RepoRoot "tests\e2e\run.mjs"
$hostSmoke = Join-Path $RepoRoot "scripts\host_smoke.py"
$hostSmokeAlt = Join-Path $RepoRoot "tests\e2e\host_smoke.py"

foreach ($probe in @(
        @{ Path = $jsTestDir; What = "tests/js" },
        @{ Path = $pyTestDir; What = "tests/py" },
        @{ Path = $e2eRunner; What = "tests/e2e/run.mjs" })) {
    if (-not (Test-Path -LiteralPath $probe.Path)) {
        Add-Warning ("missing expected path: " + $probe.What)
    }
}
if (-not (Test-Path -LiteralPath $hostSmoke)) {
    if (Test-Path -LiteralPath $hostSmokeAlt) {
        Add-Warning "scripts/host_smoke.py absent at this commit; using tests/e2e/host_smoke.py"
    } else {
        Add-Warning "no host smoke script found (scripts/host_smoke.py, tests/e2e/host_smoke.py)"
    }
}
if (-not $baselineOk) {
    Add-Warning ("git lacks baseline commit " + $baselineSha + " (shallow clone); npm run check and the e2e step will fail on visual S01. Run: git fetch --unshallow")
}

# ---------------------------------------------------------------- steps

function Add-Step([string]$Id, [string]$Title, [string]$Exe, [string]$ArgLine, [string]$LogName, [string]$Note) {
    $step = [pscustomobject]@{
        Id       = $Id
        Title    = $Title
        Exe      = $Exe
        ArgLine  = $ArgLine
        LogName  = $LogName
        Status   = 'PENDING'
        ExitCode = $null
        Seconds  = 0
        Evidence = ''
        Note     = $Note
        Log      = ''
    }
    $null = $script:Steps.Add($step)
    return $step
}

function Add-SkipStep([string]$Id, [string]$Title, [string]$Status, [string]$Note) {
    $step = [pscustomobject]@{
        Id       = $Id
        Title    = $Title
        Exe      = ''
        ArgLine  = ''
        LogName  = ''
        Status   = $Status
        ExitCode = $null
        Seconds  = 0
        Evidence = ''
        Note     = $Note
        Log      = ''
    }
    $null = $script:Steps.Add($step)
}

if (Test-Path -LiteralPath $lockPath) {
    $null = Add-Step 'npm-ci' 'npm ci' $npmExe 'ci --no-audit --no-fund' '01-npm-ci.log' 'fresh dependency install from package-lock.json'
} else {
    Add-SkipStep 'npm-ci' 'npm ci' 'SKIP' 'package-lock.json not found'
}

if ($scriptNames -contains 'build') {
    $null = Add-Step 'npm-build' 'npm run build' $npmExe 'run build' '02-npm-build.log' 'package.json defines build'
} else {
    Add-SkipStep 'npm-build' 'npm run build' 'SKIP' 'package.json defines no build script at this commit'
}

if ($scriptNames -contains 'check') {
    $null = Add-Step 'npm-check' 'npm run check' $npmExe 'run check' '03-npm-check.log' 'lint + typecheck + js tests + python tests + host smoke + e2e + resize'
} else {
    Add-SkipStep 'npm-check' 'npm run check' 'SKIP' 'package.json defines no check script'
}

$null = Add-Step 'js-test' 'node --test tests/js/*.test.mjs' $nodeExe '--test tests/js/*.test.mjs' '04-js-test.log' 'glob is expanded by node, not by the shell'

$null = Add-Step 'py-test' 'python -m unittest discover -s tests/py -v' $pythonExe '-m unittest discover -s tests/py -v' '05-py-test.log' 'TELA_PYTHON is also exported for scripts/check.mjs'

$smokeScript = ''
if (Test-Path -LiteralPath $hostSmoke) {
    $smokeScript = $hostSmoke
} elseif (Test-Path -LiteralPath $hostSmokeAlt) {
    $smokeScript = $hostSmokeAlt
}
if ([string]::IsNullOrWhiteSpace($smokeScript)) {
    Add-SkipStep 'host-smoke' 'python scripts/host_smoke.py' 'SKIP' 'host smoke script not present'
} elseif ([string]::IsNullOrWhiteSpace($chromeExe)) {
    Add-SkipStep 'host-smoke' 'python host_smoke.py' 'BLOCKED' 'chrome.exe not found; host_smoke.py drives real Chrome'
} else {
    $relative = $smokeScript.Substring($RepoRoot.Length).TrimStart('\', '/')
    $null = Add-Step 'host-smoke' ('python ' + $relative) $pythonExe ($relative + '') '06-host-smoke.log' 'real CanvasHost restart with isolated backup directory'
}

if (-not (Test-Path -LiteralPath $e2eRunner)) {
    Add-SkipStep 'e2e' 'node tests/e2e/run.mjs' 'SKIP' 'tests/e2e/run.mjs not present'
} elseif ([string]::IsNullOrWhiteSpace($chromeExe)) {
    Add-SkipStep 'e2e' 'node tests/e2e/run.mjs' 'BLOCKED' 'chrome.exe not found; E2E needs a real Chrome'
} elseif (-not $baselineOk) {
    Add-SkipStep 'e2e' 'node tests/e2e/run.mjs' 'BLOCKED' 'baseline commit 5d43e7f missing; run git fetch --unshallow first'
} else {
    $null = Add-Step 'e2e' 'node tests/e2e/run.mjs' $nodeExe 'tests/e2e/run.mjs' '07-e2e.log' 'mock host on a random port, real Chrome, isolated TEMP/TMP'
}

$env:CHROME_PATH = $chromeExe
$env:TELA_PYTHON = $pythonExe

# ---------------------------------------------------------------- runner

function Get-Metrics([string]$Text) {
    $metrics = [ordered]@{}
    if ([string]::IsNullOrWhiteSpace($Text)) { return $metrics }

    $jsTests = Get-LastInt $Text '(?m)^.{0,4}tests (\d+)\s*$'
    $jsPass = Get-LastInt $Text '(?m)^.{0,4}pass (\d+)\s*$'
    $jsFail = Get-LastInt $Text '(?m)^.{0,4}fail (\d+)\s*$'
    $jsSkip = Get-LastInt $Text '(?m)^.{0,4}skipped (\d+)\s*$'
    $pyRan = Get-LastInt $Text '(?m)^Ran (\d+) tests?'
    $e2eCases = Get-LastInt $Text '(?m)^cases (\d+) '
    $e2eAssertions = Get-LastInt $Text '(?m)^cases \d+ . assertions (\d+)'
    $e2eFailed = Get-LastInt $Text '(?m)^failed (\d+)'

    $evidence = New-Object System.Collections.ArrayList
    if ($null -ne $jsTests) {
        $metrics['js_tests'] = $jsTests
        $null = $evidence.Add("js " + $jsTests + " tests")
    }
    if ($null -ne $jsPass) {
        $metrics['js_pass'] = $jsPass
        $null = $evidence.Add("js " + $jsPass + " pass")
    }
    if ($null -ne $jsFail) {
        $metrics['js_fail'] = $jsFail
        $null = $evidence.Add("js " + $jsFail + " fail")
    }
    if ($null -ne $jsSkip) {
        $metrics['js_skipped'] = $jsSkip
        $null = $evidence.Add("js " + $jsSkip + " skipped")
    }
    if ($null -ne $pyRan) {
        $metrics['py_ran'] = $pyRan
        $null = $evidence.Add("py " + $pyRan + " tests")
    }
    if ($null -ne $e2eCases) {
        $metrics['e2e_cases'] = $e2eCases
        $null = $evidence.Add("e2e " + $e2eCases + " cases")
    }
    if ($null -ne $e2eAssertions) {
        $metrics['e2e_assertions'] = $e2eAssertions
        $null = $evidence.Add("e2e " + $e2eAssertions + " assertions")
    }
    if ($null -ne $e2eFailed) {
        $metrics['e2e_failed'] = $e2eFailed
        $null = $evidence.Add("e2e " + $e2eFailed + " failed")
    }
    $metrics['evidence'] = ($evidence -join ', ')
    return $metrics
}

function Get-LastInt([string]$Text, [string]$Pattern) {
    $matches = [regex]::Matches($Text, $Pattern)
    if ($matches.Count -eq 0) { return $null }
    return [int]$matches[$matches.Count - 1].Groups[1].Value
}

function Invoke-GateStep($Step) {
    $logPath = Join-Path $logDir $Step.LogName
    $wrapper = Join-Path $logDir ($Step.LogName + ".cmd")
    $invokePrefix = ''
    if ($Step.Exe -match '(?i)\.(cmd|bat)$') { $invokePrefix = 'call ' }
    $wrapperLines = @(
        '@echo off',
        'chcp 65001 >nul',
        ('cd /d "' + $RepoRoot + '"'),
        ($invokePrefix + '"' + $Step.Exe + '" ' + $Step.ArgLine + ' > "' + $logPath + '" 2>&1'),
        'exit /b %ERRORLEVEL%'
    )
    Write-TextFile $wrapper (($wrapperLines -join "`r`n") + "`r`n")
    $Step.Log = $logPath

    Write-Host ("[STEP] " + $Step.Id + " - " + $Step.Title) -ForegroundColor Cyan
    $started = Get-Date
    $proc = $null
    $comspec = $env:ComSpec
    if ([string]::IsNullOrWhiteSpace($comspec) -and (-not [string]::IsNullOrWhiteSpace($env:SystemRoot))) {
        $comspec = Join-Path $env:SystemRoot "System32\cmd.exe"
    }
    try {
        if ([string]::IsNullOrWhiteSpace($comspec) -or -not (Test-Path -LiteralPath $comspec)) {
            throw ("cmd.exe not found (ComSpec='" + $env:ComSpec + "'); this gate requires Windows")
        }
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = $comspec
        $psi.Arguments = ('/d /c "' + $wrapper + '"')
        $psi.WorkingDirectory = $RepoRoot
        $psi.UseShellExecute = $false
        $psi.CreateNoWindow = $true
        $proc = New-Object System.Diagnostics.Process
        $proc.StartInfo = $psi
        if (-not $proc.Start()) {
            throw "failed to start cmd.exe process"
        }
        $milliseconds = $TimeoutMinutes * 60 * 1000
        $exited = $proc.WaitForExit($milliseconds)
        if (-not $exited) {
            try {
                $proc.Kill()
                $null = $proc.WaitForExit(10000)
            } catch { }
            $Step.Status = 'TIMEOUT'
            $Step.ExitCode = 124
            $Step.Note = $Step.Note + ' | timed out after ' + $TimeoutMinutes + ' minutes'
        } else {
            $proc.WaitForExit()
            $code = [int]$proc.ExitCode
            $Step.ExitCode = $code
            if ($code -eq 0) {
                $Step.Status = 'PASS'
            } else {
                $Step.Status = 'FAIL'
            }
        }
    } catch {
        $Step.Status = 'FAIL'
        $Step.ExitCode = 1
        $Step.Evidence = 'not started'
        $Step.Note = $Step.Note + ' | start failed: ' + $_.Exception.Message
        Write-TextFile $logPath (("step did not start: " + $_.Exception.Message) + "`r`n")
        Write-Host ("  FAIL could not start: " + $_.Exception.Message) -ForegroundColor Red
        return
    } finally {
        if ($null -ne $proc) { $proc.Dispose() }
    }
    $Step.Seconds = [math]::Round(((Get-Date) - $started).TotalSeconds, 1)

    $text = ''
    if (Test-Path -LiteralPath $logPath) {
        try { $text = [System.IO.File]::ReadAllText($logPath, [System.Text.Encoding]::UTF8) } catch { }
    }
    $metrics = Get-Metrics $text
    if ($metrics.Contains('evidence')) { $Step.Evidence = $metrics['evidence'] }
    $Step | Add-Member -NotePropertyName Metrics -NotePropertyValue $metrics -Force

    $color = 'Green'
    if ($Step.Status -ne 'PASS') { $color = 'Red' }
    Write-Host ("  " + $Step.Status + " exit=" + $Step.ExitCode + " in " + $Step.Seconds + "s " + $Step.Evidence) -ForegroundColor $color
    Write-Host ("  log " + $logPath) -ForegroundColor DarkGray

    if ($Step.Status -ne 'PASS' -and $StopOnFirstFailure) {
        $script:StoppedEarly = $true
    }
}

$script:StoppedEarly = $false
foreach ($step in @($script:Steps)) {
    if ($step.Status -ne 'PENDING') { continue }
    if ($script:StoppedEarly) {
        $step.Status = 'SKIP'
        $step.Note = $step.Note + ' | not run: -StopOnFirstFailure triggered earlier'
        continue
    }
    Invoke-GateStep $step
}

# ---------------------------------------------------------------- collect

$forbidden = '(?i)(\\node_modules\\|\\\.venv\\|\\\.packages\\|\\models\\|\\__pycache__\\|\\\.git\\|\\\.canvas-backups\\)'

function Copy-FreshTree([string]$SourceDir, [string]$TargetDir, [datetime]$Since) {
    if (-not (Test-Path -LiteralPath $SourceDir -PathType Container)) { return 0 }
    $copied = 0
    $items = Get-ChildItem -LiteralPath $SourceDir -Recurse -File -ErrorAction SilentlyContinue
    foreach ($item in $items) {
        if ($item.LastWriteTime -lt $Since) { continue }
        $relative = $item.FullName.Substring($SourceDir.Length).TrimStart('\')
        if ($relative -match $forbidden) { continue }
        $destination = Join-Path $TargetDir $relative
        $parent = Split-Path -Parent $destination
        if (-not (Test-Path -LiteralPath $parent -PathType Container)) {
            $null = New-Item -ItemType Directory -Path $parent -Force
        }
        Copy-Item -LiteralPath $item.FullName -Destination $destination -Force
        $copied = $copied + 1
    }
    return $copied
}

$copiedE2E = Copy-FreshTree (Join-Path $RepoRoot "tests\e2e\artifacts") (Join-Path $collectDir "playwright") $script:RunStart
$playwrightOutput = Join-Path $RepoRoot "output\playwright"
$copiedPlaywright = 0
if ((Test-Path -LiteralPath $playwrightOutput -PathType Container) -and (-not $Output.StartsWith($playwrightOutput, [System.StringComparison]::OrdinalIgnoreCase))) {
    $copiedPlaywright = Copy-FreshTree $playwrightOutput (Join-Path $collectDir "playwright\output-playwright") $script:RunStart
}

$copiedBuild = 0
foreach ($buildName in @('dist', 'build', 'out', 'publish')) {
    $buildDir = Join-Path $RepoRoot $buildName
    if (Test-Path -LiteralPath $buildDir -PathType Container) {
        $copiedBuild = $copiedBuild + (Copy-FreshTree $buildDir (Join-Path $collectDir ("build\" + $buildName)) (Get-Date '1900-01-01'))
    }
}

foreach ($evidenceFile in @('package.json', 'package-lock.json', 'tsconfig.json', 'biome.json')) {
    $source = Join-Path $RepoRoot $evidenceFile
    if (Test-Path -LiteralPath $source) {
        Copy-Item -LiteralPath $source -Destination (Join-Path $collectDir $evidenceFile) -Force
    }
}

# ---------------------------------------------------------------- summary

$failedStatuses = @('FAIL', 'TIMEOUT', 'BLOCKED')
$failed = @($script:Steps | Where-Object { $failedStatuses -contains $_.Status })
$skipped = @($script:Steps | Where-Object { $_.Status -eq 'SKIP' })
$result = 'PASS'
if ($failed.Count -gt 0) { $result = 'FAIL' }

$summaryLines = New-Object System.Collections.ArrayList
$null = $summaryLines.Add("# Windows Verify " + $stamp)
$null = $summaryLines.Add("")
$null = $summaryLines.Add("- RESULT: **" + $result + "**")
$null = $summaryLines.Add("- repo: " + $RepoRoot)
$null = $summaryLines.Add("- HEAD: " + $headSha)
$null = $summaryLines.Add("- branch: " + $branchName)
$null = $summaryLines.Add("- steps: " + $script:Steps.Count + " total, " + ($script:Steps.Count - $failed.Count - $skipped.Count) + " pass, " + $failed.Count + " fail/blocked, " + $skipped.Count + " skip")
$null = $summaryLines.Add("")
$null = $summaryLines.Add("## Steps")
$null = $summaryLines.Add("")
$null = $summaryLines.Add("| Step | Command | Status | Exit | Seconds | Evidence | Note |")
$null = $summaryLines.Add("| --- | --- | --- | --- | --- | --- | --- |")
foreach ($step in $script:Steps) {
    $command = ''
    if (-not [string]::IsNullOrWhiteSpace($step.Exe)) { $command = $step.Exe + ' ' + $step.ArgLine }
    $exitText = ''
    if ($null -ne $step.ExitCode) { $exitText = $step.ExitCode.ToString() }
    $note = ($step.Note -replace '\|', '/')
    $null = $summaryLines.Add("| " + $step.Id + " | " + $command + " | " + $step.Status + " | " + $exitText + " | " + $step.Seconds + " | " + $step.Evidence + " | " + $note + " |")
}
$null = $summaryLines.Add("")
$null = $summaryLines.Add("## Environment")
$null = $summaryLines.Add("")
$null = $summaryLines.Add('```')
foreach ($line in $versionLines) { $null = $summaryLines.Add($line) }
$null = $summaryLines.Add('```')

if ($script:Warnings.Count -gt 0) {
    $null = $summaryLines.Add("")
    $null = $summaryLines.Add("## Warnings")
    $null = $summaryLines.Add("")
    foreach ($warning in $script:Warnings) { $null = $summaryLines.Add("- " + $warning) }
}

if ($failed.Count -gt 0) {
    $null = $summaryLines.Add("")
    $null = $summaryLines.Add("## Tail of failing logs")
    foreach ($step in $failed) {
        $null = $summaryLines.Add("")
        $null = $summaryLines.Add("### " + $step.Id + " (" + $step.Status + ")")
        $null = $summaryLines.Add("")
        $null = $summaryLines.Add('```')
        if (-not [string]::IsNullOrWhiteSpace($step.Log) -and (Test-Path -LiteralPath $step.Log)) {
            $tail = @(Get-Content -LiteralPath $step.Log -Encoding UTF8 -Tail 25 -ErrorAction SilentlyContinue)
            foreach ($line in $tail) { $null = $summaryLines.Add($line) }
        } else {
            $null = $summaryLines.Add("(no log; step did not start)")
        }
        $null = $summaryLines.Add('```')
    }
}

$null = $summaryLines.Add("")
$null = $summaryLines.Add("## Collected")
$null = $summaryLines.Add("")
$null = $summaryLines.Add("- tests/e2e/artifacts files copied to collect/playwright: " + $copiedE2E)
$null = $summaryLines.Add("- output/playwright files copied to collect/playwright/output-playwright: " + $copiedPlaywright)
$null = $summaryLines.Add("- build output files copied to collect/build: " + $copiedBuild)
$null = $summaryLines.Add("- excluded by whitelist: node_modules, .venv, .packages, models, .git, .canvas-backups, user data, secrets")

Write-TextFile (Join-Path $runDir "summary.md") (($summaryLines -join "`r`n") + "`r`n")

$summaryObject = [pscustomobject]@{
    result    = $result
    timestamp = $stamp
    repoRoot  = $RepoRoot
    head      = $headSha
    branch    = $branchName
    steps     = @($script:Steps)
    warnings  = @($script:Warnings)
    collected = [pscustomobject]@{
        e2eArtifacts      = $copiedE2E
        playwrightOutput  = $copiedPlaywright
        buildOutput       = $copiedBuild
    }
}
Write-TextFile (Join-Path $runDir "summary.json") ($summaryObject | ConvertTo-Json -Depth 8)

# ---------------------------------------------------------------- package

$zipError = ''
if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
try {
    Compress-Archive -Path (Join-Path $runDir '*') -DestinationPath $zipPath -CompressionLevel Optimal -Force -ErrorAction Stop
} catch {
    $zipError = $_.Exception.Message
}

$zipHash = ''
$zipBytes = 0
if ([string]::IsNullOrWhiteSpace($zipError) -and (Test-Path -LiteralPath $zipPath)) {
    $zipHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash
    $zipBytes = (Get-Item -LiteralPath $zipPath).Length
    Write-TextFile (Join-Path $Output ("Windows-Verify-" + $stamp + ".sha256.txt")) (($zipHash + "  " + (Split-Path -Leaf $zipPath)) + "`r`n")
}

if (Test-Path -LiteralPath $tempRoot -PathType Container) {
    Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
}

# ---------------------------------------------------------------- report

$table = $script:Steps | Select-Object Id, Status, ExitCode, Seconds, Evidence | Format-Table -AutoSize | Out-String -Width 240
Write-Host ""
Write-Host $table
Write-Host ("HEAD        " + $headSha)
Write-Host ("branch      " + $branchName)
Write-Host ("run folder  " + $runDir)
if ([string]::IsNullOrWhiteSpace($zipError)) {
    Write-Host ("zip         " + $zipPath)
    Write-Host ("zip sha256  " + $zipHash)
    Write-Host ("zip bytes   " + $zipBytes)
} else {
    Write-Host ("zip FAILED  " + $zipError) -ForegroundColor Red
}
foreach ($warning in $script:Warnings) {
    Write-Host ("warning     " + $warning) -ForegroundColor Yellow
}

if (-not [string]::IsNullOrWhiteSpace($zipError)) {
    Write-Host "RESULT: FAIL (evidence package could not be created)" -ForegroundColor Red
    exit 1
}

if ($result -eq 'PASS') {
    Write-Host "RESULT: PASS" -ForegroundColor Green
    exit 0
}

Write-Host ("RESULT: FAIL (" + $failed.Count + " step(s): " + (($failed | ForEach-Object { $_.Id }) -join ', ') + ")") -ForegroundColor Red
exit 1
