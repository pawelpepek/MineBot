const messages = require('./messages')

const REPEAT_MS = 5000

// Returns say(key, ...args): sends messages[key] to game chat (and to onSay, e.g. the voice link),
// at most once per REPEAT_MS per key, so repeated situations (an owner out of sight, a stream of mobs)
// don't flood the chat.
function createSay (bot, onSay = () => {}) {
  const lastSent = new Map()
  return function say (key, ...args) {
    const message = messages[key]
    if (message === undefined) throw new Error(`Unknown message ${key}`)
    const now = Date.now()
    if (now - (lastSent.get(key) ?? 0) < REPEAT_MS) return
    lastSent.set(key, now)
    const text = typeof message === 'function' ? message(...args) : message
    bot.chat(text)
    onSay(key, text)
  }
}

module.exports = { createSay }
