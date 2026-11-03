const { botDimension } = require('../ownerLocator')
const { isHostile, isExplosive, isDroppedItem, distanceTo } = require('../world')
const { mobName } = require('../tasks/status')
const { polishPlural } = require('../inventory')
const { recipesOf, recipeParts } = require('../recipes')
const { polishName } = require('../itemNames')

const NEARBY_RADIUS = 24

const DIMENSIONS = { overworld: 'w zwykłym świecie', the_nether: 'w Netherze', the_end: 'w Endzie' }

// Answers that need no walking — said at once, whatever the bot is doing ("gdzie jesteś?",
// "jakie znasz miejsca?", "co widzisz?"). Each returns the sentence to say.

// "Gdzie jesteś?" → "Jestem na -450 63 213, w zwykłym świecie."
function describePosition (bot) {
  const { x, y, z } = bot.entity.position.floored()
  const dimension = botDimension(bot)
  return `Jestem na ${x} ${y} ${z}, ${DIMENSIONS[dimension] ?? dimension}.`
}

// "Jakie znasz miejsca?" → "Znam: dom 120 64 -30, dom 2 …, kopalnię …, skrzynię …."
function describePlaces (places) {
  const known = (places?.all() ?? []).map(({ name, position }) => `${placeName(name)} ${position.x} ${position.y} ${position.z}`)
  return known.length > 0 ? `Znam: ${known.join(', ')}.` : 'Nie znam jeszcze żadnych miejsc. Powiedz na przykład „tu jest dom”.'
}

// Accusative, for "znam …": home N, the mine, the chest, the death spots.
function placeName (name) {
  if (name === 'home') return 'dom'
  if (/^home\d+$/.test(name)) return `dom ${name.slice(4)}`
  return { mine: 'kopalnię', chest: 'skrzynię' }[name] ?? name
}

// "Co widzisz?" → "Widzę: 2 zombie, szkielet; zwierzęta: 3 krowa; graczy: Alex." Mobs within 24
// blocks, counted by their Polish names.
function describeNearby (bot) {
  const hostile = new Map()
  const animals = new Map()
  const players = []
  for (const entity of Object.values(bot.entities)) {
    if (entity === bot.entity || isDroppedItem(entity) || distanceTo(bot, entity) > NEARBY_RADIUS) continue
    if (entity.type === 'player') players.push(entity.username)
    else if (isHostile(entity) || isExplosive(entity)) count(hostile, mobName(entity))
    else if (entity.type === 'animal' || entity.type === 'passive') count(animals, mobName(entity))
  }
  const parts = []
  if (hostile.size > 0) parts.push(`potwory: ${list(hostile)}`)
  if (animals.size > 0) parts.push(`zwierzęta: ${list(animals)}`)
  if (players.length > 0) parts.push(`${polishPlural(players.length, ['gracz', 'gracze', 'graczy'])}: ${players.join(', ')}`)
  return parts.length > 0 ? `Widzę ${parts.join('; ')}.` : 'Nie widzę w pobliżu nikogo.'
}

// "Jak zrobić kompostownik?" → "Kompostownik: 7× płyta (dowolny rodzaj), na stole rzemieślniczym."
// From the game's recipes (src/recipes.js), never the LLM's memory: Bielik made a repeater "from
// redstone and energy" (Nov 2). params: what the command names (chatParser craftParams).
function describeRecipe (registry, { items = [], label = 'to' } = {}) {
  const name = items.find(item => recipesOf(registry, item).length > 0)
  if (!name) return `Nie znam przepisu na: ${label}. Tego się nie robi przy stole — może trzeba to przetopić albo znaleźć.`
  const { parts, makes, table } = recipeParts(registry, name)
  const what = parts.map(({ names, count }) => `${count > 1 ? `${count}× ` : ''}${alternatives(names)}`).join(', ')
  const title = upperFirst(polishName(name) ?? label)
  const amount = makes > 1 ? ` (${makes} ${polishPlural(makes, ['sztuka', 'sztuki', 'sztuk'])})` : ''
  return `${title}${amount}: ${what}${table ? ', na stole rzemieślniczym' : ''}.`
}

// One slot's ingredients: one or two named, or the word many names share ("płyta" of every wood).
function alternatives (names) {
  const polish = names.map(name => (polishName(name) ?? name).toLowerCase())
  if (polish.length <= 2) return polish.join(' albo ')
  const shared = polish[0].split(' ').find(word => polish.every(other => other.split(' ').includes(word)))
  return shared ? `${shared} (dowolny rodzaj)` : `${polish[0]} (albo podobne)`
}

function upperFirst (text) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function count (map, name) {
  map.set(name, (map.get(name) ?? 0) + 1)
}

function list (map) {
  return [...map].map(([name, n]) => n > 1 ? `${n}× ${name}` : name).join(', ')
}

module.exports = { describePosition, describePlaces, describeNearby, describeRecipe, placeName }
