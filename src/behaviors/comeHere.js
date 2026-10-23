const { goals } = require('mineflayer-pathfinder')
const { ownerEntity } = require('../world')
const { locateOwner, botDimension } = require('../ownerLocator')

const ARRIVE_DISTANCE = 2

// Walks to where the owner stands now, then finishes. If the owner is out of sight,
// asks the server for their position first.
class ComeHere {
  constructor (ctx) {
    this.ctx = ctx
    this.done = false
    this.stopped = false
  }

  start () {
    const { bot, owner } = this.ctx
    const target = ownerEntity(bot, owner)
    if (target) {
      this.goTo(target.position)
      return
    }
    locateOwner(bot, owner).then(location => {
      if (this.stopped) return
      const { say } = this.ctx
      if (!location) {
        say('cantSeeYou')
        this.done = true
      } else if (location.dimension !== botDimension(bot)) {
        say('otherDimension')
        this.done = true
      } else {
        this.goTo(location.position)
      }
    })
  }

  goTo ({ x, y, z }) {
    const { bot, say } = this.ctx
    say('coming')
    bot.pathfinder.goto(new goals.GoalNear(x, y, z, ARRIVE_DISTANCE))
      .catch(() => { if (!this.stopped) say('cantReach') })
      .finally(() => { this.done = true })
  }

  stop () {
    this.stopped = true
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { ComeHere }
