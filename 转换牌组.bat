@echo off
chcp 65001>nul
cd /d "%~dp0"
echo ==========================================
echo   光 · 把 Anki 牌组 .apkg 换成网站牌组
echo ==========================================
echo.
set /p APKG=把 .apkg 文件拖进这个窗口，然后回车:
set /p KIND=类型（1=单词  2=生活口语）:
echo.
py "工具_转换牌组.py" %APKG% %KIND%
echo.
pause
