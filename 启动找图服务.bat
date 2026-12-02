@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo   Guang Image Finder - starting local helper on 127.0.0.1:8787
echo   Keep this window open while you use "Baidu find image" in the site.
echo   Close this window to stop it.
echo.
where pwsh >nul 2>nul
if %errorlevel%==0 (
  pwsh -NoProfile -ExecutionPolicy Bypass -File "%~dp0find-image.ps1"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0find-image.ps1"
)
echo.
pause
