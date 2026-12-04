const { ownerPlace } = require('../movement/ownerLocator')
const { Job } = require('./job')
const { homeKey } = require('./goHome')
const { SurveyHome } = require('./surveyHome')

// "Tu jest dom": remembers where the owner stands as home (ctx.places, kept across restarts),
// for "wróć do domu" and "prowadź do domu", and looks through it. "Zapomnij dom" forgets it. With a number ("tu jest
// dom 2", params.home) it is another home; without one, home 1.
class SetHome extends Job {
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
    super.stop()
  }
}

module.exports = { SetHome }
