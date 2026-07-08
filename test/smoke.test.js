const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sqlite3 = require('sqlite3').verbose();
const xlsx = require('xlsx');

const projectRoot = path.resolve(__dirname, '..');

async function waitForHealth(baseUrl, child) {
    for (let attempt = 0; attempt < 50; attempt++) {
        if (child.exitCode !== null) throw new Error(`Server exited with code ${child.exitCode}`);
        try {
            const response = await fetch(`${baseUrl}/api/health`);
            if (response.ok) return;
        } catch (fetchErr) {
            // Connection refused is expected while server starts; log unexpected errors.
            if (fetchErr.code && fetchErr.code !== 'ECONNREFUSED') {
                process.stderr.write(`waitForHealth fetch error: ${fetchErr.message}\n`);
            }
        }
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Server did not become healthy');
}

function dbGet(dbPath, sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(dbPath);
        db.get(sql, params, (err, row) => {
            db.close();
            if (err) reject(err);
            else resolve(row);
        });
    });
}

function dbRun(dbPath, sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(dbPath);
        db.run(sql, params, function(err) {
            db.close();
            if (err) reject(err);
            else resolve(this);
        });
    });
}

function buildImportWorkbookBuffer(assetTag, serialNumber) {
    const workbook = xlsx.utils.book_new();
    const worksheet = xlsx.utils.json_to_sheet([{
        asset_tag: assetTag,
        brand: 'Dell',
        model: 'Latitude',
        serial_number: serialNumber,
        category: 'Laptop',
        department: 'IT',
        location: 'Head Office',
        warranty_date: '2030-01-01',
        in_warranty_status: 'Yes'
    }]);
    xlsx.utils.book_append_sheet(workbook, worksheet, 'Assets');
    return xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}

async function login(baseUrl, username, password) {
    const response = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username, password }),
        redirect: 'manual'
    });
    assert.equal(response.status, 302);
    return response.headers.get('set-cookie');
}

async function uploadWorkbook(baseUrl, cookie, buffer) {
    const form = new FormData();
    form.append(
        'excel_file',
        new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        'assets.xlsx'
    );
    const response = await fetch(`${baseUrl}/assets/import`, {
        method: 'POST',
        headers: { cookie },
        body: form
    });
    assert.equal(response.status, 200);
    return response.text();
}

test('fresh deployment supports secure login and authenticated inventory', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixasset-test-'));
    const port = 3300 + Math.floor(Math.random() * 500);
    const baseUrl = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ['src/server.js'], {
        cwd: projectRoot,
        env: {
            ...process.env,
            NODE_ENV: 'production',
            HOST: '127.0.0.1',
            PORT: String(port),
            DB_PATH: path.join(tempDir, 'database.sqlite'),
            JWT_SECRET: 'test-secret-that-is-long-enough-for-tests',
            ADMIN_USERNAME: 'testadmin',
            ADMIN_PASSWORD: 'StrongTestPassword123!'
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });

    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    t.after(async () => {
        if (child.exitCode === null) child.kill('SIGTERM');
        await new Promise(resolve => child.once('exit', resolve));
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    await waitForHealth(baseUrl, child);

    const failedLogin = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username: 'testadmin', password: 'wrong' }),
        redirect: 'manual'
    });
    assert.equal(failedLogin.status, 401);

    const login = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username: 'testadmin', password: 'StrongTestPassword123!' }),
        redirect: 'manual'
    });
    assert.equal(login.status, 302, stderr);
    const cookie = login.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);

    const inventory = await fetch(`${baseUrl}/inventory`, { headers: { cookie } });
    assert.equal(inventory.status, 200, stderr);
    assert.match(await inventory.text(), /0 total assets in system/);
});

