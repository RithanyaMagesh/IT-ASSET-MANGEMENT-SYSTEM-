const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

if (!process.env.NODE_ENV) {
    process.env.NODE_ENV = 'development';
}

const dbFile = path.resolve(__dirname, '../database.sqlite');
const serverScript = path.resolve(__dirname, 'server.js');

function killPort(port) {
    try {
        let killed = false;
        if (process.platform === 'win32') {
            const output = execFileSync('netstat', ['-ano']).toString();
            const lines = output.split('\n');
            const pids = new Set();
            for (const line of lines) {
                if (line.includes(`:${port}`)) {
                    const parts = line.trim().split(/\s+/);
                    const localAddress = parts[1] || '';
                    if (localAddress.endsWith(`:${port}`)) {
                        const pid = parts[parts.length - 1];
                        if (pid && pid !== '0' && pid !== 'LISTENING' && /^\d+$/.test(pid)) {
                            pids.add(pid);
                        }
                    }
                }
            }
            for (const pid of pids) {
                console.log(`[0] Found process ${pid} on port ${port}. Terminating it...`);
                execFileSync('taskkill', ['/PID', pid, '/F']);
                killed = true;
            }
        } else {
            const rawPid = execFileSync('lsof', ['-t', `-i:${port}`]).toString().trim();
            if (rawPid) {
                const pids = rawPid.split(/\s+/).filter(p => /^\d+$/.test(p));
                for (const pid of pids) {
                    console.log(`[0] Found process ${pid} on port ${port}. Terminating it...`);
                    execFileSync('kill', ['-9', pid]);
                    killed = true;
                }
            }
        }
        if (killed) {
            // Give the OS a brief moment to clean up process resources and release SQLite file locks
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
        }
    } catch (e) {
        // Port not in use or failed to kill
    }
}

async function main() {
    console.log("=== D- Sampada Startup Sequence ===");
    
    const port = process.env.PORT || 3000;
    killPort(port);
    
    let shouldSeed = false;
    
    // 1. Check if DB exists
    if (!fs.existsSync(dbFile)) {
        console.log("[1] No database found. SQLite file will be created automatically.");
        shouldSeed = true;
    } else {
        console.log("[1] Database already exists.");
    }
    
    // Initialize schema
    const { initDB, get, db } = require('./db.js');
    console.log("[2] Initializing database schema...");
    await initDB();
    console.log("    Schema initialized successfully.");

    const userCount = await get(`SELECT count(*) as count FROM users`);
    if (userCount.count === 0) {
        shouldSeed = true;
    }

    // 2. Seed Data if the DB file is new or the schema is empty
    if (shouldSeed) {
        console.log("[3] Seeding database with realistic local demo data...");
        const { seedData } = require('./seed.js');
        await seedData();
        console.log("    Seeding complete.");
    } else {
        console.log(`[3] Database already seeded with ${userCount.count} users. Skipping generation.`);
    }

    // Close the database connection to release the file lock and encrypt the file
    await new Promise((resolve) => db.close(() => resolve()));

    // 3. Start Backend
    console.log("[4] Starting Express server...");
    const serverProcess = spawn(process.execPath, [serverScript], { stdio: 'inherit' });

    // Ensure the Express server process is killed when start-dev exits
    const cleanup = () => {
        if (serverProcess && !serverProcess.killed) {
            try {
                serverProcess.kill('SIGTERM');
            } catch (err) {
                // Ignore kill errors
            }
        }
    };

    process.on('exit', cleanup);
    process.on('SIGINT', () => {
        cleanup();
        process.exit(0);
    });
    process.on('SIGTERM', () => {
        cleanup();
        process.exit(0);
    });
    process.on('uncaughtException', (err) => {
        console.error("Uncaught exception in dev runner:", err);
        cleanup();
        process.exit(1);
    });

    // 4. Open Browser
    setTimeout(async () => {
        console.log(`[5] Opening browser to http://localhost:${port}`);
        try {
            const open = (await import('open')).default;
            await open(`http://localhost:${port}`);
        } catch (e) {
            console.log("Could not open browser automatically.");
        }
    }, 1500); // Wait briefly for server to bind

    serverProcess.on('close', (code) => {
        console.log(`Server process exited with code ${code}`);
        process.exit(code || 0);
    });
}

main().catch(console.error);
