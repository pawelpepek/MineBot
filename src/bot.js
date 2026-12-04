const mineflayer = require('mineflayer')
const { pathfinder } = require('mineflayer-pathfinder')
const pvp = require('mineflayer-pvp').plugin
const { createSay, tellHeard } = require('./chat')
const { RuleDecider } = require('./decision/ruleDecider')
const { BasalDecider } = require('./decision/basalDecider')
const { LlmFallback, describeState } = require('./decision/llmFallback')
const { Dialogue } = require('./decision/dialogue')
const { attachDigLog } = require('./logging/digLog')
const { attachDigTime } = require('./world/digTime')
const { SituationShadow } = require('./decision/situationShadow')
const { TaskManager } = require('./tasks/taskManager')
const { CommandPipeline } = require('./commands/commandPipeline')
const { isLocatorReply } = require('./movement/ownerLocator')
const { ACTIONS } = require('./actions')
const collectBlock = require('mineflayer-collectblock').plugin
const { CompanionMovements, MiningMovements, FleeMovements } = require('./movement/movements')
const { fixPickaxeMaterials } = require('./world/blockData')
const { attachDoorHandler } = require('./movement/doors')
const { attachWaterHandler } = require('./movement/water')
const { attachHotFloor } = require('./movement/hotFloor')
const { attachDoorUnstick } = require('./movement/doorUnstick')
const { attachStuckWatch } = require('./movement/stuckWatch')
const { equipBestArmor } = require('./items/equipment')
const { makeSpace, tierOf, TIER } = require('./items/inventorySpace')
const { recordDeath, DeathSpots } = require('./memory/deathSpot')
const { attachHazardLog } = require('./logging/hazardLog')
const { loadLang } = require('./world/minecraftLang')
const { Places } = require('./memory/places')
const { PortalPairs, attachPortalMemory } = require('./memory/portalMemory')
const { HomeContents } = require('./memory/homeContents')
const { HomeGround } = require('./movement/homeGround')
const { LootMemory } = require('./memory/lootMemory')
const { ItemNames, useItemNames, itemNames } = require('./items/itemNames')
const { PlanStore } = require('./plans/planStore')
const { Planner, stepDoable, huntProblem } = require('./plans/planner')

const PICKUP_SETTLE_MS = 500
const PATH_THINK_MS = 20000 // pathfinder's default is 5000
const GIFT_RADIUS = 8 // a gift is handed over close by; a throw further off is not meant for the bot
const { ownerEntity, isThrownBy, distanceTo } = require('./world/world')

const places = new Places() // shared by reconnects: "tu jest kopalnia" survives them and restarts
const portals = new PortalPairs() // the same: nether portals it went through, both ends
const homes = new HomeContents() // what it saw in them, likewise
const deaths = new DeathSpots() // the same: where its things lie
const lootMemory = new LootMemory() // the same: chests it looked into on its trips
const plans = new PlanStore() // the same: plans of several steps, in data/plans/
const dialogue = new Dialogue() // the same: the last few minutes of talk with the player, for the LLM

