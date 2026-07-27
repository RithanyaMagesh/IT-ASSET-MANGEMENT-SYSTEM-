const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');

const projectRoot = path.resolve(__dirname, '..');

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

function dbGet(dbPath, sql, params = []) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(dbPath);
    db.get(sql, params, function(err, row) {
      db.close();
      if (err) reject(err);
      else resolve(row);
    });
  });
}

async function waitForHealth(baseUrl, child) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (child.exitCode !== null) throw new Error(`Server exited with code ${child.exitCode}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch (fetchErr) {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Server did not become healthy');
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

test('Role-gated Printable Forms upload and deletion', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognix-test-forms-'));
  const testDbPath = path.join(tempDir, 'database.sqlite');

  const port = 49100 + Math.floor(Math.random() * 800);
  const child = spawn(process.execPath, [path.join(projectRoot, 'src/server.js')], {
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH: testDbPath,
      ADMIN_USERNAME: 'testadmin',
      ADMIN_PASSWORD: 'StrongTestPassword123!',
      NODE_ENV: 'test'
    },
    stdio: 'pipe'
  });
  
  let stdoutData = '';
  let stderrData = '';
  child.stdout.on('data', d => { stdoutData += d; });
  child.stderr.on('data', d => { stderrData += d; });

  const baseUrl = `http://localhost:${port}`;

  try {
    await waitForHealth(baseUrl, child);

    // Get Admin Cookie
    const adminCookie = await login(baseUrl, 'testadmin', 'StrongTestPassword123!');

    // Create and seed an Employee user
    const empHash = await bcrypt.hash('employeePass123!', 10);
    await dbRun(testDbPath, "INSERT INTO users (id, username, password, role) VALUES ('emp-u-1', 'empuser@cabs.bandom', ?, 'employee')", [empHash]);
    await dbRun(testDbPath, "INSERT INTO employees (id, user_id, employee_no, drona_id, name, designation, department, location) VALUES ('emp-e-1', 'emp-u-1', 'EMP999', 'empuser@cabs.bandom', 'Test Employee', 'Developer', 'Engineering', 'Main Office')");
    
    // Get Employee Cookie
    const employeeCookie = await login(baseUrl, 'empuser', 'employeePass123!');

    // 1. Verify GET /portal returns seeded forms
    const resPortalAdmin = await fetch(`${baseUrl}/portal`, {
      headers: { 'cookie': adminCookie }
    });
    assert.equal(resPortalAdmin.status, 200);
    const bodyPortalAdmin = await resPortalAdmin.text();
    assert.ok(bodyPortalAdmin.includes('Form 01: Administrator Privilege'));

    // 2. Try uploading form as employee (should be rejected with 403)
    const empForm = new FormData();
    empForm.append('form_file', new Blob(['test content'], { type: 'application/pdf' }), 'test-emp.pdf');
    const resUploadEmp = await fetch(`${baseUrl}/portal/forms`, {
      method: 'POST',
      headers: { 'cookie': employeeCookie },
      body: empForm
    });
    assert.equal(resUploadEmp.status, 403);

    // 3. Try uploading form with invalid extension as admin (should be rejected with 400)
    const badForm = new FormData();
    badForm.append('form_file', new Blob(['test content'], { type: 'image/png' }), 'test.png');
    const resUploadBad = await fetch(`${baseUrl}/portal/forms`, {
      method: 'POST',
      headers: { 'cookie': adminCookie },
      body: badForm
    });
    assert.equal(resUploadBad.status, 400);
    const bodyUploadBad = await resUploadBad.json();
    assert.equal(bodyUploadBad.success, false);
    assert.ok(bodyUploadBad.error.includes('Unsupported file type'));

    // 4. Upload valid PDF as admin (should succeed)
    const goodForm = new FormData();
    goodForm.append('form_file', new Blob(['pdf mock content'], { type: 'application/pdf' }), 'Form 10 New Asset Guide.pdf');
    const resUploadGood = await fetch(`${baseUrl}/portal/forms`, {
      method: 'POST',
      headers: { 'cookie': adminCookie },
      body: goodForm
    });
    assert.equal(resUploadGood.status, 200);
    const bodyUploadGood = await resUploadGood.json();
    assert.equal(bodyUploadGood.success, true);
    assert.equal(bodyUploadGood.form.filename, 'Form 10 New Asset Guide.pdf');
    const formId = bodyUploadGood.form.id;

    // Verify it is now in the database
    const dbForm = await dbGet(testDbPath, "SELECT * FROM forms WHERE id = ?", [formId]);
    assert.ok(dbForm);
    assert.equal(dbForm.filename, 'Form 10 New Asset Guide.pdf');

    // 5. Try deleting as employee (should be rejected with 403)
    const resDeleteEmp = await fetch(`${baseUrl}/portal/forms/${formId}`, {
      method: 'DELETE',
      headers: { 'cookie': employeeCookie }
    });
    assert.equal(resDeleteEmp.status, 403);

    // 6. Delete as admin (should succeed)
    const resDeleteAdmin = await fetch(`${baseUrl}/portal/forms/${formId}`, {
      method: 'DELETE',
      headers: { 'cookie': adminCookie }
    });
    assert.equal(resDeleteAdmin.status, 200);
    const bodyDeleteAdmin = await resDeleteAdmin.json();
    assert.equal(bodyDeleteAdmin.success, true);

    // Verify it is removed from the database
    const deletedDbForm = await dbGet(testDbPath, "SELECT * FROM forms WHERE id = ?", [formId]);
    assert.equal(deletedDbForm, undefined);

  } catch (err) {
    console.error("Test execution failed!");
    console.error("--- Server Stdout ---");
    console.error(stdoutData);
    console.error("--- Server Stderr ---");
    console.error(stderrData);
    throw err;
  } finally {
    child.kill();
    // Cleanup temp dir
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (e) {}
  }
});
