require('dotenv').config();

// Ensure a default Node environment if not set
if (!process.env.NODE_ENV) {
    process.env.NODE_ENV = 'development';
}

const express = require('express');
const nunjucks = require('nunjucks');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { db, initDB, query, get, run, transaction, schemaWarnings } = require('./db');
const dbEvents = require('./events');
const multer = require('multer');
const xlsx = require('xlsx');
const rateLimit = require('express-rate-limit');

// File upload configuration using Multer in memory
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 } // 5MB limit
});
const app = express();
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';

// Setup JWT secret
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
    if (process.env.NODE_ENV === 'test') {
        JWT_SECRET = 'development-only-change-me';
    } else if (process.env.NODE_ENV === 'development') {
        console.warn('WARNING: Running with a hardcoded insecure JWT_SECRET in development mode. Set JWT_SECRET in environment to suppress this warning.');
        JWT_SECRET = 'development-only-change-me';
    }
}

if (!JWT_SECRET || (process.env.NODE_ENV === 'production' && JWT_SECRET.length < 32)) {
    throw new Error('JWT_SECRET must contain at least 32 characters when NODE_ENV=production, or be set in other environments (except NODE_ENV=test/development)');
}

if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.disable('x-powered-by'); // Security hardening: disable Express banner header

// Rate limiter specifically for authentication endpoints to prevent brute-force attacks
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes window
    max: 15,
require('dotenv').config();

// Ensure a default Node environment if not set
if (!process.env.NODE_ENV) {
    process.env.NODE_ENV = 'development';
}

const express = require('express');
const nunjucks = require('nunjucks');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { db, initDB, query, get, run, transaction, schemaWarnings } = require('./db');
const dbEvents = require('./events');
const multer = require('multer');
const xlsx = require('xlsx');
const rateLimit = require('express-rate-limit');

// File upload configuration using Multer in memory
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 } // 5MB limit
});
const app = express();
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';

// Setup JWT secret
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
    if (process.env.NODE_ENV === 'test') {
        JWT_SECRET = 'development-only-change-me';
    } else if (process.env.NODE_ENV === 'development') {
        console.warn('WARNING: Running with a hardcoded insecure JWT_SECRET in development mode. Set JWT_SECRET in environment to suppress this warning.');
        JWT_SECRET = 'development-only-change-me';
    }
}

if (!JWT_SECRET || (process.env.NODE_ENV === 'production' && JWT_SECRET.length < 32)) {
    throw new Error('JWT_SECRET must contain at least 32 characters when NODE_ENV=production, or be set in other environments (except NODE_ENV=test/development)');
}

if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.disable('x-powered-by'); // Security hardening: disable Express banner header

// Rate limiter specifically for authentication endpoints to prevent brute-force attacks
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes window
    max: 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many login attempts. Please try again in 15 minutes.' },
    skipSuccessfulRequests: true
});

// Load standard global Express middlewares
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use('/static', express.static(path.join(__dirname, '../static')));

// Expose DB schema warnings to templates
app.use((req, res, next) => {
    res.locals.schemaWarnings = schemaWarnings;
    next();
});

// Set standard HTTP security headers (CSP, Frame Options, nosniff, HSTS)
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (COOKIE_SECURE) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
});

// Basic CSRF mitigation by verifying request origins on state-modifying requests
app.use((req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (!origin) return next();
    try {
        if (new URL(origin).host !== req.get('host')) return res.status(403).send('Cross-origin request rejected');
    } catch {
        return res.status(403).send('Invalid request origin');
    }
    next();
});

// Configure Nunjucks Server-Side HTML Templating
app.set('views', path.join(__dirname, '../templates'));
const njEnv = nunjucks.configure(path.join(__dirname, '../templates'), {
    autoescape: true,
    express: app,
    watch: false,
    noCache: true
});

/**
 * Standard utility to render error pages with customized HTTP status code.
 * @param {Response} res - Express Response object.
 * @param {number} statusCode - HTTP status code.
 * @param {string} title - Error title.
 * @param {string} message - Specific error description.
 */
const renderError = (res, statusCode, title, message) => {
    res.status(statusCode).render('error.html', {
        statusCode,
        title,
        message
    });
};

// Custom Nunjucks filter: formats Date strings to standard YYYY-MM-DD
njEnv.addFilter('datestr', (val) => {
    if (!val) return '—';
    return String(val).substring(0, 10);
});

