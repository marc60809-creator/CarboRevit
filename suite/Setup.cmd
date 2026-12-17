@echo off
rem One-time setup after extracting the ZIP. Add -InstallSkill to also install the Claude Code skill.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Setup.ps1" %*
echo.
pause
