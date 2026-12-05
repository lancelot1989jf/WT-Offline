#requires -Version 5.1
[CmdletBinding()]
param(
  [string]$InstalledLauncher = (Join-Path $env:LOCALAPPDATA 'Programs\WTOffline Launcher'),
  [string]$Destination = (Join-Path $env:LOCALAPPDATA ('WTOffline-InfantryQA\' + (Get-Date -Format 'yyyyMMdd-HHmmss')))
)

$ErrorActionPreference = 'Stop'
$source = (Get-Item -LiteralPath $InstalledLauncher).FullName
$target = [IO.Path]::GetFullPath($Destination)
$comparison = [StringComparison]::OrdinalIgnoreCase
if ((Test-Path -LiteralPath $target) -or
    $target.StartsWith($source.TrimEnd('\') + '\', $comparison)) {
  throw 'Choose a new destination outside the installed launcher.'
}

$exe = Get-Item -LiteralPath (Join-Path $source 'WTOffline Launcher.exe')
if ($exe.VersionInfo.ProductVersion -notmatch '^0\.1\.5(?:\.0)?$') {
  throw 'This test bundle requires the installed WTOffline Launcher 0.1.5.'
}

$manifestPath = Join-Path $PSScriptRoot 'playtest.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.format -ne 1 -or $manifest.gameVersion -ne '2.61.0.58') {
  throw 'Unexpected playtest manifest.'
}

$payload = Join-Path $PSScriptRoot 'payload'
foreach ($file in $manifest.files) {
  $relative = [string]$file.path
  if ($relative -notmatch '^(launcher/resources|userData/mods/offline-infantry)/[-a-zA-Z0-9_./]+$' -or
      $relative.Split('/') -contains '..') {
    throw "Invalid payload path $relative"
  }
  $path = Join-Path $payload $relative
  if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $file.sha256) {
    throw "Payload verification failed for $relative"
  }
}

New-Item -ItemType Directory -Path $target | Out-Null
Copy-Item -LiteralPath $source -Destination (Join-Path $target 'launcher') -Recurse
foreach ($file in $manifest.files) {
  $relative = [string]$file.path
  $path = Join-Path $target $relative
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $path) | Out-Null
  Copy-Item -LiteralPath (Join-Path $payload $relative) -Destination $path -Force
}

$run = Join-Path $target 'Start-InfantryPlaytest.cmd'
@(
  '@echo off',
  'setlocal',
  'set "WTO_LAUNCHER_USER_DATA=%~dp0userData"',
  'start "" "%~dp0launcher\WTOffline Launcher.exe"'
) | Set-Content -LiteralPath $run -Encoding ASCII
Write-Output $run
