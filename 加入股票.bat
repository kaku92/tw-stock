@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\add_stock.ps1"
echo.
echo Finished. Press Ctrl+F5 on the web page to refresh.
pause
