'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs2 = require('node:fs');
const os = require('node:os');
const path2 = require('node:path');
const sqlite3 = require('sqlite3').verbose();
const writeXlsxFile = require('write-excel-file/node');
const bcrypt = require('bcrypt');

const projectRoot = path2.resolve(__dirname, '..');

function dbGet(dbPath, sql, params) {
  if (!params) params = [];
  return new Promise(function(resolve, reject) {
    const db = new sqlite3.Database(dbPath);
    db.get(sql, params, function(err, row) { db.close(); if (err) reject(err); else resolve(row); });
  });
}

function dbRun(dbPath, sql, params) {
  if (!params) params = [];
  return new Promise(function(resolve, reject) {
    const db = new sqlite3.Database(dbPath);
    db.run(sql, params, function(err) { db.close(); if (err) reject(err); else resolve(this); });
  });
}

async function waitForHealth(baseUrl, child) {
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error('Server exited early code=' + child.exitCode);
    try { const r = await fetch(baseUrl + '/api/health'); if (r.ok) return; } catch(e) {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('Server did not become healthy');
}

function spawnServer(port, dbPath) {
  return spawn(process.execPath, ['src/server.js'], {
    cwd: projectRoot,
    env: Object.assign({}, process.env, {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      DB_PATH: dbPath,
      JWT_SECRET: 'test-secret-that-is-long-enough-for-tests',
      ADMIN_USERNAME: 'testadmin',
      ADMIN_PASSWORD: 'StrongTestPassword123!'
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
}

async function loginRaw(baseUrl, username, password) {
  return fetch(baseUrl + '/login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username, password }),
    redirect: 'manual'
  });
}

async function loginForCookie(baseUrl, username, password) {
  const r = await loginRaw(baseUrl, username, password);
  assert.equal(r.status, 302, '302 expected for ' + username);
  return r.headers.get('set-cookie');
}

async function buildEmpWorkbook(rows) {
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  const data = [
    headers.map(header => ({ value: header })),
    ...rows.map(row => headers.map(header => ({ value: row[header] })))
  ];
  const file = await writeXlsxFile(data, { type: 'buffer', sheet: 'Employees' });
  return file.toBuffer();
}

async function uploadSync(baseUrl, cookie, buf, expectedStatus) {
  if (!expectedStatus) expectedStatus = 200;
  const form = new FormData();
  form.append('excel_file',
    new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'employees.xlsx'
  );
  const r = await fetch(baseUrl + '/employees/import', {
    method: 'POST', headers: { cookie }, body: form, redirect: 'manual'
  });
  assert.equal(r.status, expectedStatus, 'import ' + r.status + ' != ' + expectedStatus);
  return r.text();
}

test('security headers and legacy page whitelist are enforced', async function(t) {
  const tempDir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'cx-sec-headers-'));
  const dbPath = path2.join(tempDir, 'database.sqlite');
  const port = 8050 + Math.floor(Math.random() * 49);
  const baseUrl = 'http://127.0.0.1:' + port;
  const child = spawnServer(port, dbPath);
  child.stderr.on('data', function() {});
  t.after(async function() {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
    fs2.rmSync(tempDir, { recursive: true, force: true });
  });
  await waitForHealth(baseUrl, child);

  const health = await fetch(baseUrl + '/api/health');
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(health.headers.get('x-frame-options'), 'DENY');
  assert.match(health.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  assert.equal(health.headers.get('referrer-policy'), 'same-origin');

  const adminCookie = await loginForCookie(baseUrl, 'testadmin', 'StrongTestPassword123!');
  const unknownPage = await fetch(baseUrl + '/../../server', {
    headers: { cookie: adminCookie },
    redirect: 'manual'
  });
  assert.equal(unknownPage.status, 404);

  const employeeHash = await bcrypt.hash('empPassword123!', 10);
  await dbRun(dbPath, "INSERT INTO users(id,username,password,role)VALUES('route-emp-user','routeemp',?,?)", [employeeHash, 'employee']);
  await dbRun(dbPath,
    "INSERT INTO employees(id,user_id,employee_no,drona_id,name,department,location,status)VALUES('route-emp','route-emp-user','ROUTE-1','route@cabs.bandom','Route Emp','IT','Pune','active')");
  const employeeCookie = await loginForCookie(baseUrl, 'routeemp', 'empPassword123!');
  const blocked = await fetch(baseUrl + '/employee-directory', {
    headers: { cookie: employeeCookie },
    redirect: 'manual'
  });
  assert.equal(blocked.status, 403);
});

// ─── T1: null/empty identifier guard ─────────────────────────────────────────
test('T1: null/empty identifier guard returns 400 with validation message', async function(t) {
  const tempDir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'cx-sec-t1-'));
  const dbPath = path2.join(tempDir, 'database.sqlite');
  const port = 8100 + Math.floor(Math.random() * 99);
  const baseUrl = 'http://127.0.0.1:' + port;
  const child = spawnServer(port, dbPath);
  child.stderr.on('data', function() {});
  t.after(async function() {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
    fs2.rmSync(tempDir, { recursive: true, force: true });
  });
  await waitForHealth(baseUrl, child);

  const rA = await loginRaw(baseUrl, '', 'somepassword');
  assert.equal(rA.status, 400, 'CaseA (empty username): got ' + rA.status);
  const bA = await rA.text();
  assert.match(bA, /Username and password are required/i, 'CaseA validation msg. Got: ' + bA.slice(0, 200));
  assert.doesNotMatch(bA, /Invalid username or password/i, 'CaseA must NOT return auth-failure msg');

  const rB = await loginRaw(baseUrl, 'someuser', '');
  assert.equal(rB.status, 400, 'CaseB (empty pw): got ' + rB.status);
  const bB = await rB.text();
  assert.match(bB, /Username and password are required/i, 'CaseB validation msg');

  const rC = await loginRaw(baseUrl, '', '');
  assert.equal(rC.status, 400, 'CaseC (both empty): got ' + rC.status);
  const bC = await rC.text();
  assert.match(bC, /Username and password are required/i, 'CaseC validation msg');
});

// ─── T2+T3: enumeration protection - identical 401 across collision/wrong-pw/no-user ──
test('T2+T3: enumeration - collision/wrong-pw/no-user all return identical 401 body', async function(t) {
  const tempDir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'cx-sec-t23-'));
  const dbPath = path2.join(tempDir, 'database.sqlite');
  const port = 8200 + Math.floor(Math.random() * 99);
  const baseUrl = 'http://127.0.0.1:' + port;
  const child = spawnServer(port, dbPath);
  let stderr = '';
  child.stderr.on('data', function(c) { stderr += c; });
  t.after(async function() {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
    fs2.rmSync(tempDir, { recursive: true, force: true });
  });
  await waitForHealth(baseUrl, child);

  const hA = await bcrypt.hash('pwA!secureXX', 10);
  const hB = await bcrypt.hash('pwB!secureXX', 10);
  // Two users whose employees share pis_pin PIN-COLDUP → triggers matches.length > 1
  await dbRun(dbPath,
    "INSERT INTO users(id,username,password,role)VALUES('cu1','col-alpha',?,?)",
    [hA, 'employee']);
  await dbRun(dbPath,
    "INSERT INTO users(id,username,password,role)VALUES('cu2','col-bravo',?,?)",
    [hB, 'employee']);
  await dbRun(dbPath,
    "INSERT INTO employees(id,user_id,employee_no,drona_id,name,department,location,status,pis_pin)VALUES('ce1','cu1','COL-1','col1@cabs.bandom','Col One','IT','Pune','active','PIN-COLDUP')");
  await dbRun(dbPath,
    "INSERT INTO employees(id,user_id,employee_no,drona_id,name,department,location,status,pis_pin)VALUES('ce2','cu2','COL-2','col2@cabs.bandom','Col Two','IT','Pune','active','PIN-COLDUP')");
  const hV = await bcrypt.hash('correctPw!ABC', 10);
  await dbRun(dbPath,
    "INSERT INTO users(id,username,password,role)VALUES('eu1','enumuser',?,?)",
    [hV, 'employee']);
  await dbRun(dbPath,
    "INSERT INTO employees(id,user_id,employee_no,drona_id,name,department,location,status)VALUES('ee1','eu1','ENUM-1','enum@cabs.bandom','Enum User','IT','Pune','active')");

  // T2: collision → generic auth error
  const rC = await loginRaw(baseUrl, 'PIN-COLDUP', 'pwA!secureXX');
  assert.equal(rC.status, 401, 'Collision: expected 401 got ' + rC.status + ' stderr=' + stderr);
  const bC = await rC.text();
  assert.match(bC, /Invalid username or password/i,
    'Collision must return generic error. Got: ' + bC.slice(0, 300));
  assert.doesNotMatch(bC, /Multiple matching|collision|contact support/i,
    'Collision must NOT leak collision detail to client');

  // T3: wrong password on real user
  const rW = await loginRaw(baseUrl, 'enumuser', 'wrongPassword!');
  assert.equal(rW.status, 401, 'Wrong-pw: expected 401 got ' + rW.status);
  const bW = await rW.text();
  assert.match(bW, /Invalid username or password/i, 'Wrong-pw generic msg');

  // T3: nonexistent user
  const rN = await loginRaw(baseUrl, 'nonexistent_xyz', 'anything!');
  assert.equal(rN.status, 401, 'No-user: expected 401 got ' + rN.status);
  const bN = await rN.text();
  assert.match(bN, /Invalid username or password/i, 'No-user generic msg');

  // All three error strings must be byte-identical
  const extract = function(html) {
    const m = html.match(/Invalid username or password/i);
    return m ? m[0].toLowerCase() : null;
  };
  assert.equal(extract(bC), extract(bW), 'Collision and wrong-pw error text must be identical');
  assert.equal(extract(bW), extract(bN), 'Wrong-pw and no-user error text must be identical');
});

