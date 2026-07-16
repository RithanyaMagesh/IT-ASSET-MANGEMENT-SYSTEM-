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

function buildEmployeeWorkbookBuffer(rows) {
    const workbook = xlsx.utils.book_new();
    const worksheet = xlsx.utils.json_to_sheet(rows);
    xlsx.utils.book_append_sheet(workbook, worksheet, 'Employees');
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

async function uploadEmployeeWorkbook(baseUrl, cookie, buffer) {
    const form = new FormData();
    form.append(
        'excel_file',
        new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        'employees.xlsx'
    );
    const response = await fetch(`${baseUrl}/employees/import`, {
        method: 'POST',
        headers: { cookie },
        body: form,
        redirect: 'manual'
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

    // Verify request appears in employee "My Asset Requests" as pending
    const statusRes = await fetch(`${baseUrl}/employee/asset-requests/status`, { headers: { cookie: employeeCookie } });
    const statusData = await statusRes.json();
    const reqObj = statusData.find(r => r.id === request.id);
    assert.ok(reqObj, "Request not found in employee status data");
    assert.equal(reqObj.status, 'pending');

    // Login as admin
    const adminCookie = await login(baseUrl, 'testadmin', 'StrongTestPassword123!');

    // Approve the request
    const approveResponse = await fetch(`${baseUrl}/requests/${request.id}/approve`, {
        method: 'POST',
        headers: { cookie: adminCookie },
        redirect: 'manual'
    });

    assert.equal(approveResponse.status, 302, stderr);

    // Verify request is approved and has fulfilled_asset_id
    const updatedRequest = await dbGet(dbPath, `SELECT * FROM requests WHERE id = ?`, [request.id]);
    assert.equal(updatedRequest.status, 'approved');
    assert.ok(updatedRequest.fulfilled_asset_id);

    // Verify request appears in employee "My Asset Requests" as approved and contains correct details
    const statusResApproved = await fetch(`${baseUrl}/employee/asset-requests/status`, { headers: { cookie: employeeCookie } });
    const statusDataApproved = await statusResApproved.json();
    const reqObjApproved = statusDataApproved.find(r => r.id === request.id);
    assert.ok(reqObjApproved, "Approved request not found in employee status data");
    assert.equal(reqObjApproved.status, 'approved');
    assert.equal(reqObjApproved.fulfilled_asset_id, updatedRequest.fulfilled_asset_id);

    // Verify that the asset was created with the exact requested details
    const asset = await dbGet(dbPath, `SELECT * FROM assets WHERE current_owner_id = ?`, [empEmployeeId]);
    assert.ok(asset);
    assert.equal(asset.brand, 'Dell');
    assert.equal(asset.model, 'Latitude 7420');
    assert.equal(asset.serial_number, 'SN-REQ-12345');
    assert.equal(asset.category, 'Laptop');
    assert.equal(asset.status, 'assigned');

    // Verify asset appears in employee's /employee/my-assets
    const myAssetsRes = await fetch(`${baseUrl}/employee/my-assets`, { headers: { cookie: employeeCookie } });
    const myAssets = await myAssetsRes.json();
    const assetInMyAssets = myAssets.find(a => a.id === asset.id);
    assert.ok(assetInMyAssets, "Asset not found in employee's my-assets list");

    // Verify asset appears in employee inventory (/inventory)
    const invRes = await fetch(`${baseUrl}/inventory`, { headers: { cookie: employeeCookie } });
    assert.equal(invRes.status, 200);
    const invHtml = await invRes.text();
    assert.match(invHtml, new RegExp(asset.asset_tag));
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

test('excel import and approval flow preserves employee ownership and requests mapping', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixasset-excel-test-'));
    const dbPath = path.join(tempDir, 'database.sqlite');
    const port = 5700 + Math.floor(Math.random() * 500);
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
    
    // 1. Seed the employee user
    const bcrypt = require('bcrypt');
    const empUserId = 'test-excel-emp-user-id';
    const empEmployeeId = 'test-excel-emp-employee-id';
    const hashedPassword = await bcrypt.hash('empPassword123!', 10);
    
    await dbRun(dbPath, `INSERT INTO users (id, username, password, role) VALUES (?, ?, ?, 'employee')`, [empUserId, 'excelemp', hashedPassword]);
    await dbRun(dbPath, `INSERT INTO employees (id, user_id, name, email, department, location, status) VALUES (?, ?, ?, ?, 'Engineering', 'Bengaluru', 'active')`, [empEmployeeId, empUserId, 'Excel Employee', 'testemployee@example.com']);

    // Login as employee & admin
    const employeeCookie = await login(baseUrl, 'excelemp', 'empPassword123!');
    const adminCookie = await login(baseUrl, 'testadmin', 'StrongTestPassword123!');

    // 2. Generate Excel Buffer
    const xlsx = require('xlsx');
    const wb = xlsx.utils.book_new();
    const data = [
        {
            asset_tag: 'AST-EXCEL-001',
            brand: 'Lenovo',
            model: 'ThinkPad T14',
            serial_number: 'SN-EXCEL-001',
            category: 'Laptop',
            owner_email: 'testemployee@example.com',
            purchase_date: '2026-01-01',
            purchase_cost: 1200
        }
    ];
    const ws = xlsx.utils.json_to_sheet(data);
    xlsx.utils.book_append_sheet(wb, ws, 'Assets');
    const buf = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });

    // 3. Upload Excel File
    const formData = new FormData();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    formData.append('excel_file', blob, 'test_import.xlsx');

    const importRes = await fetch(`${baseUrl}/assets/import`, {
        method: 'POST',
        headers: {
            cookie: adminCookie
        },
        body: formData
    });
    assert.equal(importRes.status, 200, stderr);

    // 4. Verify asset is staged as pending with resolved employee owner
    const asset = await dbGet(dbPath, `SELECT * FROM assets WHERE asset_tag = ?`, ['AST-EXCEL-001']);
    assert.ok(asset);
    assert.equal(asset.status, 'pending');
    assert.equal(asset.current_owner_id, empEmployeeId);
    assert.equal(asset.source_type, 'excel_import');

    // Verify request row and approvals row are created in pending state
    const pendingRequestRow = await dbGet(dbPath, `SELECT * FROM requests WHERE fulfilled_asset_id = ?`, [asset.id]);
    assert.ok(pendingRequestRow);
    assert.equal(pendingRequestRow.status, 'pending');
    assert.equal(pendingRequestRow.request_type, 'Excel Import');
    assert.equal(pendingRequestRow.justification, 'Imported from Excel: AST-EXCEL-001');

    const pendingApprovalRow = await dbGet(dbPath, `SELECT * FROM approvals WHERE request_id = ?`, [pendingRequestRow.id]);
    assert.ok(pendingApprovalRow);
    assert.equal(pendingApprovalRow.status, 'pending');
    assert.equal(pendingApprovalRow.request_type, 'Excel Import');

    // 5. Verify request appears in employee's requests list as pending
    const statusRes = await fetch(`${baseUrl}/employee/asset-requests/status`, { headers: { cookie: employeeCookie } });
    const statusData = await statusRes.json();
    const pendingRequest = statusData.find(r => r.fulfilled_asset_id === asset.id);
    assert.ok(pendingRequest);
    assert.equal(pendingRequest.status, 'pending');

    // 6. Admin approves the Excel import
    const approveRes = await fetch(`${baseUrl}/pending-imports/${asset.id}/approve`, {
        method: 'POST',
        headers: { cookie: adminCookie },
        redirect: 'manual'
    });
    assert.equal(approveRes.status, 302);

    // 7. Verify asset status became 'assigned' and request is 'approved'
    const approvedAsset = await dbGet(dbPath, `SELECT * FROM assets WHERE id = ?`, [asset.id]);
    assert.equal(approvedAsset.status, 'assigned');
    assert.equal(approvedAsset.current_owner_id, empEmployeeId);

    const approvedRequest = await dbGet(dbPath, `SELECT * FROM requests WHERE fulfilled_asset_id = ?`, [asset.id]);
    assert.ok(approvedRequest);
    assert.equal(approvedRequest.status, 'approved');

    const approvedApproval = await dbGet(dbPath, `SELECT * FROM approvals WHERE request_id = ?`, [approvedRequest.id]);
    assert.ok(approvedApproval);
    assert.equal(approvedApproval.status, 'approved');

    // 8. Verify asset appears on employee dashboard & my-assets
    const myAssetsRes = await fetch(`${baseUrl}/employee/my-assets`, { headers: { cookie: employeeCookie } });
    const myAssets = await myAssetsRes.json();
    assert.ok(myAssets.find(a => a.id === asset.id));

    // Verify it appears in employee inventory (/inventory)
    const invRes = await fetch(`${baseUrl}/inventory`, { headers: { cookie: employeeCookie } });
    assert.equal(invRes.status, 200);
    const invHtml = await invRes.text();
    assert.match(invHtml, /ThinkPad T14/);
    assert.match(invHtml, /AST-EXCEL-001/);

    // 9. Import a second asset to test rejection flow
    const data2 = [
        {
            asset_tag: 'AST-EXCEL-002',
            brand: 'Dell',
            model: 'Latitude 5420',
            serial_number: 'SN-EXCEL-002',
            category: 'Laptop',
            owner_email: 'testemployee@example.com',
            purchase_date: '2026-01-01',
            purchase_cost: 1000
        }
    ];
    const wb2 = xlsx.utils.book_new();
    const ws2 = xlsx.utils.json_to_sheet(data2);
    xlsx.utils.book_append_sheet(wb2, ws2, 'Assets');
    const buf2 = xlsx.write(wb2, { type: 'buffer', bookType: 'xlsx' });

    const formData2 = new FormData();
    const blob2 = new Blob([buf2], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    formData2.append('excel_file', blob2, 'test_import2.xlsx');

    const importRes2 = await fetch(`${baseUrl}/assets/import`, {
        method: 'POST',
        headers: { cookie: adminCookie },
        body: formData2
    });
    assert.equal(importRes2.status, 200, stderr);

    const asset2 = await dbGet(dbPath, `SELECT * FROM assets WHERE asset_tag = ?`, ['AST-EXCEL-002']);
    assert.ok(asset2);

    const reqRow2 = await dbGet(dbPath, `SELECT * FROM requests WHERE fulfilled_asset_id = ?`, [asset2.id]);
    assert.ok(reqRow2);
    assert.equal(reqRow2.status, 'pending');

    const appRow2 = await dbGet(dbPath, `SELECT * FROM approvals WHERE request_id = ?`, [reqRow2.id]);
    assert.ok(appRow2);
    assert.equal(appRow2.status, 'pending');

    // Reject the second import
    const rejectRes = await fetch(`${baseUrl}/pending-imports/${asset2.id}/reject`, {
        method: 'POST',
        headers: { cookie: adminCookie },
        redirect: 'manual'
    });
    assert.equal(rejectRes.status, 302);

    // Verify asset is deleted from assets table
    const deletedAsset = await dbGet(dbPath, `SELECT * FROM assets WHERE id = ?`, [asset2.id]);
    assert.ok(!deletedAsset);

    // Verify request & approval rows are set to 'rejected'
    const rejectedReq = await dbGet(dbPath, `SELECT * FROM requests WHERE id = ?`, [reqRow2.id]);
    assert.equal(rejectedReq.status, 'rejected');

    const rejectedApp = await dbGet(dbPath, `SELECT * FROM approvals WHERE request_id = ?`, [reqRow2.id]);
    assert.equal(rejectedApp.status, 'rejected');
});

test('employee excel import and auto-assignment E2E flow', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixasset-emp-excel-'));
    const dbPath = path.join(tempDir, 'database.sqlite');
    const port = 5900 + Math.floor(Math.random() * 500);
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
    
    // Seed an employee
    const bcrypt = require('bcrypt');
    const empUserId = 'emp-user-excel';
    const empEmployeeId = 'emp-employee-excel';
    const hashedPassword = await bcrypt.hash('empPassword123!', 10);
    
    await dbRun(dbPath, `INSERT INTO users (id, username, password, role) VALUES (?, ?, ?, 'employee')`, [empUserId, 'excelemp', hashedPassword]);
    await dbRun(dbPath, `INSERT INTO employees (id, user_id, name, email, department, location, status) VALUES (?, ?, ?, ?, 'Sales', 'Pune', 'active')`, [empEmployeeId, empUserId, 'Excel Employee', 'excelemp@cognixasset.com']);

    const employeeCookie = await login(baseUrl, 'excelemp', 'empPassword123!');
    const adminCookie = await login(baseUrl, 'testadmin', 'StrongTestPassword123!');

    // Generate Excel file that tries to assign ownership to a different email to test override
    const wb = xlsx.utils.book_new();
    const ws = xlsx.utils.json_to_sheet([{
        asset_tag: 'AST-EMP-EXCEL-TEST',
        brand: 'Apple',
        model: 'MacBook Pro M2',
        serial_number: 'SN-EMP-EXCEL-TEST',
        category: 'Laptop',
        owner_email: 'wrong-email@cognixasset.com' // Should be overridden to excelemp@cognixasset.com
    }]);
    xlsx.utils.book_append_sheet(wb, ws, 'Assets');
    const buf = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });

    // Upload as employee
    const formData = new FormData();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    formData.append('excel_file', blob, 'test_import.xlsx');

    const importRes = await fetch(`${baseUrl}/assets/import`, {
        method: 'POST',
        headers: { cookie: employeeCookie },
        body: formData
    });
    assert.equal(importRes.status, 200, stderr);

    // Verify asset status is pending and owner is overridden to excelemp
    const asset = await dbGet(dbPath, `SELECT * FROM assets WHERE asset_tag = ?`, ['AST-EMP-EXCEL-TEST']);
    assert.ok(asset);
    assert.equal(asset.status, 'pending');
    assert.equal(asset.current_owner_id, empEmployeeId);
    assert.equal(asset.source_type, 'excel_import_employee');

    // Verify request was created in pending state
    const pendingRequest = await dbGet(dbPath, `SELECT * FROM requests WHERE fulfilled_asset_id = ?`, [asset.id]);
    assert.ok(pendingRequest);
    assert.equal(pendingRequest.status, 'pending');
    assert.equal(pendingRequest.request_type, 'Excel Import');
    assert.equal(pendingRequest.employee_id, empEmployeeId);

    // Admin approves the import
    const approveRes = await fetch(`${baseUrl}/pending-imports/${asset.id}/approve`, {
        method: 'POST',
        headers: { cookie: adminCookie },
        redirect: 'manual'
    });
    assert.equal(approveRes.status, 302);

    // Verify approved asset status is 'assigned' and request is 'approved'
    const approvedAsset = await dbGet(dbPath, `SELECT * FROM assets WHERE id = ?`, [asset.id]);
    assert.equal(approvedAsset.status, 'assigned');

    const approvedRequest = await dbGet(dbPath, `SELECT * FROM requests WHERE id = ?`, [pendingRequest.id]);
    assert.equal(approvedRequest.status, 'approved');

    // Verify asset appears in employee's /employee/my-assets
    const myAssetsRes = await fetch(`${baseUrl}/employee/my-assets`, { headers: { cookie: employeeCookie } });
    const myAssets = await myAssetsRes.json();
    assert.ok(myAssets.find(a => a.id === asset.id));
});

