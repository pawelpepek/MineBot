const fs = require('fs')
const path = require('path')
const { Vec3 } = require('vec3')
const { botDimension } = require('../movement/ownerLocator')
const { portalJoins } = require('../movement/portals')
const { dataPath } = require('../paths')

const PORTALS_PATH = dataPath('portals.json')
const MAX_PAIRS = 32
const SAME_PORTAL = 4 // an end this close to a remembered one is that portal (a portal is up to 23 wide)

// Nether portals the bot went through, both ends of each: [{ overworld: {x,y,z}, the_nether: {x,y,z} }],
// newest first, kept in data/portals.json (git-ignored). Each end is where the bot stood in the
// portal — feet in its bottom row — so it is a place to walk to. Remembered on every crossing, with
// nothing to say: the owner leads it through once, and later it finds the way by itself (Nov 20).
// file null: kept in memory only (tests).
class PortalPairs {
  constructor (file = PORTALS_PATH) {
    this.file = file
    this.pairs = []
    if (!file) return
    try {
      this.pairs = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {} // none yet, or unreadable: start empty rather than not at all
  }

  // A crossing from one end to the other. A pair that shares an end with it is the same portal,
  // or one relinked since (a new portal built nearby on the other side): the crossing replaces it.
  add (from, to) {
    const pair = { [from.dimension]: plain(from.position), [to.dimension]: plain(to.position) }
    const same = p => near(p[from.dimension], pair[from.dimension]) || near(p[to.dimension], pair[to.dimension])
    this.pairs = [pair, ...this.pairs.filter(p => !same(p))].slice(0, MAX_PAIRS)
    this.save()
  }

  // The remembered portal nearest to `position` in `dimension` that leads to `to`:
  // { position, exit: { position, dimension } } or null. With `target` (a place in `to`), the one
  // with the shortest walk in all — to the portal, then from its exit to the target: portals a few
  // hundred blocks apart in the overworld come out close together in the Nether, and the wrong one
  // leaves a long walk on the dangerous side.
  nearest (dimension, position, to, target = null) {
    let best = null
    for (const pair of this.pairs) {
      if (!pair[dimension] || !pair[to]) continue
      const entry = toVec(pair[dimension])
      const distance = entry.distanceTo(position) + (target ? toVec(pair[to]).distanceTo(target) : 0)
      if (!best || distance < best.distance) best = { distance, position: entry, exit: { position: toVec(pair[to]), dimension: to } }
    }
    return best && { position: best.position, exit: best.exit }
  }

  // The portal at this end is gone (broken, or never lit again): forget its pair.
  forget (dimension, position) {
    const before = this.pairs.length
    this.pairs = this.pairs.filter(p => !near(p[dimension], plain(position)))
    if (this.pairs.length !== before) this.save()
  }

  save () {
    if (!this.file) return
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, JSON.stringify(this.pairs, null, 2) + '\n')
    } catch (err) {
      console.log(`Could not save portals: ${err.message}`) // kept in memory until the bot restarts
    }
  }
}

// Watches the bot cross portals and remembers each one in `pairs`. The server moves a player with
// a respawn packet; the bot's position stays the old one until the server sends the new one
// (forcedMove), so the end it left is where it last stood in a portal, and the end it came out of
// is where it is put. A death in a portal is not a crossing.
function attachPortalMemory (bot, pairs) {
  let last = null // { position, dimension } of the last tick, when it stood in a portal
  let leaving = null // the end it left, until the server says where it arrived
  bot.on('physicsTick', () => {
    last = bot.entity && bot.blockAt(bot.entity.position)?.name === 'nether_portal'
      ? { position: bot.entity.position.floored(), dimension: botDimension(bot) }
      : null
  })
  bot.on('death', () => { last = null })
  bot.on('respawn', () => {
    leaving = last
    last = null
  })
  bot.on('forcedMove', () => {
    const from = leaving
    leaving = null
    if (!from) return
    const dimension = botDimension(bot)
    if (!portalJoins(from.dimension, dimension)) return
    const position = bot.entity.position.floored()
    const block = bot.blockAt(position) // the chunk may not have come yet: then trust the server
    if (block && block.name !== 'nether_portal') return
    pairs.add(from, { position, dimension })
    console.log(`Portal remembered: ${from.dimension} ${from.position} ↔ ${dimension} ${position}`)
  })
}

function plain ({ x, y, z }) {
  return { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) }
}

function toVec ({ x, y, z }) {
  return new Vec3(x, y, z)
}

function near (a, b) {
  return Boolean(a && b) && Math.abs(a.x - b.x) <= SAME_PORTAL && Math.abs(a.y - b.y) <= SAME_PORTAL && Math.abs(a.z - b.z) <= SAME_PORTAL
}

module.exports = { PortalPairs, attachPortalMemory }
