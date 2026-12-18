param(
    [string]$TargetTriple = ""
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SchedulerDir = Resolve-Path (Join-Path $ScriptDir "..")
$RepoRoot = Resolve-Path (Join-Path $SchedulerDir "..")
$BinariesDir = Join-Path $RepoRoot "screenshot-perfect\src-tauri\binaries"

if (-not $TargetTriple) {
    $HostLine = (rustc -vV | Select-String "^host:").ToString()
    $TargetTriple = ($HostLine -split "\s+")[1].Trim()
}

New-Item -ItemType Directory -Force -Path (Join-Path $SchedulerDir "build") | Out-Null
New-Item -ItemType Directory -Force -Path $BinariesDir | Out-Null

cmake -S $SchedulerDir -B (Join-Path $SchedulerDir "build") -DCMAKE_BUILD_TYPE=Release
if ($LASTEXITCODE -ne 0) { throw "CMake configure failed with exit code $LASTEXITCODE" }
cmake --build (Join-Path $SchedulerDir "build") --target timetable_cli --config Release
if ($LASTEXITCODE -ne 0) { throw "CMake build failed with exit code $LASTEXITCODE" }

$Candidates = @(
    (Join-Path $SchedulerDir "build\Release\timetable_cli.exe"),
    (Join-Path $SchedulerDir "build\timetable_cli.exe")
)
$SrcBin = $Candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $SrcBin) {
    throw "Could not find built timetable_cli.exe"
}

$DstBin = Join-Path $BinariesDir "timetable_cli-$TargetTriple.exe"
Copy-Item -Force $SrcBin $DstBin
Write-Host "Prepared Tauri sidecar: $DstBin"
