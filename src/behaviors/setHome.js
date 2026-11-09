const { ownerPlace } = require('../ownerLocator')
const { homeKey } = require('./goHome')
const { SurveyHome } = require('./surveyHome')

// "Tu jest dom": remembers where the owner stands as home (ctx.places, kept across restarts),
// for "wróć do domu" and "prowadź do domu", and looks through it. "Zapomnij dom" forgets it. With a number ("tu jest
// dom 2", params.home) it is another home; without one, home 1.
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
    const { bot, owner, say, places, homes } = this.ctx
    const number = this.params.home ?? 1
    if (this.params.clear) {
      places.remove(homeKey(number))
      homes?.remove(homeKey(number))
      return say('homeForgotten', number)
    }
    const where = await ownerPlace(bot, owner)
    places.set(homeKey(number), where.position, where.dimension)
    say('homeSet', where.position.floored(), number)
    this.survey = new SurveyHome(this.ctx, { key: homeKey(number) })
    await this.survey.run()
  }

  stop () {
    this.survey?.stop()
  }
}

module.exports = { SetHome }
