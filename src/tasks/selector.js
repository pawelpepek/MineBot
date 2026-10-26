// Picks what the bot should be doing right now, in priority order
// (doc/architecture.md#priorities): bot safety → defending the player → current task → base mode.
// Pure function of a state snapshot, so it can be tested without a server.

const LOW_HEALTH = 6 // 3 hearts
const HUNGRY = 14 // below this the bot stops regenerating comfortably
const GUARD_RADIUS = 16 // farther from the owner than this, the bot can't help in time

// The hostile the bot should react to: one near itself, or one near the owner when the bot
// is close enough to help. Further away the player handles it and the bot keeps its task.
function pickThreat ({ nearBot, nearOwner, ownerDistance }) {
  if (nearBot) return nearBot
  return ownerDistance !== null && ownerDistance <= GUARD_RADIUS ? nearOwner : null
}

// state: {
//   health, food, hasFood,
//   danger,        // entity to flee from no matter what (warden), or null
//   threat,        // hostile near the bot or the owner, or null
//   threatClose,   // the threat is right next to the bot
//   defending,     // entity the bot is already fighting on its own (a DEFEND in progress), or null
//   fighting,      // a commanded attack is in progress
//   reflexesPaused,
//   task,          // head of the task queue, or null
//   base           // 'FOLLOW' or 'STAY'
// }
function selectBehavior (state) {
  if (state.danger) return { kind: 'FLEE', target: state.danger }
  const enemy = state.defending ?? state.threat
  if (enemy && state.health <= LOW_HEALTH) return { kind: 'FLEE', target: enemy }
  // A fight in progress continues even if the enemy steps outside the threat radius.
  if (state.defending) return { kind: 'DEFEND', target: state.defending }
  if (state.food < HUNGRY && state.hasFood && !state.threatClose) return { kind: 'EAT' }
  if (state.threat && !state.fighting && !state.reflexesPaused) return { kind: 'DEFEND', target: state.threat }
  if (state.task) return { kind: 'TASK', task: state.task }
  return { kind: state.base }
}

// Two selections with the same key mean "keep doing what you are doing".
function selectionKey (selection) {
  if (selection.task) return `TASK:${selection.task.id}`
  if (selection.target) return `${selection.kind}:${selection.target.id}`
  return selection.kind
}

module.exports = { selectBehavior, selectionKey, pickThreat, LOW_HEALTH, HUNGRY, GUARD_RADIUS }
