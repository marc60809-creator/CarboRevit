@echo off
rem One-time: installs the LEED Carbon add-in for Revit 2024 (needed only for .rvt files).
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0app\converters\revit\install.ps1"
echo.
echo When Revit first converts a file it asks about the unsigned add-in: choose "Always Load".
pause