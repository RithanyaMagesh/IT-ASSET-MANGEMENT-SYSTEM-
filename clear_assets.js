const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const dbPath = path.join('c:', 'Users', 'dhruv', 'PycharmProjects', 'Cognix', 'database.sqlite');
const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error('Error opening database', err);
        process.exit(1);
    }
});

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
