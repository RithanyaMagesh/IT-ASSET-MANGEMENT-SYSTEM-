const xlsx = require('xlsx');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const dbPath = path.join(__dirname, '../database.sqlite');
const db = new sqlite3.Database(dbPath);

db.all(`SELECT id, name, email FROM employees LIMIT 3`, [], (err, employees) => {
    if (err) {
        console.error("Database error:", err);
        process.exit(1);
    }
    if (employees.length < 3) {
        console.error("Not enough employees in database to generate tests.");
        process.exit(1);
    }

    const testAssets = [
        {
            asset_tag: 'AST-TEST-001',
            brand: 'Apple',
            model: 'MacBook Pro 16"',
            serial_number: `SN-${uuidv4().substring(0,8).toUpperCase()}`,
            category: 'Laptop',
            department: 'Engineering',
            location: 'Bengaluru',
            purchase_date: '2023-01-15',
            warranty_date: '2026-01-15',
            purchase_cost: 2500,
            status: 'assigned',
            // 1. Normal Exact Match
            owner_email: employees[0].email 
        },
        {
            asset_tag: 'AST-TEST-002',
            brand: 'Dell',
            model: 'XPS 15',
            serial_number: `SN-${uuidv4().substring(0,8).toUpperCase()}`,
            category: 'Laptop',
            department: 'Design',
            location: 'Mumbai',
            purchase_date: '2022-05-20',
            warranty_date: '2025-05-20',
            purchase_cost: 1800,
            status: 'assigned',
            // 2. Mixed Case Match (Tests case-insensitivity)
            owner_email: employees[1].email.toUpperCase() 
        },
        {
            asset_tag: 'AST-TEST-003',
            brand: 'Lenovo',
            model: 'ThinkPad T14',
            serial_number: `SN-${uuidv4().substring(0,8).toUpperCase()}`,
            category: 'Laptop',
            department: 'HR',
            location: 'Delhi',
            purchase_date: '2024-02-10',
            warranty_date: '2027-02-10',
            purchase_cost: 1200,
            status: 'assigned',
            // 3. Match by ID (PL No) instead of email
            asset_owner_pl_no: employees[2].id 
        },
        {
            asset_tag: 'AST-TEST-004',
            brand: 'HP',
            model: 'EliteDesk 800',
            serial_number: `SN-${uuidv4().substring(0,8).toUpperCase()}`,
            category: 'Desktop',
            department: 'IT',
            location: 'Pune',
            purchase_date: '2021-11-05',
            warranty_date: '2024-11-05',
            purchase_cost: 800,
            status: 'available',
            // 4. Missing Owner (Should stage as NULL owner)
            owner_email: '' 
        },
        {
            asset_tag: 'AST-TEST-005',
            brand: 'Samsung',
            model: 'Odyssey G7',
            serial_number: 'DUPLICATE-SN-999', // Will intentionally duplicate below
            category: 'Monitor',
            department: 'IT',
            location: 'Pune',
            purchase_date: '2023-08-01',
            warranty_date: '2026-08-01',
            purchase_cost: 600,
            status: 'available',
            owner_email: ''
        },
        {
            asset_tag: 'AST-TEST-006',
            brand: 'LG',
            model: 'UltraFine 4K',
            serial_number: 'DUPLICATE-SN-999', // 5. Duplicate Serial (Should skip)
            category: 'Monitor',
            department: 'Design',
            location: 'Bengaluru',
            purchase_date: '2023-09-12',
            warranty_date: '2026-09-12',
            purchase_cost: 700,
            status: 'available',
            owner_email: ''
        }
    ];

    const ws = xlsx.utils.json_to_sheet(testAssets);
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, ws, "Assets");

    const outPath = path.join(__dirname, '../test_imports.xlsx');
    xlsx.writeFile(wb, outPath);

    console.log(`✅ Test Excel file generated successfully at: ${outPath}`);
    console.log(`This file contains ${testAssets.length} asset rows designed to test:`);
    console.log(` - Row 1: Exact email match (${employees[0].email})`);
    console.log(` - Row 2: Mixed-case email match (${employees[1].email.toUpperCase()})`);
    console.log(` - Row 3: PL No / ID match (${employees[2].id})`);
    console.log(` - Row 4: Unassigned / No owner`);
    console.log(` - Row 5: Initial asset with a specific serial number`);
    console.log(` - Row 6: Duplicate serial number (should be skipped gracefully)`);

    db.close();
});
