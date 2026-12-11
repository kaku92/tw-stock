@echo off
echo Scanning about 170 stocks for up-trends. This takes about 5 minutes...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\scan.ps1"
echo.
echo Finished. Press Ctrl+F5 on the web page to refresh.
pause