test('employee role routing restrictions', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixasset-restrict-'));
    const dbPath = path.join(tempDir, 'database.sqlite');
    const port = 6400 + Math.floor(Math.random() * 500);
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

    // Seed employee
    const bcrypt = require('bcrypt');
    const empUserId = 'restrict-emp-user';
    const hashedPassword = await bcrypt.hash('empPassword123!', 10);
    await dbRun(dbPath, `INSERT INTO users (id, username, password, role) VALUES (?, ?, ?, 'employee')`, [empUserId, 'restrictemp', hashedPassword]);
    await dbRun(dbPath, `INSERT INTO employees (id, user_id, name, email, department, location, status) VALUES ('restrict-emp-id', ?, 'Restrict Emp', 'restrict@cognix.com', 'IT', 'Pune', 'active')`, [empUserId]);

    const employeeCookie = await login(baseUrl, 'restrictemp', 'empPassword123!');

    // Access admin-only pages
    const routes = ['/pending-imports', '/reports', '/approvals'];
    for (const route of routes) {
        const res = await fetch(`${baseUrl}${route}`, { headers: { cookie: employeeCookie } });
        assert.equal(res.status, 403, `Route ${route} should be blocked with 403`);
    }
});

test('login role comes from users.role and not employee pis_pin metadata', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixauth-role-source-'));
    const dbPath = path.join(tempDir, 'database.sqlite');
    const port = 6650 + Math.floor(Math.random() * 500);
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

    const bcrypt = require('bcrypt');
    const userId = 'role-source-user';
    const employeeId = 'role-source-employee';
    const hashedPassword = await bcrypt.hash('empPassword123!', 10);

    await dbRun(dbPath, `INSERT INTO users (id, username, password, role) VALUES (?, ?, ?, 'employee')`, [userId, 'pinlogin', hashedPassword]);
    await dbRun(
        dbPath,
        `INSERT INTO employees (id, user_id, employee_no, name, email, department, location, status, pis_pin)
         VALUES (?, ?, 'EMP-ROLE-1', 'Role Source Emp', 'pinlogin@example.com', 'IT', 'Pune', 'active', 'PIN-ROLE-1')`,
        [employeeId, userId]
    );
    await dbRun(dbPath, `CREATE TABLE IF NOT EXISTS role_rules (pis_pin TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('admin', 'super_admin')))`);    
    await dbRun(dbPath, `INSERT INTO role_rules (pis_pin, role) VALUES ('PIN-ROLE-1', 'super_admin')`);

    const loginRes = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username: 'PIN-ROLE-1', password: 'empPassword123!' }),
        redirect: 'manual'
    });
    assert.equal(loginRes.status, 302, stderr);

    const cookie = loginRes.headers.get('set-cookie');
    const forbiddenRes = await fetch(`${baseUrl}/archive`, { headers: { cookie }, redirect: 'manual' });
    assert.equal(forbiddenRes.status, 403, 'users.role should remain the only authorization source');
});

