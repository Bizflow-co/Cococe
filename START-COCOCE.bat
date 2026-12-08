@echo off
rem ============================================================
rem  COCOCE store - start it on this computer (double-click me)
rem  First time: installs what is needed and builds the app.
rem  Then opens http://localhost:5000 in the browser.
rem  To stop the store: close this window (or press Ctrl+C).
rem ============================================================
title COCOCE store
cd /d "%~dp0"

rem 1. Node.js must be installed (version 22.13 or newer)
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed.
  echo  Download the "LTS" version from https://nodejs.org , install it,
  echo  then double-click this file again.
  echo.
  start "" https://nodejs.org/en/download
  pause
  exit /b 1
)
for /f "tokens=1 delims=v." %%v in ('node -v') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 22 (
  echo  Your Node.js is too old. Install the newest "LTS" from https://nodejs.org
  start "" https://nodejs.org/en/download
  pause
  exit /b 1
)

rem 2. Install the packages (only the first time, or after they were deleted)
if not exist "node_modules\" (
  echo  Installing the server packages, please wait...
  call npm install || goto failed
)
if not exist "client\node_modules\" (
  echo  Installing the app packages, please wait...
  call npm install --prefix client || goto failed
)

rem 3. Build the app (the first time, or when you pass "build": START-COCOCE.bat build)
if not exist "client\dist\index.html" set REBUILD=1
if /i "%~1"=="build" set REBUILD=1
if defined REBUILD (
  echo  Building the app, please wait...
  call npm run build || goto failed
)

rem 4. Is it already running?
powershell -NoProfile -Command "try { (New-Object Net.Sockets.TcpClient('localhost',5000)).Close(); exit 0 } catch { exit 1 }"
if not errorlevel 1 (
  echo  The store is already running. Opening it...
  start "" http://localhost:5000/admin
  ping -n 4 127.0.0.1 >nul
  exit /b 0
)

rem 5. Start the store and open the browser
echo.
echo  COCOCE store is starting...
echo    Store:     http://localhost:5000
echo    Dashboard: http://localhost:5000/admin
echo  Keep this window open while you use the store. Close it to stop.
echo.
start "" cmd /c "ping -n 5 127.0.0.1 >nul & start "" http://localhost:5000/admin"
set PORT=5000
node --env-file-if-exists=.env server.js
echo.
echo  The store has stopped.
pause
exit /b 0

:failed
echo.
echo  Something went wrong (see the messages above).
echo  Check your internet connection and try again.
pause
exit /b 1
