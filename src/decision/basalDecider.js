const { ACTIONS } = require('../actions')
const { paramsFor, isNegated } = require('../commands/chatParser')
const { RuleDecider } = require('./ruleDecider')
const { OPTIONS, QUESTION, NOT_A_COMMAND, stateFor } = require('./basalOptions')

const TIMEOUT_MS = 1500

// Decision interface backed by Basal (basal-serve, /v1/systemone): one question over all actions.
//  - "stój" never waits for a model: the rules catch it first (level 0, doc/command-tree.md).
//  - Below the confidence threshold, or when Basal is unreachable, the rules decide.
//  - Basal confidently saying "not a command" overrides a keyword the rules found
//    ("chodź na obiad" said to someone else).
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

  // True when Basal was confident the last sentence wasn't meant for the bot (room conversation, noise).
  wasSmallTalk () {
    return this.lastDecision?.choice === NOT_A_COMMAND && this.lastDecision.confidence >= this.threshold
  }

  async decide (input, state) {
    this.lastDecision = null
    if (input.username !== this.owner) return []
    const ruled = this.rules.decide(input, state).map(a => ({ ...a, decidedBy: 'rules' }))
    if (ruled[0]?.action === ACTIONS.STOP) return ruled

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
    if (confidence < this.threshold) return ruled.map(a => ({ ...a, ...basal }))
    if (choice === NOT_A_COMMAND) return []
    if (!ACTIONS[choice]) return ruled.map(a => ({ ...a, ...basal })) // UNKNOWN: Basal can't tell either
    if (isNegated(input.text)) return [] // "nie atakuj" — never act on a negated command
    return [{ action: choice, params: paramsFor(choice, input.text), decidedBy: 'basal', ...basal }]
  }
}

async function askBasal (url, state, timeoutMs) {
  const response = await fetch(`${url}/v1/systemone`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ state, questions: { action: { type: 'choice', instructions: QUESTION, criteria: OPTIONS } } }),
    signal: AbortSignal.timeout(timeoutMs)
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const { answers } = await response.json()
  return { choice: answers.action.choice, confidence: answers.action.confidence }
}

function round (value) {
  return Math.round(value * 100) / 100
}

module.exports = { BasalDecider, askBasal }
