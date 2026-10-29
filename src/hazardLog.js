const fs = require('fs')
const path = require('path')
const world = require('./world')
const { botDimension } = require('./ownerLocator')
const { airLevel } = require('./water')
const { combatGear } = require('./equipment')

const LOG_PATH = path.join(__dirname, '..', 'logs', 'hazards.jsonl')
const HISTORY_MS = 15000
const MOB_NEAR = 6 // a hostile this close probably did the damage — that's not what this log is for
const DEATH_MESSAGE_WINDOW_MS = 5000
const DEATH_MESSAGE_WAIT_MS = 1500 // the server's death message may arrive just after the death event
const NOT_A_DEATH = /has (made|completed|reached)|joined the game|left the game/

// The bot died too easily away from mobs (water, lava) and nothing said how. Appends one JSON line
// to logs/hazards.jsonl (git-ignored) for:
//  - damage with no hostile mob near: health lost, air, in water/lava/on fire, blocks around, what it was doing
//  - death: the server's death message ("MineBot drowned", "MineBot tried to swim in lava") and
//    the last 15 s of health and air, and the weapon and armor it had (did it die fighting bare-handed?)
// activity() names what the bot was doing.
function attachHazardLog (bot, { activity = () => null, logPath = LOG_PATH } = {}) {
  let history = []
  let lastHealth = null
  let deathMessage = null
  let gear = null // read while alive: on death the server empties the inventory

  bot.on('health', () => {
    if (!bot.entity) return
    const state = snapshot(bot, activity)
    history = history.filter(s => state.t - s.t < HISTORY_MS)
    history.push(state)
    if (bot.health > 0 && bot.inventory) gear = combatGear(bot)
    if (lastHealth !== null && bot.health < lastHealth && bot.health > 0 && !mobNear(bot)) {
      write(logPath, { event: 'damage', lost: round(lastHealth - bot.health), ...state })
    }
    lastHealth = bot.health > 0 ? bot.health : null
  })

  bot.on('messagestr', message => {
    if (isDeathMessage(bot.username, message)) deathMessage = { message, t: Date.now() }
  })

  bot.on('death', () => {
    if (!bot.entity) return
    const state = snapshot(bot, activity)
    // the task manager has already forgotten its task by now (every death logged "doing": null)
    state.doing ??= [...history].reverse().find(s => s.doing)?.doing ?? null
    const recent = history.map(({ t, health, oxygen, inWater, inLava, onFire }) =>
      ({ ago: state.t - t, health, oxygen, inWater, inLava, onFire }))
    history = []
    setTimeout(() => {
      const cause = deathMessage && Date.now() - deathMessage.t < DEATH_MESSAGE_WINDOW_MS ? deathMessage.message : null
      deathMessage = null
      write(logPath, { event: 'death', cause, ...state, gear, history: recent })
    }, DEATH_MESSAGE_WAIT_MS)
  })
}

// System messages that start with the bot's name; its own chat comes as "<MineBot> …".
function isDeathMessage (username, message) {
  return message.startsWith(`${username} `) && !NOT_A_DEATH.test(message)
}

function snapshot (bot, activity) {
  const { position, isInWater, isInLava, metadata } = bot.entity
  const at = position.floored()
  const name = dy => bot.blockAt(at.offset(0, dy, 0))?.name ?? null
  return {
    t: Date.now(),
    health: round(bot.health),
    food: bot.food,
    oxygen: airLevel(bot),
    at: [position.x, position.y, position.z].map(round),
    dimension: botDimension(bot),
    inWater: Boolean(isInWater),
    inLava: Boolean(isInLava),
    onFire: Boolean((metadata?.[0] ?? 0) & 0x01), // entity shared flags, bit 0
    below: name(-1),
    feet: name(0),
    head: name(1),
    doing: activity()
  }
}

function mobNear (bot) {
  return world.nearestEntity(bot, e => world.isHostile(e) || world.isExplosive(e), MOB_NEAR) !== null
}

function write (logPath, { t, ...entry }) {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true })
    fs.appendFileSync(logPath, JSON.stringify({ ts: new Date(t).toISOString(), ...entry }) + '\n')
  } catch {} // logging must never become the next crash
}

function round (value) {
  return Math.round(value * 100) / 100
}

module.exports = { attachHazardLog, isDeathMessage }
