const mineflayer = require('mineflayer')
const { pathfinder } = require('mineflayer-pathfinder')
const pvp = require('mineflayer-pvp').plugin
const { createSay, tellHeard } = require('./chat')
const { RuleDecider } = require('./decision/ruleDecider')
const { BasalDecider } = require('./decision/basalDecider')
const { LlmFallback, describeState } = require('./decision/llmFallback')
const { Dialogue } = require('./decision/dialogue')
const { attachDigLog } = require('./digLog')
const { attachDigTime } = require('./digTime')
const { SituationShadow } = require('./decision/situationShadow')
const { TaskManager } = require('./tasks/taskManager')
const { logCommand } = require('./commandLog')
const { FragmentJoiner } = require('./commands/fragments')
const { isLocatorReply } = require('./ownerLocator')
const { ACTIONS } = require('./actions')
const collectBlock = require('mineflayer-collectblock').plugin
const { CompanionMovements, MiningMovements, FleeMovements } = require('./movements')
const { fixPickaxeMaterials } = require('./blockData')
const { attachDoorHandler } = require('./doors')
const { attachWaterHandler } = require('./water')
const { attachDoorUnstick } = require('./doorUnstick')
const { equipBestArmor } = require('./equipment')
const { makeSpace, tierOf, TIER } = require('./inventorySpace')
const { recordDeath, DeathSpots } = require('./deathSpot')
const { attachHazardLog } = require('./hazardLog')
const { loadLang } = require('./minecraftLang')
const { Places } = require('./places')
const { HomeContents } = require('./homeContents')
const { ItemNames, useItemNames, itemNames } = require('./itemNames')
const { PlanStore } = require('./plans/planStore')
const { Planner, stepDoable, huntProblem } = require('./plans/planner')

const PICKUP_SETTLE_MS = 500
const GIFT_RADIUS = 8 // a gift is handed over close by; a throw further off is not meant for the bot
const { ownerEntity, isThrownBy, distanceTo } = require('./world')

const places = new Places() // shared by reconnects: "tu jest kopalnia" survives them and restarts
const homes = new HomeContents() // what it saw in them, likewise
const deaths = new DeathSpots() // the same: where its things lie
const plans = new PlanStore() // the same: plans of several steps, in data/plans/
const dialogue = new Dialogue() // the same: the last few minutes of talk with the player, for the LLM

