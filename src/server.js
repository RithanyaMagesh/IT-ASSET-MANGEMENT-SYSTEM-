require('dotenv').config();

// Ensure a default Node environment if not set
if (!process.env.NODE_ENV) {
    process.env.NODE_ENV = 'development';
}

const express = require('express');
const compression = require('compression');
const nunjucks = require('nunjucks');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const crypto = require('crypto');
const { db, initDB, query, get, run, transaction, getSchemaWarnings } = require('./db');
const dbEvents = require('./events');
const multer = require('multer');
const readXlsxFile = require('read-excel-file/node');
const writeXlsxFile = require('write-excel-file/node');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');

// Pre-computed valid 12-round bcrypt hash for timing-attack mitigation
const DUMMY_HASH = '$2b$12$WDCxip78m1ypkEYQj6.TUup4VKjrQ0V8m75eWeJrEbOZeHeayhvqe';

// File upload configuration using Multer in memory
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 } // 5MB limit
});
const app = express();
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';
const EXCEL_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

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

// Rate limiter for password-change endpoints to prevent brute-force current-password probing
const passwordChangeLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes window
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many password change attempts. Please try again in 15 minutes.' },
    skipSuccessfulRequests: true
});

// Load standard global Express middlewares
app.use(compression());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(helmet({
    contentSecurityPolicy: {
        useDefaults: true,
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'"],
            scriptSrcAttr: ["'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
            fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
            imgSrc: ["'self'", 'data:'],
            connectSrc: ["'self'"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            frameAncestors: ["'none'"],
            upgradeInsecureRequests: COOKIE_SECURE ? [] : null
        }
    },
    hsts: COOKIE_SECURE ? { maxAge: 31536000, includeSubDomains: true } : false,
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'same-origin' }
}));
app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
});
app.use('/static', express.static(path.join(__dirname, '../static')));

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
    workstation_serial_no, host_name, group_name, division, user_name, designation, ip_address, mac_address,
    network_type, drona_domain, os_version, antivirus_status, usb_status, admin_privilege, hasWarranty, warrantyExpiryDate, source_type, source_user_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, ?,?,?,?,?,?, ?,?,?,?,?,?,?,?, ?,?,?,?,?,?, ?,?,?,?)
`;

async function buildExcelBuffer(sheetName, rows) {
    const data = rows.map(row => row.map(value => ({ value })));
    const file = await writeXlsxFile(data, { type: 'buffer', sheet: sheetName });
    return file.toBuffer();
}

async function parseExcelRows(buffer) {
    const sheets = await readXlsxFile(buffer);
    const sheetRows = Array.isArray(sheets[0] && sheets[0].data) ? sheets[0].data : sheets;
    if (!sheetRows || sheetRows.length === 0) return { headerRow: [], rows: [] };

    const headerRow = sheetRows[0].map(header => String(header || '').trim());
    const rows = sheetRows.slice(1).map(row => {
        const record = {};
        let hasValue = false;
        headerRow.forEach((header, index) => {
            if (!header) return;
            const value = row[index];
            if (value !== undefined && value !== null && String(value).trim() !== '') {
                hasValue = true;
                record[header] = value;
            }
        });
        return hasValue ? record : null;
    }).filter(Boolean);

    return {
        headerRow: headerRow.filter(Boolean),
        rows
    };
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Generates an structured array of asset data parameters for insertion into asset_archive table.
 */
function buildAssetArchiveValues(asset, archivedBy, reason, archivedStatus = 'rejected') {
    return [
        uuidv4(), asset.id, asset.asset_tag, asset.brand, asset.model, asset.serial_number,
        asset.category, asset.purchase_date, asset.warranty_date, asset.purchase_cost,
        asset.department, asset.location, archivedStatus, archivedBy, reason,
        asset.sl_no, asset.monitor_make, asset.monitor_serial_no, asset.asset_owner_pl_no, asset.asset_usage_status, asset.in_warranty_status,
        asset.workstation_serial_no || asset.system_serial_no || null, asset.host_name, asset.group_name, asset.division, asset.user_name, asset.designation, asset.ip_address, asset.mac_address,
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
// Routes that are allowed even when must_change_password = 1
const PASSWORD_CHANGE_ALLOWED_PATHS = new Set([
    '/api/user/change-password',
    '/profile',
    '/logout'
]);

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

        // BUG 2 FIX: Enforce must_change_password flag.
        // If set, only allow access to the profile and change-password endpoints.
        if (user.must_change_password === 1 && !PASSWORD_CHANGE_ALLOWED_PATHS.has(req.path)) {
            // For API calls return JSON; for page requests redirect to profile with a notice
            if (req.path.startsWith('/api/')) {
                return res.status(403).json({ success: false, error: 'You must change your password before continuing.', mustChangePassword: true });
            }
            return res.redirect('/profile?must_change=1');
        }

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

/**
 * GET /login
 * Renders the login page (index.html), passing any optional query error messages.
 */
app.get('/login', (req, res) => {
    res.render('index.html', { error: req.query.error });
});

/**
 * POST /login
 * Authenticates user, signs JWT cookie, and upgrades legacy passwords to hashed values.
 * Rate-limited by loginLimiter to protect against brute-force attacks.
 */
app.post('/login', loginLimiter, async (req, res) => {
    const identifier = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    
    // 1. Guard against null/empty identifier (Bad Request)
    if (!identifier || !password) {
        return res.status(400).render('index.html', { error: 'Username and password are required' });
    }

    try {
        // 2. Query only authentication-related fields (PII Minimization)
        const rows = await query(`
            SELECT u.id, u.username, u.password, u.role, 
                   e.status as emp_status, e.id as emp_id,
                   e.employee_no, e.email as emp_email, e.pis_pin
            FROM users u
            LEFT JOIN employees e ON u.id = e.user_id
            WHERE u.username = ? 
               OR e.employee_no = ? 
               OR e.email = ? 
               OR e.pis_pin = ?
        `, [identifier, identifier, identifier, identifier]);

        let matchedUser = null;

        if (rows.length > 0) {
            // 3. Prioritized resolution checks (strict priority order to resolve collision)
            const priorities = [
                row => row.username === identifier,
                row => row.employee_no === identifier,
                row => row.emp_email === identifier,
                row => row.pis_pin === identifier
            ];

            for (const check of priorities) {
                const matches = rows.filter(check);
                if (matches.length === 1) {
                    matchedUser = matches[0];
                    break;
                } else if (matches.length > 1) {
                    console.error(`[security] identifier collision: "${identifier}" matched ${matches.length} accounts at priority tier ${priorities.indexOf(check) + 1}`);
                    await bcrypt.compare(password, DUMMY_HASH); // maintain timing parity
                    return res.status(401).render('index.html', { error: 'Invalid username or password' });
                }
            }
        }

        if (!matchedUser) {
            // Prevent timing attacks: perform dummy compare if no user is found
            await bcrypt.compare(password, DUMMY_HASH);
            return res.status(401).render('index.html', { error: 'Invalid username or password' });
        }

        // 4. Verify password FIRST (strictly bcrypt only)
        const passwordMatches = await bcrypt.compare(password, matchedUser.password);

        if (!passwordMatches) {
            return res.status(401).render('index.html', { error: 'Invalid username or password' });
        }

        // 5. Check status ONLY after successful password verification (prevent enumeration)
        if (matchedUser.emp_id && matchedUser.emp_status !== 'active') {
            return res.status(401).render('index.html', { error: 'Account is deactivated. Please contact administration.' });
        }

        // Auto-upgrade legacy passwords - Since we strictly verify bcrypt only, this step is bypassed
        // or we keep it for any bcrypt rounds upgrade. But matchedUser.password is already bcrypt here.
        
        // Generate JWT (store only surrogate IDs and roles)
        const token = jwt.sign({ id: matchedUser.id, role: matchedUser.role || 'employee' }, JWT_SECRET, { expiresIn: '24h' });
        res.cookie('token', token, {
            httpOnly: true,
            sameSite: 'strict',
            secure: COOKIE_SECURE,
            maxAge: 24 * 60 * 60 * 1000
        });
        res.redirect('/portal');
    } catch (err) {
        console.error('Login error:', err);
        res.render('index.html', { error: 'System error' });
    }
});

/**
 * GET /logout
 * Clears the auth token cookie and redirects user back to the login screen.
 */
app.get('/logout', (req, res) => {
    res.clearCookie('token');
    res.redirect('/login');
});

// ============================================================
// Server-Sent Events (SSE)
// ============================================================

/**
 * GET /api/events
 * Establishes a persistent SSE connection to stream real-time database modifications to clients.
 */
app.get('/api/events', requireAuth, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    // Callback event listener emitted on DB operations
    const sendEvent = () => res.write(`data: {"type": "db_changed"}\n\n`);
    dbEvents.on('db_changed', sendEvent);

    // Keep connection alive with 30s heartbeats
    const heartbeat = setInterval(() => res.write(`:\n\n`), 30000);

    // Clean up listeners on connection close
    req.on('close', () => {
        dbEvents.off('db_changed', sendEvent);
        clearInterval(heartbeat);
    });
});

/**
 * GET /api/nav-stats
 * Returns live statistics for navigation badges (total count, maintenance count, etc.) in JSON format.
 */
app.get('/api/nav-stats', requireAuth, async (req, res) => {
    try {
        const stats = await getNavStats(req.user, req.employee);
        res.json(stats);
    } catch (e) {
        res.status(500).json({error: 'db error'});
    }
});

/**
 * GET /api/my-assets
 * Returns assigned assets for the authenticated employee or all assets for admin/super_admin in JSON.
 */
app.get('/api/my-assets', requireAuth, async (req, res) => {
    try {
        const assets = req.user.role === 'employee'
            ? (req.employee ? await query(
                `SELECT id, asset_tag, brand, model, serial_number, location, ip_address, mac_address FROM assets WHERE current_owner_id = ? AND status = 'assigned'`,
                [req.employee.id]
              ) : [])
            : await query(`SELECT id, asset_tag, brand, model, serial_number, location, ip_address, mac_address FROM assets ORDER BY asset_tag`);
        res.json({ success: true, assets });
    } catch (err) {
        console.error('Error fetching my assets:', err);
        res.status(500).json({ success: false, error: 'Failed to fetch assets' });
    }
});

/**
 * GET /api/health
 * Simple diagnostic health-check endpoint detailing counts of assets, employees, and process uptime.
 */
app.get('/api/health', async (req, res) => {
    try {
        const { count: assets } = await get(`SELECT count(*) as count FROM assets`);
        const { count: employees } = await get(`SELECT count(*) as count FROM employees`);
        res.json({ status: 'ok', database: 'connected', assets, employees, uptime: process.uptime() });
    } catch (e) {
        res.status(500).json({ status: 'error', database: 'disconnected' });
    }
});

// ============================================================
// Employee Portal
// ============================================================
app.get('/portal', requireAuth, async (req, res) => {
    try {
        const stats = await getNavStats(req.user, req.employee);
        
        // Fetch assigned assets for the employee, or all assets for admin/super_admin to show in dropdowns
        const assignedAssets = req.user.role === 'employee'
            ? (req.employee ? await query(
                `SELECT id, asset_tag, brand, model FROM assets WHERE current_owner_id = ? AND status = 'assigned'`,
                [req.employee.id]
              ) : [])
            : await query(`SELECT id, asset_tag, brand, model FROM assets ORDER BY asset_tag`);

        const forms = await query(`SELECT * FROM forms ORDER BY created_at DESC`);

        console.log("PORTAL GET - User:", req.user.username, "Role:", req.user.role, "Employee:", req.employee, "Assets Count:", assignedAssets.length);

        res.render('employee-portal.html', {
            user: req.user,
            employee: req.employee,
            stats,
            assignedAssets,
            forms
        });
    } catch (err) {
        console.error('Error loading portal:', err);
        res.status(500).send('Error loading portal');
    }
});

app.post('/portal/request-service', requireAuth, requireRole(['employee', 'admin', 'super_admin']), async (req, res) => {
    const { service_type, category, details, priority } = req.body;
    try {
        await transaction(async (tx) => {
            const reqId = uuidv4();
            const justification = JSON.stringify({ service_type, details });
            
            await tx.run(
                `INSERT INTO requests (id, employee_id, request_type, category, justification, status)
                 VALUES (?, ?, ?, ?, ?, 'pending')`,
                [reqId, req.employee.id, 'Service Request', category, justification]
            );

            await tx.run(
                `INSERT INTO approvals (id, request_id, request_type, status)
                 VALUES (?, ?, ?, 'pending')`,
                [uuidv4(), reqId, 'Service Request']
            );
        });
        res.json({ success: true, message: 'Service request submitted successfully' });
    } catch (err) {
        console.error('Error submitting service request:', err);
        res.status(500).json({ success: false, error: 'Failed to submit request' });
    }
});

app.post('/portal/submit-form', requireAuth, requireRole(['employee', 'admin', 'super_admin']), async (req, res) => {
    const { form_name, form_data } = req.body;
    try {
        await transaction(async (tx) => {
            const reqId = uuidv4();
            const justification = JSON.stringify({ form_name, ...form_data });
            
            await tx.run(
                `INSERT INTO requests (id, employee_id, request_type, category, justification, status)
                 VALUES (?, ?, ?, ?, ?, 'pending')`,
                [reqId, req.employee.id, 'Form Submission', 'Admin', justification]
            );

            await tx.run(
                `INSERT INTO approvals (id, request_id, request_type, status)
                 VALUES (?, ?, ?, 'pending')`,
                [uuidv4(), reqId, 'Form Submission']
            );
        });
        res.json({ success: true, message: 'Form submitted successfully' });
    } catch (err) {
        console.error('Error submitting form:', err);
        res.status(500).json({ success: false, error: 'Failed to submit form' });
    }
});

// Upload a new printable form (Admin/Super Admin only)
app.post('/portal/forms', requireAuth, upload.single('form_file'), async (req, res) => {
    try {
        // Enforce Admin / Super Admin role
        if (req.user.role !== 'admin' && req.user.role !== 'super_admin') {
            return res.status(403).json({ success: false, error: 'Access denied: Admin or Super Admin role required' });
        }

        if (!req.file) {
            return res.status(400).json({ success: false, error: 'No file uploaded' });
        }

        // Validate file extension
        const originalName = req.file.originalname;
        const ext = path.extname(originalName).toLowerCase();
        if (!['.pdf', '.doc', '.docx'].includes(ext)) {
            return res.status(400).json({ success: false, error: 'Unsupported file type. Only .pdf, .doc, and .docx files are allowed.' });
        }

        // Generate safe unique filename
        const safeBaseName = path.basename(originalName, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
        const uniqueFileName = `form_${Date.now()}_${uuidv4().substring(0, 8)}_${safeBaseName}${ext}`;
        const targetDir = path.resolve(__dirname, '../static/pdf');
        
        // Ensure directory exists
        fs.mkdirSync(targetDir, { recursive: true });
        
        const targetPath = path.join(targetDir, uniqueFileName);
        
        // Save file to disk
        fs.writeFileSync(targetPath, req.file.buffer);

        const formId = uuidv4();
        const filepath = `/static/pdf/${uniqueFileName}`;
        const uploaderName = req.employee ? req.employee.name : (req.user.username || 'Administrator');

        // Insert into database
        await run(
            `INSERT INTO forms (id, filename, filepath, uploader_name) VALUES (?, ?, ?, ?)`,
            [formId, originalName, filepath, uploaderName]
        );

        // Security Audit Log
        console.log(`[audit] Form uploaded: name="${originalName}", filepath="${filepath}", by="${req.user.username}" (ID: ${req.user.id}), timestamp=${new Date().toISOString()}`);

        const createdForm = await get(`SELECT * FROM forms WHERE id = ?`, [formId]);

        return res.json({ success: true, form: createdForm, message: 'Form uploaded successfully' });
    } catch (err) {
        console.error('Error uploading form:', err);
        return res.status(500).json({ success: false, error: 'Internal server error while uploading form' });
    }
});

// Delete a printable form (Admin/Super Admin only)
app.delete('/portal/forms/:id', requireAuth, async (req, res) => {
    try {
        // Enforce Admin / Super Admin role
        if (req.user.role !== 'admin' && req.user.role !== 'super_admin') {
            return res.status(403).json({ success: false, error: 'Access denied: Admin or Super Admin role required' });
        }

        const formId = req.params.id;
        const form = await get(`SELECT * FROM forms WHERE id = ?`, [formId]);
        if (!form) {
            return res.status(404).json({ success: false, error: 'Form not found' });
        }

        // Delete from disk if it exists
        if (form.filepath.startsWith('/static/')) {
            const relativePath = form.filepath.substring(8); // remove '/static/'
            const absolutePath = path.resolve(__dirname, '../static', relativePath);
            if (fs.existsSync(absolutePath)) {
                try {
                    fs.unlinkSync(absolutePath);
                } catch (unlinkErr) {
                    console.error('Error deleting file from disk:', unlinkErr);
                }
            }
        }

        // Delete from database
        await run(`DELETE FROM forms WHERE id = ?`, [formId]);

        // Security Audit Log
        console.log(`[audit] Form deleted: id="${formId}", filename="${form.filename}", deleted_by="${req.user.username}" (ID: ${req.user.id}), timestamp=${new Date().toISOString()}`);

        return res.json({ success: true, message: 'Form deleted successfully' });
    } catch (err) {
        console.error('Error deleting form:', err);
        return res.status(500).json({ success: false, error: 'Internal server error while deleting form' });
    }
});

// Upload/Replace a policy (Admin/Super Admin only)
app.post('/portal/policies/:policyId', requireAuth, upload.single('policy_file'), async (req, res) => {
    try {
        // Enforce Admin / Super Admin role
        if (req.user.role !== 'admin' && req.user.role !== 'super_admin') {
            return res.status(403).json({ success: false, error: 'Access denied: Admin or Super Admin role required' });
        }

        const { policyId } = req.params;
        const validPolicyIds = [
            'data-security-protocol',
            'asset-usage-policy',
            'maintenance-schedule',
            'privacy-standards',
            'access-control-regulations'
        ];

        if (!validPolicyIds.includes(policyId)) {
            return res.status(400).json({ success: false, error: 'Invalid policy identifier' });
        }

        if (!req.file) {
            return res.status(400).json({ success: false, error: 'No file uploaded' });
        }

        // Validate file extension
        const originalName = req.file.originalname;
        const ext = path.extname(originalName).toLowerCase();
        if (ext !== '.pdf') {
            return res.status(400).json({ success: false, error: 'Unsupported file type. Only PDF files (.pdf) are allowed for policies.' });
        }

        // Generate safe unique filename
        const uniqueFileName = `policy_${policyId}_${Date.now()}${ext}`;
        const targetDir = path.resolve(__dirname, '../static/pdf');
        
        // Ensure directory exists
        fs.mkdirSync(targetDir, { recursive: true });
        
        const targetPath = path.join(targetDir, uniqueFileName);
        
        // Delete old file from disk if it exists in the database
        const oldPolicy = await get(`SELECT * FROM policies WHERE id = ?`, [policyId]);
        if (oldPolicy && oldPolicy.filepath.startsWith('/static/')) {
            const oldRelativePath = oldPolicy.filepath.substring(8); // remove '/static/'
            const oldAbsolutePath = path.resolve(__dirname, '../static', oldRelativePath);
            if (fs.existsSync(oldAbsolutePath)) {
                try {
                    fs.unlinkSync(oldAbsolutePath);
                } catch (unlinkErr) {
                    console.error('Error deleting old policy file from disk:', unlinkErr);
                }
            }
        }

        // Save new file to disk
        fs.writeFileSync(targetPath, req.file.buffer);

        const filepath = `/static/pdf/${uniqueFileName}`;
        const uploaderName = req.employee ? req.employee.name : (req.user.username || 'Administrator');

        // Insert/Replace into database
        await run(
            `INSERT OR REPLACE INTO policies (id, filename, filepath, uploader_name, created_at)
             VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
            [policyId, originalName, filepath, uploaderName]
        );

        // Security Audit Log
        console.log(`[audit] Policy updated: id="${policyId}", name="${originalName}", filepath="${filepath}", by="${req.user.username}" (ID: ${req.user.id}), timestamp=${new Date().toISOString()}`);

        const updatedPolicy = await get(`SELECT * FROM policies WHERE id = ?`, [policyId]);

        return res.json({ success: true, policy: updatedPolicy, message: 'Policy uploaded successfully' });
    } catch (err) {
        console.error('Error uploading policy:', err);
        return res.status(500).json({ success: false, error: 'Internal server error while uploading policy' });
    }
});

