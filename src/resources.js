// Resources the bot can collect, with the Polish words that name them (normalized: lowercase,
// no diacritics). Blocks are what it mines; what they drop is counted from the game data.
// Only natural blocks: cobblestone, planks, bricks… are what players build with, so they're never mined.
const RESOURCES = {
  wood: {
    label: 'drewna',
    words: /\b(drew\w*|drzew\w*|kloc\w*|pni\w*)\b/,
    blocks: name => name.endsWith('_log') && !name.startsWith('stripped_'),
    defaultCount: 16
  },
  stone: {
    label: 'kamienia',
    words: /\b(kamie\w*|kamien\w*|bruk\w*)\b/,
    blocks: name => name === 'stone' || name === 'deepslate',
    defaultCount: 16
  },
  coal: {
    label: 'węgla',
    words: /\b(wegl\w*|wegiel)\b/,
    blocks: name => name === 'coal_ore' || name === 'deepslate_coal_ore',
    defaultCount: 16
  },
  iron: {
    label: 'żelaza',
    words: /\b(zelaz\w*)\b/,
    blocks: name => name === 'iron_ore' || name === 'deepslate_iron_ore',
    defaultCount: 8
  },
  copper: {
    label: 'miedzi',
    words: /\b(miedz\w*|miedzi)\b/,
    blocks: name => name === 'copper_ore' || name === 'deepslate_copper_ore',
    defaultCount: 8
  },
  gold: {
    label: 'złota',
    words: /\b(zlot\w*)\b/,
    blocks: name => name === 'gold_ore' || name === 'deepslate_gold_ore',
    defaultCount: 8
  },
  diamond: {
    label: 'diamentów',
    words: /\b(diament\w*)\b/,
    blocks: name => name === 'diamond_ore' || name === 'deepslate_diamond_ore',
    defaultCount: 4
  },
  redstone: {
    label: 'redstone',
    words: /\b(redston\w*|czerwon\w* pyl\w*)\b/,
    blocks: name => name === 'redstone_ore' || name === 'deepslate_redstone_ore',
    defaultCount: 8
  },
  lapis: {
    label: 'lazurytu',
    words: /\b(lapis\w*|lazuryt\w*)\b/,
    blocks: name => name === 'lapis_ore' || name === 'deepslate_lapis_ore',
    defaultCount: 8
  },
  dirt: {
    label: 'ziemi',
    words: /\b(ziemi\w*|ziemia)\b/,
    blocks: name => name === 'dirt' || name === 'grass_block' || name === 'coarse_dirt',
    defaultCount: 16
  },
  sand: {
    label: 'piasku',
    words: /\b(piase\w*|piask\w*)\b/,
    blocks: name => name === 'sand' || name === 'red_sand',
    defaultCount: 16
  },
  gravel: {
    label: 'żwiru',
    words: /\b(zwir\w*)\b/,
    blocks: name => name === 'gravel',
    defaultCount: 16
  },
  clay: {
    label: 'gliny',
    words: /\b(glin\w*)\b/,
    blocks: name => name === 'clay',
    defaultCount: 8
  }
}

// Natural terrain the bot may dig through on its way to a target. Nothing a player builds with.
const NATURAL_TERRAIN = new Set([
  'stone', 'deepslate', 'dirt', 'grass_block', 'coarse_dirt', 'podzol', 'rooted_dirt', 'mycelium',
  'sand', 'red_sand', 'gravel', 'clay', 'andesite', 'diorite', 'granite', 'tuff', 'calcite',
  'netherrack', 'soul_sand', 'soul_soil', 'snow', 'short_grass', 'tall_grass', 'fern', 'large_fern'
])

function isNaturalTerrain (name) {
  return NATURAL_TERRAIN.has(name) || name.endsWith('_ore')
}

const NUMBER_WORDS = Object.fromEntries([
  ['jeden', 1], ['jedna', 1], ['jedno', 1], ['dwa', 2], ['dwie', 2], ['trzy', 3], ['cztery', 4],
  ['piec', 5], ['szesc', 6], ['siedem', 7], ['osiem', 8], ['dziewiec', 9], ['dziesiec', 10],
  ['kilka', 5], ['dwanascie', 12], ['pietnascie', 15], ['szesnascie', 16], ['dwadziescia', 20],
  ['trzydziesci', 30], ['stack', 64], ['staka', 64], ['stak', 64]
])
const MAX_COUNT = 64

// Finds the resource and the count in a normalized command ("zbierz 16 drewna").
function parseResource (normalized) {
  const key = Object.keys(RESOURCES).find(k => RESOURCES[k].words.test(normalized)) ?? null
  const digits = normalized.match(/\b(\d{1,3})\b/)
  const word = normalized.split(' ').find(w => NUMBER_WORDS[w] !== undefined)
  const raw = digits ? Number(digits[1]) : word ? NUMBER_WORDS[word] : null
  const count = raw === null ? null : Math.min(MAX_COUNT, Math.max(1, raw))
  return { resource: key, count }
}

// Block ids and dropped item names of a resource, for one Minecraft version's registry.
function resolveResource (registry, key) {
  const resource = RESOURCES[key]
  const blocks = registry.blocksArray.filter(b => resource.blocks(b.name))
  const drops = new Set(blocks.flatMap(b => (b.drops ?? []).map(id => registry.items[id]?.name).filter(Boolean)))
  return { key, ...resource, blockIds: blocks.map(b => b.id), drops }
}

module.exports = { RESOURCES, parseResource, resolveResource, isNaturalTerrain }
