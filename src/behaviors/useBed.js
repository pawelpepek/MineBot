const { goals } = require('mineflayer-pathfinder')

const BED_SEARCH_RADIUS = 32
const REACH = 2
const SPAWN_REPLY_TIMEOUT_MS = 2000

// Walks to the nearest free bed and either sets the respawn point there (mode 'spawn':
// right-clicking a bed does that at any time of day) or sleeps in it until morning (mode 'sleep').
class UseBed {
  constructor (ctx, mode) {
    this.ctx = ctx
    this.mode = mode
    this.done = false
    this.stopped = false
    this.onWake = () => { this.done = true }
  }

  start () {
    const { bot, say } = this.ctx
    const bed = bot.findBlock({
      matching: block => bot.isABed(block) && !block.getProperties().occupied,
      maxDistance: BED_SEARCH_RADIUS
    })
    if (!bed) {
      say('noBed')
      this.done = true
      return
    }
    say(this.mode === 'spawn' ? 'settingSpawn' : 'goingToSleep')
    const { x, y, z } = bed.position
    bot.pathfinder.goto(new goals.GoalNear(x, y, z, REACH))
      .then(() => {
        if (this.stopped) return
        return this.mode === 'spawn' ? this.setSpawn(bed) : this.sleep(bed)
      })
      .catch(err => {
        if (this.stopped) return
        console.log(`Bed (${this.mode}) failed: ${err.message}`)
        if (this.mode === 'spawn') say('cantSetSpawn')
        else say(/not night/.test(err.message) ? 'notNight' : 'cantSleep')
        this.done = true
      })
  }

  async setSpawn (bed) {
    const { bot, say } = this.ctx
    const confirmed = waitForMessage(bot, /Respawn point set/i, SPAWN_REPLY_TIMEOUT_MS)
    await bot.activateBlock(bed)
    say(await confirmed ? 'spawnSet' : 'cantSetSpawn')
    this.done = true
  }

  async sleep (bed) {
    const { bot } = this.ctx
    bot.once('wake', this.onWake)
    await bot.sleep(bed)
    // Stays running (and in bed) until the 'wake' event in the morning.
  }

  stop () {
    const { bot } = this.ctx
    this.stopped = true
    bot.removeListener('wake', this.onWake)
    bot.pathfinder.setGoal(null)
    if (bot.isSleeping) bot.wake().catch(() => {})
  }
}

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

module.exports = { UseBed }
