const { goals } = require('mineflayer-pathfinder')
const { ContainerJob, WALK_ATTEMPTS } = require('./job')
const { Give } = require('./give')
const { isDusk } = require('./huntForDrops')
const { walkFar } = require('../longWalk')
const { sleep } = require('../delay')
const { ownerEntity } = require('../world')
const { locateOwner, botDimension } = require('../ownerLocator')
const { combatGear, equipBestArmor, wornItems, weaponRank } = require('../equipment')
const { isNaturalTerrain } = require('../resources')
const { polishName } = require('../itemNames')
const { LootMemory } = require('../lootMemory')
const loot = require('../loot')

const SCAN_RADIUS = 96 // chunks this close are sent at any view distance from 7 up
const MAX_FOUND = 64
const LEG = 96 // a leg of the trip; scanning at its end covers what lay beside the way
const MAX_LEGS = 4
const LEG_ARRIVE = 8
const TIME_LIMIT_MS = 10 * 60 * 1000
const REACH = 2
const OPEN_MS = 5000 // a chest under a block never opens: mineflayer would wait for ever
const LID_TRIES = 4 // sand and gravel fall back onto a buried chest
const LID_SETTLE_MS = 400
const SPAWNER_RADIUS = 8
const ARMORED = 6 // as the reflexes (src/tasks/selector.js): a weapon and this much armor to fight
const NEAR_OWNER = 8
const BACK_ARRIVE = 4
const CHEST_BLOCKS = ['chest', 'barrel'] // not trapped chests: a player's trap may hang on one
const LIDDED = ['chest'] // won't open under a solid block; a barrel opens whatever is on it
const TRAPS = ['stone_pressure_plate', 'tripwire'] // a desert pyramid's TNT, a jungle temple's arrows

// "Poszukaj skrzyń", "idź szukać skarbów": a trip out for the chests of the world — dungeons,
// mineshafts (chests in minecarts), villages, buried treasure, ruined portals. It looks through every
// chest it knows of within 96 blocks (the bot has every loaded block, underground ones too), takes
// what is worth taking (src/loot.js), then walks a leg of 96 blocks the way the player looks (or,
// out of sight, the way least searched before) and looks again: four legs at most, ten minutes, until
// dusk or a full pack. Then back along its own way, and it gives the player what it found; armor and
// weapons better than its own it keeps and puts on. Chests by a home or its own chest it leaves
// alone (the maintainer's choice on a shared server: any other chest is fair game), and chests by a
// spawner while it isn't armed to fight. Chests it looked into are remembered (data/loot.json), so
// the next trip finds new ones. Fights and meals pause it; its progress lives on the task.
class LootChests extends ContainerJob {
  constructor (ctx, task) {
    super(ctx, task.params)
    this.task = task
    this.give = null
    this.avoiding = [] // [movements, block id] added for the trip
  }

  memory () {
    return this.ctx.lootMemory ?? (this.ctx.lootMemory = new LootMemory(null))
  }

  async run () {
    const { bot, say } = this.ctx
    if (!this.task.loot) {
      if (isDusk(bot)) {
        this.failed = 'jest ciemno, nie idę szukać'
        return say('tooDarkToLoot')
      }
      this.task.loot = this.setOff()
    }
    const trip = this.task.loot
    this.avoidTraps()
    while (!this.stopped && !trip.returning) {
      await this.lootAround(trip)
      if (this.stopped) return
      const why = this.reasonToReturn(trip)
      if (why) {
        trip.returning = why
        break
      }
      const went = await this.nextLeg(trip)
      if (this.stopped) return
      if (!went) trip.returning = 'blocked'
    }
    if (this.stopped) return
    await this.comeBack(trip)
  }

