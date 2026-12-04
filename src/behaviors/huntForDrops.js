const { goals } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { Job } = require('./job')
const { sleep } = require('../delay')
const { Attack } = require('./attack')
const { Give } = require('./give')
const { nearestEntity, ownerEntity } = require('../world/world')
const { locateOwner, botDimension } = require('../movement/ownerLocator')
const { inventoryCounts } = require('../items/recipes')
const { SOURCES, dropSource, isSourceOf } = require('../world/animalDrops')

const DEFAULT_COUNT = 8
const TIME_LIMIT_MS = 10 * 60 * 1000
const SIGHT = 64 // animals further off aren't always sent to the bot
const RING_STEP = 40 // less than SIGHT: walking the rings, nothing in between goes unseen
const RINGS = 5
const SPOTS_PER_RING = 8
const WALK_MS = 40000 // to one spot; a cliff in the way doesn't hold the search up
const SWIM_MS = 6000 // this long in the water on the way to one spot: that way is given up
const CLOSE_IN = 6
const POLL_MS = 200
const NEAR_OWNER = 8
const SURFACE_SEARCH = 24
const DUSK = 11500 // ticks of the day: mobs come at 13000, and it takes a while to get back
const AVOID_WATER_COST = 15 // per block swum while searching (walking: 1)
const WET = new Set(['water', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant', 'bubble_column'])

// "Przynieś 16 skóry": goes looking for the animals it comes from, in widening rings round where it
// was told, kills those it finds, picks up what they drop and brings it to the owner. Keeps out of
// water where it can and skips spots on a lake: on Nov 9 it swam out over one, where there are no
// cows, and three mobs took 14 health off it in ten seconds. Stops at dusk (it died out there at
// night), after ten minutes or five rings, and brings what it has. In a plan it keeps what it got: a
// later step needs it. Reflexes interrupt it as any task; what it has done so far is kept on the task.
class HuntForDrops extends Job {
  constructor (ctx, task) {
    super(ctx, task.params)
    this.task = task
    this.item = dropSource(task.params.items)
    this.attack = null
    this.give = null
    this.skipped = new Set() // animals it couldn't get to
    this.seen = new Set() // animals already written to the log
    this.liquidCost = null // the walking cost of water, while it is raised
  }

  async run () {
    const { bot, say } = this.ctx
    const source = SOURCES[this.item]
    if (isDusk(bot)) return this.fail('tooDarkToHunt', 'jest ciemno, nie idę szukać', source.animals)
    if (!this.task.hunt) {
      this.task.hunt = { from: this.have(), around: bot.entity.position.clone(), until: Date.now() + TIME_LIMIT_MS, spot: 0 }
      say('huntingForDrops', source.animals, source.label)
    }
    const { hunt } = this.task
    const goal = hunt.from + (this.params.count ?? DEFAULT_COUNT)
    console.log(`Hunt: ${this.item}, ${this.have()} now, wants ${goal}`)
    this.keepOutOfWater()
    const spots = searchSpots(hunt.around)
    while (!this.stopped && this.have() < goal && Date.now() < hunt.until && !isDusk(bot)) {
      const animal = this.nearestAnimal()
      if (animal) {
        await this.kill(animal)
        this.noteProgress(goal)
        continue
      }
      const spot = this.nextSpot(spots)
      if (!spot) break
      await this.walkTowards(spot)
    }
    if (this.stopped) return
    const got = this.have() - hunt.from
    const dark = isDusk(bot)
    console.log(`Hunt: over, got ${got} (${dark ? 'dusk' : this.have() >= goal ? 'enough' : 'nothing more found'}), ${hunt.spot} of ${spots.length} spots`)
    if (got === 0) {
      return dark
        ? this.fail('huntDarkNone', 'zrobiło się ciemno', source.animals)
        : this.fail('noAnimalsFound', `nie znalazłem w okolicy ${source.animals}`, source.animals)
    }
    this.task.progress = got
    if (this.have() < goal) say(dark ? 'huntDark' : 'foundOnly', source.label, got)
    if (this.task.plan === undefined) await this.bringToOwner()
  }

  have () {
    return inventoryCounts(this.ctx.bot.inventory.items()).get(this.item) ?? 0
  }

  // Said when the count goes up: "skóry: 3 z 16".
  noteProgress (goal) {
    const { hunt } = this.task
    const got = this.have() - hunt.from
    if (got === (this.task.progress ?? 0)) return
    this.task.progress = got
    console.log(`Hunt: ${this.item} ${got} of ${goal - hunt.from}`)
    this.ctx.say('huntProgress', SOURCES[this.item].label, got, goal - hunt.from)
  }

  nearestAnimal () {
    const animal = nearestEntity(this.ctx.bot, entity => isSourceOf(entity, this.item) && !this.skipped.has(entity.id), SIGHT)
    if (animal && !this.seen.has(animal.id)) {
      this.seen.add(animal.id)
      console.log(`Hunt: sees a ${animal.name} at ${animal.position.floored()}`)
    }
    return animal
  }

  // The next spot that isn't known to be water (an unloaded one is found out on the way).
  nextSpot (spots) {
    const { hunt } = this.task
    while (hunt.spot < spots.length) {
      const spot = spots[hunt.spot++]
      if (!this.isWater(spot)) return spot
      console.log(`Hunt: skipping the spot at ${spot.x} ${spot.z}: water`)
    }
    return null
  }

  isWater (spot) {
    return WET.has(surfaceAt(this.ctx.bot, spot)?.name)
  }

  // Up to it first: Attack gives up on anything over 24 blocks away.
  async kill (animal) {
    try {
      await this.goNear(animal.position, CLOSE_IN)
    } catch (err) {
      console.log(`Hunt: can't get to the ${animal.name}: ${err.message}`)
      this.skipped.add(animal.id)
      return
    }
    if (this.stopped) return
    this.attack = new Attack(this.ctx, animal, { pickUpDrops: true })
    this.attack.start()
    while (!this.attack.done && !this.stopped) {
      this.attack.update()
      await pause()
    }
    this.attack?.stop()
    this.attack = null
  }

  // Until it gets there, sees an animal, or that way turns out to be water or takes too long.
  async walkTowards (spot) {
    const { bot } = this.ctx
    bot.pathfinder.setGoal(new goals.GoalNearXZ(spot.x, spot.z, CLOSE_IN))
    const until = Date.now() + WALK_MS
    let wetSince = null
    await pause()
    while (!this.stopped && Date.now() < until && bot.pathfinder.goal && !this.nearestAnimal() && !this.isWater(spot)) {
      wetSince = bot.entity.isInWater ? wetSince ?? Date.now() : null
      if (wetSince !== null && Date.now() - wetSince > SWIM_MS) {
        console.log(`Hunt: giving up the way to ${spot.x} ${spot.z}: it goes through water`)
        break
      }
      await pause()
    }
    if (!this.stopped) bot.pathfinder.setGoal(null) // once stopped, the goal is the next behavior's
  }

  // Dearer water for the walking movements while it searches; back to normal in cleanUp.
  keepOutOfWater () {
    const movements = this.ctx.movements?.companion
    if (!movements || this.liquidCost !== null) return
    this.liquidCost = movements.liquidCost
    movements.liquidCost = AVOID_WATER_COST
  }

  // Out of sight it asks the server where the owner is, and walks there.
  async bringToOwner () {
    const { bot, owner, say } = this.ctx
    if (!ownerEntity(bot, owner)) {
      const place = await locateOwner(bot, owner)
      if (!place || place.dimension !== botDimension(bot)) return say('cantSeeYou')
      if (!await this.walkTo(place.position, NEAR_OWNER, { cantReach: 'cantSeeYou' })) return
    }
    this.give = new Give(this.ctx, { resource: null, items: [this.item], label: SOURCES[this.item].label })
    await this.give.run()
  }

  cleanUp () {
    this.attack?.stop()
    this.attack = null
    this.give?.stop()
    if (this.liquidCost !== null) {
      this.ctx.movements.companion.liquidCost = this.liquidCost
      this.liquidCost = null
    }
  }
}

function pause () {
  return sleep(POLL_MS)
}

function isDusk (bot) {
  return (bot.time?.timeOfDay ?? 0) >= DUSK
}

// The top block of a column near the spot's height; null where the chunk isn't loaded yet.
function surfaceAt (bot, { x, y, z }) {
  for (let dy = SURFACE_SEARCH; dy >= -SURFACE_SEARCH; dy--) {
    const block = bot.blockAt(new Vec3(x, y + dy, z))
    if (!block) return null
    if (block.boundingBox !== 'empty' || WET.has(block.name)) return block
  }
  return null
}

// Rings round a point, nearest first; each ring starts a little further round than the last.
function searchSpots (around) {
  const spots = []
  for (let ring = 1; ring <= RINGS; ring++) {
    for (let i = 0; i < SPOTS_PER_RING; i++) {
      const angle = (i + ring / 2) * 2 * Math.PI / SPOTS_PER_RING
      spots.push(new Vec3(Math.round(around.x + Math.cos(angle) * ring * RING_STEP), Math.floor(around.y), Math.round(around.z + Math.sin(angle) * ring * RING_STEP)))
    }
  }
  return spots
}

module.exports = { HuntForDrops, searchSpots, surfaceAt, isDusk, DEFAULT_COUNT }
