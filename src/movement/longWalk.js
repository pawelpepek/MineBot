const { goals } = require('mineflayer-pathfinder')
const { sleep } = require('../delay')

const PLAN_MS = 60000 // the whole way, found standing still (Nov 20: 25 s in game for 16k nodes)
const SLICE_PAUSE_MS = 50 // one slice of the search a tick: the bot's other work runs in between
const LEG_NODES = 8 // the way is walked in legs this many path nodes long: each found at once
const LEG_ATTEMPTS = 2
const CLIMB_FROM = 16 // a goal this much higher than the bot: it climbs to that height first (climbFirst)
const CLIMB_LEG = 16 // blocks up per climbing leg, each found whole before it is walked
// What every block up is worth to the climbing search (GoalAbove). A step up through deepslate with
// an iron pickaxe costs ~21 (two blocks dug at digCost 2, src/movement/movements.js) against 1 for
// the distance, so a search that weighs height by the distance alone spreads sideways through the
// rock: 88 blocks up took over 200 000 nodes and never ended (60 s) — on Dec 5 the bot stood at y -25
// in its mine saying "Nie mogę do ciebie dojść." Weighed more than a step costs, the search heads
// straight up (88 nodes). Cheap ways up — stairs, a cave — still come first: a sideways step costs 1.
const CLIMB_PULL = 30

// A long or winding walk the way a player would do it: find the whole way first, then walk it.
// Pathfinder searches and walks at once: it walks the best path found so far, and if the bot gets
// no closer to that path's next node for 3.5 s it calls it stuck and starts the search over. A way
// that takes longer to find than that never gets found. On Nov 20, 29 blocks under a Nether portal
// with a lava lake between, the best path so far led nowhere, the search restarted every few
// seconds (path resets: stuck) and the bot stood there for minutes; searched without walking, the way
// up took 25 s in game and the bot walked it. → true at the goal, false when there is no way, it was stopped, or a leg failed.
// onPlanned: called once the way is found, before the first step.
async function walkFar (bot, goal, { stopped = () => false, onPlanned = () => {}, label = 'walkFar' } = {}) {
  const path = await planPath(bot, goal, { stopped, label })
  if (!path || stopped()) return false
  onPlanned(path)
  const legs = []
  for (let i = LEG_NODES - 1; i < path.length - 1; i += LEG_NODES) legs.push(path[i])
  for (const node of legs) {
    if (!await walkLeg(bot, new goals.GoalBlock(node.x, node.y, node.z), stopped, label)) return false
  }
  return walkLeg(bot, goal, stopped, label)
}

// The whole way to `goal` with the movements in use, without taking a step: the path's nodes, or
// null when there is none, it took longer than PLAN_MS, or it was stopped.
async function planPath (bot, goal, { stopped = () => false, label = 'walkFar' } = {}) {
  const search = bot.pathfinder.getPathFromTo(bot.pathfinder.movements, bot.entity.position, goal, { timeout: PLAN_MS })
  for (const { result } of search) {
    if (stopped()) return null
    if (result.status === 'success') {
      console.log(`${label}: way found in ${Math.round(result.time)} ms (${result.visitedNodes} nodes), ${result.path.length} steps`)
      return result.path
    }
    if (result.status !== 'partial') {
      console.log(`${label}: no way (${result.status} after ${Math.round(result.time)} ms, ${result.visitedNodes} nodes)`)
      return null
    }
    await sleep(SLICE_PAUSE_MS)
  }
  return null
}

// Before a walk to a spot far above (the owner on the surface, the bot down in its mine): climbs to
// its height first, in legs of CLIMB_LEG blocks up, wherever the rock lets it — the whole way, up and
// across at once, is too much to find. → true when the rest of the way can be walked (no climb
// needed, or it got up there), false when a leg has no way or it was stopped.
async function climbFirst (bot, y, { stopped = () => false, label = 'walkFar' } = {}) {
  if (!needsClimb(bot, y)) return !stopped()
  const target = Math.floor(y)
  console.log(`${label}: climbing from y ${Math.floor(bot.entity.position.y)} to y ${target} first`)
  while (!stopped() && Math.floor(bot.entity.position.y) < target) {
    const from = Math.floor(bot.entity.position.y)
    const legY = Math.min(target, from + CLIMB_LEG)
    if (!await walkFar(bot, new GoalAbove(legY), { stopped, label: `${label} up to y ${legY}` })) return false
    if (Math.floor(bot.entity.position.y) <= from) return false // the leg ended no higher: no way up from here
  }
  return !stopped()
}

function needsClimb (bot, y) {
  return y - bot.entity.position.y > CLIMB_FROM
}

// Anywhere at height y or above, searched for as if each block up cost CLIMB_PULL.
class GoalAbove {
  constructor (y) {
    this.y = y
  }

  heuristic (node) { return CLIMB_PULL * Math.max(0, this.y - node.y) }
  isEnd (node) { return node.y >= this.y }
  hasChanged () { return false }
  isValid () { return true }
}

async function walkLeg (bot, goal, stopped, label) {
  for (let attempt = 0; attempt < LEG_ATTEMPTS && !stopped(); attempt++) {
    try {
      await bot.pathfinder.goto(goal)
      return !stopped()
    } catch (err) {
      if (!stopped()) console.log(`${label}: leg to ${goal.x} ${goal.y} ${goal.z}: ${err.message}`)
    }
  }
  return false
}

module.exports = { walkFar, planPath, climbFirst, needsClimb, GoalAbove, LEG_NODES, CLIMB_FROM, CLIMB_LEG, CLIMB_PULL }