  // Which way and from where. The player's look points the way; out of sight, the way least searched.
  setOff () {
    const { bot, owner, say } = this.ctx
    const { x, y, z } = bot.entity.position.floored()
    const dimension = botDimension(bot)
    const player = ownerEntity(bot, owner)
    const direction = player
      ? loot.facing(player.yaw)
      : loot.leastExplored({ x, y, z }, this.memory().areasIn(dimension), MAX_LEGS, LEG)
    console.log(`Loot: setting off from ${x} ${y} ${z} to the ${loot.compassName(direction)}${player ? ' (where the player looks)' : ''}`)
    say('lootSettingOff', loot.compassName(direction))
    return {
      dimension,
      origin: { x, y, z },
      direction,
      leg: 0,
      trail: [{ x, y, z }], // where it set off and where each leg ended: the way back
      until: Date.now() + TIME_LIMIT_MS,
      taken: {}, // { name: count } for the player
      kept: {}, // upgrades of its own gear
      chests: 0,
      skipped: [], // "x,y,z" of chests it couldn't get to or open on this trip
      full: false,
      returning: null // why it turned back: dusk, time, full, far, blocked
    }
  }

  reasonToReturn (trip) {
    if (isDusk(this.ctx.bot)) return 'dusk'
    if (Date.now() > trip.until) return 'time'
    if (trip.full) return 'full'
    if (trip.leg >= MAX_LEGS) return 'far'
    return null
  }

  // Every chest in reach, nearest first, until none is left or it is time to go back.
  async lootAround (trip) {
    this.memory().addArea(this.ctx.bot.entity.position, trip.dimension)
    while (!this.stopped) {
      const why = this.reasonToReturn(trip)
      if (why && why !== 'far') return // the last leg's chests are still looked through
      const target = this.nextChest(trip)
      if (!target) return
      await this.lootOne(target, trip)
    }
  }

  // { block | entity, position } of the nearest chest worth a look, or null.
  nextChest (trip) {
    const { bot, places } = this.ctx
    const here = bot.entity.position
    const homes = places?.all() ?? []
    const ready = this.readyToFight()
    const found = [...this.chestBlocks(), ...this.chestCarts()]
      .filter(t => !this.memory().looted(t.position, trip.dimension) && !trip.skipped.includes(key(t.position)))
      .sort((a, b) => here.distanceTo(a.position) - here.distanceTo(b.position))
    for (const target of found) {
      if (loot.isProtected(target.position, trip.dimension, homes)) continue
      if (!ready && this.nearSpawner(target.position)) {
        this.skip(trip, target, 'a spawner next to it and the bot is not armed to fight')
        continue
      }
      return target
    }
    return null
  }

  // Chests and barrels in reach; of a double chest only one half (both open the same inventory).
  chestBlocks () {
    const { bot } = this.ctx
    const matching = CHEST_BLOCKS.map(name => bot.registry.blocksByName[name]?.id).filter(id => id !== undefined)
    return bot.findBlocks({ matching, maxDistance: SCAN_RADIUS, count: MAX_FOUND })
      .map(position => bot.blockAt(position))
      .filter(block => block && block.getProperties?.().type !== 'right')
      .map(block => ({ block, position: block.position }))
  }

  // Minecarts with chests: a mineshaft's loot.
  chestCarts () {
    const { bot } = this.ctx
    return Object.values(bot.entities)
      .filter(e => e.name === 'chest_minecart' && e.isValid !== false && e.position.distanceTo(bot.entity.position) <= SCAN_RADIUS)
      .map(entity => ({ entity, position: entity.position.floored() }))
  }

  readyToFight () {
    const gear = combatGear(this.ctx.bot)
    return gear.weapon !== null && gear.armor >= ARMORED
  }

  nearSpawner (position) {
    const { bot } = this.ctx
    const spawner = bot.registry.blocksByName.spawner?.id
    return spawner !== undefined && Boolean(bot.findBlock({ point: position, matching: spawner, maxDistance: SPAWNER_RADIUS }))
  }

  skip (trip, target, why) {
    console.log(`Loot: skipping the chest at ${target.position}: ${why}`)
    trip.skipped.push(key(target.position))
  }