// Delete a policy (Admin/Super Admin only)
app.delete('/portal/policies/:policyId', requireAuth, async (req, res) => {
    try {
        // Enforce Admin / Super Admin role
        if (req.user.role !== 'admin' && req.user.role !== 'super_admin') {
            return res.status(403).json({ success: false, error: 'Access denied: Admin or Super Admin role required' });
        }

        const { policyId } = req.params;
        const policy = await get(`SELECT * FROM policies WHERE id = ?`, [policyId]);
        if (!policy) {
            return res.status(404).json({ success: false, error: 'Policy not found' });
        }

        // Delete from disk if it exists
        if (policy.filepath.startsWith('/static/')) {
            const relativePath = policy.filepath.substring(8); // remove '/static/'
            const absolutePath = path.resolve(__dirname, '../static', relativePath);
            if (fs.existsSync(absolutePath)) {
                try {
                    fs.unlinkSync(absolutePath);
                } catch (unlinkErr) {
                    console.error('Error deleting file from disk:', unlinkErr);
                }
            }
        }

        // Delete from database
        await run(`DELETE FROM policies WHERE id = ?`, [policyId]);

        // Security Audit Log
        console.log(`[audit] Policy deleted: id="${policyId}", filename="${policy.filename}", deleted_by="${req.user.username}" (ID: ${req.user.id}), timestamp=${new Date().toISOString()}`);

        return res.json({ success: true, message: 'Policy deleted successfully' });
    } catch (err) {
        console.error('Error deleting policy:', err);
        return res.status(500).json({ success: false, error: 'Internal server error while deleting policy' });
    }
});

app.get('/portal/services/admin-privilege', requireAuth, requireRole(['employee', 'admin', 'super_admin']), async (req, res) => {
    try {
        const employee = await get(`SELECT * FROM employees WHERE user_id = ?`, [req.user.id]);
        if (!employee) {
            return res.status(404).send('Employee profile not found. Please contact administration.');
        }
        res.render('admin-privilege-form.html', { employee });
    } catch (err) {
        console.error('Error rendering admin privilege form:', err);
        res.status(500).send('Server Error');
    }
});

app.get('/portal/services/printer-connection', requireAuth, requireRole(['employee', 'admin', 'super_admin']), async (req, res) => {
    try {
        const employee = await get(`SELECT * FROM employees WHERE user_id = ?`, [req.user.id]);
        if (!employee) {
            return res.status(404).send('Employee profile not found. Please contact administration.');
        }
        res.render('printer-connection.html', { employee });
    } catch (err) {
        console.error('Error rendering printer connection form:', err);
        res.status(500).send('Server Error');
    }
});

app.get('/portal/services/internet-connection', requireAuth, requireRole(['employee', 'admin', 'super_admin']), async (req, res) => {
    try {
        const employee = await get(`SELECT * FROM employees WHERE user_id = ?`, [req.user.id]);
        if (!employee) {
            return res.status(404).send('Employee profile not found. Please contact administration.');
        }
        let selectedAsset = null;
        if (req.query.asset_id) {
            selectedAsset = await get(`SELECT * FROM assets WHERE id = ?`, [req.query.asset_id]);
        }
        const assignedAssets = await query(
            `SELECT id, asset_tag, brand, model, serial_number, location, ip_address, mac_address FROM assets WHERE current_owner_id = ? AND status = 'assigned'`,
            [employee.id]
        );
        res.render('internet-connection.html', { employee, selectedAsset, assignedAssets });
    } catch (err) {
        console.error('Error rendering internet connection form:', err);
        res.status(500).send('Server Error');
    }
});

app.get('/portal/services/lan-domain-user', requireAuth, requireRole(['employee', 'admin', 'super_admin']), async (req, res) => {
    try {
        const employee = await get(`SELECT * FROM employees WHERE user_id = ?`, [req.user.id]);
        if (!employee) {
            return res.status(404).send('Employee profile not found. Please contact administration.');
        }
        res.render('lan-domain-user.html', { employee });
    } catch (err) {
        console.error('Error rendering LAN Domain User form:', err);
        res.status(500).send('Server Error');
    }
});

app.get('/portal/services/new-lan-connection', requireAuth, requireRole(['employee', 'admin', 'super_admin']), async (req, res) => {
    try {
        const employee = await get(`SELECT * FROM employees WHERE user_id = ?`, [req.user.id]);
        if (!employee) {
            return res.status(404).send('Employee profile not found. Please contact administration.');
        }
        let selectedAsset = null;
        if (req.query.asset_id) {
            selectedAsset = await get(`SELECT * FROM assets WHERE id = ?`, [req.query.asset_id]);
        }
        const assignedAssets = await query(
            `SELECT id, asset_tag, brand, model, serial_number, location, ip_address, mac_address FROM assets WHERE current_owner_id = ? AND status = 'assigned'`,
            [employee.id]
        );
        res.render('new-lan-connection.html', { employee, selectedAsset, assignedAssets });
    } catch (err) {
        console.error('Error rendering new LAN connection form:', err);
        res.status(500).send('Server Error');
    }
});

app.get('/portal/services/share-folder-access', requireAuth, requireRole(['employee', 'admin', 'super_admin']), async (req, res) => {
    try {
        const employee = await get(`SELECT * FROM employees WHERE user_id = ?`, [req.user.id]);
        if (!employee) {
            return res.status(404).send('Employee profile not found. Please contact administration.');
        }
        res.render('share-folder-access.html', { employee });
    } catch (err) {
        console.error('Error rendering share folder access form:', err);
        res.status(500).send('Server Error');
    }
});

app.get('/portal/services/drona-password-reset', requireAuth, requireRole(['employee', 'admin', 'super_admin']), async (req, res) => {
    try {
        const employee = await get(`SELECT * FROM employees WHERE user_id = ?`, [req.user.id]);
        if (!employee) {
            return res.status(404).send('Employee profile not found. Please contact administration.');
        }
        res.render('drona-password-reset.html', { employee });
    } catch (err) {
        console.error('Error rendering DRONA password reset form:', err);
        res.status(500).send('Server Error');
    }
});

app.get('/portal/services/usb-cd-dvd-access', requireAuth, requireRole(['employee', 'admin', 'super_admin']), async (req, res) => {
    try {
        const employee = await get(`SELECT * FROM employees WHERE user_id = ?`, [req.user.id]);
        if (!employee) {
            return res.status(404).send('Employee profile not found. Please contact administration.');
        }
        res.render('usb-cd-dvd-access.html', { employee });
    } catch (err) {
        console.error('Error rendering USB/CD/DVD access form:', err);
        res.status(500).send('Server Error');
    }
});

app.get('/portal/services/change-pc-room-building', requireAuth, requireRole(['employee', 'admin', 'super_admin']), async (req, res) => {
    try {
        const employee = await get(`SELECT * FROM employees WHERE user_id = ?`, [req.user.id]);
        if (!employee) {
            return res.status(404).send('Employee profile not found. Please contact administration.');
        }
        res.render('change-pc-room-building.html', { employee });
    } catch (err) {
        console.error('Error rendering Change of PC/Room/Building form:', err);
        res.status(500).send('Server Error');
    }
});

app.get('/portal/services/cog-user-account-creation', requireAuth, requireRole(['employee', 'admin', 'super_admin']), async (req, res) => {
    try {
        const employee = await get(`SELECT * FROM employees WHERE user_id = ?`, [req.user.id]);
        if (!employee) {
            return res.status(404).send('Employee profile not found. Please contact administration.');
        }
        res.render('cog-user-account-creation.html', { employee });
    } catch (err) {
        console.error('Error rendering COG user account creation form:', err);
        res.status(500).send('Server Error');
    }
});

// ============================================================
// Dashboard
// ============================================================

/**
 * GET /dashboard
 * Acts as a router route that redirects authenticated users to their specific dashboard based on role.
 */
app.get('/dashboard', requireAuth, async (req, res) => {
    if (req.user.role === 'employee') {
        return res.redirect('/portal');
    } else if (req.user.role === 'admin') {
        return res.redirect('/admin/assets');
    } else if (req.user.role === 'super_admin') {
        return res.redirect('/superadmin/assets');
    }
    res.redirect('/portal');
});

/**
 * GET /employee/assets
 * Renders the dashboard page containing information about assets owned/assigned to the logged-in employee.
 */
