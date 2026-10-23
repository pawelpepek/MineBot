const messages = require('./messages')

const REPEAT_MS = 5000

// Returns say(key, ...args): sends messages[key] to game chat, at most once per REPEAT_MS per key,
// so repeated situations (an owner out of sight, a stream of mobs) don't flood the chat.
function createSay (bot) {
  const lastSent = new Map()
  return function say (key, ...args) {
    const message = messages[key]
    if (message === undefined) throw new Error(`Unknown message ${key}`)
    const now = Date.now()
    if (now - (lastSent.get(key) ?? 0) < REPEAT_MS) return
    lastSent.set(key, now)
    bot.chat(typeof message === 'function' ? message(...args) : message)
  }
}

module.exports = { createSay }