test('login fails closed when multiple accounts match the same highest-priority identifier', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixauth-ambiguity-'));
    const dbPath = path.join(tempDir, 'database.sqlite');
    const port = 7150 + Math.floor(Math.random() * 500);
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

    const bcrypt = require('bcrypt');
    const passwordA = await bcrypt.hash('pwA123456!', 10);
    const passwordB = await bcrypt.hash('pwB123456!', 10);

    await dbRun(dbPath, `INSERT INTO users (id, username, password, role) VALUES ('amb-user-1', 'alpha', ?, 'employee')`, [passwordA]);
    await dbRun(dbPath, `INSERT INTO users (id, username, password, role) VALUES ('amb-user-2', 'bravo', ?, 'employee')`, [passwordB]);
    await dbRun(
        dbPath,
        `INSERT INTO employees (id, user_id, employee_no, name, email, department, location, status, pis_pin)
         VALUES ('amb-emp-1', 'amb-user-1', 'EMP-A-1', 'Amb One', 'amb1@example.com', 'IT', 'Pune', 'active', 'PIN-DUP')`
    );
    await dbRun(
        dbPath,
        `INSERT INTO employees (id, user_id, employee_no, name, email, department, location, status, pis_pin)
         VALUES ('amb-emp-2', 'amb-user-2', 'EMP-B-1', 'Amb Two', 'amb2@example.com', 'IT', 'Pune', 'active', 'PIN-DUP')`
    );

    const loginRes = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username: 'PIN-DUP', password: 'pwA123456!' }),
        redirect: 'manual'
    });
    assert.equal(loginRes.status, 401, stderr);
    const html = await loginRes.text();
    assert.match(html, /Invalid username or password/i, 'collision must return generic auth error, not distinguishing text');
});

