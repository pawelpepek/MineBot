const { goals } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { ownerEntity } = require('../world')

const LOOK_RANGE = 64
const EYE_HEIGHT = 1.62
const ARRIVE_DISTANCE = 1

// "Idź tam": the block the owner looks at — a ray from their eyes along where they face — and the
// bot walks onto it and waits there (the base mode becomes STAY, as after "wróć do domu"; "chodź"
// makes it follow again). Only with the owner in sight: their facing comes with their entity.
class GoTo {
  constructor (ctx) {
    this.ctx = ctx
    this.done = false
    this.stopped = false
    this.staysAfter = false
  }

  start () {
    this.run()
      .catch(err => console.log(`Going there failed: ${err.message}`))
      .finally(() => { this.done = true })
  }

  async run () {
    const { bot, owner, say } = this.ctx
    const target = lookedAt(bot, ownerEntity(bot, owner))
    if (!target) return say('cantSeeWhere')
    say('goingThere')
    const { x, y, z } = target.position.offset(0, 1, 0) // onto the block, not into it
    try {
      await bot.pathfinder.goto(new goals.GoalNear(x, y, z, ARRIVE_DISTANCE))
      this.staysAfter = true
      say('arrivedThere')
    } catch (err) {
      if (this.stopped) return
      console.log(`Going there: ${err.message}`)
      say('cantReachThere')
    }
  }

  stop () {
    this.stopped = true
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

// The solid block an entity looks at within 64 blocks, or null. mineflayer's yaw 0 faces north
// (−z) and grows to the west; pitch is up positive.
function lookedAt (bot, entity) {
  if (!entity) return null
  const eyes = entity.position.offset(0, EYE_HEIGHT, 0)
  const block = bot.world.raycast(eyes, viewDirection(entity.yaw, entity.pitch), LOOK_RANGE)
  return block ?? null
}

function viewDirection (yaw, pitch) {
  return new Vec3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch))
}

module.exports = { GoTo, lookedAt, viewDirection }