// Custom Nunjucks filter: formats Datetime strings to a readable format
njEnv.addFilter('datetimefmt', (val) => {
    if (!val) return '—';
    if (val instanceof Date) {
        return val.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' }) + ', ' + val.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    }
    const s = String(val);
    const d = new Date(s + (s.endsWith('Z') || s.includes('+') ? '' : 'Z'));
    if (isNaN(d.getTime())) return s.substring(0, 10);
    return d.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' }) + ', ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
});

// Custom Nunjucks filter: shortens full UUIDs to an 8-character uppercase string
njEnv.addFilter('shortid', (val) => {
    if (!val) return '—';
    return String(val).replace(/-/g, '').substring(0, 8).toUpperCase();
});

// Standard SQL expressions and helpers for calculating and verifying asset warranties
const WARRANTY_DATE_EXPR = `COALESCE(a.warrantyExpiryDate, a.warranty_date)`;
const WARRANTY_ENABLED_EXPR = `(COALESCE(a.hasWarranty, 0) = 1 OR LOWER(COALESCE(a.in_warranty_status, '')) = 'yes' OR ${WARRANTY_DATE_EXPR} IS NOT NULL)`;

/**
 * Normalizes user input values for warranty flags and dates.
 * @returns {Object} Object containing numerical flag hasWarrantyValue and Date string/null.
 */
function normalizeWarrantyFields({ hasWarranty, warrantyExpiryDate, warranty_date, in_warranty_status }) {
    const normalizedFlag = hasWarranty === '1'
        || hasWarranty === 1
        || String(in_warranty_status || '').trim().toLowerCase() === 'yes';
    const normalizedDate = normalizedFlag ? (warrantyExpiryDate || warranty_date || null) : null;

    return {
        hasWarrantyValue: normalizedFlag ? 1 : 0,
        warrantyExpiryValue: normalizedDate
    };
}

// SQL insert query template for saving soft-deleted assets into the archive
const ASSET_ARCHIVE_INSERT_SQL = `
    INSERT INTO asset_archive (id, original_asset_id, asset_tag, brand, model, serial_number, category, purchase_date, warranty_date, purchase_cost, department, location, status, archived_by, reason,
    sl_no, monitor_make, monitor_serial_no, asset_owner_pl_no, asset_usage_status, in_warranty_status,
    system_serial_no, host_name, group_name, division, user_name, designation, ip_address, mac_address,
    network_type, drona_domain, os_version, antivirus_status, usb_status, admin_privilege, hasWarranty, warrantyExpiryDate, source_type, source_user_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, ?,?,?,?,?,?, ?,?,?,?,?,?,?,?, ?,?,?,?,?,?, ?,?,?,?)
`;

/**
 * Generates an structured array of asset data parameters for insertion into asset_archive table.
 */
function buildAssetArchiveValues(asset, archivedBy, reason, archivedStatus = 'rejected') {
    return [
        uuidv4(), asset.id, asset.asset_tag, asset.brand, asset.model, asset.serial_number,
        asset.category, asset.purchase_date, asset.warranty_date, asset.purchase_cost,
        asset.department, asset.location, archivedStatus, archivedBy, reason,
        asset.sl_no, asset.monitor_make, asset.monitor_serial_no, asset.asset_owner_pl_no, asset.asset_usage_status, asset.in_warranty_status,
        asset.system_serial_no, asset.host_name, asset.group_name, asset.division, asset.user_name, asset.designation, asset.ip_address, asset.mac_address,
        asset.network_type, asset.drona_domain, asset.os_version, asset.antivirus_status, asset.usb_status, asset.admin_privilege,
        asset.hasWarranty || 0, asset.warrantyExpiryDate || null, asset.source_type || null, asset.source_user_id || null
    ];
}

/**
 * Parses pipe-delimited request justifications into structured details object.
 */
function parseRequestJustification(justification) {
    const details = {};
    if (!justification) return details;
    const parts = justification.split(' | ');
    parts.forEach(part => {
        const colonIdx = part.indexOf(': ');
        if (colonIdx !== -1) {
            const key = part.substring(0, colonIdx).trim().toLowerCase();
            const val = part.substring(colonIdx + 2).trim();
            details[key] = val === 'N/A' ? null : val;
        }
    });
    return details;
}

/**
 * Retrieves all assets assigned to a specific employee.
 * @param {string} employeeId - UUID of the employee.
 * @returns {Promise<Array>} List of assets with computed name string.
 */
async function getEmployeeAssets(employeeId) {
    const assets = await query(`
        SELECT a.id, a.asset_tag, a.brand, a.model, a.status, a.created_at as assigned_date,
               a.category, a.department, a.location, a.asset_usage_status, a.in_warranty_status,
               a.asset_owner_pl_no, a.monitor_make
        FROM assets a
        WHERE a.current_owner_id = ?
          AND a.status NOT IN ('pending', 'rejected')
        ORDER BY a.created_at DESC, a.asset_tag DESC
    `, [employeeId]);

    return assets.map(asset => ({
        ...asset,
        name: `${asset.brand} ${asset.model}`
    }));
}

/**
 * Calculates current navigation bar statistics (asset counts, pending tasks/requests, expiring warranties).
 * Adjusts count scopes depending on whether the user is an employee or an administrator.
 */
async function getNavStats(user, employee) {
    if (user.role === 'employee') {
        const employeeId = employee && employee.id ? employee.id : 'none';
        return {
            total_assets: (await get(`SELECT count(*) as c FROM assets WHERE current_owner_id = ? AND status NOT IN ('pending', 'rejected')`, [employeeId])).c,
            assigned: (await get(`SELECT count(*) as c FROM assets WHERE current_owner_id = ? AND status='assigned'`, [employeeId])).c,
            available: 0,
            maintenance: (await get(`SELECT count(*) as c FROM assets WHERE current_owner_id = ? AND status='maintenance'`, [employeeId])).c,
            pending_requests: (await get(`SELECT count(*) as c FROM requests WHERE employee_id = ? AND status='pending'`, [employeeId])).c,
            warranty_expiring: (await get(
                `SELECT count(*) as c
                 FROM assets a
                 WHERE a.current_owner_id = ?
                   AND ${WARRANTY_ENABLED_EXPR}
                   AND a.status NOT IN ('pending', 'rejected')
                   AND CAST(julianday(${WARRANTY_DATE_EXPR}) - julianday('now') AS INTEGER) BETWEEN 0 AND 30`,
                [employeeId]
            )).c
        };
    }

    return {
        total_assets: (await get(`SELECT count(*) as c FROM assets WHERE status NOT IN ('pending', 'rejected')`)).c,
        assigned: (await get(`SELECT count(*) as c FROM assets WHERE status='assigned'`)).c,
        available: (await get(`SELECT count(*) as c FROM assets WHERE status='available'`)).c,
        maintenance: (await get(`SELECT count(*) as c FROM assets WHERE status='maintenance'`)).c,
        pending_requests: (await get(`SELECT count(*) as c FROM requests WHERE status='pending'`)).c,
        warranty_expiring: (await get(
            `SELECT count(*) as c
             FROM assets a
             WHERE ${WARRANTY_ENABLED_EXPR}
               AND a.status NOT IN ('pending', 'rejected')
               AND CAST(julianday(${WARRANTY_DATE_EXPR}) - julianday('now') AS INTEGER) BETWEEN 0 AND 30`
        )).c
    };
}

// ============================================================
// Auth Middlewares
// ============================================================

/**
 * Authentication Middleware.
 * Decodes client-provided JWT cookies and maps the user/employee details to request context.
 */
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
        next();
    } catch (e) {
        res.clearCookie('token');
        res.redirect('/login');
    }
};

/**
 * Admin authorization filter.
 * Blocks non-admin requests from reaching administrative endpoints.
 */
const requireAdmin = (req, res, next) => {
    if (req.user && (req.user.role === 'admin' || req.user.role === 'super_admin')) {
        next();
    } else {
        res.status(403).send('Forbidden: Admin access required');
    }
};

/**
 * Super Admin authorization filter.
 * RESTRICTS critical system capabilities (e.g. database tools, user promotions) to Super Admins.
 */
const requireSuperAdmin = (req, res, next) => {
    if (req.user && req.user.role === 'super_admin') {
        next();
    } else {
        res.status(403).send('Forbidden: Super Admin access required');
    }
};

/**
 * Flexible role-based routing guard middleware.
 * @param {Array<string>} roles - List of allowed roles.
 */