app.get('/employee/assets', requireAuth, requireRole(['employee', 'admin', 'super_admin']), async (req, res) => {
    try {
        const emp_id = req.employee.id || 'none';
        
        // Retrieve assets owned by this specific employee
        const my_assets = await getEmployeeAssets(emp_id);
        
        // Fetch request count statistics (aggregating normal requests and pending Excel imports)
        const assetRequestRows = await query(
            `SELECT status, count(*) as count
             FROM requests
             WHERE employee_id = ?
             GROUP BY status`,
            [emp_id]
        );
        const asset_request_counts = { pending: 0, approved: 0, rejected: 0 };
        assetRequestRows.forEach(row => {
            if (row.status in asset_request_counts) asset_request_counts[row.status] = row.count;
        });

        // Fetch transfer count statistics
        const transferRequestRows = await query(
            `SELECT status, count(*) as count
             FROM transfers
             WHERE requested_by = ? OR from_employee_id = ? OR to_employee_id = ?
             GROUP BY status`,
            [req.user.id, emp_id, emp_id]
        );
        const transfer_request_counts = { pending: 0, approved: 0, rejected: 0 };
        transferRequestRows.forEach(row => {
            if (row.status === 'completed') {
                transfer_request_counts.approved += row.count;
            } else if (row.status in transfer_request_counts) {
                transfer_request_counts[row.status] = row.count;
            }
        });

        const pending_requests = asset_request_counts.pending;
        
        // Get recent requests and maintenance reports raised by the employee
        const my_requests = await query(`
            SELECT * FROM requests WHERE employee_id = ? ORDER BY requested_date DESC LIMIT 5
        `, [emp_id]);
        
        const my_issues = await query(`
            SELECT m.*, a.asset_tag FROM maintenance m JOIN assets a ON m.asset_id = a.id
            WHERE m.reported_by = ? ORDER BY m.reported_date DESC LIMIT 5
        `, [req.user.id]);

        return res.render('employee-dashboard.html', {
            employee: req.user,
            my_assets,
            my_requests,
            my_issues,
            stats: {
                total_assets: my_assets.length,
                pending_requests
            },
            asset_request_counts,
            transfer_request_counts
        });
    } catch (err) {
        console.error('Error loading employee assets:', err);
        res.status(500).send('Error loading employee assets');
    }
});

/**
 * GET /admin/assets
 * Renders the dashboard page containing overview stats of all active assets for admins.
 */
app.get('/admin/assets', requireAuth, requireRole(['admin']), async (req, res) => {
    try {
        const stats = {};
        stats.total_assets    = (await get(`SELECT count(*) as c FROM assets WHERE status NOT IN ('pending', 'rejected')`)).c;
        stats.assigned        = (await get(`SELECT count(*) as c FROM assets WHERE status='assigned'`)).c;
        stats.available       = (await get(`SELECT count(*) as c FROM assets WHERE status='available'`)).c;
        stats.maintenance     = (await get(`SELECT count(*) as c FROM assets WHERE status='maintenance'`)).c;
        stats.pending_requests= (await get(`SELECT count(*) as c FROM requests WHERE status='pending'`)).c;
        stats.warranty_expiring = (await get(
            `SELECT count(*) as c
             FROM assets a
             WHERE ${WARRANTY_ENABLED_EXPR}
               AND a.status NOT IN ('pending', 'rejected')
               AND CAST(julianday(${WARRANTY_DATE_EXPR}) - julianday('now') AS INTEGER) BETWEEN 0 AND 30`
        )).c;

        const recent_assets = await query(`
            SELECT a.asset_tag, a.brand, a.model, a.status, a.id, e.name as assigned_to_name
            FROM assets a LEFT JOIN employees e ON a.current_owner_id = e.id
            WHERE a.status NOT IN ('pending', 'rejected')
            ORDER BY a.created_at DESC LIMIT 5
        `);
        const recent_requests = await query(`
            SELECT r.id, r.request_type, r.category, r.status, r.requested_date, e.name as employee_name
            FROM requests r JOIN employees e ON r.employee_id = e.id
            WHERE r.status = 'pending'
            ORDER BY r.requested_date DESC LIMIT 5
        `);

        // Fetch department representation stats for visualization
        const department_stats_raw = await query(`
            SELECT CASE WHEN department IS NULL OR department = '' THEN 'Unknown' ELSE department END as name, count(*) as value
            FROM assets
            WHERE status NOT IN ('pending', 'rejected')
            GROUP BY name
            ORDER BY value DESC
            LIMIT 5
        `);
        let max_dept_value = 0;
        for (let d of department_stats_raw) {
            if (d.value > max_dept_value) max_dept_value = d.value;
        }
        const department_stats = department_stats_raw.map(d => ({
            ...d,
            percent: max_dept_value > 0 ? Math.round((d.value / max_dept_value) * 100) : 0
        }));

        // Fetch category counts and assign chart-color styling percentages
        const category_stats_raw = await query(`
            SELECT CASE WHEN category IS NULL OR category = '' THEN 'Unknown' ELSE category END as name, count(*) as value
            FROM assets
            WHERE status NOT IN ('pending', 'rejected')
            GROUP BY name
            ORDER BY value DESC
            LIMIT 6
        `);
        const colors = ['var(--accent-amber)', 'var(--accent-ice)', 'var(--status-warn)', 'var(--status-active)', 'var(--border-glow)', 'var(--text-disabled)'];
        let current_percent_sum = 0;
        const category_stats = category_stats_raw.map((c, i) => {
            let pct = stats.total_assets > 0 ? Math.round((c.value / stats.total_assets) * 100) : 0;
            let start_pct = current_percent_sum;
            current_percent_sum += pct;
            return {
                ...c,
                color: colors[i % colors.length],
                percent: pct,
                start_pct: start_pct,
                end_pct: current_percent_sum
            };
        });

        res.render('dashboard.html', { stats, recent_assets, recent_requests, department_stats, category_stats });
    } catch (err) {
        console.error('Error loading admin dashboard:', err);
        res.status(500).send('Error loading dashboard');
    }
});

/**
 * GET /superadmin/assets
 * Renders the dashboard page containing overview stats of all active assets for super_admins.
 */
app.get('/superadmin/assets', requireAuth, requireRole(['super_admin']), async (req, res) => {
    try {
        const stats = {};
        stats.total_assets    = (await get(`SELECT count(*) as c FROM assets WHERE status NOT IN ('pending', 'rejected')`)).c;
        stats.assigned        = (await get(`SELECT count(*) as c FROM assets WHERE status='assigned'`)).c;
        stats.available       = (await get(`SELECT count(*) as c FROM assets WHERE status='available'`)).c;
        stats.maintenance     = (await get(`SELECT count(*) as c FROM assets WHERE status='maintenance'`)).c;
        stats.pending_requests= (await get(`SELECT count(*) as c FROM requests WHERE status='pending'`)).c;
        stats.warranty_expiring = (await get(
            `SELECT count(*) as c
             FROM assets a
             WHERE ${WARRANTY_ENABLED_EXPR}
               AND a.status NOT IN ('pending', 'rejected')
               AND CAST(julianday(${WARRANTY_DATE_EXPR}) - julianday('now') AS INTEGER) BETWEEN 0 AND 30`
        )).c;

        const recent_assets = await query(`
            SELECT a.asset_tag, a.brand, a.model, a.status, a.id, e.name as assigned_to_name
            FROM assets a LEFT JOIN employees e ON a.current_owner_id = e.id
            WHERE a.status NOT IN ('pending', 'rejected')
            ORDER BY a.created_at DESC LIMIT 5
        `);
        const recent_requests = await query(`
            SELECT r.id, r.request_type, r.category, r.status, r.requested_date, e.name as employee_name
            FROM requests r JOIN employees e ON r.employee_id = e.id
            WHERE r.status = 'pending'
            ORDER BY r.requested_date DESC LIMIT 5
        `);

        // Fetch department representation stats for visualization
        const department_stats_raw = await query(`
            SELECT CASE WHEN department IS NULL OR department = '' THEN 'Unknown' ELSE department END as name, count(*) as value
            FROM assets
            WHERE status NOT IN ('pending', 'rejected')
            GROUP BY name
            ORDER BY value DESC
            LIMIT 5
        `);
        let max_dept_value = 0;
        for (let d of department_stats_raw) {
            if (d.value > max_dept_value) max_dept_value = d.value;
        }
        const department_stats = department_stats_raw.map(d => ({
            ...d,
            percent: max_dept_value > 0 ? Math.round((d.value / max_dept_value) * 100) : 0
        }));

        // Fetch category counts and assign chart-color styling percentages
        const category_stats_raw = await query(`
            SELECT CASE WHEN category IS NULL OR category = '' THEN 'Unknown' ELSE category END as name, count(*) as value
            FROM assets
            WHERE status NOT IN ('pending', 'rejected')
            GROUP BY name
            ORDER BY value DESC
            LIMIT 6
        `);
        const colors = ['var(--accent-amber)', 'var(--accent-ice)', 'var(--status-warn)', 'var(--status-active)', 'var(--border-glow)', 'var(--text-disabled)'];
        let current_percent_sum = 0;
        const category_stats = category_stats_raw.map((c, i) => {
            let pct = stats.total_assets > 0 ? Math.round((c.value / stats.total_assets) * 100) : 0;
            let start_pct = current_percent_sum;
            current_percent_sum += pct;
            return {
                ...c,
                color: colors[i % colors.length],
                percent: pct,
                start_pct: start_pct,
                end_pct: current_percent_sum
            };
        });

        res.render('dashboard.html', { stats, recent_assets, recent_requests, department_stats, category_stats });
    } catch (err) {
        console.error('Error loading superadmin dashboard:', err);
        res.status(500).send('Error loading dashboard');
    }
});

// ============================================================
// Inventory & Asset CRUD
// ============================================================

/**
 * GET /warranty-lists
 * Renders list of active assets that have defined, active, or expiring warranties.
 */
app.get('/warranty-lists', requireAuth, requireRole(['admin', 'super_admin']), async (req, res) => {
    try {
        const user = req.user || res.locals.user;
        const q = req.query.q || '';
        const department = req.query.department || '';

        let sql = `
            SELECT a.id, a.asset_tag, a.brand, a.model, a.department, a.purchase_date,
                   ${WARRANTY_DATE_EXPR} as warranty_date,
                   e.name as assigned_to_name,
                   CAST(julianday(${WARRANTY_DATE_EXPR}) - julianday('now') AS INTEGER) as days_remaining
            FROM assets a
            LEFT JOIN employees e ON a.current_owner_id = e.id
            WHERE ${WARRANTY_ENABLED_EXPR}
              AND a.status NOT IN ('pending', 'rejected')
        `;

        let params = [];
        if (q) {
            sql += " AND (a.asset_tag LIKE ? OR a.model LIKE ? OR e.name LIKE ?)";
            const term = '%' + q + '%';
            params.push(term, term, term);
        }
        if (department) {
            sql += " AND a.department = ?";
            params.push(department);
        }

        // Default sort: soonest-expiring first
        sql += ` ORDER BY ${WARRANTY_DATE_EXPR} ASC`;

        const assets = await query(sql, params);

        // Group assets by warranty timing ranges
        assets.forEach(a => {
            if (a.days_remaining < 0) {
                a.warranty_status = 'expired';
            } else if (a.days_remaining <= 30) {
                a.warranty_status = 'expiring_soon';
            } else {
                a.warranty_status = 'active';
            }
        });

        const departments = await query('SELECT DISTINCT department FROM employees WHERE department IS NOT NULL');
        
        res.render('warranty-lists.html', {
            assets,
            searchQuery: q,
            selectedDept: department,
            departments,
            path: '/warranty-lists',
            user
        });
    } catch (err) {
        console.error("Error in /warranty-lists:", err);
        renderError(res, 500, "Server Error", "Could not fetch warranty lists.");
    }
});

/**
 * GET /api/warranty-status
 * API endpoint to fetch active warranties, filtered by search query and department.
 */
app.get('/api/warranty-status', requireAuth, requireRole(['admin', 'super_admin']), async (req, res) => {
    try {
        const q = req.query.q || '';
        const department = req.query.department || '';

        let sql = `
            SELECT a.id, a.asset_tag, a.brand, a.model, a.department, a.purchase_date,
                   ${WARRANTY_DATE_EXPR} as warranty_date,
                   e.name as assigned_to_name,
                   CAST(julianday(${WARRANTY_DATE_EXPR}) - julianday('now') AS INTEGER) as days_remaining
            FROM assets a
            LEFT JOIN employees e ON a.current_owner_id = e.id
            WHERE ${WARRANTY_ENABLED_EXPR}
              AND a.status NOT IN ('pending', 'rejected')
        `;

        let params = [];
        if (q) {
            sql += " AND (a.asset_tag LIKE ? OR a.model LIKE ? OR e.name LIKE ?)";
            const term = '%' + q + '%';
            params.push(term, term, term);
        }
        if (department) {
            sql += " AND a.department = ?";
            params.push(department);
        }

        sql += ` ORDER BY ${WARRANTY_DATE_EXPR} ASC`;

        const assets = await query(sql, params);
        
        const mappedAssets = assets.map(a => {
            let status = 'active';
            if (a.days_remaining < 0) status = 'expired';
            else if (a.days_remaining <= 30) status = 'expiring_soon';
            
            return {
                id: a.id,
                asset_tag: a.asset_tag,
                name: `${a.brand} ${a.model}`,
                assigned_to_name: a.assigned_to_name || 'Unassigned',
                department: a.department || '-',
                purchase_date: a.purchase_date,
                warranty_date: a.warranty_date,
                days_remaining: a.days_remaining,
                status: status
            };
        });
        
        res.json(mappedAssets);
    } catch (err) {
        res.status(500).json({ error: "Internal error" });
    }
});

/**
 * GET /api/dashboard-stats
 * API endpoint to retrieve all dashboard statistics in JSON format.
 */
