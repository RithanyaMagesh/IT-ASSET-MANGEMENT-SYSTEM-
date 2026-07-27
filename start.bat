@echo off
cd /d "%~dp0"

echo ===================================================
echo   CognixAsset - Local/LAN No-Docker Startup Script
echo ===================================================
echo.

:: Check if Node.js is installed
where node >nul 2>nul
if errorlevel 1 goto NoNode

:: Check if .env file exists
if not exist .env goto NoEnv

:: Install dependencies if node_modules\sqlite3 is missing
if not exist node_modules\sqlite3 goto InstallDeps

:StartApp
:: Start the application
echo Starting application...
call npm start
if errorlevel 1 goto AppError
goto End

:NoNode
echo [ERROR] Node.js is not installed!
echo Please install Node.js (version 22 recommended) from https://nodejs.org/
echo.
pause
exit /b 1

:NoEnv
echo [WARNING] .env file not found!
if not exist .env.example goto EnvError
echo Copying .env.example to .env ...
copy .env.example .env
echo Please edit the newly created .env file with your passwords.
echo.
goto InstallDeps

:EnvError
echo [ERROR] Neither .env nor .env.example found!
pause
exit /b 1

:InstallDeps
echo Installing production dependencies (npm install --omit=dev)...
call npm install --omit=dev
if errorlevel 1 goto DepsError
echo.
goto StartApp

:DepsError
echo [ERROR] Failed to install dependencies. Make sure you are connected to the internet.
pause
exit /b 1

:AppError
echo [ERROR] Application exited with error code %errorlevel%
pause
exit /b 1

:End
pause
