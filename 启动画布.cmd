@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0" || goto failed
set "PYTHONHOME="
set "PYTHONPATH="
set "VIRTUAL_ENV="
set "PYTHONUTF8=1"
if not exist ".venv\pyvenv.cfg" goto install
if not exist ".venv\Scripts\python.exe" goto install
".venv\Scripts\python.exe" -I -c "import sys; sys.exit(1) if sys.prefix == sys.base_prefix else None; import aiohttp,psutil,PIL,tkinter" >nul 2>&1
if "%errorlevel%"=="0" goto start
:install
setlocal
set "PSModulePath=%SystemRoot%\System32\WindowsPowerShell\v1.0\Modules"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0bootstrap.ps1"
if not "%errorlevel%"=="0" goto failed
endlocal
:start
".venv\Scripts\python.exe" -s launch.py
if "%errorlevel%"=="0" exit /b 0
:failed
pause
exit /b 1
