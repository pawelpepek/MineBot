const { ownerPlace } = require('../movement/ownerLocator')
const { Job } = require('./job')
const { CHESTS } = require('./surveyHome')

const CHEST_REACH = 5 // the chest the owner stands at, not one across the room

// "Tu jest twoja skrzynia": the chest (or barrel) nearest to where the owner stands becomes the one
// the bot puts things into ("odłóż rzeczy do skrzyni"), kept across restarts (ctx.places).
// "Zapomnij skrzynię" forgets it.
class SetChest extends Job {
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
}

function containerIds (bot) {
  return CHESTS.map(name => bot.registry.blocksByName[name]?.id).filter(id => id !== undefined)
}

module.exports = { SetChest, containerIds, CHEST_REACH }
