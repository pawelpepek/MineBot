const { ownerPlace } = require('../movement/ownerLocator')
const { Job } = require('./job')
const { lookedAt } = require('./goTo')
const { ownerEntity } = require('../world/world')
const { ANVILS } = require('../items/repair')

const ANVIL_REACH = 5 // the anvil the owner stands at, not one across the room

// "Tu masz kowadło": the anvil the owner looks at (or else the one nearest where they stand) is the
// one the bot mends its pickaxe on (src/behaviors/repairPickaxe.js), kept across restarts as `anvil`.
// "Zapomnij kowadło" forgets it.
class SetAnvil extends Job {
  async run () {
    const { bot, owner, say, places } = this.ctx
    if (this.params.clear) {
      places.remove('anvil')
      return say('anvilForgotten')
    }
    const where = await ownerPlace(bot, owner)
    const entity = ownerEntity(bot, owner)
    const looked = entity && bot.world ? lookedAt(bot, entity) : null
    const anvil = looked && ANVILS.includes(looked.name) && looked.position.distanceTo(where.position) <= ANVIL_REACH
      ? looked
      : bot.findBlock({ matching: anvilIds(bot), point: where.position, maxDistance: ANVIL_REACH })
    if (!anvil) return say('noAnvilNearYou')
    places.set('anvil', anvil.position, where.dimension)
    say('anvilSet')
  }
}

function anvilIds (bot) {
  return ANVILS.map(name => bot.registry.blocksByName[name]?.id).filter(id => id !== undefined)
}

module.exports = { SetAnvil }
