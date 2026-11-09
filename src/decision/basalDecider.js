const { ACTIONS } = require('../actions')
const { paramsFor, isNegated } = require('../commands/chatParser')
const { RuleDecider } = require('./ruleDecider')
const { OPTIONS, GROUPS, MAIN_OPTIONS, QUESTION, UNKNOWN, stateFor } = require('./basalOptions')

const TIMEOUT_MS = 1500
// What the rules decide without asking Basal: "stój" must never wait for a model, and the plan
// commands aren't among Basal's options ("zrób żelazny kilof" would be its CRAFT, without the plan),
// nor is the recipe question ("jak zrobić kompostownik?" would be its CRAFT too).
const RULES_FIRST = new Set([ACTIONS.STOP, ACTIONS.PLAN, ACTIONS.RESUME_PLAN, ACTIONS.LIST_PLANS, ACTIONS.DROP_PLAN, ACTIONS.RECIPE])

// Decision interface backed by Basal (basal-serve, /v1/systemone): one question over all actions,
// look-alike ones grouped and resolved by a second question (basalOptions.js).
//  - "stój" never waits for a model: the rules catch it first (level 0, doc/command-tree.md); so
//    are the plan commands (RULES_FIRST).
//  - Below the confidence threshold, on UNKNOWN, or when Basal is unreachable, the rules decide.
// Every action carries decidedBy / confidence for the command log.
class BasalDecider {
  constructor ({ owner, url, threshold = 0.6, timeoutMs = TIMEOUT_MS, ask = askBasal }) {
    this.owner = owner
    this.url = url
    this.threshold = threshold
    this.timeoutMs = timeoutMs
    this.ask = ask
    this.rules = new RuleDecider({ owner })
    this.available = true
    this.lastDecision = null // { choice, confidence } of the last Basal answer, also when no action came of it
  }

  // True when Basal was confident the last sentence was no command it knows — where room conversation
  // and noise end up (there is no "not a command" option, see basalOptions.js). Only asked when no
  // action came of the sentence, to keep it out of the chat.
  wasSmallTalk () {
    return this.lastDecision?.choice === UNKNOWN && this.lastDecision.confidence >= this.threshold
  }

  async decide (input, state) {
    this.lastDecision = null
    if (input.username !== this.owner) return []
    const ruled = this.rules.decide(input, state).map(a => ({ ...a, decidedBy: 'rules' }))
    if (RULES_FIRST.has(ruled[0]?.action)) return ruled

    let answer
    try {
      answer = await this.ask(this.url, stateFor(input.text), this.timeoutMs)
      if (!this.available) console.log('Basal is back')
      this.available = true
    } catch (err) {
      if (this.available) console.log(`Basal unavailable (${err.message}) - using the rules`)
      this.available = false
      return ruled
    }

    const { choice, confidence } = answer
    this.lastDecision = { choice, confidence }
    const basal = { basalChoice: choice, confidence: round(confidence) }
    const fromRules = ruled.map(a => ({ ...a, ...basal }))
    if (confidence < this.threshold) return fromRules
    if (!ACTIONS[choice]) return fromRules // UNKNOWN: Basal can't tell either
    if (isNegated(input.text)) return [] // "nie atakuj" — never act on a negated command
    const params = paramsFor(choice, input.text)
    if (params === null) return fromRules // "poszukaj w skrzyni kości" names no COLLECT, whatever Basal thinks
    return [{ action: choice, params, decidedBy: 'basal', ...basal }]
  }
}

const MAIN_QUESTION = { type: 'choice', instructions: QUESTION, criteria: MAIN_OPTIONS }
const GROUP_QUESTIONS = Object.fromEntries(Object.entries(GROUPS).map(([key, group]) => [key, {
  type: 'choice', instructions: QUESTION, criteria: Object.fromEntries(group.actions.map(action => [action, OPTIONS[action]]))
}]))

// The main question first; a group's question only when the main one picked that group. Basal works
// through the questions of a request one after another (~125 ms each on the RTX 3060), so asking
// every group up front made each command 420 ms instead of 160.
async function askBasal (url, state, timeoutMs) {
  const { action } = await post(url, state, { action: MAIN_QUESTION }, timeoutMs)
  if (!GROUPS[action.choice]) return resolveAnswer({ action })
  return resolveAnswer({ action, ...await post(url, state, { [action.choice]: GROUP_QUESTIONS[action.choice] }, timeoutMs) })
}

async function post (url, state, questions, timeoutMs) {
  const response = await fetch(`${url}/v1/systemone`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ state, questions }),
    signal: AbortSignal.timeout(timeoutMs)
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return (await response.json()).answers
}

// A group picked in the main question is resolved by its own question; the command is then as sure
// as the group times the pick inside it.
function resolveAnswer (answers) {
  const { choice, confidence } = answers.action
  if (!GROUPS[choice]) return { choice, confidence }
  const inside = answers[choice]
  return { choice: inside.choice, confidence: confidence * inside.confidence }
}

function round (value) {
  return Math.round(value * 100) / 100
}

module.exports = { BasalDecider, askBasal, resolveAnswer, post }
