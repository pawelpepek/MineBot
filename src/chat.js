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

const MAX_HEARD_LENGTH = 100 // the whole /tellraw command must fit the 256-character chat limit

// Shows the owner — only them, in gray — what the voice service heard, so misrecognitions are visible,
// and optionally who decided ("basal 0.91"). Uses /tellraw, which needs the bot to be op.
function tellHeard (bot, owner, text, understood, decision = null) {
  const heard = text.length > MAX_HEARD_LENGTH ? text.slice(0, MAX_HEARD_LENGTH) + '…' : text
  const message = [
    { text: '[głos] ', color: 'dark_gray' },
    { text: heard, color: 'gray', italic: true },
    understood ? '' : { text: ' (?)', color: 'dark_gray' },
    decision ? { text: ` [${decision}]`, color: 'dark_gray' } : ''
  ]
  bot.chat(`/tellraw ${owner} ${JSON.stringify(message)}`)
}

// Resolves to true when a chat/system message matching pattern arrives within timeoutMs, else false.
function waitForMessage (bot, pattern, timeoutMs) {
  return new Promise(resolve => {
    const onMessage = message => {
      if (!pattern.test(message)) return
      clearTimeout(timer)
      bot.removeListener('messagestr', onMessage)
      resolve(true)
    }
    const timer = setTimeout(() => {
      bot.removeListener('messagestr', onMessage)
      resolve(false)
    }, timeoutMs)
    bot.on('messagestr', onMessage)
  })
}

module.exports = { createSay, tellHeard, waitForMessage }
