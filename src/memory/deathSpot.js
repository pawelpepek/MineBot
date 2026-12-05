const fs = require('fs')
const path = require('path')
const { Vec3 } = require('vec3')
const { botDimension } = require('../movement/ownerLocator')
const { dataPath } = require('../paths')

const DEATHS_PATH = dataPath('deaths.json')
const MAX_SPOTS = 3

// Where the bot died, so it can go back for what it dropped: { position, dimension, at, lost }.
// lost: the items are gone for good — burnt in lava, or fallen out of the world.
function recordDeath (bot) {
  const position = bot.entity.position.clone()
  const lost = Boolean(bot.entity.isInLava) || position.y < bot.game.minY
  return { position, dimension: botDimension(bot), at: Date.now(), lost }
}

// The places its things still lie, newest first: [{ position, dimension }], kept in data/deaths.json
// (git-ignored). In memory only, a restart right after a death forgot where they lay ("Nie pamiętam,
// żebym gdzieś zginął"), and with one spot a second death on the way back overwrote the first, where
// the good things were (Oct 31). Lost items aren't worth a trip, so such a death adds nothing.
// file null: kept in memory only (tests).
class DeathSpots {
  constructor (file = DEATHS_PATH) {
    this.file = file
    this.spots = []
    if (!file) return
    try {
      this.spots = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {} // none yet, or unreadable: start empty rather than not at all
  }

  all () {
    return this.spots.map(({ x, y, z, dimension }) => ({ position: new Vec3(x, y, z), dimension }))
  }

  add (death) {
    if (death.lost) return
    const { x, y, z } = death.position.floored()
    this.spots = [{ x, y, z, dimension: death.dimension }, ...this.spots].slice(0, MAX_SPOTS)
    this.save()
  }

  remove (spot) {
    const { x, y, z } = spot.position.floored()
    this.spots = this.spots.filter(s => s.x !== x || s.y !== y || s.z !== z || s.dimension !== spot.dimension)
    this.save()
  }

  save () {
    if (!this.file) return
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, JSON.stringify(this.spots, null, 2) + '\n')
    } catch (err) {
      console.log(`Could not save death spots: ${err.message}`) // kept in memory until the bot restarts
    }
  }
}

module.exports = { recordDeath, DeathSpots }
