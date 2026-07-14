# DRDO Cognix — Offline Deployment Guide

This guide provides step-by-step instructions for deploying the **D-Sampada (Cognix)** asset tracking application in an air-gapped / offline environment.

---

## 📂 Deployment Package Options

Depending on the target machine's network connectivity, select the appropriate deployment files to copy:

*   **Online Deployment (Target has Internet access)**:
    *   **Only requires**: `cognix_offline_deployment.zip` (Source files and configuration)
    *   *Docker Compose will download the base images and libraries from the internet during the build.*
*   **100% Offline Deployment (Air-gapped target)**:
    *   **Requires both**:
        1.  `cognix_offline_deployment.zip` (Source files and configuration)
        2.  `cognixasset_image.tar` (Pre-built Docker image (~97MB) created in Step 0)
    *   *Docker will load the image locally without requiring internet access.*

---

## 📋 Prerequisites

Before starting, ensure the target machine has the following software installed:
1. **Docker Desktop** (for Windows / macOS) or **Docker Engine + Docker Compose** (for Linux).

> [!NOTE]
> Since this is a fully offline-first app, it does not require internet access to fetch fonts, icons, styling frameworks, or external APIs during build or runtime.

---

## 🚀 Step-by-Step Deployment (With Internet Access)

If the target machine is connected to the internet, follow these steps to build and fetch dependencies automatically:

### Step 1: Transfer the Clean Deployment Package
1. Transfer the clean `cognix_offline_deployment.zip` package (which excludes all junk directories such as `.git`, `node_modules`, `test/`, `backups/`, and `scripts/`) to the target machine.
2. Extract the archive:
   ```bash
   unzip cognix_offline_deployment.zip -d cognix-deployment
   cd cognix-deployment
   ```

### Step 2: Build & Start the Container
Run this command to build the image and start the container:
```bash
docker compose up --build -d
```
*Docker will connect to the internet, download the base image, pull backend libraries (`npm install`), and compile the application.*

### Step 3: Verify Container Health Check
Check the container status to ensure it has successfully initialized:
```bash
docker compose ps
```
Make sure the status flips to **`Up (healthy)`**.
*If the health check fails to flip to healthy, run `docker compose logs -f` to check the logs. This is usually caused by a port `3000` conflict or `.env` configuration mismatches.*

### Step 4: Configure Secure Production Variables (Optional)
Once confirmed working, swap out the placeholder values in `.env` (like `JWT_SECRET` and `ADMIN_PASSWORD`) with secure production secrets. 

Restart the container to apply the changes (no rebuild required):
```bash
docker compose down && docker compose up -d
```

---

## 🚀 Step-by-Step Deployment (100% Offline via Pre-built Image)

If the deployment machine is completely disconnected from the internet, you must build the image tarball on your internet-connected development machine first before copying it over.

### Step 0: Build the Image Tarball (On your development machine with internet)
Run these commands in your project root to build the Docker image and export it to a tar archive. 

If building on a machine with a different architecture than the target machine (e.g. building on an Apple Silicon M-series Mac to run on an Intel/AMD Windows machine), build using `docker buildx` to specify the target platform:
```bash
# If target machine is Intel/AMD (x86_64 / amd64):
docker buildx build --platform linux/amd64 -t cognixasset:local --load .

# If target and dev machine architecture match, you can simply run:
# docker compose build

# Export the built image to a tarball:
docker save -o cognixasset_image.tar cognixasset:local
```
*This produces the self-contained `cognixasset_image.tar` (~97MB) file containing all Node packages and binaries pre-compiled.*

### Step 1: Transfer and Extract the Package
1. Transfer the single `cognix_offline_deployment.zip` package to the target offline machine.
2. Extract the archive:
   ```bash
   unzip cognix_offline_deployment.zip -d cognix-deployment
   cd cognix-deployment
   ```

### Step 2: Load the Docker Image
Load the image from the extracted tarball that came out of the zip:
```bash
docker load -i cognixasset_image.tar
```

### Step 3: Launch the Container
Start the container:
```bash
docker compose up -d
```
> [!IMPORTANT]
> The `--build` flag is intentionally omitted here to prevent Docker Compose from attempting an offline compilation, forcing it instead to use the pre-built `cognixasset:local` image loaded in Step 2.

### Step 4: Verify
Run `docker compose ps` to verify it becomes **`Up (healthy)`**.

---

## 🌐 Accessing the Portal

Once started, open a web browser on the host machine and navigate to:
🔗 **`http://localhost:3000`**

### Default Accounts for Verification:
You can log in with the following pre-seeded credentials:

| Portal Role | Username | Password | Email |
| :--- | :--- | :--- | :--- |
| **Super Admin** | `admin` | `StrongAdminPassword2026!` | `superadmin@dsampada-cabs.org` |
| **Admin** | `admin1` | `StrongAdminPassword2026!` | `arjun.kumar_admin@dsampada-cabs.org` |
| **Employee** | `employee1` | `StrongAdminPassword2026!` | `priya.sharma@dsampada-cabs.org` |

---

## 🛠️ Troubleshooting & Management

### How to stop the server:
```bash
docker compose down
```

### How to view logs:
```bash
docker compose logs -f
```

### Resetting the Database:
To reset the system to a clean state:
1. Stop the containers: `docker compose down`
2. Delete the database files: `rm -rf data/*`
3. Start the containers again: `docker compose up -d` (the app will automatically re-seed a fresh database).

---

## 💻 Windows 11: Fresh Machine Setup Guide (With Internet Access)

Follow this guide if you are deploying the application on a brand-new Windows 11 computer that has never had Docker installed before.

