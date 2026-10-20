<#
.SYNOPSIS
  Samples CPU, RAM and GPU of Lively Wallpaper and every process it spawned (WebView2 included).

.DESCRIPTION
  CPU is the process-tree CPU time over the window, as a share of all logical cores (the same
  scale as Task Manager's CPU column). RAM is the private working set (Task Manager "Memory").
  GPU is the summed engine utilisation of the tree, sampled once per second.

  Uses CIM perf classes instead of Get-Counter: counter paths are localised on non-English
  Windows, the CIM class names are not. Keep this file ASCII-only; Windows PowerShell 5.1
  reads BOM-less files with the ANSI code page.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/measure-lively.ps1 -Label idle
#>
param(
  [string]$Label = 'sample',
  [int]$Seconds = 30,
  # Time to switch to the desktop (Win+D) before sampling starts.
  [int]$Delay = 5,
  # Root processes to measure (regex on the process name, without .exe).
  [string]$RootPattern = '^Lively'
)

$ErrorActionPreference = 'Stop'

function Get-ProcessTree([string]$pattern) {
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name
  $ids = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($p in $all) {
    if ([IO.Path]::GetFileNameWithoutExtension($p.Name) -match $pattern) { [void]$ids.Add([int]$p.ProcessId) }
  }
  do {
    $added = $false
    foreach ($p in $all) {
      if ($ids.Contains([int]$p.ParentProcessId) -and $ids.Add([int]$p.ProcessId)) { $added = $true }
    }
  } while ($added)
  return $ids
}

function Get-CpuTimes($ids) {
  $times = @{}
  foreach ($id in $ids) {
    $proc = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($proc) { $times[$id] = @{ Name = $proc.ProcessName; Cpu = $proc.TotalProcessorTime.TotalMilliseconds } }
  }
  return $times
}

function Get-GpuByPid($ids) {
  $byPid = @{}
  $engines = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction SilentlyContinue
  foreach ($e in $engines) {
    if ($e.Name -match '^pid_(\d+)_' -and $ids.Contains([int]$Matches[1])) {
      $id = [int]$Matches[1]
      $byPid[$id] = [double]$byPid[$id] + [double]$e.UtilizationPercentage
    }
  }
  return $byPid
}

$ids = Get-ProcessTree $RootPattern
if ($ids.Count -eq 0) { throw "No process matches '$RootPattern'. Is Lively running?" }

$cores = [Environment]::ProcessorCount
if ($Delay -gt 0) {
  Write-Host "Starting in $Delay s..."
  Start-Sleep -Seconds $Delay
}
Write-Host "Measuring '$Label' for $Seconds s over $($ids.Count) processes ($cores logical cores)..."

$cpuStart = Get-CpuTimes $ids
$clock = [Diagnostics.Stopwatch]::StartNew()
$gpuTotals = @()
$gpuSums = @{}
for ($i = 0; $i -lt $Seconds; $i++) {
  $sampleStart = $clock.ElapsedMilliseconds
  $gpu = Get-GpuByPid $ids
  $total = 0.0
  foreach ($id in $gpu.Keys) {
    $total += $gpu[$id]
    $gpuSums[$id] = [double]$gpuSums[$id] + $gpu[$id]
  }
  $gpuTotals += $total
  $wait = 1000 - ($clock.ElapsedMilliseconds - $sampleStart)
  if ($wait -gt 0) { Start-Sleep -Milliseconds $wait }
}
$elapsedMs = $clock.ElapsedMilliseconds
$cpuEnd = Get-CpuTimes $ids

$ram = @{}
foreach ($p in Get-CimInstance Win32_PerfFormattedData_PerfProc_Process) {
  if ($ids.Contains([int]$p.IDProcess)) { $ram[[int]$p.IDProcess] = [double]$p.WorkingSetPrivate }
}

$rows = foreach ($id in $cpuEnd.Keys) {
  $cpuPct = if ($cpuStart.ContainsKey($id)) {
    ($cpuEnd[$id].Cpu - $cpuStart[$id].Cpu) / ($elapsedMs * $cores) * 100
  } else { [double]::NaN }
  [pscustomobject]@{
    Name   = $cpuEnd[$id].Name
    PID    = $id
    'CPU%' = [math]::Round($cpuPct, 2)
    RamMB  = [math]::Round([double]$ram[$id] / 1MB, 1)
    'GPU%' = [math]::Round([double]$gpuSums[$id] / $Seconds, 2)
  }
}
$rows = $rows | Sort-Object RamMB -Descending

$cpuTotal = ($rows | Where-Object { -not [double]::IsNaN($_.'CPU%') } | Measure-Object 'CPU%' -Sum).Sum
$ramTotal = ($rows | Measure-Object RamMB -Sum).Sum
$gpuStats = $gpuTotals | Measure-Object -Average -Maximum

Write-Host ''
Write-Host "== $Label =="
Write-Host ('CPU  {0:N2} % avg (all cores)' -f $cpuTotal)
Write-Host ('RAM  {0:N1} MB private working set' -f $ramTotal)
Write-Host ('GPU  {0:N2} % avg, {1:N2} % peak' -f $gpuStats.Average, $gpuStats.Maximum)
$rows | Format-Table -AutoSize | Out-String -Width 120 | Write-Host
