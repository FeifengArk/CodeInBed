@echo off
setlocal
if exist "%~dp0DesktopShortcut.exe" (
  if /i "%~1"=="auto" (
    "%~dp0DesktopShortcut.exe" auto
  ) else (
    "%~dp0DesktopShortcut.exe"
  )
) else (
  if /i "%~1"=="auto" (
    powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "%~dp0desktop-shortcut.ps1" -Automatic
  ) else (
    powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "%~dp0desktop-shortcut.ps1"
  )
)
exit /b %errorlevel%
