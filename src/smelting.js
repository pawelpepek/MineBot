// What a furnace turns into what, and what burns in it. minecraft-data has crafting recipes only.
// Everyday smelting: ores and raw metals into ingots, food, glass, stone, charcoal.
const SMELTS = {
  raw_iron: 'iron_ingot',
  iron_ore: 'iron_ingot',
  deepslate_iron_ore: 'iron_ingot',
  raw_gold: 'gold_ingot',
  gold_ore: 'gold_ingot',
  deepslate_gold_ore: 'gold_ingot',
  raw_copper: 'copper_ingot',
  copper_ore: 'copper_ingot',
  deepslate_copper_ore: 'copper_ingot',
  beef: 'cooked_beef',
  porkchop: 'cooked_porkchop',
  chicken: 'cooked_chicken',
  mutton: 'cooked_mutton',
  rabbit: 'cooked_rabbit',
  cod: 'cooked_cod',
  salmon: 'cooked_salmon',
  potato: 'baked_potato',
  kelp: 'dried_kelp',
  sand: 'glass',
  red_sand: 'glass',
  cobblestone: 'stone',
  clay_ball: 'brick',
  netherrack: 'nether_brick'
}
for (const wood of ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak']) {
  SMELTS[`${wood}_log`] = 'charcoal' // no coal for torches: charcoal from a log does the same
}

const METALS = { iron: 'iron', gold: 'gold', copper: 'copper' }
const FOOD = ['beef', 'porkchop', 'chicken', 'mutton', 'rabbit', 'cod', 'salmon', 'potato']

// Items smelted per unit of fuel. Never anything valuable: no coal blocks, no blaze rods.
const FUELS = [['coal', 8], ['charcoal', 8], ['planks', 1.5], ['log', 1.5], ['stick', 0.5]]

// Fuel it would not put in itself but may find in a furnace.
const BURNS = { coal_block: 80, blaze_rod: 12, lava_bucket: 100, dried_kelp_block: 20 }

const SECONDS_PER_ITEM = 10

// What to put in, as item names, for what a command asks: a metal (its raw item and ore blocks),
// food, logs for charcoal, or anything SMELTS knows by name (inputs or outputs).
function inputsFor ({ metal = null, food = false, charcoal = false, names = [] }) {
  if (metal) return Object.keys(SMELTS).filter(input => SMELTS[input] === `${METALS[metal]}_ingot`)
  if (food) return FOOD
  if (charcoal) return Object.keys(SMELTS).filter(input => SMELTS[input] === 'charcoal')
  return Object.keys(SMELTS).filter(input => names.includes(input) || names.includes(SMELTS[input]))
}

// The fuel to burn for `count` items, from the inventory (Map name → count), leaving the inputs
// alone (logs smelted into charcoal don't also burn): { name, count } or null when nothing will do.
function chooseFuel (inventory, count, inputs) {
  for (const [kind, perUnit] of FUELS) {
    for (const [name, have] of inventory) {
      if (inputs.includes(name) || !(name === kind || name.endsWith(`_${kind}`))) continue
      if (name.startsWith('stripped_')) continue
      const needed = Math.ceil(count / perUnit)
      if (have >= needed) return { name, count: needed }
    }
  }
  return null
}

// Items one unit of this fuel smelts; 0 for what doesn't burn.
function smeltsPerUnit (name) {
  if (BURNS[name]) return BURNS[name]
  return FUELS.find(([kind]) => name === kind || name.endsWith(`_${kind}`))?.[1] ?? 0
}

module.exports = { SMELTS, METALS, FOOD, SECONDS_PER_ITEM, inputsFor, chooseFuel, smeltsPerUnit }
