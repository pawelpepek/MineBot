const { resolveResource } = require('../world/resources')
const { countItems } = require('../items/inventory')

// Done conditions of plan steps (doc/agent.md: code decides "done", not a model). A condition is
// null — done once the step's task has run — or { anyOf: [entry, …] }, true when any entry holds.
// An entry is { allOf: [entry, …] } / { anyOf: [entry, …] } again, or counts items the bot carries or wears:
//   { items: ['iron_pickaxe', …], count }  any of these items together
//   { resource: 'iron', count }            a resource as the player means it (src/world/resources.js):
//                                          raw iron, the ore and ingots are all "żelazo"
//   { suffix: '_planks', count }           every item whose name ends so (any wood's planks)

// items: [{ name, count }] — the inventory and the armor slots.
function countOf (entry, items, registry) {
  const names = entry.resource ? resourceNames(entry.resource, registry) : null
  const matches = name => entry.items?.includes(name) || (entry.suffix && name.endsWith(entry.suffix)) || names?.has(name)
  return countItems(items, matches)
}

function holds (condition, items, registry) {
  if (!condition) return false
  const test = entry => entry.anyOf ? entry.anyOf.some(test) : entry.allOf ? entry.allOf.every(test) : countOf(entry, items, registry) >= (entry.count ?? 1)
  return test(condition)
}

// What a resource counts as in the inventory: what mining it drops, the blocks themselves, ingots.
function resourceNames (key, registry) {
  const resource = resolveResource(registry, key)
  return new Set([...resource.drops, ...resource.blockIds.map(id => registry.blocks[id].name), `${key}_ingot`])
}

module.exports = { holds, countOf, resourceNames }
