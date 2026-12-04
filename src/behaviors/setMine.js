const { ownerPlace } = require('../movement/ownerLocator')
const { Job } = require('./job')

// "Tu jest kopalnia": remembers where the owner stands as the mine entrance (ctx.places, kept
// across restarts). Collect then mines ores and stone from there instead of digging a new hole
// wherever the bot happens to be. "Zapomnij kopalnię" forgets it.
class SetMine extends Job {
  async run () {
    const { bot, owner, say, places } = this.ctx
    if (this.params.clear) {
      places.remove('mine')
      return say('mineForgotten')
    }
    const where = await ownerPlace(bot, owner)
    places.set('mine', where.position, where.dimension)
    say('mineSet', where.position.floored())
  }
}

module.exports = { SetMine }