// voice: the link to the voice service (src/net/voiceLink.js), or null when running without voice.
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
  const decider = config.decision.engine === 'basal'
    ? new BasalDecider({ owner: config.owner, url: config.decision.basalUrl, threshold: config.decision.threshold })
    : new RuleDecider({ owner: config.owner })
  // What neither Basal nor the rules understood goes to the local LLM, when "roles" give it a PC (or llm.url is set).
  const llm = config.llm?.url && config.llm.model
    ? new LlmFallback({ url: config.llm.url, model: config.llm.model, numCtx: config.llm.numCtx })
    : null
  llm?.warmUp()
  const movements = {} // companion (walking, no digging) and mining (Collect only), set on first spawn
  // The same LLM writes plans of several steps (src/plans/planner.js); without it there are none.
  const planner = llm
    ? new Planner({ url: config.llm.url, model: config.llm.model, numCtx: config.llm.numCtx, doable: step => stepDoable(bot.registry, step) && (huntProblem(bot, step) ?? true) })
    : null
  const homeGround = new HomeGround(bot, places) // never dug: no holes round the house
  const ctx = { bot, owner: config.owner, say, movements, places, portals, homes, deaths, lootMemory, plans, planner, homeGround } // shared with every behavior
  attachPortalMemory(bot, portals) // every crossing, however it got into the portal
  const tasks = new TaskManager(ctx)
  // Basal judges situations too, for now only into logs/situations.jsonl next to the rules' decision
  if (config.decision.engine === 'basal' && config.decision.shadowSituations) {
    const shadow = new SituationShadow({
      bot,
      owner: config.owner,
      url: config.decision.basalUrl,
      whereMob: e => tasks.whereMob(e),
      activity: () => tasks.describeWork()
    })
    tasks.observer = (state, selection) => shadow.observe(state, selection)
  }
  // what the logs say the bot was doing: the task's action, or the behavior's name
  const runningActivity = () => tasks.running?.task?.action ?? tasks.running?.constructor.name ?? null
  let firstSpawn = true
  let died = false

  bot.on('spawn', () => {
    if (firstSpawn) {
      firstSpawn = false
      if (!itemNames()) { // the game's Polish item names, downloaded once (src/world/minecraftLang.js)
        loadLang(bot.version).then(lang => {
          if (!lang) return
          useItemNames(new ItemNames(bot.registry, lang))
          console.log(`Item names: ${itemNames().entries.length} in Polish`)
        })
      }
      fixPickaxeMaterials(bot.registry) // ores were dug at bare-hand speed (src/world/blockData.js)
      movements.companion = new CompanionMovements(bot)
      movements.mining = new MiningMovements(bot)
      movements.flee = new FleeMovements(bot)
      for (const kind of [movements.companion, movements.mining, movements.flee]) kind.homeGround = homeGround
      bot.pathfinder.setMovements(movements.companion)
      // Out of time, pathfinder walks to the node nearest the goal as the crow flies, and a dead end
      // can be that: 29 blocks under a Nether portal, with a lava lake between, the bot stood still
      // for minutes, and Collect gave up ores ("Took to long to decide path to goal"). Measured there
      // (Nov 20): the way up took 9 s to find (16k nodes), 13.5 s with mining movements; at 5 s it
      // timed out. While it thinks it already walks the best path so far, so this delays nothing.
      bot.pathfinder.thinkTimeout = PATH_THINK_MS
      bot.pvp.movements = movements.companion // pvp otherwise chases with its own movements, which may dig
      bot.collectBlock.movements = null // collectblock would switch pathfinder to its own digging movements for good
      // here, not earlier: its physicsTick handler must run after pathfinder's
      attachWaterHandler(bot, { scaffold: movements.companion.scafoldingBlocks })
      attachDoorUnstick(bot) // same
      attachHotFloor(bot) // same: it sneaks only while pathfinder isn't moving the bot
      attachHazardLog(bot, { activity: runningActivity })
      attachDigLog(bot) // why digging fails: pathfinder swallows it
      ctx.stuckWatch = attachStuckWatch(bot, { say, activity: runningActivity }) // any stall, whatever the behavior
      attachDigTime(bot) // digging with an enchanted tool
      console.log(`Spawned on ${config.server.host}:${config.server.port} (${bot.version}) at ${bot.entity.position}`)
      say('greeting')
      equipBestArmor(bot).catch(err => console.log(`Equipping failed: ${err.message}`))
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
    deaths.add(ctx.lastDeath)
    console.log(`Died at ${ctx.lastDeath.position.floored()}${ctx.lastDeath.lost ? ' (items lost)' : ''}`)
    died = true
    tasks.reset()
  })

  // With the bot online the night only skips if it sleeps too, so it goes to bed with the owner.
  bot.on('entitySleep', entity => {
    if (entity.username === config.owner && !bot.isSleeping) tasks.handle([{ action: ACTIONS.SLEEP, params: {} }])
  })

  // An item the owner throws near the bot is a gift: go and pick it up.
  const seenItems = new Set()
  bot.on('itemDrop', item => {
    if (seenItems.has(item.id)) return // emitted again on every metadata update
    seenItems.add(item.id)
    const owner = ownerEntity(bot, config.owner)
    if (owner && isThrownBy(item, owner) && distanceTo(bot, item) <= GIFT_RADIUS) {
      tasks.handle([{ action: ACTIONS.PICK_UP, params: { entityId: item.id } }])
    }
  })
  bot.on('entityGone', entity => seenItems.delete(entity.id))

  // Armor and a shield it picks up go on straight away, if they beat what it wears.
  // The inventory slot is updated a moment after the pickup, hence the delay.
  // When the inventory is nearly full, the least valuable stacks go (src/items/inventorySpace.js) —
  // never what a running Collect is gathering (ctx.collecting).
  bot.on('playerCollect', (collector, collected) => {
    if (collector !== bot.entity) return
    // what was just picked up decides what may go: cobblestone from tunnelling only pushes out junk
    const picked = collected.getDroppedItem?.()?.name
    const forTier = picked ? tierOf(picked) : TIER.valuable
    setTimeout(() => {
      equipBestArmor(bot)
        .then(count => { if (count > 0) say('wearing') })
        .then(() => makeSpace(bot, { owner: config.owner, keep: ctx.collecting ?? new Set(), forTier }))
        .then(dropped => { if (dropped.length > 0) say('droppingJunk') })
        .catch(err => console.log(`Equipping or making space failed: ${err.message}`))
    }, PICKUP_SETTLE_MS)
  })

  const commands = new CommandPipeline({
    owner: config.owner,
    decider,
    llm,
    dialogue,
    tasks,
    say,
    describeGame: () => describeState({ activity: tasks.describe(), health: bot.health, food: bot.food, isDay: bot.time?.isDay }),
    showHeard: (text, understood, decision) => tellHeard(bot, config.owner, text, understood, decision)
  })

  bot.on('chat', (username, message) => {
    if (username !== bot.username) commands.handle('chat', username, message).catch(err => console.log(`Command failed: ${err.message}`))
  })

  voice?.setUtteranceHandler(async (text, { mode, recognizeSeconds }) => {
    console.log(`[voice] ${text}${recognizeSeconds !== undefined ? ` (recognized in ${recognizeSeconds} s)` : ''}`)
    if (bot.entity) await commands.handleSpeech(text, mode)
  })

  bot.on('messagestr', (message, position) => {
    if (position !== 'game_info' && !isLocatorReply(message)) console.log(`[chat] ${message}`)
  })

  bot.on('kicked', reason => console.log('Kicked:', typeof reason === 'string' ? reason : JSON.stringify(reason)))
  bot.on('error', err => console.log('Error:', err.message))
  bot.on('end', reason => {
    tasks.stop()
    console.log('Disconnected:', reason)
  })

  return bot
}

module.exports = { createBot }
