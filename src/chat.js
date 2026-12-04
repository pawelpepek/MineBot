const messages = require('./messages')
const { categoryOf } = require('./items/itemCategories')
const { polishName } = require('./items/itemNames')

const REPEAT_MS = 5000
const CHAT_LIMIT = 256

// What the bot says is plain chat, however it was put together. mineflayer sends every line of a
// text, and every CHAT_LIMIT characters of a line, as a message of its own, and one starting with
// "/" goes out as a command: the bot is op, and the text can hold what an LLM wrote (a plan's steps).
function chatLine (text) {
  let line = text.replace(/\s+/g, ' ').trim()
  for (let i = 0; i < line.length; i += CHAT_LIMIT) {
    if (line[i] === '/') line = `${line.slice(0, i)} ${line.slice(i)}`
  }
  return line
}

// Returns say(key, ...args): sends messages[key] to game chat (and to onSay, e.g. the voice link),
// at most once per REPEAT_MS per key, so repeated situations (an owner out of sight, a stream of mobs)
// don't flood the chat.
function createSay (bot, onSay = () => {}) {
  const lastSent = new Map()
  let held = { until: 0, window: 0 }
  // For the next `ms`, nothing said in the last `ms` is said again: after an escape the behavior
  // starts over, and "Jesteś daleko, idę do ciebie." once is enough (src/behaviors/escape.js).
  say.holdRepeats = ms => { held = { until: Date.now() + ms, window: ms } }
  return say
  function say (key, ...args) {
    const message = messages[key]
    if (message === undefined) throw new Error(`Unknown message ${key}`)
    const text = chatLine(typeof message === 'function' ? message(...args) : message)
    // only the same words are held back: "Mam 9 sztuk żelaza." and then "Nie mam złota." both get said
    const now = Date.now()
    if (now - (lastSent.get(text) ?? 0) < (now < held.until ? held.window : REPEAT_MS)) return
    lastSent.set(text, now)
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

const CATEGORY_COLORS = { gear: 'aqua', valuable: 'gold', food: 'green', common: 'gray', junk: 'dark_gray', other: 'white' }
const LEGEND = [['sprzęt', 'gear'], ['cenne', 'valuable'], ['jedzenie', 'food'], ['bloki', 'common']]

// /tellraw commands (to the owner only) listing items coloured by kind: "Mam: 23× Oak Log, 3× Diamond, …".
// entries: [{ name, displayName, count }]; split so that every command fits the chat limit.
function itemListCommands (owner, prefix, entries, registry) {
  const command = parts => `/tellraw ${owner} ${JSON.stringify(['', ...parts])}`
  const commands = []
  let parts = [{ text: prefix, color: 'white' }]
  for (const { name, displayName, count } of entries) {
    const shown = polishName(name) ?? displayName
    const label = count > 1 ? `${count}× ${shown}` : shown
    const piece = { text: label, color: CATEGORY_COLORS[categoryOf(name, registry)] }
    const next = parts.length > 1 ? [...parts, ', ', piece] : [...parts, piece]
    if (command(next).length > CHAT_LIMIT && parts.length > 1) {
      commands.push(command(parts))
      parts = [piece]
    } else {
      parts = next
    }
  }
  if (parts.length > 1 || parts[0].text !== prefix) commands.push(command(parts))
  return commands
}

function legendCommand (owner) {
  const parts = LEGEND.flatMap(([label, category], i) => [i ? ' ' : '', { text: `■ ${label}`, color: CATEGORY_COLORS[category] }])
  return `/tellraw ${owner} ${JSON.stringify(['', ...parts])}`
}

function tellItems (bot, owner, prefix, entries) {
  for (const command of itemListCommands(owner, prefix, entries, bot.registry)) bot.chat(command)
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

module.exports = { createSay, tellHeard, tellItems, itemListCommands, legendCommand, waitForMessage }
