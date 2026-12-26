@echo off
rem TelaCanvas desktop: start the local service from the built files and open it in the browser.
rem Starting it again while it already runs just opens it; nothing is started twice.
rem Keep this window open while you work. Closing it stops the service; the engine keeps running.
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found on this computer. Install it from https://nodejs.org and try again.
  pause
  exit /b 1
)
if not exist "dist-server\server.mjs" (
  echo TelaCanvas has not been built yet. In this folder run: npm run build
  pause
  exit /b 1
)
node dist-server\server.mjs
if errorlevel 1 pause
endlocal
