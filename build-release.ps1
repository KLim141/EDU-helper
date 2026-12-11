# EDU-helper — full release build from sources.
# Run:  powershell -ExecutionPolicy Bypass -File build-release.ps1
# Result: .output/firefox-mv2 (unpacked), .output/edu-helper-0.4.1-firefox.zip
# and edu-helper-0.4.1-firefox.xpi next to this script.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

# 1. Environment check (Node.js >= 20, npm >= 10).
$node = (node -v).TrimStart('v').Split('.')[0] -as [int]
if (-not $node -or $node -lt 20) {
  throw "Node.js 20+ required (found $(node -v)). Get it from https://nodejs.org/ or: winget install OpenJS.NodeJS.LTS"
}
Write-Host "Node $(node -v), npm $(npm -v)"

# 2. Dependencies from lockfile.
npm ci
if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }

# 3. Typecheck and Firefox MV2 build.
npm run compile
if ($LASTEXITCODE -ne 0) { throw 'tsc failed' }
npm run build:firefox
if ($LASTEXITCODE -ne 0) { throw 'wxt build:firefox failed' }

# 4. Distribution and signing archives.
npm run zip:firefox
if ($LASTEXITCODE -ne 0) { throw 'wxt zip:firefox failed' }
$zip = Get-ChildItem .output\*firefox*.zip | Select-Object -First 1
if ($zip) { Copy-Item $zip.FullName '.\edu-helper-0.4.1-firefox.zip' -Force }
Compress-Archive -Path .output\firefox-mv2\* -DestinationPath '.\build-tmp.zip' -Force
Move-Item '.\build-tmp.zip' '.\edu-helper-0.4.1-firefox.xpi' -Force

Write-Host 'Done: edu-helper-0.4.1-firefox.zip and edu-helper-0.4.1-firefox.xpi'