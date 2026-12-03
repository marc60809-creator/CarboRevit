# Local server for the carbon viewer (no Python/Node needed).
# - Serves the project folder (parent of this script) at http://localhost:8765/
# - Converts files for "Import Test Model" with locally installed software:
#     .skp -> JSON  via SketchUp (converters/export_skp.rb), one SketchUp run per file
#     .rvt -> IFC   via Revit + the LEED Carbon add-in (converters/revit/install.ps1).
#                   Revit is kept running as a warm "service" between imports
#                   (closes itself after 20 min idle), so only the first import
#                   pays Revit's start-up time.
# - Caches converted results by file content (SHA-256 + converter version) in
#   %LOCALAPPDATA%\LeedCarbonViewer\cache, so re-importing an unchanged file is instant.
#   POST /convert/cache/clear empties it.
#   Background jobs: POST /convert/skp|rvt, poll /convert/status, fetch
#   /convert/result, or POST /convert/cancel. Nothing leaves this computer.
#
# Static preview of the web build (behaves like GitHub Pages / Netlify: files only,
# no converters):  serve.ps1 -Root ..\web_dist -StaticOnly -Port 8770
#
# -StartConverter (with -StaticOnly): also make sure the desktop converter runs on
# port 8765, starting it as a companion process if needed. The local preview can
# then still convert RVT/SKP (the viewer finds it on localhost:8765), even when the
# preview is the only server that was started.
param([int]$Port = 8765, [string]$Root = "", [switch]$StaticOnly, [switch]$StartConverter)
# An explicit -Port wins; otherwise a host-assigned PORT environment variable is used.
if (-not $PSBoundParameters.ContainsKey("Port") -and $env:PORT -match '^\d+$') { $Port = [int]$env:PORT }

$root = $(if ($Root) { (Resolve-Path $Root).Path } else { (Resolve-Path (Join-Path $PSScriptRoot "..")).Path })
$converters = Join-Path $PSScriptRoot "converters"
$jobRoot = Join-Path ([IO.Path]::GetTempPath()) "lc_convert"
$queueDir = Join-Path $jobRoot "rvt_queue"
$cacheRoot = Join-Path $env:LOCALAPPDATA "LeedCarbonViewer\cache"
$types = @{
  ".html" = "text/html; charset=utf-8"; ".js" = "text/javascript; charset=utf-8"
  ".css" = "text/css; charset=utf-8"; ".csv" = "text/csv; charset=utf-8"
  ".json" = "application/json; charset=utf-8"; ".ifc" = "application/octet-stream"
  ".wasm" = "application/wasm"; ".png" = "image/png"; ".svg" = "image/svg+xml"
}

function Find-SketchUp {
  $c = Get-ChildItem "C:\Program Files\SketchUp" -Directory -Filter "SketchUp 20*" -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName "SketchUp.exe" } | Where-Object { Test-Path $_ }
  return ($c | Select-Object -First 1)
}
$sketchup = $(if ($StaticOnly) { $null } else { Find-SketchUp })

