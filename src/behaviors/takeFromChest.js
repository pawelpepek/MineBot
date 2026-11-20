const { Vec3 } = require('vec3')
const { nearestHome } = require('../homeContents')
const { resourceNames } = require('../plans/conditions')
const { RESOURCES } = require('../resources')
const { ContainerJob } = require('./job')
const { CHESTS, stacksOf } = require('./surveyHome')

const STACK = 64

// "Weź 12 węgla ze skrzyni": from the chests of the home it is near, as last seen there
// (src/behaviors/surveyHome.js). "Żelazo" is raw iron or ingots, as in a plan's done condition; no
// number, a stack. A plan's step, so it doesn't dig for what lies in the chest.
class TakeFromChest extends ContainerJob {
  onFailure (err) {
    super.onFailure(err)
    if (!this.stopped) this.fail('takeFailed', `nie udało się wziąć ze skrzyni: ${this.what()}`)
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

  takeFrom (chest, names, wanted) {
    return withdrawFrom(this, chest, names, wanted)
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
}

// For a ContainerJob: walks to a chest of a home (an entry of homes.json), takes up to `wanted` of
// the items named in `names` (a Set) and notes what is left in it. → how many it took.
async function withdrawFrom (job, chest, names, wanted) {
  const { bot, homes } = job.ctx
  await job.goNear(chest)
  if (job.stopped) return 0
  const block = bot.blockAt(new Vec3(chest.x, chest.y, chest.z))
  if (!block || !CHESTS.includes(block.name)) return 0
  const window = job.window = await bot.openContainer(block)
  let taken = 0
  for (const { name, count } of stacksOf(window.containerItems())) {
    if (!names.has(name) || taken >= wanted) continue
    const amount = Math.min(count, wanted - taken)
    await window.withdraw(bot.registry.itemsByName[name].id, null, amount)
    taken += amount
  }
  homes.noteChest(chest, stacksOf(window.containerItems()))
  job.close()
  return taken
}

module.exports = { TakeFromChest, withdrawFrom }