const requireRole = (roles) => {
    return (req, res, next) => {
        if (req.user && roles.includes(req.user.role)) {
            next();
        } else {
            res.status(403).send(`Forbidden: Required role: ${roles.join(' or ')}`);
        }
    };
};

// ============================================================
// Auth Routes
// ============================================================

/**
 * GET /
 * Renders the landing page if not authenticated, or redirects based on user role.
 */
app.get('/', (req, res) => {
    const token = req.cookies.token;
    if (token) {
        try {
            const decoded = jwt.verify(token, JWT_SECRET);
            if (decoded.role === 'employee') {
                return res.redirect('/portal');
            }
            return res.redirect('/dashboard');
        } catch (err) {
            // invalid token, fall through to render landing page
        }
    }
    res.redirect('/login');
});
    );
    const employees = rows.map((employee) => ({
        ...employee,
        initials: String(employee.name || '?')
            .trim()
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map((part) => part[0])
            .join('')
            .toUpperCase() || '?'
    }));
    res.render('employee-directory.html', { employees, req });
});

app.get('/employee-profile', requireAuth, async (req, res) => {
    const id = req.query.id;
    if (!id) return res.redirect('/employees');
    if (req.user.role === 'employee' && id !== req.employee.id) return res.status(403).send('Forbidden');
    const employee = await get(`SELECT * FROM employees WHERE id = ?`, [id]);
    if (!employee) return res.status(404).send('Employee not found');
    const assigned_assets = await query(
        `SELECT * FROM assets WHERE current_owner_id = ? AND status NOT IN ('pending', 'rejected') ORDER BY created_at DESC`, [id]
    );
    const emp_requests = await query(
        `SELECT * FROM requests WHERE employee_id = ? ORDER BY requested_date DESC LIMIT 10`, [id]
    );
    const recent_history = await query(
        `SELECT h.*, a.asset_tag, a.brand, a.model FROM asset_history h
         JOIN assets a ON h.asset_id = a.id
         WHERE a.current_owner_id = ? ORDER BY h.date DESC LIMIT 10`, [id]
    );
    res.render('employee-profile.html', { employee, assigned_assets, emp_requests, recent_history });
});

// ============================================================
// Maintenance
// ============================================================
app.get('/maintenance', requireAuth, async (req, res) => {
    const { status: statusFilter } = req.query;
    let sql = `
        SELECT m.*, a.asset_tag, a.brand, a.model, a.id as asset_db_id, e.name as reported_by_name
        FROM maintenance m
        JOIN assets a ON m.asset_id = a.id
        LEFT JOIN users u ON m.reported_by = u.id
        LEFT JOIN employees e ON u.id = e.user_id
    `;
    const params = [];
    if (req.user.role === 'employee') {
        sql += ` WHERE m.reported_by = ?`;
        params.push(req.user.id);
        if (statusFilter) { sql += ` AND m.status = ?`; params.push(statusFilter); }
    } else {
        if (statusFilter) { sql += ` WHERE m.status = ?`; params.push(statusFilter); }
    }
    sql += ` ORDER BY m.reported_date DESC`;

    const maintenance = await query(sql, params);
    const all_assets = req.user.role === 'employee'
        ? await query(`SELECT id, asset_tag, brand, model FROM assets WHERE current_owner_id = ? ORDER BY asset_tag`, [req.employee.id || 'none'])
        : await query(`SELECT id, asset_tag, brand, model FROM assets ORDER BY asset_tag`);
    res.render('maintenance.html', { maintenance, all_assets, statusFilter: statusFilter || '', selected_asset_id: req.query.asset_id });
});

app.post('/maintenance', requireAuth, async (req, res) => {
    const { asset_id, issue_description, status } = req.body;
    try {
        const ticketStatus = status || 'pending';
        if (!['pending', 'in_progress', 'completed'].includes(ticketStatus)) throw new Error('Invalid maintenance status');
        await transaction(async (tx) => {
            const asset = await tx.get(`SELECT id, current_owner_id FROM assets WHERE id = ?`, [asset_id]);
            if (!asset || (req.user.role === 'employee' && asset.current_owner_id !== req.employee.id)) {
                const err = new Error('Forbidden');
                err.statusCode = 403;
                throw err;
            }
            await tx.run(
                `INSERT INTO maintenance (id, asset_id, issue_description, status, reported_by) VALUES (?,?,?,?,?)`,
                [uuidv4(), asset_id, issue_description, ticketStatus, req.user.id]
            );
            if (ticketStatus !== 'completed') {
                await tx.run(`UPDATE assets SET status = 'maintenance' WHERE id = ?`, [asset_id]);
            }
            await tx.run(
                `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) VALUES (?,?,?,?,?)`,
                [uuidv4(), asset_id, 'Maintenance Start', `Ticket created: ${issue_description}`, req.user.id]
            );
        });
        res.redirect('/maintenance');
    } catch (err) {
        if (err.statusCode === 403) return res.status(403).send('Forbidden');
        res.redirect(`/maintenance?error=${encodeURIComponent(err.message)}`);
    }
});

app.post('/maintenance/:id/status', requireAuth, async (req, res) => {
    if (req.user.role === 'employee') return res.status(403).send('Forbidden');
    const { status } = req.body;
    try {
        if (!['pending', 'in_progress', 'completed'].includes(status)) throw new Error('Invalid maintenance status');
        await transaction(async (tx) => {
            const ticket = await tx.get(`SELECT * FROM maintenance WHERE id = ?`, [req.params.id]);
            if (!ticket) {
                const err = new Error('Ticket not found');
                err.statusCode = 404;
                throw err;
            }
            await tx.run(
                `UPDATE maintenance SET status = ?,
                 resolved_date = CASE WHEN ? = 'completed' THEN CURRENT_TIMESTAMP ELSE resolved_date END
                 WHERE id = ?`,
                [status, status, req.params.id]
            );
            if (status === 'completed') {
                const asset = await tx.get(`SELECT current_owner_id FROM assets WHERE id = ?`, [ticket.asset_id]);
                const newStatus = (asset && asset.current_owner_id) ? 'assigned' : 'available';
                await tx.run(`UPDATE assets SET status = ? WHERE id = ? AND status = 'maintenance'`, [newStatus, ticket.asset_id]);
                await tx.run(
                    `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) VALUES (?,?,?,?,?)`,
                    [uuidv4(), ticket.asset_id, 'Maintenance End', `Maintenance completed, asset returned to ${newStatus}.`, req.user.id]
                );
            }
        });
        res.redirect('/maintenance');
    } catch (err) {
        if (err.statusCode === 404) return res.status(404).send(err.message);
        res.redirect(`/maintenance?error=${encodeURIComponent(err.message)}`);
    }
});