test('admin excel import smart owner mapping validation', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixasset-admin-import-'));
    const dbPath = path.join(tempDir, 'database.sqlite');
    const port = 6900 + Math.floor(Math.random() * 500);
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

    // Seed employee
    const bcrypt = require('bcrypt');
    const empUserId = 'valid-emp-user';
    const empEmployeeId = 'valid-emp-id';
    const hashedPassword = await bcrypt.hash('empPassword123!', 10);
    await dbRun(dbPath, `INSERT INTO users (id, username, password, role) VALUES (?, ?, ?, 'employee')`, [empUserId, 'validemp', hashedPassword]);
    await dbRun(dbPath, `INSERT INTO employees (id, user_id, name, email, department, location, status) VALUES (?, ?, ?, ?, 'Sales', 'Pune', 'active')`, [empEmployeeId, empUserId, 'Valid Employee', 'validemp@cognix.com']);

    const adminCookie = await login(baseUrl, 'testadmin', 'StrongTestPassword123!');

    // Generate Excel with one valid owner and one invalid owner
    const wb = xlsx.utils.book_new();
    const ws = xlsx.utils.json_to_sheet([
        {
            asset_tag: 'AST-VALID-OWNER',
            brand: 'Apple',
            model: 'MacBook',
            serial_number: 'SN-VALID-OWNER',
            category: 'Laptop',
            owner_email: 'validemp@cognix.com'
        },
        {
            asset_tag: 'AST-INVALID-OWNER',
            brand: 'Dell',
            model: 'Inspiron',
            serial_number: 'SN-INVALID-OWNER',
            category: 'Laptop',
            owner_email: 'nonexistent@cognix.com'
        }
    ]);
    xlsx.utils.book_append_sheet(wb, ws, 'Assets');
    const buf = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });

    const formData = new FormData();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    formData.append('excel_file', blob, 'test_import.xlsx');

    const importRes = await fetch(`${baseUrl}/assets/import`, {
        method: 'POST',
        headers: { cookie: adminCookie },
        body: formData
    });
    assert.equal(importRes.status, 200, stderr);

    // Verify AST-VALID-OWNER has owner set and pending request created
    const asset1 = await dbGet(dbPath, `SELECT * FROM assets WHERE asset_tag = ?`, ['AST-VALID-OWNER']);
    assert.ok(asset1);
    assert.equal(asset1.current_owner_id, empEmployeeId);
    
    const request1 = await dbGet(dbPath, `SELECT * FROM requests WHERE fulfilled_asset_id = ?`, [asset1.id]);
    assert.ok(request1);
    assert.equal(request1.status, 'pending');

    // Verify AST-INVALID-OWNER has NULL owner and no pending request
    const asset2 = await dbGet(dbPath, `SELECT * FROM assets WHERE asset_tag = ?`, ['AST-INVALID-OWNER']);
    assert.ok(asset2);
    assert.equal(asset2.current_owner_id, null);

    const request2 = await dbGet(dbPath, `SELECT * FROM requests WHERE fulfilled_asset_id = ?`, [asset2.id]);
    assert.ok(!request2);
});

