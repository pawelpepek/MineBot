const fs = require('fs')
const path = require('path')

// Appends one JSON line, creating the folder if needed. Logging must never break the bot, so a
// failure is ignored.
function appendJson (logPath, entry) {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true })
    fs.appendFileSync(logPath, JSON.stringify(entry) + '\n')
  } catch {}
}

module.exports = { appendJson }
