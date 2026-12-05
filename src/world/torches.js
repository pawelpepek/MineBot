const { Vec3 } = require('vec3')
const { planCraft, inventoryCounts } = require('../items/recipes')
const { craftStep } = require('../behaviors/craft')

// Hostile mobs spawn only where block light is 0. A torch gives 14 and light fades one level a
// block, so a torch wherever the bot stands at 4 or less keeps a corridor lit about every 10 blocks.
const DARK = 4
const OUTDOORS = 8 // sky light this high: under the open sky, where a torch is no use against the night
const TORCHES_AT_ONCE = 4 // one coal and one stick
const SPOTS = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] // its own cell first, then beside it

// While it mines underground (Collect calls this between blocks): a torch where it is dark, made
// from coal or charcoal and a stick (or planks, or a log) when it has none — a 2×2 recipe, no
// table needed. Without torches or what they are made of it just goes on in the dark.
// craft false: only torches it carries (a trip for coal keeps its coal, src/items/smelter.js).
// → true when it put one down.
async function lightUp (bot, { craft = true } = {}) {
  if (!isDark(bot)) return false
  if (!torches(bot) && !(craft && await craftTorches(bot))) return false
  const spot = torchSpot(bot)
  if (!spot) return false
  await bot.equip(torches(bot), 'hand')
  await bot.placeBlock(bot.blockAt(spot.offset(0, -1, 0)), new Vec3(0, 1, 0))
  return true
}

function isDark (bot) {
  const feet = bot.blockAt(bot.entity.position.floored())
  return Boolean(feet) && feet.light <= DARK && feet.skyLight < OUTDOORS
}

function torches (bot) {
  return bot.inventory.items().find(item => item.name === 'torch') ?? null
}

function hasTorches (bot) {
  return Boolean(torches(bot))
}

// → true when it now has torches.
async function craftTorches (bot) {
  const plan = torchPlan(bot)
  if (plan.missing.length > 0 || plan.steps.some(step => step.table)) return false
  for (const step of plan.steps) await craftStep(bot, step, null)
  return hasTorches(bot)
}

// What torches still need: wood (for the stick) and/or coal (or charcoal).
function torchMaterialsMissing (bot) {
  const missing = torchPlan(bot).missing.map(m => m.name)
  return {
    wood: missing.some(name => name.endsWith('_log') || name.endsWith('_planks') || name === 'stick'),
    coal: missing.some(name => name === 'coal' || name === 'charcoal')
  }
}

function torchPlan (bot) {
  return planCraft(bot.registry, 'torch', TORCHES_AT_ONCE, inventoryCounts(bot.inventory.items()))
}

// Planks from one of its logs — fuel for smelting another log into charcoal. → true when it made some.
async function craftPlanks (bot) {
  const log = bot.inventory.items().find(item => item.name.endsWith('_log') && !item.name.startsWith('stripped_'))
  const planks = log && bot.registry.itemsByName[log.name.replace(/_log$/, '_planks')]
  if (!planks) return false
  const plan = planCraft(bot.registry, planks.name, 4, inventoryCounts(bot.inventory.items()))
  if (plan.missing.length > 0) return false
  for (const step of plan.steps) await craftStep(bot, step, null)
  return true
}

// Air on top of a solid block: where it stands, or right beside it.
function torchSpot (bot) {
  const feet = bot.entity.position.floored()
  for (const [dx, dz] of SPOTS) {
    const spot = feet.offset(dx, 0, dz)
    const cell = bot.blockAt(spot)
    const below = bot.blockAt(spot.offset(0, -1, 0))
    if (cell?.name.endsWith('air') && below?.boundingBox === 'block') return spot
  }
  return null
}

module.exports = { lightUp, hasTorches, craftTorches, craftPlanks, torchMaterialsMissing }
