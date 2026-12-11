@echo off
chcp 65001 >nul
echo Updating stock data, please wait (first run may take ~15 minutes)...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\update.ps1"
echo.
echo Finished. Now open index.html (or press F5 to refresh the page).
pause
