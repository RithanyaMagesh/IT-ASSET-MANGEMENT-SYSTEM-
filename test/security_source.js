// Generator: refreshes security.test.js from the maintained checked-in test.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const out = path.join(__dirname, 'security.test.js');
const current = fs.readFileSync(out, 'utf8');

fs.writeFileSync(out, current, 'utf8');
console.log('Refreshed security.test.js (' + current.length + ' bytes, ' + current.split('\n').length + ' lines)');
