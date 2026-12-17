@echo off
setlocal
cd /d "%~dp0"
if not exist node_modules call npm ci
if errorlevel 1 goto failed
call npm run build
if errorlevel 1 goto failed
if not exist .env if not exist db.json if not defined DATABASE_URL call npm run init:local
if errorlevel 1 goto failed
call npm start
if errorlevel 1 goto failed
exit /b 0
:failed
echo Setup stopped. Check README.md and the error above.
pause
exit /b 1
