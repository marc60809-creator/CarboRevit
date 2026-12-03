# Builds and installs the LEED Carbon RVT exporter add-in for Revit 2024.
#   powershell -ExecutionPolicy Bypass -File install.ps1            (build + install)
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall (remove)
# Installs to %APPDATA%\Autodesk\Revit\Addins\2024\ (manifest + LeedCarbon\ folder).
# The add-in is inactive in normal Revit sessions (see LeedCarbonExporter.cs).
param([switch]$Uninstall, [string]$RevitYear = "2024")

$addins = Join-Path $env:APPDATA "Autodesk\Revit\Addins\$RevitYear"
$manifest = Join-Path $addins "LeedCarbonExporter.addin"
$target = Join-Path $addins "LeedCarbon"

if ($Uninstall) {
  Remove-Item -LiteralPath $manifest -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction SilentlyContinue
  "Removed LEED Carbon exporter from $addins"
  return
}

$revit = "C:\Program Files\Autodesk\Revit $RevitYear"
if (-not (Test-Path "$revit\RevitAPI.dll")) { throw "Revit $RevitYear API not found in $revit" }
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { throw ".NET Framework C# compiler not found" }

$build = Join-Path ([IO.Path]::GetTempPath()) "lc_revit_build"
New-Item -ItemType Directory -Force $build | Out-Null
$src = Join-Path $PSScriptRoot "LeedCarbonExporter.cs"
Copy-Item -LiteralPath $src (Join-Path $build "LeedCarbonExporter.cs") -Force   # ASCII build path for csc
$dll = Join-Path $build "LeedCarbonExporter.dll"

& $csc /nologo /target:library /platform:x64 /optimize+ "/out:$dll" `
  "/reference:$revit\RevitAPI.dll" "/reference:$revit\RevitAPIUI.dll" `
  (Join-Path $build "LeedCarbonExporter.cs")
if ($LASTEXITCODE -ne 0) { throw "Build failed (csc exit $LASTEXITCODE)" }

New-Item -ItemType Directory -Force $target | Out-Null
Copy-Item -LiteralPath $dll (Join-Path $target "LeedCarbonExporter.dll") -Force

$xml = @"
<?xml version="1.0" encoding="utf-8"?>
<RevitAddIns>
  <AddIn Type="Application">
    <Name>LEED Carbon RVT Exporter</Name>
    <Assembly>LeedCarbon\LeedCarbonExporter.dll</Assembly>
    <AddInId>6F1C7A52-3B8E-4C2D-9E61-5A7D2C4B8E10</AddInId>
    <FullClassName>LeedCarbon.ExporterApp</FullClassName>
    <VendorId>LEEDCARBON</VendorId>
    <VendorDescription>Carbon viewer course project: unattended RVT to IFC export (inactive unless started by the viewer)</VendorDescription>
  </AddIn>
</RevitAddIns>
"@
[IO.File]::WriteAllText($manifest, $xml, (New-Object Text.UTF8Encoding($false)))
"Installed: $manifest"
"           $target\LeedCarbonExporter.dll"
