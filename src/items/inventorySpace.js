const { armorRank, armorSlotOf, weaponRank, wornItems, serialized } = require('./equipment')
const { isEdible, ownerEntity } = require('../world/world')
const { summarize } = require('./inventory')
const { tellItems } = require('../chat')
const { isJunk, isCommonBlock } = require('./itemCategories')

// When the inventory is nearly full, the bot drops what's worth least, in this order:
//  1. junk — things nobody keeps on purpose,
//  2. common blocks — keeping one stack of dirt, cobblestone (or cobbled deepslate, netherrack) to pillar and bridge with,
//  3. gear outclassed by what it wears or holds, worst first.
// Never: what it wears, its best weapon and best tool of each kind, food it eats, anything else
// (logs, ores, ingots, diamonds…), or what it is collecting right now. If that isn't enough it
// says so instead of dropping more.
// Nor does it drop something worth more to make room for something worth less: room for stone
// may cost junk, but not blocks or gear (`forTier`, the tier of what needs the room).

const MIN_FREE_SLOTS = 2 // at or below this, make space…
const TARGET_FREE_SLOTS = 4 // …until this many are free
const SCAFFOLD = ['dirt', 'cobblestone', 'cobbled_deepslate', 'netherrack'] // what pathfinder bridges and pillars with (src/movement/movements.js)
const SCAFFOLD_RESERVE = 64
const TOSS_PITCH = 0.3 // radians up: tossed stacks land a few blocks off, not at its feet

// Worth tiers: what may be dropped to make room for an item of a higher tier.
const TIER = { junk: 1, common: 2, gear: 3, valuable: 4 }
function tierOf (name) {
  if (isJunk(name)) return TIER.junk
  if (isCommonBlock(name)) return TIER.common
  return TIER.valuable
}

// Tools of one kind compared by material.
const TOOL_KIND = /_(pickaxe|shovel|hoe|axe)$/
const TOOL_MATERIAL = { wooden: 1, golden: 1, stone: 2, copper: 2, iron: 3, diamond: 4, netherite: 5 }
const toolRank = name => TOOL_MATERIAL[name.split('_')[0]] ?? 0

// Stacks to drop, in order, to get back to TARGET_FREE_SLOTS. Pure, for testing.
//   items: inventory stacks; worn: { head, torso, legs, feet, 'off-hand', hand }; free: empty slots;
//   keep: item names never to drop (what is being collected);
//   forTier: tier of what needs the room — only lower tiers are dropped (default: anything droppable).
function dropPlan (items, { worn, free, keep = new Set(), registry, forTier = TIER.valuable }) {
  if (free > MIN_FREE_SLOTS) return []
  const droppable = items.filter(item => !keep.has(item.name) && !isEdible(item.name, registry))

  const junk = droppable.filter(item => isJunk(item.name))

  // keep the biggest dirt/cobblestone stacks up to SCAFFOLD_RESERVE, the rest is common
  const scaffold = droppable.filter(item => SCAFFOLD.includes(item.name)).sort((a, b) => b.count - a.count)
  const reserved = new Set()
  let reserve = SCAFFOLD_RESERVE
  for (const stack of scaffold) {
    if (reserve <= 0) break
    reserved.add(stack)
    reserve -= stack.count
  }
  const common = droppable
    .filter(item => isCommonBlock(item.name) && !reserved.has(item))
    .sort((a, b) => a.count - b.count) // smallest stacks first: same slot freed, less lost

  const outclassed = droppable
    .map(item => ({ item, rank: outclassedRank(item, items, worn) }))
    .filter(entry => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank)
    .map(entry => entry.item)

  const needed = TARGET_FREE_SLOTS - free
  const byTier = [[TIER.junk, junk], [TIER.common, common], [TIER.gear, outclassed]]
  return byTier.filter(([tier]) => tier < forTier).flatMap(([, stacks]) => stacks).slice(0, needed)
}

// The item's rank if something it carries or wears makes it useless, else null.
function outclassedRank (item, items, worn) {
  const slot = armorSlotOf(item.name)
  if (slot) {
    const wearing = worn[slot]
    return wearing && armorRank(wearing) >= armorRank(item) ? armorRank(item) : null
  }
  if (item.name === 'shield') {
    // one shield is enough: the one in the off-hand, else the first one carried
    const kept = worn['off-hand']?.name === 'shield' ? worn['off-hand'] : items.find(i => i.name === 'shield')
    return kept === item ? null : 0
  }
  const kind = item.name.match(TOOL_KIND)?.[1]
  if (kind) { // axes count as tools here: they're what it chops wood with
    const better = items.some(other => other !== item && other.name.endsWith(`_${kind}`) && toolRank(other.name) > toolRank(item.name))
    return better ? toolRank(item.name) : null
  }
  if (weaponRank(item) > 0) {
    const all = [...items, worn.hand].filter(Boolean)
    const better = all.some(other => other !== item && weaponRank(other) > weaponRank(item))
    return better ? weaponRank(item) : null
  }
  return null
}

// Drops stacks per dropPlan, facing away from the owner so they don't land at the player's feet,
// and lists them, coloured, to the owner ("Wyrzucam: 12× Gravel, Poppy"). Resolves to the stacks dropped.
function makeSpace (bot, { owner, keep = new Set(), forTier } = {}) {
  return serialized(bot, async () => {
    const worn = { ...wornItems(bot), hand: bot.heldItem ?? null }
    const free = bot.inventory.emptySlotCount()
    const plan = dropPlan(bot.inventory.items(), { worn, free, keep, forTier, registry: bot.registry })
    if (plan.length === 0) return []
    await faceAwayFrom(bot, ownerEntity(bot, owner))
    const dropped = plan.map(item => ({ name: item.name, displayName: item.displayName, count: item.count }))
    for (const item of plan) await bot.tossStack(item)
    tellItems(bot, owner, 'Wyrzucam: ', summarize(dropped))
    return dropped
  })
}

// A tossed stack flies where the bot looks. It looked straight at what is away from the owner, so
// with the owner far above — on the surface, the bot down in its mine — it looked at its own feet,
// and so it does while digging stairs down: the stacks landed there and were picked up again 2 s
// later. On Dec 5, 100 blocks down, it dropped "junk" every 20 s for 7 minutes. So it looks a little
// up, the stacks fly a few blocks, and away from the owner (sideways only) when they are around.
async function faceAwayFrom (bot, entity) {
  let yaw = bot.entity.yaw ?? 0
  if (entity) {
    const dx = bot.entity.position.x - entity.position.x
    const dz = bot.entity.position.z - entity.position.z
    if (dx !== 0 || dz !== 0) yaw = Math.atan2(-dx, -dz) // mineflayer's yaw for looking along (dx, dz)
  }
  await bot.look(yaw, TOSS_PITCH, true)
}

module.exports = { dropPlan, makeSpace, tierOf, TIER, MIN_FREE_SLOTS, isJunk }
