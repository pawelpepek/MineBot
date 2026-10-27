const { ownerPlace } = require('../ownerLocator')

// "Tu jest kopalnia": remembers where the owner stands as the mine entrance (ctx.places, kept
// across restarts). Collect then mines ores and stone from there instead of digging a new hole
// wherever the bot happens to be. "Zapomnij kopalnię" forgets it.
class SetMine {
  constructor (ctx, params = {}) {
    this.ctx = ctx
    this.params = params
    this.done = false
  }

  start () {
    this.run()
      .catch(err => console.log(`Setting the mine failed: ${err.message}`))
      .finally(() => { this.done = true })
  }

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

  stop () {}
}

module.exports = { SetMine }