// ─── T4+T5: deactivated: wrong-pw hides status, correct-pw reveals it ────────
test('T4+T5: deactivated account - wrong-pw hides status correct-pw reveals it', async function(t) {
  const tempDir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'cx-sec-t45-'));
  const dbPath = path2.join(tempDir, 'database.sqlite');
  const port = 8300 + Math.floor(Math.random() * 99);
  const baseUrl = 'http://127.0.0.1:' + port;
  const child = spawnServer(port, dbPath);
  let stderr = '';
  child.stderr.on('data', function(c) { stderr += c; });
  t.after(async function() {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
    fs2.rmSync(tempDir, { recursive: true, force: true });
  });
  await waitForHealth(baseUrl, child);

  const correctPw = 'correctPw!DeactABC';
  const h = await bcrypt.hash(correctPw, 10);
  await dbRun(dbPath, "INSERT INTO users(id,username,password,role)VALUES('du1','deactuser',?,?)", [h, 'employee']);
  await dbRun(dbPath,
    "INSERT INTO employees(id,user_id,employee_no,drona_id,name,department,location,status)VALUES('de1','du1','DEACT-1','deact@cabs.bandom','Deact User','IT','Pune','inactive')");

  // T4: wrong password → MUST return generic auth error, NOT reveal deactivated status
  const rW = await loginRaw(baseUrl, 'deactuser', 'wrongPassword!');
  assert.equal(rW.status, 401, 'T4: expected 401 got ' + rW.status);
  const bW = await rW.text();
  assert.match(bW, /Invalid username or password/i,
    'T4: must return generic error when pw wrong. Got: ' + bW.slice(0, 200));
  assert.doesNotMatch(bW, /Account is deactivated/i,
    'T4: MUST NOT reveal Account-is-deactivated message when password is wrong — enumeration leak!');

  // T5: correct password → MUST reveal deactivated status
  const rG = await loginRaw(baseUrl, 'deactuser', correctPw);
  assert.equal(rG.status, 401, 'T5: expected 401 got ' + rG.status);
  const bG = await rG.text();
  assert.match(bG, /Account is deactivated/i,
    'T5: correct-pw on deactivated must reveal deactivated status. Got: ' + bG.slice(0, 200));
  assert.match(bG, /contact administration/i, 'T5: must include contact administration msg');
});

