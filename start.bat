@echo off
:: Change directory to the folder where this batch file is located
cd /d "%~dp0"

echo ===================================================
echo   CognixAsset - Local/LAN No-Docker Startup Script
echo ===================================================
echo.

:: Check if Node.js is installed
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Node.js is not installed!
    echo Please install Node.js (version 22 recommended) from https://nodejs.org/
    echo.
    pause
    exit /b 1
)

:: Check if .env file exists
if not exist .env (
    echo [WARNING] .env file not found!
    if exist .env.example (
        echo Copying .env.example to .env ...
        copy .env.example .env
        echo Please edit the newly created .env file with your production configuration/passwords.
    ) else (
        echo [ERROR] Neither .env nor .env.example found!
        pause
        exit /b 1
    )
    echo.
)

:: Install dependencies if node_modules is missing
if not exist node_modules (
    echo Installing production dependencies (npm install --omit=dev)...
    call npm install --omit=dev
    if %errorlevel% neq 0 (
        echo [ERROR] Failed to install dependencies. Make sure you are connected to the internet.
        pause
        exit /b 1
    )
    echo.
)

:: Start the application
echo Starting application...
call npm start
if %errorlevel% neq 0 (
    echo [ERROR] Application exited with error code %errorlevel%
)
pause
