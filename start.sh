#!/bin/bash
# Move to the directory where this script is located
cd "$(dirname "$0")"

echo "==================================================="
echo "  CognixAsset - Local/LAN No-Docker Startup Script"
echo "==================================================="
echo ""

# Function to pause on exit
pause_exit() {
    echo ""
    read -p "Press [Enter] to exit..."
    exit $1
}

# Check if Node.js is installed
if ! command -v node &> /dev/null; then
    echo "[ERROR] Node.js is not installed!"
    echo "Please install Node.js (version 22 recommended) from https://nodejs.org/"
    pause_exit 1
fi

# Check if .env file exists
if [ ! -f .env ]; then
    echo "[WARNING] .env file not found!"
    if [ -f .env.example ]; then
        echo "Copying .env.example to .env ..."
        cp .env.example .env
        echo "Please edit the newly created .env file with your production configuration/passwords."
    else
        echo "[ERROR] Neither .env nor .env.example found!"
        pause_exit 1
    fi
    echo ""
fi

# Install dependencies if node_modules/sqlite3 is missing
if [ ! -d node_modules/sqlite3 ]; then
    echo "Installing production dependencies (npm install --omit=dev)..."
    npm install --omit=dev
    if [ $? -ne 0 ]; then
        echo "[ERROR] Failed to install dependencies. Make sure you are connected to the internet."
        pause_exit 1
    fi
    echo ""
fi

# Start the application
echo "Starting application..."
npm start
if [ $? -ne 0 ]; then
    echo "[ERROR] Application exited with an error."
    pause_exit 1
fi

pause_exit 0