// ============================================================
// Requests
// ============================================================
app.post('/requests', requireAuth, async (req, res) => {
    if (req.user.role !== 'employee') return res.status(403).send('Forbidden');
    const { category, priority, justification } = req.body;
    try {
        if (!category || !priority || !justification) {
            return res.render('add-asset.html', { error: 'Please fill all fields' });
        }
        
        // Note: Requests table does not have a priority column by default, we'll append it to justification.
        const fullJustification = `[Priority: ${priority}] ${justification}`;
        
        const reqId = uuidv4();
        await transaction(async (tx) => {
            await tx.run(
                `INSERT INTO requests (id, employee_id, request_type, category, justification, status) VALUES (?, ?, ?, ?, ?, 'pending')`,
                [reqId, req.employee.id, 'Asset Request', category, fullJustification]
            );
            
            await tx.run(
                `INSERT INTO approvals (id, request_id, request_type, status) VALUES (?, ?, ?, 'pending')`,
                [uuidv4(), reqId, 'Asset Request']
            );
        });
        
        return res.render('add-asset.html', { success: 'Asset request submitted successfully.' });
    } catch (err) {
        return res.render('add-asset.html', { error: err.message });
    }
});
app.get('/requests', requireAuth, async (req, res) => {
    const { status: statusFilter } = req.query;
    if (req.user.role === 'employee') {
        const employeeRequests = await query(`
            SELECT r.*, e.name as employee_name, e.department,
                   a.asset_tag as fulfilled_asset_tag,
                   a.brand as fulfilled_asset_brand,
                   a.model as fulfilled_asset_model,
                   'request' as entry_kind,
                   r.id as polling_id
            FROM requests r
            JOIN employees e ON r.employee_id = e.id
            LEFT JOIN assets a ON a.id = r.fulfilled_asset_id
            WHERE r.employee_id = ?
            ORDER BY r.requested_date DESC
        `, [req.employee.id || 'none']);

        const importedAssets = await query(`
            SELECT 'import-' || a.id as id, e.name as employee_name, e.department,
                   'Excel Import' as request_type, a.category, a.created_at as requested_date,
                   NULL as decision_date, NULL as decided_by,
                   CASE
                       WHEN a.status = 'pending' THEN 'pending'
                       WHEN a.status = 'rejected' THEN 'rejected'
                       ELSE 'approved'
                   END as status,
                   a.asset_tag as fulfilled_asset_tag,
                   a.brand as fulfilled_asset_brand,
                   a.model as fulfilled_asset_model,
                   'import' as entry_kind,
                   'import-' || a.id as polling_id
            FROM assets a
            JOIN employees e ON a.current_owner_id = e.id
            WHERE a.current_owner_id = ?
              AND (
                  a.source_type = 'excel_import'
                  OR EXISTS (SELECT 1 FROM asset_history h WHERE h.asset_id = a.id AND h.event_type = 'Imported')
              )
              AND NOT EXISTS (
                  SELECT 1 FROM requests r WHERE r.fulfilled_asset_id = a.id
              )
        `, [req.employee.id || 'none']);

        const archivedImports = await query(`
            SELECT 'import-' || aa.original_asset_id as id, e.name as employee_name, e.department,
                   'Excel Import' as request_type, aa.category, aa.archived_at as requested_date,
                   aa.archived_at as decision_date, aa.archived_by as decided_by,
                   'rejected' as status,
                   aa.asset_tag as fulfilled_asset_tag,
                   aa.brand as fulfilled_asset_brand,
                   aa.model as fulfilled_asset_model,
                   'import' as entry_kind,
                   'import-' || aa.original_asset_id as polling_id
            FROM asset_archive aa
            JOIN employees e ON e.id = ?
            WHERE aa.source_type = 'excel_import'
              AND (aa.source_user_id = ? OR aa.user_name = ?)
              AND aa.status = 'rejected'
              AND NOT EXISTS (
                  SELECT 1 FROM requests r WHERE r.fulfilled_asset_id = aa.original_asset_id
              )
        `, [req.employee.id || 'none', req.user.id, req.employee.name || 'none']);

        const importedById = new Map();
        importedAssets.forEach(row => importedById.set(row.id, row));
        archivedImports.forEach(row => importedById.set(row.id, row));

        let requests = [...employeeRequests, ...Array.from(importedById.values())];
        if (statusFilter) {
            requests = requests.filter(row => row.status === statusFilter);
        }
        requests.sort((a, b) => String(b.requested_date || '').localeCompare(String(a.requested_date || '')));
        return res.render('requests.html', { requests, statusFilter: statusFilter || '', user: req.user });
    } else {
        let sql = `
            SELECT r.*, e.name as employee_name, e.department,
                   a.asset_tag as fulfilled_asset_tag,
                   a.brand as fulfilled_asset_brand,
                   a.model as fulfilled_asset_model,
                   'request' as entry_kind,
                   r.id as polling_id
            FROM requests r
            JOIN employees e ON r.employee_id = e.id
            LEFT JOIN assets a ON a.id = r.fulfilled_asset_id
        `;
        const params = [];
        if (statusFilter) {
            sql += ` WHERE r.status = ?`;
            params.push(statusFilter);
        }
        sql += ` ORDER BY r.requested_date DESC`;
        const requests = await query(sql, params);
        return res.render('requests.html', { requests, statusFilter: statusFilter || '', user: req.user });
    }
});

