@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" goto install
".venv\Scripts\python.exe" -c "import aiohttp,psutil,PIL,tkinter" >nul 2>&1
if not errorlevel 1 goto start
:install
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0bootstrap.ps1"
if errorlevel 1 goto failed
:start
".venv\Scripts\python.exe" launch.py
if not errorlevel 1 exit /b 0
:failed
pause
exit /b 1
