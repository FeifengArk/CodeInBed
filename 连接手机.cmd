@echo off
setlocal
if exist "%~dp0bin\node.exe" set "PATH=%~dp0bin;%PATH%"
cd /d "%~dp0" || exit /b 1
call scripts\shortcut.cmd auto
node manage.mjs connect
if errorlevel 1 (
  pause
  exit /b 1
)
for /f "usebackq delims=" %%U in (".runtime\launch.txt") do start "" "%%U"
