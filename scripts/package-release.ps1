param(
  [Parameter(Mandatory=$true)][string]$TemplatePreviews,
  [switch]$SourceOnly
)
$ErrorActionPreference = 'Stop'
$sourceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$previewRoot = (Resolve-Path -LiteralPath $TemplatePreviews).Path
$releaseDir = Join-Path $sourceRoot 'release'
$stage = Join-Path $sourceRoot ('.work/release-stage-' + [guid]::NewGuid().ToString('N'))
$entryFiles = @('.gitignore','README.md','README.en.md','CHANGELOG.md','THIRD-PARTY-NOTICES.md','start.bat',
  'index.html','package.json','package-lock.json','studio.config.json','tsconfig.json','vite.config.mjs','src','scripts')
$previewNames = @('cinematic-japanese','circular-spectrum','lyric-focus','minimal-waveform','retro-vinyl','vintage-hifi')
$version = (Get-Content -LiteralPath (Join-Path $sourceRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+(?:-rc\.\d+)?$') { throw 'Expected a valid package version.' }
New-Item -ItemType Directory -Path (Join-Path $stage 'templates/builtin') -Force | Out-Null
New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
foreach ($entry in $entryFiles) {
  Copy-Item -LiteralPath (Join-Path $sourceRoot $entry) -Destination $stage -Recurse
}
foreach ($name in $previewNames) {
  Copy-Item -LiteralPath (Join-Path $previewRoot ($name + '.jpg')) -Destination (Join-Path $stage 'templates/builtin')
}
Copy-Item -LiteralPath (Join-Path $sourceRoot 'WINDOWS-START.txt') -Destination $stage
$sourceEntries = $entryFiles + 'templates/builtin'
$packages = @(
  @{ Kind = 'Source'; Entries = $sourceEntries },
  @{ Kind = 'Windows'; Entries = $sourceEntries + 'WINDOWS-START.txt' }
)
if ($SourceOnly) { $packages = @($packages[0]) }
foreach ($package in $packages) {
  $archive = Join-Path $releaseDir ('Music-Visualizer-Studio-v' + $version + '-' + $package.Kind + '.zip')
  if (Test-Path -LiteralPath $archive) { throw ('Release archive already exists: ' + $archive) }
  $archiveEntries = $package.Entries
  & tar.exe -C $stage -a -cf $archive -- @archiveEntries
  if ($LASTEXITCODE -ne 0) { throw 'ZIP creation failed.' }
  $entries = & tar.exe -tf $archive
  if ($LASTEXITCODE -ne 0) { throw 'ZIP test failed.' }
  if ($entries -match '(^|/)(node_modules|dist|\.work|\.git|tools|projects|exports|audio-sources)(/|$)|\.(wav|mp3|mp4|mov|sqlite|bin|dll|exe|pem|key)$|(^|/)\.env(?:\.|$)') {
    throw 'The release contains a runtime, test output, or private data path.'
  }
  $example = (& tar.exe -xOf $archive studio.config.json) | ConvertFrom-Json
  if ($example.PSObject.Properties.Name.Count -ne 0) { throw 'The release configuration must start with an empty project selection.' }
  Get-FileHash -LiteralPath $archive
}
$workspacePath = (Resolve-Path -LiteralPath (Join-Path $sourceRoot '.work')).Path
$stagePath = (Resolve-Path -LiteralPath $stage).Path
if ([IO.Path]::GetDirectoryName($stagePath) -ne $workspacePath -or
    [IO.Path]::GetFileName($stagePath) -notmatch '^release-stage-[a-f0-9]{32}$') { throw 'Unsafe staging path.' }
Remove-Item -LiteralPath $stagePath -Recurse -Force