### 1. Prerequisites Check (WSL2)
First, verify if the Windows Subsystem for Linux (WSL2) is installed. Open **PowerShell** or **Command Prompt** as Administrator and run:
```powershell
wsl --status
```
If WSL2 is not installed or configured, install it by executing:
```powershell
wsl --install
```
Once the installation completes, **reboot your computer** to apply the changes.

### 2. Docker Desktop Installation
1. Download the latest installer from the [Official Docker Desktop Website](https://www.docker.com/products/docker-desktop/).
2. Run the installer. On the configuration screen, make sure **"Use the WSL 2 based engine"** is checked (do not use Hyper-V).
3. Once the installation is complete, **reboot your computer**. After booting up, launch Docker Desktop to initialize the setup.

### 3. Verify the Installation Worked
Confirm that Docker and Docker Compose are running correctly. Open a new PowerShell terminal and run:
```powershell
docker --version
docker compose version
docker info
```
A **healthy** output for `docker info` will display server specifications, CPU/Memory resource constraints, and active runtimes. A **broken/error** output will print an error message stating `error during connect: Server returned CoInitializeSecurity error` or `Cannot connect to the Docker daemon. Is the docker daemon running?`.

### 4. Deploy the Application
1. Transfer the clean `cognix_offline_deployment.zip` package to your computer and extract it.
2. Open PowerShell, navigate to the extracted directory, and run:
   ```powershell
   docker compose up --build -d
   ```
   *Under the hood, this command downloads the Node base image, runs the package installer (`npm install`) inside the container to download all required dependencies, compiles the assets, and starts the container.* **Note: You do NOT need to install Node.js or npm manually on your Windows computer; Docker handles everything inside the container.**

### 5. Verify Deployment
1. Verify the container status:
   ```powershell
   docker compose ps
   ```
   The status must display **`Up (healthy)`**.
2. Open your web browser and go to: **`http://localhost:3000`** to log in using the pre-seeded admin account (`admin` / `StrongAdminPassword2026!`).
3. If the health check fails to flip to healthy, check the container logs:
   ```powershell
   docker compose logs -f
   ```
   *The most common cause of failures is a port `3000` conflict with another application running on your Windows computer.*

---

## 🟢 Fresh Native Node.js Setup (No Docker)

Follow this guide if you prefer to run the application natively on the host machine using **Node.js** and **SQLite** without utilizing Docker.

### 1. Prerequisites Check
Ensure that **Node.js** (version 22 is recommended, version 18+ is required) is installed. Open **PowerShell** (on Windows) or **Terminal** (on macOS/Linux) and run:
```bash
node -v
npm -v
```
*If Node.js is not installed, download the installer for your OS from the [Official Node.js Website](https://nodejs.org/) and run it. Reboot your terminal once finished.*

### 2. Extract and Prepare
1. Transfer the `cognix_offline_deployment.zip` package to the target machine and extract it:
   ```bash
   unzip cognix_offline_deployment.zip -d cognix-app
   cd cognix-app
   ```
2. Configure your environment variables. Copy the `.env.example` file to `.env`:
   ```bash
   # On Windows PowerShell:
   Copy-Item .env.example .env
   
   # On macOS/Linux:
   cp .env.example .env
   ```
3. Open the `.env` file and replace the placeholder keys with secure values (e.g. update `ADMIN_PASSWORD` and `JWT_SECRET`).

### 3. Install Dependencies
Install all required Node.js libraries and compile SQLite natively:
```bash
npm install --omit=dev
```
*Note: This command connects to the internet to download packages such as Express, bcrypt, nunjucks, and xlsx.*

### 4. Launch the Server
Start the application:
```bash
npm start
```
*This startup script (`src/start-dev.js`) automatically frees up port 3000 if in use, verifies the database, creates the local SQLite schema if empty, seeds mock assets/users, and boots the HTTP server.*

### 5. Access and Management
* Open a browser and visit: **`http://localhost:3000`**
* To stop the server, press `Ctrl + C` in the running terminal.
* If you ever need to reset the database to its clean seeded state, delete the SQLite files in the root directory and restart:
  ```bash
  # Remove local database (On Windows PowerShell)
  Remove-Item database.sqlite, database.sqlite-shm, database.sqlite-wal -ErrorAction SilentlyContinue
  
  # Remove local database (On macOS/Linux)
  # rm -f database.sqlite database.sqlite-shm database.sqlite-wal
  
  # Restart to trigger fresh auto-seeding
  npm start
  ```

---

## ⚙️ Changing the Access URL / Port after Deployment

If you need to host the application on a different port or expose it to other computers on your Local Area Network (LAN), follow these instructions:

### For Docker Deployment (Docker Desktop / WSL2)
1. Open the **`compose.yml`** file in your project folder.
2. Locate the `ports` mapping:
   ```yaml
   ports:
     - "3000:3000"
   ```
3. Change the first number (the host port) to your desired port. For example, to make it accessible at port `8080`:
   ```yaml
   ports:
     - "8080:3000"
   ```
4. Apply changes by restarting the container:
   ```bash
   docker compose down
   docker compose up -d
   ```
   *The application will now be accessible at **`http://localhost:8080`** (or **`http://<YOUR-IP-ADDRESS>:8080`** for other computers on the LAN).*

### For Native Node.js Deployment
1. Open your **`.env`** configuration file.
2. Add or modify the `PORT` and `HOST` variables:
   ```env
   # Set the desired port (e.g. 8080)
   PORT=8080
   
   # Set HOST to 0.0.0.0 to bind to all network interfaces (allows LAN access)
   HOST=0.0.0.0
   ```
3. Restart the server in your terminal:
   ```bash
   # Press Ctrl+C to stop, then run:
   npm start
   ```
   *The application will now listen on port `8080`. Users can access it at **`http://localhost:8080`** on the host machine, or **`http://<YOUR-IP-ADDRESS>:8080`** from any other computer in the same network.*
