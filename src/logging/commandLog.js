const path = require('path')
const { appendJson } = require('./jsonLog')

const LOG_PATH = path.join(__dirname, '..', '..', 'logs', 'commands.jsonl')

// Appends one JSON line per owner message: what was said and which actions it produced.
// Seed for the evaluation set (doc/command-tree.md#evaluation); timestamps let split commands be spotted.
function logCommand (entry, logPath = LOG_PATH) {
  appendJson(logPath, { ts: new Date().toISOString(), ...entry })
}

module.exports = { logCommand }
