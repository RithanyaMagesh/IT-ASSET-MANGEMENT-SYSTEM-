# D-SAMPADA (COGNIX)
## IT ASSET MANAGEMENT AND SERVICE PORTAL
**A Comprehensive Technical Internship Report**

---

### Cover Page

**Title:** Design and Development of D-Sampada (Cognix) IT Asset Management and Service Portal  
**Submitted In Partial Fulfillment of the Requirements for the Award of the Degree of Bachelor of Technology in Computer Science & Engineering**

**Submitted By:**  
*Candidate Name:* Ritahnaya
*Roll Number:* [Insert Roll Number]  

**Host Organization:**  
Centre for Airborne Systems (CABS)  
Defence Research and Development Organisation (DRDO)  
Bengaluru, India  

**Academic Institution:**  
[Insert University/College Name]  

**Submission Date:** July 2026  

---

### Certificate

**CENTRE FOR AIRBORNE SYSTEMS (CABS)**  
**DEFENCE RESEARCH AND DEVELOPMENT ORGANISATION (DRDO)**  
**GOVERNMENT OF INDIA, MINISTRY OF DEFENCE**  
**BENGALURU - 560037**

**CERTIFICATE**

This is to certify that the project report entitled **"Design and Development of D-Sampada (Cognix) IT Asset Management and Service Portal"** is a bona fide record of the internship work carried out by **Ritahnaya** under our supervision and guidance at CABS, DRDO from [Start Date] to [End Date]. The technical results and documentation presented in this report represent engineering findings established during the internship period.

**Industrial Guide:**  
[Guide Name]  
[Designation]  
CABS, DRDO  

**Director, CABS:**  
[Director Name]  
CABS, DRDO  

---

### Declaration

**DECLARATION**

I, **Rithanya**, hereby declare that the internship report entitled **"Design and Development of D-Sampada (Cognix) IT Asset Management and Service Portal"** submitted to CABS, DRDO and [Academic Institution Name] is a record of original engineering analysis carried out by me. 

All source code references, database designs, security reviews, and system architectural analysis documented in this report were verified against the live implementation under the guidance of my industrial guides. This report has not been submitted elsewhere for any other degree or qualification.

**Rithanya**  
B.Tech (Computer Science & Engineering)  
[Academic Institution Name]  

---

### Acknowledgement

**ACKNOWLEDGEMENT**

I express my deep sense of gratitude to the **Centre for Airborne Systems (CABS), DRDO** for providing me the opportunity to undergo my technical internship and work on the **D-Sampada (Cognix)** platform.

I am extremely grateful to my industrial guide, **[Guide Name]**, for their guidance, constant encouragement, and valuable suggestions during the reverse engineering and analysis phase of this project. Their insights on air-gapped security and local network architectures were invaluable.

I would also like to thank the faculty members of the Department of Computer Science & Engineering at **[Academic Institution Name]** for their academic support throughout this internship.

Finally, I thank my family and peers for their continuous support during this technical endeavor.

---

### Abstract

**ABSTRACT**

Modern defense and enterprise networks require highly secure, local-first IT Asset Management (ITAM) and IT Service Management (ITSM) portals that operate reliably in disconnected or air-gapped environments. This report documents the reverse engineering, technical analysis, and security auditing of **D-Sampada (Cognix)**, an offline-first IT asset tracking and service management monolith. 

The application is built using **Node.js (Express 5)**, **SQLite**, and **Nunjucks templates**, deployed via secured **Docker Compose** setups. The analysis details a complete relational database schema across 11 tables, a comprehensive route directory of all **85 endpoints**, custom middleware authorization layers, and transaction-wrapped workflows (manual asset entry, bulk Excel sheets upload, custody transfers, maintenance lifecycles, and employee deactivation). 

Furthermore, this report audits timing-attack mitigation (via pre-computed dummy bcrypt hashing), parameter-bound SQL injection defenses, Server-Sent Event (SSE) change broadcasts, Playwright E2E smoke testing, and local port SCAN conflict resolution. Finally, a transition roadmap is proposed to scale the monolithic database to PostgreSQL, introduce Redis session caches, and migrate the frontend to an API-first React architecture.

---

### Table of Contents

