# Downloads the pinned, checksum-verified standalone CPython runtime that ships inside the
# desktop app, so end users do not need to install Python. Output (git-ignored):
#   screenshot-perfect\src-tauri\python-runtime\
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Resolve-Path (Join-Path $ScriptDir "..\..")
$Dest = Join-Path $RepoRoot "screenshot-perfect\src-tauri\python-runtime"

$Release = "20261215"
$Asset = "cpython-3.12.16+$Release-x86_64-pc-windows-msvc-install_only_stripped.tar.gz"
$Sha256 = "51ce1061f62891598a63d3adefd55d4e6381ac82f2d2dbc7fe352511789831da"
$Url = "https://github.com/astral-sh/python-build-standalone/releases/download/$Release/" + $Asset.Replace("+", "%2B")

if (Test-Path (Join-Path $Dest "python.exe")) {
    Write-Host "Python runtime already prepared at $Dest"
    exit 0
}

$Work = Join-Path ([System.IO.Path]::GetTempPath()) ("pyrt-" + [guid]::NewGuid())
New-Item -ItemType Directory -Force -Path $Work | Out-Null
try {
    $Archive = Join-Path $Work "py.tar.gz"
    Write-Host "Downloading $Asset ..."
    Invoke-WebRequest -Uri $Url -OutFile $Archive
    $Actual = (Get-FileHash -Algorithm SHA256 $Archive).Hash.ToLower()
    if ($Actual -ne $Sha256) { throw "Checksum mismatch for $Asset (got $Actual)" }

    tar -xzf $Archive -C $Work
    if ($LASTEXITCODE -ne 0) { throw "tar extraction failed" }
    if (Test-Path $Dest) { Remove-Item -Recurse -Force $Dest }
    New-Item -ItemType Directory -Force -Path $Dest | Out-Null
    Copy-Item -Recurse -Force (Join-Path $Work "python\*") $Dest

    # Trim everything the importer scripts do not need (they use only the standard library).
    $PyLib = Join-Path $Dest "Lib"
    foreach ($p in @("idlelib", "ensurepip", "lib2to3", "turtledemo", "tkinter", "test", "pydoc_data")) {
        $t = Join-Path $PyLib $p
        if (Test-Path $t) { Remove-Item -Recurse -Force $t }
    }
    Get-ChildItem -Path $Dest -Recurse -Directory -Filter "__pycache__" | Remove-Item -Recurse -Force
    foreach ($p in @("include", "libs", "tcl", "Scripts")) {
        $t = Join-Path $Dest $p
        if (Test-Path $t) { Remove-Item -Recurse -Force $t }
    }

    & (Join-Path $Dest "python.exe") -c "import sys, zlib, zipfile, xml.etree.ElementTree, json, csv, re, unicodedata; print('Bundled Python', sys.version.split()[0], 'OK')"
    if ($LASTEXITCODE -ne 0) { throw "Bundled Python failed its self-check" }
}
finally {
    Remove-Item -Recurse -Force $Work -ErrorAction SilentlyContinue
}
