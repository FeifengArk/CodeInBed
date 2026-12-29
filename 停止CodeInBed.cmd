@echo off
setlocal
if exist "%~dp0bin\node.exe" set "PATH=%~dp0bin;%PATH%"
cd /d "%~dp0" || exit /b 1
node manage.mjs stop
if errorlevel 1 pause
