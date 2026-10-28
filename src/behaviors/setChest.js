const { ownerPlace } = require('../ownerLocator')

const CHEST_REACH = 5 // the chest the owner stands at, not one across the room
const CONTAINERS = ['chest', 'trapped_chest', 'barrel']

// "Tu jest twoja skrzynia": the chest (or barrel) nearest to where the owner stands becomes the one
// the bot puts things into ("odłóż rzeczy do skrzyni"), kept across restarts (ctx.places).
// "Zapomnij skrzynię" forgets it.
class SetChest {
  constructor (ctx, params = {}) {
    this.ctx = ctx
    this.params = params
    this.done = false
  }

  start () {
    this.run()
      .catch(err => console.log(`Setting the chest failed: ${err.message}`))
      .finally(() => { this.done = true })
  }

  async run () {
    const { bot, owner, say, places } = this.ctx
    if (this.params.clear) {
      places.remove('chest')
      return say('chestForgotten')
    }
    const where = await ownerPlace(bot, owner)
    const chest = bot.findBlock({ matching: containerIds(bot), point: where.position, maxDistance: CHEST_REACH })
    if (!chest) return say('noChestNearYou')
    places.set('chest', chest.position, where.dimension)
    say('chestSet')
  }

  stop () {}
}

function containerIds (bot) {
  return CONTAINERS.map(name => bot.registry.blocksByName[name]?.id).filter(id => id !== undefined)
}

module.exports = { SetChest, containerIds }
