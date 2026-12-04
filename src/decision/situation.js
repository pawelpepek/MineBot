// The game situation as Basal reads it, and the choices it has (doc/command-tree.md#autonomy-is-a-separate-tree).
// For now only in shadow mode (src/decision/situationShadow.js): Basal's pick is logged next to what
// the rules did, nothing acts on it. Pure, so the wording can be tested and tuned without a server.

const { polishPlural } = require('../items/inventory')
const { KINDS } = require('../tasks/selector')

const QUESTION = 'Co bot powinien teraz zrobić, żeby przeżyć i chronić gracza?'

// The same leaves selectBehavior() picks from (src/tasks/selector.js), so the two can be compared.
// When fighting and fleeing fit is said in their labels: with bare labels Basal fought bare-handed
// and at 3 hearts (7 of 10 hand-written cases right; 8 of 10 with these).
const OPTIONS = {
  FIGHT: 'Walcz z najbliższym wrogiem (gdy bot ma broń, zbroję i dość zdrowia)',
  FLEE: 'Uciekaj od wrogów w bezpieczne miejsce (gdy bot nie ma broni, ma mało zdrowia albo wróg wybucha)',
  EAT: 'Zjedz coś, żeby odzyskać zdrowie',
  CARRY_ON: 'Rób dalej swoje i nie zajmuj się wrogami'
}

// With mobs only near the owner: with the labels above Basal sent the bot to fight at 5 health and
// without armor (30 of 37 such cases from Oct 31); with these it carried on in 30 and still fought
// in all 10 where it had a weapon, armor and more than 10 health.
const OWNER_OPTIONS = {
  FIGHT: 'Idź do gracza i walcz z wrogiem przy nim (gdy bot ma broń, zbroję i dość zdrowia)',
  CARRY_ON: 'Rób dalej swoje, gracz poradzi sobie sam'
}

const LOW_HEALTH = 10 // as in src/tasks/selector.js
const FULL_FOOD = 20 // nothing can be eaten with a full food bar
// Logs before Dec 4 have no mob.nearBot: there every mob within 16 blocks counted as near the bot.
const NEAR_BOT = 16
const isNearBot = mob => mob.nearBot ?? mob.distance <= NEAR_BOT

const DANGER = {
  melee: 'walczy wręcz',
  ranged: 'atakuje z daleka',
  explosive: 'wybucha, gdy podejdzie blisko',
  avoid: 'za silny, żeby z nim walczyć'
}

// facts: {
//   health, food, hasFood,
//   weapon,        // Polish name of the best sword or axe, or null
//   armor,         // armor points worn (0–20)
//   activity,      // the bot's task or mode, e.g. "Szukam żelaza, potrzebuję 8." — never the rules'
//                  // fleeing, eating or fighting: Basal echoed "Uciekam…" with FLEE 110 times of 110
//   ownerDistance, // blocks, or null when the owner is out of sight
//   night,
//   mobs,          // [{ name, danger: key of DANGER, nearBot, distance, ownerDistance }], nearest first; nearBot:
//                  // the rules count it near the bot itself (Perception.whereMob, src/tasks/perception.js), not only near the owner
//   recent         // short Polish sentences about the last seconds ("bot stracił 3 punkty zdrowia")
// }
function describeSituation (facts) {
  const lines = [
    'Bot-towarzysz gra w Minecraft razem z graczem.',
    `Zdrowie bota: ${Math.round(facts.health)} z 20${facts.health <= LOW_HEALTH ? ', mało' : ''}. Głód: ${facts.food} z 20. ${facts.hasFood ? 'Ma przy sobie jedzenie.' : 'Nie ma jedzenia.'}`,
    `Broń: ${facts.weapon ?? 'brak, walczyłby gołymi rękami'}. Zbroja: ${facts.armor > 0 ? `${facts.armor} punktów z 20` : 'brak'}.`,
    `Bot mówi, co robi: „${facts.activity}”`,
    facts.ownerDistance === null ? 'Gracza nie widać.' : `Gracz jest ${blocks(facts.ownerDistance)} od bota.`,
    facts.night ? 'Jest noc.' : 'Jest dzień.',
    ...describeMobs(facts.mobs)
  ]
  if (facts.recent.length > 0) lines.push(`Przed chwilą: ${facts.recent.join('; ')}.`)
  return lines.join(' ')
}

// Mobs only near the owner go in a sentence of their own: in one list a skeleton 129 blocks away
// made Basal flee as if it stood next to the bot (51 times in the Oct 31 log). Which mobs are listed,
// and where, the rules decide (Perception.whereMob, src/tasks/perception.js): with every mob within 16 blocks "przy bocie",
// Basal fled or fought in 774 logged situations where the rules carried on (Dec 4).
function describeMobs (mobs) {
  if (mobs.length === 0) return ['W pobliżu nie ma wrogów.']
  const nearBot = mobs.filter(isNearBot)
  const nearOwner = mobs.filter(mob => !isNearBot(mob))
  const lines = [nearBot.length === 0 ? 'Przy bocie nie ma wrogów.' : `Wrogowie przy bocie: ${nearBot.map(describeMob).join('; ')}.`]
  if (nearOwner.length > 0) lines.push(`Wrogowie przy graczu: ${nearOwner.map(describeOwnersMob).join('; ')}.`)
  return lines
}

function describeMob ({ name, danger, distance, ownerDistance }) {
  const where = [`${blocks(distance)} od bota`]
  if (ownerDistance !== null && ownerDistance !== undefined) where.push(`${blocks(ownerDistance)} od gracza`)
  return `${name} (${DANGER[danger]}), ${where.join(', ')}`
}

function describeOwnersMob ({ name, danger, ownerDistance }) {
  return `${name} (${DANGER[danger]}), ${blocks(ownerDistance)} od gracza`
}

// Only choices that make sense now: no fight when the nearest mob is a creeper or a warden (FIGHT
// says "the nearest"), no running from mobs that are only near the owner, no meal without food or
// with a full food bar (Basal picked EAT at 20 of 20, which the game does not allow).
function optionsFor (facts) {
  const nearest = facts.mobs[0]
  const fightable = nearest !== undefined && (nearest.danger === 'melee' || nearest.danger === 'ranged')
  const nearBot = facts.mobs.some(isNearBot)
  const keys = ['CARRY_ON']
  if (fightable) keys.push('FIGHT')
  if (nearBot) keys.push('FLEE')
  if (facts.hasFood && facts.food < FULL_FOOD) keys.push('EAT')
  const labels = facts.mobs.length > 0 && !nearBot ? { ...OPTIONS, ...OWNER_OPTIONS } : OPTIONS
  return Object.fromEntries(keys.map(key => [key, labels[key]]))
}

// What the rules did, as one of the OPTIONS.
function ruleChoice (selection) {
  switch (selection.kind) {
    case KINDS.DEFEND: return 'FIGHT'
    case KINDS.FLEE: return 'FLEE'
    case KINDS.BLOCK: return 'FLEE' // the rules' answer to a creeper, with a shield: no option of its own
    case KINDS.EAT: return 'EAT'
    default: return 'CARRY_ON'
  }
}

function blocks (distance) {
  const n = Math.round(distance)
  return `${n} ${polishPlural(n, ['blok', 'bloki', 'bloków'])}`
}

module.exports = { QUESTION, OPTIONS, describeSituation, optionsFor, ruleChoice }
