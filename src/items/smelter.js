const { inputsFor, smeltsPerUnit } = require('./smelting')
const { RESOURCES, parseResource } = require('../world/resources')

// The metal smelter the player builds (doc/command-tree.md#metal-smelter): a chest over each blast
// furnace for one kind of ore, a hopper from it into the furnace's top, one chest of coal feeding all
// the furnaces' sides through hoppers, and hoppers under the furnaces carrying the ingots to a chest.
// Beside them, a chest for the ores no furnace takes (diamonds, redstone, lapis, emeralds).
// The bot only fills the chests ("obsługuj hutę") and never opens a furnace, so the experience of
// smelting stays in the furnaces for the player. Each chest is shown once ("to skrzynia na żelazo")
// and kept in places as smelter_<slot>.
const OTHER_ORES = ['diamond', 'redstone', 'lapis', 'emerald'] // resource keys, dug on the way
const SLOTS = {
  iron: { label: 'żelazo', inputs: inputsFor({ metal: 'iron' }) },
  copper: { label: 'miedź', inputs: inputsFor({ metal: 'copper' }) },
  gold: { label: 'złoto', inputs: inputsFor({ metal: 'gold' }) },
  fuel: { label: 'węgiel', inputs: ['coal', 'charcoal'] },
  other: { label: 'inne rudy', inputs: ['diamond', 'redstone', 'lapis_lazuli', 'emerald'] }
}
const ORE_SLOTS = ['iron', 'copper', 'gold']
const ITEMS_PER_COAL = 8

const placeKey = slot => `smelter_${slot}`

// Which smelter chest a command names: "skrzynia na żelazo", "na rudę złota", "na węgiel", "na
// paliwo", "na inne rudy". → a key of SLOTS or null.
function smelterSlot (normalized) {
  if (/\b(inn\w*|pozostal\w*|reszt\w*|cenn\w*)\b.*\brud\w*\b/.test(normalized)) return 'other'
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

// Coal still to put in for `ores` waiting in the ore chests, with `fuel` ([{ name, count }]) already
// in the coal chest. Whatever is in the hoppers and furnaces is not counted: a little too much coal
// waits for the next ores, it isn't lost.
function coalNeeded (ores, fuel) {
  const smelts = fuel.reduce((sum, { name, count }) => sum + smeltsPerUnit(name) * count, 0)
  return Math.max(0, Math.ceil((ores - smelts) / ITEMS_PER_COAL))
}

const TRIP_ORE = 16 // dug for an empty ore chest
const TRIP_SHARES = { iron: TRIP_ORE, gold: 8, copper: TRIP_ORE } // what a trip brings at least, of each
const TRIP_COAL = 16 // the least coal worth a trip to the mine; what the ores don't burn waits in the coal chest
const DEEP_Y = -54 // diamonds lie thickest below -50; gold, at -16, is there too

// What to dig when the smelter is short, after the bot filled it with what it had (Nov 22: "Nie mam
// rud ani węgla dla huty" — the player wanted it to get them itself). Ores for each empty ore chest —
// also when it put others in: with copper put in, the iron and gold chests stayed empty and the bot
// stood by them (Nov 22) — and the coal the waiting ores and those need beyond what is in the coal
// chest. oreSlots: the ore chests there are; waiting: slot → ores in its chest; fuel: what is in the
// coal chest, null without one.
// One trip for all of it, and the other ores it passes are dug too ("niech szuka wszystkich rud przy
// okazji"): the COLLECT params of an ore group with a share for each kind that is short (Collect's
// params.each), or null when nothing is short.
// The maintainer's priorities (Nov 22): down to the level of diamonds and gold (params.deep), the
// nearest ore first, copper least of all — it is dug only right beside the bot (params.aside), and
// gets a share of its own only when nothing else is short. A trip for ore lasts until it has at least
// 16 iron and 8 gold ("ma tak długo kopać wszystkie rudy, aż ma przynajmniej 8 złota i 16 żelaza"),
// whichever chest was empty. Coal first, up where it lies, then down (params.first, Dec 5: deep down
// there is none, and the trip kept looking for it there). It makes no torches on the way (torches: false), only puts down those it
// carries: the coal it digs is for the smelter (Dec 5: "niech nie robi tych pochodni… niech zbiera
// węgiel" — torches ate the coal share, and the trip went on digging coal 100 blocks down). But not to the last piece (Dec 4: plenty of ore dug, 4 gold short, it
// kept looking): with the coal and one metal's share done, it comes back once it has dug as many ore
// blocks of any kind as the shares add up to (params.enough — blocks, not items: a lapis ore drops
// several). The gold still short is dug on a later trip.
function tripFor ({ oreSlots, waiting, fuel }) {
  const each = {}
  const empty = oreSlots.filter(slot => !waiting[slot])
  const ores = empty.some(slot => slot !== 'copper') ? oreSlots.filter(slot => slot !== 'copper') : empty
  const ore = Object.values(waiting).reduce((sum, count) => sum + count, 0) + ores.reduce((sum, slot) => sum + TRIP_SHARES[slot], 0)
  const coal = fuel ? coalNeeded(ore, fuel) : 0
  if (coal > 0) each.coal = Math.max(coal, TRIP_COAL)
  for (const slot of ores) each[slot] = TRIP_SHARES[slot]
  const kinds = Object.keys(each)
  if (kinds.length === 0) return null
  const aside = kinds.includes('copper') ? [] : ['copper']
  const count = Object.values(each).reduce((sum, count) => sum + count, 0)
  return {
    ores: [...kinds, ...OTHER_ORES, ...aside],
    each,
    aside,
    ...(ores.some(slot => slot !== 'copper') ? { deep: DEEP_Y, ...(each.coal ? { first: ['coal'] } : {}) } : {}),
    count,
    ...(ores.length > 1 ? { enough: { blocks: count, full: each.coal ? ['coal'] : [], anyFull: ores } } : {}),
    label: 'rud dla huty',
    torches: false
  }
}

module.exports = { SLOTS, ORE_SLOTS, OTHER_ORES, ITEMS_PER_COAL, TRIP_ORE, placeKey, smelterSlot, smelterChests, coalNeeded, tripFor }
