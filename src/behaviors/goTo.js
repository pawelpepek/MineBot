const { Vec3 } = require('vec3')
const { ownerEntity } = require('../world/world')
const { Job } = require('./job')

const LOOK_RANGE = 64
const EYE_HEIGHT = 1.62
const ARRIVE_DISTANCE = 1

// "Idź tam": the block the owner looks at — a ray from their eyes along where they face — and the
// bot walks onto it and waits there (the base mode becomes STAY, as after "wróć do domu"; "chodź"
// makes it follow again). Only with the owner in sight: their facing comes with their entity.
class GoTo extends Job {
  constructor (ctx) {
    super(ctx)
    this.staysAfter = false
  }

  async run () {
    const { bot, owner, say } = this.ctx
    const target = lookedAt(bot, ownerEntity(bot, owner))
    if (!target) return say('cantSeeWhere')
    say('goingThere')
    try {
      await this.goNear(target.position.offset(0, 1, 0), ARRIVE_DISTANCE) // onto the block, not into it
      this.staysAfter = true
      say('arrivedThere')
    } catch (err) {
      if (this.stopped) return
      console.log(`Going there: ${err.message}`)
      say('cantReachThere')
    }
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

module.exports = { GoTo, viewDirection, lookedAt }