  // Up to it (digging down if it is buried: mining movements), open, take what is worth taking.
  async lootOne (target, trip) {
    const { bot, movements, say } = this.ctx
    const where = target.position
    console.log(`Loot: going to the ${target.block?.name ?? 'chest minecart'} at ${where}`)
    if (movements?.mining) bot.pathfinder.setMovements(movements.mining)
    let reached = false
    try {
      reached = await walkFar(bot, new goals.GoalNear(where.x, where.y, where.z, REACH), { stopped: () => this.stopped, label: 'Loot' })
    } finally {
      if (!this.stopped && movements?.companion) bot.pathfinder.setMovements(movements.companion)
    }
    if (this.stopped) return
    if (!reached) return this.skip(trip, target, 'no way there')
    const container = target.entity ?? bot.blockAt(where)
    const there = target.entity ? target.entity.isValid !== false : CHEST_BLOCKS.includes(container?.name)
    if (!there) return this.skip(trip, target, 'gone')
    if (!target.entity) await this.clearLid(container)
    if (this.stopped) return
    const window = this.window = await openWithin(() => bot.openContainer(container), OPEN_MS)
    if (this.stopped) return
    if (!window) return this.skip(trip, target, 'it did not open')
    this.remember(target, trip.dimension)
    trip.chests++
    const items = window.containerItems().map(item => ({ slot: item.slot, name: item.name, count: item.count, enchanted: hasEnchants(item) }))
    const got = {}
    let forBot = false
    for (const pick of loot.pickLoot(items, this.gear())) {
      if (this.stopped) return
      if (window.emptySlotCount() === 0) {
        trip.full = true
        break
      }
      await bot.clickWindow(pick.slot, 0, 1) // shift-click: the whole stack into the pack
      const moved = pick.count - (window.slots[pick.slot]?.count ?? 0)
      if (moved <= 0) continue
      got[pick.name] = (got[pick.name] ?? 0) + moved
      const into = pick.forBot ? trip.kept : trip.taken
      into[pick.name] = (into[pick.name] ?? 0) + moved
      forBot ||= pick.forBot
    }
    this.close()
    const what = loot.describeLoot(got, polishName)
    console.log(`Loot: chest at ${where}: ${items.length} stacks, took ${what || 'nothing'}`)
    if (what) say('lootTaken', where, what)
    if (forBot && !this.stopped && await equipBestArmor(bot) > 0) say('wearing')
  }

  // A chest won't open under a solid block: buried treasure lies under sand. Terrain on top is dug away.
  async clearLid (block) {
    const { bot } = this.ctx
    if (!LIDDED.includes(block.name)) return
    for (let i = 0; i < LID_TRIES && !this.stopped; i++) {
      const above = bot.blockAt(block.position.offset(0, 1, 0))
      if (!above || above.boundingBox !== 'block' || !isNaturalTerrain(above.name)) return
      try {
        await bot.tool?.equipForBlock(above, {})
        await bot.dig(above)
      } catch (err) {
        return console.log(`Loot: couldn't dig the ${above.name} off the chest: ${err.message}`)
      }
      await sleep(LID_SETTLE_MS)
    }
  }

