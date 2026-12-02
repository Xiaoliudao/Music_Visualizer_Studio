param([Parameter(Mandatory=$true)][string]$Library,[Parameter(Mandatory=$true)][string]$Target)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
try {
  Add-Type -Path (Join-Path $PSScriptRoot 'recycle-project.cs')
  [VisualizerRecycle]::Run($Library,$Target)
}
catch {
  [Console]::Error.WriteLine($_.Exception.GetBaseException().Message)
  exit 1
}
