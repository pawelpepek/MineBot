// Action vocabulary: the leaves of the command tree (doc/command-tree.md#action-vocabulary).
// Commands, deciders and the task manager only ever deal in these names.
const ACTIONS = Object.freeze({
  FOLLOW: 'FOLLOW',
  STOP: 'STOP',
  COME_HERE: 'COME_HERE',
  STAY: 'STAY',
  ATTACK_NEAREST: 'ATTACK_NEAREST',
  DEFEND_PLAYER: 'DEFEND_PLAYER',
  FLEE: 'FLEE',
  PICK_UP: 'PICK_UP',
  COLLECT: 'COLLECT',
  HARVEST: 'HARVEST',
  GIVE: 'GIVE',
  CRAFT: 'CRAFT',
  EQUIP_BEST: 'EQUIP_BEST',
  REPORT_INVENTORY: 'REPORT_INVENTORY',
  STATUS: 'STATUS',
  SMELT: 'SMELT',
  STORE: 'STORE',
  // from the chests of a home it knows (src/memory/homeContents.js); only the rules pick it, and plans
  TAKE_FROM_CHEST: 'TAKE_FROM_CHEST',
  SET_CHEST: 'SET_CHEST',
  // the metal smelter the player built (src/items/smelter.js): showing its chests, and filling them
  SET_SMELTER: 'SET_SMELTER',
  SERVE_SMELTER: 'SERVE_SMELTER',
  // mending the pickaxe on an anvil the player showed (src/behaviors/repairPickaxe.js); only the rules pick these
  SET_ANVIL: 'SET_ANVIL',
  REPAIR_PICKAXE: 'REPAIR_PICKAXE',
  GO_TO: 'GO_TO',
  SHOOT_BOW: 'SHOOT_BOW',
  RECOVER_ITEMS: 'RECOVER_ITEMS',
  LOOT_CHESTS: 'LOOT_CHESTS', // a trip out for the world's chests (src/behaviors/lootChests.js)
  SET_SPAWN: 'SET_SPAWN',
  SET_MINE: 'SET_MINE',
  SET_HOME: 'SET_HOME',
  SURVEY_HOME: 'SURVEY_HOME', // queued on coming home; nobody asks for it
  GO_HOME: 'GO_HOME',
  LEAD_HOME: 'LEAD_HOME',
  SLEEP: 'SLEEP',
  // "jak zrobić kompostownik?": answered from the game's recipes; only the rules and the LLM pick it
  RECIPE: 'RECIPE',
  // plans of several steps (src/plans/, doc/agent.md); only the rules pick these, Basal doesn't ask about them
  PLAN: 'PLAN',
  RESUME_PLAN: 'RESUME_PLAN',
  LIST_PLANS: 'LIST_PLANS',
  DROP_PLAN: 'DROP_PLAN'
})

module.exports = { ACTIONS }
