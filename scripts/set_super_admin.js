/**
 * set_super_admin.js
 * 
 * A CLI utility script to promote a regular user to a 'super_admin' role.
 * Usage: node scripts/set_super_admin.js <username>
 */

const sqlite3 = require('sqlite3').verbose();
const path = require('path');

// Connect to the SQLite database
const dbPath = path.join(__dirname, '..', 'database.sqlite');
const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error('Error opening database', err);
        process.exit(1);
    }
});

// Retrieve username from CLI arguments
const username = process.argv[2];

if (!username) {
    console.error('Usage: node set_super_admin.js <username>');
    process.exit(1);
}

// Locate the user and update their authorization role to 'super_admin'
db.get('SELECT id FROM users WHERE username = ?', [username], (err, row) => {
    if (err) {
        console.error('Database error:', err);
        db.close();
        return;
    }
    if (!row) {
        console.error(`User ${username} not found`);
        db.close();
        return;
    }

    db.run(`UPDATE users SET role = 'super_admin' WHERE id = ?`, [row.id], function(err) {
        if (err) {
            console.error('Error updating role:', err);
        } else {
            console.log(`Successfully updated ${username} to super_admin. Rows affected: ${this.changes}`);
        }
        db.close();
    });
});
