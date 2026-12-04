const { goals } = require('mineflayer-pathfinder')
const { waitForMessage } = require('../chat')
const { SetSpawnPoint } = require('./setSpawnPoint')
const { Behavior } = require('./behavior')

const BED_SEARCH_RADIUS = 32
const REACH = 2
const SPAWN_REPLY_TIMEOUT_MS = 2000

// Walks to the nearest free bed and either sets the respawn point there (mode 'spawn':
// right-clicking a bed does that at any time of day) or sleeps in it until morning (mode 'sleep').
// For 'spawn' without a usable bed it falls back to /spawnpoint where the owner stands.
class UseBed extends Behavior {
  constructor (ctx, mode) {
    super(ctx)
    this.mode = mode
    this.onWake = () => { this.done = true }
  }

  start () {
    const { bot, say } = this.ctx
    const bed = bot.findBlock({
      matching: block => bot.isABed(block) && !block.getProperties().occupied,
      maxDistance: BED_SEARCH_RADIUS
    })
    if (!bed) {
      if (this.mode === 'spawn') return this.spawnPointInstead()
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
        if (this.mode === 'spawn') return this.spawnPointInstead()
        say(/not night/.test(err.message) ? 'notNight' : 'cantSleep')
        this.done = true
      })
  }

  async setSpawn (bed) {
    const { bot, say } = this.ctx
    const confirmed = waitForMessage(bot, /Respawn point set/i, SPAWN_REPLY_TIMEOUT_MS)
    await bot.activateBlock(bed)
    if (!await confirmed) return this.spawnPointInstead()
    say('spawnSet')
    this.done = true
  }

  spawnPointInstead () {
    this.fallback = new SetSpawnPoint(this.ctx)
    this.fallback.start()
  }

  update () {
    if (this.fallback?.done) this.done = true
  }

  async sleep (bed) {
    const { bot } = this.ctx
    bot.once('wake', this.onWake)
    await bot.sleep(bed)
    // Stays running (and in bed) until the 'wake' event in the morning.
  }

  stop () {
    const { bot } = this.ctx
    super.stop()
    bot.removeListener('wake', this.onWake)
    bot.pathfinder.setGoal(null)
    if (bot.isSleeping) bot.wake().catch(() => {})
  }
}

module.exports = { UseBed }
