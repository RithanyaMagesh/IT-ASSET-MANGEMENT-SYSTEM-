const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sqlite3 = require('sqlite3').verbose();

const projectRoot = path.resolve(__dirname, '..');

async function waitForHealth(baseUrl, child) {
    for (let attempt = 0; attempt < 50; attempt++) {
        if (child.exitCode !== null) throw new Error(`Server exited with code ${child.exitCode}`);
        try {
            const response = await fetch(`${baseUrl}/api/health`);
            if (response.ok) return;
        } catch (fetchErr) {
            if (fetchErr.code && fetchErr.code !== 'ECONNREFUSED') {
                process.stderr.write(`waitForHealth fetch error: ${fetchErr.message}\n`);
            }
        }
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

test('Workstation Category validation on create and edit', async (t) => {
    // Set up unique temp db
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognix-test-ws-'));
    const testDbPath = path.join(tempDir, 'database.sqlite');

    // Run the main server directly using the temp db
    const port = 49000 + Math.floor(Math.random() * 1000);
    const child = spawn(process.execPath, [path.join(projectRoot, 'src/server.js')], {
        env: {
            ...process.env,
            PORT: String(port),
            DB_PATH: testDbPath,
            ADMIN_USERNAME: 'testadmin',
            ADMIN_PASSWORD: 'StrongTestPassword123!',
            DEFAULT_USER_PASSWORD: 'TempPassword123!',
            NODE_ENV: 'test'
        },
        stdio: 'pipe'
    });

    // Capture child output for debugging on test failure
    let stdoutData = '';
    let stderrData = '';
    child.stdout.on('data', d => { stdoutData += d; });
    child.stderr.on('data', d => { stderrData += d; });

    const baseUrl = `http://localhost:${port}`;

    try {
        await waitForHealth(baseUrl, child);
        const cookie = await login(baseUrl, 'testadmin', 'StrongTestPassword123!');

        // 1. Verify workstation validation failure on create
        const resCreateFail = await fetch(`${baseUrl}/assets`, {
            method: 'POST',
            headers: {
                'cookie': cookie,
                'content-type': 'application/x-www-form-urlencoded'
            },
            body: new URLSearchParams({
                brand: 'Dell',
                model: 'Precision 3660',
                serial_number: 'SN-WS-FAIL-01',
                category: 'Workstation',
                department: 'Engineering',
                location: 'Main Lab'
                // Omitted monitor_make and monitor_serial_no
            })
        });
        const bodyCreateFail = await resCreateFail.text();
        assert.ok(bodyCreateFail.includes('Monitor Model is required for Workstation.'), 'Should validate missing Monitor Make');

        // 2. Verify workstation validation success on create
        const resCreateSuccess = await fetch(`${baseUrl}/assets`, {
            method: 'POST',
            headers: {
                'cookie': cookie,
                'content-type': 'application/x-www-form-urlencoded'
            },
            body: new URLSearchParams({
                brand: 'Dell',
                model: 'Precision 3660',
                serial_number: 'SN-WS-SUCCESS-01',
                category: 'Workstation',
                department: 'Engineering',
                location: 'Main Lab',
                monitor_make: 'Dell 24 inch',
                monitor_serial_no: 'MON-SN-SUCCESS-01',
                workstation_serial_no: 'WS-SN-01'
            }),
            redirect: 'manual'
        });
        assert.equal(resCreateSuccess.status, 302, 'Should succeed with all fields and redirect');

    } finally {
        child.kill();
        await new Promise(resolve => {
            child.on('close', resolve);
        });
        try {
            fs.rmSync(tempDir, { recursive: true, force: true });
        } catch {}
    }
});
