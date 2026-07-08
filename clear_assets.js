/**
 * clear_assets.js
 * 
 * Node script to clear all asset-related inventory data from the database.
 * Deletes records from assets, transfers, maintenance, tasks, approvals, and history,
 * while intentionally leaving all employee and user accounts intact.
 */

const sqlite3 = require('sqlite3').verbose();
const path = require('path');

// Connect to the SQLite database
const dbPath = path.join(__dirname, 'database.sqlite');
const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error('Error opening database', err);
        process.exit(1);
    }
});

// List of asset-specific tables to be cleared
const tablesToClear = [
    'asset_history',
    'asset_archive',
    'transfers',
    'maintenance',
    'requests',
    'tasks',
    'approvals',
    'notifications',
    'assets'
];

// Perform cleanup inside a safe database transaction block
db.serialize(() => {
    db.run('BEGIN TRANSACTION');
    tablesToClear.forEach(table => {
        db.run(`DELETE FROM ${table}`, function(err) {
            if (err) {
                console.error(`Error deleting from ${table}:`, err);
            } else {
                console.log(`Cleared table ${table}. Rows affected: ${this.changes}`);
            }
        });
    });
    db.run('COMMIT', (err) => {
        if (err) {
            console.error('Error committing transaction:', err);
        } else {
            console.log('Database cleanup completed successfully.');
        }
        db.close();
    });
});
