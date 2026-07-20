const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const dbPath = path.resolve(__dirname, '../database.sqlite');
const db = new sqlite3.Database(dbPath);

// Find user1 employee ID
db.get("SELECT e.id FROM employees e JOIN users u ON e.user_id = u.id WHERE u.username = 'user1'", (err, empRow) => {
    if (err || !empRow) {
        console.error("Could not find user1 employee:", err);
        db.close();
        return;
    }
    const empId = empRow.id;
    console.log("Found user1 employee ID:", empId);

    // Assign AT-349 and AT-316 to user1
    db.run(
        "UPDATE assets SET status = 'assigned', current_owner_id = ? WHERE asset_tag IN ('AT-349', 'AT-316')",
        [empId],
        function(err) {
            if (err) console.error("Error assigning assets:", err);
            else console.log(`Successfully assigned ${this.changes} assets to user1!`);
            db.close();
        }
    );
});
