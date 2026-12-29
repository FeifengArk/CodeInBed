@echo off
setlocal
cd /d "%~dp0" || exit /b 1
call scripts\shortcut.cmd manual
if errorlevel 1 (
  pause
  exit /b 1
)
timeout /t 3 /nobreak >nul
