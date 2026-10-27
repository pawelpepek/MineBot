const { ownerPlace } = require('../ownerLocator')

// "Tu jest dom": remembers where the owner stands as home (ctx.places, kept across restarts),
// for "wróć do domu" and "prowadź do domu". "Zapomnij dom" forgets it.
class SetHome {
  constructor (ctx, params = {}) {
    this.ctx = ctx
    this.params = params
    this.done = false
  }

  start () {
    this.run()
      .catch(err => console.log(`Setting the home failed: ${err.message}`))
      .finally(() => { this.done = true })
  }

  async run () {
    const { bot, owner, say, places } = this.ctx
    if (this.params.clear) {
      places.remove('home')
      return say('homeForgotten')
    }
    const where = await ownerPlace(bot, owner)
    places.set('home', where.position, where.dimension)
    say('homeSet', where.position.floored())
  }

  stop () {}
}

module.exports = { SetHome }