app.get('/api/dashboard-stats', requireAuth, requireRole(['admin', 'super_admin']), async (req, res) => {
    try {
        const stats = {};
        stats.total_assets    = (await get(`SELECT count(*) as c FROM assets WHERE status NOT IN ('pending', 'rejected')`)).c;
        stats.assigned        = (await get(`SELECT count(*) as c FROM assets WHERE status='assigned'`)).c;
        stats.available       = (await get(`SELECT count(*) as c FROM assets WHERE status='available'`)).c;
        stats.maintenance     = (await get(`SELECT count(*) as c FROM assets WHERE status='maintenance'`)).c;
        stats.pending_requests= (await get(`SELECT count(*) as c FROM requests WHERE status='pending'`)).c;
        stats.warranty_expiring = (await get(
            `SELECT count(*) as c
             FROM assets a
             WHERE ${WARRANTY_ENABLED_EXPR}
               AND a.status NOT IN ('pending', 'rejected')
               AND CAST(julianday(${WARRANTY_DATE_EXPR}) - julianday('now') AS INTEGER) BETWEEN 0 AND 30`
        )).c;
        res.json(stats);
    } catch (err) {
        console.error("Error in /api/dashboard-stats:", err);
        res.status(500).json({ error: "Internal error" });
    }
});

/**
 * GET /inventory
 * Renders the general IT inventory list. Supports search, category, status, department, and location filtering.
 * Implements pagination with pageSize = 25. Employees are restricted to viewing only their assigned assets.
 */
app.get('/inventory', requireAuth, async (req, res) => {
    const { search, category, status, department, location } = req.query;
    const requestedPage = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = 25;

    let sql = `
        SELECT a.*, e.name as assigned_to_name
        FROM assets a LEFT JOIN employees e ON a.current_owner_id = e.id
        WHERE a.status NOT IN ('pending', 'rejected')
    `;
    const params = [];
    
    // Authorization filter: limit results for employee users
    if (req.user.role === 'employee') {
        sql += ` AND a.current_owner_id = ?`;
        params.push(req.employee.id);
    }
    if (search) {
        sql += ` AND (a.brand LIKE ? OR a.model LIKE ? OR a.asset_tag LIKE ?)`;
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    if (category)   { sql += ` AND a.category = ?`;   params.push(category); }
    if (status)     { sql += ` AND a.status = ?`;     params.push(status); }
    if (department) { sql += ` AND a.department = ?`; params.push(department); }
    if (location)   { sql += ` AND a.location = ?`;   params.push(location); }
    
    // Pagination calculation
    const { count: total } = await get(`SELECT COUNT(*) as count FROM (${sql}) filtered_assets`, params);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, totalPages);
    sql += ` ORDER BY a.created_at DESC, a.asset_tag DESC LIMIT ? OFFSET ?`;
    params.push(pageSize, (page - 1) * pageSize);

    const rawAssets = await query(sql, params);
    const assets = rawAssets.map(a => ({
        ...a,
        id: a.id,
        name: `${a.brand} ${a.model}`,
        tag: a.asset_tag,
        category: a.category,
        status: a.status,
        department: a.department,
        location: a.location,
        assigned_employee: a.assigned_to_name ? { name: a.assigned_to_name } : null
    }));

    // Fetch filters for sidebar selection dropdowns
    const categories  = await query(`SELECT DISTINCT category  FROM assets ORDER BY category`);
    const departments = await query(`SELECT DISTINCT department FROM assets ORDER BY department`);
    const locations   = await query(`SELECT DISTINCT location   FROM assets ORDER BY location`);
    
    const inventoryQuery = new URLSearchParams();
    for (const [key, value] of Object.entries({ search, category, status, department, location })) {
        if (value) inventoryQuery.set(key, value);
    }
    const pageUrl = (targetPage) => {
        const nextQuery = new URLSearchParams(inventoryQuery);
        nextQuery.set('page', String(targetPage));
        return `/inventory?${nextQuery.toString()}`;
    };

    res.render('inventory.html', {
        assets,
        filters: { search: search || '', category: category || '', status: status || '', department: department || '', location: location || '' },
        categories,
        departments,
        locations,
        total,
        page,
        pageSize,
        totalPages,
        previousPageUrl: page > 1 ? pageUrl(page - 1) : null,
        nextPageUrl: page < totalPages ? pageUrl(page + 1) : null,
        user: req.user
    });
});

/**
 * GET /inventory/export
 * Exports inventory records to Excel workbook and triggers direct browser download.
 */
app.get('/inventory/export', requireAuth, async (req, res) => {
    try {
        let exportSql = `
            SELECT a.*, e.name as current_owner_name
            FROM assets a
            LEFT JOIN employees e ON a.current_owner_id = e.id
            WHERE a.status NOT IN ('pending', 'rejected')`;
        const exportParams = [];
        if (req.user.role === 'employee') {
            exportSql += ` AND a.current_owner_id = ?`;
            exportParams.push(req.employee.id || 'none');
        }
        exportSql += ` ORDER BY a.asset_tag ASC`;
        const assets = await query(exportSql, exportParams);

        if (!assets || assets.length === 0) {
            return res.status(404).send('No assets found to export.');
        }

        const headers = ['Asset Tag', 'Brand', 'Model', 'Serial Number', 'Category', 'Department', 'Location', 'Status', 'Current Owner', 'Purchase Date', 'Warranty Date', 'Purchase Cost'];
        let csvContent = headers.join(',') + '\n';

        assets.forEach(asset => {
            const row = [
                asset.asset_tag,
                asset.brand,
                asset.model,
                asset.serial_number,
                asset.category,
                asset.department,
                asset.location,
                asset.status,
                asset.current_owner_name || '',
                asset.purchase_date || '',
                asset.warranty_date || '',
                asset.purchase_cost || ''
            ].map(val => {
                let str = String(val || '').replace(/"/g, '""').replace(/[\r\n]+/g, ' ');
                return `"${str}"`;
            });
            csvContent += row.join(',') + '\n';
        });

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename="inventory_assets.csv"');
        res.send(csvContent);
    } catch (err) {
        console.error('Export inventory error:', err);
        res.status(500).send('Error exporting inventory data');
    }
});


// ============================================================
/**
 * GET /assets/import-template
 * Generates and downloads a standardized blank Excel template for bulk asset importing.
 */
app.get('/assets/import-template', requireAuth, async (req, res) => {
    const ws_data = [
        ['asset_tag', 'brand', 'model', 'serial_number', 'category', 'department', 'location', 'purchase_date', 'warranty_date', 'purchase_cost', 'status', 'sl_no', 'monitor_make', 'monitor_serial_no', 'asset_owner_pl_no', 'asset_usage_status', 'in_warranty_status', 'workstation_serial_no', 'host_name', 'group_name', 'division', 'user_name', 'designation', 'ip_address', 'mac_address', 'network_type', 'drona_domain', 'os_version', 'antivirus_status', 'usb_status', 'admin_privilege', 'owner_email']
    ];
    const buf = await buildExcelBuffer('Template', ws_data);
    res.setHeader('Content-Disposition', 'attachment; filename="asset_import_template.xlsx"');
    res.setHeader('Content-Type', EXCEL_MIME);
    res.send(buf);
});

/**
 * POST /assets/import
 * Processes uploaded Excel worksheets. Performs data validation on tags/serial numbers, 
 * maps owners via emails, and stages records into a 'pending' state inside a transaction block.
 */
app.post('/assets/import', requireAuth, upload.single('excel_file'), async (req, res) => {
    if (!req.file || path.extname(req.file.originalname).toLowerCase() !== '.xlsx') {
        return res.render('assets-new.html', { error: 'Please upload a valid Excel (.xlsx) file.', values: {}, req, importSummary: null });
    }

    let rows = [];
    try {
        ({ rows } = await parseExcelRows(req.file.buffer));
        if (rows.length > 5000) {
            return res.render('assets-new.html', { error: 'Excel imports are limited to 5,000 rows.', values: {}, req, importSummary: null });
        }
    } catch (err) {
        return res.render('assets-new.html', { error: 'Failed to parse Excel file.', values: {}, req, importSummary: null });
    }

    let importedCount = 0;
    let skippedCount = 0;
    let skippedReasons = [];

    const formatDate = (dateVal) => {
        if (dateVal instanceof Date && !isNaN(dateVal)) {
            return dateVal.toISOString().split('T')[0];
        }
        return dateVal || null;
    };

    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const rowNum = i + 2; // 1 for header, 1 for 0-index

        let { 
            asset_tag, brand, model, serial_number, category, department, location, purchase_date, warranty_date, purchase_cost, status,
            sl_no, monitor_make, monitor_serial_no, asset_owner_pl_no, asset_usage_status, in_warranty_status,
            system_serial_no, workstation_serial_no, host_name, group_name, division, user_name, designation, ip_address, mac_address,
            network_type, drona_domain, os_version, antivirus_status, usb_status, admin_privilege, owner_email
        } = row;

        workstation_serial_no = workstation_serial_no || system_serial_no;
        if (category === 'System') category = 'Workstation';

        asset_tag = asset_tag ? String(asset_tag).trim() : '';
        serial_number = serial_number ? String(serial_number).trim() : '';

        // Format dates correctly from Excel serials/JS Dates
        purchase_date = formatDate(purchase_date);
        warranty_date = formatDate(warranty_date);

        // Enforce mandatory identifiers
        if (!asset_tag) {
            skippedCount++;
            skippedReasons.push(`Row ${rowNum}: Missing asset_tag`);
            continue;
        }

        if (!serial_number) {
            skippedCount++;
            skippedReasons.push(`Row ${rowNum}: Missing mandatory fields (serial_number)`);
            continue;
        }

        try {
            await transaction(async (tx) => {
                // Check for duplicate asset tags or serial numbers
                const existingTag = await tx.get(`SELECT id FROM assets WHERE asset_tag = ?`, [asset_tag]);
                if (existingTag) {
                    throw new Error(`Asset tag ${asset_tag} already exists`);
                }

                const existingSerial = await tx.get(`SELECT id FROM assets WHERE serial_number = ?`, [serial_number]);
                if (existingSerial) {
                    throw new Error(`Serial number ${serial_number} already exists`);
                }

                let current_owner_id = null;
                const source_type = req.user.role === 'employee' ? 'excel_import_employee' : 'excel_import';
                const justification = req.user.role === 'employee' 
                    ? `Imported from Excel by employee: ${asset_tag}` 
                    : `Imported from Excel: ${asset_tag}`;

                if (req.user.role === 'employee') {
                    current_owner_id = req.employee.id;
                } else {
                    // Resolve owner relation via normalized key columns
                    const normRow = {};
                    for (const k of Object.keys(row)) {
                        const normKey = k.toLowerCase().replace(/[\s_-]+/g, '');
                        normRow[normKey] = row[k];
                    }

                    const rawId = normRow.assetownerplno || normRow.employeeid || normRow.plno;
                    const rawEmail = normRow.owneremail || normRow.employeeemail || normRow.email;
                    const rawName = normRow.username || normRow.fullname || normRow.employeename || normRow.assetownername;

                    if (rawId) {
                        const idStr = String(rawId).trim();
                        const emp = await tx.get(`SELECT id FROM employees WHERE employee_no = ?`, [idStr]);
                        if (emp) current_owner_id = emp.id;
                    }

                    if (!current_owner_id && rawEmail) {
                        const emailStr = String(rawEmail).trim();
                        const emp = await tx.get(`SELECT id FROM employees WHERE LOWER(email) = LOWER(?)`, [emailStr]);
                        if (emp) current_owner_id = emp.id;
                    }

                    if (!current_owner_id && rawName) {
                        const nameStr = String(rawName).trim();
                        let emps = await tx.query(`SELECT id FROM employees WHERE LOWER(name) = LOWER(?)`, [nameStr]);
                        if (!emps || emps.length === 0) {
                            emps = await tx.query(`SELECT e.id FROM employees e JOIN users u ON e.user_id = u.id WHERE LOWER(u.username) = LOWER(?)`, [nameStr]);
                        }
                        
                        if (emps && emps.length === 1) {
                            current_owner_id = emps[0].id;
                        } else if (emps && emps.length > 1) {
                            throw new Error(`Multiple employees match name/username '${nameStr}'. Cannot resolve deterministically.`);
                        }
                    }

                    if (!current_owner_id) {
                        skippedReasons.push(`Row ${rowNum} Warning: Owner not resolved for asset ${asset_tag}. Staged as NULL owner.`);
                    }
                }

                const id = uuidv4();
                const { hasWarrantyValue, warrantyExpiryValue } = normalizeWarrantyFields({
                    hasWarranty: in_warranty_status ? (String(in_warranty_status).trim().toLowerCase() === 'yes' ? 1 : 0) : 0,
                    warrantyExpiryDate: warranty_date || null,
                    warranty_date: warranty_date || null,
                    in_warranty_status: in_warranty_status || ''
                });

                // Insert into assets staged with 'pending' status
                await tx.run(
                    `INSERT INTO assets (id, asset_tag, brand, model, serial_number, category, purchase_date, warranty_date, purchase_cost, department, location, status,
                    sl_no, monitor_make, monitor_serial_no, asset_owner_pl_no, asset_usage_status, in_warranty_status,
                    workstation_serial_no, host_name, group_name, division, user_name, designation, ip_address, mac_address,
                    network_type, drona_domain, os_version, antivirus_status, usb_status, admin_privilege, current_owner_id, hasWarranty, warrantyExpiryDate, source_type, source_user_id)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?, ?,?,?,?,?,?, ?,?,?,?,?,?,?,?, ?,?,?,?,?,?, ?, ?, ?, ?, ?)`,
                    [id, asset_tag, brand || 'Unknown', model || 'Unknown', serial_number, category || 'Other',
                     purchase_date || null, warranty_date || null,
                     parseFloat(purchase_cost) || 0, department || 'Unknown', location || 'Unknown', 'pending',
                     sl_no, monitor_make, monitor_serial_no, asset_owner_pl_no, asset_usage_status, in_warranty_status,
                     workstation_serial_no || null, host_name, group_name, division, user_name, designation, ip_address, mac_address,
                     network_type, drona_domain, os_version, antivirus_status, usb_status, admin_privilege, current_owner_id, hasWarrantyValue, warrantyExpiryValue, source_type, req.user.id]
                );

                if (current_owner_id) {
                    const reqId = uuidv4();
                    await tx.run(
                        `INSERT INTO requests (id, employee_id, request_type, category, justification, status, fulfilled_asset_id)
                         VALUES (?, ?, 'Excel Import', ?, ?, 'pending', ?)`,
                        [reqId, current_owner_id, category || 'Other', justification, id]
                    );
                    await tx.run(
                        `INSERT INTO approvals (id, request_id, request_type, status)
                         VALUES (?, ?, 'Excel Import', 'pending')`,
                        [uuidv4(), reqId]
                    );
                }

                await tx.run(
                    `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) VALUES (?,?,?,?,?)`,
                    [uuidv4(), id, 'Imported', `Asset ${asset_tag} imported from Excel.`, req.user.id]
                );
            });
            importedCount++;
        } catch (err) {
            skippedCount++;
            skippedReasons.push(`Row ${rowNum}: ${err.message}`);
        }
    }

    if (req.headers.referer && req.headers.referer.includes('/portal')) {
        return res.redirect(`/portal?success=${encodeURIComponent(`Imported ${importedCount} assets. Skipped ${skippedCount}.`)}`);
    }

    res.render('assets-new.html', { 
        error: null, 
        values: {}, 
        req, 
        importSummary: { importedCount, skippedCount, skippedReasons }
    });
});

