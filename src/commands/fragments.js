const { isIncomplete } = require('./chatParser')

const JOIN_WINDOW_MS = 3000 // an unrecognized fragment waits this long for the rest of the sentence
// "zbierz szesnaście…" waits longer: the bot asks what, and the player answers once it has finished
// asking. In game the answer came 9–11 s after the question's start; 8 s missed it.
const COMPLETE_WINDOW_MS = 20000
const MAX_PARTS = 3

// Speech gets cut at short pauses: "Zbierz szesnaście" … "żelaza" arrive as two utterances.
// Each new text is decided on its own first; when that gives no command, or one that can't run
// yet (isIncomplete), it is joined to the previous fragment if that came recently, and decided again.
//   complete    — run it; whatever was pending is forgotten (a full command on its own always wins)
//   incomplete  — don't run it; remember it and let the caller ask for the rest
//   none        — not a command (yet); remember it in case the next fragment completes it
// decide(text) → actions, as from a decider.
class FragmentJoiner {
  constructor ({ decide, now = Date.now }) {
    this.decide = decide
    this.now = now
    this.pending = null // { text, parts, kind, at }
  }

  async handle (text) {
    const at = this.now()
    const pending = this.pending && at - this.pending.at <= windowFor(this.pending) ? this.pending : null
    this.pending = null

    let result = await this.attempt(text, 1)
    if (result.kind !== 'complete' && pending && pending.parts < MAX_PARTS) {
      const joined = await this.attempt(`${pending.text} ${text}`, pending.parts + 1)
      // a longer fragment that still says nothing is kept too: a third part may complete it
      if (joined.kind !== 'none' || result.kind === 'none') result = joined
    }
    if (result.kind !== 'complete') this.pending = { ...result, at }
    return result
  }

  // The last fragment was handled after all (by the LLM): don't join the next one to it.
  forget () {
    this.pending = null
  }

  async attempt (text, parts) {
    const actions = await this.decide(text)
    const kind = actions.length === 0 ? 'none' : actions.some(isIncomplete) ? 'incomplete' : 'complete'
    return { kind, text, parts, actions }
  }
}

function windowFor (pending) {
  return pending.kind === 'incomplete' ? COMPLETE_WINDOW_MS : JOIN_WINDOW_MS
}

module.exports = { FragmentJoiner, JOIN_WINDOW_MS, COMPLETE_WINDOW_MS, MAX_PARTS }
