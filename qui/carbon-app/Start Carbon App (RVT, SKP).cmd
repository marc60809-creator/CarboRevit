@echo off
rem Starts the Carbon App with Revit/SketchUp conversion (Windows). Keep the server window open.
cd /d "%~dp0"
start "Carbon App server - keep this window open" powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0app\serve.ps1" -Port 8765
timeout /t 3 /nobreak >nul
start "" "http://localhost:8765/"