/**
 * GET /pending-imports
 * Renders the dashboard page containing staged bulk asset imports awaiting approval.
 */
app.get('/pending-imports', requireAuth, requireAdmin, async (req, res) => {
    try {
        const assets = await query(`
            SELECT a.*, e.name as assigned_to_name
            FROM assets a
            LEFT JOIN employees e ON a.current_owner_id = e.id
            WHERE a.status = 'pending'
            ORDER BY a.purchase_date DESC
        `);
        res.render('pending-imports.html', { req, user: req.user, assets, activePage: 'pending-imports' });
    } catch (err) {
        console.error('Error fetching pending imports:', err);
        res.render('error.html', { message: 'Internal Server Error' });
    }
});

/**
 * POST /pending-imports/:id/approve
 * Approves a single staged asset import. Transitions status to 'assigned' or 'available' and writes to audit log.
 */
app.post('/pending-imports/:id/approve', requireAuth, requireAdmin, async (req, res) => {
    try {
        await transaction(async (tx) => {
            const asset = await tx.get(`SELECT * FROM assets WHERE id = ? AND status = 'pending'`, [req.params.id]);
            if (!asset) return;

            const newStatus = asset.current_owner_id ? 'assigned' : 'available';
            await tx.run(
                `UPDATE assets SET status = ? WHERE id = ?`,
                [newStatus, asset.id]
            );

            await tx.run(
                `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) VALUES (?,?,?,?,?)`,
                [uuidv4(), asset.id, 'Import Approved', 'Excel import was approved by admin.', req.user.id]
            );

            if (asset.current_owner_id) {
                const reqRow = await tx.get(`SELECT id FROM requests WHERE fulfilled_asset_id = ?`, [asset.id]);
                if (!reqRow) {
                    const reqId = uuidv4();
                    await tx.run(
                        `INSERT INTO requests (id, employee_id, request_type, category, justification, status, fulfilled_asset_id, decided_by, decision_date)
                         VALUES (?, ?, 'Excel Import', ?, ?, 'approved', ?, ?, CURRENT_TIMESTAMP)`,
                        [reqId, asset.current_owner_id, asset.category || 'Other', `Imported from Excel: ${asset.asset_tag}`, asset.id, req.user.id]
                    );
                    await tx.run(
                        `INSERT INTO approvals (id, request_id, request_type, status, decided_by, decided_date)
                         VALUES (?, ?, 'Excel Import', 'approved', ?, CURRENT_TIMESTAMP)`,
                        [uuidv4(), reqId, req.user.id]
                    );
                } else {
                    await tx.run(
                        `UPDATE requests 
                         SET status = 'approved', decided_by = ?, decision_date = CURRENT_TIMESTAMP
                         WHERE id = ?`,
                        [req.user.id, reqRow.id]
                    );
                    await tx.run(
                        `UPDATE approvals
                         SET status = 'approved', decided_by = ?, decided_date = CURRENT_TIMESTAMP
                         WHERE request_id = ?`,
                        [req.user.id, reqRow.id]
                    );
                }
            }
        });
        res.redirect('/pending-imports');
    } catch (err) {
        console.error('Error approving import:', err);
        res.render('error.html', { message: 'Internal Server Error' });
    }
});

/**
 * POST /pending-imports/:id/reject
 * Rejects a single staged asset import. Deletes records from assets & history and archives details.
 */
app.post('/pending-imports/:id/reject', requireAuth, requireAdmin, async (req, res) => {
    try {
        await transaction(async (tx) => {
            const asset = await tx.get(`SELECT * FROM assets WHERE id = ? AND status = 'pending'`, [req.params.id]);
            if (!asset) return;

            await tx.run(
                ASSET_ARCHIVE_INSERT_SQL,
                buildAssetArchiveValues({ ...asset, source_type: asset.source_type || 'excel_import' }, req.user.id, 'Import Rejected by Admin')
            );
            await tx.run(`DELETE FROM asset_history WHERE asset_id = ?`, [req.params.id]);
            
            if (asset.current_owner_id) {
                const reqRow = await tx.get(`SELECT id FROM requests WHERE fulfilled_asset_id = ?`, [asset.id]);
                if (reqRow) {
                    await tx.run(
                        `UPDATE requests 
                         SET status = 'rejected', decided_by = ?, decision_date = CURRENT_TIMESTAMP 
                         WHERE id = ?`,
                        [req.user.id, reqRow.id]
                    );
                    await tx.run(
                        `UPDATE approvals
                         SET status = 'rejected', decided_by = ?, decided_date = CURRENT_TIMESTAMP
                         WHERE request_id = ?`,
                        [req.user.id, reqRow.id]
                    );
                }
            }

            await tx.run(`DELETE FROM assets WHERE id = ?`, [req.params.id]);
        });
        res.redirect('/pending-imports');
    } catch (err) {
        console.error('Error rejecting import:', err);
        res.render('error.html', { message: 'Internal Server Error' });
    }
});

/**
 * POST /pending-imports/approve-all
 * Bulk approves all staged pending imports currently in the system.
 */
app.post('/pending-imports/approve-all', requireAuth, requireAdmin, async (req, res) => {
    try {
        await transaction(async (tx) => {
            const pendingAssets = await tx.query(`SELECT * FROM assets WHERE status = 'pending'`);
            for (const asset of pendingAssets) {
                const newStatus = asset.current_owner_id ? 'assigned' : 'available';
                await tx.run(
                    `UPDATE assets SET status = ? WHERE id = ?`,
                    [newStatus, asset.id]
                );
                await tx.run(
                    `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) VALUES (?,?,?,?,?)`,
                    [uuidv4(), asset.id, 'Import Approved', 'Excel import was approved by admin (bulk).', req.user.id]
                );

                if (asset.current_owner_id) {
                    const reqRow = await tx.get(`SELECT id FROM requests WHERE fulfilled_asset_id = ?`, [asset.id]);
                    if (!reqRow) {
                        const reqId = uuidv4();
                        await tx.run(
                            `INSERT INTO requests (id, employee_id, request_type, category, justification, status, fulfilled_asset_id, decided_by, decision_date)
                             VALUES (?, ?, 'Excel Import', ?, ?, 'approved', ?, ?, CURRENT_TIMESTAMP)`,
                            [reqId, asset.current_owner_id, asset.category || 'Other', `Imported from Excel: ${asset.asset_tag}`, asset.id, req.user.id]
                        );
                        await tx.run(
                            `INSERT INTO approvals (id, request_id, request_type, status, decided_by, decided_date)
                             VALUES (?, ?, 'Excel Import', 'approved', ?, CURRENT_TIMESTAMP)`,
                            [uuidv4(), reqId, req.user.id]
                        );
                    } else {
                        await tx.run(
                            `UPDATE requests 
                             SET status = 'approved', decided_by = ?, decision_date = CURRENT_TIMESTAMP
                             WHERE id = ?`,
                            [req.user.id, reqRow.id]
                        );
                        await tx.run(
                            `UPDATE approvals
                             SET status = 'approved', decided_by = ?, decided_date = CURRENT_TIMESTAMP
                             WHERE request_id = ?`,
                            [req.user.id, reqRow.id]
                        );
                    }
                }
            }
        });
        res.redirect('/pending-imports');
    } catch (err) {
        console.error('Error approving all imports:', err);
        res.render('error.html', { message: 'Internal Server Error' });
    }
});

app.post('/pending-imports/reject-all', requireAuth, requireAdmin, async (req, res) => {
    try {
        await transaction(async (tx) => {
            const pendingAssets = await tx.query(`SELECT * FROM assets WHERE status = 'pending'`);
            for (const asset of pendingAssets) {
                await tx.run(
                    ASSET_ARCHIVE_INSERT_SQL,
                    buildAssetArchiveValues({ ...asset, source_type: asset.source_type || 'excel_import' }, req.user.id, 'Import Rejected by Admin (bulk)')
                );
                await tx.run(`DELETE FROM asset_history WHERE asset_id = ?`, [asset.id]);
                
                if (asset.current_owner_id) {
                    const reqRow = await tx.get(`SELECT id FROM requests WHERE fulfilled_asset_id = ?`, [asset.id]);
                    if (reqRow) {
                        await tx.run(
                            `UPDATE requests 
                             SET status = 'rejected', decided_by = ?, decision_date = CURRENT_TIMESTAMP 
                             WHERE id = ?`,
                            [req.user.id, reqRow.id]
                        );
                        await tx.run(
                            `UPDATE approvals
                             SET status = 'rejected', decided_by = ?, decided_date = CURRENT_TIMESTAMP
                             WHERE request_id = ?`,
                            [req.user.id, reqRow.id]
                        );
                    }
                }

                await tx.run(`DELETE FROM assets WHERE id = ?`, [asset.id]);
            }
        });
        res.redirect('/pending-imports');
    } catch (err) {
        console.error('Error rejecting all imports:', err);
        res.render('error.html', { message: 'Internal Server Error' });
    }
});

// Add Asset form
app.get('/assets/new', requireAuth, (req, res) => {
    res.render('assets-new.html', { error: null, values: {}, req });
});

// Create Asset
app.post('/assets', requireAuth, async (req, res) => {
    let { 
        asset_tag, brand, model, serial_number, category, department, location, purchase_date, warranty_date, purchase_cost, status,
        sl_no, monitor_make, monitor_serial_no, asset_owner_pl_no, asset_usage_status, in_warranty_status,
        workstation_serial_no, system_serial_no, host_name, group_name, division, user_name, designation, ip_address, mac_address,
        network_type, drona_domain, os_version, antivirus_status, usb_status, admin_privilege,
        hasWarranty, warrantyExpiryDate
    } = req.body;
    
    workstation_serial_no = workstation_serial_no || system_serial_no;
    asset_tag = asset_tag ? asset_tag.trim() : '';
    serial_number = serial_number ? serial_number.trim() : '';

    try {
        if (req.user.role === 'employee') {
            const justification = req.body.justification;
            if (!category || !justification) {
                return res.render('assets-new.html', { error: 'Category and justification are required to submit an asset request.', values: req.body, req });
            }

            const reqId = uuidv4();
            const requestDetails = [
                `Brand: ${brand || 'N/A'}`,
                `Model: ${model || 'N/A'}`,
                `Serial: ${serial_number || 'N/A'}`,
                `Department: ${department || req.employee.department || 'N/A'}`,
                `Location: ${location || 'N/A'}`,
                `Usage: ${asset_usage_status || 'N/A'}`,
                `Warranty: ${in_warranty_status || 'N/A'}`
            ].join(' | ');

            await run(
                `INSERT INTO requests (id, employee_id, request_type, category, justification, status) VALUES (?, ?, ?, ?, ?, 'pending')`,
                [reqId, req.employee.id, 'Asset Request', category, requestDetails]
            );
            await run(
                `INSERT INTO approvals (id, request_id, request_type, status) VALUES (?, ?, ?, 'pending')`,
                [uuidv4(), reqId, 'Asset Request']
            );
            return res.redirect('/requests');
        }

        if (!brand || !model) {
            return res.render('assets-new.html', { error: 'Brand and model are required.', values: req.body, req });
        }

        if (category === 'Workstation') {
            if (!monitor_make || !String(monitor_make).trim()) {
                return res.render('assets-new.html', { error: `Monitor Model is required for ${category}.`, values: req.body, req });
            }
            if (!monitor_serial_no || !String(monitor_serial_no).trim()) {
                return res.render('assets-new.html', { error: `Monitor Sl.No is required for ${category}.`, values: req.body, req });
            }
        }

        if (!asset_tag) {
            const last = await get(`SELECT asset_tag FROM assets WHERE asset_tag LIKE 'AST-%' ORDER BY CAST(SUBSTR(asset_tag, 5) AS INTEGER) DESC LIMIT 1`);
            let num = last ? parseInt(last.asset_tag.replace('AST-', ''), 10) : 999;
            if (isNaN(num)) num = 999;
            asset_tag = `AST-${num + 1}`;
        } else {
            const existingTag = await get(`SELECT id FROM assets WHERE asset_tag = ?`, [asset_tag]);
            if (existingTag) {
                return res.render('assets-new.html', { error: 'Asset tag already exists. Leave it blank to auto-generate one, or enter a different tag.', values: req.body, req });
            }
        }
        
        if (serial_number) {
            const existingSerial = await get(`SELECT id FROM assets WHERE serial_number = ?`, [serial_number]);
            if (existingSerial) {
                return res.render('assets-new.html', { error: 'Serial number already exists. Please enter a different serial number.', values: req.body, req });
            }
        }

        let current_owner_id = null;
        if (req.body.owner_email) {
            const emp = await get(`SELECT id FROM employees WHERE email = ?`, [String(req.body.owner_email).trim()]);
            if (emp) current_owner_id = emp.id;
        }
        if (!current_owner_id && req.body.employee_id) {
            const emp = await get(`SELECT id FROM employees WHERE id = ?`, [String(req.body.employee_id).trim()]);
            if (emp) current_owner_id = emp.id;
        }
        if (!current_owner_id && user_name) {
            const emp = await get(`SELECT id FROM employees WHERE name = ?`, [String(user_name).trim()]);
            if (emp) current_owner_id = emp.id;
        }

        let final_status = status || 'available';
        if (current_owner_id && (!status || status === 'available' || status === 'pending')) {
            final_status = 'assigned';
        }
        const { hasWarrantyValue, warrantyExpiryValue } = normalizeWarrantyFields({
            hasWarranty,
            warrantyExpiryDate,
            warranty_date,
            in_warranty_status
        });

        const id = uuidv4();
        
        await transaction(async (tx) => {
            await tx.run(
                `INSERT INTO assets (id, asset_tag, brand, model, serial_number, category, purchase_date, warranty_date, purchase_cost, department, location, status,
                sl_no, monitor_make, monitor_serial_no, asset_owner_pl_no, asset_usage_status, in_warranty_status,
                workstation_serial_no, host_name, group_name, division, user_name, designation, ip_address, mac_address,
                network_type, drona_domain, os_version, antivirus_status, usb_status, admin_privilege, current_owner_id, hasWarranty, warrantyExpiryDate)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?, ?,?,?,?,?,?, ?,?,?,?,?,?,?,?, ?,?,?,?,?,?, ?, ?, ?)`,
                [id, asset_tag, brand, model, serial_number, category,
                 purchase_date || null, warranty_date || null,
                 parseFloat(purchase_cost) || 0, department, location, final_status,
                 sl_no, monitor_make, monitor_serial_no, asset_owner_pl_no, asset_usage_status, in_warranty_status,
                 workstation_serial_no || null, host_name, group_name, division, user_name, designation, ip_address, mac_address,
                 network_type, drona_domain, os_version, antivirus_status, usb_status, admin_privilege, current_owner_id, hasWarrantyValue, warrantyExpiryValue]
            );
            await tx.run(
                `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) VALUES (?,?,?,?,?)`,
                [uuidv4(), id, 'Added', `Asset ${asset_tag} added to inventory.`, req.user.id]
            );
        });
        res.redirect('/inventory');
    } catch (err) {
        console.error('Create asset error:', err.message);
        let errorMsg = 'Could not create asset. Please check the details and try again.';
        if (err.message && err.message.includes('assets.asset_tag')) {
            errorMsg = 'Asset tag already exists. Leave it blank to auto-generate one, or enter a different tag.';
        } else if (err.message && err.message.includes('assets.serial_number')) {
            errorMsg = 'Serial number already exists. Please enter a different serial number.';
        }
        res.render('assets-new.html', { error: errorMsg, values: req.body, req });
    }
});
// Asset Detail
app.get('/assets/:id', requireAuth, async (req, res) => {
    const asset = await get(
        `SELECT a.*, e.name as assigned_to_name, e.id as assigned_employee_id, e.department as assigned_dept
         FROM assets a LEFT JOIN employees e ON a.current_owner_id = e.id
         WHERE a.id = ?`,
        [req.params.id]
    );
    if (!asset) return res.status(404).send('Asset not found');
    if (req.user.role === 'employee' && asset.current_owner_id !== req.employee.id) {
        return res.status(403).send('Forbidden');
    }
    const history = await query(
        `SELECT h.*, u.username FROM asset_history h
         LEFT JOIN users u ON h.created_by = u.id
         WHERE h.asset_id = ? ORDER BY h.date DESC`,
        [req.params.id]
    );
    res.render('asset-detail.html', { asset, history, user: req.user });
});

