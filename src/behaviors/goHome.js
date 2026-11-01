const { goals } = require('mineflayer-pathfinder')
const { botDimension } = require('../ownerLocator')

const ARRIVE_DISTANCE = 2
const WALK_ATTEMPTS = 3 // long walks can fail half-way; plan again from where it got to

// The remembered home as { position, dimension }, or null after saying why there is none to walk to.
function reachableHome ({ bot, places, say }) {
  const home = places.get('home')
  if (!home) say('noHome')
  else if (home.dimension !== botDimension(bot)) say('homeElsewhere')
  else return home
  return null
}

function goalAt ({ x, y, z }) {
  return new goals.GoalNear(x, y, z, ARRIVE_DISTANCE)
}

// "Wróć do domu": walks to the home shown with "tu jest dom" and waits there — the base mode
// becomes STAY (staysAfter), otherwise it would turn straight back to follow the owner.
class GoHome {
  constructor (ctx) {
    this.ctx = ctx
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
    const home = reachableHome(this.ctx)
    if (!home) return
    say('goingHome')
    for (let attempt = 0; attempt < WALK_ATTEMPTS && !this.stopped; attempt++) {
      try {
        await this.ctx.bot.pathfinder.goto(goalAt(home.position))
        this.staysAfter = true
        this.arrivedHome = true
        return say('atHome')
      } catch (err) {
        console.log(`Walking home: ${err.message}`)
      }
    }
    if (!this.stopped) say('cantReachHome')
  }

  stop () {
    this.stopped = true
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { GoHome, reachableHome, goalAt, ARRIVE_DISTANCE }