app.post('/requests/:id/approve', requireAuth, async (req, res) => {
    if (req.user.role === 'employee') return res.status(403).send('Forbidden');
    
    try {
        await transaction(async (tx) => {
            const requestRow = await tx.get(`SELECT * FROM requests WHERE id = ?`, [req.params.id]);
            if (!requestRow) {
                const err = new Error('Request not found');
                err.statusCode = 404;
                throw err;
            }
            if (requestRow.status !== 'pending') return;

            if (requestRow.request_type === 'Excel Import') {
                await tx.run(
                    `UPDATE requests SET status='approved', decided_by=?, decision_date=CURRENT_TIMESTAMP WHERE id=? AND status='pending'`,
                    [req.user.id, req.params.id]
                );
                await tx.run(
                    `UPDATE approvals
                     SET status='approved', decided_by=?, decided_date=CURRENT_TIMESTAMP
                     WHERE request_id = ?`,
                    [req.user.id, req.params.id]
                );
                if (requestRow.fulfilled_asset_id) {
                    await tx.run(
                        `UPDATE assets SET status = 'assigned' WHERE id = ? AND status = 'pending'`,
                        [requestRow.fulfilled_asset_id]
                    );
                    await tx.run(
                        `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) VALUES (?,?,?,?,?)`,
                        [uuidv4(), requestRow.fulfilled_asset_id, 'Import Approved', 'Excel import was approved by admin via requests portal', req.user.id]
                    );
                }
                return;
            }

            if (requestRow.request_type !== 'Asset Request') {
                // For non-asset requests (Service Request, Form Submission), just approve them directly
                await tx.run(
                    `UPDATE requests SET status='approved', decided_by=?, decision_date=CURRENT_TIMESTAMP WHERE id=? AND status='pending'`,
                    [req.user.id, req.params.id]
                );
                await tx.run(
                    `UPDATE approvals
                     SET status='approved', decided_by=?, decided_date=CURRENT_TIMESTAMP
                     WHERE request_id = ?`,
                    [req.user.id, req.params.id]
                );
                return;
            }

            const emp = await tx.get(`SELECT department, location FROM employees WHERE id = ?`, [requestRow.employee_id]);
            if (!emp) {
                const err = new Error('Employee not found');
                err.statusCode = 404;
                throw err;
            }

            let assignedAssetId = null;
            const reqDetails = parseRequestJustification(requestRow.justification);

            // 1. Try to match by Serial Number if provided
            if (reqDetails.serial && reqDetails.serial !== 'N/A') {
                const existingAsset = await tx.get(`SELECT id, asset_tag, brand, model, status FROM assets WHERE serial_number = ?`, [reqDetails.serial]);
                if (existingAsset) {
                    if (existingAsset.status === 'available') {
                        assignedAssetId = existingAsset.id;
                        await tx.run(
                            `UPDATE assets SET current_owner_id = ?, status = 'assigned' WHERE id = ?`,
                            [requestRow.employee_id, assignedAssetId]
                        );
                    } else {
                        const err = new Error(`The device "${existingAsset.brand} ${existingAsset.model}" with serial number "${reqDetails.serial}" is already registered in the system (Asset Tag: ${existingAsset.asset_tag}) and is currently "${existingAsset.status}".`);
                        err.statusCode = 400;
                        throw err;
                    }
                }
            }

            // 2. Try to match by Brand and Model if not yet assigned
            if (!assignedAssetId && reqDetails.brand && reqDetails.brand !== 'N/A' && reqDetails.model && reqDetails.model !== 'N/A') {
                const matchingAsset = await tx.get(
                    `SELECT id FROM assets WHERE status = 'available' AND category = ? AND brand LIKE ? AND model LIKE ? LIMIT 1`,
                    [requestRow.category, `%${reqDetails.brand}%`, `%${reqDetails.model}%`]
                );
                if (matchingAsset) {
                    assignedAssetId = matchingAsset.id;
                    await tx.run(
                        `UPDATE assets SET current_owner_id = ?, status = 'assigned' WHERE id = ?`,
                        [requestRow.employee_id, assignedAssetId]
                    );
                }
            }

            // 3. Fallback to Category-Only Available Asset if not yet assigned
            if (!assignedAssetId) {
                const availableAsset = await tx.get(
                    `SELECT id FROM assets WHERE status = 'available' AND category = ? LIMIT 1`,
                    [requestRow.category]
                );
                if (availableAsset) {
                    assignedAssetId = availableAsset.id;
                    await tx.run(
                        `UPDATE assets SET current_owner_id = ?, status = 'assigned' WHERE id = ?`,
                        [requestRow.employee_id, assignedAssetId]
                    );
                }
            }

            // 4. Create New Asset if no available matching asset exists
            if (!assignedAssetId) {
                assignedAssetId = uuidv4();
                const last = await tx.get(`SELECT asset_tag FROM assets WHERE asset_tag LIKE 'AST-%' ORDER BY CAST(SUBSTR(asset_tag, 5) AS INTEGER) DESC LIMIT 1`);
                let num = last ? parseInt(last.asset_tag.replace('AST-', ''), 10) : 999;
                if (isNaN(num)) num = 999;
                const new_asset_tag = `AST-${num + 1}`;

                if (reqDetails.serial && reqDetails.serial !== 'N/A') {
                    // Double check serial number uniqueness
                    const dupSerial = await tx.get(`SELECT id, asset_tag, brand, model, status FROM assets WHERE serial_number = ?`, [reqDetails.serial]);
                    if (dupSerial) {
                        const err = new Error(`The device "${dupSerial.brand} ${dupSerial.model}" with serial number "${reqDetails.serial}" is already registered in the system (Asset Tag: ${dupSerial.asset_tag}) and is currently "${dupSerial.status}".`);
                        err.statusCode = 400;
                        throw err;
                    }
                }

                const brandVal = (reqDetails.brand && reqDetails.brand !== 'N/A') ? reqDetails.brand : 'Pending Procurement';
                const modelVal = (reqDetails.model && reqDetails.model !== 'N/A') ? reqDetails.model : (requestRow.category || 'Unknown');
                const serialVal = (reqDetails.serial && reqDetails.serial !== 'N/A') ? reqDetails.serial : `REQ-${assignedAssetId.substring(0,8).toUpperCase()}`;

                await tx.run(
                    `INSERT INTO assets (
                        id, asset_tag, brand, model, serial_number, category, department, location, status, current_owner_id,
                        asset_usage_status, in_warranty_status
                     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'assigned', ?, ?, ?)`,
                    [
                        assignedAssetId, 
                        new_asset_tag, 
                        brandVal, 
                        modelVal, 
                        serialVal, 
                        requestRow.category || 'Unknown', 
                        reqDetails.department || emp.department, 
                        reqDetails.location || emp.location, 
                        requestRow.employee_id,
                        reqDetails.usage || null,
                        reqDetails.warranty || null
                    ]
                );
            }

            await tx.run(
                `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) VALUES (?,?,?,?,?)`,
                [uuidv4(), assignedAssetId, 'Request Approved', 'Asset assigned/created from approved request', req.user.id]
            );

            await tx.run(
                `UPDATE requests SET status='approved', decided_by=?, decision_date=CURRENT_TIMESTAMP, fulfilled_asset_id=? WHERE id=? AND status='pending'`,
                [req.user.id, assignedAssetId, req.params.id]
            );
            await tx.run(
                `UPDATE approvals
                 SET status='approved', decided_by=?, decided_date=CURRENT_TIMESTAMP
                 WHERE request_id = ?`,
                [req.user.id, req.params.id]
            );
        });
        res.redirect('/requests');
    } catch (err) {
        console.error('Error approving request:', err);
        res.status(err.statusCode || 500).send(err.statusCode ? err.message : 'Error approving request');
    }
});

