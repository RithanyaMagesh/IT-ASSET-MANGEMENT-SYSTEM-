const { query } = require('./db');

async function main() {
    try {
        const pending = await query("SELECT r.id, r.employee_id, r.category, r.status, e.name FROM requests r JOIN employees e ON r.employee_id = e.id WHERE r.status = 'pending'");
        console.log("Pending Requests:", pending);
    } catch(e) {
        console.error(e);
    }
}

main();