// ─── T6: temp password generation on new employee sync ───────────────────────
test('T6: new employee sync - hashed temp pw in report never in logs must_change_password=1', async function(t) {
  const tempDir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'cx-sec-t6-'));
  const dbPath = path2.join(tempDir, 'database.sqlite');
  const port = 8400 + Math.floor(Math.random() * 99);
  const baseUrl = 'http://127.0.0.1:' + port;
  const child = spawnServer(port, dbPath);
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', function(c) { stdout += c; });
  child.stderr.on('data', function(c) { stderr += c; });
  t.after(async function() {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
    fs2.rmSync(tempDir, { recursive: true, force: true });
  });
  await waitForHealth(baseUrl, child);

  const adminCookie = await loginForCookie(baseUrl, 'testadmin', 'StrongTestPassword123!');
  const buf = await buildEmpWorkbook([{
    employeeId: 'NEW-EMP-9001', fullName: 'New Hire Test', DronaId: 'newhire9001@cabs.bandom'
  }]);
  const reportHtml = await uploadSync(baseUrl, adminCookie, buf, 200);

  // Report must include a temp_ password
  assert.match(reportHtml, /temp_[a-f0-9]{12}/i,
    'Sync report must include temp_ pw. Got: ' + reportHtml.slice(0, 600));
  const m = reportHtml.match(/temp_[a-f0-9]{12}/i);
  assert.ok(m, 'Must find temp_<hex> in sync report');
  const tempPlaintext = m[0];

  // DB: user row must have must_change_password = 1 and bcrypt hash
  const userRow = await dbGet(dbPath,
    "SELECT u.password, u.must_change_password FROM users u JOIN employees e ON u.id = e.user_id WHERE e.employee_no = 'NEW-EMP-9001'");
  assert.ok(userRow, 'User row must exist after sync');
  assert.equal(userRow.must_change_password, 1, 'must_change_password must be 1 for new employee');
  assert.match(userRow.password, /^[$]2[ab][$]/,
    'Stored pw must be bcrypt hash. Got: ' + userRow.password);
  assert.notEqual(userRow.password, tempPlaintext, 'Stored pw must be hash not plaintext');

  // Plaintext must NOT appear in server logs
  assert.ok(!stdout.includes(tempPlaintext), 'Temp pw MUST NOT appear in stdout. tail: ' + stdout.slice(-200));
  assert.ok(!stderr.includes(tempPlaintext), 'Temp pw MUST NOT appear in stderr. tail: ' + stderr.slice(-200));

  // Hash must actually validate against the plaintext (sanity check)
  const hashValid = await bcrypt.compare(tempPlaintext, userRow.password);
  assert.ok(hashValid, 'bcrypt.compare(tempPlaintext, storedHash) must be true');
});

