# DRDO Cognix — USB Transfer & Deployment Checklist

Use this checklist to perform offline code updates on the production/air-gapped machine using the pre-built Docker image tarball.

---

## 1. File Transfer Breakdown (USB Drive Setup)

### ✅ Copy to USB (Send to offline machine)

| File / Folder | Purpose | Notes |
| :--- | :--- | :--- |
| `cognixasset-v2.tar` | Pre-built container image | **Required.** Contains all new code, security updates, and packages. |
| `CHANGE_LOG.md` | Audit & version history | Optional but recommended for release tracking. |
| `docs/TRANSFER_CHECKLIST.md` | Deployment guide | Optional reference. |

---

### ❌ Never Copy Over (Keep local on target machine, DO NOT overwrite)

| File / Folder | Why |
| :--- | :--- |
| `.env` | Holds target machine's unique passwords, database key, and hosted URL setup. |
| `data/` or `database.sqlite` | Contains live production inventory and employee records. Replacing it deletes data. |
| `compose.yml` / `docker-compose.yml` | Has target-specific ports, volume paths, and network setups. |
| Apache/Nginx proxy config | Host-specific reverse-proxy configurations. |

---

## 2. Upgrade Sequence (Run on target machine)

Execute these shell commands in order inside your project directory on the target machine:

```bash
# 1. Back up your existing database (recommended precaution)
cp data/database.sqlite data/database.sqlite.backup-$(date +%Y%m%d)

# 2. Load the new Docker image from the USB drive
docker load -i cognixasset-v2.tar

# 3. Restart the containers to load the updated image
docker compose down
docker compose up -d

# 4. Verify deployment health and startup logs
docker compose ps
docker compose logs -f
```

---

## 3. Post-Upgrade Sanity Checklist

Validate the upgrade by checking these items:

- [ ] **Auth Check**: Log in with your existing credentials (confirms `.env` file and user hashes were untouched).
- [ ] **Connectivity**: Access the portal and verify the hosted IP address/URL matches previous configuration.
- [ ] **Data Integrity**: Spot-check a few assets and employees to verify existing records are fully intact.
- [ ] **Migration Warnings**: Verify there are no warnings or errors in the container console output during the `initDB()` schema check.