// voice: the link to the voice service (src/voiceLink.js), or null when running without voice.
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
  const ctx = { bot, owner: config.owner, say, movements, places, homes, deaths, plans, planner } // shared with every behavior
  const tasks = new TaskManager(ctx)
  // Basal judges situations too, for now only into logs/situations.jsonl next to the rules' decision
  if (config.decision.engine === 'basal' && config.decision.shadowSituations) {
    const shadow = new SituationShadow({ bot, owner: config.owner, url: config.decision.basalUrl, activity: () => tasks.describeWork() })
    tasks.observer = (state, selection) => shadow.observe(state, selection)
  }
  let firstSpawn = true
  let died = false

  bot.on('spawn', () => {
    if (firstSpawn) {
      firstSpawn = false
      if (!itemNames()) { // the game's Polish item names, downloaded once (src/minecraftLang.js)
        loadLang(bot.version).then(lang => {
          if (!lang) return
          useItemNames(new ItemNames(bot.registry, lang))
          console.log(`Item names: ${itemNames().entries.length} in Polish`)
        })
      }
      fixPickaxeMaterials(bot.registry) // ores were dug at bare-hand speed (src/blockData.js)
      movements.companion = new CompanionMovements(bot)
      movements.mining = new MiningMovements(bot)
      movements.flee = new FleeMovements(bot)
      bot.pathfinder.setMovements(movements.companion)
      bot.pvp.movements = movements.companion // pvp otherwise chases with its own movements, which may dig
      bot.collectBlock.movements = null // collectblock would switch pathfinder to its own digging movements for good
      // here, not earlier: its physicsTick handler must run after pathfinder's
      attachWaterHandler(bot, { scaffold: movements.companion.scafoldingBlocks })
      attachDoorUnstick(bot) // same
      attachHazardLog(bot, { activity: () => tasks.running?.task?.action ?? tasks.running?.constructor.name ?? null })
      attachDigLog(bot) // why digging fails: pathfinder swallows it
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
  // When the inventory is nearly full, the least valuable stacks go (src/inventorySpace.js) —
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

  // logMisses: whether text that isn't a command is logged too (not for always-on listening,
  // which hears everything said in the room).
  // Speech is cut at short pauses ("Zbierz szesnaście" … "żelaza"): each source has a joiner that
  // puts fragments back together, and holds back a command that can't run yet (src/commands/fragments.js).
  const fragments = {}
  let commandsRun = 0 // an LLM answer that arrives after a newer command ran (a "stój" meanwhile) is dropped

  // → { kind: 'complete' | 'incomplete' | 'none', text (joined, if it was), actions, llm (its answer, if asked) }
  // onAskingLlm(text): called just before the LLM is asked, which takes 1–3 s.
  async function handleCommand (source, username, text, { onAskingLlm = () => {} } = {}) {
    if (username !== config.owner) return { kind: 'none', text, actions: [] }
    fragments[source] ??= new FragmentJoiner({ decide: joined => decider.decide({ source, username, text: joined }, {}) })
    let result = await fragments[source].handle(text)
    if (result.kind === 'complete') commandsRun++
    if (result.kind === 'none' && llm) {
      onAskingLlm(result.text)
      result = await askLlm(source, result)
    }
    const [first = {}] = result.actions
    logCommand({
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
    // what was meant for the bot joins the conversation, before its answer; room talk doesn't
    if (result.kind !== 'none' || result.llm?.forBot) dialogue.add('player', result.text)
    if (result.kind === 'complete') tasks.handle(result.actions)
    if (result.kind === 'incomplete') say(result.actions[0].action === ACTIONS.GIVE ? 'whatToGive' : 'whatToCollect')
    if (result.llm?.reply) say('llmReply', result.llm.reply)
    return result
  }

  async function askLlm (source, result) {
    const before = commandsRun
    const state = describeState({ activity: tasks.describe(), health: bot.health, food: bot.food, isDay: bot.time?.isDay })
    const answer = await llm.decide(result.text, state, dialogue.recent())
    if (!answer || commandsRun !== before) return result
    if (answer.forBot) fragments[source].forget() // handled: the next fragment starts afresh
    if (answer.actions.length === 0) return { ...result, llm: answer }
    commandsRun++
    return { ...result, kind: 'complete', actions: answer.actions, llm: answer }
  }

  bot.on('chat', (username, message) => {
    if (username !== bot.username) handleCommand('chat', username, message).catch(err => console.log(`Command failed: ${err.message}`))
  })

  // Speech counts as the owner's: the voice service runs on the owner's PC.
  // With push-to-talk every utterance is meant for the bot, so it says when it didn't understand;
  // when always listening it hears conversation too, and stays quiet about anything that isn't a command.
  voice?.setUtteranceHandler(async (text, { mode, recognizeSeconds }) => {
    console.log(`[voice] ${text}${recognizeSeconds !== undefined ? ` (recognized in ${recognizeSeconds} s)` : ''}`)
    if (!bot.entity) return
    const pushToTalk = mode === 'push-to-talk'
    // With push-to-talk every utterance is for the bot, so what it heard is shown before the LLM
    // thinks it over, not 1–3 s later with the answer (Nov 4). Always listening, it waits: whether
    // it was room talk, to keep out of the chat, is the LLM's to say.
    let shown = false
    const onAskingLlm = heard => {
      if (!pushToTalk) return
      tellHeard(bot, config.owner, heard, true, 'llm…')
      shown = true
    }
    try {
      const { kind, text: understood, actions, llm: answer } = await handleCommand('voice', config.owner, text, { onAskingLlm })
      const handled = kind !== 'none' || Boolean(answer?.reply)
      // Always-on listening hears the room; what the LLM (or, without it, a confident Basal UNKNOWN)
      // takes for talk that isn't meant for the bot stays out of the chat.
      const smallTalk = answer ? !answer.forBot : decider.wasSmallTalk()
      if (!shown && (handled || pushToTalk || !smallTalk)) {
        tellHeard(bot, config.owner, kind === 'none' ? text : understood, handled, describeDecision(actions[0] ?? (answer && { decidedBy: 'llm' })))
      }
      if (!handled && pushToTalk) say('didntUnderstand')
    } catch (err) {
      console.log(`Voice command failed: ${err.stack}`)
    }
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

// "basal 0.91" / "reguły" / "llm" — shown next to what was heard, so it's visible in game who decided.
function describeDecision (action) {
  if (!action?.decidedBy) return null
  if (action.decidedBy === 'llm') return 'llm'
  return action.decidedBy === 'basal' ? `basal ${action.confidence}` : 'reguły'
}

module.exports = { createBot }
