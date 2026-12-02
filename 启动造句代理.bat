@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo   词罐 · 输出造句 本地 AI 代理
echo   地址 http://127.0.0.1:8790
echo   用完后关掉这个窗口即可停止。
echo.
py "%~dp0造句代理.py"
echo.
pause
