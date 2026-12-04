// Nether portals, for following the owner into the other dimension. A survival player is moved
// after standing in a portal for 4 s; the bot does it like a player, it can't teleport.
const { botDimension } = require('./ownerLocator')

const NETHER_PAIR = new Set(['overworld', 'the_nether'])
const NEAR_LAST_SEEN = 4 // a portal this close to where the owner vanished is the one they took
const SEARCH = 64

// Whether a nether portal takes you from one dimension to the other (the End has no such portal).
function portalJoins (from, to) {
  return from !== to && NETHER_PAIR.has(from) && NETHER_PAIR.has(to)
}

// The portal block to stand in: the bottom row (feet in it, head in the one above), by where the
// owner was last seen, or else the one nearest the bot. Null when none is loaded nearby.
function findPortal (bot, lastSeen) {
  const portal = bot.registry.blocksByName.nether_portal.id
  const options = {
    matching: portal,
    useExtraInfo: block => bot.blockAt(block.position.offset(0, -1, 0))?.type !== portal
  }
  return (lastSeen && bot.findBlock({ ...options, point: lastSeen, maxDistance: NEAR_LAST_SEEN })) ??
    bot.findBlock({ ...options, maxDistance: SEARCH })
}

// The portal to take to `to` from the bot's dimension, or null when no nether portal joins them
// or none is known: the nearest one it went through before (portals: src/memory/portalMemory.js; with
// `towards`, a place in `to`, the one with the shortest walk in all), or else one in sight.
// inSight (following the owner): one in sight first — by `lastSeen`, where they vanished, if there
// is one there — and a remembered one only without. → { position, seen } or null.
function choosePortal (bot, portals, to, { towards = null, inSight = false, lastSeen = null } = {}) {
  const here = botDimension(bot)
  if (!portalJoins(here, to)) return null
  const seen = () => {
    const block = findPortal(bot, lastSeen)
    return block ? { position: block.position, seen: true } : null
  }
  const remembered = () => {
    const portal = portals?.nearest(here, bot.entity.position, to, towards)
    return portal ? { position: portal.position, seen: false } : null
  }
  return inSight ? seen() ?? remembered() : remembered() ?? seen()
}

module.exports = { portalJoins, findPortal, choosePortal }
