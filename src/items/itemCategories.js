const { isGear } = require('./equipment')
const { isEdible } = require('../world/world')

// Kinds of items, shared by what the bot drops when it's out of room (src/items/inventorySpace.js),
// what it gives away (src/items/inventory.js) and how it colours its inventory in chat.

const JUNK = new Set([
  'cobweb', 'rotten_flesh', 'spider_eye', 'poisonous_potato', 'dead_bush', 'flint', 'bone',
  'short_grass', 'tall_grass', 'fern', 'large_fern', 'seagrass', 'kelp', 'pointed_dripstone',
  // flowers
  'dandelion', 'poppy', 'blue_orchid', 'allium', 'azure_bluet', 'oxeye_daisy', 'cornflower',
  'lily_of_the_valley', 'torchflower', 'wither_rose', 'sunflower', 'lilac', 'rose_bush', 'peony',
  'pink_petals', 'wildflowers', 'open_eyeblossom', 'closed_eyeblossom', 'pitcher_plant'
])
const isJunk = name => JUNK.has(name) || /_tulip$|_seeds$|_sapling$|^pitcher_pod$/.test(name)

const COMMON_BLOCKS = new Set([
  'dirt', 'coarse_dirt', 'rooted_dirt', 'gravel', 'sand', 'red_sand', 'cobblestone', 'cobbled_deepslate',
  'diorite', 'andesite', 'granite', 'tuff', 'calcite', 'netherrack', 'deepslate', 'stone', 'dripstone_block'
])
const isCommonBlock = name => COMMON_BLOCKS.has(name)

// Tools it works with (and keeps): without a pickaxe it can't mine for the player any more.
const TOOL = /_(pickaxe|shovel|hoe)$|^shears$/
const isTool = name => TOOL.test(name)

// Ores, what they drop and what they smelt into.
const VALUABLE = /_ore$|^raw_|_ingot$|_nugget$|^(diamond|emerald|coal|charcoal|redstone|lapis_lazuli|quartz|amethyst_shard|netherite_scrap|ancient_debris)$/
const isValuable = name => VALUABLE.test(name)

// 'gear' | 'valuable' | 'food' | 'common' | 'junk' | 'other'
function categoryOf (name, registry) {
  if (isGear(name) || isTool(name)) return 'gear'
  if (isValuable(name)) return 'valuable'
  if (isEdible(name, registry)) return 'food'
  if (isCommonBlock(name)) return 'common'
  if (isJunk(name)) return 'junk'
  return 'other'
}

module.exports = { isJunk, isCommonBlock, isTool, isValuable, categoryOf }
