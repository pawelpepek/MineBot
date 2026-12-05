const { loadConfig } = require('./src/config')
const { createBot } = require('./src/bot')
const { createVoiceLink } = require('./src/net/voiceLink')
const { logError } = require('./src/logging/errorLog')
const { startMemoryWatch, botCounts } = require('./src/logging/memoryWatch')

const RECONNECT_MIN_MS = 5000
const RECONNECT_MAX_MS = 60000

const config = loadConfig()
if (!config.owner) console.log('Warning: config.json has no "owner" - the bot will ignore all commands.')

const voice = config.voice.enabled ? createVoiceLink(config.voice) : null

let bot = null
let shuttingDown = false
let reconnectDelay = RECONNECT_MIN_MS

function connect () {
  bot = createBot(config, voice)
  bot.once('spawn', () => { reconnectDelay = RECONNECT_MIN_MS })
  bot.once('end', () => {
    if (shuttingDown) return
    console.log(`Reconnecting in ${reconnectDelay / 1000} s`)
    setTimeout(connect, reconnectDelay)
    reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS)
  })
}

function shutdown () {
  shuttingDown = true
  bot.quit()
  voice?.close()
  setTimeout(() => process.exit(0), 500)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

// Errors that escape a callback must leave a trace: the console window is often gone by the time
// someone asks why the bot stopped. A failed promise is logged and the bot plays on; an uncaught
// exception is logged before the process ends as usual.
process.on('unhandledRejection', err => logError('Unhandled rejection', err))
process.on('uncaughtExceptionMonitor', err => logError('Crash', err))

// where the heap goes: it ran out after an hour of mining (Nov 22); with counts of the bot's
// listeners, entities and chunks in each line
startMemoryWatch({ details: () => botCounts(bot) })
connect()
