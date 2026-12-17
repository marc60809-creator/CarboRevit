# One-time setup after extracting CarbonEnergySuite on a computer (run Setup.cmd, or:
#   powershell -NoProfile -ExecutionPolicy Bypass -File Setup.ps1 [-InstallSkill] [-Force]
param([switch]$InstallSkill, [switch]$Force)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$energy = Join-Path $root "energy-studio"
$carbonSrc = Join-Path $root "carbon-source"
$skillDir = Join-Path $root "skills\building-energy-sim"
$utf8 = New-Object Text.UTF8Encoding($false)

Write-Host "CarbonEnergySuite setup in $root" -ForegroundColor Cyan

# 1. Unblock
Get-ChildItem -LiteralPath $root -Recurse -File | Unblock-File -ErrorAction SilentlyContinue
Write-Host "  [ok] files unblocked"

# 2. Energy Studio configs
$cfgDir = Join-Path $energy "config"
$ctFile = Join-Path $cfgDir "carbon-tool.json"
$ct = Get-Content -LiteralPath $ctFile -Raw -Encoding UTF8 | ConvertFrom-Json
$ct.path = $carbonSrc
[IO.File]::WriteAllText($ctFile, ($ct | ConvertTo-Json), $utf8)
$ws = [ordered]@{ path = $energy; recent = @($energy) }
[IO.File]::WriteAllText((Join-Path $cfgDir "workspace.json"), ($ws | ConvertTo-Json), $utf8)
Write-Host "  [ok] Energy Studio workspace = $energy"
Write-Host "  [ok] Energy Studio carbon tool = $carbonSrc"

# 3. Skill files
$appPattern = '[A-Za-z]:\\[^''"\r\n|`]*?\\(claude code\\1revit|CarbonEnergySuite\\energy-studio)'
function Update-Text([string]$file, [string]$pattern, [string]$replacement) {
  $bytes = [IO.File]::ReadAllBytes($file)
  $bom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
  $text = [Text.Encoding]::UTF8.GetString($bytes, $(if ($bom) { 3 } else { 0 }), $bytes.Length - $(if ($bom) { 3 } else { 0 }))
  $new = [regex]::Replace($text, $pattern, { param($m) $replacement })
  if ($new -ne $text) { [IO.File]::WriteAllText($file, $new, (New-Object Text.UTF8Encoding($bom))); return $true }
  return $false
}
$changed = 0
Get-ChildItem -LiteralPath $skillDir -Recurse -File -Include *.md, *.ps1 | ForEach-Object {
  if (Update-Text $_.FullName $appPattern $energy) { $changed++ }
}
Write-Host "  [ok] skill: app path updated in $changed file(s)"

# 4. Optional: install the skill for Claude Code
if ($InstallSkill) {
  $target = Join-Path $env:USERPROFILE ".claude\skills\building-energy-sim"
  if (Test-Path -LiteralPath $target) {
    if (-not $Force) { Write-Host "  [skip] $target already exists (use -Force to replace it; the old copy is renamed)" -ForegroundColor Yellow }
    else { Rename-Item -LiteralPath $target -NewName ("building-energy-sim.bak-" + (Get-Date -Format yyyyMMdd-HHmmss)) }
  }
  if (-not (Test-Path -LiteralPath $target)) {
    New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
    Copy-Item -LiteralPath $skillDir -Destination $target -Recurse
    Update-Text (Join-Path $target "SKILL.md") '[A-Za-z]:\\[^`\r\n|]*?\\building-energy-sim(?=`)' $target | Out-Null
    Write-Host "  [ok] skill installed to $target"
  }
}

# 5. External programs
Write-Host ""
Write-Host "External programs (install separately when needed):" -ForegroundColor Cyan
function Report([string]$what, $path, [string]$need) {
  if ($path) { Write-Host ("  [found]   {0}: {1}" -f $what, $path) -ForegroundColor Green }
  else { Write-Host ("  [missing] {0} - {1}" -f $what, $need) -ForegroundColor Yellow }
}
$ep = if ($env:ENERGYPLUS_DIR -and (Test-Path (Join-Path $env:ENERGYPLUS_DIR "energyplus.exe"))) { $env:ENERGYPLUS_DIR } else {
  (Get-ChildItem 'C:\' -Directory -Filter 'EnergyPlusV*' -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1).FullName }
Report "EnergyPlus" $ep "required by Energy Studio for simulations (tested with 26.2, install to C:\EnergyPlusV26-2-0 or set ENERGYPLUS_DIR)"
$r24 = @('C:\Program Files\Autodesk\Revit 2024\Revit.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1
Report "Revit 2024" $r24 "optional: .rvt import in the carbon app (otherwise export IFC from Revit)"
$r25 = @('C:\Program Files\Autodesk\Revit 2025\Revit.exe', 'D:\Revit 2025\Revit.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1
Report "Revit 2025" $r25 "optional: .rvt -> IFC script of the energy skill (skills\...\scripts\rvt-to-ifc.ps1)"
$sk = @('C:\Program Files\SketchUp\SketchUp 2024\SketchUp.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1
Report "SketchUp 2024" $sk "optional: .skp import in the carbon app"
$py = $null
foreach ($c in @('py', 'python')) { try { $v = & $c --version 2>&1; if ("$v" -match 'Python 3') { $py = "$c ($v)"; break } } catch {} }
Report "Python 3.9+" $py "optional: only for the Python core tests (run_tests.py); Rhino 8 runs the Grasshopper components itself"
Write-Host ""
Write-Host "Done. Start the apps with 'Start Carbon App.cmd' or 'Start Energy Studio.cmd' (one at a time: both use port 8765)." -ForegroundColor Cyan