// Edit Asset form
app.get('/assets/:id/edit', requireAuth, async (req, res) => {
    if (req.user.role === 'employee') return res.status(403).send('Forbidden');
    const asset = await get(`SELECT * FROM assets WHERE id = ?`, [req.params.id]);
    if (!asset) return res.status(404).send('Asset not found');
    res.render('assets-edit.html', { asset, error: null });
});

// Update Asset
app.post('/assets/:id/edit', requireAuth, async (req, res) => {
    if (req.user.role === 'employee') return res.status(403).send('Forbidden');
    let { 
        brand, model, serial_number, category, department, location, purchase_date, warranty_date, purchase_cost, status,
        sl_no, monitor_make, monitor_serial_no, asset_owner_pl_no, asset_usage_status, in_warranty_status,
        workstation_serial_no, system_serial_no, host_name, group_name, division, user_name, designation, ip_address, mac_address,
        network_type, drona_domain, os_version, antivirus_status, usb_status, admin_privilege
    } = req.body;
    
    workstation_serial_no = workstation_serial_no || system_serial_no;
    const { hasWarrantyValue, warrantyExpiryValue } = normalizeWarrantyFields({
        hasWarranty: req.body.hasWarranty,
        warrantyExpiryDate: req.body.warrantyExpiryDate,
        warranty_date,
        in_warranty_status
    });

    try {
        if (!brand || !model) {
            throw new Error('Brand and model are required.');
        }

        if (category === 'Workstation') {
            if (!monitor_make || !String(monitor_make).trim()) {
                throw new Error(`Monitor Model is required for ${category}.`);
            }
            if (!monitor_serial_no || !String(monitor_serial_no).trim()) {
                throw new Error(`Monitor Sl.No is required for ${category}.`);
            }
        }

        await transaction(async (tx) => {
            await tx.run(
                `UPDATE assets SET brand=?, model=?, serial_number=?, category=?, department=?, location=?,
                 purchase_date=?, warranty_date=?, purchase_cost=?, status=?, hasWarranty=?, warrantyExpiryDate=?,
                 sl_no=?, monitor_make=?, monitor_serial_no=?, asset_owner_pl_no=?, asset_usage_status=?, in_warranty_status=?,
                 workstation_serial_no=?, host_name=?, group_name=?, division=?, user_name=?, designation=?, ip_address=?, mac_address=?,
                 network_type=?, drona_domain=?, os_version=?, antivirus_status=?, usb_status=?, admin_privilege=?
                 WHERE id=?`,
                [brand, model, serial_number, category, department, location,
                 purchase_date || null, warranty_date || null, parseFloat(purchase_cost) || 0, status, hasWarrantyValue, warrantyExpiryValue,
                 sl_no, monitor_make, monitor_serial_no, asset_owner_pl_no, asset_usage_status, in_warranty_status,
                 workstation_serial_no || null, host_name, group_name, division, user_name, designation, ip_address, mac_address,
                 network_type, drona_domain, os_version, antivirus_status, usb_status, admin_privilege,
                 req.params.id]
            );
            await tx.run(
                `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) VALUES (?,?,?,?,?)`,
                [uuidv4(), req.params.id, 'Updated', `Asset details updated by ${req.user.username}.`, req.user.id]
            );
        });
        res.redirect(`/assets/${req.params.id}`);
    } catch (err) {
        const asset = await get(`SELECT * FROM assets WHERE id = ?`, [req.params.id]);
        res.render('assets-edit.html', { asset, error: err.message });
    }
});
// Unassign Asset
app.post('/assets/:id/unassign', requireAuth, async (req, res) => {
    if (req.user.role === 'employee') return res.status(403).send('Forbidden');
    try {
        await transaction(async (tx) => {
            const asset = await tx.get(`SELECT * FROM assets WHERE id = ?`, [req.params.id]);
            if (!asset) {
                const err = new Error('Not found');
                err.statusCode = 404;
                throw err;
            }
            await tx.run(`UPDATE assets SET current_owner_id = NULL, status = 'available' WHERE id = ?`, [req.params.id]);
            await tx.run(
                `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) VALUES (?,?,?,?,?)`,
                [uuidv4(), req.params.id, 'Returned', 'Asset unassigned and returned to available pool.', req.user.id]
            );
        });
        res.redirect(`/assets/${req.params.id}`);
    } catch (err) {
        if (err.statusCode === 404) return res.status(404).send('Not found');
        console.error('Unassign error:', err);
        res.status(500).send('Error unassigning asset');
    }
});

// Archive Asset
app.post('/api/assets/:id/archive', requireAuth, async (req, res) => {
    if (req.user.role === 'employee') return res.status(403).send('Forbidden');
    const { reason } = req.body;
    try {
        await transaction(async (tx) => {
            const asset = await tx.get(`SELECT * FROM assets WHERE id = ?`, [req.params.id]);
            if (!asset) {
                const err = new Error('Not found');
                err.statusCode = 404;
                throw err;
            }
            await tx.run(
                ASSET_ARCHIVE_INSERT_SQL,
                buildAssetArchiveValues(asset, req.user.id, reason || 'Manual Archive', asset.status)
            );
            await tx.run(`DELETE FROM maintenance WHERE asset_id = ?`, [req.params.id]);
            await tx.run(`DELETE FROM transfers WHERE asset_id = ?`, [req.params.id]);
            await tx.run(`UPDATE requests SET fulfilled_asset_id = NULL WHERE fulfilled_asset_id = ?`, [req.params.id]);
            await tx.run(`DELETE FROM assets WHERE id = ?`, [req.params.id]);
        });
        res.redirect('/inventory');
    } catch (err) {
        res.status(err.statusCode || 500).send(err.statusCode ? err.message : 'Error archiving asset');
    }
});

// Mark as Lost/Stolen
app.post('/api/assets/:id/lost-stolen', requireAuth, async (req, res) => {
    if (req.user.role === 'employee') return res.status(403).send('Forbidden');
    try {
        await transaction(async (tx) => {
            const asset = await tx.get(`SELECT * FROM assets WHERE id = ?`, [req.params.id]);
            if (!asset) {
                const err = new Error('Not found');
                err.statusCode = 404;
                throw err;
            }
            await tx.run(`UPDATE assets SET status = 'lost' WHERE id = ?`, [req.params.id]);
            await tx.run(
                `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) VALUES (?,?,?,?,?)`,
                [uuidv4(), req.params.id, 'Status Change', 'Asset marked as Lost/Stolen', req.user.id]
            );
        });
        res.redirect(`/assets/${req.params.id}`);
    } catch (err) {
        res.status(err.statusCode || 500).send(err.statusCode ? err.message : 'Error marking asset as lost/stolen');
    }
});
// ============================================================
// Asset Assignment
// ============================================================
app.get('/asset-assignment', requireAuth, requireAdmin, async (req, res) => {
    const available_assets = await query(
        `SELECT id, asset_tag, brand, model, category FROM assets WHERE status = 'available' ORDER BY asset_tag`
    );
    const employees = await query(
        `SELECT e.*, (SELECT count(*) FROM assets a WHERE a.current_owner_id = e.id) as assets_count
         FROM employees e WHERE e.status = 'active' ORDER BY e.name`
    );
    const preselect_asset = req.query.asset_id || null;
    res.render('asset-assignment.html', {
        available_assets,
        employees,
        preselect_asset,
        error: req.query.error || null,
        success: req.query.success || null
    });
});

app.post('/asset-assignment', requireAuth, async (req, res) => {
    if (req.user.role === 'employee') return res.status(403).send('Forbidden');
    const { asset_id, employee_id } = req.body;
    if (!asset_id || !employee_id) {
        return res.redirect(`/asset-assignment?error=${encodeURIComponent('Asset and Employee must be selected')}`);
    }
    try {
        await transaction(async (tx) => {
            const asset = await tx.get(`SELECT * FROM assets WHERE id = ?`, [asset_id]);
            if (!asset) throw new Error('Asset not found');
            if (asset.status !== 'available') throw new Error(`Asset is currently "${asset.status}" and cannot be assigned`);
            const employee = await tx.get(`SELECT * FROM employees WHERE id = ?`, [employee_id]);
            if (!employee) throw new Error('Employee not found');

            const result = await tx.run(`UPDATE assets SET current_owner_id = ?, status = 'assigned' WHERE id = ? AND status = 'available'`, [employee_id, asset_id]);
            if (result.changes === 0) {
                throw new Error('Asset is no longer available — it may have just been assigned by another request.');
            }
            await tx.run(
                `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) VALUES (?,?,?,?,?)`,
                [uuidv4(), asset_id, 'Assigned', `Assigned to ${employee.name}.`, req.user.id]
            );
            await tx.run(
                `INSERT INTO transfers (id, asset_id, from_employee_id, to_employee_id, requested_by, approved_by, status, notes) VALUES (?,?,?,?,?,?,?,?)`,
                [uuidv4(), asset_id, null, employee_id, req.user.id, req.user.id, 'completed', `Initial assignment to ${employee.name}`]
            );
        });
        res.redirect('/inventory?success=Asset+assigned+successfully');
    } catch (err) {
        res.redirect(`/asset-assignment?asset_id=${asset_id || ''}&error=${encodeURIComponent(err.message)}`);
    }
});

// ============================================================
// Employees
// ============================================================
async function getManagers() {
    return await query(`
        SELECT e.id, e.name, e.department
        FROM employees e
        JOIN users u ON e.user_id = u.id
        WHERE u.role IN ('admin', 'super_admin')
        ORDER BY e.name ASC
    `);
}

app.get('/employees/new', requireAuth, requireAdmin, async (req, res) => {
    try {
        const managers = await getManagers();
        res.render('add-user.html', { error: null, managers });
    } catch (err) {
        console.error('Error fetching managers:', err);
        res.render('add-user.html', { error: 'Failed to load managers', managers: [] });
    }
});

app.get('/users/new', requireAuth, requireAdmin, (req, res) => {
    res.redirect('/employees/new');
});

