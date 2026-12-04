// Picks what the bot should be doing right now, in priority order
// (doc/architecture.md#priorities): bot safety → defending the player → current task → base mode.
// Pure function of a state snapshot, so it can be tested without a server.

// What selectBehavior() picks (selection.kind); besides these, the base mode itself (ACTIONS.FOLLOW or ACTIONS.STAY).
const KINDS = Object.freeze({ FLEE: 'FLEE', BLOCK: 'BLOCK', DEFEND: 'DEFEND', EAT: 'EAT', WAIT: 'WAIT', ESCAPE: 'ESCAPE', TASK: 'TASK' })

const LOW_HEALTH = 10 // 5 hearts: at 3 the bot used to die while running away
const MAX_HEALTH = 20
const HUNGRY = 14
const REGEN_FOOD = 18 // health comes back only with the food bar at 18 or more
const MELEE_CLOSE = 4 // a hand-to-hand mob this close catches up with a fleeing bot: fight it
const KEEP_FIGHTING = 8 // once fighting it, the bot stands its ground while the mob is within this
const GUARD_RADIUS = 16 // farther from the owner than this, the bot can't help in time
const ARMORED = 6 // armor points: an iron chestplate, or nearly a full leather set
const THREAT_RADIUS_BOT = 8 // a hostile this close to the bot is its own problem, not only the owner's

// The hostile the bot should react to: one near itself, or one near the owner when the bot
// is close enough to help. Further away the player handles it and the bot keeps its task.
function pickThreat ({ nearBot, nearOwner, ownerDistance }) {
  if (nearBot) return nearBot
  return ownerDistance !== null && ownerDistance <= GUARD_RADIUS ? nearOwner : null
}

// What the bot does about a hostile when nothing more urgent is going on, by its gear. In game
// it ran to the owner's fights with bare hands and died: only a bot with a weapon and armor picks
// fights. Without armor it fights only a hand-to-hand mob that is already on it and runs from
// archers; without a weapon it runs from anything near itself. A mob only near the owner is left
// to the owner unless the bot is ready. null: carry on with the task.
function reactToThreat (state) {
  if (state.armed && state.armor >= ARMORED) return { kind: KINDS.DEFEND, target: state.threat }
  if (!state.threatNearBot) return null
  if (!state.armed || !state.enemyMelee) return { kind: KINDS.FLEE, target: state.threat }
  return state.enemyDistance !== null && state.enemyDistance < MELEE_CLOSE ? { kind: KINDS.DEFEND, target: state.threat } : null
}

// state: {
//   health, food, hasFood,
//   armed,         // has a sword or axe (src/items/equipment.js combatGear)
//   armor,         // armor points it wears
//   danger,        // entity to flee from no matter what (warden, creeper), or null
//   canBlock,      // the danger is a creeper and the bot has a shield: it blocks instead of running
//   threat,        // hostile near the bot or the owner, or null
//   threatNearBot, // the threat is near the bot itself, not only near the owner
//   threatClose,   // the threat is right next to the bot
//   enemyDistance, // how far the enemy (defending ?? threat) is, or null
//   enemyMelee,    // the enemy fights hand to hand (src/world/world.js isMelee)
//   defending,     // entity the bot is already fighting on its own (a DEFEND in progress), or null
//   fighting,      // a commanded attack is in progress
//   reflexesPaused,
//   blockedBy,     // a creeper it keeps running from on the way: it waits for it to go, or null
//   stuck,         // it stalled and a rung of the escape ladder waits (src/movement/stuckWatch.js)
//   task,          // head of the task queue, or null
//   base           // 'FOLLOW' or 'STAY'
// }
function selectBehavior (state) {
  // A shield takes a creeper's whole blast from the front; running only puts it off (Nov 20).
  if (state.danger) return { kind: state.canBlock ? KINDS.BLOCK : KINDS.FLEE, target: state.danger }
  const enemy = state.defending ?? state.threat
  if (enemy && state.health <= LOW_HEALTH) {
    // Hurt: get away — unless the mob fights hand to hand and is already on the bot. A spider is
    // faster than the bot and a zombie hits its back; in game the bot died fleeing every time.
    // With bare hands it can't win anyway, so it runs.
    const reach = state.defending === enemy ? KEEP_FIGHTING : MELEE_CLOSE
    const standGround = state.armed && state.enemyMelee && state.enemyDistance !== null && state.enemyDistance < reach
    return { kind: standGround ? KINDS.DEFEND : KINDS.FLEE, target: enemy }
  }
  // A fight in progress continues even if the enemy steps outside the threat radius.
  if (state.defending) return { kind: KINDS.DEFEND, target: state.defending }
  // Eats when hungry, and when hurt with too little food to heal: in game the bot sat at 1 heart
  // with a food bar of 16 for minutes and was shot dead going back into a cave.
  const hurt = state.health < MAX_HEALTH && state.food < REGEN_FOOD
  if ((state.food < HUNGRY || hurt) && state.hasFood && !state.threatClose) return { kind: KINDS.EAT }
  const reaction = state.threat && !state.fighting && !state.reflexesPaused ? reactToThreat(state) : null
  if (reaction) return reaction
  // Going on would walk it straight back to the creeper it just ran from: in game it ran and came
  // back 75 times in eight minutes, shouting "Uciekam!" every time (Nov 1).
  if (state.blockedBy && (state.task || state.base === 'FOLLOW')) return { kind: KINDS.WAIT, target: state.blockedBy }
  // Stalled on the way: a rung of the escape ladder, then the task (or following) starts again.
  if (state.stuck) return { kind: KINDS.ESCAPE }
  if (state.task) return { kind: KINDS.TASK, task: state.task }
  return { kind: state.base }
}

// Two selections with the same key mean "keep doing what you are doing".
function selectionKey (selection) {
  if (selection.task) return `TASK:${selection.task.id}`
  if (selection.target) return `${selection.kind}:${selection.target.id}`
  return selection.kind
}

module.exports = { KINDS, selectBehavior, selectionKey, pickThreat, LOW_HEALTH, HUNGRY, REGEN_FOOD, MELEE_CLOSE, KEEP_FIGHTING, GUARD_RADIUS, ARMORED, THREAT_RADIUS_BOT }
