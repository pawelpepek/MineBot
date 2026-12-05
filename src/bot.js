const mineflayer = require('mineflayer')
const { pathfinder } = require('mineflayer-pathfinder')
const pvp = require('mineflayer-pvp').plugin
const collectBlock = require('mineflayer-collectblock').plugin
const { createSay, tellHeard } = require('./chat')
const { RuleDecider } = require('./decision/ruleDecider')
const { BasalDecider } = require('./decision/basalDecider')
const { LlmFallback, describeState } = require('./decision/llmFallback')
const { Dialogue } = require('./decision/dialogue')
const { SituationShadow } = require('./decision/situationShadow')
const { attachDigLog } = require('./logging/digLog')
const { attachHazardLog } = require('./logging/hazardLog')
const { attachDigTime } = require('./world/digTime')
const { fixPickaxeMaterials } = require('./world/blockData')
const { loadLang } = require('./world/minecraftLang')
const { TaskManager } = require('./tasks/taskManager')
const { CommandPipeline } = require('./commands/commandPipeline')
const { ACTIONS } = require('./actions')
const { isLocatorReply } = require('./movement/ownerLocator')
const { setUpMovements } = require('./movement/movements')
const { attachDoorHandler } = require('./movement/doors')
const { attachWaterHandler } = require('./movement/water')
const { attachHotFloor } = require('./movement/hotFloor')
const { attachDoorUnstick } = require('./movement/doorUnstick')
const { attachStuckWatch } = require('./movement/stuckWatch')
const { HomeGround } = require('./movement/homeGround')
const { equipBestArmor } = require('./items/equipment')
const { attachGiftPickup, attachPickupCare } = require('./items/pickups')
const { ItemNames, useItemNames, itemNames } = require('./items/itemNames')
const { recordDeath, DeathSpots } = require('./memory/deathSpot')
const { Places } = require('./memory/places')
const { PortalPairs, attachPortalMemory } = require('./memory/portalMemory')
const { HomeContents } = require('./memory/homeContents')
const { LootMemory } = require('./memory/lootMemory')
const { PlanStore } = require('./plans/planStore')
const { Planner, stepDoable, huntProblem } = require('./plans/planner')

const places = new Places() // shared by reconnects: "tu jest kopalnia" survives them and restarts
const portals = new PortalPairs() // the same: nether portals it went through, both ends
const homes = new HomeContents() // what it saw in them, likewise
const deaths = new DeathSpots() // the same: where its things lie
const lootMemory = new LootMemory() // the same: chests it looked into on its trips
const plans = new PlanStore() // the same: plans of several steps, in data/plans/
const dialogue = new Dialogue() // the same: the last few minutes of talk with the player, for the LLM

// Connects the bot and puts its parts together. voice: the link to the voice service
// (src/net/voiceLink.js), or null when running without voice.
function createBot (config, voice = null) {
  const bot = mineflayer.createBot({
    host: config.server.host,
    port: config.server.port,
    version: config.server.version,
    username: config.bot.username,
    auth: 'offline'
  })
  bot.loadPlugin(pathfinder)
  bot.loadPlugin(pvp)
  bot.loadPlugin(collectBlock)
  attachDoorHandler(bot)

  // Everything the bot says is part of the conversation the LLM sees (src/decision/dialogue.js).
  const say = createSay(bot, (key, text) => {
    dialogue.add('bot', text)
    voice?.say(key, text)
  })
  const llm = createLlm(config)
  // The same LLM writes plans of several steps (src/plans/planner.js); without it there are none.
  const planner = llm
    ? new Planner({ url: config.llm.url, model: config.llm.model, numCtx: config.llm.numCtx, doable: step => stepDoable(bot.registry, step) && (huntProblem(bot, step) ?? true) })
    : null
  const movements = {} // companion, mining, flee: made on the first spawn (setUpMovements)
  const homeGround = new HomeGround(bot, places) // never dug: no holes round the house
  const ctx = { bot, owner: config.owner, say, movements, places, portals, homes, deaths, lootMemory, plans, planner, homeGround } // shared with every behavior
  attachPortalMemory(bot, portals) // every crossing, however it got into the portal
  const tasks = new TaskManager(ctx)
  if (config.decision.engine === 'basal' && config.decision.shadowSituations) shadowSituations(bot, config, tasks)

  attachLifecycle(bot, { config, ctx, tasks })
  // With the bot online the night only skips if it sleeps too, so it goes to bed with the owner.
  bot.on('entitySleep', entity => {
    if (entity.username === config.owner && !bot.isSleeping) tasks.handle([{ action: ACTIONS.SLEEP, params: {} }])
  })
  attachGiftPickup(bot, { owner: config.owner, onGift: item => tasks.handle([{ action: ACTIONS.PICK_UP, params: { entityId: item.id } }]) })
  attachPickupCare(bot, { owner: config.owner, say, keep: () => ctx.collecting })

  const commands = new CommandPipeline({
    owner: config.owner,
    decider: createDecider(config),
    llm,
    dialogue,
    tasks,
    say,
    describeGame: () => describeState({ activity: tasks.describe(), health: bot.health, food: bot.food, isDay: bot.time?.isDay }),
    showHeard: (text, understood, decision) => tellHeard(bot, config.owner, text, understood, decision)
  })
  listenForCommands(bot, commands, voice)
  attachConnectionLog(bot, tasks)
  return bot
}

