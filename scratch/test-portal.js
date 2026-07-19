const { query } = require('../src/db.js');

async function test() {
    const role = 'super_admin';
    const employee_id = null;

    const assignedAssets = role === 'employee'
        ? (employee_id ? await query(
            `SELECT id, asset_tag, brand, model FROM assets WHERE current_owner_id = ? AND status = 'assigned'`,
            [employee_id]
          ) : [])
        : await query(`SELECT id, asset_tag, brand, model FROM assets ORDER BY asset_tag`);

    console.log("Assigned assets count for super_admin:", assignedAssets.length);
    console.log("Assigned assets details:", assignedAssets);
}

test().catch(console.error);
