// Picks what the bot should be doing right now, in priority order
// (doc/architecture.md#priorities): bot safety → defending the player → current task → base mode.
// Pure function of a state snapshot, so it can be tested without a server.

const LOW_HEALTH = 10 // 5 hearts: at 3 the bot used to die while running away
const MAX_HEALTH = 20
const HUNGRY = 14
const REGEN_FOOD = 18 // health comes back only with the food bar at 18 or more
const MELEE_CLOSE = 4 // a hand-to-hand mob this close catches up with a fleeing bot: fight it
const KEEP_FIGHTING = 8 // once fighting it, the bot stands its ground while the mob is within this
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
//   enemyDistance, // how far the enemy (defending ?? threat) is, or null
//   enemyMelee,    // the enemy fights hand to hand (src/world.js isMelee)
//   defending,     // entity the bot is already fighting on its own (a DEFEND in progress), or null
//   fighting,      // a commanded attack is in progress
//   reflexesPaused,
//   task,          // head of the task queue, or null
//   base           // 'FOLLOW' or 'STAY'
// }
function selectBehavior (state) {
  if (state.danger) return { kind: 'FLEE', target: state.danger }
  const enemy = state.defending ?? state.threat
  if (enemy && state.health <= LOW_HEALTH) {
    // Hurt: get away — unless the mob fights hand to hand and is already on the bot. A spider is
    // faster than the bot and a zombie hits its back; in game the bot died fleeing every time.
    const reach = state.defending === enemy ? KEEP_FIGHTING : MELEE_CLOSE
    const standGround = state.enemyMelee && state.enemyDistance !== null && state.enemyDistance < reach
    return { kind: standGround ? 'DEFEND' : 'FLEE', target: enemy }
  }
  // A fight in progress continues even if the enemy steps outside the threat radius.
  if (state.defending) return { kind: 'DEFEND', target: state.defending }
  // Eats when hungry, and when hurt with too little food to heal: in game the bot sat at 1 heart
  // with a food bar of 16 for minutes and was shot dead going back into a cave.
  const hurt = state.health < MAX_HEALTH && state.food < REGEN_FOOD
  if ((state.food < HUNGRY || hurt) && state.hasFood && !state.threatClose) return { kind: 'EAT' }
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

module.exports = { selectBehavior, selectionKey, pickThreat, LOW_HEALTH, HUNGRY, REGEN_FOOD, MELEE_CLOSE, KEEP_FIGHTING, GUARD_RADIUS }