// ─── T7: existing password survives resync ────────────────────────────────────
test('T7: existing user password survives resync unchanged', async function(t) {
  const tempDir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'cx-sec-t7-'));
  const dbPath = path2.join(tempDir, 'database.sqlite');
  const port = 8500 + Math.floor(Math.random() * 99);
  const baseUrl = 'http://127.0.0.1:' + port;
  const child = spawnServer(port, dbPath);
  let stderr = '';
  child.stderr.on('data', function(c) { stderr += c; });
  t.after(async function() {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
    fs2.rmSync(tempDir, { recursive: true, force: true });
  });
  await waitForHealth(baseUrl, child);

  const origPw = 'OriginalSecure!123';
  const changedPw = 'ChangedSecure!456';
  const origH = await bcrypt.hash(origPw, 10);
  const chanH = await bcrypt.hash(changedPw, 10);

  await dbRun(dbPath, "INSERT INTO users(id,username,password,role)VALUES('resync-u1','resync@cabs.bandom',?,?)",
    [origH, 'employee']);
  await dbRun(dbPath,
    "INSERT INTO employees(id,user_id,employee_no,drona_id,name,department,location,status)VALUES('resync-e1','resync-u1','RESYNC-EMP-001','resync@cabs.bandom','Resync User','IT','Pune','active')");

  // Simulate user changing their password (direct DB update)
  await dbRun(dbPath, "UPDATE users SET password=? WHERE id='resync-u1'", [chanH]);

  const rBefore = await loginRaw(baseUrl, 'resync@cabs.bandom', changedPw);
  assert.equal(rBefore.status, 302, 'Changed pw must work before resync');

  const adminCookie = await loginForCookie(baseUrl, 'testadmin', 'StrongTestPassword123!');
  const buf = await buildEmpWorkbook([{
    employeeId: 'RESYNC-EMP-001', fullName: 'Resync User Updated', DronaId: 'resync@cabs.bandom'
  }]);
  await uploadSync(baseUrl, adminCookie, buf, 200);

  // After resync: changed pw must still work
  const rAfterC = await loginRaw(baseUrl, 'resync@cabs.bandom', changedPw);
  assert.equal(rAfterC.status, 302, 'Changed pw must survive resync. stderr=' + stderr);

  // After resync: original (pre-change) pw must fail
  const rAfterO = await loginRaw(baseUrl, 'resync@cabs.bandom', origPw);
  assert.equal(rAfterO.status, 401, 'Original pre-change pw must NOT work after resync');
});