app.post('/requests/:id/reject', requireAuth, async (req, res) => {
    if (req.user.role === 'employee') return res.status(403).send('Forbidden');
    try {
        await transaction(async (tx) => {
            const requestRow = await tx.get(`SELECT * FROM requests WHERE id = ?`, [req.params.id]);
            if (!requestRow) return;

            const result = await tx.run(
                `UPDATE requests SET status='rejected', decided_by=?, decision_date=CURRENT_TIMESTAMP WHERE id=? AND status='pending'`,
                [req.user.id, req.params.id]
            );
            if (result.changes === 0) return;
            await tx.run(
                `UPDATE approvals
                 SET status='rejected', decided_by=?, decided_date=CURRENT_TIMESTAMP
                 WHERE request_id = ?`,
                [req.user.id, req.params.id]
            );

            if (requestRow.request_type === 'Excel Import' && requestRow.fulfilled_asset_id) {
                const asset = await tx.get(`SELECT * FROM assets WHERE id = ? AND status = 'pending'`, [requestRow.fulfilled_asset_id]);
                if (asset) {
                    await tx.run(
                        ASSET_ARCHIVE_INSERT_SQL,
                        buildAssetArchiveValues({ ...asset, source_type: asset.source_type || 'excel_import' }, req.user.id, 'Import Rejected by Admin via requests portal')
                    );
                    await tx.run(`DELETE FROM asset_history WHERE asset_id = ?`, [asset.id]);
                    await tx.run(`DELETE FROM assets WHERE id = ?`, [asset.id]);
                }
            }
        });
        res.redirect('/requests');
    } catch (err) {
        console.error('Error rejecting request:', err);
        res.status(500).send('Error rejecting request');
    }
});

// ============================================================
// Transfers
// ============================================================
app.get('/transfers', requireAuth, async (req, res) => {
    const { status: statusFilter } = req.query;
    let sql = `
        SELECT t.*, a.asset_tag, a.brand, a.model, a.id as asset_db_id,
               e1.name as from_employee, e2.name as to_employee
        FROM transfers t
        JOIN assets a ON t.asset_id = a.id
        LEFT JOIN employees e1 ON t.from_employee_id = e1.id
        JOIN employees e2 ON t.to_employee_id = e2.id
    `;
    const params = [];
    if (req.user.role === 'employee') {
        sql += ` WHERE t.requested_by = ?`;
        params.push(req.user.id);
        if (statusFilter) { sql += ` AND t.status = ?`; params.push(statusFilter); }
    } else if (statusFilter) { sql += ` WHERE t.status = ?`; params.push(statusFilter); }
    sql += ` ORDER BY t.request_date DESC`;

    const transfers = await query(sql, params);
    const employees = await query(`SELECT id, name, department FROM employees WHERE status='active' ORDER BY name`);
    const assets = await query(`SELECT id, asset_tag, brand, model FROM assets WHERE status='assigned' ORDER BY asset_tag`);
    res.render('transfers.html', { transfers, employees, assets, statusFilter: statusFilter || '', user: req.user, selected_asset_id: req.query.asset_id });
});

app.post('/transfers', requireAuth, async (req, res) => {
    if (req.user.role === 'employee') return res.status(403).send('Forbidden');
    const { asset_id, to_employee_id, notes } = req.body;
    try {
        const asset = await get(`SELECT * FROM assets WHERE id = ? AND status = 'assigned'`, [asset_id]);
        if (!asset) throw new Error('Asset not found');
        const toEmployee = await get(`SELECT id FROM employees WHERE id = ? AND status = 'active'`, [to_employee_id]);
        if (!toEmployee) throw new Error('Target employee not found');
        await run(
            `INSERT INTO transfers (id, asset_id, from_employee_id, to_employee_id, requested_by, status, notes) VALUES (?,?,?,?,?,?,?)`,
            [uuidv4(), asset_id, asset.current_owner_id, to_employee_id, req.user.id, 'pending', notes || '']
        );
        res.redirect('/transfers');
    } catch (err) {
        res.redirect(`/transfers?error=${encodeURIComponent(err.message)}`);
    }
});

app.post('/transfers/:id/approve', requireAuth, async (req, res) => {
    if (req.user.role === 'employee') return res.status(403).send('Forbidden');
    try {
        await transaction(async (tx) => {
            const transfer = await tx.get(`SELECT * FROM transfers WHERE id = ?`, [req.params.id]);
            if (!transfer) {
                const err = new Error('Not found');
                err.statusCode = 404;
                throw err;
            }
            if (transfer.status !== 'pending') return;
            await tx.run(
                `UPDATE transfers SET status='approved', approved_by=?, completion_date=CURRENT_TIMESTAMP WHERE id=? AND status='pending'`,
                [req.user.id, req.params.id]
            );
            await tx.run(`UPDATE assets SET current_owner_id=?, status='assigned' WHERE id=?`, [transfer.to_employee_id, transfer.asset_id]);
            const toEmp = await tx.get(`SELECT name FROM employees WHERE id=?`, [transfer.to_employee_id]);
            await tx.run(
                `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) VALUES (?,?,?,?,?)`,
                [uuidv4(), transfer.asset_id, 'Reassigned', `Transferred to ${toEmp ? toEmp.name : 'new employee'}.`, req.user.id]
            );
        });
        res.redirect('/transfers');
    } catch (err) {
        if (err.statusCode === 404) return res.status(404).send(err.message);
        res.redirect(`/transfers?error=${encodeURIComponent(err.message)}`);
    }
});

app.post('/transfers/:id/reject', requireAuth, async (req, res) => {
    if (req.user.role === 'employee') return res.status(403).send('Forbidden');
    try {
        await run(
            `UPDATE transfers SET status='rejected', approved_by=?, completion_date=CURRENT_TIMESTAMP WHERE id=? AND status='pending'`,
            [req.user.id, req.params.id]
        );
        res.redirect('/transfers');
    } catch (err) {
        res.redirect(`/transfers?error=${encodeURIComponent(err.message)}`);
    }
});

