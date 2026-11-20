const { inputsFor, smeltsPerUnit } = require('./smelting')
const { RESOURCES, parseResource } = require('./resources')

// The metal smelter the player builds (doc/command-tree.md#metal-smelter): a chest over each blast
// furnace for one kind of ore, a hopper from it into the furnace's top, one chest of coal feeding all
// the furnaces' sides through hoppers, and hoppers under the furnaces carrying the ingots to a chest.
// The bot only fills the chests ("obsługuj hutę") and never opens a furnace, so the experience of
// smelting stays in the furnaces for the player. Each chest is shown once ("to skrzynia na żelazo")
// and kept in places as smelter_<slot>.
const SLOTS = {
  iron: { label: 'żelazo', inputs: inputsFor({ metal: 'iron' }) },
  copper: { label: 'miedź', inputs: inputsFor({ metal: 'copper' }) },
  gold: { label: 'złoto', inputs: inputsFor({ metal: 'gold' }) },
  fuel: { label: 'węgiel', inputs: ['coal', 'charcoal'] }
}
const ORE_SLOTS = ['iron', 'copper', 'gold']
const ITEMS_PER_COAL = 8

const placeKey = slot => `smelter_${slot}`

// Which smelter chest a command names: "skrzynia na żelazo", "na rudę złota", "na węgiel", "na
// paliwo". → a key of SLOTS or null.
function smelterSlot (normalized) {
  // before the resources: "węgiel drzewny" is their wood
  if (/\b(paliw\w*|opal\w*)\b/.test(normalized) || RESOURCES.coal.words.test(normalized)) return 'fuel'
  const { resource } = parseResource(normalized)
  return ORE_SLOTS.includes(resource) ? resource : null
}

// The smelter chests shown so far: { slot: { position, dimension } }.
function smelterChests (places) {
  const chests = {}
  for (const slot of Object.keys(SLOTS)) {
    const place = places?.get(placeKey(slot))
    if (place) chests[slot] = place
  }
  return chests
}

// How many of `items` ([{ name, count }]) are among `names`.
function countOf (items, names) {
  return items.filter(item => names.includes(item.name)).reduce((sum, item) => sum + item.count, 0)
}

// Coal still to put in for `ores` waiting in the ore chests, with `fuel` ([{ name, count }]) already
// in the coal chest. Whatever is in the hoppers and furnaces is not counted: a little too much coal
// waits for the next ores, it isn't lost.
function coalNeeded (ores, fuel) {
  const smelts = fuel.reduce((sum, { name, count }) => sum + smeltsPerUnit(name) * count, 0)
  return Math.max(0, Math.ceil((ores - smelts) / ITEMS_PER_COAL))
}

module.exports = { SLOTS, ORE_SLOTS, ITEMS_PER_COAL, placeKey, smelterSlot, smelterChests, countOf, coalNeeded }
