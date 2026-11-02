const { goals } = require('mineflayer-pathfinder')
const { Job } = require('./job')
const { botDimension } = require('../ownerLocator')

const WALK_ATTEMPTS = 3 // long walks can fail half-way; plan again from where it got to
// Places it can be sent to by name, with the words for "do …" (genitive).
const PLACES = { mine: 'kopalni', chest: 'skrzyni' }

// "Idź do kopalni", "idź do skrzyni" (params.place) or "idź na 100 64 -200" (params.x, z and
// maybe y): walks there and waits — the base mode becomes STAY, as after "wróć do domu".
class Walk extends Job {
  constructor (ctx, params) {
    super(ctx, params)
    this.staysAfter = false
  }

  async run () {
    const { bot, say, places } = this.ctx
    const { place, x, y, z } = this.params
    let goal
    let where
    if (place) {
      const spot = places?.get(place)
      where = `do ${PLACES[place]}`
      if (!spot) return say('placeUnknown', where)
      if (spot.dimension !== botDimension(bot)) return say('placeElsewhere')
      goal = new goals.GoalNear(spot.position.x, spot.position.y, spot.position.z, 2)
    } else {
      where = `na ${[x, y, z].filter(n => n !== undefined).join(' ')}`
      goal = y === undefined ? new goals.GoalXZ(x, z) : new goals.GoalNear(x, y, z, 1)
    }
    say('walkingTo', where)
    for (let attempt = 0; attempt < WALK_ATTEMPTS && !this.stopped; attempt++) {
      try {
        await bot.pathfinder.goto(goal)
        this.staysAfter = true
        return say('arrivedThere')
      } catch (err) {
        console.log(`Walking ${where}: ${err.message}`)
      }
    }
    if (!this.stopped) say('cantReachThere')
  }
}

module.exports = { Walk, PLACES }