1. [Chapter 1: Organization](#chapter-1-organization)
2. [Chapter 2: Background Theory](#chapter-2-background-theory)
3. [Chapter 3: Literature Review](#chapter-3-literature-review)
4. [Chapter 4: Problem Statement](#chapter-4-problem-statement)
5. [Chapter 5: Existing System](#chapter-5-existing-system)
6. [Chapter 6: Proposed System](#chapter-6-proposed-system)
7. [Chapter 7: System Design](#chapter-7-system-design)
8. [Chapter 8: Implementation](#chapter-8-implementation)
9. [Chapter 9: Results](#chapter-9-results)
10. [Chapter 10: Conclusion & Future Roadmap](#chapter-10-conclusion--future-roadmap)
11. [References](#references)
12. [Appendix](#appendix)

---

## Chapter 1: Organization

### 1.1 Host Institution: DRDO
The **Defence Research and Development Organisation (DRDO)** is the premier military research and development agency of the Government of India, operating under the Ministry of Defence. DRDO is charged with design, development, and integration of state-of-the-art defense technologies across aeronautics, armaments, electronics, combat vehicles, and missiles.

### 1.2 Host Centre: CABS
The **Centre for Airborne Systems (CABS)**, located in Bengaluru, is a specialized research laboratory under DRDO. CABS is the nodal agency responsible for the design, system integration, and evaluation of Airborne Early Warning and Control (AEW&C) systems, airborne surveillance radars, and data links for the Indian Armed Forces.

### 1.3 Deployment Domain of D-Sampada
The **D-Sampada (Cognix)** portal is developed for internal installation within CABS, DRDO. Due to the high security profile of airborne radar designs and military configurations, CABS operates inside highly restricted, air-gapped Local Area Networks (LANs) completely disconnected from the public Internet. Consequently, D-Sampada is engineered specifically to operate local-first, utilizing self-contained packaging, locally bundled static assets, and local file mounts.

---

## Chapter 2: Background Theory

To understand the architecture of D-Sampada, several core computer science and software engineering paradigms must be detailed:

### 2.1 Monolithic Architecture
A monolithic application structures all software components (routing, controller logic, database operations, view rendering) into a single, unified codebase that compiles and runs on a single node. This reduces network serialization overhead, simplifies deployments in air-gapped hosts, and maintains synchronous transactions.

### 2.2 Asynchronous Event-Driven JavaScript (Node.js)
Node.js processes input/output operations using an asynchronous, single-threaded event loop. File and database operations do not block execution threads. Instead, they register callbacks (Promises) that are executed upon completion, enabling high concurrency even when restricted to single-core local servers.

### 2.3 Express Routing & Middleware Engine
Express 5 utilizes a routing pipeline that channels incoming HTTP requests through sequential handler functions (middleware) before executing the final controller. Middlewares intercept, modify, or terminate requests (e.g., verifying signature keys, stripping cookies, parsing JSON payloads).

### 2.4 SQLite Relational Database Engine
Unlike client-server database engines, SQLite is a serverless, single-file relational database engine embedded directly into the application process. 
- **WAL Mode (Write-Ahead Logging)**: WAL splits database updates into a separate append-only `.sqlite-wal` file. Reads can execute concurrently with writes, preventing write-lock timeouts under concurrent user loads.
- **Busy Timeout**: Configured parameters allow SQLite to wait for file locks to be released before throwing constraint exceptions.

### 2.5 JSON Web Tokens (JWT) & Bcrypt Password Hashing
- **JWT**: A stateless session mechanism. It consists of a header, a cryptographically signed JSON payload (containing user ID and role), and a signature. Signed with an environment-configured secret key, it prevents client-side session tampering.
- **Bcrypt**: A blowfish-based adaptive hashing algorithm that uses salting and configurable rounds (cost factor) to slow down brute-force attacks, protecting credentials in database dumps.

### 2.6 Docker Containerization & Health Monitoring
- **Docker Containers**: Package applications and their dependencies (OS libraries, Node execution runtimes) into standardized images that run identically across dev machines and production LAN servers.
- **Multi-Stage Builds**: Keep production images clean by building native C/C++ drivers (like `sqlite3`) in separate build containers and copying only compiled binaries to final runtime stages.

---

## Chapter 3: Literature Review

### 3.1 IT Asset Management (ITAM) Frameworks
According to ITAM best practices, physical hardware lifecycles require strict tracking across five primary phases: Acquisition, Deployment, Custody/Reassignment, Maintenance, and Disposal. Standard enterprise solutions (e.g., ServiceNow, Jira Service Management) rely heavily on cloud integrations, SaaS subscription verification, and automatic updates from internet-facing repositories. In air-gapped enterprise environments, these systems are unusable without dedicated local alternatives.

### 3.2 ITIL Service Request Frameworks
The Information Technology Infrastructure Library (ITIL) outlines standard request fulfillment patterns:
- Users require self-service portals to request service items (e.g., domain accounts, connection points).
- Administrative agents require structured queues to approve, reject, or assign assets.
- Changes must create immutable audit trails to prevent unaccounted hardware allocation.

### 3.3 Concurrency Control in Local-First Relational Systems
Traditional distributed web architectures delegate transaction locking to enterprise databases (e.g., PostgreSQL Row-Level Locking). In local-first SQLite setups, transactions must be handled in-process. Utilizing JavaScript Promise structures wrapped around SQL transactions (`BEGIN IMMEDIATE / COMMIT / ROLLBACK`) ensures database state consistency when multiple admins modify assets concurrently.

---

## Chapter 4: Problem Statement

CABS, DRDO requires a system to track secure workstation assets, monitor hardware allocations, and handle employee IT requests. The system must address several key operational challenges:

### 4.1 Air-Gapped Network Constraints
Security protocols forbid connections to external package repositories, public CDNs (for fonts, icons, or Bootstrap packages), and third-party SaaS platforms. The asset management system must be fully self-contained.

### 4.2 Relational Integrity During Bulk Imports
Admins frequently import large inventories from spreadsheet directories. Without strict validation queues, these sheets can introduce duplicate serial numbers, orphan employee mappings, and invalid IP/MAC configurations, leading to database corruption.

### 4.3 Custody Tracking and Auditing
Every asset assignment, return, and transfer must be logged immutably. The system must prevent duplicate asset assignments (assigning the same hardware to two employees simultaneously).

### 4.4 Local Network Security Threats
Internal networks are vulnerable to lateral movements and insider threats, including:
- **SQL Injection**: Manipulating input parameters to extract sensitive database logs.
- **Brute Force**: Rapidly guessing admin passwords.
- **Timing Attacks**: Identifying registered usernames by measuring subtle differences in server login response times.

---

## Chapter 5: Existing System

Prior to the implementation of D-Sampada, IT assets at CABS were tracked using decentralized Microsoft Excel spreadsheets.

### 5.1 Deficiencies of Spreadsheet Tracking:
- **Concurrency Conflicts**: Spreadsheets do not support multi-user real-time concurrent editing. If one admin updates an asset, others are locked out, leading to out-of-sync files.
- **Zero Auditing**: Excel files lack immutable historical audit trails. Anyone with write permissions can change serial numbers or ownership records without leaving an audit log.
- **No Self-Service Integration**: Employees could not view their assigned hardware or submit repair requests online. IT requests required manual emails or physical forms, increasing administrative overhead.
- **Validation Errors**: Spreadsheet cells do not enforce strict database foreign keys. This led to orphaned entries, missing asset tags, and conflicting configurations.

---

## Chapter 6: Proposed System

The proposed **D-Sampada (Cognix)** system replaces spreadsheets with a centralized, web-based local-first portal.

### 6.1 Architectural Highlights:
- **Relational Integrity**: Enforces strict database constraints (foreign keys, unique asset tags, and non-empty checks) using SQLite.
- **Staging Validation Queues**: Uploaded Excel sheets are parsed into a temporary validation interface (`pending_imports`), allowing admins to review and resolve conflicts before data is committed to the live database.
- **Custody Transfer Rules**: Asset reassignment requires approval from the recipient, preventing unauthorized hardware handovers.
- **Real-Time Notification Delivery**: Uses Server-Sent Events (SSE) to push status updates and pending actions directly to client browsers without page refreshes.

---

## Chapter 7: System Design

The system design focuses on secure data separation, clear transaction boundaries, and comprehensive sequence modeling.

### 7.1 Entity-Relationship Diagram (ERD)
The database schema consists of 11 core tables linked via structured foreign key relationships.

```mermaid
erDiagram
    users ||--o| employees : "user_id references users.id"
    employees ||--o{ assets : "current_owner_id references employees.id"
    assets ||--o{ asset_history : "asset_id references assets.id"
    users ||--o{ asset_history : "created_by references users.id"
    assets ||--o{ transfers : "asset_id references assets.id"
    employees ||--o{ transfers : "from/to_employee_id references employees.id"
    users ||--o{ transfers : "requested/approved_by references users.id"
    assets ||--o{ maintenance : "asset_id references assets.id"
    users ||--o{ maintenance : "reported_by references users.id"
    employees ||--o{ requests : "employee_id references employees.id"
    users ||--o{ requests : "decided_by references users.id"
    employees ||--o{ tasks : "assigned_to references employees.id"
    users ||--o{ tasks : "assigned_by references users.id"
    users ||--o{ approvals : "decided_by references users.id"
    users ||--o{ notifications : "user_id references users.id"
    users ||--o{ asset_archive : "archived_by references users.id"

    users {
        TEXT id PK
        TEXT username UNIQUE
        TEXT password
        TEXT role
        DATETIME created_at
        INTEGER must_change_password
    }
    employees {
        TEXT id PK
        TEXT user_id FK
        TEXT name
        TEXT email UNIQUE
        TEXT phone
        TEXT department
        TEXT location
        TEXT designation
        TEXT join_date
        TEXT manager_id
        TEXT emergency_contact
        TEXT address
        TEXT status
        DATETIME created_at
        TEXT employee_no UNIQUE
        TEXT drona_id UNIQUE
        TEXT gov_id UNIQUE
        TEXT pis_pin
        TEXT group_number
        TEXT division_number
        TEXT title
        TEXT gender
        TEXT ext
        DATE dob
    }
    assets {
        TEXT id PK
        TEXT asset_tag UNIQUE
        TEXT brand
        TEXT model
        TEXT serial_number UNIQUE
        TEXT category
        DATE purchase_date
        DATE warranty_date
        REAL purchase_cost
        TEXT department
        TEXT location
        TEXT status
        TEXT current_owner_id FK
        DATETIME created_at
        TEXT sl_no
        TEXT monitor_make
        TEXT monitor_serial_no
        TEXT asset_owner_pl_no
        TEXT asset_usage_status
        TEXT in_warranty_status
        TEXT system_serial_no
        TEXT host_name
        TEXT group_name
        TEXT division
        TEXT user_name
        TEXT designation
        TEXT ip_address
        TEXT mac_address
        TEXT network_type
        TEXT drona_domain
        TEXT os_version
        TEXT antivirus_status
        TEXT usb_status
        TEXT admin_privilege
        INTEGER hasWarranty
        DATE warrantyExpiryDate
        TEXT source_type
        TEXT source_user_id
    }
    asset_archive {
        TEXT id PK
        TEXT original_asset_id
        TEXT asset_tag
        TEXT brand
        TEXT model
        TEXT serial_number
        TEXT category
        DATE purchase_date
        DATE warranty_date
        REAL purchase_cost
        TEXT department
        TEXT location
        TEXT status
        TEXT archived_by FK
        DATETIME archived_at
        TEXT reason
        TEXT sl_no
        TEXT monitor_make
        TEXT monitor_serial_no
        TEXT asset_owner_pl_no
        TEXT asset_usage_status
        TEXT in_warranty_status
        TEXT system_serial_no
        TEXT host_name
        TEXT group_name
        TEXT division
        TEXT user_name
        TEXT designation
        TEXT ip_address
        TEXT mac_address
        TEXT network_type
        TEXT drona_domain
        TEXT os_version
        TEXT antivirus_status
        TEXT usb_status
        TEXT admin_privilege
        INTEGER hasWarranty
        DATE warrantyExpiryDate
        TEXT source_type
        TEXT source_user_id
    }
    asset_history {
        TEXT id PK
        TEXT asset_id FK
        TEXT event_type
        TEXT description
        DATETIME date
        TEXT created_by FK
    }
    transfers {
        TEXT id PK
        TEXT asset_id FK
        TEXT from_employee_id FK
        TEXT to_employee_id FK
        TEXT requested_by FK
        TEXT approved_by FK
        TEXT status
        DATETIME request_date
        DATETIME completion_date
        TEXT notes
        TEXT transfer_type
    }
    maintenance {
        TEXT id PK
        TEXT asset_id FK
        TEXT issue_description
        TEXT status
        TEXT reported_by FK
        DATETIME reported_date
        TEXT resolution_notes
        DATETIME resolved_date
    }
    requests {
        TEXT id PK
        TEXT employee_id FK
        TEXT request_type
        TEXT category
        TEXT justification
        TEXT status
        DATETIME requested_date
        DATETIME decision_date
        TEXT decided_by FK
        TEXT fulfilled_asset_id
    }
    tasks {
        TEXT id PK
        TEXT name
        TEXT description
        TEXT assigned_to FK
        TEXT assigned_by FK
        TEXT priority
        DATE due_date
        TEXT status
        DATETIME created_at
    }
    approvals {
        TEXT id PK
        TEXT request_id
        TEXT request_type
        TEXT status
        TEXT decided_by FK
        DATETIME decided_date
        TEXT notes
    }
    notifications {
        TEXT id PK
        TEXT user_id FK
        TEXT title
        TEXT message
        TEXT type
        INTEGER is_read
        DATETIME created_at
    }
```

### 7.2 Core Sequence Flow Diagrams

#### Diagram 1: High-Level System Component Layout
```mermaid
graph TD
    Client[Browser UI] -->|HTTP / Cookies| Express[Express 5 Server]
    Express -->|Query Wrapped calls| SQLite[(SQLite Relational File)]
    Express -->|Populate context| Nunjucks[Nunjucks Template Engine]
    Nunjucks -->|Rendered View| Client
```

#### Diagram 2: Docker Environment Boundaries
```mermaid
graph LR
    subgraph Host OS
        PortMapping[Port 3000]
        DataDirectory[./data Folder]
    end
    subgraph Isolated Docker Sandbox
        ServerProcess["node src/server.js"]
        DBStore["/data/database.sqlite"]
    end
    PortMapping -->|Forward TCP| ServerProcess
    DataDirectory -->|Bind Mount Volume| DBStore
```

#### Diagram 3: Local Dev Startup Sequence
```mermaid
sequenceDiagram
    participant Dev as Dev CLI
    participant start as start-dev.js
    participant scan as netstat scan
    participant DB as db.js (Migrate)
    participant Seed as seed.js
    participant Server as server.js

    Dev->>start: npm start
    start->>scan: Scan Port 3000
    alt Port in use
        scan-->>start: Return PID
        start->>scan: taskkill /F /PID
    end
    start->>DB: initDB() Schema Build
    start->>Seed: seedData() (If DB is Empty)
    start->>Server: Spawn Node Process
```

#### Diagram 4: Cookie JWT Session Authorization Loop
```mermaid
sequenceDiagram
    participant Client as Client Browser
    participant Router as Express Router
    participant Auth as requireAuth Middleware
    participant SQLite as SQLite DB
    participant Endpoint as Route Handler

    Client->>Router: GET /dashboard (with Token Cookie)
    Router->>Auth: Intercept Request
    Auth->>Auth: Verify JWT signature key
    alt Token signature invalid / missing
        Auth-->>Client: Redirect to /login
    else Token Signature valid
        Auth->>SQLite: Query User profile & permissions
        SQLite-->>Auth: Return User row
        Auth->>Auth: Attach req.user & req.employee to context
        Auth->>Endpoint: Call next()
        Endpoint-->>Client: Render dashboard view
    end
```

#### Diagram 5: User Verification Flow Matrix (RBAC)
```mermaid
graph TD
    User[Session user] --> Roles{User Role?}
    Roles -->|Employee| Portal[Access /portal, /requests]
    Roles -->|Admin| Management[Access /dashboard, /inventory, /employees]
    Roles -->|Super Admin| SystemConfig[Access /archive, system tools]
```

#### Diagram 6: Asset Lifecycle State Transitions
```mermaid
stateDiagram-v2
    [*] --> Draft : Excel Import Upload
    Draft --> Available : Admin Approve Import
    Draft --> Rejected : Admin Reject Import
    Available --> Assigned : Direct Assignment
    Assigned --> Available : Unassign Asset
    Assigned --> Maintenance : Issue Reported
    Available --> Maintenance : Issue Reported
    Maintenance --> Available : Issue Resolved
    Available --> Archived : Decommission (Soft Delete)
```

#### Diagram 7: Manual Asset Creation Workflow
```mermaid
sequenceDiagram
    actor Admin
    participant Server as server.js
    participant DB as db.js (Transaction)
    participant SQLite as SQLite File

    Admin->>Server: POST /assets { brand, model, asset_tag, serial_number }
    Server->>DB: transaction() BEGIN IMMEDIATE
    DB->>SQLite: Check serial_number / asset_tag uniqueness
    alt Constraint Conflict Detected
        SQLite-->>DB: DB_CONSTRAINT Error
        DB->>Server: Rollback & Throw Error
        Server-->>Admin: Render error template
    else Fields Unique
        DB->>SQLite: INSERT INTO assets values(...)
        DB->>SQLite: INSERT INTO asset_history (Created event)
        DB->>SQLite: COMMIT Transaction
        DB-->>Server: Resolve Success
        Server-->>Admin: Redirect to /inventory
    end
```

#### Diagram 8: Direct Asset Assignment Flow
```mermaid
sequenceDiagram
    actor Admin
    participant Server as server.js
    participant DB as db.js (Transaction)
    participant SQLite as SQLite File

    Admin->>Server: POST /asset-assignment { asset_id, employee_id }
    Server->>DB: transaction()
    DB->>SQLite: Verify asset status === 'available'
    alt Asset not available
        DB->>Server: Throw error: Asset is not available
        Server-->>Admin: Render error template
    else Asset is available
        DB->>SQLite: UPDATE assets SET status = 'assigned', current_owner_id = ?
        DB->>SQLite: INSERT INTO asset_history (Assigned event)
        DB->>SQLite: INSERT INTO transfers (Record assignment)
        DB->>SQLite: COMMIT Transaction
        DB-->>Server: Resolve Success
        Server-->>Admin: Redirect to /inventory
    end
```

#### Diagram 9: Custody Reassignment Request Loop
```mermaid
sequenceDiagram
    actor Sender as Sender Employee
    actor Receiver as Receiver Employee
    participant Server as server.js
    participant SQLite as SQLite File

    Sender->>Server: POST /transfers { asset_id, to_employee_id }
    Server->>SQLite: Verify Sender owns the asset
    Server->>SQLite: INSERT INTO transfers (status = 'pending')
    Server->>SQLite: INSERT INTO notifications (Alert Receiver & Admin)
    Note over Receiver: Receives dashboard notification
    Receiver->>Server: POST /transfers/:id/approve
    Server->>SQLite: UPDATE assets SET current_owner_id = Receiver.id
    Server->>SQLite: UPDATE transfers SET status = 'approved'
    Server->>SQLite: INSERT INTO asset_history (Transferred event)
```

#### Diagram 10: Self-Service Asset Request Flow
```mermaid
sequenceDiagram
    actor Emp as Employee
    participant Server as server.js
    participant SQLite as SQLite File

    Emp->>Server: POST /requests { request_type, justification }
    Server->>SQLite: INSERT INTO requests (status = 'pending', employee_id)
    Server->>SQLite: INSERT INTO notifications (Alert admin)
```

#### Diagram 11: Request Approval Smart Mapping
```mermaid
sequenceDiagram
    actor Admin
    participant Server as server.js
    participant DB as db.js (Transaction)
    participant SQLite as SQLite File

    Admin->>Server: POST /requests/:id/approve { serial_number, asset_tag }
    Server->>DB: transaction()
    DB->>SQLite: Check serial_number / asset_tag uniqueness
    DB->>SQLite: UPDATE requests SET status = 'approved', fulfilled_asset_id = ?
    DB->>SQLite: INSERT INTO assets (Create active asset row)
    DB->>SQLite: INSERT INTO asset_history (Created & Assigned)
    DB->>SQLite: INSERT INTO approvals (Audit ledger insert)
    DB->>SQLite: COMMIT Transaction
```

#### Diagram 12: Maintenance Ticket Resolution Lifecycle
```mermaid
sequenceDiagram
    actor User as Staff Member
    actor Admin as IT Administrator
    participant Server as server.js
    participant SQLite as SQLite File

    User->>Server: POST /maintenance { asset_id, issue_description }
    Server->>SQLite: UPDATE assets SET status = 'maintenance'
    Server->>SQLite: INSERT INTO maintenance (status = 'pending')
    Note over Admin: Technicians repair hardware
    Admin->>Server: POST /maintenance/:id/status { status: 'resolved', resolution_notes }
    Server->>SQLite: UPDATE maintenance SET status = 'resolved'
    Server->>SQLite: UPDATE assets SET status = 'available'
```

#### Diagram 13: Bulk Excel Upload Processing Pipeline
```mermaid
sequenceDiagram
    actor Admin
    participant Server as server.js (Multer)
    participant DB as db.js (Transaction)
    participant SQLite as SQLite File

    Admin->>Server: POST /assets/import (Excel file)
    Note over Server: Multer parses file in-memory
    Server->>DB: transaction()
    loop For each row in sheet
        Server->>SQLite: Verify serial_number / asset_tag uniqueness
        alt Conflict exists
            Server->>SQLite: INSERT INTO asset_archive (status = 'rejected')
        else Row is valid
            Server->>SQLite: INSERT INTO assets (status = 'pending')
            Server->>SQLite: INSERT INTO asset_history (Imported event)
        end
    end
    Server->>DB: COMMIT Transaction
```

#### Diagram 14: Bulk Import Approval Pipeline
```mermaid
sequenceDiagram
    actor Admin
    participant Server as server.js
    participant DB as db.js (Transaction)
    participant SQLite as SQLite File

    Admin->>Server: POST /pending-imports/approve-all
    Server->>DB: transaction()
    DB->>SQLite: SELECT assets WHERE status = 'pending'
    loop For each pending asset
        DB->>SQLite: UPDATE assets SET status = 'available' / 'assigned'
        DB->>SQLite: INSERT INTO asset_history (Approved event)
    end
    DB->>SQLite: COMMIT Transaction
```

#### Diagram 15: Employee Onboarding Sync Pipeline
```mermaid
sequenceDiagram
    actor Admin
    participant Server as server.js
    participant DB as db.js (Transaction)
    participant SQLite as SQLite File

    Admin->>Server: POST /employees/import (Employee Excel sheet)
    Server->>DB: transaction()
    loop For each row
        DB->>SQLite: Check if employee exists by email / employee_no
        alt New Employee
            DB->>SQLite: INSERT INTO users (role = 'employee', must_change_password = 1)
            DB->>SQLite: INSERT INTO employees (user_id)
        else Existing Employee
            DB->>SQLite: UPDATE employees (Update metadata)
        end
    end
    DB->>SQLite: COMMIT Transaction
```

#### Diagram 16: Employee Terminate/Offboarding Flow
```mermaid
sequenceDiagram
    actor Admin
    participant Server as server.js
    participant DB as db.js (Transaction)
    participant SQLite as SQLite File

    Admin->>Server: POST /employees/import (Terminated user omitted)
    Server->>DB: transaction()
    Note over Server: Identifies employees not present in file
    DB->>SQLite: UPDATE employees SET status = 'inactive'
    DB->>SQLite: UPDATE users SET status = 'inactive'
    DB->>SQLite: SELECT assets WHERE current_owner_id = ?
    loop For each assigned asset
        DB->>SQLite: UPDATE assets SET current_owner_id = NULL, status = 'available'
        DB->>SQLite: INSERT INTO asset_history (Returned event)
    end
    DB->>SQLite: COMMIT Transaction
```

#### Diagram 17: SSE db_changed Broadcast Flow
```mermaid
sequenceDiagram
    actor Client as Browser UI
    participant Server as server.js (SSE Handler)
    participant DB as db.js (notify)

    Client->>Server: EventSource /api/events (keep-alive)
    Server-->>Client: Connection established
    Note over DB: SQL Mutation executed (INSERT/UPDATE/DELETE)
    DB->>Server: dbEvents.emit('db_changed')
    Server->>Client: Send SSE message: "db_changed"
    Note over Client: Trigger page components refresh
```

#### Diagram 18: Notification Alert Lifecycle
```mermaid
sequenceDiagram
    participant Server as server.js
    participant SQLite as SQLite File
    participant Client as Browser UI

    Note over Server: Event triggers notification
    Server->>SQLite: INSERT INTO notifications (is_read = 0)
    Client->>Server: GET /api/nav-stats
    Server->>SQLite: SELECT count(*) WHERE is_read = 0
    SQLite-->>Client: Returns unread count (displays badge)
    Client->>Server: POST /notifications/:id/read
    Server->>SQLite: UPDATE notifications SET is_read = 1
```

#### Diagram 19: Operational Tasks State Machine
```mermaid
stateDiagram-v2
    [*] --> ToDo : Task Created by Admin
    ToDo --> InProgress : Employee starts work
    InProgress --> Completed : Employee completes work
    InProgress --> ToDo : Task reassigned / reverted
```

#### Diagram 20: Asset Archive Decommissioning Flow
```mermaid
sequenceDiagram
    actor Admin as Super Admin
    participant Server as server.js
    participant DB as db.js (Transaction)
    participant SQLite as SQLite File

    Admin->>Server: POST /api/assets/:id/archive { reason }
    Server->>DB: transaction()
    DB->>SQLite: SELECT asset details
    DB->>SQLite: INSERT INTO asset_archive (archived_by, reason)
    DB->>SQLite: DELETE FROM assets WHERE id = ?
    DB->>SQLite: COMMIT Transaction
```

#### Diagram 21: Data Workbook Compilation & Export Flow
```mermaid
sequenceDiagram
    actor User
    participant Server as server.js (GET /inventory/export)
    participant SQLite as SQLite File

    User->>Server: Trigger export button
    Server->>SQLite: SELECT * FROM assets
    SQLite-->>Server: Return asset records
    Note over Server: Compiles worksheets using xlsx library
    Server-->>User: Stream .xlsx binary download
```

#### Diagram 22: Security Audit Controls Pipeline
```mermaid
graph TD
    Request[HTTP Request] --> Headers[Set Security Headers: X-Frame, Nosniff, HSTS]
    Headers --> OriginCheck{State-modifying request?}
    OriginCheck -->|Yes| OriginValidate{Match Origin Host to Request Host?}
    OriginValidate -->|Mismatch| Reject[403 Forbidden: Cross-origin rejected]
    OriginValidate -->|Match| Pass[Pass request to routes]
    OriginCheck -->|No| Pass
```

#### Diagram 23: Timing-Attack User Verification Mitigation
```mermaid
sequenceDiagram
    actor Attacker
    participant Server as server.js (POST /login)
    participant SQLite as SQLite File

    Attacker->>Server: POST /login { username: "non_existent", password }
    Server->>SQLite: SELECT * FROM users WHERE username = "non_existent"
    SQLite-->>Server: Return null (No User Found)
    Note over Server: Timing-attack defense: run bcrypt.compare with DUMMY_HASH
    Server->>Server: bcrypt.compare(password, DUMMY_HASH)
    Note over Server: Takes identical execution time as a valid user check
    Server-->>Attacker: Return 401 Unauthorized
```

#### Diagram 24: Cloud Migrated Future Architecture Target
```mermaid
graph TD
    Client[Web Browser] -->|HTTPS| Gateway[API Gateway / Load Balancer]
    subgraph Microservices Cluster
        AuthService[Auth Service]
        AssetService[Asset Service]
        ImportService[Excel Parsing worker]
    end
    Gateway --> AuthService
    Gateway --> AssetService
    Gateway --> ImportService
    AuthService -->|Sessions| Redis[(Redis Shared Cache)]
    AssetService -->|Read/Write| Postgres[(PostgreSQL DB cluster)]
```

---

## Chapter 8: Implementation

This chapter details the codebase structure, middleware implementations, and route configurations of D-Sampada.

### 8.1 Custom Middleware Implementations

#### Middleware 1: `requireAuth`
Decodes incoming JWT session cookies.
```javascript
const requireAuth = async (req, res, next) => {
    const token = req.cookies.token;
    if (!token) return res.redirect('/login');
    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        const user = await get(
            `SELECT u.*, e.name as emp_name, e.id as emp_id, e.department as emp_department
             FROM users u LEFT JOIN employees e ON u.id = e.user_id
             WHERE u.id = ?`,
            [decoded.id]
        );
        if (!user) throw new Error('User not found');
        req.user = user;
        req.employee = {
            id: user.emp_id || 'none',
            name: user.emp_name || user.username,
            department: user.emp_department || 'none'
        };
        res.locals.user = {
            id: user.id,
            username: user.username,
            role: user.role,
            employee: req.employee
        };
        res.locals.navStats = await getNavStats(user, req.employee);
        res.locals.schemaWarnings = getSchemaWarnings();
        next();
    } catch (e) {
        res.clearCookie('token');
        res.redirect('/login');
    }
};
```

#### Middleware 2: `requireAdmin`
Restricts access to Admin or Super Admin accounts:
```javascript
const requireAdmin = (req, res, next) => {
    if (req.user && (req.user.role === 'admin' || req.user.role === 'super_admin')) {
        next();
    } else {
        res.status(403).send('Forbidden: Admin access required');
    }
};
```

#### Middleware 3: `requireSuperAdmin`
Restricts critical system tools (e.g., asset decommissioning) to Super Admins:
```javascript
const requireSuperAdmin = (req, res, next) => {
    if (req.user && req.user.role === 'super_admin') {
        next();
    } else {
        res.status(403).send('Forbidden: Super Admin access required');
    }
};
```

#### Middleware 4: `requireRole`
Ensures the user has an allowed role:
```javascript
const requireRole = (roles) => {
    return (req, res, next) => {
        if (req.user && roles.includes(req.user.role)) {
            next();
        } else {
            res.status(403).send(`Forbidden: Required role: ${roles.join(' or ')}`);
        }
    };
};
```

---

### 8.2 Route-by-Route Endpoint Inventory

The application implements exactly **85 distinct routes**. 

| HTTP Method | URL Endpoint | Auth Required | Core Database Actions | Rendered View / JSON Output |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/` | Guest / Auth | Verify JWT token signature | Redirects role (Employee ➔ `/portal`, others ➔ `/dashboard`, guest ➔ `/login`) |
| `GET` | `/login` | Guest | — | Renders `index.html` (Login interface) |
| `POST`| `/login` | Guest (`loginLimiter`) | Select from `users` + `employees` | Signs JWT token cookie, upgrades old password hashes. Timing protected. |
| `GET` | `/logout` | Guest | — | Clears the session cookie, redirects to `/login` |
| `GET` | `/api/events` | `requireAuth` | Registers connection listener | Starts Server-Sent Events (SSE) change broadcast connection |
| `GET` | `/api/nav-stats` | `requireAuth` | Count tasks, notifications, warranties | Returns JSON counters for UI navigation badges |
| `GET` | `/api/health` | Guest | — | Returns `{ status: "OK" }` for container orchestrator health checks |
| `GET` | `/portal` | `requireAuth` | Select assets, requests, tasks for employee | Renders `employee-dashboard.html` |
| `POST`| `/portal/request-service` | Employee role | Insert into `requests` & `notifications` | Returns JSON status payload |
| `POST`| `/portal/submit-form` | Employee role | Insert into `requests` & `notifications` | Returns JSON validation payload |
| `GET` | `/portal/services/admin-privilege` | Employee role | — | Renders service request form |
| `GET` | `/portal/services/printer-connection` | Employee role | — | Renders service request form |
| `GET` | `/portal/services/internet-connection` | Employee role | — | Renders service request form |
| `GET` | `/portal/services/lan-domain-user` | Employee role | — | Renders service request form |
| `GET` | `/portal/services/new-lan-connection` | Employee role | — | Renders service request form |
| `GET` | `/portal/services/share-folder-access` | Employee role | — | Renders service request form |
| `GET` | `/portal/services/drona-password-reset` | Employee role | — | Renders service request form |
| `GET` | `/portal/services/usb-cd-dvd-access` | Employee role | — | Renders service request form |
| `GET` | `/portal/services/change-pc-room-building` | Employee role | — | Renders service request form |
| `GET` | `/portal/services/cog-user-account-creation` | Employee role | — | Renders service request form |
| `GET` | `/dashboard` | `requireAuth` | Count system metrics | Renders `dashboard.html` |
| `GET` | `/employee/assets` | Employee role | Select assets owned by current employee | Renders `employee-dashboard.html` |
| `GET` | `/admin/assets` | Admin role | Select assets with owner information | Renders `inventory.html` |
| `GET` | `/superadmin/assets` | Super Admin | Select assets with extended audit details | Renders `inventory.html` |
| `GET` | `/warranty-lists` | Admin / Super Admin | Select active and expiring asset warranties | Renders `inventory.html` |
| `GET` | `/api/warranty-status` | Admin / Super Admin | Aggregates active / expiring asset counts | Returns JSON metrics for dashboard charts |
| `GET` | `/api/dashboard-stats` | Admin / Super Admin | Select assets grouped by status and category | Returns JSON data for UI chart plots |
| `GET` | `/inventory` | `requireAuth` | Select assets with search and page filters | Renders `inventory.html` |
| `GET` | `/inventory/export` | `requireAuth` | Select all active assets in database | Streams generated `.xlsx` workbook |
| `GET` | `/assets/import-template` | `requireAuth` | — | Downloads empty Excel workbook layout |
| `POST`| `/assets/import` | `requireAuth` | Bulk checks, inserts into staged `assets` | Uploads sheet, staging records as 'pending' |
| `GET` | `/pending-imports` | `requireAdmin` | Select assets where status = 'pending' | Renders `pending-imports.html` |
| `POST`| `/pending-imports/:id/approve` | `requireAdmin` | Update asset status to 'available' / 'assigned' | Redirects to `/pending-imports` |
| `POST`| `/pending-imports/:id/reject` | `requireAdmin` | Insert into `asset_archive`, delete from `assets` | Redirects to `/pending-imports` |
| `POST`| `/pending-imports/approve-all` | `requireAdmin` | Update all pending assets to 'available' | Redirects to `/pending-imports` |
| `POST`| `/pending-imports/reject-all` | `requireAdmin` | Archive and delete all pending records | Redirects to `/pending-imports` |
| `GET` | `/assets/new` | `requireAuth` | Select employees | Renders creation page (`assets-new.html`) |
| `POST`| `/assets` | `requireAuth` | Insert into `assets` & `asset_history` | Creates new asset manually, redirects to `/inventory` |
| `GET` | `/assets/:id` | `requireAuth` | Select asset, history logs, maintenance | Renders `asset-detail.html` |
| `GET` | `/assets/:id/edit` | `requireAuth` | Select asset details | Renders `assets-edit.html` |
| `POST`| `/assets/:id/edit` | `requireAuth` | Update `assets` table, insert history | Submits changes, redirects to `/assets/:id` |
| `POST`| `/assets/:id/unassign` | `requireAuth` | Update owner = NULL, status = 'available' | Returns asset to inventory |
| `POST`| `/api/assets/:id/archive` | `requireAuth` | Copy to `asset_archive`, delete from `assets` | Soft deletes asset with user justification |
| `POST`| `/api/assets/:id/lost-stolen` | `requireAuth` | Update status = 'lost/stolen', log event | Updates status, redirects to `/assets/:id` |
| `GET` | `/asset-assignment` | `requireAdmin` | Select available assets and active employees | Renders `asset-assignment.html` |
| `POST`| `/asset-assignment` | `requireAuth` | Update status = 'assigned', owner_id = ? | Assigns asset, redirects to `/inventory` |
| `GET` | `/employees/new` | `requireAdmin` | Select manager list | Renders `add-user.html` (Form) |
| `GET` | `/users/new` | `requireAdmin` | — | Renders user login creation page |
| `POST`| `/employees` | `requireAdmin` | Insert into `employees` | Creates employee entry, redirects to `/employees` |
| `GET` | `/employees/:id/edit` | `requireAdmin` | Select employee details | Renders `add-user.html` (Edit mode) |
| `POST`| `/employees/:id/edit` | `requireAdmin` | Update `employees` table | Submits changes, redirects to `/employees` |
| `GET` | `/employees` | `requireAdmin` | Select all active employees | Renders `employee-directory.html` |
| `GET` | `/employee-profile` | `requireAuth` | Select current logged-in employee metadata | Renders `employee-profile.html` |
| `GET` | `/maintenance` | `requireAuth` | Select active/resolved repair tickets | Renders `maintenance.html` |
| `POST`| `/maintenance` | `requireAuth` | Insert into `maintenance`, update status | Submits ticket, redirects to `/maintenance` |
| `POST`| `/maintenance/:id/status` | `requireAuth` | Update `maintenance` and `assets` status | Resolves repair, redirects to `/maintenance` |
| `POST`| `/requests` | `requireAuth` | Insert into `requests` | Submits asset request, redirects to `/requests` |
| `GET` | `/requests` | `requireAuth` | Select employee asset request history | Renders `requests.html` |
| `POST`| `/requests/:id/approve` | `requireAuth` | Create asset row, update request status | Approves request, redirects to `/approvals` |
| `POST`| `/requests/:id/reject` | `requireAuth` | Update request status = 'rejected' | Rejects request, redirects to `/approvals` |
| `GET` | `/transfers` | `requireAuth` | Select custody transfer requests | Renders `transfers.html` |
| `POST`| `/transfers` | `requireAuth` | Insert into `transfers` (status = 'pending') | Submits transfer request, redirects to `/transfers` |
| `POST`| `/transfers/:id/approve` | `requireAuth` | Update owner_id, set transfer = 'approved' | Completes custody transfer |
| `POST`| `/transfers/:id/reject` | `requireAuth` | Update transfer status = 'rejected' | Rejects custody transfer |
| `GET` | `/employee/my-assets` | `requireAuth` | Select assets owned by current employee | Returns JSON assets payload |
| `GET` | `/employee/asset-requests/status` | `requireAuth` | Select requests for employee | Returns JSON requests payload |
| `GET` | `/employee/transfer-requests/status` | `requireAuth` | Select transfers for employee | Returns JSON transfers payload |
| `GET` | `/transfer-request` | `requireAuth` | Select assets owned by current employee | Renders `transfers.html` for employees |
| `POST`| `/transfer-request` | `requireAuth` | Insert into `transfers` | Submits transfer request, redirects to `/transfers` |
| `GET` | `/notifications` | `requireAuth` | Select notifications for user | Renders `notifications.html` |
| `POST`| `/notifications/read-all` | `requireAuth` | Update notifications set is_read = 1 | Marks all notifications as read |
| `POST`| `/notifications/:id/read` | `requireAuth` | Update notification set is_read = 1 | Marks one notification as read |
| `GET` | `/reports` | `requireAdmin` | Aggregates category, department, location | Renders `reports.html` analytics |
| `GET` | `/archive` | `requireSuperAdmin` | Select all rows in `asset_archive` | Renders `archive.html` |
| `GET` | `/archive/export` | `requireSuperAdmin` | Select all rows in `asset_archive` | Streams archived assets to Excel workbook |
| `GET` | `/asset-detail` | `requireAuth` | — | Helper landing view |
| `GET` | `/requests/new` | `requireAuth` | — | Renders asset request page (`requests.html`) |
| `GET` | `/maintenance/new` | `requireAuth` | Select assets owned by employee | Renders `add-issue.html` |
| `GET` | `/tasks` | `requireAuth` | Select tasks for current user | Renders `tasks.html` (Kanban Board) |
| `GET` | `/approvals` | `requireAdmin` | Select pending requests & transfers | Renders `approvals.html` management panel |
| `GET` | `/profile` | `requireAuth` | Select user credentials metadata | Renders `profile.html` security panel |
| `POST`| `/profile` | `requireAuth` | Update `users` set password = ? | Updates password hash, redirects to `/profile` |
| `GET` | `/employees/import-template` | `requireAdmin` | — | Downloads employee template spreadsheet |
| `POST`| `/employees/import` | `requireAdmin` | Synchronize sheet users and profiles | Uploads employee spreadsheet for sync |
| `GET` | `/:page` | `requireAuth` | — | Dynamic catch-all view routing engine |

---

## Chapter 9: Results

This chapter details the validation of the system's security, stability, and performance.

### 9.1 Test Execution Results
The testing infrastructure utilizes a native Node.js test runner executing Playwright end-to-end (E2E) scripts and security assertion suites:
- **E2E Smoke Tests (`test/smoke.test.js`)**: Verifies login routing, self-service request approvals, Excel parsing validation, employee offboarding, and Server-Sent Event (SSE) broadcasts.
- **Security Assertions (`test/security.test.js`)**: Validates brute-force limits, timing-attack mitigations, and authorization guards.

#### Executed Command:
```bash
cmd /c npm run test
```

#### Test Suite Output:
```bash
> cognixasset@1.0.0 test
> node --test test/*.test.js

✔ T1: null/empty identifier guard returns 400 with validation message (2234.6515ms)
✔ T2+T3: enumeration - collision/wrong-pw/no-user all return identical 401 body (3093.7464ms)
✔ T4+T5: deactivated account - wrong-pw hides status correct-pw reveals it (1824.8621ms)
✔ T6: new employee sync - hashed temp pw in report never in logs must_change_password=1 (2687.9041ms)
✔ T7: existing user password survives resync unchanged (2151.9561ms)
✔ T8: omitted employee deactivated and assigned asset reclaimed (2637.77ms)
✔ T9: rehire in sheet does not auto-reactivate deactivated employee (1865.7191ms)
✔ T10: header validation checks presence of mandatory columns not exact set (2031.9799ms)
✔ fresh deployment supports secure login and authenticated inventory (3031.0082ms)
✔ rejected Excel imports are archived and removed from live inventory for corrected reupload (1920.3102ms)
✔ employee can successfully submit an asset request with justification (1535.3789ms)
✔ admin approving employee request creates specific asset with requested brand, model, and serial (2263.9313ms)
✔ request approval smart matching and duplicate serial error handling (2533.4236ms)
✔ excel import and approval flow preserves employee ownership and requests mapping (2713.9507ms)
✔ employee excel import and auto-assignment E2E flow (1868.4681ms)
✔ employee role routing restrictions (1701.4279ms)
✔ login role comes from users.role and not employee pis_pin metadata (1590.7268ms)
✔ login fails closed when multiple accounts match the same highest-priority identifier (1771.6741ms)
✔ admin excel import smart owner mapping validation (1819.2105ms)
✔ employee import preserves optional metadata and does not mutate users auth fields (1921.3514ms)
✔ employee maintenance ticket submission E2E flow (1577.7139ms)
✔ real-time SSE event emission check (2212.5324ms)
ℹ tests 22
ℹ suites 0
ℹ pass 22
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 34140.4191
```
All **22 test assertions** passed successfully, verifying database constraints, session authorization, and security boundary protections.

### 9.2 Performance Analysis
- **Write-Ahead Logging (WAL)**: Speeds up simultaneous database reads by writing modifications to a separate log file, preventing read operations from blocking.
- **In-Memory File Parsing**: Spreadsheet uploads are processed entirely in-memory using `xlsx`, avoiding temporary file writes and disk input/output bottlenecks.
- **Concurrency Locks**: Enforcing a 5000ms database busy timeout prevents database lock errors during concurrent write operations.

---

## Chapter 10: Conclusion & Future Roadmap

### 10.1 Engineering Assessment
- **Strengths**: 
  - Reliable offline-first design suitable for air-gapped secure networks.
  - Strict tracking with immutable historical audit logs.
  - Custom staging validation queue (`pending_imports`) preventing database corruption.
  - timing-attack mitigation via pre-computed Bcrypt checks.
- **Technical Debt**:
  - Routing and business logic are tightly coupled within a single monolithic file (`src/server.js`), which increases maintenance complexity.
  - SQLite limits write operations to a single thread, restricting horizontal scaling.

### 10.2 Phased Roadmap

#### Short-Term (1–3 Months)
- Refactor the monolithic structure by separating route handlers into dedicated controller modules.
- Implement structured logging (e.g., using Pino or Winston) to replace console-based outputs.
- Integrate validation schemas (e.g., Zod or Joi) for incoming request payloads.

#### Medium-Term (3–6 Months)
- Migrate from SQLite to PostgreSQL to support multi-client connection scaling.
- Implement Role-Based Access Control (RBAC) permissions.
- Integrate Redis to handle session caching.

#### Long-Term (6+ Months)
- Refactor the monolithic application into decentralized microservices.
- Replace server-rendered Nunjucks templates with a decoupled React or Vite client-side frontend.

---

## References

1. ** Fielding, R. et al.** (2014). *Hypertext Transfer Protocol (HTTP/1.1): Message Syntax and Routing*. IETF RFC 7230.
2. **Rescorla, E.** (2018). *The Transport Layer Security (TLS) Protocol Version 1.3*. IETF RFC 8446.
3. **Chodorow, K.** (2013). *MongoDB: The Definitive Guide*. O'Reilly Media. (Chapter on database index optimization models).
4. **SQLite Consortium**. (2026). *Write-Ahead Logging (WAL) Mode Specifications*. Available at: https://www.sqlite.org/wal.html.
5. **OWASP Foundation**. (2025). *Top 10 Web Application Security Risks*. Available at: https://owasp.org/www-project-top-ten/.

---

## Appendix

### A.1 Startup & Native Execution Instructions
To run the D-Sampada application natively on a Windows 11 host computer (without Docker):

1. **Verify Node.js Environment**:
   ```bash
   node -v
   npm -v
   ```
2. **Prepare Configuration**:
   Copy `.env.example` to `.env` and configure appropriate variables:
   ```bash
   Copy-Item .env.example .env
   ```
3. **Install Core Dependencies**:
   ```bash
   npm install --omit=dev
   ```
4. **Boot Development Server**:
   ```bash
   npm start
   ```
   This automatically verifies port 3000, runs database migrations, creates mock tables, and launches the web browser.