// ─── T8: deactivation on sync + asset reclaim ────────────────────────────────
test('T8: omitted employee deactivated and assigned asset reclaimed', async function(t) {
  const tempDir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'cx-sec-t8-'));
  const dbPath = path2.join(tempDir, 'database.sqlite');
  const port = 8600 + Math.floor(Math.random() * 99);
  const baseUrl = 'http://127.0.0.1:' + port;
  const child = spawnServer(port, dbPath);
  let stderr = '';
  child.stderr.on('data', function(c) { stderr += c; });
  t.after(async function() {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
    fs2.rmSync(tempDir, { recursive: true, force: true });
  });
  await waitForHealth(baseUrl, child);

  const empH = await bcrypt.hash('Emp!Secure123', 10);
  await dbRun(dbPath, "INSERT INTO users(id,username,password,role)VALUES('offb-u1','offbuser',?,?)", [empH, 'employee']);
  await dbRun(dbPath,
    "INSERT INTO employees(id,user_id,employee_no,drona_id,name,department,location,status)VALUES('offb-e1','offb-u1','OFFB-EMP-001','offb@cabs.bandom','Offboard User','IT','Pune','active')");
  await dbRun(dbPath,
    "INSERT INTO assets(id,asset_tag,brand,model,serial_number,category,status,current_owner_id)VALUES('offb-ast-1','AST-OFFB-1','Dell','Latitude','SN-OFFB-1','Laptop','assigned','offb-e1')");

  const adminCookie = await loginForCookie(baseUrl, 'testadmin', 'StrongTestPassword123!');
  const buf = await buildEmpWorkbook([{
    employeeId: 'DUMMY-KEEPER', fullName: 'Dummy Keeper', DronaId: 'dummy@cabs.bandom'
  }]);
  await uploadSync(baseUrl, adminCookie, buf, 200);

  // Employee must now be inactive
  const emp = await dbGet(dbPath, "SELECT status FROM employees WHERE id='offb-e1'");
  assert.equal(emp.status, 'inactive', 'Employee must be deactivated. Got: ' + emp.status);

  // Asset must be reclaimed
  const asset = await dbGet(dbPath, "SELECT status, current_owner_id FROM assets WHERE id='offb-ast-1'");
  assert.equal(asset.status, 'available', 'Asset must be available. Got: ' + asset.status);
  assert.equal(asset.current_owner_id, null, 'Asset owner must be NULL. Got: ' + asset.current_owner_id);

  // asset_history must document the auto-recovery
  const hist = await dbGet(dbPath,
    "SELECT * FROM asset_history WHERE asset_id='offb-ast-1' ORDER BY rowid DESC LIMIT 1");
  assert.ok(hist, 'asset_history row must exist documenting auto-reclaim');

  // Deactivated login with correct pw must show deactivated message (not generic)
  const rLogin = await loginRaw(baseUrl, 'offbuser', 'Emp!Secure123');
  assert.equal(rLogin.status, 401, 'Deactivated employee login must return 401. Got: ' + rLogin.status);
  const lb = await rLogin.text();
  assert.match(lb, /Account is deactivated/i,
    'Deactivated+correct-pw must see deactivated msg. Got: ' + lb.slice(0, 200));
});

