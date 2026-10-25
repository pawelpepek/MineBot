const { isGear } = require('./equipment')
const { isEdible } = require('./world')
const { isTool } = require('./itemCategories')

// What the bot keeps when it gives everything away: armor, shield and weapons (src/equipment.js),
// food it would eat itself, and the tools it works with (without a pickaxe it can't mine for the player any more).

function isKept (item, registry) {
  return isGear(item.name) || isEdible(item.name, registry) || isTool(item.name)
}

function itemsToGive (items, registry) {
  return items.filter(item => !isKept(item, registry))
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

// Polish noun after a number: 1 rodzaj, 2–4 rodzaje (but 12–14 rodzajów), 5+ rodzajów.
function polishPlural (count, [one, few, many]) {
  if (count === 1) return one
  const lastDigit = count % 10
  const lastTwo = count % 100
  return lastDigit >= 2 && lastDigit <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many
}

module.exports = { isKept, itemsToGive, summarize, polishPlural }