// ============================================================
// Employee Live Polling Endpoints
// ============================================================
app.get('/employee/my-assets', requireAuth, async (req, res) => {
    if (req.user.role !== 'employee') return res.status(403).json({ error: 'Forbidden' });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    try {
        const assets = await getEmployeeAssets(req.employee.id || 'none');
        res.json(assets);
    } catch (err) {
        res.status(500).json({ error: 'Database error' });
    }
});

app.get('/employee/asset-requests/status', requireAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    try {
        const statuses = await query(
            `SELECT r.id, r.status, r.fulfilled_asset_id, a.asset_tag as fulfilled_asset_tag
             FROM requests r
             LEFT JOIN assets a ON a.id = r.fulfilled_asset_id
             WHERE r.employee_id = ?

             UNION ALL

             SELECT 'import-' || a.id as id,
                    CASE
                        WHEN a.status = 'pending' THEN 'pending'
                        WHEN a.status = 'rejected' THEN 'rejected'
                        ELSE 'approved'
                    END as status,
                    a.id as fulfilled_asset_id,
                    a.asset_tag as fulfilled_asset_tag
             FROM assets a
             WHERE a.source_type = 'excel_import'
               AND a.current_owner_id = ?
               AND NOT EXISTS (
                   SELECT 1 FROM requests r WHERE r.fulfilled_asset_id = a.id
               )

             UNION ALL

             SELECT 'import-' || aa.original_asset_id as id,
                    'rejected' as status,
                    NULL as fulfilled_asset_id,
                    aa.asset_tag as fulfilled_asset_tag
             FROM asset_archive aa
             WHERE aa.source_type = 'excel_import'
               AND (aa.source_user_id = ? OR aa.user_name = ?)
               AND aa.status = 'rejected'
               AND NOT EXISTS (
                   SELECT 1 FROM requests r WHERE r.fulfilled_asset_id = aa.original_asset_id
               )`,
            [
                req.employee.id || 'none',
                req.employee.id || 'none',
                req.user.id,
                req.employee.name || 'none'
            ]
        );
        res.json(statuses);
    } catch (err) {
        res.status(500).json({ error: 'Database error' });
    }
});

app.get('/employee/transfer-requests/status', requireAuth, async (req, res) => {
    try {
        const statuses = await query(`
            SELECT id, status FROM transfers 
            WHERE requested_by = ? 
               OR from_employee_id = ? 
               OR to_employee_id = ?
        `, [req.user.id, req.employee.id || 'none', req.employee.id || 'none']);
        res.json(statuses);
    } catch (err) {
        res.status(500).json({ error: 'Database error' });
    }
});

// ============================================================
// Employee Transfer Requests
// ============================================================
app.get('/transfer-request', requireAuth, async (req, res) => {
    if (req.user.role !== 'employee') return res.redirect('/dashboard');
    const my_assets = await query(`
        SELECT a.id, a.asset_tag, a.brand, a.model
        FROM assets a
        WHERE a.current_owner_id = ? AND a.status NOT IN ('pending', 'rejected', 'maintenance')
    `, [req.employee.id]);
    const all_employees = await query(`
        SELECT id, name, department FROM employees WHERE id != ? AND status = 'active' ORDER BY name
    `, [req.employee.id]);
    res.render('transfer-request.html', {
        activePage: 'transfer-request',
        my_assets,
        all_employees,
        success: req.query.success,
        error: req.query.error,
        selected_asset_id: req.query.asset_id
    });
});

app.post('/transfer-request', requireAuth, async (req, res) => {
    if (req.user.role !== 'employee') return res.status(403).send('Forbidden');
    const { asset_id, to_employee_id, notes } = req.body;
    try {
        if (!asset_id || !to_employee_id) throw new Error('Asset and To Employee are required');
        const asset = await get(`SELECT id FROM assets WHERE id = ? AND current_owner_id = ?`, [asset_id, req.employee.id]);
        if (!asset) throw new Error('You can only request transfers for your own assets.');
        
        await run(
            `INSERT INTO transfers (id, asset_id, from_employee_id, to_employee_id, requested_by, status, notes, transfer_type)
             VALUES (?, ?, ?, ?, ?, 'pending', ?, 'employee_request')`,
            [uuidv4(), asset_id, req.employee.id, to_employee_id, req.user.id, notes || '']
        );
        res.redirect('/transfer-request?success=1');
    } catch (err) {
        res.redirect(`/transfer-request?error=${encodeURIComponent(err.message)}`);
    }
});

// ============================================================
// Notifications
// ============================================================
app.get('/notifications', requireAuth, async (req, res) => {
    const notifications = await query(
        `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC`,
        [req.user.id]
    );
    const unread_count = notifications.filter(n => !n.is_read).length;
    res.render('notifications.html', { notifications, unread_count });
});

app.post('/notifications/read-all', requireAuth, async (req, res) => {
    await run(`UPDATE notifications SET is_read=1 WHERE user_id=?`, [req.user.id]);
    res.redirect('/notifications');
});

app.post('/notifications/:id/read', requireAuth, async (req, res) => {
    await run(`UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?`, [req.params.id, req.user.id]);
    res.redirect('/notifications');
});

// ============================================================
// Reports
// ============================================================
app.get('/reports', requireAuth, requireAdmin, async (req, res) => {
    const statusCounts   = await query(`SELECT status, count(*) as count FROM assets GROUP BY status`);
    const categoryCounts = await query(`SELECT category, count(*) as count FROM assets GROUP BY category`);
    const totalCost      = await get(`SELECT sum(purchase_cost) as total FROM assets`);
    res.render('reports.html', { statusCounts, categoryCounts, totalCost: totalCost.total || 0 });
});

app.get('/archive', requireAuth, requireSuperAdmin, async (req, res) => {
    const archived_assets = await query(`
        SELECT aa.*, u.username as archived_by_name
        FROM asset_archive aa
        LEFT JOIN users u ON aa.archived_by = u.id
        ORDER BY aa.archived_at DESC
    `);
    res.render('archive.html', { archived_assets });
});

