# Comprehensive Database Architecture & Feature Mapping Guide: Cognix

The **Cognix** platform uses a SQLite database engine (`database.sqlite`) configured with **WAL (Write-Ahead Logging)** mode for high concurrency and strict **Foreign Key Constraints** (`PRAGMA foreign_keys = ON;`). 

Below is the complete, detailed specification of the entire Cognix database schema, covering every table, column, foreign key constraint, index, migration rule, and feature-by-feature workflow implementation.

---

## 1. Complete Database Schema Overview

```
                                  +-------------------+
                                  |       users       |
                                  +-------------------+
                                  | id (PK)           |
                                  | username (UNIQUE) |
                                  | password (bcrypt) |
                                  | role              |
                                  +---------+---------+
                                            | 1:1 (Optional)
                                            v
+------------------+              +-------------------+
|     requests     |              |     employees     |
+------------------+              +-------------------+
| id (PK)          |              | id (PK)           |
| employee_id (FK) +------------->| user_id (FK)      |
| decided_by (FK)  +----+         | name, email, etc. |
+------------------+    |         +---------+---------+
                        |                   | 1:N
                        |                   v
                        |         +-------------------+
                        |         |      assets       |
                        +---------+-------------------+
                        |         | id (PK)           |
                        |         | asset_tag (UNIQUE)|
                        +-------->| current_owner(FK) |
                        |         +----+----+----+----+
                        |              |    |    |
                        |     +--------+    |    +--------+
                        |     | 1:N         | 1:N         | 1:N
                        v     v             v             v
+------------------+ +---------------+ +-----------+ +-------------+
|    approvals     | | asset_history | | transfers | | maintenance |
+------------------+ +---------------+ +-----------+ +-------------+
| id (PK)          | | asset_id (FK) | | asset(FK) | | asset_id(FK)|
| request_id       | | created_by(FK)| | to_emp(FK)| | reported(FK)|
+------------------+ +---------------+ +-----------+ +-------------+
```

---

## 2. Table Specifications & Schema Definitions

### 1. `users` (Authentication & Authorization)
Handles authentication identity, hashed passwords, and system role permissions.
* **Primary Key:** `id` (`TEXT`)
* **Columns:**
  * `id` (`TEXT PRIMARY KEY`): Unique user UUID.
  * `username` (`TEXT UNIQUE NOT NULL`): Account login username.
  * `password` (`TEXT NOT NULL`): Salted bcrypt hashed password.
  * `role` (`TEXT NOT NULL`): Role permission (`CHECK(role IN ('super_admin', 'admin', 'employee'))`).
  * `must_change_password` (`INTEGER DEFAULT 0`): Flag forcing password update on next login.
  * `created_at` (`DATETIME DEFAULT CURRENT_TIMESTAMP`): Record creation timestamp.

---

### 2. `employees` (Staff Directory & Identity Metadata)
Represents the organizational staff hierarchy and holds imported employee metadata.
* **Primary Key:** `id` (`TEXT`)
* **Foreign Keys:**
  * `user_id` $\rightarrow$ `users(id)` (`ON DELETE SET NULL`)
* **Columns:**
  * `id` (`TEXT PRIMARY KEY`): Internal employee identifier.
  * `user_id` (`TEXT UNIQUE NOT NULL`): Foreign key referencing the 1-to-1 authenticated user account.
  * `employee_no` (`TEXT UNIQUE NOT NULL`): Official employee ID / badge number (primary identity attribute).
  * `drona_id` (`TEXT UNIQUE NOT NULL`): DRONA ID formatted as `[user_name]@cabs.bandom` (primary identity attribute).
  * `name` (`TEXT NOT NULL`): Full employee name.
  * `phone` (`TEXT`): Primary phone contact.
  * `department` (`TEXT NOT NULL DEFAULT 'Administration'`): Department assignment.
  * `location` (`TEXT NOT NULL DEFAULT 'Headquarters'`): Office or site location.
  * `designation` (`TEXT`): Official job title.
  * `join_date` (`TEXT`): Date of employment start.
  * `manager_id` (`TEXT`): ID of line manager.
  * `emergency_contact` (`TEXT`): Emergency phone number/name.
  * `address` (`TEXT`): Physical home address.
  * `status` (`TEXT NOT NULL DEFAULT 'active'`): Operational status (`active`, `inactive`).
  * **Imported Metadata Fields:**
    * `pis_pin` (`TEXT`): PIS identifier code.
    * `gov_id` (`TEXT`): National/Government identification number.
    * `title` (`TEXT`): Salutation (e.g. Mr., Ms., Dr.).
    * `gender` (`TEXT`): Gender identifier.
    * `ext` (`TEXT`): Phone extension number.
    * `dob` (`DATE`): Date of birth.
    * `group_number` (`TEXT`): Group allocation code.
    * `division_number` (`TEXT`): Division allocation code.
  * `created_at` (`DATETIME DEFAULT CURRENT_TIMESTAMP`)
