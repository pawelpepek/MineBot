const path = require('path')
const world = require('../world/world')
const { combatGear } = require('../items/equipment')
const { polishName } = require('../items/itemNames')
const { mobName } = require('../tasks/status')
const { polishPlural } = require('../items/inventory')
const { askQuestions } = require('./basalClient')
const { appendJson } = require('../logging/jsonLog')
const { QUESTION, describeSituation, optionsFor, ruleChoice } = require('./situation')

const LOG_PATH = path.join(__dirname, '..', '..', 'logs', 'situations.jsonl')
const TIMEOUT_MS = 1500
const MIN_INTERVAL_MS = 2000 // events closer together are asked about once, with the newest state
const RETRY_MS = 30000 // after Basal failed to answer
// Farther than this from the bot no mob counts: an owner it guards is within 16 (GUARD_RADIUS), and
// a mob within 10 of them (THREAT_RADIUS_OWNER). Saves asking whereMob about the whole world.
const MOB_RADIUS_MAX = 26
const MOB_RADIUS_OWNER = 10
const MAX_MOBS = 5
const RECENT_MS = 10000
const FORGET_MOB_MS = 30000 // a mob out of sight this long is news again when it comes back
const HURT = 1 // health lost between two ticks that counts as an event

// Shadow mode for situational decisions (doc/plan.md, stage 3): on game events — a new mob near the
// bot or the owner, the bot getting hurt, the owner getting hurt, the rules switching between
// fighting, fleeing, eating and carrying on — Basal is asked what the bot should do, and its answer
// goes to logs/situations.jsonl next to what the rules did. Nothing acts on it: the log shows
// whether Basal would have judged better (e.g. just before the deaths in logs/hazards.jsonl).
// observe() runs on every task-manager tick and never waits for Basal.
class SituationShadow {
  // whereMob(entity) → 'bot' | 'owner' | null: where the rules count a mob (Perception.whereMob, src/tasks/perception.js).
  constructor ({ bot, owner, url, whereMob, activity = () => '', ask = askSituation, log = line => appendJson(LOG_PATH, line), now = Date.now }) {
    Object.assign(this, { bot, owner, url, whereMob, activity, ask, log, now })
    this.seen = new Map() // mob id → last time it was seen near
    this.recent = [] // [{ t, text }]
    this.pending = new Set() // events waiting for the next question
    this.lastHealth = null
    this.lastChoice = null
    this.busy = false
    this.lastAskedAt = 0
    this.pausedUntil = 0
    bot.on?.('entityHurt', entity => {
      if (entity.username === owner) this.event('ownerHurt', 'gracz oberwał')
    })
  }

  observe (state, selection) {
    const t = this.now()
    const mobs = this.nearbyMobs()
    for (const { entity } of mobs) {
      if (!this.seen.has(entity.id)) this.event('enemy', `nowy wróg: ${mobName(entity)}`)
      this.seen.set(entity.id, t)
    }
    for (const [id, at] of this.seen) if (t - at > FORGET_MOB_MS) this.seen.delete(id)

    if (this.lastHealth !== null && state.health <= this.lastHealth - HURT) {
      const lost = Math.round(this.lastHealth - state.health)
      this.event('hurt', `bot stracił ${lost} ${polishPlural(lost, ['punkt', 'punkty', 'punktów'])} zdrowia`)
    }
    this.lastHealth = state.health

    const choice = ruleChoice(selection)
    if (this.lastChoice !== null && choice !== this.lastChoice) this.event('rules')
    this.lastChoice = choice

    if (this.pending.size === 0 || this.busy || t < this.pausedUntil || t - this.lastAskedAt < MIN_INTERVAL_MS) return
    this.askNow(state, selection, mobs, t)
  }

  event (name, text = null) {
    this.pending.add(name)
    if (text) this.recent.push({ t: this.now(), text })
  }

