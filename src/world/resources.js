// Resources the bot can collect, with the Polish words that name them (normalized: lowercase,
// no diacritics). Blocks are what it mines; what they drop is counted from the game data.
// Only natural blocks: cobblestone, planks, bricks… are what players build with, so they're never mined.
// underground: mined from the mine entrance, when the player has shown one ("tu jest kopalnia").
// richY: the height where the ore is most common, for ores that lie mostly far below the surface
// (Minecraft 1.21 ore placement). A search around a bot standing at y 63 doesn't reach there
// (src/behaviors/collect.js); iron (peak 16), copper, coal and emerald do lie within reach.
const RESOURCES = {
  wood: {
    label: 'drewna',
    words: /\b(drew\w*|drzew\w*|kloc\w*|pni\w*)\b/,
    blocks: name => name.endsWith('_log') && !name.startsWith('stripped_'),
    defaultCount: 16
  },
  stone: {
    label: 'kamienia',
    underground: true,
    words: /\b(?<!czerwon\w* )(kamie\w*|kamien\w*|bruk\w*)\b/, // "czerwony kamień" is redstone
    blocks: name => name === 'stone' || name === 'deepslate',
    defaultCount: 16
  },
  coal: {
    label: 'węgla',
    underground: true,
    words: /\b(wegl\w*|wegiel)\b/,
    blocks: name => name === 'coal_ore' || name === 'deepslate_coal_ore',
    defaultCount: 16
  },
  iron: {
    label: 'żelaza',
    underground: true,
    words: /\b(zelaz\w*)\b/,
    blocks: name => name === 'iron_ore' || name === 'deepslate_iron_ore',
    defaultCount: 8
  },
  copper: {
    label: 'miedzi',
    underground: true,
    words: /\b(miedz\w*|miedzi)\b/,
    blocks: name => name === 'copper_ore' || name === 'deepslate_copper_ore',
    defaultCount: 8
  },
  gold: {
    label: 'złota',
    underground: true,
    words: /\b(zlot\w*|zl)\b/, // "Wykop 16 zł." — Whisper wrote "złota" as currency
    blocks: name => name === 'gold_ore' || name === 'deepslate_gold_ore',
    defaultCount: 8,
    richY: -16
  },
  diamond: {
    label: 'diamentów',
    underground: true,
    words: /\b(diament\w*)\b/,
    blocks: name => name === 'diamond_ore' || name === 'deepslate_diamond_ore',
    defaultCount: 4,
    richY: -58
  },
  redstone: {
    label: 'redstone',
    underground: true,
    words: /\b(red ?ston\w*|czerwon\w* (pyl\w*|kamien\w*))\b/, // "red stone": spelled apart in chat and by Whisper
    blocks: name => name === 'redstone_ore' || name === 'deepslate_redstone_ore',
    defaultCount: 8,
    richY: -58
  },
  lapis: {
    label: 'lazurytu',
    underground: true,
    words: /\b(lapis\w*|lazuryt\w*)\b/,
    blocks: name => name === 'lapis_ore' || name === 'deepslate_lapis_ore',
    defaultCount: 8,
    richY: 0
  },
  emerald: {
    label: 'szmaragdów',
    underground: true,
    words: /\b(szmaragd\w*)\b/,
    blocks: name => name === 'emerald_ore' || name === 'deepslate_emerald_ore',
    defaultCount: 4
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
  return NATURAL_TERRAIN.has(name) || isOreBlock(name)
}

// Ores, and ancient debris: the Nether's ore, though its name doesn't say so.
function isOreBlock (name) {
  return name.endsWith('_ore') || name === 'ancient_debris'
}

const UNITS = {
  jeden: 1, jedna: 1, jedno: 1, dwa: 2, dwie: 2, trzy: 3, cztery: 4, piec: 5, szesc: 6, siedem: 7, osiem: 8, dziewiec: 9
}
const TENS = { dwadziescia: 20, trzydziesci: 30, czterdziesci: 40, piecdziesiat: 50, szescdziesiat: 60 }
const NUMBER_WORDS = {
  ...UNITS,
  ...TENS,
  dziesiec: 10,
  jedenascie: 11,
  dwanascie: 12,
  trzynascie: 13,
  czternascie: 14,
  pietnascie: 15,
  szesnascie: 16,
  siedemnascie: 17,
  osiemnascie: 18,
  dziewietnascie: 19,
  kilka: 5,
  stack: 64,
  staka: 64,
  stak: 64
}
const MAX_COUNT = 64

// How Whisper garbled numbers in the command log: "Wykop przez naście żelazo", "przez nasie",
// "przez gnaście", "przesnaść", "przezwaście", "Znajdź szesnoście żelazo", "Zbierz szef dziesiąt
// cztery drewna". Only spellings seen in game, so nothing else changes ("przez nasz" was one too,
// but it is also plain speech).
const MISHEARD_NUMBERS = [
  [/\bprze[sz] ?(g?n[ao]s?c?ie|nasc|wascie)\b/g, 'szesnascie'],
  [/\b(\w+)noscie\b/g, '$1nascie'],
  [/\bszef ?dziesiat\b/g, 'szescdziesiat']
]

// "szesnaście" → 16, "sześćdziesiąt cztery" → 64, digits as they are; null when no count is said.
function parseCount (normalized) {
  const text = MISHEARD_NUMBERS.reduce((t, [pattern, fixed]) => t.replace(pattern, fixed), normalized)
  const digits = text.match(/\b(\d{1,3})\b/)
  if (digits) return Number(digits[1])
  const words = text.split(' ')
  const i = words.findIndex(w => NUMBER_WORDS[w] !== undefined)
  if (i === -1) return null
  const tens = TENS[words[i]]
  return tens !== undefined && UNITS[words[i + 1]] !== undefined ? tens + UNITS[words[i + 1]] : NUMBER_WORDS[words[i]]
}

// Finds the resource and the count in a normalized command ("zbierz 16 drewna").
function parseResource (normalized) {
  const key = Object.keys(RESOURCES).find(k => RESOURCES[k].words.test(normalized)) ?? null
  const raw = parseCount(normalized)
  const count = raw === null ? null : Math.min(MAX_COUNT, Math.max(1, raw))
  return { resource: key, count }
}

// Block ids and dropped item names of a resource, for one Minecraft version's registry.
function resolveResource (registry, key) {
  const resource = RESOURCES[key]
  const blocks = registry.blocksArray.filter(b => resource.blocks(b.name))
  const drops = new Set(blocks.flatMap(b => (b.drops ?? []).map(id => registry.items[id]?.name).filter(Boolean)))
  return { key, ...resource, blockIds: blocks.map(b => b.id), drops, ore: isOre(blocks), dimension: dimensionOf(blocks) }
}

// The deepest richY among the resources these blocks belong to, or undefined when none lies deep.
// "wykop cenne rudy" and "wykop złoże diamentu" search as deep as diamonds lie.
function richYOf (blocks) {
  const ys = Object.values(RESOURCES)
    .filter(resource => resource.richY !== undefined && blocks.some(block => resource.blocks(block.name)))
    .map(resource => resource.richY)
  return ys.length > 0 ? Math.min(...ys) : undefined
}

// Blocks found only in the Nether. Asked for in the overworld, the bot goes there through a portal
// it knows; before, ancient debris sent it to the mine it was shown in the overworld (Nov 20).
const NETHER_ONLY = new Set(['ancient_debris', 'nether_quartz_ore', 'nether_gold_ore'])

// The dimension all the blocks are found in, or null when they aren't tied to one.
function dimensionOf (blocks) {
  return blocks.length > 0 && blocks.every(block => NETHER_ONLY.has(block.name)) ? 'the_nether' : null
}

// "zbierz rudy", "szukaj wszystkich rud" — every ore; "wykop cenne rudy" — all but coal and copper.
const ORE_GROUPS = {
  all: { label: 'rud', keys: ['coal', 'iron', 'copper', 'gold', 'diamond', 'redstone', 'lapis', 'emerald'] },
  valuable: { label: 'cennych rud', keys: ['iron', 'gold', 'diamond', 'redstone', 'lapis', 'emerald'] }
}

// Which ore group a command names, if it names ores without a particular one ("rudy złota" is gold).
function parseOreGroup (normalized) {
  if (!/\brud\w*\b/.test(normalized)) return null
  return /\bcenn\w*\b/.test(normalized) ? 'valuable' : 'all'
}

// A group by its name in ORE_GROUPS, or a list of resource keys ("obsługuj hutę": ['coal', 'iron'])
// named by their labels: "węgla, żelaza i złota". → { label, keys }
function oreGroup (ores) {
  if (!Array.isArray(ores)) return ORE_GROUPS[ores]
  const labels = ores.map(key => RESOURCES[key].label)
  const label = labels.length > 1 ? `${labels.slice(0, -1).join(', ')} i ${labels.at(-1)}` : labels[0]
  return { label, keys: ores }
}

// An ore group shaped like resolveResource: the blocks and drops of all its ores together, and each
// ore's own (parts, by key).
function resolveOreGroup (registry, ores) {
  const { label, keys } = oreGroup(ores)
  const parts = keys.map(key => resolveResource(registry, key))
  const blockIds = parts.flatMap(part => part.blockIds)
  return {
    key: null,
    label,
    parts: Object.fromEntries(keys.map((key, i) => [key, parts[i]])),
    underground: true,
    ore: true,
    dimension: null, // overworld ores
    defaultCount: 8,
    blockIds,
    richY: richYOf(blockIds.map(id => registry.blocks[id])),
    drops: new Set(parts.flatMap(part => [...part.drops]))
  }
}

// Ore comes in veins: Collect finishes the one it is in even when it has enough.
function isOre (blocks) {
  return blocks.length > 0 && blocks.every(block => isOreBlock(block.name))
}

// Blocks named in the game's words ("andezyt", "złoże złota", "brzozowy pień" — src/items/itemNames.js),
// shaped like resolveResource. Only the natural ones among them: polished andesite, stairs and
// planks are what players build with. No blocks left → nothing the bot will mine.
function resolveItems (registry, names, label) {
  const blocks = names.map(name => registry.blocksByName[name])
    .filter(block => block && (isNaturalTerrain(block.name) || isTreeLog(block.name)))
  const drops = new Set(blocks.flatMap(b => (b.drops ?? []).map(id => registry.items[id]?.name).filter(Boolean)))
  const underground = blocks.length > 0 && blocks.every(block => isUnderground(block.name))
  return {
    key: null,
    label: `bloków: ${label}`,
    defaultCount: 16,
    blockIds: blocks.map(b => b.id),
    drops,
    underground,
    ore: isOre(blocks),
    richY: richYOf(blocks),
    dimension: dimensionOf(blocks)
  }
}

// Ores and the stone they sit in: what a mine is for (a mine belongs to one dimension: in the
// Nether, ancient debris is mined where it is found unless a mine was shown there).
const UNDERGROUND = new Set(['stone', 'deepslate', 'andesite', 'diorite', 'granite', 'tuff', 'calcite'])

function isUnderground (name) {
  return UNDERGROUND.has(name) || isOreBlock(name)
}

// Logs grow on trees; Collect still checks for natural leaves around one before cutting it.
function isTreeLog (name) {
  return name.endsWith('_log') && !name.startsWith('stripped_')
}

// "16", "szesnaście", "stack": a count, not part of a name.
function isCountWord (word) {
  return /^\d+$/.test(word) || NUMBER_WORDS[word] !== undefined
}

module.exports = { RESOURCES, ORE_GROUPS, parseResource, parseOreGroup, oreGroup, resolveResource, resolveOreGroup, resolveItems, richYOf, isNaturalTerrain, isCountWord }