* **Conditional Unique Indexes:**
  * `idx_employees_employee_no` ON `employees(employee_no)`
  * `idx_employees_drona_id` ON `employees(drona_id)`
  * `idx_employees_gov_id` ON `employees(gov_id)`

---

### 3. `assets` (Master Hardware & Software Inventory)
Stores physical hardware items, virtual machines, network equipment, and software licenses.
* **Primary Key:** `id` (`TEXT`)
* **Foreign Keys:**
  * `current_owner_id` $\rightarrow$ `employees(id)` (`ON DELETE SET NULL`)
* **Columns:**
  * `id` (`TEXT PRIMARY KEY`): Internal asset UUID.
  * `asset_tag` (`TEXT UNIQUE NOT NULL`): Human-readable barcode/asset tag (e.g., `AST-00123`).
  * `brand` (`TEXT NOT NULL`): Manufacturer (e.g. Dell, Apple, Lenovo).
  * `model` (`TEXT NOT NULL`): Equipment model name.
  * `serial_number` (`TEXT UNIQUE NOT NULL`): Hardware serial number.
  * `category` (`TEXT NOT NULL`): Asset category (`Workstation`, `Laptop`, `Desktop`, `Monitor`, `Server`, `Mobile`, etc.).
  * `purchase_date` (`DATE`): Date equipment was acquired.
  * `warranty_date` (`DATE`): Baseline warranty expiry.
  * `hasWarranty` (`INTEGER DEFAULT 0`): Boolean flag (0 = No, 1 = Yes).
  * `warrantyExpiryDate` (`DATE`): Calculated warranty expiration date.
  * `purchase_cost` (`REAL`): Original purchase price.
  * `department` (`TEXT`): Department allocated.
  * `location` (`TEXT`): Physical storage/office location.
  * `status` (`TEXT NOT NULL DEFAULT 'available'`): Lifecycle state (`available`, `assigned`, `maintenance`, `archived`, `lost_stolen`).
  * `current_owner_id` (`TEXT`): FK to employee currently possessing the asset.
  * **Technical Specs & Network Attributes:**
    * `sl_no`, `monitor_make`, `monitor_serial_no`, `asset_owner_pl_no`, `asset_usage_status`, `in_warranty_status`, `workstation_serial_no`, `host_name`, `group_name`, `division`, `user_name`, `designation`, `ip_address`, `mac_address`, `network_type`, `drona_domain`, `os_version`, `antivirus_status`, `usb_status`, `admin_privilege`.
  * `source_type` (`TEXT`): Import source tracking (`excel`, `manual`, `api`).
  * `source_user_id` (`TEXT`): User who created the record.
  * `created_at` (`DATETIME DEFAULT CURRENT_TIMESTAMP`)

---

### 4. `asset_archive` (Soft-Deleted Asset Vault)
Maintains full historic records of decommissioned, disposed, or soft-deleted assets.
* **Primary Key:** `id` (`TEXT`)
* **Foreign Keys:**
  * `archived_by` $\rightarrow$ `users(id)`
* **Columns:**
  * Mirrors all columns of `assets` plus:
  * `original_asset_id` (`TEXT NOT NULL`): Foreign reference to original asset ID.
  * `archived_by` (`TEXT NOT NULL`): FK to user who archived the asset.
  * `archived_at` (`DATETIME DEFAULT CURRENT_TIMESTAMP`): Decommissioning timestamp.
  * `reason` (`TEXT`): Reason for archiving (e.g. End of Life, Damaged, Lost).

---

### 5. `asset_history` (Audit Log & Timeline)
Records every change, assignment, transfer, repair, or modification in an asset's lifecycle.
* **Primary Key:** `id` (`TEXT`)
* **Foreign Keys:**
  * `asset_id` $\rightarrow$ `assets(id)` (`ON DELETE CASCADE`)
  * `created_by` $\rightarrow$ `users(id)` (`ON DELETE SET NULL`)
* **Columns:**
  * `id` (`TEXT PRIMARY KEY`)
  * `asset_id` (`TEXT NOT NULL`)
  * `event_type` (`TEXT NOT NULL`): Event classifier (`CREATED`, `ASSIGNED`, `UNASSIGNED`, `TRANSFERRED`, `MAINTENANCE_REQUESTED`, `REPAIRED`, `ARCHIVED`).
  * `description` (`TEXT NOT NULL`): Human-readable event description.
  * `date` (`DATETIME DEFAULT CURRENT_TIMESTAMP`)
  * `created_by` (`TEXT`): User responsible for triggering the event.