  // Both halves of a double chest.
  remember (target, dimension) {
    const memory = this.memory()
    memory.addChest(target.position, dimension)
    if (!target.block) return
    const { type, facing } = target.block.getProperties?.() ?? {}
    if (type !== 'left' && type !== 'right') return
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const other = this.ctx.bot.blockAt(target.position.offset(dx, 0, dz))
      const props = other?.getProperties?.() ?? {}
      if (other?.name === target.block.name && props.facing === facing && props.type !== type && props.type !== 'single') memory.addChest(other.position, dimension)
    }
  }

  gear () {
    const { bot } = this.ctx
    const items = bot.inventory.items()
    const weapon = Math.max(0, ...items.map(item => weaponRank(item)))
    return { worn: wornItems(bot), weapon, hasBow: items.some(item => item.name === 'bow') }
  }

  // The next leg from where the last one ended; the way ahead blocked (a cliff, the sea), a turn
  // of 45° either side.
  async nextLeg (trip) {
    const { bot } = this.ctx
    const from = trip.trail[trip.trail.length - 1]
    for (const turn of [0, 1, -1]) {
      const direction = turn === 0 ? trip.direction : loot.turned(trip.direction, turn)
      const end = loot.legTarget(from, direction, 1, LEG)
      console.log(`Loot: leg ${trip.leg + 1} to ${end.x} ${end.z} (${loot.compassName(direction)})`)
      const arrived = await walkFar(bot, new goals.GoalNearXZ(end.x, end.z, LEG_ARRIVE), { stopped: () => this.stopped, label: 'Loot leg' })
      if (this.stopped) return false
      if (arrived) {
        const { x, y, z } = bot.entity.position.floored()
        trip.direction = direction
        trip.leg++
        trip.trail.push({ x, y, z })
        return true
      }
    }
    return false
  }

  // Back the way it came (the start may be out of the loaded chunks), then to the player with the loot.
  async comeBack (trip) {
    const { bot, owner, say } = this.ctx
    if (!trip.announcedReturn) {
      trip.announcedReturn = true
      const what = loot.describeLoot({ ...trip.taken, ...trip.kept }, polishName)
      console.log(`Loot: turning back (${trip.returning}) after ${trip.chests} chests: ${what || 'nothing'}`)
      say('lootReturning', trip.returning, what)
    }
    while (trip.trail.length > 0 && !this.stopped && !ownerEntity(bot, owner)) {
      const { x, y, z } = trip.trail[trip.trail.length - 1]
      const back = await walkFar(bot, new goals.GoalNear(x, y, z, BACK_ARRIVE), { stopped: () => this.stopped, label: 'Loot back' })
      if (this.stopped) return
      if (!back) console.log(`Loot: couldn't get back to ${x} ${y} ${z}, on to the next point`)
      trip.trail.pop()
    }
    if (!ownerEntity(bot, owner)) {
      const place = await locateOwner(bot, owner)
      if (this.stopped) return
      if (place && place.dimension === botDimension(bot)) await this.walkTo(place.position, NEAR_OWNER, { attempts: WALK_ATTEMPTS })
    }
    if (this.stopped) return
    const forPlayer = Object.keys(trip.taken)
    if (forPlayer.length === 0) return
    if (!ownerEntity(bot, owner)) return say('lootKept')
    this.give = new Give(this.ctx, { resource: null, items: forPlayer, label: 'łup' })
    await this.give.run()
  }

  // Pressure plates and tripwires are stepped round on the trip: under a desert pyramid's plate lies TNT.
  avoidTraps () {
    const { bot, movements } = this.ctx
    for (const moves of [movements?.companion, movements?.mining]) {
      if (!moves?.blocksToAvoid) continue
      for (const name of TRAPS) {
        const id = bot.registry.blocksByName[name]?.id
        if (id === undefined || moves.blocksToAvoid.has(id)) continue
        moves.blocksToAvoid.add(id)
        this.avoiding.push([moves, id])
      }
    }
  }

  cleanUp () {
    super.cleanUp()
    this.give?.stop()
    this.give = null
    for (const [moves, id] of this.avoiding) moves.blocksToAvoid.delete(id)
    this.avoiding = []
    const { bot, movements } = this.ctx
    if (movements?.companion && bot.pathfinder?.movements === movements.mining) bot.pathfinder.setMovements(movements.companion)
  }
}

// The window, or null if it isn't open in time (one that opens later is closed then).
async function openWithin (open, ms) {
  const opening = open()
  const window = await Promise.race([opening, sleep(ms).then(() => null)]).catch(err => {
    console.log(`Loot: opening failed: ${err.message}`)
    return null
  })
  if (!window) opening.then(late => late?.close()).catch(() => {})
  return window
}

function hasEnchants (item) {
  try {
    return (item.enchants?.length ?? 0) > 0
  } catch {
    return false // an item this version's reader doesn't know
  }
}

function key ({ x, y, z }) {
  return `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`
}

module.exports = { LootChests, SCAN_RADIUS, LEG, MAX_LEGS }
