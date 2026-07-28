/**
 * Database Module (db.js)
 * 
 * Handles SQLite connection setup, schema initialization, database migrations, 
 * Server-Sent Events (SSE) change notifications, and async-wrapped query execution.
 */

const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { v4: uuidv4 } = require('uuid');
const dbEvents = require('./events');

function formatDronaId(input) {
    if (!input || typeof input !== 'string') return null;
    let clean = input.trim().toLowerCase();
    if (clean.includes('@')) {
        clean = clean.split('@')[0];
    }
    clean = clean.replace(/\s+/g, '.').replace(/[^a-z0-9._-]/g, '');
    if (!clean) clean = 'user';
    return `${clean}@cabs.bandom`;
}

let schemaWarnings = [];

// Resolve database path (defaults to database.sqlite in the project root)
const dbPath = path.resolve(process.env.DB_PATH || path.join(__dirname, '../database.sqlite'));
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

// Initialize SQLite Connection
const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error("Error opening database " + err.message);
    }
});

/**
 * Initializes the database schema.
 * Defines tables, foreign keys, triggers, constraints, and handles on-the-fly migrations.
 * @returns {Promise<void>} Resolves when initialization is complete.
 */
function initDB() {
    schemaWarnings = [];
    return new Promise((resolve, reject) => {
        db.serialize(() => {
            // Enable foreign keys, busy timeout, and standard journal mode for cross-platform mount compatibility
            db.run('PRAGMA foreign_keys = ON;');
            db.run('PRAGMA journal_mode = DELETE;');
            db.run('PRAGMA busy_timeout = 5000;');

            // 1. Users Table (Handles logins and authorization roles)
            db.run(`CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT UNIQUE NOT NULL,
                password TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('super_admin', 'admin', 'employee')),
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )`);

            // 2. Employees Table (Represents the organizational staff hierarchy)
            db.run(`CREATE TABLE IF NOT EXISTS employees (
                id TEXT PRIMARY KEY,
                user_id TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                employee_no TEXT UNIQUE NOT NULL,
                drona_id TEXT UNIQUE NOT NULL,
                phone TEXT,
                department TEXT NOT NULL DEFAULT 'Administration',
                location TEXT NOT NULL DEFAULT 'Headquarters', 
                designation TEXT, 
                join_date TEXT, 
                manager_id TEXT,
                emergency_contact TEXT,
                address TEXT,
                status TEXT NOT NULL DEFAULT 'active',
                pis_pin TEXT,
                gov_id TEXT,
                title TEXT,
                gender TEXT,
                ext TEXT,
                dob DATE,
                group_number TEXT,
                division_number TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            )`);

            // 3. Assets Table (Tracks physical and virtual IT assets)
            db.run(`CREATE TABLE IF NOT EXISTS assets (
                id TEXT PRIMARY KEY,
                asset_tag TEXT UNIQUE NOT NULL,
                brand TEXT NOT NULL,
                model TEXT NOT NULL,
                serial_number TEXT UNIQUE NOT NULL,
                category TEXT NOT NULL,
                purchase_date DATE,
                warranty_date DATE,
                purchase_cost REAL,
                department TEXT,
                location TEXT,
                status TEXT NOT NULL DEFAULT 'available',
                current_owner_id TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (current_owner_id) REFERENCES employees (id) ON DELETE SET NULL
            )`);

            // 4. Asset Archive Table (Used for soft-deleting and auditing decommissioned assets)
            db.run(`CREATE TABLE IF NOT EXISTS asset_archive (
                id TEXT PRIMARY KEY,
                original_asset_id TEXT NOT NULL,
                asset_tag TEXT NOT NULL,
                brand TEXT NOT NULL,
                model TEXT NOT NULL,
                serial_number TEXT NOT NULL,
                category TEXT NOT NULL,
                purchase_date DATE,
                warranty_date DATE,
                purchase_cost REAL,
                department TEXT,
                location TEXT,
                status TEXT,
                archived_by TEXT NOT NULL,
                archived_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                reason TEXT,
                FOREIGN KEY (archived_by) REFERENCES users (id)
            )`);

            // 5. Asset History Table (Audit logs of ownership, status, and config changes)
            db.run(`CREATE TABLE IF NOT EXISTS asset_history (
                id TEXT PRIMARY KEY,
                asset_id TEXT NOT NULL,
                event_type TEXT NOT NULL,
                description TEXT NOT NULL,
                date DATETIME DEFAULT CURRENT_TIMESTAMP,
                created_by TEXT,
                FOREIGN KEY (asset_id) REFERENCES assets (id) ON DELETE CASCADE,
                FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
            )`);

            // 6. Transfers Table (Custody handover logs for asset reassignment)
            db.run(`CREATE TABLE IF NOT EXISTS transfers (
                id TEXT PRIMARY KEY,
                asset_id TEXT NOT NULL,
                from_employee_id TEXT,
                to_employee_id TEXT NOT NULL,
                requested_by TEXT NOT NULL,
                approved_by TEXT,
                status TEXT NOT NULL DEFAULT 'pending',
                request_date DATETIME DEFAULT CURRENT_TIMESTAMP,
                completion_date DATETIME,
                notes TEXT,
                transfer_type TEXT NOT NULL DEFAULT 'admin_initiated',
                FOREIGN KEY (asset_id) REFERENCES assets (id),
                FOREIGN KEY (from_employee_id) REFERENCES employees (id),
                FOREIGN KEY (to_employee_id) REFERENCES employees (id),
                FOREIGN KEY (requested_by) REFERENCES users (id),
                FOREIGN KEY (approved_by) REFERENCES users (id)
            )`);

            // 7. Maintenance Table (Records repair logs and issues)
            db.run(`CREATE TABLE IF NOT EXISTS maintenance (
                id TEXT PRIMARY KEY,
                asset_id TEXT NOT NULL,
                issue_description TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                reported_by TEXT NOT NULL,
                reported_date DATETIME DEFAULT CURRENT_TIMESTAMP,
                resolution_notes TEXT,
                resolved_date DATETIME,
                FOREIGN KEY (asset_id) REFERENCES assets (id),
                FOREIGN KEY (reported_by) REFERENCES users (id)
            )`);

            // 8. Requests Table (Self-service requests submitted by employees)
            db.run(`CREATE TABLE IF NOT EXISTS requests (
                id TEXT PRIMARY KEY,
                employee_id TEXT NOT NULL,
                request_type TEXT NOT NULL,
                category TEXT,
                justification TEXT,
                status TEXT NOT NULL DEFAULT 'pending',
                requested_date DATETIME DEFAULT CURRENT_TIMESTAMP,
                decision_date DATETIME,
                decided_by TEXT,
                FOREIGN KEY (employee_id) REFERENCES employees (id),
                FOREIGN KEY (decided_by) REFERENCES users (id)
            )`);

            // 9. Tasks Table (Operational task assignments)
            db.run(`CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT,
                assigned_to TEXT NOT NULL,
                assigned_by TEXT NOT NULL,
                priority TEXT NOT NULL,
                due_date DATE,
                status TEXT NOT NULL DEFAULT 'To Do',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (assigned_to) REFERENCES employees (id),
                FOREIGN KEY (assigned_by) REFERENCES users (id)
            )`);

            // 10. Approvals Table (Authorization workflow registry)
            db.run(`CREATE TABLE IF NOT EXISTS approvals (
                id TEXT PRIMARY KEY,
                request_id TEXT NOT NULL,
                request_type TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                decided_by TEXT,
                decided_date DATETIME,
                notes TEXT,
                FOREIGN KEY (decided_by) REFERENCES users (id)
            )`);

            // 11. Notifications Table (System notification logs for clients)
            db.run(`CREATE TABLE IF NOT EXISTS notifications (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                type TEXT NOT NULL DEFAULT 'info',
                is_read INTEGER DEFAULT 0,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            )`);

            // 12. Forms Table (Official Printable Forms)
            db.run(`CREATE TABLE IF NOT EXISTS forms (
                id TEXT PRIMARY KEY,
                filename TEXT NOT NULL,
                filepath TEXT NOT NULL,
                uploader_name TEXT NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )`);

            // 13. Policies Table (Security & IT Policies)
            db.run(`CREATE TABLE IF NOT EXISTS policies (
                id TEXT PRIMARY KEY,
                filename TEXT NOT NULL,
                filepath TEXT NOT NULL,
                uploader_name TEXT NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )`);

            // 12. Additional schema migrations and dynamic columns
            db.run(`SELECT 1`, (err) => {
                if (err) return reject(err);

                // Define dynamic/extended schema columns for asset custom attributes
                const newColumns = [
                    'sl_no TEXT',
                    'monitor_make TEXT',
                    'monitor_serial_no TEXT',
                    'asset_owner_pl_no TEXT',
                    'asset_usage_status TEXT',
                    'in_warranty_status TEXT',
                    'workstation_serial_no TEXT',
                    'host_name TEXT',
                    'group_name TEXT',
                    'division TEXT',
                    'user_name TEXT',
                    'designation TEXT',
                    'ip_address TEXT',
                    'mac_address TEXT',
                    'network_type TEXT',
                    'drona_domain TEXT',
                    'os_version TEXT',
                    'antivirus_status TEXT',
                    'usb_status TEXT',
                    'admin_privilege TEXT'
                ];

                // Auto-run schema migrations if additional columns are missing
                db.all("PRAGMA table_info(assets)", (err, rows) => {
                    if (err) return reject(err);
                    const existingColumns = rows.map(r => r.name);
                    const pendingMigrations = [];
                    
                    if (existingColumns.includes('system_serial_no') && !existingColumns.includes('workstation_serial_no')) {
                        pendingMigrations.push(`ALTER TABLE assets RENAME COLUMN system_serial_no TO workstation_serial_no`);
                        existingColumns.push('workstation_serial_no');
                    }
                    
                    newColumns.forEach(colDef => {
                        const colName = colDef.split(' ')[0];
                        if (!existingColumns.includes(colName)) {
                            pendingMigrations.push(`ALTER TABLE assets ADD COLUMN ${colDef}`);
                        }
                    });
                    if (!existingColumns.includes('hasWarranty')) {
                        pendingMigrations.push(`ALTER TABLE assets ADD COLUMN hasWarranty INTEGER DEFAULT 0`);
                    }
                    if (!existingColumns.includes('warrantyExpiryDate')) {
                        pendingMigrations.push(`ALTER TABLE assets ADD COLUMN warrantyExpiryDate DATE`);
                    }
                    if (!existingColumns.includes('source_type')) {
                        pendingMigrations.push(`ALTER TABLE assets ADD COLUMN source_type TEXT`);
                    }
                    if (!existingColumns.includes('source_user_id')) {
                        pendingMigrations.push(`ALTER TABLE assets ADD COLUMN source_user_id TEXT`);
                    }

                    db.all("PRAGMA table_info(asset_archive)", (err, rowsArchive) => {
                        if (err) return reject(err);
                        const existingArchiveCols = rowsArchive.map(r => r.name);
                        
                        if (existingArchiveCols.includes('system_serial_no') && !existingArchiveCols.includes('workstation_serial_no')) {
                            pendingMigrations.push(`ALTER TABLE asset_archive RENAME COLUMN system_serial_no TO workstation_serial_no`);
                            existingArchiveCols.push('workstation_serial_no');
                        }
                        
                        newColumns.forEach(colDef => {
                            const colName = colDef.split(' ')[0];
                            if (!existingArchiveCols.includes(colName)) {
                                pendingMigrations.push(`ALTER TABLE asset_archive ADD COLUMN ${colDef}`);
                            }
                        });
                        if (!existingArchiveCols.includes('hasWarranty')) {
                            pendingMigrations.push(`ALTER TABLE asset_archive ADD COLUMN hasWarranty INTEGER DEFAULT 0`);
                        }
                        if (!existingArchiveCols.includes('warrantyExpiryDate')) {
                            pendingMigrations.push(`ALTER TABLE asset_archive ADD COLUMN warrantyExpiryDate DATE`);
                        }
                        if (!existingArchiveCols.includes('source_type')) {
                            pendingMigrations.push(`ALTER TABLE asset_archive ADD COLUMN source_type TEXT`);
                        }
                        if (!existingArchiveCols.includes('source_user_id')) {
                            pendingMigrations.push(`ALTER TABLE asset_archive ADD COLUMN source_user_id TEXT`);
                        }
                        
                        const processEmployeesTable = (empRows) => {
                            const existingEmpCols = empRows.map(r => r.name);
                            if (!existingEmpCols.includes('emergency_contact')) {
                                pendingMigrations.push(`ALTER TABLE employees ADD COLUMN emergency_contact TEXT`);
                            }
                            if (!existingEmpCols.includes('address')) {
                                pendingMigrations.push(`ALTER TABLE employees ADD COLUMN address TEXT`);
                            }
                            const newEmpCols = [
                                'employee_no TEXT', 'drona_id TEXT', 'gov_id TEXT', 'pis_pin TEXT',
                                'group_number TEXT', 'division_number TEXT', 'title TEXT', 'gender TEXT',
                                'ext TEXT', 'dob DATE'
                            ];
                            newEmpCols.forEach(colDef => {
                                const colName = colDef.split(' ')[0];
                                if (!existingEmpCols.includes(colName)) {
                                    pendingMigrations.push(`ALTER TABLE employees ADD COLUMN ${colDef}`);
                                }
                            });
                        };

                        db.all("PRAGMA table_info(employees)", (err, empRows) => {
                            if (err) return reject(err);
                            const colNames = empRows.map(c => c.name);
                            const needsEmpMig = colNames.includes('email') || !colNames.includes('drona_id');

                            const checkPendingImports = () => {
                                db.all("PRAGMA table_info(pending_imports)", (pErr, pCols) => {
                                    if (pErr || !pCols) return proceedToUsers();
                                    const pNames = pCols.map(c => c.name);
                                    if (pNames.includes('owner_email') && !pNames.includes('owner_drona_id')) {
                                        db.run("ALTER TABLE pending_imports RENAME COLUMN owner_email TO owner_drona_id;", (renErr) => {
                                            if (renErr) return proceedToUsers();
                                            db.all("SELECT id, owner_drona_id FROM pending_imports", (selErr, pRows) => {
                                                if (selErr || !pRows || pRows.length === 0) return proceedToUsers();
                                                let pCompleted = 0;
                                                pRows.forEach(pRow => {
                                                    if (pRow.owner_drona_id) {
                                                        const formatted = formatDronaId(pRow.owner_drona_id);
                                                        db.run("UPDATE pending_imports SET owner_drona_id = ? WHERE id = ?", [formatted, pRow.id], () => {
                                                            pCompleted++;
                                                            if (pCompleted === pRows.length) proceedToUsers();
                                                        });
                                                    } else {
                                                        pCompleted++;
                                                        if (pCompleted === pRows.length) proceedToUsers();
                                                    }
                                                });
                                            });
                                        });
                                    } else {
                                        proceedToUsers();
                                    }
                                });
                            };

                            if (needsEmpMig) {
                                db.all("SELECT * FROM employees", (err, rows) => {
                                    if (err) return reject(err);
                                    db.serialize(() => {
                                        db.run("PRAGMA foreign_keys=OFF;");
                                        db.run("BEGIN TRANSACTION;");
                                        db.run(`CREATE TABLE employees_new (
                                            id TEXT PRIMARY KEY,
                                            user_id TEXT UNIQUE NOT NULL,
                                            name TEXT NOT NULL,
                                            employee_no TEXT UNIQUE NOT NULL,
                                            drona_id TEXT UNIQUE NOT NULL,
                                            phone TEXT,
                                            department TEXT NOT NULL DEFAULT 'Administration',
                                            location TEXT NOT NULL DEFAULT 'Headquarters',
                                            designation TEXT,
                                            join_date TEXT,
                                            manager_id TEXT,
                                            emergency_contact TEXT,
                                            address TEXT,
                                            status TEXT NOT NULL DEFAULT 'active',
                                            pis_pin TEXT,
                                            gov_id TEXT,
                                            title TEXT,
                                            gender TEXT,
                                            ext TEXT,
                                            dob DATE,
                                            group_number TEXT,
                                            division_number TEXT,
                                            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                                            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
                                        );`, (createErr) => {
                                            if (createErr) { db.run("ROLLBACK;"); return reject(createErr); }

                                            const usedDrona = new Set();
                                            const usedEmp = new Set();
                                            let completed = 0;

                                            const finalizeEmpMig = () => {
                                                db.run("DROP TABLE employees;", (dropErr) => {
                                                    if (dropErr) { db.run("ROLLBACK;"); return reject(dropErr); }
                                                    db.run("ALTER TABLE employees_new RENAME TO employees;", (renameErr) => {
                                                        if (renameErr) { db.run("ROLLBACK;"); return reject(renameErr); }
                                                        db.run("COMMIT;", (commitErr) => {
                                                            db.run("PRAGMA foreign_keys=ON;");
                                                            if (commitErr) return reject(commitErr);
                                                            checkPendingImports();
                                                        });
                                                    });
                                                });
                                            };

                                            if (rows.length === 0) return finalizeEmpMig();

                                            rows.forEach((row, idx) => {
                                                let rawHandle = colNames.includes('drona_id') && row.drona_id ? row.drona_id : 
                                                               (colNames.includes('email') && row.email ? row.email : row.name);
                                                let baseDrona = formatDronaId(rawHandle || ('user_' + idx));
                                                let finalDrona = baseDrona;
                                                let c = 1;
                                                while (usedDrona.has(finalDrona)) {
                                                    const h = baseDrona.split('@')[0];
                                                    finalDrona = `${h}_${c}@cabs.bandom`;
                                                    c++;
                                                }
                                                usedDrona.add(finalDrona);

                                                let baseEmp = colNames.includes('employee_no') && row.employee_no ? row.employee_no : ('EMP_MIG_' + (idx + 1));
                                                let finalEmp = baseEmp;
                                                c = 1;
                                                while (usedEmp.has(finalEmp)) {
                                                    finalEmp = `${baseEmp}_${c}`;
                                                    c++;
                                                }
                                                usedEmp.add(finalEmp);

                                                const processInsert = (validUserId) => {
                                                    db.run(`INSERT INTO employees_new (
                                                        id, user_id, name, employee_no, drona_id, phone, department, location, designation, join_date, manager_id, emergency_contact, address, status, pis_pin, gov_id, title, gender, ext, dob, group_number, division_number
                                                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
                                                        row.id, validUserId, row.name, finalEmp, finalDrona,
                                                        row.phone, row.department || 'Administration', row.location || 'Headquarters',
                                                        row.designation, row.join_date, row.manager_id, row.emergency_contact, row.address, row.status || 'active',
                                                        colNames.includes('pis_pin') ? row.pis_pin : null,
                                                        colNames.includes('gov_id') ? row.gov_id : null,
                                                        colNames.includes('title') ? row.title : null,
                                                        colNames.includes('gender') ? row.gender : null,
                                                        colNames.includes('ext') ? row.ext : null,
                                                        colNames.includes('dob') ? row.dob : null,
                                                        colNames.includes('group_number') ? row.group_number : null,
                                                        colNames.includes('division_number') ? row.division_number : null
                                                    ], (insErr) => {
                                                        if (insErr) { db.run("ROLLBACK;"); return reject(insErr); }
                                                        completed++;
                                                        if (completed === rows.length) finalizeEmpMig();
                                                    });
                                                };

                                                if (!row.user_id) {
                                                    const newUid = uuidv4();
                                                    const randomSecret = crypto.randomBytes(32).toString('hex');
                                                    const secureHash = bcrypt.hashSync(randomSecret, 10);
                                                    db.run(`INSERT INTO users (id, username, password, role, must_change_password) VALUES (?, ?, ?, 'employee', 1)`, 
                                                        [newUid, finalDrona, secureHash], (uErr) => {
                                                            if (uErr) { db.run("ROLLBACK;"); return reject(uErr); }
                                                            processInsert(newUid);
                                                        });
                                                } else {
                                                    processInsert(row.user_id);
                                                }
                                            });
                                        });
                                    });
                                });
                            } else {
                                checkPendingImports();
                            }
                        });

                        const proceedToUsers = () => {
                            db.all("PRAGMA table_info(users)", (err, userRows) => {
                                if (err) return reject(err);
                                const existingUserCols = userRows.map(r => r.name);
                                if (!existingUserCols.includes('must_change_password')) {
                                    pendingMigrations.push(`ALTER TABLE users ADD COLUMN must_change_password INTEGER DEFAULT 0`);
                                }
                                
                                db.all("PRAGMA table_info(transfers)", (err, tRows) => {
                                    if (err) return reject(err);
                                    const existingTCols = tRows.map(r => r.name);
                                    if (!existingTCols.includes('transfer_type')) {
                                        pendingMigrations.push(`ALTER TABLE transfers ADD COLUMN transfer_type TEXT NOT NULL DEFAULT 'admin_initiated'`);
                                    }
                                    db.all("PRAGMA table_info(requests)", (err, requestRows) => {
                                        if (err) return reject(err);
                                        const existingRequestCols = requestRows.map(r => r.name);
                                        if (!existingRequestCols.includes('fulfilled_asset_id')) {
                                            pendingMigrations.push(`ALTER TABLE requests ADD COLUMN fulfilled_asset_id TEXT`);
                                        }
                                        
                                        pendingMigrations.push(`UPDATE assets SET category = 'Workstation' WHERE category = 'System'`);
                                        pendingMigrations.push(`UPDATE asset_archive SET category = 'Workstation' WHERE category = 'System'`);
                                        pendingMigrations.push(`UPDATE requests SET category = 'Workstation' WHERE category = 'System'`);
                                        
                                        const runMigrations = () => {
                                            if (pendingMigrations.length === 0) return Promise.resolve();
                                            return new Promise((res, rej) => {
                                                db.exec(pendingMigrations.join(';'), (migrationErr) => {
                                                    if (migrationErr) rej(migrationErr);
                                                    else res();
                                                });
                                            });
                                        };
                                        
                                        runMigrations().then(() => {
                                            // Conditional Index Creation for employees
                                             const checkAndCreateIndex = (colName, indexName) => {
                                                 return new Promise((res, rej) => {
                                                     db.all(`PRAGMA table_info(employees)`, (pErr, cols) => {
                                                         if (pErr) return rej(pErr);
                                                         const hasCol = cols && cols.some(c => c.name === colName);
                                                         if (!hasCol) return res();
                                                         db.all(`SELECT ${colName}, COUNT(*) as c FROM employees WHERE ${colName} IS NOT NULL GROUP BY ${colName} HAVING c > 1`, (err, rows) => {
                                                             if (err) return rej(err);
                                                             if (rows && rows.length > 0) {
                                                                 schemaWarnings.push(`Duplicate values found in employees.${colName}. Skipping unique index creation.`);
                                                                 res();
                                                             } else {
                                                                 db.run(`CREATE UNIQUE INDEX IF NOT EXISTS ${indexName} ON employees(${colName}) WHERE ${colName} IS NOT NULL`, (err) => {
                                                                     if (err) rej(err);
                                                                     else res();
                                                                 });
                                                             }
                                                         });
                                                     });
                                                 });
                                             };

                                             const createFkIndex = (sql) => {
                                                 return new Promise((res, rej) => {
                                                     db.run(sql, (err) => {
                                                         if (err) rej(err);
                                                         else res();
                                                     });
                                                 });
                                             };
                                             
                                              Promise.all([
                                                  checkAndCreateIndex('employee_no', 'idx_employees_employee_no'),
                                                  checkAndCreateIndex('drona_id', 'idx_employees_drona_id'),
                                                  checkAndCreateIndex('gov_id', 'idx_employees_gov_id'),
                                                  createFkIndex('CREATE INDEX IF NOT EXISTS idx_assets_owner ON assets(current_owner_id)'),
                                                  createFkIndex('CREATE INDEX IF NOT EXISTS idx_history_asset ON asset_history(asset_id)'),
                                                  createFkIndex('CREATE INDEX IF NOT EXISTS idx_requests_employee ON requests(employee_id)'),
                                                  createFkIndex('CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id)'),
                                                  createFkIndex('CREATE INDEX IF NOT EXISTS idx_tasks_assigned ON tasks(assigned_to)')
                                              ]).then(() => {
                                                  db.all("SELECT count(*) as count FROM forms", (formErr, formRows) => {
                                                      if (formErr || (formRows && formRows[0].count === 0)) {
                                                          console.log("Seeding initial printable forms...");
                                                          const { v4: uuidv4 } = require('uuid');
                                                          const initialForms = [
                                                              ['admin-privilege-form.pdf', 'Form 01: Administrator Privilege', '/static/pdf/admin-privilege-form.pdf', 'System'],
                                                              ['printer-connection.pdf', 'Form 02: Printer Connection', '/static/pdf/printer-connection.pdf', 'System'],
                                                              ['internet-connection.pdf', 'Form 03: New Internet Connection', '/static/pdf/internet-connection.pdf', 'System'],
                                                              ['new-lan-connection.pdf', 'Form 04: New LAN Connection', '/static/pdf/new-lan-connection.pdf', 'System'],
                                                              ['lan-domain-user.pdf', 'Form 05: LAN Domain User', '/static/pdf/lan-domain-user.pdf', 'System'],
                                                              ['share-folder-access.pdf', 'Form 06: Share Folder Access', '/static/pdf/share-folder-access.pdf', 'System'],
                                                              ['drona-password-reset.pdf', 'Form 08: DRONA Password Reset', '/static/pdf/drona-password-reset.pdf', 'System'],
                                                              ['change-pc-room-building.pdf', 'Form 09: Change of PC/Room/Building', '/static/pdf/change-pc-room-building.pdf', 'System'],
                                                              ['cog-user-account-creation.pdf', 'Form COG-3: COG User-Account Creation', '/static/pdf/cog-user-account-creation.pdf', 'System']
                                                          ];
                                                          db.serialize(() => {
                                                              initialForms.forEach(([dbFile, dbName, dbPath, uploader]) => {
                                                                  db.run(
                                                                      `INSERT OR IGNORE INTO forms (id, filename, filepath, uploader_name, created_at) VALUES (?, ?, ?, ?, '2026-07-26 12:00:00')`,
                                                                      [uuidv4(), dbName, dbPath, uploader]
                                                                  );
                                                              });
                                                              resolve();
                                                          });
                                                      } else {
                                                          resolve();
                                                      }
                                                  });
                                              }).catch(reject);
                                        }).catch(reject);
                                    });
                                });
                            });
                        };
                    });
                });
            });
        });
    });
}

/**
 * Triggers Server-Sent Events (SSE) to connected clients when mutating operations execute.
 * @param {string} sql - The raw SQL statement executed.
 */
function notify(sql) {
    if (!sql) return;
    const uc = sql.trim().toUpperCase();
    if (uc.startsWith('INSERT') || uc.startsWith('UPDATE') || uc.startsWith('DELETE')) {
        dbEvents.emit('db_changed');
    }
}

/**
 * Asynchronously returns all matching database rows.
 * @param {string} sql - SQL query template.
 * @param {Array} params - Query arguments.
 * @returns {Promise<Array>} List of row results.
 */
const query = (sql, params = []) => {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
};

/**
 * Asynchronously executes a SQL statement (INSERT, UPDATE, DELETE).
 * @param {string} sql - SQL statement.
 * @param {Array} params - Statement arguments.
 * @returns {Promise<Object>} Execution metadata (e.g. this.changes, this.lastID).
 */
const run = (sql, params = []) => {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function(err) {
            if (err) reject(err);
            else {
                resolve(this);
                notify(sql);
            }
        });
    });
};

/**
 * Asynchronously queries a single row.
 * @param {string} sql - SQL query template.
 * @param {Array} params - Query arguments.
 * @returns {Promise<Object|undefined>} Row object or undefined.
 */
const get = (sql, params = []) => {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) reject(err);
            else resolve(row);
        });
    });
};

/**
 * Asynchronously runs a set of operations wrapped inside a safe SQLite Transaction.
 * Automatically handles BEGIN, COMMIT, and ROLLBACK.
 * @param {function} work - Callback accepting db query functions.
 * @returns {Promise<any>} Result of the work callback.
 */
function transaction(work) {
    return new Promise((resolve, reject) => {
        const txRun = (sql, params = []) => new Promise((res, rej) => {
            db.run(sql, params, function(err) { 
                if (err) rej(err); 
                else {
                    res(this); 
                    notify(sql);
                }
            });
        });
        const txGet = (sql, params = []) => new Promise((res, rej) => {
            db.get(sql, params, (err, row) => { if (err) rej(err); else res(row); });
        });
        const txQuery = (sql, params = []) => new Promise((res, rej) => {
            db.all(sql, params, (err, rows) => { if (err) rej(err); else res(rows); });
        });

        db.serialize(async () => {
            try {
                await txRun('PRAGMA foreign_keys = ON');
                await txRun('BEGIN IMMEDIATE');
                try {
                    const result = await work({ run: txRun, get: txGet, query: txQuery });
                    await txRun('COMMIT');
                    resolve(result);
                } catch (err) {
                    try { await txRun('ROLLBACK'); } catch {}
                    reject(err);
                }
            } catch (err) {
                reject(err);
            }
        });
    });
}

module.exports = {
    db,
    initDB,
    query,
    run,
    get,
    transaction,
    formatDronaId,
    getSchemaWarnings: () => schemaWarnings
};