---

### 6. `transfers` (Asset Custody Handover Workflows)
Tracks requests and approvals for transferring asset custody between employees.
* **Primary Key:** `id` (`TEXT`)
* **Foreign Keys:**
  * `asset_id` $\rightarrow$ `assets(id)`
  * `from_employee_id` $\rightarrow$ `employees(id)`
  * `to_employee_id` $\rightarrow$ `employees(id)`
  * `requested_by` $\rightarrow$ `users(id)`
  * `approved_by` $\rightarrow$ `users(id)`
* **Columns:**
  * `id` (`TEXT PRIMARY KEY`)
  * `asset_id` (`TEXT NOT NULL`)
  * `from_employee_id` (`TEXT`)
  * `to_employee_id` (`TEXT NOT NULL`)
  * `requested_by` (`TEXT NOT NULL`)
  * `approved_by` (`TEXT`)
  * `status` (`TEXT NOT NULL DEFAULT 'pending'`): State (`pending`, `completed`, `rejected`).
  * `request_date` (`DATETIME DEFAULT CURRENT_TIMESTAMP`)
  * `completion_date` (`DATETIME`)
  * `notes` (`TEXT`): Transfer comments/justification.
  * `transfer_type` (`TEXT NOT NULL DEFAULT 'admin_initiated'`): (`admin_initiated`, `employee_requested`).

---

### 7. `maintenance` (Defect & Repair Logging)
Manages asset maintenance logs, repair tickets, and technical issue resolutions.
* **Primary Key:** `id` (`TEXT`)
* **Foreign Keys:**
  * `asset_id` $\rightarrow$ `assets(id)`
  * `reported_by` $\rightarrow$ `users(id)`
* **Columns:**
  * `id` (`TEXT PRIMARY KEY`)
  * `asset_id` (`TEXT NOT NULL`)
  * `issue_description` (`TEXT NOT NULL`): Description of fault/problem.
  * `status` (`TEXT NOT NULL DEFAULT 'pending'`): State (`pending`, `in_progress`, `resolved`, `cancelled`).
  * `reported_by` (`TEXT NOT NULL`)
  * `reported_date` (`DATETIME DEFAULT CURRENT_TIMESTAMP`)
  * `resolution_notes` (`TEXT`): Technician resolution summary.
  * `resolved_date` (`DATETIME`)

---

### 8. `requests` (Employee Self-Service Requests)
Stores hardware/software/service requests submitted by staff members.
* **Primary Key:** `id` (`TEXT`)
* **Foreign Keys:**
  * `employee_id` $\rightarrow$ `employees(id)`
  * `decided_by` $\rightarrow$ `users(id)`
* **Columns:**
  * `id` (`TEXT PRIMARY KEY`)
  * `employee_id` (`TEXT NOT NULL`)
  * `request_type` (`TEXT NOT NULL`): Type of request (`Asset Request`, `Service Request`, `Software Access`, etc.).
  * `category` (`TEXT`): Request classification category.
  * `justification` (`TEXT`): Business rationale.
  * `status` (`TEXT NOT NULL DEFAULT 'pending'`): State (`pending`, `approved`, `rejected`).
  * `requested_date` (`DATETIME DEFAULT CURRENT_TIMESTAMP`)
  * `decision_date` (`DATETIME`)
  * `decided_by` (`TEXT`)
  * `fulfilled_asset_id` (`TEXT`): Linked asset ID assigned to fulfill the request.

---

### 9. `tasks` (Administrative & IT Task Delegation)
Tracks operational IT tasks assigned to employees or administrators.
* **Primary Key:** `id` (`TEXT`)
* **Foreign Keys:**
  * `assigned_to` $\rightarrow$ `employees(id)`
  * `assigned_by` $\rightarrow$ `users(id)`
* **Columns:**
  * `id` (`TEXT PRIMARY KEY`)
  * `name` (`TEXT NOT NULL`): Task title.
  * `description` (`TEXT`): Task execution details.
  * `assigned_to` (`TEXT NOT NULL`)
  * `assigned_by` (`TEXT NOT NULL`)
  * `priority` (`TEXT NOT NULL`): Priority level (`Low`, `Medium`, `High`, `Urgent`).
  * `due_date` (`DATE`)
  * `status` (`TEXT NOT NULL DEFAULT 'To Do'`): State (`To Do`, `In Progress`, `Completed`).
  * `created_at` (`DATETIME DEFAULT CURRENT_TIMESTAMP`)

---

