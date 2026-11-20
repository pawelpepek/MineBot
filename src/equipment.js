// Choosing and putting on the bot's best armor, weapon and shield.

// Armor slots → item name suffix. turtle_helmet ends in _helmet too.
const ARMOR = { head: '_helmet', torso: '_chestplate', legs: '_leggings', feet: '_boots' }

// Higher is better. Armor by protection, weapons by damage; swords before axes (faster swings
// suit mineflayer-pvp's timing), axes before nothing.
const MATERIAL_RANK = { leather: 1, golden: 2, copper: 3, chainmail: 4, turtle: 5, iron: 5, diamond: 6, netherite: 7 }
const WEAPON_RANK = Object.fromEntries([
  ['wooden_sword', 1], ['golden_sword', 1], ['stone_sword', 2], ['copper_sword', 2],
  ['iron_sword', 3], ['diamond_sword', 4], ['netherite_sword', 5],
  ['wooden_axe', 0.5], ['golden_axe', 0.5], ['stone_axe', 1.5], ['copper_axe', 1.5],
  ['iron_axe', 2.5], ['diamond_axe', 3.5], ['netherite_axe', 4.5]
])

// Armor points per piece (vanilla): head, torso, legs, feet. A full set of leather is 7, iron 15.
const ARMOR_POINTS = {
  leather: [1, 3, 2, 1],
  golden: [2, 5, 3, 1],
  copper: [2, 4, 3, 1],
  chainmail: [2, 5, 4, 1],
  turtle: [2, 0, 0, 0],
  iron: [2, 6, 5, 2],
  diamond: [3, 8, 6, 3],
  netherite: [3, 8, 6, 3]
}

function armorSlotOf (name) {
  return Object.keys(ARMOR).find(slot => name.endsWith(ARMOR[slot])) ?? null
}

function armorRank (item) {
  if (!item || !armorSlotOf(item.name)) return 0
  return MATERIAL_RANK[item.name.split('_')[0]] ?? 0
}

function weaponRank (item) {
  return item ? WEAPON_RANK[item.name] ?? 0 : 0
}

function best (items, rank) {
  return items.reduce((top, item) => (rank(item) > rank(top) ? item : top), null)
}

// What would improve the bot's gear: [{ item, destination }]. Pure, for testing:
// `worn` maps each armor slot and 'off-hand' to the item in it (or null).
function upgrades (items, worn) {
  const plan = []
  for (const slot of Object.keys(ARMOR)) {
    const candidate = best(items.filter(item => armorSlotOf(item.name) === slot), armorRank)
    if (candidate && armorRank(candidate) > armorRank(worn[slot])) plan.push({ item: candidate, destination: slot })
  }
  const shield = items.find(item => item.name === 'shield')
  if (shield && !worn['off-hand']) plan.push({ item: shield, destination: 'off-hand' })
  return plan
}

// Armor points of what the bot wears; `worn` as in upgrades().
function armorPoints (worn) {
  let points = 0
  for (const [index, slot] of Object.keys(ARMOR).entries()) {
    const piece = worn[slot]
    if (armorSlotOf(piece?.name ?? '') === slot) points += ARMOR_POINTS[piece.name.split('_')[0]]?.[index] ?? 0
  }
  return points
}

// What the bot fights with: its best sword or axe (name, or null) and the armor points it wears.
// Decides whether it starts fights on its own (src/tasks/selector.js).
function combatGear (bot) {
  return { weapon: best(bot.inventory.items(), weaponRank)?.name ?? null, armor: armorPoints(wornItems(bot)) }
}

// The shield it would block with: the one in the off-hand, else the first one carried, else null.
function shieldOf (bot) {
  const offHand = bot.inventory.slots[bot.getEquipmentDestSlot('off-hand')]
  if (offHand?.name === 'shield') return offHand
  return bot.inventory.items().find(item => item.name === 'shield') ?? null
}

function wornItems (bot) {
  const worn = {}
  for (const slot of [...Object.keys(ARMOR), 'off-hand']) worn[slot] = bot.inventory.slots[bot.getEquipmentDestSlot(slot)] ?? null
  return worn
}

// One equip at a time: overlapping inventory clicks confuse the server.
const queues = new WeakMap()
function serialized (bot, work) {
  const previous = queues.get(bot) ?? Promise.resolve()
  const next = previous.then(work, work)
  queues.set(bot, next.catch(() => {}))
  return next
}

// Puts on every armor piece and the shield that beat what the bot wears. Resolves to how many.
function equipBestArmor (bot) {
  return serialized(bot, async () => {
    const plan = upgrades(bot.inventory.items(), wornItems(bot))
    for (const { item, destination } of plan) await bot.equip(item, destination)
    return plan.length
  })
}

// Takes the best sword (or axe) into the hand, if it has one and isn't holding it already.
function equipBestWeapon (bot) {
  return serialized(bot, async () => {
    const weapon = best(bot.inventory.items(), weaponRank)
    if (!weapon || weaponRank(weapon) <= weaponRank(bot.heldItem)) return false
    await bot.equip(weapon, 'hand')
    return true
  })
}

function isGear (name) {
  return armorSlotOf(name) !== null || name === 'shield' || WEAPON_RANK[name] !== undefined
}

const WORN_SLOTS = [5, 6, 7, 8] // window slots of what it wears: head, chest, legs, feet
const OFF_HAND_SLOT = 45

module.exports = { equipBestArmor, equipBestWeapon, upgrades, armorRank, weaponRank, armorPoints, combatGear, shieldOf, armorSlotOf, isGear, wornItems, serialized, WORN_SLOTS, OFF_HAND_SLOT }