// ─── T9: rehire safety — no auto-reactivation ────────────────────────────────
test('T9: rehire in sheet does not auto-reactivate deactivated employee', async function(t) {
  const tempDir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'cx-sec-t9-'));
  const dbPath = path2.join(tempDir, 'database.sqlite');
  const port = 8700 + Math.floor(Math.random() * 99);
  const baseUrl = 'http://127.0.0.1:' + port;
  const child = spawnServer(port, dbPath);
  let stderr = '';
  child.stderr.on('data', function(c) { stderr += c; });
  t.after(async function() {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
    fs2.rmSync(tempDir, { recursive: true, force: true });
  });
  await waitForHealth(baseUrl, child);

  const rH = await bcrypt.hash('Rehire!Secure123', 10);
  await dbRun(dbPath, "INSERT INTO users(id,username,password,role)VALUES('rhr-u1','rehire@cabs.bandom',?,?)", [rH, 'employee']);
  await dbRun(dbPath,
    "INSERT INTO employees(id,user_id,employee_no,drona_id,name,department,location,status)VALUES('rhr-e1','rhr-u1','RHR-EMP-001','rehire@cabs.bandom','Rehire User','IT','Pune','inactive')");

  const adminCookie = await loginForCookie(baseUrl, 'testadmin', 'StrongTestPassword123!');
  const buf = await buildEmpWorkbook([{
    employeeId: 'RHR-EMP-001', fullName: 'Rehire User', DronaId: 'rehire@cabs.bandom'
  }]);
  await uploadSync(baseUrl, adminCookie, buf, 200);

  // Status must remain inactive
  const emp = await dbGet(dbPath, "SELECT status FROM employees WHERE id='rhr-e1'");
  assert.equal(emp.status, 'inactive', 'Resynced inactive employee MUST remain inactive. Got: ' + emp.status);

  // Login must still be rejected with deactivated message
  const rLogin = await loginRaw(baseUrl, 'rehire@cabs.bandom', 'Rehire!Secure123');
  assert.equal(rLogin.status, 401, 'Resynced inactive login must still be rejected. Got: ' + rLogin.status);
  const lb = await rLogin.text();
  assert.match(lb, /Account is deactivated/i,
    'Must still see deactivated msg. Got: ' + lb.slice(0, 200));
});

// ─── T10: header validation — presence-only, not exact-match ─────────────────
test('T10: header validation checks presence of mandatory columns not exact set', async function(t) {
  const tempDir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'cx-sec-t10-'));
  const dbPath = path2.join(tempDir, 'database.sqlite');
  const port = 8800 + Math.floor(Math.random() * 99);
  const baseUrl = 'http://127.0.0.1:' + port;
  const child = spawnServer(port, dbPath);
  let stderr = '';
  child.stderr.on('data', function(c) { stderr += c; });
  t.after(async function() {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
    fs2.rmSync(tempDir, { recursive: true, force: true });
  });
  await waitForHealth(baseUrl, child);

  const adminCookie = await loginForCookie(baseUrl, 'testadmin', 'StrongTestPassword123!');

  // Case A: mandatory + optional extra columns → must succeed
  const bufA = await buildEmpWorkbook([{
    employeeId: 'HDR-EMP-001',
    fullName: 'Header Test User',
    DronaId: 'hdrtest@cabs.bandom',
    GovId: 'GV-001',
    dob: '1990-01-01',
    title: 'Engineer'
  }]);
  const rptA = await uploadSync(baseUrl, adminCookie, bufA, 200);
  assert.match(rptA, /Imported/i,
    'Case A with optional extras: import must succeed. Got: ' + rptA.slice(0, 300));
  const empA = await dbGet(dbPath, "SELECT employee_no FROM employees WHERE employee_no='HDR-EMP-001'");
  assert.ok(empA, 'Case A: employee row must be created');

  // Case B: missing mandatory column (fullName) → must 400, zero rows written
  const bufB = await buildEmpWorkbook([{ employeeId: 'HDR-EMP-002', DronaId: 'hdrtest2@cabs.bandom', GovId: 'GV-002' }]);
  const form2 = new FormData();
  form2.append('excel_file',
    new Blob([bufB], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'employees.xlsx');
  const rB = await fetch(baseUrl + '/employees/import', {
    method: 'POST', headers: { cookie: adminCookie }, body: form2, redirect: 'manual'
  });
  assert.equal(rB.status, 400, 'Case B missing fullName: must return 400. Got: ' + rB.status);

  // Verify no partial write
  const empB = await dbGet(dbPath, "SELECT employee_no FROM employees WHERE employee_no='HDR-EMP-002'");
  assert.equal(empB, undefined, 'Case B: no rows must be written on validation-rejected import');
});