### 10. `approvals` (Unified Approval Registry)
Acts as an authorization registry for system workflow approvals.
* **Primary Key:** `id` (`TEXT`)
* **Foreign Keys:**
  * `decided_by` $\rightarrow$ `users(id)`
* **Columns:**
  * `id` (`TEXT PRIMARY KEY`)
  * `request_id` (`TEXT NOT NULL`): Link to `requests.id` or `transfers.id`.
  * `request_type` (`TEXT NOT NULL`)
  * `status` (`TEXT NOT NULL DEFAULT 'pending'`)
  * `decided_by` (`TEXT`)
  * `decided_date` (`DATETIME`)
  * `notes` (`TEXT`)

---

### 11. `notifications` (User Notifications & Alerts)
Pushes notification messages to individual accounts.
* **Primary Key:** `id` (`TEXT`)
* **Foreign Keys:**
  * `user_id` $\rightarrow$ `users(id)` (`ON DELETE CASCADE`)
* **Columns:**
  * `id` (`TEXT PRIMARY KEY`)
  * `user_id` (`TEXT NOT NULL`)
  * `title` (`TEXT NOT NULL`)
  * `message` (`TEXT NOT NULL`)
  * `type` (`TEXT NOT NULL DEFAULT 'info'`): Category (`info`, `success`, `warning`, `error`).
  * `is_read` (`INTEGER DEFAULT 0`): Flag (0 = Unread, 1 = Read).
  * `created_at` (`DATETIME DEFAULT CURRENT_TIMESTAMP`)

---

## 3. End-to-End Feature Workflows & Database Operations

### 1. Authentication & Multi-Identifier Login
```
[ User Enters Credentials ] 
          │
          ▼
   SQL Query Search:
   SELECT u.* FROM users u 
   LEFT JOIN employees e ON u.id = e.user_id 
   WHERE u.username = ? OR u.id = ? OR e.email = ? 
      OR e.employee_no = ? OR e.drona_id = ? 
      OR e.gov_id = ? OR e.pis_pin = ?
          │
          ▼
   Verify Password (bcrypt.compare)
          │
          ▼
   Read u.role -> Set Session Cookie & Route Portal
```

### 2. Employee Data Import (Excel Sync)
1. Read input rows from Excel (`employeeId`, `email`, `fullName`, `pis_pin`, etc.).
2. Execute within a SQLite `transaction()` block.
3. Match existing record via `employees.employee_no` or `employees.email`.
4. If present: `UPDATE employees SET name=?, pis_pin=?, title=? ... WHERE id=?`.
5. If absent: `INSERT INTO employees (id, employee_no, name, email, pis_pin, ...) VALUES (...)`.
6. **Auth Preservation:** `users.password` and `users.role` are **never touched or overwritten** by Excel imports.

### 3. Asset Assignment & Re-allocation
1. Admin initiates assignment of `asset_id` to `employee_id`.
2. Update master asset table:
   ```sql
   UPDATE assets 
   SET current_owner_id = ?, status = 'assigned' 
   WHERE id = ?;
   ```
3. Insert audit log record into `asset_history`:
   ```sql
   INSERT INTO asset_history (id, asset_id, event_type, description, created_by)
   VALUES (?, ?, 'ASSIGNED', 'Assigned to Employee X', ?);
   ```

### 4. Custody Transfer Flow
1. Transfer created $\rightarrow$ `INSERT INTO transfers (..., status='pending')`.
2. Upon Approval:
   * Update transfer state: `UPDATE transfers SET status='completed', approved_by=? WHERE id=?`.
   * Reassign asset owner: `UPDATE assets SET current_owner_id=? WHERE id=?`.
   * Log history: `INSERT INTO asset_history (..., event_type='TRANSFERRED')`.

### 5. Repair & Maintenance Pipeline
1. Fault reported $\rightarrow$ `INSERT INTO maintenance (asset_id, issue_description, reported_by, status='pending')`.
2. Update asset state $\rightarrow$ `UPDATE assets SET status='maintenance' WHERE id=?`.
3. Resolution $\rightarrow$ `UPDATE maintenance SET status='resolved', resolution_notes=? WHERE id=?` $\rightarrow$ `UPDATE assets SET status='available' WHERE id=?`.

---

## 4. Real-time Concurrency & Change Notifications

* **WAL Mode:** `PRAGMA journal_mode = WAL;` enables concurrent reads alongside active writes without database locks.
* **Server-Sent Events (SSE):** Any mutating operation (`INSERT`, `UPDATE`, `DELETE`) executed through `db.run()` triggers:
  ```js
  dbEvents.emit('db_changed');
  ```
  This immediately broadcasts real-time update notifications to all connected browser clients across all active admin and employee portals.
