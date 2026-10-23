const mineflayer = require('mineflayer')
const { pathfinder } = require('mineflayer-pathfinder')
const pvp = require('mineflayer-pvp').plugin
const { createSay } = require('./chat')
const { RuleDecider } = require('./decision/ruleDecider')
const { TaskManager } = require('./tasks/taskManager')
const { logCommand } = require('./commandLog')
const { isLocatorReply } = require('./ownerLocator')
const { ACTIONS } = require('./actions')
const { CompanionMovements } = require('./movements')
const { attachDoorHandler } = require('./doors')
const { ownerEntity, isThrownBy } = require('./world')

function createBot (config) {
  const bot = mineflayer.createBot({
    host: config.server.host,
    port: config.server.port,
    version: config.server.version,
    username: config.bot.username,
    auth: 'offline'
  })

  bot.loadPlugin(pathfinder)
  bot.loadPlugin(pvp)
  attachDoorHandler(bot)

  const say = createSay(bot)
  const decider = new RuleDecider({ owner: config.owner })
  const tasks = new TaskManager({ bot, owner: config.owner, say })
  let firstSpawn = true
  let died = false

  bot.on('spawn', () => {
    if (firstSpawn) {
      firstSpawn = false
      const movements = new CompanionMovements(bot)
      bot.pathfinder.setMovements(movements)
      bot.pvp.movements = movements // pvp otherwise chases with its own movements, which may dig
      console.log(`Spawned on ${config.server.host}:${config.server.port} (${bot.version}) at ${bot.entity.position}`)
      say('greeting')
    }
    if (died) {
      died = false
      say('respawned')
    }
    tasks.start()
  })

  bot.on('death', () => {
    console.log('Died')
    died = true
    tasks.reset()
  })

  // With the bot online the night only skips if it sleeps too, so it goes to bed with the owner.
  bot.on('entitySleep', entity => {
    if (entity.username === config.owner && !bot.isSleeping) tasks.handle([{ action: ACTIONS.SLEEP, params: {} }])
  })

  // An item the owner throws is a gift: go and pick it up.
  const seenItems = new Set()
  bot.on('itemDrop', item => {
    if (seenItems.has(item.id)) return // emitted again on every metadata update
    seenItems.add(item.id)
    const owner = ownerEntity(bot, config.owner)
    if (owner && isThrownBy(item, owner)) tasks.handle([{ action: ACTIONS.PICK_UP, params: { entityId: item.id } }])
  })
  bot.on('entityGone', entity => seenItems.delete(entity.id))

  bot.on('chat', (username, message) => {
    if (username === bot.username) return
    const actions = decider.decide({ source: 'chat', username, text: message }, {})
    if (username === config.owner) {
      logCommand({ source: 'chat', username, text: message, actions: actions.map(a => a.action) })
    }
    if (actions.length > 0) tasks.handle(actions)
  })

  bot.on('messagestr', (message, position) => {
    if (position !== 'game_info' && !isLocatorReply(message)) console.log(`[chat] ${message}`)
  })

  bot.on('kicked', reason => console.log('Kicked:', typeof reason === 'string' ? reason : JSON.stringify(reason)))
  bot.on('error', err => console.log('Error:', err.message))
  bot.on('end', reason => {
    tasks.stop()
    console.log('Disconnected:', reason)
  })

  return bot
}

module.exports = { createBot }