app.get('/archive/export', requireAuth, requireSuperAdmin, async (req, res) => {
    try {
        const archived_assets = await query(`
            SELECT aa.*, u.username as archived_by_name
            FROM asset_archive aa
            LEFT JOIN users u ON aa.archived_by = u.id
            ORDER BY aa.archived_at DESC
        `);

        if (!archived_assets || archived_assets.length === 0) {
            return res.status(404).send('No archived assets found to export.');
        }

        const headers = ['Asset Tag', 'Brand', 'Model', 'Serial Number', 'Category', 'Department', 'Location', 'Status', 'Archived By', 'Archived At', 'Reason'];
        let csvContent = headers.join(',') + '\n';

        archived_assets.forEach(asset => {
            const row = [
                asset.asset_tag,
                asset.brand,
                asset.model,
                asset.serial_number,
                asset.category,
                asset.department,
                asset.location,
                asset.status,
                asset.archived_by_name,
                asset.archived_at,
                asset.reason || ''
            ].map(val => {
                let str = String(val || '').replace(/"/g, '""').replace(/[\r\n]+/g, ' ');
                return `"${str}"`;
            });
            csvContent += row.join(',') + '\n';
        });

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename="archived_assets.csv"');
        res.send(csvContent);
    } catch (err) {
        console.error('Export archive error:', err);
        res.status(500).send('Error exporting archive data');
    }
});

// ============================================================
// Redirect helpers for old-style links
// ============================================================
app.get('/asset-detail', requireAuth, (req, res) => {
    if (req.query.id) return res.redirect(`/assets/${req.query.id}`);
    res.redirect('/inventory');
});

app.get('/requests/new', requireAuth, (req, res) => {
    res.redirect('/requests');
});

app.get('/maintenance/new', requireAuth, async (req, res) => {
    try {
        const all_assets = req.user.role === 'employee'
            ? (req.employee ? await query(`SELECT id, asset_tag, brand, model FROM assets WHERE current_owner_id = ? ORDER BY asset_tag`, [req.employee.id]) : [])
            : await query(`SELECT id, asset_tag, brand, model FROM assets ORDER BY asset_tag`);
        res.render('add-issue.html', { error: null, all_assets, user: req.user });
    } catch (err) {
        console.error('Error loading maintenance/new:', err);
        res.render('add-issue.html', { error: 'Error loading assets', all_assets: [] });
    }
});

// ============================================================
// Catch-all for any remaining static pages
// ============================================================

app.get('/tasks', requireAuth, async (req, res) => {
    let sql = `
        SELECT t.*, e.name as assigned_to_name, u.username as assigned_by_name
        FROM tasks t
        JOIN employees e ON t.assigned_to = e.id
        JOIN users u ON t.assigned_by = u.id
        WHERE 1=1
    `;
    const params = [];
    
    if (req.user.role === 'employee') {
        sql += ` AND t.assigned_to = ?`;
        params.push(req.employee.id);
    } else if (req.user.role === 'admin') {
        const dept = req.employee && req.employee.department;
        if (dept) {
            // Admin with an employee record: scope to their department
            sql += ` AND e.department = ?`;
            params.push(dept);
        }
        // Admin with no employee record (e.g. bootstrap admin): show all tasks
    }
    // super_admin: no filter — sees all tasks
    
    sql += ` ORDER BY t.created_at DESC`;
    const tasks = await query(sql, params);
    res.render('tasks.html', { tasks });
});


app.get('/approvals', requireAuth, requireAdmin, async (req, res) => {
    const pending = await query(`SELECT * FROM approvals WHERE status = 'pending' ORDER BY id DESC`);
    const history = await query(`SELECT * FROM approvals WHERE status != 'pending' ORDER BY decided_date DESC`);
    res.render('approvals.html', { pending, history });
});


app.get('/profile', requireAuth, async (req, res) => {
    const employee = await get(`SELECT * FROM employees WHERE user_id = ?`, [req.user.id]);
    res.render('profile.html', { employee, success: req.query.success });
});

app.post('/profile', requireAuth, async (req, res) => {
    const { phone, emergency_contact, address } = req.body;
    try {
        await run(
            `UPDATE employees SET phone=?, emergency_contact=?, address=? WHERE user_id=?`,
            [phone, emergency_contact, address, req.user.id]
        );
        res.redirect('/profile?success=1');
    } catch(err) {
        res.redirect('/profile?error=' + encodeURIComponent(err.message));
    }
});

const ADMIN_ONLY_PAGES = new Set(['reports', 'approvals', 'archive', 'pending-imports', 'transfers', 'warranty-lists', 'asset-assignment', 'employee-directory']);

app.get('/:page', requireAuth, (req, res) => {
    const page = req.params.page.replace(/\.html$/, '');
    if (ADMIN_ONLY_PAGES.has(page) && req.user.role === 'employee') {
        return res.status(403).render('error.html', { statusCode: 403, title: 'Access Denied', message: 'You do not have permission to view this page.' });
    }
    const template = page.endsWith('.html') ? page : `${page}.html`;
    res.render(template, {}, (err, html) => {
        if (err) return renderError(res, 404, 'Page not found', 'This page is not available.');
        res.send(html);
    });
});

app.use((req, res) => {
    renderError(res, 404, 'Page not found', 'This page is not available.');
});

app.use((err, req, res, next) => {
    console.error('Unhandled request error:', err);
    if (res.headersSent) return next(err);
    renderError(res, 500, 'Something went wrong', 'The page could not be loaded. Please try again.');
});

// ============================================================
// Start Server
// ============================================================
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
let httpServer;

async function ensureBootstrapAdmin() {
    const { count } = await get(`SELECT COUNT(*) as count FROM users`);
    if (count > 0) return;
    const username = process.env.ADMIN_USERNAME || 'admin';
    const password = process.env.ADMIN_PASSWORD;
    if (!password) {
        throw new Error('ADMIN_PASSWORD must be set when initializing an empty database');
    }
    if (password.length < 12) throw new Error('ADMIN_PASSWORD must contain at least 12 characters');
    await run(
        `INSERT INTO users (id, username, password, role) VALUES (?, ?, ?, 'super_admin')`,
        [uuidv4(), username, await bcrypt.hash(password, 12)]
    );
    console.log(`Created bootstrap super administrator: ${username}`);
}

initDB()
    .then(ensureBootstrapAdmin)
    .then(() => {
        httpServer = app.listen(PORT, HOST);
        httpServer.on('listening', () => console.log(`Server is running on http://${HOST}:${PORT}`));
        httpServer.on('error', (err) => {
            console.error('Failed to start server:', err.message);
            process.exit(1);
        });
    })
    .catch(err => {
        console.error('Failed to initialize local database:', err);
        process.exit(1);
    });

function shutdown(signal) {
    console.log(`${signal} received, shutting down`);
    const forceExit = setTimeout(() => process.exit(1), 10000);
    forceExit.unref();
    const closeDatabase = () => db.close(() => process.exit(0));
    if (httpServer) httpServer.close(closeDatabase);
    else closeDatabase();
}

process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
