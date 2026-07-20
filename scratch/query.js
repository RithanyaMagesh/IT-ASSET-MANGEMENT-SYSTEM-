const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const dbPath = path.resolve(__dirname, '../database.sqlite');
const db = new sqlite3.Database(dbPath);

db.all('SELECT * FROM users WHERE username = "user1" OR role = "admin"', (err, rows) => {
    console.log("Users of interest:", rows);
    db.close();
});
