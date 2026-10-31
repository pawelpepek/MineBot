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
  SET_CHEST: 'SET_CHEST',
  GO_TO: 'GO_TO',
  SHOOT_BOW: 'SHOOT_BOW',
  RECOVER_ITEMS: 'RECOVER_ITEMS',
  SET_SPAWN: 'SET_SPAWN',
  SET_MINE: 'SET_MINE',
  SET_HOME: 'SET_HOME',
  GO_HOME: 'GO_HOME',
  LEAD_HOME: 'LEAD_HOME',
  SLEEP: 'SLEEP'
})

module.exports = { ACTIONS }
