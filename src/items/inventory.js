const { isGear } = require('./equipment')
const { isEdible } = require('../world/world')
const { isTool } = require('./itemCategories')

// What the bot keeps when it gives everything away: armor, shield and weapons (src/items/equipment.js),
// food it would eat itself (up to KEPT_FOOD: the rest goes too, surplusFood), and the tools it works
// with (without a pickaxe it can't mine for the player any more).

const KEPT_FOOD = 16

function isKept (item, registry) {
  return isGear(item.name) || isEdible(item.name, registry) || isTool(item.name)
}

function itemsToGive (items, registry) {
  return items.filter(item => !isKept(item, registry))
}

// "Daj mi wszystko": the food beyond the 16 it keeps, all kinds together; it keeps the most filling.
// → [{ name, count }] to hand over.
function surplusFood (items, registry) {
  const points = name => registry.foodsByName[name]?.foodPoints ?? 0
  const food = summarize(items.filter(item => isEdible(item.name, registry))).sort((a, b) => points(b.name) - points(a.name))
  let left = KEPT_FOOD
  const surplus = []
  for (const { name, count } of food) {
    const kept = Math.min(count, left)
    left -= kept
    if (count > kept) surplus.push({ name, count: count - kept })
  }
  return surplus
}

// Stacks merged by item, most first: [{ name, displayName, count }].
function summarize (items) {
  const byName = new Map()
  for (const item of items) {
    const entry = byName.get(item.name) ?? { name: item.name, displayName: item.displayName ?? item.name, count: 0 }
    entry.count += item.count
    byName.set(item.name, entry)
  }
  return [...byName.values()].sort((a, b) => b.count - a.count || a.displayName.localeCompare(b.displayName))
}

// How many of `items` ([{ name, count }]) match: a Set or an array of names, or a test of the name.
function countItems (items, match) {
  const test = typeof match === 'function' ? match : Array.isArray(match) ? name => match.includes(name) : name => match.has(name)
  return items.reduce((sum, item) => test(item.name) ? sum + item.count : sum, 0)
}

// Polish noun after a number: 1 rodzaj, 2–4 rodzaje (but 12–14 rodzajów), 5+ rodzajów.
function polishPlural (count, [one, few, many]) {
  if (count === 1) return one
  const lastDigit = count % 10
  const lastTwo = count % 100
  return lastDigit >= 2 && lastDigit <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many
}

module.exports = { itemsToGive, surplusFood, summarize, countItems, polishPlural }
