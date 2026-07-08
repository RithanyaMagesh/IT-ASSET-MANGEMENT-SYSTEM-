# Architecture Documentation

CognixAsset is an IT Asset Management system built using modern JavaScript, Express, SQLite, and Nunjucks templates. It provides a lightweight, LAN-deployable web application for tracking assets, assignees, maintenance logs, and approval workflows.

---

## 1. System Components

```mermaid
graph TD
    Client[Web Browser]
    Server[Express Backend]
    DB[(SQLite Database)]
    Templates[Nunjucks View Engine]

    Client -->|HTTP / Cookies| Server
    Server -->|SQL Queries| DB
    Server -->|Render| Templates
    Templates -->|HTML| Client
```

- **Express Backend (`src/server.js`)**: Serves API routes and pages, processes business logic, and manages database transactions.
- **SQLite Database (`database.sqlite`)**: A single-file relational database powered by the `sqlite3` driver. It uses Write-Ahead Logging (WAL) mode for concurrent read performance.
- **Nunjucks View Engine (`templates/`)**: Renders server-side HTML components dynamic data.
- **Design Tokens & Frontend Styling (`static/css/`)**: Uses vanilla CSS variables and custom components to render a cohesive glassmorphic dark-theme user interface.

---

## 2. Database Schema

The SQLite schema is initialized and maintained in [src/db.js](file:///c:/Users/dhruv/PycharmProjects/Cognix/src/db.js). Below is a summary of the primary tables and their relationships:

```mermaid
erDiagram
    users ||--o| employees : "associates to (1:0..1)"
    employees ||--o{ assets : "owns"
    assets ||--o{ asset_history : "logs activity"
    users ||--o{ asset_history : "records event"
    assets ||--o{ transfers : "moves"
    employees ||--o{ transfers : "sender/receiver"
    users ||--o{ transfers : "requested/approved by"
    assets ||--o{ maintenance : "undergoes"
    users ||--o{ maintenance : "reported by"
    employees ||--o{ requests : "initiates"
    users ||--o{ requests : "approves"
    employees ||--o{ tasks : "assigned to"
    users ||--o{ tasks : "assigned by"
    users ||--o{ notifications : "receives"
```

### Table Definitions

1. **`users`**
   - Stores user credentials, hashed passwords, and authorization roles.
   - **Fields**: `id` (PK), `username` (Unique), `password`, `role` (`'super_admin'`, `'admin'`, `'employee'`), `created_at`.

2. **`employees`**
   - Represents the staff directory of the organization. Linked to `users` for login capability.
   - **Fields**: `id` (PK), `user_id` (FK to `users`, nullable), `name`, `email` (Unique), `phone`, `department`, `location`, `designation`, `join_date`, `manager_id`, `status` (`'active'`, `'inactive'`), `created_at`.

3. **`assets`**
   - Tracks individual hardware/software assets. Supports extension fields like network layout, domain configurations, antivirus status, etc.
   - **Fields**: `id` (PK), `asset_tag` (Unique), `brand`, `model`, `serial_number` (Unique), `category`, `purchase_date`, `warranty_date`, `purchase_cost`, `department`, `location`, `status` (`'available'`, `'assigned'`, `'maintenance'`), `current_owner_id` (FK to `employees`), `hasWarranty`, `warrantyExpiryDate`, `source_type`, `source_user_id`, `created_at`.

4. **`asset_archive`**
   - Keeps track of archived or decommissioned assets (soft deletes).
   - **Fields**: Mirrors `assets` fields, plus `archived_by` (FK to `users`), `archived_at`, `reason`.

5. **`asset_history`**
   - Audit trail tracking all modifications, reassignments, and state changes for any given asset.
   - **Fields**: `id` (PK), `asset_id` (FK to `assets`), `event_type`, `description`, `date`, `created_by` (FK to `users`).

6. **`transfers`**
   - Tracks asset custody handovers between employees.
   - **Fields**: `id` (PK), `asset_id` (FK to `assets`), `from_employee_id` (FK to `employees`), `to_employee_id` (FK to `employees`), `requested_by` (FK to `users`), `approved_by` (FK to `users`, nullable), `status` (`'pending'`, `'approved'`, `'rejected'`), `request_date`, `completion_date`, `transfer_type`.

7. **`maintenance`**
   - Log book of reported hardware/software issues and repairs.
   - **Fields**: `id` (PK), `asset_id` (FK to `assets`), `issue_description`, `status` (`'pending'`, `'resolved'`), `reported_by` (FK to `users`), `reported_date`, `resolution_notes`, `resolved_date`.

8. **`requests`**
   - Self-service requests raised by employees for new assets or replacements.
   - **Fields**: `id` (PK), `employee_id` (FK to `employees`), `request_type`, `category`, `justification`, `status` (`'pending'`, `'approved'`, `'rejected'`), `requested_date`, `decision_date`, `decided_by` (FK to `users`).

9. **`tasks`**
   - Actionable tasks assigned to employees regarding deployment, audits, or asset handling.
   - **Fields**: `id` (PK), `name`, `description`, `assigned_to` (FK to `employees`), `assigned_by` (FK to `users`), `priority` (`'Low'`, `'Medium'`, `'High'`), `due_date`, `status` (`'To Do'`, `'In Progress'`, `'Completed'`), `created_at`.

10. **`notifications`**
    - Alert notifications for users regarding transfer requests, approvals, or maintenance actions.
    - **Fields**: `id` (PK), `user_id` (FK to `users`), `title`, `message`, `type`, `is_read`, `created_at`.

---

## 3. Authentication & Authorization (RBAC)

CognixAsset implements Role-Based Access Control (RBAC) using JWT (JSON Web Token) signatures stored inside secure cookies.

### Roles and Permissions

| Role | Permissions Description |
| :--- | :--- |
| **`employee`** | Access to their own dashboard, request history, assigned assets, and task assignments. Can initiate asset requests. Cannot view other users, general inventory, or approve transfers. |
| **`admin`** | Access to all assets, employees, transfer workflows, maintenance tickets, and requests. Can create, edit, or archive assets, and manage employee directories. |
| **`super_admin`** | Inherits all `admin` privileges. Authorized to perform sensitive, system-wide configurations, multi-admin management, and critical database actions. |

### Express Middleware Routing Guard

- **`requireAuth`**: Decodes the JWT token cookie. Resolves the database user, attaches `req.user` and `req.employee`, and loads global template statistics (`res.locals.navStats`).
- **`requireAdmin`**: Ensures the authenticated user has a role of `'admin'` or `'super_admin'`. Returns `403 Forbidden` if denied.
- **`requireSuperAdmin`**: Restricts sensitive actions (e.g., promotional role tools) to `'super_admin'` accounts only.

---

## 4. Key Developer Operations

### Local Development Startup
The development workflow is orchestrated by `src/start-dev.js`, which:
1. Automatically verifies if `database.sqlite` exists.
2. Runs migration queries inside `src/db.js` to build structure.
3. Automatically triggers `src/seed.js` to populate mock dataset if the DB is blank.
4. Starts the Express service and launches the web browser targeting the host.

### Database Assets Cleanup
- Run `node clear_assets.js` to safely clear all asset inventories, transfers, maintenance, and approval tables while preserving all user accounts and employee records.

### Promoting a Super Admin
- Run `node scripts/set_super_admin.js <username>` to elevate any existing user profile to a `'super_admin'` role directly from the host command line.
