# Downloads a static ffmpeg build (BtbN/FFmpeg-Builds, GPL) and places it where
# Tauri bundles it into the installer. Used by CI and for local Windows builds.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dest = Join-Path $root "src-tauri/binaries/ffmpeg-x86_64-pc-windows-msvc.exe"
if (Test-Path $dest) { Write-Host "ffmpeg already present"; exit 0 }

$headers = @{ "User-Agent" = "fivestack-build" }
if ($env:GITHUB_TOKEN) { $headers["Authorization"] = "Bearer $env:GITHUB_TOKEN" }
$rel = Invoke-RestMethod -Headers $headers "https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest"

# Prefer the newest stable release branch (e.g. ffmpeg-n8.0-latest-win64-gpl-8.0.zip).
$asset = $rel.assets |
  Where-Object { $_.name -match '^ffmpeg-n(\d+)\.(\d+)-latest-win64-gpl-\d+\.\d+\.zip$' } |
  Sort-Object { [int]($_.name -replace '^ffmpeg-n(\d+)\.(\d+).*', '$1') * 100 + [int]($_.name -replace '^ffmpeg-n(\d+)\.(\d+).*', '$2') } -Descending |
  Select-Object -First 1
if (-not $asset) { $asset = $rel.assets | Where-Object { $_.name -eq "ffmpeg-master-latest-win64-gpl.zip" } | Select-Object -First 1 }
if (-not $asset) { throw "No suitable ffmpeg asset found" }
Write-Host "Using $($asset.name)"

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("ffmpeg-" + [guid]::NewGuid())
New-Item -ItemType Directory $tmp | Out-Null
$zip = Join-Path $tmp $asset.name
Invoke-WebRequest -Headers $headers $asset.browser_download_url -OutFile $zip

$sums = $rel.assets | Where-Object { $_.name -eq "checksums.sha256" } | Select-Object -First 1
if ($sums) {
  $list = (Invoke-WebRequest -Headers $headers $sums.browser_download_url).Content
  if ($list -is [byte[]]) { $list = [Text.Encoding]::UTF8.GetString($list) }
  $line = ($list -split "`n") | Where-Object { $_ -match [regex]::Escape($asset.name) } | Select-Object -First 1
  if ($line) {
    $expected = ($line -split '\s+')[0].ToLower()
    $actual = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
    if ($expected -ne $actual) { throw "ffmpeg checksum mismatch" }
    Write-Host "Checksum OK"
  }
}

Expand-Archive $zip -DestinationPath $tmp
$exe = Get-ChildItem $tmp -Recurse -Filter ffmpeg.exe | Select-Object -First 1
New-Item -ItemType Directory -Force (Split-Path $dest) | Out-Null
Copy-Item $exe.FullName $dest
Remove-Item -Recurse -Force $tmp
Write-Host "ffmpeg -> $dest"
