const { Vec3 } = require('vec3')
const { botDimension } = require('../../movement/ownerLocator')
const { isDeepWaterAt } = require('../../world/waterBlocks')
const { isNaturalTree } = require('../../world/trees')

const SEARCH_RADIUS = 32
const MINE_RADIUS = 64 // ore in a mine lies deeper than 32 blocks from its entrance (iron peaks at y 16, diamonds below 0)
const ORE_NEARBY = 8 // ore this close to the bot is mined where it is, even with a mine shown
const VEIN_REACH = 2 // an ore this close to one it mined belongs to the same vein
const VEIN_SEARCH = 12
const EXTRA_REACH = 5 // ore of a kind set aside (Collect's params.aside) is dug only this close to the bot
const IN_MINE_DEPTH = 8 // this far below the mine entrance (and near it), the bot is down in the mine
const CLOSE_BELOW = 8 // ore no further than this below the bot is dug to in one go (Collect's descendTo)
const FOUND = 64

// Which block a Collect mines next. Never one in `failed` (positions as strings, kept on the task:
// given up, left in place, no way there), a log that isn't a tree's, terrain round a home, a
// block it would mine with its head under water, or one pathfinder won't let it break (water or lava
// beside it, gravel over it: collectblock would leave it in place, src/movement/movements.js breakRefusal).
// deep: the level a trip goes down to first (diamonds and gold, Collect's params.deep, src/items/smelter.js).
class TargetFinder {
  constructor (ctx, failed, { deep } = {}) {
    this.ctx = ctx
    this.failed = failed
    this.deep = deep
  }

  // The mine entrance in this dimension, or null.
  mine () {
    const place = this.ctx.places?.get('mine')
    return place && place.dimension === botDimension(this.ctx.bot) ? place.position : null
  }

  // Below the mine entrance and within its reach: where the mine's own tunnels are.
  inMine (mine) {
    const at = this.ctx.bot.entity.position
    return at.y < mine.y - IN_MINE_DEPTH && Math.hypot(at.x - mine.x, at.z - mine.z) <= MINE_RADIUS
  }

  // The blocks nearest to the mine entrance, or to the bot without one. A mine runs deeper than
  // SEARCH_RADIUS from its entrance, so when nothing is left there the search widens, and then
  // continues around the bot, which by now stands far from the entrance. Ore right by the bot
  // comes before the mine.
  // Ore that lies deep (resource.richY: diamonds around y -58) is searched for there too, under the
  // mine entrance and under the bot: from y 63 a search 64 blocks round barely reaches y 0, and the
  // bot said "Nie widzę tu diamentów." every time (Nov 20). Nearer ore still comes first.
  // Down in the mine already, the ore nearest the bot comes first: on Nov 22, at y 35 by the mine,
  // it chose the iron nearest the entrance, climbed to it under the home, failed there, and spent a
  // minute looking for a way back down to iron next to where it had been.
  // A trip with a level to go down to ("schodź na poziom diamentów i złota") looks there first,
  // under the bot, while it is still above it; ore right beside it on the way down comes first.
  // deep false: not (yet) down to that level (a share that comes first, src/behaviors/collect/goal.js).
  next (resource, mine = null, { deep = true } = {}) {
    const at = this.ctx.bot.entity.position
    const inMine = mine && this.inMine(mine)
    const searches = mine
      ? (inMine
          ? [{ point: undefined, maxDistance: SEARCH_RADIUS }, { point: undefined, maxDistance: MINE_RADIUS }, { point: mine, maxDistance: MINE_RADIUS }]
          : [{ point: mine, maxDistance: MINE_RADIUS }, { point: undefined, maxDistance: MINE_RADIUS }])
      : [{ point: undefined, maxDistance: SEARCH_RADIUS }, { point: undefined, maxDistance: MINE_RADIUS }]
    if (deep && this.deep !== undefined && at.y > this.deep + CLOSE_BELOW) {
      searches.unshift({ point: new Vec3(Math.floor(at.x), this.deep, Math.floor(at.z)), maxDistance: SEARCH_RADIUS })
    }
    if (mine && resource.ore) searches.unshift({ point: undefined, maxDistance: ORE_NEARBY })
    if (resource.richY !== undefined) {
      if (mine) searches.push({ point: new Vec3(mine.x, resource.richY, mine.z), maxDistance: MINE_RADIUS })
      searches.push({ point: new Vec3(Math.floor(at.x), resource.richY, Math.floor(at.z)), maxDistance: MINE_RADIUS })
    }
    return this.firstUsable(resource, searches)
  }

  // Ore right beside the bot: mined where it is, before walking to the mine or on the way down.
  nearby (resource) {
    return this.firstUsable(resource, [{ point: undefined, maxDistance: ORE_NEARBY }])
  }

  oreNearby (resource) {
    return Boolean(resource.ore) && this.nearby(resource) !== null
  }

  // A kind it takes only right beside it (Collect's extras), or null.
  beside (resource) {
    if (!resource || resource.blockIds.length === 0) return null
    return this.firstUsable(resource, [{ point: undefined, maxDistance: EXTRA_REACH }])
  }

  // A block of the resource touching (or one block from) a block already mined: the same vein.
  inVein (resource, mined) {
    const { bot } = this.ctx
    if (mined.length === 0) return null
    const last = mined[mined.length - 1]
    for (const position of bot.findBlocks({ matching: resource.blockIds, count: FOUND, point: last, maxDistance: VEIN_SEARCH })) {
      if (this.failed.has(position.toString())) continue
      if (!mined.some(done => done.distanceTo(position) <= VEIN_REACH)) continue
      if (isDeepWaterAt(bot, position)) continue
      const block = bot.blockAt(position)
      if (this.refused(block)) continue
      return block
    }
    return null
  }

  firstUsable (resource, searches) {
    const { bot } = this.ctx
    for (const search of searches) {
      for (const position of bot.findBlocks({ matching: resource.blockIds, count: FOUND, ...search })) {
        if (this.failed.has(position.toString())) continue
        const block = bot.blockAt(position)
        if (block.name.endsWith('_log') && !isNaturalTree(bot, position)) continue
        // no holes round the house: only a tree's logs are taken there (src/movement/homeGround.js)
        if (!block.name.endsWith('_log') && this.ctx.homeGround?.protects(position)) continue
        if (isDeepWaterAt(bot, position)) continue // it would mine it with its head under water
        if (this.refused(block)) continue
        return block
      }
    }
    return null
  }

  // Pathfinder won't break it, so neither would collectblock (the mining movements Collect digs with).
  refused (block) {
    return Boolean(this.ctx.movements?.mining?.breakRefusal?.(block))
  }
}

// Any block of a resource (src/world/resources.js RESOURCES) within maxDistance, a log only if it is a tree's.
function anyNearby (bot, resource, maxDistance) {
  const ids = bot.registry.blocksArray.filter(b => resource.blocks(b.name)).map(b => b.id)
  return bot.findBlocks({ matching: ids, maxDistance, count: 16 })
    .some(position => !bot.blockAt(position)?.name.endsWith('_log') || isNaturalTree(bot, position))
}

module.exports = { TargetFinder, anyNearby, CLOSE_BELOW, IN_MINE_DEPTH }
