const EventEmitter = require('events');

class DBEventEmitter extends EventEmitter {}

// Create a single, application-wide instance
const dbEvents = new DBEventEmitter();

// Disable max listeners limit since many clients might connect via SSE
dbEvents.setMaxListeners(0);

module.exports = dbEvents;




