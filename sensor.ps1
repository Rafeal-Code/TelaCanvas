$ErrorActionPreference = 'Stop'
$target = Join-Path $PSScriptRoot 'cpu.txt'
try {
  $device = Get-CimInstance -Namespace root/wmi -ClassName LENOVO_GAMEZONE_DATA | Select-Object -First 1
  while ($true) {
    $stamp = Get-Item (Join-Path $PSScriptRoot 'active.txt')
    if (((Get-Date) - $stamp.LastWriteTime).TotalSeconds -gt 100) { break }
    $sample = Invoke-CimMethod -InputObject $device -MethodName GetCPUTemp
    [IO.File]::WriteAllText($target, [string]$sample.Data)
    Start-Sleep -Seconds 2
  }
} catch { [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'sensor-error.txt'), $_.Exception.Message) }