test('employee import preserves optional metadata and does not mutate users auth fields', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixemp-import-preserve-'));
    const dbPath = path.join(tempDir, 'database.sqlite');
    const port = 7350 + Math.floor(Math.random() * 500);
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

    const adminCookie = await login(baseUrl, 'testadmin', 'StrongTestPassword123!');
    const bcrypt = require('bcrypt');
    const userId = 'import-user-1';
    const employeeId = 'import-emp-1';
    const originalPassword = await bcrypt.hash('StablePassword123!', 10);

    await dbRun(dbPath, `INSERT INTO users (id, username, password, role) VALUES (?, ?, ?, 'admin')`, [userId, 'importedadmin', originalPassword]);
    await dbRun(
        dbPath,
        `INSERT INTO employees (id, user_id, employee_no, name, email, phone, department, location, status, pis_pin, drona_id, gov_id, title, gender, ext, dob, group_number, division_number)
         VALUES (?, ?, 'EMP-001', 'Original Name', 'orig@example.com', '9999999999', 'IT', 'Pune', 'active', 'PIN-001', 'DR-001', 'GV-001', 'Lead', 'F', '1234', '1990-01-01', 'G1', 'D1')`,
        [employeeId, userId]
    );

    const beforeUser = await dbGet(dbPath, `SELECT password, role FROM users WHERE id = ?`, [userId]);
    const workbook = buildEmployeeWorkbookBuffer([{
        employeeId: 'EMP-001',
        fullName: 'Updated Name',
        email: 'orig@example.com',
        mobile: '',
        pis_pin: '',
        DronaId: '',
        GovId: '',
        title: '',
        gender: '',
        ext: '',
        dob: '',
        Group_Number: '',
        Division_Number: ''
    }]);

    const importRes = await uploadEmployeeWorkbook(baseUrl, adminCookie, workbook);
    assert.match(importRes, /Imported 1 employees\. Skipped 0/i, stderr);

    const employee = await dbGet(dbPath, `SELECT * FROM employees WHERE id = ?`, [employeeId]);
    assert.equal(employee.name, 'Updated Name');
    assert.equal(employee.email, 'orig@example.com');
    assert.equal(employee.phone, '9999999999');
    assert.equal(employee.pis_pin, 'PIN-001');
    assert.equal(employee.drona_id, 'DR-001');
    assert.equal(employee.gov_id, 'GV-001');
    assert.equal(employee.title, 'Lead');
    assert.equal(employee.gender, 'F');
    assert.equal(employee.ext, '1234');
    assert.equal(employee.dob, '1990-01-01');
    assert.equal(employee.group_number, 'G1');
    assert.equal(employee.division_number, 'D1');

    const afterUser = await dbGet(dbPath, `SELECT password, role FROM users WHERE id = ?`, [userId]);
    assert.equal(afterUser.password, beforeUser.password);
    assert.equal(afterUser.role, beforeUser.role);
});