// What reads the player's commands: the rules, or Basal over them.
function createDecider (config) {
  return config.decision.engine === 'basal'
    ? new BasalDecider({ owner: config.owner, url: config.decision.basalUrl, threshold: config.decision.threshold })
    : new RuleDecider({ owner: config.owner })
}

// What neither Basal nor the rules understood goes to the local LLM, when "roles" give it a PC (or
// llm.url is set). → the fallback, or null.
function createLlm (config) {
  if (!config.llm?.url || !config.llm.model) return null
  const llm = new LlmFallback({ url: config.llm.url, model: config.llm.model, numCtx: config.llm.numCtx })
  llm.warmUp()
  return llm
}

// Basal judges situations too, for now only into logs/situations.jsonl next to the rules' decision.
function shadowSituations (bot, config, tasks) {
  const shadow = new SituationShadow({
    bot,
    owner: config.owner,
    url: config.decision.basalUrl,
    whereMob: e => tasks.whereMob(e),
    activity: () => tasks.describeWork()
  })
  tasks.observer = (state, selection) => shadow.observe(state, selection)
}

// Spawning, dying and coming back: the first spawn sets the bot up, each spawn starts the task manager,
// death resets it, and the respawn says where its things lie.
function attachLifecycle (bot, { config, ctx, tasks }) {
  const { say } = ctx
  let firstSpawn = true
  let died = false
  bot.on('spawn', () => {
    if (firstSpawn) {
      firstSpawn = false
      setUp(bot, { config, ctx, tasks })
    }
    if (died) {
      died = false
      say('respawned')
      const { position, lost } = ctx.lastDeath
      if (lost) say('itemsLost')
      else say('deathSpot', position.floored())
    }
    tasks.start()
  })
  bot.on('death', () => {
    ctx.lastDeath = recordDeath(bot) // for "wróć po rzeczy"
    ctx.deaths.add(ctx.lastDeath)
    console.log(`Died at ${ctx.lastDeath.position.floored()}${ctx.lastDeath.lost ? ' (items lost)' : ''}`)
    died = true
    tasks.reset()
  })
}

// Once the registry is known (the first spawn): item names, movements, and the handlers that run on
// every physics tick — attached here, not earlier, so they run after pathfinder's.
function setUp (bot, { config, ctx, tasks }) {
  const { say } = ctx
  loadItemNames(bot)
  fixPickaxeMaterials(bot.registry) // ores were dug at bare-hand speed (src/world/blockData.js)
  setUpMovements(bot, ctx.movements, ctx.homeGround)
  // what the logs say the bot was doing: the task's action, or the behavior's name
  const activity = () => tasks.running?.task?.action ?? tasks.running?.constructor.name ?? null
  attachWaterHandler(bot, { scaffold: ctx.movements.companion.scafoldingBlocks })
  attachDoorUnstick(bot)
  attachHotFloor(bot) // it sneaks only while pathfinder isn't moving the bot
  attachHazardLog(bot, { activity })
  attachDigLog(bot) // why digging fails: pathfinder swallows it
  ctx.stuckWatch = attachStuckWatch(bot, { say, activity }) // any stall, whatever the behavior
  attachDigTime(bot) // digging with an enchanted tool
  console.log(`Spawned on ${config.server.host}:${config.server.port} (${bot.version}) at ${bot.entity.position}`)
  say('greeting')
  equipBestArmor(bot).catch(err => console.log(`Equipping failed: ${err.message}`))
}

// The game's Polish item names, downloaded once (src/world/minecraftLang.js), kept across reconnects.
function loadItemNames (bot) {
  if (itemNames()) return
  loadLang(bot.version).then(lang => {
    if (!lang) return
    useItemNames(new ItemNames(bot.registry, lang))
    console.log(`Item names: ${itemNames().entries.length} in Polish`)
  })
}

// Commands from the chat (anyone's but the bot's own) and from the voice service.
function listenForCommands (bot, commands, voice) {
  bot.on('chat', (username, message) => {
    if (username !== bot.username) commands.handle('chat', username, message).catch(err => console.log(`Command failed: ${err.message}`))
  })
  voice?.setUtteranceHandler(async (text, { mode, recognizeSeconds }) => {
    console.log(`[voice] ${text}${recognizeSeconds !== undefined ? ` (recognized in ${recognizeSeconds} s)` : ''}`)
    if (bot.entity) await commands.handleSpeech(text, mode)
  })
}

function attachConnectionLog (bot, tasks) {
  bot.on('messagestr', (message, position) => {
    if (position !== 'game_info' && !isLocatorReply(message)) console.log(`[chat] ${message}`)
  })
  bot.on('kicked', reason => console.log('Kicked:', typeof reason === 'string' ? reason : JSON.stringify(reason)))
  bot.on('error', err => console.log('Error:', err.message))
  bot.on('end', reason => {
    tasks.stop()
    console.log('Disconnected:', reason)
  })
}

module.exports = { createBot }
