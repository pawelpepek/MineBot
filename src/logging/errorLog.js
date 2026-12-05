const fs = require('fs')
const path = require('path')
const { logPath } = require('../paths')

const LOG_PATH = logPath('errors.log')

// Prints an error with its stack and appends it to logs/errors.log (git-ignored).
function logError (label, err, logPath = LOG_PATH) {
  const text = `${new Date().toISOString()} ${label}: ${err?.stack ?? err}\n`
  console.log(text.trimEnd())
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true })
    fs.appendFileSync(logPath, text)
  } catch {} // logging must never become the next crash
}

module.exports = { logError }
