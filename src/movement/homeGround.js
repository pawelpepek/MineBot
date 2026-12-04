const { botDimension } = require('./ownerLocator')

const NO_DIG_RADIUS = 24 // horizontally from a home, at any depth: the bot digs no holes here
const MINE_RADIUS = 16 // …except this close to a mine the player showed ("tu jest kopalnia")
const PLACES_MS = 2000 // pathfinder asks thousands of times a search; places change rarely

// The ground round the player's homes ("tu jest dom", any number). The bot used to dig its way
// down to ore right under the house — staircases to y 22 and 34 under the home (Nov 22) — and mobs
// spawned in them. Pathfinder breaks no terrain here (src/movement/movements.js), and Collect takes no block
// from here but a tree's logs (src/behaviors/collect.js). The ground round a mine stays open even
// near a home: the player chose to dig there.
class HomeGround {
  constructor (bot, places, now = Date.now) {
    this.bot = bot
    this.places = places
    this.now = now
    this.cached = null
    this.cachedAt = -Infinity
  }

  // Is this block position home ground, where the bot must not dig?
  protects (position) {
    const { homes, mines } = this.spots()
    const near = (spots, radius) => spots.some(p => Math.hypot(p.x - position.x, p.z - position.z) <= radius)
    return near(homes, NO_DIG_RADIUS) && !near(mines, MINE_RADIUS)
  }

  // The homes and mines in the bot's dimension, kept for a moment.
  spots () {
    if (this.now() - this.cachedAt < PLACES_MS) return this.cached
    const dimension = this.bot.game?.dimension ? botDimension(this.bot) : null
    const here = (this.places?.all?.() ?? []).filter(place => place.dimension === dimension)
    this.cached = {
      homes: here.filter(place => /^home\d*$/.test(place.name)).map(place => place.position),
      mines: here.filter(place => place.name === 'mine').map(place => place.position)
    }
    this.cachedAt = this.now()
    return this.cached
  }
}

module.exports = { HomeGround, NO_DIG_RADIUS, MINE_RADIUS }
