const { goals } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { Job } = require('./job')
const { Attack } = require('./attack')
const { Give } = require('./give')
const { nearestEntity, ownerEntity } = require('../world')
const { locateOwner, botDimension } = require('../ownerLocator')
const { inventoryCounts } = require('../recipes')
const { SOURCES, dropSource, isSourceOf } = require('../animalDrops')

const DEFAULT_COUNT = 8
const TIME_LIMIT_MS = 10 * 60 * 1000
const SIGHT = 64 // animals further off aren't always sent to the bot
const RING_STEP = 40 // less than SIGHT: walking the rings, nothing in between goes unseen
const RINGS = 5
const SPOTS_PER_RING = 8
const WALK_MS = 40000 // to one spot; water or a cliff in the way doesn't hold the search up
const CLOSE_IN = 6
const POLL_MS = 200
const NEAR_OWNER = 8

// "Przynieś 16 skóry": goes looking for the animals it comes from, in widening rings round where it
// was told, kills those it finds, picks up what they drop and brings it to the owner. Gives up after
// ten minutes or five rings, and brings what it has. In a plan it keeps what it got: a later step
// needs it. Reflexes interrupt it as any task; what it has done so far is kept on the task.
class HuntForDrops extends Job {
  constructor (ctx, task) {
    super(ctx, task.params)
    this.task = task
    this.item = dropSource(task.params.items)
    this.attack = null
    this.give = null
    this.skipped = new Set() // animals it couldn't get to
  }

  async run () {
    const { bot, say } = this.ctx
    const source = SOURCES[this.item]
    if (!this.task.hunt) {
      this.task.hunt = { from: this.have(), around: bot.entity.position.clone(), until: Date.now() + TIME_LIMIT_MS, spot: 0 }
      say('huntingForDrops', source.animals, source.label)
    }
    const { hunt } = this.task
    const goal = hunt.from + (this.params.count ?? DEFAULT_COUNT)
    const spots = searchSpots(hunt.around)
    while (!this.stopped && this.have() < goal && Date.now() < hunt.until) {
      const animal = this.nearestAnimal()
      if (animal) await this.kill(animal)
      else if (hunt.spot < spots.length) await this.walkTowards(spots[hunt.spot++])
      else break
    }
    if (this.stopped) return
    const got = this.have() - hunt.from
    if (got === 0) {
      this.failed = `nie znalazłem w okolicy ${source.animals}`
      return say('noAnimalsFound', source.animals)
    }
    this.task.progress = got
    if (this.have() < goal) say('foundOnly', source.label, got)
    if (this.task.plan === undefined) await this.bringToOwner()
  }

  have () {
    return inventoryCounts(this.ctx.bot.inventory.items()).get(this.item) ?? 0
  }

  nearestAnimal () {
    return nearestEntity(this.ctx.bot, entity => isSourceOf(entity, this.item) && !this.skipped.has(entity.id), SIGHT)
  }

  // Up to it first: Attack gives up on anything over 24 blocks away.
  async kill (animal) {
    const { x, y, z } = animal.position
    try {
      await this.ctx.bot.pathfinder.goto(new goals.GoalNear(x, y, z, CLOSE_IN))
    } catch (err) {
      console.log(`Hunting: can't get to the ${animal.name}: ${err.message}`)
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

  // Until it gets there, sees an animal, or the time for this spot is up.
  async walkTowards ({ x, z }) {
    const { bot } = this.ctx
    bot.pathfinder.setGoal(new goals.GoalNearXZ(x, z, CLOSE_IN))
    const until = Date.now() + WALK_MS
    await pause()
    while (!this.stopped && Date.now() < until && bot.pathfinder.goal && !this.nearestAnimal()) await pause()
    bot.pathfinder.setGoal(null)
  }

  // Out of sight it asks the server where the owner is, and walks there.
  async bringToOwner () {
    const { bot, owner, say } = this.ctx
    if (!ownerEntity(bot, owner)) {
      const place = await locateOwner(bot, owner)
      if (!place || place.dimension !== botDimension(bot)) return say('cantSeeYou')
      if (!await this.walkTo(place.position, NEAR_OWNER, 'cantSeeYou')) return
    }
    this.give = new Give(this.ctx, { resource: null, items: [this.item], label: SOURCES[this.item].label })
    await this.give.run()
  }

  cleanUp () {
    this.attack?.stop()
    this.attack = null
    this.give?.stop()
  }
}

function pause () {
  return new Promise(resolve => setTimeout(resolve, POLL_MS))
}

// Rings round a point, nearest first; each ring starts a little further round than the last.
function searchSpots (around) {
  const spots = []
  for (let ring = 1; ring <= RINGS; ring++) {
    for (let i = 0; i < SPOTS_PER_RING; i++) {
      const angle = (i + ring / 2) * 2 * Math.PI / SPOTS_PER_RING
      spots.push(new Vec3(Math.round(around.x + Math.cos(angle) * ring * RING_STEP), around.y, Math.round(around.z + Math.sin(angle) * ring * RING_STEP)))
    }
  }
  return spots
}

module.exports = { HuntForDrops, searchSpots, DEFAULT_COUNT }
