const { richYOf } = require('../../world/resources')
const { countItems } = require('../../items/inventory')

// What a Collect is after and how far it has got, asked once a round (round()):
//   collected  blocks' worth gathered over the whole task (a resumed one goes on from task.progress)
//   enough     the goal is met; only the rest of the vein it is in is still mined
//   active     what counts as the same vein once it is enough
//   wanted     what it looks for while it isn't
//   extras     what it takes only right beside it (EXTRA_REACH), or null
// Two kinds: one resource up to a count (SingleGoal), or shares of an ore group (ShareGoal).
function collectGoal (bot, task, resource) {
  return task.params.each && resource.parts ? new ShareGoal(bot, task, resource) : new SingleGoal(bot, task, resource)
}

// "Zbierz 16 drewna": what it carries of the resource, counted from when this run began.
class SingleGoal {
  constructor (bot, task, resource) {
    this.bot = bot
    this.task = task
    this.resource = resource
    this.progressAtStart = task.progress ?? 0
    this.itemsAtStart = this.have(resource.drops)
  }

  have (names) {
    return countItems(this.bot.inventory.items(), names)
  }

  round () {
    const { resource } = this
    const collected = this.progressAtStart + this.have(resource.drops) - this.itemsAtStart
    // read afresh each round: the same command said again may change the count (src/tasks/taskManager.js)
    const enough = collected >= (this.task.params.count ?? resource.defaultCount)
    return { collected, enough, active: resource, wanted: resource, extras: null }
  }
}

// Shares of an ore group (params.each — "obsługuj hutę": 8 coal, 16 iron, and the other ores on
// the way): a kind that has its share is left alone, or coal, which is everywhere, would fill the
// count; it is done when every share is. Kinds without a share are mined as they come, nearest
// first ("niech kopie to, co jest najbliżej"), except those in params.aside — the least wanted
// (copper) — which are mined only right beside it. So is a kind once it has its share: more coal
// within reach is still worth taking ("to ma brać", Nov 22), just not a detour.
// params.enough ({ blocks, full, anyFull }, src/items/smelter.js): the trip also ends with some shares
// open, once `blocks` ore blocks of any kind are dug (task.oreBlocks, over the whole task), every
// share in `full` is done and one in `anyFull` is.
// Each share goes on from what the task got of it before (task.shares): a task that starts again —
// after a fight, or an escape's replan — counted from zero what it already carried, and on Dec 5
// "węgiel 8 z 8, żelazo 1 z 16" became "węgiel 0 z 8, żelazo 0 z 16". A share counts only what comes
// in, round by round: coal made into torches on the way is still dug coal — counted as carried less
// what it had, it showed "węgiel -2 z 8".
// params.first (src/items/smelter.js: ['coal']): shares dug before anything else, and before going
// down to params.deep (round()'s `deep` is false meanwhile) — the other kinds only right beside the
// bot. Coal lies above y 0: a trip that went straight down to the diamonds' level found none there and
// went on looking for it at y -56 with its iron and gold long dug (Dec 5). When there is none to find
// up there, Collect sets task.firstPassed and the trip goes on with the rest.
class ShareGoal {
  constructor (bot, task, resource) {
    this.bot = bot
    this.task = task
    this.resource = resource
    this.progressAtStart = task.progress ?? 0
    this.before = new Map((task.shares ?? []).map(({ key, got }) => [key, got]))
    const { each, aside = [] } = task.params
    const parts = Object.entries(resource.parts)
    this.shares = null // counted from the first round: after the walk to the mine and the torches
    this.free = parts.filter(([key]) => !(key in each) && !aside.includes(key)).map(([, part]) => part)
    this.asideParts = parts.filter(([key]) => aside.includes(key)).map(([, part]) => part)
  }

  have (names) {
    return countItems(this.bot.inventory.items(), names)
  }

  // What came in of the share since the last round (never what went out) is added to it.
  count (share) {
    const now = this.have(share.part.drops)
    if (now > share.carried) share.got += now - share.carried
    share.carried = now
  }

  done (share) {
    return share.got >= share.count
  }

  round () {
    const { bot, task, resource } = this
    const { each } = task.params
    this.shares ??= Object.entries(each).map(([key, count]) => ({
      key, count, part: resource.parts[key], carried: this.have(resource.parts[key].drops), got: this.before.get(key) ?? 0
    }))
    for (const share of this.shares) this.count(share)
    const open = this.shares.filter(share => !this.done(share))
    const closed = this.shares.filter(share => this.done(share))
    const { first = [] } = task.params
    const before = task.firstPassed ? [] : open.filter(share => first.includes(share.key))
    // what it got before is in the shares already, so not task.progress again
    const collected = this.shares.reduce((sum, share) => sum + Math.min(share.got, share.count), 0)
    // "co robisz?" names each share: "węgiel 8 z 8, żelazo 0 z 16" (src/tasks/status.js)
    task.shares = this.shares.map(share => ({ key: share.key, got: Math.min(share.got, share.count), count: share.count }))
    const enough = open.length === 0 || this.enoughDug()
    if (enough && open.length > 0 && !task.enoughLogged) {
      task.enoughLogged = true
      console.log(`Collect: ${task.oreBlocks} ore blocks dug, coming back with ` +
        task.shares.map(share => `${share.key} ${share.got}/${share.count}`).join(', '))
    }
    const active = without(bot.registry, resource, closed.flatMap(share => share.part.blockIds))
    if (before.length > 0 && !enough) {
      const rest = [...open.filter(share => !before.includes(share)).map(share => share.part), ...this.free]
      return {
        collected,
        enough,
        active,
        wanted: kindsOf(bot.registry, resource, before.map(share => share.part)),
        extras: kindsOf(bot.registry, resource, [...rest, ...this.asideParts, ...closed.map(share => share.part)]),
        deep: false
      }
    }
    return {
      collected,
      enough,
      active,
      wanted: kindsOf(bot.registry, resource, [...open.map(share => share.part), ...this.free]),
      extras: kindsOf(bot.registry, resource, [...this.asideParts, ...closed.map(share => share.part)]),
      deep: true
    }
  }

  enoughDug () {
    const { enough } = this.task.params
    if (!enough || (this.task.oreBlocks ?? 0) < enough.blocks) return false
    const shareDone = key => {
      const share = this.shares.find(share => share.key === key)
      return Boolean(share) && this.done(share)
    }
    return enough.full.every(shareDone) && enough.anyFull.some(shareDone)
  }
}

// The group narrowed to these kinds (resolveResource results), searched as deep as they lie.
function kindsOf (registry, resource, parts) {
  const blockIds = parts.flatMap(part => part.blockIds)
  return { ...resource, blockIds, richY: richYOf(blockIds.map(id => registry.blocks[id])) }
}

// The group without these blocks (the kinds whose share is done), searched as deep as what is left lies.
function without (registry, resource, done) {
  if (done.length === 0) return resource
  const blockIds = resource.blockIds.filter(id => !done.includes(id))
  return { ...resource, blockIds, richY: richYOf(blockIds.map(id => registry.blocks[id])) }
}

module.exports = { collectGoal }
