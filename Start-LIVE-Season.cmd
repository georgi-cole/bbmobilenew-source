@echo off
setlocal
cd /d "%~dp0"
node scripts\run-live-mode-season.mjs --port 8768 --open
if errorlevel 1 pause
endlocal
