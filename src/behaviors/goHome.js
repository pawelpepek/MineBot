const { goals } = require('mineflayer-pathfinder')
const { botDimension } = require('../movement/ownerLocator')
const { Job, WALK_ATTEMPTS } = require('./job')

const ARRIVE_DISTANCE = 2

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
class GoHome extends Job {
  constructor (ctx, params = {}) {
    super(ctx, params)
    this.number = params.home ?? 1
    this.homeKey = homeKey(this.number)
    this.staysAfter = false
    this.arrivedHome = false // then it puts its things into the chest by the home (src/behaviors/store.js)
  }

  async run () {
    const { say } = this.ctx
    const home = reachableHome(this.ctx, this.number)
    if (!home) return
    say('goingHome', this.number)
    if (await this.walkTo(home.position, ARRIVE_DISTANCE, { attempts: WALK_ATTEMPTS })) {
      this.staysAfter = true
      this.arrivedHome = true
      return say('atHome', this.number)
    }
    if (!this.stopped) say('cantReachHome', this.number)
  }
}

module.exports = { GoHome, reachableHome, homeKey, goalAt, ARRIVE_DISTANCE }
