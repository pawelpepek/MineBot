const { ACTIONS } = require('../actions')
const { logCommand } = require('../logging/commandLog')
const { FragmentJoiner } = require('./fragments')

// The way from what the player typed or said to what the bot does: joining fragments of speech,
// the deciders, the LLM for what they didn't understand, the command log, the conversation the LLM
// sees, and the task manager.
// Speech is cut at short pauses ("Zbierz szesnaście" … "żelaza"): each source has a joiner that
// puts fragments back together, and holds back a command that can't run yet (src/commands/fragments.js).
class CommandPipeline {
  // llm: src/decision/llmFallback.js, or null without one; describeGame() → the state the LLM is
  // told; showHeard(text, understood, decision) shows the owner what the voice service heard.
  constructor ({ owner, decider, llm = null, dialogue, tasks, say, describeGame, showHeard, log = logCommand }) {
    Object.assign(this, { owner, decider, llm, dialogue, tasks, say, describeGame, showHeard, log })
    this.fragments = {}
    this.commandsRun = 0 // an LLM answer that arrives after a newer command ran (a "stój" meanwhile) is dropped
  }

  // → { kind: 'complete' | 'incomplete' | 'none', text (joined, if it was), actions, llm (its answer, if asked) }
  // onAskingLlm(text): called just before the LLM is asked, which takes 1–3 s.
  async handle (source, username, text, { onAskingLlm = () => {} } = {}) {
    if (username !== this.owner) return { kind: 'none', text, actions: [] }
    this.fragments[source] ??= new FragmentJoiner({ decide: joined => this.decider.decide({ source, username, text: joined }, {}) })
    let result = await this.fragments[source].handle(text)
    if (result.kind === 'complete') this.commandsRun++
    if (result.kind === 'none' && this.llm) {
      onAskingLlm(result.text)
      result = await this.askLlm(source, result)
    }
    this.record(source, username, text, result)
    // what was meant for the bot joins the conversation, before its answer; room talk doesn't
    if (result.kind !== 'none' || result.llm?.forBot) this.dialogue.add('player', result.text)
    if (result.kind === 'complete') this.tasks.handle(result.actions)
    if (result.kind === 'incomplete') this.say(result.actions[0].action === ACTIONS.GIVE ? 'whatToGive' : 'whatToCollect')
    if (result.llm?.reply) this.say('llmReply', result.llm.reply)
    return result
  }

  async askLlm (source, result) {
    const before = this.commandsRun
    const answer = await this.llm.decide(result.text, this.describeGame(), this.dialogue.recent())
    if (!answer || this.commandsRun !== before) return result
    if (answer.forBot) this.fragments[source].forget() // handled: the next fragment starts afresh
    if (answer.actions.length === 0) return { ...result, llm: answer }
    this.commandsRun++
    return { ...result, kind: 'complete', actions: answer.actions, llm: answer }
  }

  record (source, username, text, result) {
    const [first = {}] = result.actions
    this.log({
      source,
      username,
      text,
      joined: result.text !== text ? result.text : undefined,
      incomplete: result.kind === 'incomplete' || undefined,
      actions: result.actions.map(a => a.action),
      decidedBy: first.decidedBy,
      basalChoice: first.basalChoice,
      confidence: first.confidence,
      llmCommand: first.llmCommand,
      llm: result.llm && { forBot: result.llm.forBot, reply: result.llm.reply || undefined, ms: result.llm.ms }
    })
  }

  // Speech counts as the owner's: the voice service runs on the owner's PC.
  // With push-to-talk every utterance is meant for the bot, so it says when it didn't understand;
  // when always listening it hears conversation too, and stays quiet about anything that isn't a command.
  async handleSpeech (text, mode) {
    const pushToTalk = mode === 'push-to-talk'
    // With push-to-talk every utterance is for the bot, so what it heard is shown before the LLM
    // thinks it over, not 1–3 s later with the answer (Nov 4). Always listening, it waits: whether
    // it was room talk, to keep out of the chat, is the LLM's to say.
    let shown = false
    const onAskingLlm = heard => {
      if (!pushToTalk) return
      this.showHeard(heard, true, 'llm…')
      shown = true
    }
    try {
      const { kind, text: understood, actions, llm: answer } = await this.handle('voice', this.owner, text, { onAskingLlm })
      const handled = kind !== 'none' || Boolean(answer?.reply)
      // Always-on listening hears the room; what the LLM (or, without it, a confident Basal UNKNOWN)
      // takes for talk that isn't meant for the bot stays out of the chat.
      const smallTalk = answer ? !answer.forBot : this.decider.wasSmallTalk()
      if (!shown && (handled || pushToTalk || !smallTalk)) {
        this.showHeard(kind === 'none' ? text : understood, handled, describeDecision(actions[0] ?? (answer && { decidedBy: 'llm' })))
      }
      if (!handled && pushToTalk) this.say('didntUnderstand')
    } catch (err) {
      console.log(`Voice command failed: ${err.stack}`)
    }
  }
}

// "basal 0.91" / "reguły" / "llm" — shown next to what was heard, so it's visible in game who decided.
function describeDecision (action) {
  if (!action?.decidedBy) return null
  if (action.decidedBy === 'llm') return 'llm'
  return action.decidedBy === 'basal' ? `basal ${action.confidence}` : 'reguły'
}

module.exports = { CommandPipeline }