test('employee maintenance ticket submission E2E flow', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixasset-maintenance-'));
    const dbPath = path.join(tempDir, 'database.sqlite');
    const port = 7400 + Math.floor(Math.random() * 500);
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

    // Seed employee and assigned asset
    const bcrypt = require('bcrypt');
    const empUserId = 'maint-emp-user';
    const empEmployeeId = 'maint-emp-id';
    const hashedPassword = await bcrypt.hash('empPassword123!', 10);
    await dbRun(dbPath, `INSERT INTO users (id, username, password, role) VALUES (?, ?, ?, 'employee')`, [empUserId, 'maintemp', hashedPassword]);
    await dbRun(dbPath, `INSERT INTO employees (id, user_id, name, email, department, location, status) VALUES (?, ?, ?, ?, 'IT', 'Pune', 'active')`, [empEmployeeId, empUserId, 'Maint Employee', 'maint@cognix.com']);
    await dbRun(dbPath, `INSERT INTO assets (id, asset_tag, brand, model, serial_number, category, status, current_owner_id) VALUES (?, 'AST-MAINT-1', 'Apple', 'MacBook', 'SN-MAINT-1', 'Laptop', 'assigned', ?)`, ['maint-asset-id', empEmployeeId]);

    const employeeCookie = await login(baseUrl, 'maintemp', 'empPassword123!');

    // Submit maintenance report
    const reportRes = await fetch(`${baseUrl}/maintenance`, {
        method: 'POST',
        headers: {
            cookie: employeeCookie,
            'content-type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
            asset_id: 'maint-asset-id',
            issue_description: 'Screen is flickering'
        }),
        redirect: 'manual'
    });
    assert.equal(reportRes.status, 302);

    // Verify maintenance row created
    const maintRow = await dbGet(dbPath, `SELECT * FROM maintenance WHERE asset_id = ?`, ['maint-asset-id']);
    assert.ok(maintRow);
    assert.equal(maintRow.issue_description, 'Screen is flickering');
    assert.equal(maintRow.reported_by, empUserId);

    // Verify it appears in /maintenance listing
    const listRes = await fetch(`${baseUrl}/maintenance`, { headers: { cookie: employeeCookie } });
    const listHtml = await listRes.text();
    assert.match(listHtml, /Screen is flickering/);
});