// ─── T11: Security headers emitted on normal responses ─────────────────────
test('T11: Security headers are emitted on normal responses', async function(t) {
  const tempDir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'cx-sec-t11-'));
  const dbPath = path2.join(tempDir, 'database.sqlite');
  const port = 8900 + Math.floor(Math.random() * 99);
  const baseUrl = 'http://127.0.0.1:' + port;
  const child = spawnServer(port, dbPath);
  t.after(async function() {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
    fs2.rmSync(tempDir, { recursive: true, force: true });
  });
  await waitForHealth(baseUrl, child);

  const res = await fetch(baseUrl + '/login');
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('content-security-policy'), 'CSP header must be present');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff', 'nosniff header must be present');
  assert.equal(res.headers.get('x-frame-options'), 'DENY', 'X-Frame-Options header must be present');
  assert.ok(res.headers.get('permissions-policy'), 'Permissions-Policy header must be present');
});

// ─── T12: Unknown/dynamic page names return 404 ─────────────────────────────
test('T12: Unknown or dynamic page names return 404 instead of rendering templates', async function(t) {
  const tempDir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'cx-sec-t12-'));
  const dbPath = path2.join(tempDir, 'database.sqlite');
  const port = 8950 + Math.floor(Math.random() * 99);
  const baseUrl = 'http://127.0.0.1:' + port;
  const child = spawnServer(port, dbPath);
  t.after(async function() {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
    fs2.rmSync(tempDir, { recursive: true, force: true });
  });
  await waitForHealth(baseUrl, child);

  const adminCookie = await loginForCookie(baseUrl, 'testadmin', 'StrongTestPassword123!');

  const r1 = await fetch(baseUrl + '/nonexistent-page-12345', { headers: { cookie: adminCookie } });
  assert.equal(r1.status, 404, 'Unknown page slug must return 404');

  const r2 = await fetch(baseUrl + '/../package.json', { headers: { cookie: adminCookie } });
  assert.equal(r2.status, 404, 'Path traversal page slug must return 404');
});

// ─── T13: Employee users remain blocked from admin pages (403) ───────────────
test('T13: Employee users remain blocked from admin-only pages with 403', async function(t) {
  const tempDir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'cx-sec-t13-'));
  const dbPath = path2.join(tempDir, 'database.sqlite');
  const port = 8980 + Math.floor(Math.random() * 99);
  const baseUrl = 'http://127.0.0.1:' + port;
  const child = spawnServer(port, dbPath);
  t.after(async function() {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
    fs2.rmSync(tempDir, { recursive: true, force: true });
  });
  await waitForHealth(baseUrl, child);

  const empH = await bcrypt.hash('EmpPassword123!', 10);
  await dbRun(dbPath, "INSERT INTO users (id, username, password, role) VALUES ('emp-u-1', 'empuser', ?, 'employee')", [empH]);

  const empCookie = await loginForCookie(baseUrl, 'empuser', 'EmpPassword123!');

  const rReports = await fetch(baseUrl + '/reports', { headers: { cookie: empCookie } });
  assert.equal(rReports.status, 403, 'Employee must be blocked from /reports with 403');

  const rApprovals = await fetch(baseUrl + '/approvals', { headers: { cookie: empCookie } });
  assert.equal(rApprovals.status, 403, 'Employee must be blocked from /approvals with 403');
});
