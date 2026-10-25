const { parseCommand } = require('../commands/chatParser')

// Rule-based implementation of the decision interface (doc/architecture.md#layers):
// decide(input, state) → actions[]. Basal gets the same interface in stage 3.
class RuleDecider {
  constructor ({ owner }) {
    this.owner = owner
  }

  // The rules can't tell conversation from a missed command.
  wasSmallTalk () {
    return false
  }

  // input: { source: 'chat', username, text }
  decide (input, state) {
    if (input.username !== this.owner) return []
    const command = parseCommand(input.text)
    return command ? [command] : []
  }
}

module.exports = { RuleDecider }