test('rejected Excel imports are archived and removed from live inventory for corrected reupload', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixasset-import-test-'));
    const dbPath = path.join(tempDir, 'database.sqlite');
    const port = 3800 + Math.floor(Math.random() * 500);
    const baseUrl = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ['src/server.js'], {
        cwd: projectRoot,
        env: {
            ...process.env,
            NODE_ENV: 'production',
            HOST: '127.0.0.1',
            PORT: String(port),
            DB_PATH: dbPath,
            JWT_SECRET: 'test-secret-that-is-long-enough-for-tests',
            ADMIN_USERNAME: 'testadmin',
            ADMIN_PASSWORD: 'StrongTestPassword123!'
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });

    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    t.after(async () => {
        if (child.exitCode === null) child.kill('SIGTERM');
        await new Promise(resolve => child.once('exit', resolve));
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    await waitForHealth(baseUrl, child);
    const cookie = await login(baseUrl, 'testadmin', 'StrongTestPassword123!');
    const workbook = buildImportWorkbookBuffer('IMP-REJECT-001', 'SN-REJECT-001');

    const uploadHtml = await uploadWorkbook(baseUrl, cookie, workbook);
    assert.match(uploadHtml, /Successfully imported 1/i, stderr);

    const imported = await dbGet(dbPath, `SELECT id, status FROM assets WHERE asset_tag = ?`, ['IMP-REJECT-001']);
    assert.equal(imported.status, 'pending');

    const rejectAll = await fetch(`${baseUrl}/pending-imports/reject-all`, {
        method: 'POST',
        headers: { cookie },
        redirect: 'manual'
    });
    assert.equal(rejectAll.status, 302, stderr);

    const liveAfterReject = await dbGet(dbPath, `SELECT count(*) as c FROM assets WHERE asset_tag = ?`, ['IMP-REJECT-001']);
    assert.equal(liveAfterReject.c, 0);
    const archivedAfterReject = await dbGet(
        dbPath,
        `SELECT count(*) as c FROM asset_archive WHERE asset_tag = ? AND status = 'rejected' AND source_type = 'excel_import'`,
        ['IMP-REJECT-001']
    );
    assert.equal(archivedAfterReject.c, 1);

    const reuploadHtml = await uploadWorkbook(baseUrl, cookie, workbook);
    assert.match(reuploadHtml, /Successfully imported 1/i, stderr);
    const liveAfterReupload = await dbGet(dbPath, `SELECT count(*) as c FROM assets WHERE asset_tag = ? AND status = 'pending'`, ['IMP-REJECT-001']);
    assert.equal(liveAfterReupload.c, 1);
});

test('employee can successfully submit an asset request with justification', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixasset-req-test-'));
    const dbPath = path.join(tempDir, 'database.sqlite');
    const port = 4300 + Math.floor(Math.random() * 500);
    const baseUrl = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ['src/server.js'], {
        cwd: projectRoot,
        env: {
            ...process.env,
            NODE_ENV: 'production',
            HOST: '127.0.0.1',
            PORT: String(port),
            DB_PATH: dbPath,
            JWT_SECRET: 'test-secret-that-is-long-enough-for-tests',
            ADMIN_USERNAME: 'testadmin',
            ADMIN_PASSWORD: 'StrongTestPassword123!'
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });

    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    t.after(async () => {
        if (child.exitCode === null) child.kill('SIGTERM');
        await new Promise(resolve => child.once('exit', resolve));
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    await waitForHealth(baseUrl, child);
    
    // Seed an employee user
    const bcrypt = require('bcrypt');
    const empUserId = 'test-emp-user-id';
    const empEmployeeId = 'test-emp-employee-id';
    const hashedPassword = await bcrypt.hash('empPassword123!', 10);
    
    await dbRun(dbPath, `INSERT INTO users (id, username, password, role) VALUES (?, ?, ?, 'employee')`, [empUserId, 'testemployee', hashedPassword]);
    await dbRun(dbPath, `INSERT INTO employees (id, user_id, name, email, department, location, status) VALUES (?, ?, ?, ?, 'Engineering', 'Bengaluru', 'active')`, [empEmployeeId, empUserId, 'Test Employee', 'testemployee@example.com']);

    // Login as the employee
    const cookie = await login(baseUrl, 'testemployee', 'empPassword123!');

    // Attempt to submit an asset request
    const response = await fetch(`${baseUrl}/assets`, {
        method: 'POST',
        headers: { 
            cookie,
            'content-type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
            brand: 'Dell',
            model: 'Latitude 7420',
            serial_number: 'SN-REQ-123',
            category: 'Laptop',
            department: 'Engineering',
            location: 'Bengaluru',
            asset_usage_status: 'In Use',
            in_warranty_status: 'Yes',
            justification: 'Need high-performance laptop for software development'
        }),
        redirect: 'manual'
    });

    assert.equal(response.status, 302, stderr);
    assert.equal(response.headers.get('location'), '/requests');

    const reqRow = await dbGet(dbPath, `SELECT count(*) as c FROM requests WHERE category = ?`, ['Laptop']);
    assert.equal(reqRow.c, 1);
});

test('admin approving employee request creates specific asset with requested brand, model, and serial', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixasset-approve-test-'));
    const dbPath = path.join(tempDir, 'database.sqlite');
    const port = 4900 + Math.floor(Math.random() * 500);
    const baseUrl = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ['src/server.js'], {
        cwd: projectRoot,
        env: {
            ...process.env,
            NODE_ENV: 'production',
            HOST: '127.0.0.1',
            PORT: String(port),
            DB_PATH: dbPath,
            JWT_SECRET: 'test-secret-that-is-long-enough-for-tests',
            ADMIN_USERNAME: 'testadmin',
            ADMIN_PASSWORD: 'StrongTestPassword123!'
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });

    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    t.after(async () => {
        if (child.exitCode === null) child.kill('SIGTERM');
        await new Promise(resolve => child.once('exit', resolve));
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    await waitForHealth(baseUrl, child);
    
    // Seed an employee user
    const bcrypt = require('bcrypt');
    const empUserId = 'test-emp-user-id';
    const empEmployeeId = 'test-emp-employee-id';
    const hashedPassword = await bcrypt.hash('empPassword123!', 10);
    
    await dbRun(dbPath, `INSERT INTO users (id, username, password, role) VALUES (?, ?, ?, 'employee')`, [empUserId, 'testemployee', hashedPassword]);
    await dbRun(dbPath, `INSERT INTO employees (id, user_id, name, email, department, location, status) VALUES (?, ?, ?, ?, 'Engineering', 'Bengaluru', 'active')`, [empEmployeeId, empUserId, 'Test Employee', 'testemployee@example.com']);

    // Login as the employee
    const employeeCookie = await login(baseUrl, 'testemployee', 'empPassword123!');

    // Submit an asset request
    await fetch(`${baseUrl}/assets`, {
        method: 'POST',
        headers: { 
            cookie: employeeCookie,
            'content-type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
            brand: 'Dell',
            model: 'Latitude 7420',
            serial_number: 'SN-REQ-12345',
            category: 'Laptop',
            department: 'Engineering',
            location: 'Bengaluru',
            asset_usage_status: 'In Use',
            in_warranty_status: 'Yes',
            justification: 'Need high-performance laptop for software development'
        }),
        redirect: 'manual'
    });

    // Get the request ID from DB
    const request = await dbGet(dbPath, `SELECT id FROM requests WHERE category = ?`, ['Laptop']);
    assert.ok(request.id);

    // Login as admin
    const adminCookie = await login(baseUrl, 'testadmin', 'StrongTestPassword123!');

    // Approve the request
    const approveResponse = await fetch(`${baseUrl}/requests/${request.id}/approve`, {
        method: 'POST',
        headers: { cookie: adminCookie },
        redirect: 'manual'
    });

    assert.equal(approveResponse.status, 302, stderr);

    // Verify that the asset was created with the exact requested details
    const asset = await dbGet(dbPath, `SELECT * FROM assets WHERE current_owner_id = ?`, [empEmployeeId]);
    assert.ok(asset);
    assert.equal(asset.brand, 'Dell');
    assert.equal(asset.model, 'Latitude 7420');
    assert.equal(asset.serial_number, 'SN-REQ-12345');
    assert.equal(asset.category, 'Laptop');
    assert.equal(asset.status, 'assigned');
});

test('request approval smart matching and duplicate serial error handling', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixasset-matching-test-'));
    const dbPath = path.join(tempDir, 'database.sqlite');
    const port = 5400 + Math.floor(Math.random() * 500);
    const baseUrl = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ['src/server.js'], {
        cwd: projectRoot,
        env: {
            ...process.env,
            NODE_ENV: 'production',
            HOST: '127.0.0.1',
            PORT: String(port),
            DB_PATH: dbPath,
            JWT_SECRET: 'test-secret-that-is-long-enough-for-tests',
            ADMIN_USERNAME: 'testadmin',
            ADMIN_PASSWORD: 'StrongTestPassword123!'
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });

    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    t.after(async () => {
        if (child.exitCode === null) child.kill('SIGTERM');
        await new Promise(resolve => child.once('exit', resolve));
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    await waitForHealth(baseUrl, child);
    
    // Seed employees, available assets, and assigned assets
    const bcrypt = require('bcrypt');
    const empUserId = 'emp-user-1';
    const empEmployeeId = 'emp-employee-1';
    const otherEmployeeId = 'emp-employee-2';
    const otherUserId = 'emp-user-2';
    
    const hashedPassword = await bcrypt.hash('empPassword123!', 10);
    await dbRun(dbPath, `INSERT INTO users (id, username, password, role) VALUES (?, ?, ?, 'employee')`, [empUserId, 'employee1', hashedPassword]);
    await dbRun(dbPath, `INSERT INTO employees (id, user_id, name, email, department, location, status) VALUES (?, ?, ?, ?, 'Engineering', 'Bengaluru', 'active')`, [empEmployeeId, empUserId, 'Employee One', 'emp1@example.com']);
    await dbRun(dbPath, `INSERT INTO users (id, username, password, role) VALUES (?, ?, ?, 'employee')`, [otherUserId, 'employee2', hashedPassword]);
    await dbRun(dbPath, `INSERT INTO employees (id, user_id, name, email, department, location, status) VALUES (?, ?, ?, ?, 'Engineering', 'Bengaluru', 'active')`, [otherEmployeeId, otherUserId, 'Employee Two', 'emp2@example.com']);

    // Seed:
    // 1. A laptop that is available: "Apple MacBook Pro M3", serial "SN-MAC-1049", asset_tag "AST-1049"
    // 2. A laptop that is already assigned to employee 2: "Dell Latitude", serial "SN-DELL-BUSY", asset_tag "AST-1002"
    // 3. A laptop that is available: "Dell Precision 5570", serial "SN-DELL-PRECISION", asset_tag "AST-1003"
    await dbRun(dbPath, `INSERT INTO assets (id, asset_tag, brand, model, serial_number, category, status) VALUES (?, ?, ?, ?, ?, 'Laptop', 'available')`, ['macbook-id', 'AST-1049', 'Apple', 'MacBook Pro M3', 'SN-MAC-1049']);
    await dbRun(dbPath, `INSERT INTO assets (id, asset_tag, brand, model, serial_number, category, status, current_owner_id) VALUES (?, ?, ?, ?, ?, 'Laptop', 'assigned', ?)`, ['busy-dell-id', 'AST-1002', 'Dell', 'Latitude', 'SN-DELL-BUSY', otherEmployeeId]);
    await dbRun(dbPath, `INSERT INTO assets (id, asset_tag, brand, model, serial_number, category, status) VALUES (?, ?, ?, ?, ?, 'Laptop', 'available')`, ['precision-id', 'AST-1003', 'Dell', 'Precision 5570', 'SN-DELL-PRECISION']);

    const adminCookie = await login(baseUrl, 'testadmin', 'StrongTestPassword123!');

    // Test Case 1: Request has brand='Apple', model='MacBook Pro M3', and serial='SN-MAC-1049'.
    // Since it matches the available MacBook Pro, approving the request should assign THAT MacBook Pro to Employee 1.
    const req1Id = 'req-1-uuid';
    const requestDetails1 = [
        'Brand: Apple',
        'Model: MacBook Pro M3',
        'Serial: SN-MAC-1049',
        'Department: Engineering',
        'Location: Bengaluru'
    ].join(' | ');
    await dbRun(dbPath, `INSERT INTO requests (id, employee_id, request_type, category, justification, status) VALUES (?, ?, 'Asset Request', 'Laptop', ?, 'pending')`, [req1Id, empEmployeeId, requestDetails1]);
    await dbRun(dbPath, `INSERT INTO approvals (id, request_id, request_type, status) VALUES (?, ?, 'Asset Request', 'pending')`, ['app-1-uuid', req1Id]);

    let resApprove1 = await fetch(`${baseUrl}/requests/${req1Id}/approve`, {
        method: 'POST',
        headers: { cookie: adminCookie },
        redirect: 'manual'
    });
    assert.equal(resApprove1.status, 302, stderr);
    
    // Verify MacBook Pro is assigned to Employee 1
    const asset1 = await dbGet(dbPath, `SELECT * FROM assets WHERE id = ?`, ['macbook-id']);
    assert.equal(asset1.current_owner_id, empEmployeeId);
    assert.equal(asset1.status, 'assigned');

    // Test Case 2: Request has serial='SN-DELL-BUSY' (which is already assigned to Employee 2).
    // Approving this request should fail and return a descriptive user-friendly error.
    const req2Id = 'req-2-uuid';
    const requestDetails2 = [
        'Brand: Dell',
        'Model: Latitude',
        'Serial: SN-DELL-BUSY',
        'Department: Engineering',
        'Location: Bengaluru'
    ].join(' | ');
    await dbRun(dbPath, `INSERT INTO requests (id, employee_id, request_type, category, justification, status) VALUES (?, ?, 'Asset Request', 'Laptop', ?, 'pending')`, [req2Id, empEmployeeId, requestDetails2]);
    await dbRun(dbPath, `INSERT INTO approvals (id, request_id, request_type, status) VALUES (?, ?, 'Asset Request', 'pending')`, ['app-2-uuid', req2Id]);

    let resApprove2 = await fetch(`${baseUrl}/requests/${req2Id}/approve`, {
        method: 'POST',
        headers: { cookie: adminCookie }
    });
    assert.equal(resApprove2.status, 400, stderr);
    const body2 = await resApprove2.text();
    assert.match(body2, /The device "Dell Latitude" with serial number "SN-DELL-BUSY" is already registered/i);

    // Test Case 3: Request is a generic request (Model and Serial are N/A), but category is 'Laptop'.
    // Approving this request should find and assign the available "Dell Precision 5570" (the remaining available Laptop).
    const req3Id = 'req-3-uuid';
    const requestDetails3 = [
        'Brand: N/A',
        'Model: N/A',
        'Serial: N/A',
        'Department: Engineering',
        'Location: Bengaluru'
    ].join(' | ');
    await dbRun(dbPath, `INSERT INTO requests (id, employee_id, request_type, category, justification, status) VALUES (?, ?, 'Asset Request', 'Laptop', ?, 'pending')`, [req3Id, empEmployeeId, requestDetails3]);
    await dbRun(dbPath, `INSERT INTO approvals (id, request_id, request_type, status) VALUES (?, ?, 'Asset Request', 'pending')`, ['app-3-uuid', req3Id]);

    let resApprove3 = await fetch(`${baseUrl}/requests/${req3Id}/approve`, {
        method: 'POST',
        headers: { cookie: adminCookie },
        redirect: 'manual'
    });
    assert.equal(resApprove3.status, 302, stderr);

    // Verify Dell Precision is now assigned to Employee 1
    const asset3 = await dbGet(dbPath, `SELECT * FROM assets WHERE id = ?`, ['precision-id']);
    assert.equal(asset3.current_owner_id, empEmployeeId);
    assert.equal(asset3.status, 'assigned');
});
