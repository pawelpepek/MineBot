const { goals } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { nearestHome } = require('../homeContents')
const { resourceNames } = require('../plans/conditions')
const { RESOURCES } = require('../resources')
const { CHESTS, stacksOf } = require('./surveyHome')

const REACH = 2
const STACK = 64

// "Weź 12 węgla ze skrzyni": from the chests of the home it is near, as last seen there
// (src/behaviors/surveyHome.js). "Żelazo" is raw iron or ingots, as in a plan's done condition; no
// number, a stack. A plan's step, so it doesn't dig for what lies in the chest.
class TakeFromChest {
  constructor (ctx, params = {}) {
    this.ctx = ctx
    this.params = params
    this.done = false
    this.stopped = false
    this.window = null
  }

  start () {
    this.run()
      .catch(err => {
        console.log(`Taking from a chest failed: ${err.message}`)
        if (!this.stopped) this.fail('takeFailed', `nie udało się wziąć ze skrzyni: ${this.what()}`)
      })
      .finally(() => {
        this.close()
        this.done = true
      })
  }

  async run () {
    const { say } = this.ctx
    const near = nearestHome(this.ctx)
    if (!near) return this.fail('takeNoHome', 'nie jestem przy domu ze skrzynią')
    const names = this.names()
    const has = chest => chest.items.some(item => names.has(item.name))
    let left = this.params.count ?? STACK
    let taken = 0
    for (const chest of near.contents.chests.filter(has)) {
      const got = await this.takeFrom(chest, names, left)
      if (this.stopped) return
      taken += got
      left -= got
      if (left <= 0) break
    }
    if (taken === 0) return this.fail('nothingInChests', `nie ma w skrzyniach: ${this.what()}`)
    say('tookFromChest', taken, this.what())
  }

  async takeFrom (chest, names, wanted) {
    const { bot, homes } = this.ctx
    await bot.pathfinder.goto(new goals.GoalNear(chest.x, chest.y, chest.z, REACH))
    if (this.stopped) return 0
    const block = bot.blockAt(new Vec3(chest.x, chest.y, chest.z))
    if (!block || !CHESTS.includes(block.name)) return 0
    const window = this.window = await bot.openContainer(block)
    let taken = 0
    for (const { name, count } of stacksOf(window.containerItems())) {
      if (!names.has(name) || taken >= wanted) continue
      const amount = Math.min(count, wanted - taken)
      await window.withdraw(bot.registry.itemsByName[name].id, null, amount)
      taken += amount
    }
    homes.noteChest(chest, stacksOf(window.containerItems()))
    this.close()
    return taken
  }

  names () {
    const { items, resource } = this.params
    return items ? new Set(items) : resourceNames(resource, this.ctx.bot.registry)
  }

  what () {
    return this.params.label ?? RESOURCES[this.params.resource]?.label ?? 'tego'
  }

  // why goes to a plan's repair (the task manager reads failed).
  fail (message, why) {
    this.ctx.say(message, this.what())
    this.failed = why
  }

  close () {
    this.window?.close()
    this.window = null
  }

  stop () {
    this.stopped = true
    this.close()
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { TakeFromChest }