  askNow (state, selection, mobs, t) {
    this.recent = this.recent.filter(r => t - r.t < RECENT_MS)
    const facts = this.facts(state, mobs)
    const situation = describeSituation(facts)
    const options = optionsFor(facts)
    const events = [...this.pending]
    const rules = ruleChoice(selection)
    const target = selection.target ? mobName(selection.target) : null
    this.pending.clear()
    // No mob and no food leaves only CARRY_ON: nothing to choose, and Basal refuses a question with
    // fewer than 2 options (HTTP 422 right after a death, Oct 31).
    if (Object.keys(options).length < 2) return
    this.busy = true
    this.lastAskedAt = t
    this.ask(this.url, situation, options, TIMEOUT_MS)
      .then(({ choice, confidence }) => {
        const ms = this.now() - t
        console.log(`Situation (${events.join(', ')}): rules ${rules}, Basal ${choice} ${confidence.toFixed(2)} (${ms} ms)`)
        this.log({ ts: new Date(t).toISOString(), events, rules, rulesKind: selection.kind, target, basal: choice, confidence: round(confidence), agree: choice === rules, ms, options: Object.keys(options), situation, facts })
      })
      .catch(err => {
        console.log(`Situation question failed (${err.message}) - trying again in ${RETRY_MS / 1000} s`)
        this.pausedUntil = this.now() + RETRY_MS
      })
      .finally(() => { this.busy = false })
  }

  // Hostiles, creepers and wardens the rules count — near the bot, or only near the owner — nearest
  // to the bot first. whereMob is the rules' own test (Perception.whereMob, src/tasks/perception.js): radius, sight, shelter.
  nearbyMobs () {
    const { bot } = this
    const owner = world.ownerEntity(bot, this.owner)
    const dangerous = e => world.isHostile(e) || world.isExplosive(e) || world.isAvoided(e)
    const mobs = []
    for (const entity of Object.values(bot.entities)) {
      if (entity === bot.entity || !dangerous(entity) || world.distanceTo(bot, entity) > MOB_RADIUS_MAX) continue
      const place = this.whereMob(entity)
      if (!place) continue
      const distance = world.distanceTo(bot, entity)
      const ownerDistance = owner ? entity.position.distanceTo(owner.position) : null
      mobs.push({ entity, distance, ownerDistance, nearBot: place === 'bot' })
    }
    return mobs.sort((a, b) => a.distance - b.distance).slice(0, MAX_MOBS)
  }

  facts (state, mobs) {
    const { bot } = this
    const owner = world.ownerEntity(bot, this.owner)
    const gear = combatGear(bot)
    return {
      health: state.health,
      food: state.food,
      hasFood: state.hasFood,
      weapon: gear.weapon ? polishName(gear.weapon) ?? gear.weapon.replace(/_/g, ' ') : null,
      armor: gear.armor,
      activity: this.activity(),
      ownerDistance: owner ? round(world.distanceTo(bot, owner)) : null,
      night: bot.time ? !bot.time.isDay : false,
      mobs: mobs.map(({ entity, distance, ownerDistance, nearBot }) => ({
        name: mobName(entity),
        danger: dangerOf(entity),
        nearBot,
        distance: round(distance),
        ownerDistance: ownerDistance === null || ownerDistance > MOB_RADIUS_OWNER ? null : round(ownerDistance)
      })),
      recent: this.recent.map(r => r.text)
    }
  }
}

function dangerOf (entity) {
  if (world.isExplosive(entity)) return 'explosive'
  if (world.isAvoided(entity)) return 'avoid'
  return world.isMelee(entity) ? 'melee' : 'ranged'
}

async function askSituation (url, situation, options, timeoutMs) {
  const answers = await askQuestions(url, situation, { situation: { type: 'choice', instructions: QUESTION, criteria: options } }, timeoutMs)
  return answers.situation
}

function round (value) {
  return Math.round(value * 10) / 10
}

module.exports = { SituationShadow }
