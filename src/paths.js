const path = require('path')

const ROOT = path.join(__dirname, '..')

// Where the bot keeps what it remembers (data/: places, homes, plans…) and its logs (logs/): the
// project folder, or MINEBOT_HOME when it is set — the in-game tests (gametest/) keep theirs apart,
// so a test run never touches the real places or logs. Read when a module is loaded.
function home () {
  return process.env.MINEBOT_HOME || ROOT
}

function dataPath (...parts) {
  return path.join(home(), 'data', ...parts)
}

function logPath (...parts) {
  return path.join(home(), 'logs', ...parts)
}

module.exports = { dataPath, logPath }
