const { goals } = require('mineflayer-pathfinder')
const { botDimension } = require('../ownerLocator')

const ARRIVE_DISTANCE = 2
const WALK_ATTEMPTS = 3 // long walks can fail half-way; plan again from where it got to

// Where home `number` is kept in data/places.json: home 1 under "home", as before there were
// numbers ("tu jest dom 2" → "home2").
function homeKey (number = 1) {
  return number > 1 ? `home${number}` : 'home'
}

// The remembered home as { position, dimension }, or null after saying why there is none to walk to.
function reachableHome ({ bot, places, say }, number = 1) {
  const home = places.get(homeKey(number))
  if (!home) say('noHome', number)
  else if (home.dimension !== botDimension(bot)) say('homeElsewhere', number)
  else return home
  return null
}

function goalAt ({ x, y, z }) {
  return new goals.GoalNear(x, y, z, ARRIVE_DISTANCE)
}

// "Wróć do domu": walks to the home shown with "tu jest dom" and waits there — the base mode
// becomes STAY (staysAfter), otherwise it would turn straight back to follow the owner.
// params.home: the home's number ("wróć do domu 2"); none is home 1.
class GoHome {
  constructor (ctx, params = {}) {
    this.ctx = ctx
    this.number = params.home ?? 1
    this.homeKey = homeKey(this.number)
    this.done = false
    this.stopped = false
    this.staysAfter = false
    this.arrivedHome = false // then it puts its things into the chest by the home (src/behaviors/store.js)
  }

  start () {
    this.run()
      .catch(err => console.log(`Going home failed: ${err.message}`))
      .finally(() => { this.done = true })
  }

  async run () {
    const { say } = this.ctx
    const home = reachableHome(this.ctx, this.number)
    if (!home) return
    say('goingHome', this.number)
    for (let attempt = 0; attempt < WALK_ATTEMPTS && !this.stopped; attempt++) {
      try {
        await this.ctx.bot.pathfinder.goto(goalAt(home.position))
        this.staysAfter = true
        this.arrivedHome = true
        return say('atHome', this.number)
      } catch (err) {
        console.log(`Walking home: ${err.message}`)
      }
    }
    if (!this.stopped) say('cantReachHome', this.number)
  }

  stop () {
    this.stopped = true
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { GoHome, reachableHome, homeKey, goalAt, ARRIVE_DISTANCE }