test('real-time SSE event emission check', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognixasset-sse-'));
    const dbPath = path.join(tempDir, 'database.sqlite');
    const port = 7900 + Math.floor(Math.random() * 500);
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

    const adminCookie = await login(baseUrl, 'testadmin', 'StrongTestPassword123!');

    // Connect to SSE endpoint
    const controller = new AbortController();
    const ssePromise = new Promise(async (resolve, reject) => {
        try {
            const res = await fetch(`${baseUrl}/api/events`, {
                headers: { cookie: adminCookie },
                signal: controller.signal
            });
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                const text = decoder.decode(value);
                if (text.includes('db_changed')) {
                    resolve(true);
                    return;
                }
            }
        } catch (err) {
            if (err.name !== 'AbortError') reject(err);
        }
    });

    // Wait short delay, then perform DB change
    await new Promise(resolve => setTimeout(resolve, 500));
    
    // Perform database change using admin import upload (minimal)
    const wb = xlsx.utils.book_new();
    const ws = xlsx.utils.json_to_sheet([{
        asset_tag: 'AST-SSE-TEST',
        brand: 'Apple',
        model: 'MacBook',
        serial_number: 'SN-SSE-TEST',
        category: 'Laptop'
    }]);
    xlsx.utils.book_append_sheet(wb, ws, 'Assets');
    const buf = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const formData = new FormData();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    formData.append('excel_file', blob, 'test.xlsx');
    
    await fetch(`${baseUrl}/assets/import`, {
        method: 'POST',
        headers: { cookie: adminCookie },
        body: formData
    });

    // Await event receipt
    const eventReceived = await Promise.race([
        ssePromise,
        new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout waiting for SSE event")), 5000))
    ]);

    controller.abort();
    assert.equal(eventReceived, true);
});
