const { request } = require('http');

function postJson(url, data) {
    return new Promise((resolve, reject) => {
        const u = new URL(url);
        const postData = JSON.stringify(data);
        const req = request({
            hostname: u.hostname,
            port: u.port,
            path: u.pathname,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(postData)
            }
        }, (res) => {
            const cookies = res.headers['set-cookie'] || [];
            let body = '';
            res.on('data', chunk => body += chunk);
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, cookies, body }));
        });
        req.on('error', reject);
        req.write(postData);
        req.end();
    });
}

function getHtml(url, cookie) {
    return new Promise((resolve, reject) => {
        const u = new URL(url);
        const req = request({
            hostname: u.hostname,
            port: u.port,
            path: u.pathname,
            method: 'GET',
            headers: {
                'Cookie': cookie
            }
        }, (res) => {
            let body = '';
            res.on('data', chunk => body += chunk);
            res.on('end', () => resolve(body));
        });
        req.on('error', reject);
        req.end();
    });
}

async function run() {
    console.log("=== Testing Portal Dropdown HTML ===");

    // 1. Log in as user1 (employee)
    const loginUser = await postJson('http://localhost:3000/login', { username: 'user1', password: 'admin' });
    const cookieUser = loginUser.cookies.map(c => c.split(';')[0]).join('; ');
    const htmlUser = await getHtml('http://localhost:3000/portal', cookieUser);
    
    console.log("\n[1] user1 portal ticket-modal select tag:");
    const selectUser = htmlUser.match(/<select name="asset_id"[\s\S]*?<\/select>/);
    console.log(selectUser ? selectUser[0] : "Select tag not found!");

    // 2. Log in as admin (super_admin)
    const loginAdmin = await postJson('http://localhost:3000/login', { username: 'admin', password: 'admin' });
    const cookieAdmin = loginAdmin.cookies.map(c => c.split(';')[0]).join('; ');
    const htmlAdmin = await getHtml('http://localhost:3000/portal', cookieAdmin);

    console.log("\n[2] admin portal ticket-modal select tag:");
    const selectAdmin = htmlAdmin.match(/<select name="asset_id"[\s\S]*?<\/select>/);
    console.log(selectAdmin ? selectAdmin[0] : "Select tag not found!");
}

run().catch(console.error);