app.post('/employees', requireAuth, requireAdmin, async (req, res) => {
    let { name, email, department, role, location, phone, designation, join_date, manager_id,
          employee_no, drona_id, gov_id } = req.body;
    location = location || "Head Office";
    employee_no = employee_no ? String(employee_no).trim() : null;
    drona_id = drona_id ? String(drona_id).trim() : null;
    gov_id = gov_id ? String(gov_id).trim() : null;
    try {
        const managers = await getManagers();
        if (!name || !department || !role || !employee_no) {
            return res.render('add-user.html', { error: 'Please fill all mandatory fields (including Employee ID)', managers });
        }
        if (!['employee', 'admin', 'super_admin'].includes(role) || (['admin', 'super_admin'].includes(role) && req.user.role !== 'super_admin')) {
            return res.status(403).render('add-user.html', { error: 'You cannot create a user with that role', managers });
        }

        // Uniqueness: employee_no
        const existingEmpNo = await get(`SELECT id FROM employees WHERE employee_no = ?`, [employee_no]);
        if (existingEmpNo) return res.render('add-user.html', { error: `Employee ID "${employee_no}" already exists`, managers });

        // Uniqueness: drona_id (if provided)
        if (drona_id) {
            const existingDrona = await get(`SELECT id FROM employees WHERE LOWER(drona_id) = LOWER(?)`, [drona_id]);
            if (existingDrona) return res.render('add-user.html', { error: `DRONA ID "${drona_id}" is already in use`, managers });
        }

        // Uniqueness: gov_id (if provided)
        if (gov_id) {
            const existingGov = await get(`SELECT id FROM employees WHERE LOWER(gov_id) = LOWER(?)`, [gov_id]);
            if (existingGov) return res.render('add-user.html', { error: `Govt ID "${gov_id}" is already in use`, managers });
        }

        let username;
        if (email && email.trim() !== '') {
            email = email.trim();
            // Ensure email isn't used
            const existingEmp = await get(`SELECT id FROM employees WHERE email = ?`, [email]);
            if (existingEmp) return res.render('add-user.html', { error: 'Email already exists', managers });
            
            // The username will just be the prefix of email
            username = email.split('@')[0];
        } else {
            email = null;
            // Generate a username based on employee_no or name if email is empty
            username = employee_no.toLowerCase().replace(/[^a-z0-9]/g, '');
            if (!username) {
                username = 'user_' + employee_no.toLowerCase();
            }
        }
        
        // See if username is taken, append counter if so
        let finalUsername = username;
        let existingUser = await get(`SELECT id FROM users WHERE username = ?`, [finalUsername]);
        let counter = 1;
        while (existingUser) {
            finalUsername = username + counter;
            existingUser = await get(`SELECT id FROM users WHERE username = ?`, [finalUsername]);
            counter++;
        }

        const user_id = uuidv4();
        const isDevOrTest = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
        const temporaryPassword = process.env.DEFAULT_USER_PASSWORD || (isDevOrTest ? 'Welcome123!' : null);
        if (!temporaryPassword) {
            throw new Error('DEFAULT_USER_PASSWORD environment variable must be set in production/non-dev mode.');
        }
        const passwordHash = await bcrypt.hash(temporaryPassword, 12);
        await transaction(async (tx) => {
            await tx.run(`INSERT INTO users (id, username, password, role) VALUES (?, ?, ?, ?)`, [user_id, finalUsername, passwordHash, role]);
            
            const emp_id = uuidv4();
            await tx.run(
                `INSERT INTO employees (id, user_id, employee_no, drona_id, gov_id, name, email, phone, department, designation, location, join_date, manager_id, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [emp_id, user_id, employee_no, drona_id, gov_id, name, email, phone || null, department, designation || null, location,
                 join_date || new Date().toISOString().substring(0, 10), manager_id || null, "active"]
            );
        });
                  
        res.redirect('/employees');
    } catch (err) {
        const managers = await getManagers().catch(() => []);
        res.render('add-user.html', { error: err.message, managers });
    }
});

app.get('/employees/:id/edit', requireAuth, requireAdmin, async (req, res) => {
    const { id } = req.params;
    try {
        const employee = await get('SELECT * FROM employees WHERE id = ?', [id]);
        if (!employee) return res.status(404).send('Employee not found');
        
        const managers = (await getManagers().catch(() => [])).filter(m => m.id !== id);
        const associatedUser = await get('SELECT role FROM users WHERE id = ?', [employee.user_id]);
        employee.role = associatedUser ? associatedUser.role : 'employee';
        
        res.render('edit-employee.html', { employee, managers, user: req.user });
    } catch (err) {
        console.error('Error loading edit employee page:', err);
        res.status(500).send('Error loading edit employee page');
    }
});

app.post('/employees/:id/edit', requireAuth, requireAdmin, async (req, res) => {
    const { id } = req.params;
    let { name, email, phone, department, designation, location, role, status, join_date, manager_id,
          employee_no, drona_id, gov_id, pis_pin, title, gender, ext, dob, group_number, division_number } = req.body;

    // Normalize optional strings
    employee_no = employee_no ? String(employee_no).trim() : null;
    drona_id = drona_id ? String(drona_id).trim() || null : null;
    gov_id = gov_id ? String(gov_id).trim() || null : null;
    pis_pin = pis_pin ? String(pis_pin).trim() || null : null;
    title = title || null;
    gender = gender || null;
    ext = ext ? String(ext).trim() || null : null;
    dob = dob || null;
    group_number = group_number ? String(group_number).trim() || null : null;
    division_number = division_number ? String(division_number).trim() || null : null;

    try {
        if (!name || !department || !designation || !location || !role || !status || !employee_no) {
            throw new Error('Please fill all required fields (including Employee ID)');
        }
        
        if (['admin', 'super_admin'].includes(role) && req.user.role !== 'super_admin') {
            throw new Error('Only a super admin can assign the Admin or Super Admin role');
        }

        // Uniqueness: employee_no (excluding current record)
        const existingEmpNo = await get('SELECT id FROM employees WHERE employee_no = ? AND id != ?', [employee_no, id]);
        if (existingEmpNo) throw new Error(`Employee ID "${employee_no}" is already in use by another employee`);

        // Uniqueness: drona_id (excluding current record)
        if (drona_id) {
            const existingDrona = await get('SELECT id FROM employees WHERE LOWER(drona_id) = LOWER(?) AND id != ?', [drona_id, id]);
            if (existingDrona) throw new Error(`DRONA ID "${drona_id}" is already in use by another employee`);
        }

        // Uniqueness: gov_id (excluding current record)
        if (gov_id) {
            const existingGov = await get('SELECT id FROM employees WHERE LOWER(gov_id) = LOWER(?) AND id != ?', [gov_id, id]);
            if (existingGov) throw new Error(`Govt ID "${gov_id}" is already in use by another employee`);
        }

        if (email && email.trim() !== '') {
            email = email.trim();
            const existingEmp = await get('SELECT id FROM employees WHERE email = ? AND id != ?', [email, id]);
            if (existingEmp) {
                throw new Error('Email already in use by another employee');
            }
        } else {
            email = null;
        }
        
        const employee = await get('SELECT user_id FROM employees WHERE id = ?', [id]);
        if (!employee) {
            return res.status(404).send('Employee not found');
        }
        
        await transaction(async (tx) => {
            // Update employees table with all fields
            await tx.run(
                `UPDATE employees 
                 SET name = ?, email = ?, phone = ?, department = ?, designation = ?, location = ?, status = ?, join_date = ?, manager_id = ?,
                     employee_no = ?, drona_id = ?, gov_id = ?, pis_pin = ?, title = ?, gender = ?, ext = ?, dob = ?, group_number = ?, division_number = ?
                 WHERE id = ?`,
                [name, email, phone || null, department, designation, location, status, join_date || null, manager_id || null,
                 employee_no, drona_id, gov_id, pis_pin, title, gender, ext, dob, group_number, division_number,
                 id]
            );
            
            // Update users table role
            if (employee.user_id) {
                await tx.run('UPDATE users SET role = ? WHERE id = ?', [role, employee.user_id]);
            }
        });
        
        res.redirect(`/employee-profile?id=${id}&success=Employee updated successfully`);
    } catch (err) {
        console.error('Error updating employee:', err);
        const managers = (await getManagers().catch(() => [])).filter(m => m.id !== id);
        const employee = { id, name, email, phone, department, designation, location, role, status, join_date, manager_id,
                          employee_no, drona_id, gov_id, pis_pin, title, gender, ext, dob, group_number, division_number };
        res.render('edit-employee.html', { employee, managers, error: err.message, user: req.user });
    }
});
app.get('/employees', requireAuth, requireAdmin, async (req, res) => {
    const rows = await query(
        `SELECT e.*, u.role, (SELECT count(*) FROM assets a WHERE a.current_owner_id = e.id) as assets_count
         FROM employees e
         LEFT JOIN users u ON e.user_id = u.id
         ORDER BY e.name ASC`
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
    res.render('employee-directory.html', { employees });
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
    res.render('employee-profile.html', { employee, assigned_assets, emp_requests, recent_history, success: req.query.success, error: req.query.error });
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
        if (!['pending', 'in_progress', 'awaiting_parts', 'completed'].includes(status)) throw new Error('Invalid maintenance status');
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

/**
 * POST /api/user/change-password
 * Self-service password change for any authenticated user.
 * Requires currentPassword, newPassword, confirmPassword.
 * Clears must_change_password flag on success.
 */
app.post('/api/user/change-password', requireAuth, passwordChangeLimiter, async (req, res) => {
    const { currentPassword, newPassword, confirmPassword } = req.body;

    // Input validation
    if (!currentPassword || !newPassword || !confirmPassword) {
        return res.status(400).json({ success: false, error: 'All password fields are required.' });
    }
    if (newPassword.length < 8) {
        return res.status(400).json({ success: false, error: 'New password must be at least 8 characters long.' });
    }
    if (newPassword !== confirmPassword) {
        return res.status(400).json({ success: false, error: 'New password and confirmation do not match.' });
    }

    try {
        // Fetch user's current hashed password
        const userRow = await get(`SELECT id, password FROM users WHERE id = ?`, [req.user.id]);
        if (!userRow) return res.status(404).json({ success: false, error: 'User not found.' });

        // Verify current password
        const matches = await bcrypt.compare(currentPassword, userRow.password);
        if (!matches) {
            console.log(`[security] failed self-service password change for user: ${req.user.id} (wrong current password)`);
            return res.status(401).json({ success: false, error: 'Current password is incorrect.' });
        }

        const newHash = await bcrypt.hash(newPassword, 12);

        await run(
            `UPDATE users SET password = ?, must_change_password = 0 WHERE id = ?`,
            [newHash, req.user.id]
        );

        console.log(`[security] self-service password change completed for user: ${req.user.id}`);
        return res.json({ success: true, message: 'Password updated successfully.' });
    } catch (err) {
        console.error('Error changing password:', err);
        return res.status(500).json({ success: false, error: 'An internal error occurred. Please try again.' });
    }
});

/**
 * POST /api/admin/change-user-password
 * Admin-initiated password reset for any target employee.
 * Accepts employeeId (employees.id), optional newPassword, and optional resetToDefault flag.
 * Enforces role hierarchy: admin cannot reset super_admin accounts.
 */
app.post('/api/admin/change-user-password', requireAuth, requireAdmin, passwordChangeLimiter, async (req, res) => {
    const { employeeId, newPassword, resetToDefault } = req.body;

    if (!employeeId) {
        return res.status(400).json({ success: false, error: 'employeeId is required.' });
    }

    // BUG 7 FIX: Resolve employee ID to user record via JOIN to avoid ID type ambiguity
    const targetUser = await get(
        `SELECT u.id, u.role, u.password FROM users u
         JOIN employees e ON e.user_id = u.id
         WHERE e.id = ?`,
        [employeeId]
    ).catch(() => null);

    if (!targetUser) {
        return res.status(404).json({ success: false, error: 'Employee not found or has no associated user account.' });
    }

    // BUG 1 FIX: Block self-modification via the admin endpoint
    if (targetUser.id === req.user.id) {
        return res.status(400).json({ success: false, error: 'Use the self-service endpoint to change your own password.' });
    }

    // BUG 5 FIX: Enforce role hierarchy — admin cannot reset super_admin
    if (targetUser.role === 'super_admin' && req.user.role !== 'super_admin') {
        console.log(`[security] admin ${req.user.id} attempted to reset super_admin ${targetUser.id} — blocked`);
        return res.status(403).json({ success: false, error: 'Administrators cannot reset the password of a Super Admin account.' });
    }

    let passwordToSet;
    if (resetToDefault) {
        // BUG 3 FIX: Mirror the exact same prod-safe fallback pattern used in employee creation
        const isDevOrTest = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
        passwordToSet = process.env.DEFAULT_USER_PASSWORD || (isDevOrTest ? 'Welcome123!' : null);
        if (!passwordToSet) {
            return res.status(500).json({ success: false, error: 'DEFAULT_USER_PASSWORD environment variable must be set in production.' });
        }
    } else {
        if (!newPassword || newPassword.length < 8) {
            return res.status(400).json({ success: false, error: 'Custom password must be at least 8 characters long.' });
        }
        passwordToSet = newPassword;
    }

    try {
        const newHash = await bcrypt.hash(passwordToSet, 12);

        // MISSING 1 FIX: Use transaction for atomic password + notification write
        await transaction(async (tx) => {
            await tx.run(
                `UPDATE users SET password = ?, must_change_password = 1 WHERE id = ?`,
                [newHash, targetUser.id]
            );

            // MISSING 4 FIX: Insert in-app notification for the affected user
            await tx.run(
                `INSERT INTO notifications (id, user_id, title, message, type) VALUES (?, ?, ?, ?, 'warning')`,
                [
                    uuidv4(),
                    targetUser.id,
                    'Password Reset by Administrator',
                    'Your account password has been reset by an administrator. Please log in and change your password immediately.'
                ]
            );
        });

        // MISSING 2 FIX: Security audit log
        console.log(`[security] admin ${req.user.id} (role: ${req.user.role}) reset password for user ${targetUser.id} (role: ${targetUser.role}). resetToDefault=${!!resetToDefault}`);

        return res.json({ success: true, message: 'User password has been reset successfully. The user will be prompted to change it on next login.' });
    } catch (err) {
        console.error('Error resetting user password:', err);
        return res.status(500).json({ success: false, error: 'An internal error occurred. Please try again.' });
    }
});

/**
 * GET /employees/import-template
 * Generates and downloads a standardized blank Excel template for bulk employee importing.
 */
app.get('/employees/import-template', requireAuth, requireAdmin, async (req, res) => {
    const ws_data = [
        ['employeeId', 'title', 'fullName', 'gender', 'ext', 'dob', 'email', 'mobile', 'pis_pin', 'Group_Number', 'Division_Number', 'DronaId', 'GovId']
    ];
    const buf = await buildExcelBuffer('Template', ws_data);
    res.setHeader('Content-Disposition', 'attachment; filename="employee_import_template.xlsx"');
    res.setHeader('Content-Type', EXCEL_MIME);
    res.send(buf);
});

/**
 * POST /employees/import
 * Processes uploaded Excel worksheets for employee directory sync.
 * Upserts employees by employee_no (employeeId). Zero mutations to users or passwords.
 */
app.post('/employees/import', requireAuth, requireAdmin, upload.single('excel_file'), async (req, res) => {
    if (!req.file || path.extname(req.file.originalname).toLowerCase() !== '.xlsx') {
        return res.status(400).send('Please upload a valid Excel (.xlsx) file.');
    }

    let rows = [];
    let headerRow = [];
    try {
        ({ headerRow, rows } = await parseExcelRows(req.file.buffer));
    } catch (err) {
        return res.status(400).send('Failed to parse Excel file.');
    }

    // 1. Header Validation: Check for presence of mandatory columns (flexible mapping)
    const normalizedHeaders = headerRow.map(h => String(h || '').toLowerCase().replace(/[\s_-]+/g, ''));
    const hasEmployeeId = normalizedHeaders.includes('employeeid') || normalizedHeaders.includes('employeeno') || normalizedHeaders.includes('plno');
    const hasFullName = normalizedHeaders.includes('fullname') || normalizedHeaders.includes('name') || normalizedHeaders.includes('employeename');

    if (!hasEmployeeId || !hasFullName) {
        return res.status(400).send('Invalid file schema: Missing mandatory headers (employeeId or fullName).');
    }

    // Identify all imported employee IDs from the file to handle deactivations
    const importedIds = new Set();
    for (const row of rows) {
        const normRow = {};
        for (const k of Object.keys(row)) {
            normRow[k.toLowerCase().replace(/[\s_-]+/g, '')] = row[k];
        }
        let employeeId = normRow.employeeid || normRow.employeeno || normRow.plno;
        if (employeeId) {
            importedIds.add(String(employeeId).trim());
        }
    }

    // 2. Deactivation Detection: Find active employees in DB who are omitted from the sheet
    let deactivatedCount = 0;
    try {
        const activeEmployees = await query("SELECT id, employee_no FROM employees WHERE status = 'active' AND employee_no IS NOT NULL");
        const omittedEmployees = activeEmployees.filter(emp => !importedIds.has(String(emp.employee_no).trim()));

        await transaction(async (tx) => {
            for (const emp of omittedEmployees) {
                // Soft delete employee
                await tx.run("UPDATE employees SET status = 'inactive' WHERE id = ?", [emp.id]);

                // Reclaim assets to 'available' and log to asset_history
                const assignedAssets = await tx.query("SELECT id FROM assets WHERE current_owner_id = ?", [emp.id]);
                for (const asset of assignedAssets) {
                    await tx.run("UPDATE assets SET current_owner_id = NULL, status = 'available' WHERE id = ?", [asset.id]);
                    await tx.run(
                        `INSERT INTO asset_history (id, asset_id, event_type, description, created_by) 
                         VALUES (?, ?, 'Returned', 'Asset auto-recovered due to employee offboarding during registry sync.', ?)`,
                        [uuidv4(), asset.id, req.user.id]
                    );
                }
                deactivatedCount++;
            }
        });
    } catch (err) {
        console.error("Failed to process sync deactivations:", err);
        return res.status(500).send(`Failed to process deactivations: ${err.message}`);
    }

    // 3. Upsert Logic & Password Provisioning
    let importedCount = 0;
    let skippedCount = 0;
    let skippedReasons = [];
    const newUsersReport = [];

    const formatDate = (dateVal) => {
        if (dateVal instanceof Date && !isNaN(dateVal)) {
            return dateVal.toISOString().split('T')[0];
        }
        return dateVal || null;
    };

    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const rowNum = i + 2;

        const normRow = {};
        for (const k of Object.keys(row)) {
            normRow[k.toLowerCase().replace(/[\s_-]+/g, '')] = row[k];
        }

        let employeeId = normRow.employeeid || normRow.employeeno || normRow.plno;
        let fullName = normRow.fullname || normRow.name || normRow.employeename;
        let email = normRow.email || normRow.employeeemail;
        let pis_pin = normRow.pispin;
        let dronaId = normRow.dronaid;
        let govId = normRow.govid;
        let title = normRow.title;
        let gender = normRow.gender;
        let ext = normRow.ext;
        let dob = normRow.dob;
        let mobile = normRow.mobile || normRow.phone;
        let group_number = normRow.groupnumber;
        let division_number = normRow.divisionnumber;

        if (!employeeId || !fullName) {
            skippedCount++;
            skippedReasons.push(`Row ${rowNum}: Missing mandatory fields (employeeId or fullName).`);
            continue;
        }

        employeeId = String(employeeId).trim();
        if (email !== undefined && email !== null && String(email).trim() !== '') {
            email = String(email).trim();
        } else {
            email = null;
        }

        try {
            await transaction(async (tx) => {
                // Check if email belongs to a different employee_no
                if (email) {
                    const existingEmailEmp = await tx.get(`SELECT id, employee_no FROM employees WHERE LOWER(email) = LOWER(?)`, [email]);
                    if (existingEmailEmp && existingEmailEmp.employee_no && String(existingEmailEmp.employee_no) !== employeeId) {
                        throw new Error(`Email ${email} is already linked to employee ${existingEmailEmp.employee_no}. Zero mutations applied.`);
                    }
                }
                
                // Check if drona_id belongs to a different employee_no
                if (dronaId) {
                    const existingDrona = await tx.get(`SELECT id, employee_no FROM employees WHERE LOWER(drona_id) = LOWER(?)`, [String(dronaId).trim()]);
                    if (existingDrona && existingDrona.employee_no && String(existingDrona.employee_no) !== employeeId) {
                        throw new Error(`DronaId ${dronaId} is already linked to employee ${existingDrona.employee_no}.`);
                    }
                }

                // Check if gov_id belongs to a different employee_no
                if (govId) {
                    const existingGov = await tx.get(`SELECT id, employee_no FROM employees WHERE LOWER(gov_id) = LOWER(?)`, [String(govId).trim()]);
                    if (existingGov && existingGov.employee_no && String(existingGov.employee_no) !== employeeId) {
                        throw new Error(`GovId ${govId} is already linked to employee ${existingGov.employee_no}.`);
                    }
                }

                const existingEmp = await tx.get(`SELECT id, user_id, status FROM employees WHERE employee_no = ?`, [employeeId]);
                const id = existingEmp ? existingEmp.id : uuidv4();

                if (existingEmp) {
                    const updateCols = [
                        ['name', fullName],
                        ['email', email]
                    ];
                    const optionalFields = [
                        ['phone', mobile],
                        ['pis_pin', pis_pin],
                        ['drona_id', dronaId],
                        ['gov_id', govId],
                        ['title', title],
                        ['gender', gender],
                        ['ext', ext],
                        ['dob', formatDate(dob)],
                        ['group_number', group_number],
                        ['division_number', division_number]
                    ];

                    for (const [column, rawValue] of optionalFields) {
                        const hasValue = rawValue instanceof Date
                            ? !isNaN(rawValue)
                            : rawValue !== undefined && rawValue !== null && String(rawValue).trim() !== '';
                        if (hasValue) {
                            updateCols.push([column, rawValue instanceof Date ? formatDate(rawValue) : String(rawValue).trim()]);
                        }
                    }

                    const setClause = updateCols.map(([column]) => `${column}=?`).join(', ');
                    const updateParams = updateCols.map(([, value]) => value);
                    updateParams.push(id);

                    await tx.run(`UPDATE employees SET ${setClause} WHERE id=?`, updateParams);
                } else {
                    // New user creation with programmatic temporary password
                    const user_id = uuidv4();
                    const tempPassword = 'temp_' + crypto.randomBytes(6).toString('hex');
                    const passwordHash = await bcrypt.hash(tempPassword, 12);

                    let username;
                    if (email) {
                        username = email;
                    } else {
                        username = employeeId.toLowerCase().replace(/[^a-z0-9]/g, '');
                        if (!username) {
                            username = 'user_' + employeeId.toLowerCase();
                        }
                    }
                    
                    // See if username is taken, append counter if so
                    let finalUsername = username;
                    let existingUser = await tx.get('SELECT id FROM users WHERE username = ?', [finalUsername]);
                    let counter = 1;
                    while (existingUser) {
                        finalUsername = username + '_' + counter;
                        existingUser = await tx.get('SELECT id FROM users WHERE username = ?', [finalUsername]);
                        counter++;
                    }

                    await tx.run(
                        `INSERT INTO users (id, username, password, role, must_change_password) VALUES (?, ?, ?, 'employee', 1)`,
                        [user_id, finalUsername, passwordHash]
                    );

                    await tx.run(
                        `INSERT INTO employees (id, user_id, employee_no, name, email, phone, pis_pin, drona_id, gov_id, title, gender, ext, dob, group_number, division_number, department, location, status)
                         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'Unknown', 'Unknown', 'active')`,
                        [id, user_id, employeeId, fullName, email, mobile || null, pis_pin || null, dronaId || null, govId || null, title || null, gender || null, ext || null, formatDate(dob), group_number || null, division_number || null]
                    );

                    newUsersReport.push({ employeeId, fullName, email, tempPassword });
                }
            });
            importedCount++;
        } catch (err) {
            skippedCount++;
            skippedReasons.push(`Row ${rowNum}: ${err.message}`);
        }
    }

    // Render registry report with generated temp passwords (zero-persistence)
    let reportHtml = `
        <!DOCTYPE html>
        <html>
        <head>
            <title>Registry Sync Report</title>
            <style>
                body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; padding: 40px; background: #f4f6f8; color: #2d3748; line-height: 1.5; }
                .card { background: white; padding: 32px; border-radius: 12px; box-shadow: 0 10px 15px -3px rgba(0,0,0,0.05), 0 4px 6px -2px rgba(0,0,0,0.05); max-width: 800px; margin: 0 auto; }
                h1 { color: #1a202c; font-size: 24px; margin-bottom: 24px; border-bottom: 2px solid #edf2f7; padding-bottom: 12px; }
                table { width: 100%; border-collapse: collapse; margin-top: 20px; }
                th, td { padding: 12px 16px; border: 1px solid #e2e8f0; text-align: left; font-size: 14px; }
                th { background: #f7fafc; font-weight: 600; color: #4a5568; }
                code { background: #edf2f7; padding: 4px 8px; border-radius: 4px; font-family: monospace; font-size: 14px; color: #e53e3e; }
                .alert { padding: 16px; background: #fffaf0; border-left: 4px solid #dd6b20; color: #dd6b20; border-radius: 4px; margin-bottom: 24px; font-weight: 500; font-size: 14px; }
                .summary { display: flex; gap: 24px; margin-bottom: 24px; }
                .summary-item { background: #f7fafc; padding: 16px; border-radius: 8px; flex: 1; text-align: center; border: 1px solid #e2e8f0; }
                .summary-item .num { font-size: 24px; font-weight: 700; color: #2b6cb0; }
                .btn { display: inline-block; padding: 10px 20px; background: #3182ce; color: white; text-decoration: none; border-radius: 6px; font-weight: 500; margin-top: 24px; transition: background 0.2s; }
                .btn:hover { background: #2b6cb0; }
            </style>
        </head>
        <body>
            <div class="card">
                <h1>Registry Sync Report</h1>
                <div class="summary">
                    <div class="summary-item"><div class="num">${importedCount}</div><div>Imported</div></div>
                    <div class="summary-item"><div class="num" style="color: #dd6b20;">${deactivatedCount}</div><div>Deactivated</div></div>
                    <div class="summary-item"><div class="num" style="color: #e53e3e;">${skippedCount}</div><div>Skipped</div></div>
                </div>
                <div style="display: none;">Imported ${importedCount} employees. Skipped ${skippedCount}.</div>
    `;

    if (newUsersReport.length > 0) {
        reportHtml += `
            <div class="alert">
                <strong>IMPORTANT:</strong> Please copy the temporary passwords below immediately. 
                These passwords exist only in memory for this response and cannot be retrieved again.
            </div>
            <h2>Newly Provisioned Accounts</h2>
            <table>
                <thead>
                    <tr><th>Employee ID</th><th>Name</th><th>Email</th><th>Temporary Password</th></tr>
                </thead>
                <tbody>
        `;
        for (const u of newUsersReport) {
            reportHtml += `<tr><td>${escapeHtml(u.employeeId)}</td><td>${escapeHtml(u.fullName)}</td><td>${escapeHtml(u.email)}</td><td><code>${escapeHtml(u.tempPassword)}</code></td></tr>`;
        }
        reportHtml += `
                </tbody>
            </table>
        `;
    }

    if (skippedReasons.length > 0) {
        reportHtml += `
            <h2 style="margin-top: 32px; color: #e53e3e;">Skipped Rows / Errors</h2>
            <ul style="color: #e53e3e; font-size: 14px; padding-left: 20px;">
        `;
        for (const reason of skippedReasons) {
            reportHtml += `<li>${escapeHtml(reason)}</li>`;
        }
        reportHtml += `</ul>`;
    }

    reportHtml += `
                <a href="/employee-directory" class="btn">Back to Directory</a>
            </div>
        </body>
        </html>
    `;
    res.send(reportHtml);
});

const ADMIN_ONLY_PAGES = new Set(['reports', 'approvals', 'archive', 'pending-imports', 'transfers', 'warranty-lists', 'asset-assignment', 'employee-directory']);
const LEGACY_PAGE_TEMPLATES = new Map([
    ['add-asset', 'add-asset.html'],
    ['add-issue', 'add-issue.html'],
    ['add-user', 'add-user.html'],
    ['admin-privilege-form', 'admin-privilege-form.html'],
    ['approvals', 'approvals.html'],
    ['archive', 'archive.html'],
    ['asset-assignment', 'asset-assignment.html'],
    ['asset-detail', 'asset-detail.html'],
    ['assets-edit', 'assets-edit.html'],
    ['assets-new', 'assets-new.html'],
    ['change-pc-room-building', 'change-pc-room-building.html'],
    ['cog-user-account-creation', 'cog-user-account-creation.html'],
    ['dashboard', 'dashboard.html'],
    ['drona-password-reset', 'drona-password-reset.html'],
    ['employee-dashboard', 'employee-dashboard.html'],
    ['employee-directory', 'employee-directory.html'],
    ['employee-portal', 'employee-portal.html'],
    ['employee-profile', 'employee-profile.html'],
    ['internet-connection', 'internet-connection.html'],
    ['inventory', 'inventory.html'],
    ['lan-domain-user', 'lan-domain-user.html'],
    ['maintenance', 'maintenance.html'],
    ['new-lan-connection', 'new-lan-connection.html'],
    ['notifications', 'notifications.html'],
    ['pending-imports', 'pending-imports.html'],
    ['printer-connection', 'printer-connection.html'],
    ['profile', 'profile.html'],
    ['reports', 'reports.html'],
    ['requests', 'requests.html'],
    ['share-folder-access', 'share-folder-access.html'],
    ['tasks', 'tasks.html'],
    ['transfer-request', 'transfer-request.html'],
    ['transfers', 'transfers.html'],
    ['usb-cd-dvd-access', 'usb-cd-dvd-access.html'],
    ['warranty-lists', 'warranty-lists.html']
]);

app.get('/:page', requireAuth, (req, res) => {
    const page = req.params.page.replace(/\.html$/, '').toLowerCase();
    const template = LEGACY_PAGE_TEMPLATES.get(page);
    if (!template) return renderError(res, 404, 'Page not found', 'This page is not available.');
    if (ADMIN_ONLY_PAGES.has(page) && req.user.role === 'employee') {
        return res.status(403).render('error.html', { statusCode: 403, title: 'Access Denied', message: 'You do not have permission to view this page.' });
    }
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