# Newest Revit that has the LEED Carbon exporter add-in installed.
function Find-Revit {
  $c = Get-ChildItem "C:\Program Files\Autodesk" -Directory -Filter "Revit 20*" -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending | Where-Object {
      (Test-Path (Join-Path $_.FullName "Revit.exe")) -and
      (Test-Path (Join-Path $env:APPDATA ("Autodesk\Revit\Addins\" + $_.Name.Substring(6) + "\LeedCarbonExporter.addin")))
    } | ForEach-Object { Join-Path $_.FullName "Revit.exe" }
  return ($c | Select-Object -First 1)
}
$revit = $(if ($StaticOnly) { $null } else { Find-Revit })
$revitAddinDll = $(if ($revit) { Join-Path $env:APPDATA ("Autodesk\Revit\Addins\" + (Split-Path (Split-Path $revit -Parent) -Leaf).Substring(6) + "\LeedCarbon\LeedCarbonExporter.dll") } else { $null })
$revitService = $null   # @{ proc; started } : the warm Revit instance
$revitAddinId = "6F1C7A52-3B8E-4C2D-9E61-5A7D2C4B8E10"   # AddInId in LeedCarbonExporter.addin

# Has the user chosen "Always Load" for the add-in? Revit stores that choice under
# HKCU\...\Autodesk Revit <year>\CodeSigning as <AddInId> = 1. Without it, every cold
# start of Revit shows the "unsigned add-in" security dialog and waits for a click.
function Test-RevitAddinTrusted {
  if (-not $revit) { return $false }
  $year = (Split-Path (Split-Path $revit -Parent) -Leaf).Substring(6)
  $key = "HKCU:\Software\Autodesk\Revit\Autodesk Revit $year\CodeSigning"
  if (-not (Test-Path $key)) { return $false }
  $names = (Get-ItemProperty $key).PSObject.Properties.Name
  return [bool]($names | Where-Object { $_.Trim("{}") -ieq $revitAddinId })
}

# Find (and bring to the front) Revit's "unsigned add-in" security dialog, so a
# conversion never waits on a dialog hidden behind a minimized window.
Add-Type -ErrorAction SilentlyContinue @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class LcWin {
  public delegate bool EP(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EP f, IntPtr l);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int p);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  public static string FindPrompt(int pid, bool raise) {
    string found = null;
    EnumWindows((h, l) => {
      int p; GetWindowThreadProcessId(h, out p);
      if (p != pid || !IsWindowVisible(h)) return true;
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512); string t = sb.ToString();
      // Traditional Chinese title fragment (0x7121.. = "unsigned add-in"), built from codes to keep this file ASCII.
      string zh = new string(new char[] { (char)0x7121, (char)0x6b63, (char)0x8ca0, (char)0x865f, (char)0x7684, (char)0x589e, (char)0x76ca, (char)0x96c6 });
      if (t.Contains(zh) || t.IndexOf("Unsigned", StringComparison.OrdinalIgnoreCase) >= 0) {
        found = t;
        if (raise) { ShowWindow(h, 9); SetForegroundWindow(h); }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  // SketchUp message boxes (e.g. from an extension such as OpenStudio) are separate
  // top-level windows titled just "SketchUp"; the main window is "<model> - SketchUp 20xx".
  public static bool FindMessageBox(int pid, bool raise) {
    bool found = false;
    EnumWindows((h, l) => {
      int p; GetWindowThreadProcessId(h, out p);
      if (p != pid || !IsWindowVisible(h)) return true;
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      if (sb.ToString() == "SketchUp") {
        found = true;
        if (raise) { ShowWindow(h, 9); SetForegroundWindow(h); }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
$jobs = @{}

# Remove job folders left over from a previous server run (copies of uploaded models).
# Skipped for a static preview, which may run alongside the main server.
if (-not $StaticOnly) {
  Get-ChildItem -LiteralPath $jobRoot -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force $cacheRoot | Out-Null
}

function App-Name($exe) { Split-Path (Split-Path $exe -Parent) -Leaf }

function Send-Bytes($res, [byte[]]$bytes, $type, $status = 200) {
  $res.StatusCode = $status
  $res.ContentType = $type
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
}
function Send-Json($res, $obj, $status = 200) {
  Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Compress -Depth 5))) "application/json; charset=utf-8" $status
}

function New-ConvertJobDir($req, $ext) {
  $id = [guid]::NewGuid().ToString("N").Substring(0, 12)
  $dir = Join-Path $jobRoot $id
  New-Item -ItemType Directory -Force $dir | Out-Null
  $in = Join-Path $dir "in$ext"
  $fs = [IO.File]::Create($in)
  $req.InputStream.CopyTo($fs)
  $fs.Close()
  return @{ id = $id; dir = $dir; in = $in }
}

# ---------------------------------------------------------------- cache
# Key = SHA-256 of the uploaded file + converter version, so changing the add-in or
# the SketchUp script automatically invalidates old results.
function Get-ConverterStamp($kind) {
  $f = $(if ($kind -eq "rvt") { $revitAddinDll } else { Join-Path $converters "export_skp.rb" })
  if ($f -and (Test-Path -LiteralPath $f)) { return (Get-Item -LiteralPath $f).LastWriteTimeUtc.Ticks.ToString() }
  return "0"
}
function Get-CacheFile($kind, $inPath) {
  $hash = (Get-FileHash -LiteralPath $inPath -Algorithm SHA256).Hash.ToLower()
  $ext = $(if ($kind -eq "rvt") { ".ifc" } else { ".json" })
  return @{ hash = $hash; path = (Join-Path $cacheRoot "$kind-$hash-$(Get-ConverterStamp $kind)$ext") }
}
function Save-ToCache($j) {
  if (-not $j.cacheFile -or $j.cached -or -not (Test-Path -LiteralPath $j.out)) { return }
  try { Copy-Item -LiteralPath $j.out $j.cacheFile -Force; Write-Host "Cached $(Split-Path $j.cacheFile -Leaf)" } catch {}
}
# A cache hit becomes a job that is already "done" (same protocol for the browser).
function New-CachedJob($kind, $d, $cache, $app) {
  $jobs[$d.id] = @{ kind = $kind; cached = $true; dir = $d.dir; out = $cache.path; started = Get-Date; app = $app }
  $when = (Get-Item -LiteralPath $cache.path).LastWriteTime.ToString("yyyy-MM-dd HH:mm")
  Write-Host "$($kind.ToUpper()) job $($d.id): cache hit ($when)"
  return @{ job = $d.id; app = $app; cached = $true; cachedAt = $when }
}

# ---------------------------------------------------------------- warm Revit service
function Test-RevitService { return ($revitService -and -not $revitService.proc.HasExited) }
function Start-RevitService {
  if (Test-RevitService) { return }
  New-Item -ItemType Directory -Force $queueDir | Out-Null
  Get-ChildItem -LiteralPath $queueDir -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
  $env:LC_RVT_SERVICE = $queueDir
  $proc = Start-Process -FilePath $revit -PassThru -WindowStyle Minimized
  Remove-Item Env:\LC_RVT_SERVICE   # only that Revit process runs as the service
  $script:revitService = @{ proc = $proc; started = Get-Date }
  Write-Host "Revit service starting (pid $($proc.Id))"
}
function Get-RevitServiceState {
  if (-not (Test-RevitService)) { return "stopped" }
  if (Test-Path -LiteralPath (Join-Path $queueDir "ready")) { return "ready" }
  return "starting"
}
function Stop-RevitService {
  if (Test-RevitService) { try { $revitService.proc.Kill() } catch {}; Write-Host "Revit service stopped" }
  $script:revitService = $null
}

# ---------------------------------------------------------------- jobs
function Stop-ConvertJob([string]$id, [switch]$Cancel) {
  $j = $jobs[$id]
  if (-not $j) { return }
  if ($j.kind -eq "rvt" -and -not $j.cached) {
    # Shared warm Revit: remove the queued job, or stop Revit only if it is working on this job.
    $queued = Join-Path $queueDir "$id.job"
    if (Test-Path -LiteralPath $queued) { Remove-Item -LiteralPath $queued -Force -ErrorAction SilentlyContinue }
    elseif ($Cancel -and -not (Test-Path -LiteralPath $j.done)) { Stop-RevitService; Start-Sleep -Milliseconds 800 }
  } elseif ($j.proc -and -not $j.proc.HasExited) {
    try { $j.proc.Kill() } catch {}
    try { [void]$j.proc.WaitForExit(10000) } catch {}
  }
  # Delete the job folder (copy of the uploaded model); retry while an app releases it.
  for ($k = 0; $k -lt 10 -and (Test-Path -LiteralPath $j.dir); $k++) {
    Remove-Item -LiteralPath $j.dir -Recurse -Force -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $j.dir) { Start-Sleep -Milliseconds 500 }
  }
  $jobs.Remove($id)
}

function Get-ConvertJobState([string]$id) {
  $j = $jobs[$id]
  if (-not $j) { return @{ state = "error"; message = "Unknown conversion job" } }
  if ($j.cached) { return @{ state = "done"; elapsed = 0; cached = $true } }
  $elapsed = [int]((Get-Date) - $j.started).TotalSeconds
  if (Test-Path -LiteralPath $j.done) {
    $marker = (Get-Content -LiteralPath $j.done -Raw -Encoding UTF8).Trim()
    if ($marker -eq "ok" -and (Test-Path -LiteralPath $j.out)) { return @{ state = "done"; elapsed = $elapsed } }
    return @{ state = "error"; message = ($marker -replace "^error:\s*", "") }
  }
  $step = $null
  if ($j.status -and (Test-Path -LiteralPath $j.status)) { $step = (Get-Content -LiteralPath $j.status -Raw -Encoding UTF8).Trim() }
  if ($j.kind -eq "rvt") {
    $svc = Get-RevitServiceState
    if ($svc -eq "stopped") { return @{ state = "error"; message = "$($j.app) closed without exporting. Make sure it is signed in (licence) and can open this file." } }
    if (-not $step) { $step = $(if ($svc -eq "starting") { "starting" } elseif (Test-Path -LiteralPath (Join-Path $queueDir "$id.job")) { "queued" } else { "opening" }) }
    if ($step -eq "starting") {
      # Revit waiting on the unsigned add-in dialog? Raise it once and tell the browser.
      $prompt = [LcWin]::FindPrompt($revitService.proc.Id, -not $j.promptRaised)
      if ($prompt) { $j.promptRaised = $true; $step = "security-prompt" }
    }
  } elseif ($j.proc.HasExited) {
    return @{ state = "error"; message = "$($j.app) closed without exporting. Make sure it is signed in (licence) and can open this file." }
  } elseif ($elapsed -ge 8) {
    # A SketchUp extension message box blocks the unattended export: raise it once and tell the browser.
    if ([LcWin]::FindMessageBox($j.proc.Id, -not $j.promptRaised)) { $j.promptRaised = $true; $step = "dialog-waiting" }
  }
  if ($elapsed -gt $j.timeout) {
    $hint = $(if ($j.kind -eq "rvt" -and $step -eq "starting") { " Revit may be waiting on a dialog: on first use it asks whether to load the unsigned 'LEED Carbon RVT Exporter' add-in (choose 'Always Load'), or it may need sign-in." } elseif ($step -eq "dialog-waiting") { " A SketchUp message (often from an extension such as OpenStudio) was waiting for OK. Close it and import again." } else { " A dialog may be waiting (e.g. sign-in)." })
    if ($j.kind -eq "rvt") { Stop-RevitService } else { try { $j.proc.Kill() } catch {} }
    return @{ state = "error"; message = "$($j.app) did not finish within $($j.timeout) s.$hint" }
  }
  return @{ state = "running"; elapsed = $elapsed; step = $step; warm = ($j.kind -eq "rvt" -and $j.warm) }
}

function Start-RvtConvertJob($req, [bool]$useCache) {
  if (-not $revit) { return @{ error = "Revit with the LEED Carbon exporter add-in is not installed (run ifc_viewer\converters\revit\install.ps1)." } }
  $d = New-ConvertJobDir $req ".rvt"
  $cache = Get-CacheFile "rvt" $d.in
  if ($useCache -and (Test-Path -LiteralPath $cache.path)) { return (New-CachedJob "rvt" $d $cache (App-Name $revit)) }

  $warm = (Get-RevitServiceState) -eq "ready"
  Start-RevitService
  $job = @{ in = $d.in; out = (Join-Path $d.dir "out.ifc"); done = (Join-Path $d.dir "done.txt"); status = (Join-Path $d.dir "status.txt") }
  $lines = [string[]]@("in=$($job.in)", "out=$($job.out)", "done=$($job.done)", "status=$($job.status)")
  # Write then rename, so the add-in never reads a half-written job file.
  $tmp = Join-Path $queueDir "$($d.id).tmp"
  [IO.File]::WriteAllLines($tmp, $lines, (New-Object Text.UTF8Encoding($false)))
  Move-Item -LiteralPath $tmp (Join-Path $queueDir "$($d.id).job")
  $jobs[$d.id] = @{ kind = "rvt"; dir = $d.dir; out = $job.out; done = $job.done; status = $job.status; started = Get-Date;
                    timeout = 900; app = (App-Name $revit); warm = $warm; cacheFile = $cache.path }
  Write-Host "RVT job $($d.id) queued ($((Get-Item $d.in).Length) bytes, Revit $(if ($warm) { 'warm' } else { 'starting' }))"
  return @{ job = $d.id; app = (App-Name $revit); warm = $warm }
}

function Start-SkpConvertJob($req, [bool]$useCache) {
  if (-not $sketchup) { return @{ error = "SketchUp is not installed on this computer, so .skp files cannot be converted." } }
  $d = New-ConvertJobDir $req ".skp"
  $cache = Get-CacheFile "skp" $d.in
  if ($useCache -and (Test-Path -LiteralPath $cache.path)) { return (New-CachedJob "skp" $d $cache (App-Name $sketchup)) }
  $env:LC_SKP_IN = $d.in
  $env:LC_SKP_OUT = Join-Path $d.dir "out.json"
  $env:LC_SKP_DONE = Join-Path $d.dir "done.txt"
  $script = Join-Path $converters "export_skp.rb"
  # Passing the model on the command line opens it directly and skips the Welcome screen.
  $proc = Start-Process -FilePath $sketchup -ArgumentList "-RubyStartup `"$script`" `"$($d.in)`"" -PassThru -WindowStyle Minimized
  $jobs[$d.id] = @{ kind = "skp"; proc = $proc; dir = $d.dir; out = $env:LC_SKP_OUT; done = $env:LC_SKP_DONE; started = Get-Date;
                    timeout = 300; app = (App-Name $sketchup); cacheFile = $cache.path }
  Write-Host "SKP job $($d.id) started ($((Get-Item $d.in).Length) bytes)"
  return @{ job = $d.id; app = (App-Name $sketchup) }
}

# Companion desktop converter for the local web preview (see -StartConverter).
$companion = $null
if ($StaticOnly -and $StartConverter -and $Port -ne 8765) {
  $alive = $false
  try { $alive = (Invoke-WebRequest -Uri "http://localhost:8765/convert/capabilities" -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch {}
  if ($alive) {
    Write-Host "Desktop converter already running on http://localhost:8765"
  } else {
    $savedPort = $env:PORT; Remove-Item Env:\PORT -ErrorAction SilentlyContinue
    $companion = Start-Process -FilePath "powershell.exe" -WindowStyle Hidden -PassThru `
      -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"", "-Port", "8765")
    if ($savedPort) { $env:PORT = $savedPort }
    Write-Host "Started the desktop converter on http://localhost:8765 (pid $($companion.Id)) so RVT/SKP still convert"
  }
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "Serving $root at http://localhost:$Port/$(if ($StaticOnly) { '  (static only, like a web host)' } elseif (Test-Path -LiteralPath (Join-Path $root "ifc_viewer\index.html")) { 'ifc_viewer/' } else { '' })  (Ctrl+C to stop)"
Write-Host ("SketchUp converter: " + $(if ($sketchup) { $sketchup } else { "not found" }))
Write-Host ("Revit converter:    " + $(if ($revit) { "$revit (warm service)" } else { "not installed (run converters\revit\install.ps1)" }))
Write-Host "Conversion cache:   $cacheRoot"

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    $res = $ctx.Response
    try {
      $rel = [Uri]::UnescapeDataString($req.Url.AbsolutePath.TrimStart('/'))
      $job = $req.QueryString["job"]

      # Project layout: the viewer lives in ifc_viewer/. Package layout: a single index.html at the root.
      if ($rel -eq "" -and -not $StaticOnly -and (Test-Path -LiteralPath (Join-Path $root "ifc_viewer\index.html"))) { $res.Redirect("/ifc_viewer/"); continue }

      if ($StaticOnly -and $rel.StartsWith("convert/")) {
        Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes("Not found: $rel")) "text/plain; charset=utf-8" 404
        continue
      }
      # Let the viewer opened from another LOCAL address (e.g. the web build previewed
      # on localhost:8770) use this converter. Only http://localhost / 127.0.0.1 origins
      # are allowed, so a public website can never start Revit/SketchUp on this PC.
      if ($rel.StartsWith("convert/")) {
        $origin = $req.Headers["Origin"]
        if ($origin -and $origin -match '^http://(localhost|127\.0\.0\.1)(:\d+)?$') {
          $res.Headers.Add("Access-Control-Allow-Origin", $origin)
          $res.Headers.Add("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
          $res.Headers.Add("Access-Control-Allow-Headers", "Content-Type")
          $res.Headers.Add("Vary", "Origin")
        }
        if ($req.HttpMethod -eq "OPTIONS") { $res.StatusCode = 204; continue }
      }
      if ($rel -eq "convert/capabilities") {
        $cached = @(Get-ChildItem -LiteralPath $cacheRoot -File -ErrorAction SilentlyContinue)
        Send-Json $res @{ skp = [bool]$sketchup; sketchup = $(if ($sketchup) { App-Name $sketchup } else { $null });
                          rvt = [bool]$revit; revit = $(if ($revit) { App-Name $revit } else { $null }); revitService = (Get-RevitServiceState);
                          revitAddinTrusted = (Test-RevitAddinTrusted);
                          cacheFiles = $cached.Count; cacheMB = [math]::Round((($cached | Measure-Object Length -Sum).Sum) / 1MB, 1) }
        continue
      }
      if (($rel -eq "convert/skp" -or $rel -eq "convert/rvt") -and $req.HttpMethod -eq "POST") {
        $useCache = $req.QueryString["nocache"] -ne "1"
        $r = $(if ($rel -eq "convert/skp") { Start-SkpConvertJob $req $useCache } else { Start-RvtConvertJob $req $useCache })
        if ($r.error) { Send-Json $res $r 503 } else { Send-Json $res $r }
        continue
      }
      if ($rel -eq "convert/status") { Send-Json $res (Get-ConvertJobState $job); continue }
      if ($rel -eq "convert/result") {
        $j = $jobs[$job]
        if ($j -and (Test-Path -LiteralPath $j.out)) {
          Save-ToCache $j
          $ctype = $(if ($j.out.EndsWith(".json")) { "application/json; charset=utf-8" } else { "application/octet-stream" })
          Send-Bytes $res ([IO.File]::ReadAllBytes($j.out)) $ctype
          Stop-ConvertJob $job
        } else { Send-Json $res @{ error = "No result for this job" } 404 }
        continue
      }
      if ($rel -eq "convert/cancel" -and $req.HttpMethod -eq "POST") {
        Stop-ConvertJob $job -Cancel
        Write-Host "Job $job cancelled"
        Send-Json $res @{ cancelled = $true }
        continue
      }
      if ($rel -eq "convert/cache/clear" -and $req.HttpMethod -eq "POST") {
        $n = @(Get-ChildItem -LiteralPath $cacheRoot -File -ErrorAction SilentlyContinue).Count
        Get-ChildItem -LiteralPath $cacheRoot -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
        Write-Host "Cache cleared ($n files)"
        Send-Json $res @{ cleared = $n }
        continue
      }

      if ($rel -eq "" -or $rel.EndsWith("/")) { $rel += "index.html" }
      $path = [System.IO.Path]::GetFullPath((Join-Path $root $rel))
      if (-not $path.StartsWith($root) -or -not (Test-Path -LiteralPath $path -PathType Leaf)) {
        Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes("Not found: $rel")) "text/plain; charset=utf-8" 404
      } else {
        $ext = [System.IO.Path]::GetExtension($path).ToLower()
        $res.ContentType = $(if ($types.ContainsKey($ext)) { $types[$ext] } else { "application/octet-stream" })
        $res.Headers.Add("Cache-Control", "no-cache")
        $fs = [System.IO.File]::OpenRead($path)
        $res.ContentLength64 = $fs.Length
        if ($req.HttpMethod -ne "HEAD") { $fs.CopyTo($res.OutputStream) }  # HEAD (e.g. port checks): headers only
        $fs.Close()
      }
    } catch {
      Write-Host "Error: $_"
      try { Send-Json $res @{ error = "$_" } 500 } catch {}
    } finally {
      try { $res.OutputStream.Close() } catch {}
    }
  }
} finally {
  foreach ($id in @($jobs.Keys)) { Stop-ConvertJob $id }
  Stop-RevitService
  if ($companion -and -not $companion.HasExited) { try { $companion.Kill() } catch {} }
  $listener.Stop()
}
