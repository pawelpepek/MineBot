const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { describeSituation, optionsFor, ruleChoice } = require('../src/decision/situation')
const { SituationShadow } = require('../src/decision/situationShadow')

const facts = (overrides = {}) => ({
  health: 12.4,
  food: 18,
  hasFood: true,
  weapon: 'Kamienny miecz',
  armor: 6,
  activity: 'Kopię żelazo.',
  ownerDistance: 6,
  night: true,
  mobs: [
    { name: 'zombie', danger: 'melee', distance: 5, ownerDistance: null },
    { name: 'szkielet', danger: 'ranged', distance: 14, ownerDistance: 3 },
    { name: 'pająk', danger: 'melee', distance: 40, ownerDistance: 5 }
  ],
  recent: ['bot stracił 3 punkty zdrowia'],
  ...overrides
})

test('the situation reads as a short Polish description', () => {
  const text = describeSituation(facts())
  for (const part of ['Zdrowie bota: 12 z 20', 'Kamienny miecz', '6 punktów z 20', '„Kopię żelazo.”', 'Gracz jest 6 bloków od bota',
    'Jest noc', 'Wrogowie przy bocie: zombie (walczy wręcz), 5 bloków od bota; szkielet (atakuje z daleka), 14 bloków od bota, 3 bloki od gracza.',
    'Wrogowie przy graczu: pająk (walczy wręcz), 5 bloków od gracza.',
    'Przed chwilą: bot stracił 3 punkty zdrowia']) {
    assert.ok(text.includes(part), part)
  }
  const bare = describeSituation(facts({ weapon: null, armor: 0, mobs: [], recent: [], ownerDistance: null, night: false }))
  for (const part of ['Broń: brak, walczyłby gołymi rękami', 'Zbroja: brak', 'Gracza nie widać', 'W pobliżu nie ma wrogów']) assert.ok(bare.includes(part), part)
  assert.ok(!bare.includes('Przed chwilą'))
  const farOnly = describeSituation(facts({ mobs: [{ name: 'szkielet', danger: 'ranged', distance: 129, ownerDistance: 4 }] }))
  assert.ok(farOnly.includes('Przy bocie nie ma wrogów. Wrogowie przy graczu: szkielet (atakuje z daleka), 4 bloki od gracza.'), farOnly)
  assert.ok(!farOnly.includes('129'))
})

test('only choices that make sense are offered', () => {
  assert.deepStrictEqual(Object.keys(optionsFor(facts())), ['CARRY_ON', 'FIGHT', 'FLEE', 'EAT'])
  assert.deepStrictEqual(Object.keys(optionsFor(facts({ mobs: [], hasFood: false }))), ['CARRY_ON'])
  const creeper = { name: 'creeper', danger: 'explosive', distance: 6, ownerDistance: null }
  assert.deepStrictEqual(Object.keys(optionsFor(facts({ mobs: [creeper], hasFood: false }))), ['CARRY_ON', 'FLEE'], 'a creeper is never a fight')
  const zombie = { name: 'zombie', danger: 'melee', distance: 9, ownerDistance: null }
  assert.deepStrictEqual(Object.keys(optionsFor(facts({ mobs: [creeper, zombie], hasFood: false }))), ['CARRY_ON', 'FLEE'], 'FIGHT takes the nearest, here the creeper')
  const byOwner = { name: 'szkielet', danger: 'ranged', distance: 129, ownerDistance: 4 }
  const ownersFight = optionsFor(facts({ mobs: [byOwner], hasFood: false }))
  assert.deepStrictEqual(Object.keys(ownersFight), ['CARRY_ON', 'FIGHT'], 'nothing to run from near the bot')
  assert.match(ownersFight.FIGHT, /^Idź do gracza/)
  assert.match(optionsFor(facts()).FIGHT, /^Walcz z najbliższym/)
  assert.deepStrictEqual(Object.keys(optionsFor(facts({ mobs: [], food: 20 }))), ['CARRY_ON'], 'a full food bar takes nothing more')
})

test("the rules' pick maps onto the same choices", () => {
  assert.strictEqual(ruleChoice({ kind: 'DEFEND' }), 'FIGHT')
  assert.strictEqual(ruleChoice({ kind: 'FLEE' }), 'FLEE')
  assert.strictEqual(ruleChoice({ kind: 'EAT' }), 'EAT')
  for (const kind of ['TASK', 'FOLLOW', 'STAY']) assert.strictEqual(ruleChoice({ kind }), 'CARRY_ON')
})

function fakeBot () {
  const bot = new EventEmitter()
  Object.assign(bot, {
    entity: { position: new Vec3(0, 64, 0) },
    players: { Owner: { entity: { username: 'Owner', position: new Vec3(4, 64, 0) } } },
    entities: {},
    time: { isDay: false },
    inventory: { items: () => [{ name: 'stone_sword', count: 1 }], slots: [] },
    getEquipmentDestSlot: () => 0
  })
  return bot
}

function shadowFor (bot, answer = { choice: 'FLEE', confidence: 0.7 }) {
  let t = 100000
  const asked = []
  const logged = []
  const shadow = new SituationShadow({
    bot,
    owner: 'Owner',
    url: 'http://basal',
    activity: () => 'Idę za tobą.',
    whereMob: e => e.position.distanceTo(bot.entity.position) <= 8 ? 'bot' : null,
    now: () => t,
    ask: (url, situation, options) => {
      asked.push({ situation, options })
      return Promise.resolve(answer)
    },
    log: line => logged.push(line)
  })
  return { shadow, asked, logged, advance: ms => { t += ms } }
}

const calm = { health: 20, food: 20, hasFood: false }
const flush = () => new Promise(resolve => setImmediate(resolve))

test('asks Basal when a mob shows up and logs its pick next to the rules', async () => {
  const bot = fakeBot()
  const { shadow, asked, logged } = shadowFor(bot)
  shadow.observe(calm, { kind: 'FOLLOW' })
  assert.strictEqual(asked.length, 0, 'nothing happened yet')

  const zombie = { id: 5, name: 'zombie', type: 'hostile', position: new Vec3(6, 64, 0) }
  bot.entities[zombie.id] = zombie
  shadow.observe(calm, { kind: 'DEFEND', target: zombie })
  await flush()
  assert.strictEqual(asked.length, 1)
  assert.ok(asked[0].situation.includes('zombie (walczy wręcz), 6 bloków od bota, 2 bloki od gracza'))
  assert.ok(asked[0].situation.includes('nowy wróg: zombie'))
  assert.deepStrictEqual(Object.keys(asked[0].options), ['CARRY_ON', 'FIGHT', 'FLEE'])
  assert.strictEqual(logged.length, 1)
  assert.deepStrictEqual(logged[0].events.sort(), ['enemy', 'rules'])
  assert.strictEqual(logged[0].rules, 'FIGHT')
  assert.strictEqual(logged[0].target, 'zombie')
  assert.strictEqual(logged[0].basal, 'FLEE')
  assert.strictEqual(logged[0].agree, false)
})

test('events close together make one question, asked with the newest state once the interval is over', async () => {
  const bot = fakeBot()
  const { shadow, asked, advance } = shadowFor(bot)
  shadow.observe(calm, { kind: 'FOLLOW' })
  bot.entities[5] = { id: 5, name: 'zombie', type: 'hostile', position: new Vec3(6, 64, 0) }
  shadow.observe(calm, { kind: 'FOLLOW' })
  await flush()
  advance(250)
  shadow.observe({ ...calm, health: 17 }, { kind: 'FOLLOW' }) // hurt, too soon after the last question
  shadow.observe({ ...calm, health: 17 }, { kind: 'FOLLOW' })
  await flush()
  assert.strictEqual(asked.length, 1)
  advance(2000)
  shadow.observe({ ...calm, health: 17 }, { kind: 'FOLLOW' })
  await flush()
  assert.strictEqual(asked.length, 2)
  assert.ok(asked[1].situation.includes('bot stracił 3 punkty zdrowia'))
})

test('a Basal that does not answer is left alone for a while, and the bot goes on', async () => {
  const bot = fakeBot()
  const { shadow, asked, logged, advance } = shadowFor(bot)
  shadow.ask = (url, situation) => {
    asked.push(situation)
    return Promise.reject(new Error('ECONNREFUSED'))
  }
  const fed = { ...calm, food: 15, hasFood: true } // something to choose between
  shadow.observe(fed, { kind: 'FOLLOW' })
  shadow.observe(fed, { kind: 'EAT' })
  await flush()
  advance(5000)
  shadow.observe(fed, { kind: 'FOLLOW' })
  await flush()
  assert.strictEqual(asked.length, 1, 'waits before trying again')
  assert.strictEqual(logged.length, 0)
})

test('with nothing to choose between it does not ask: Basal refuses a single option', async () => {
  // Oct 31, right after a death: no mob, no food, only CARRY_ON — HTTP 422 every 30 s.
  const bot = fakeBot()
  const { shadow, asked, advance } = shadowFor(bot)
  shadow.observe(calm, { kind: 'FOLLOW' })
  shadow.observe({ ...calm, health: 15 }, { kind: 'FOLLOW' }) // hurt
  await flush()
  assert.strictEqual(asked.length, 0)
  bot.entities[5] = { id: 5, name: 'zombie', type: 'hostile', position: new Vec3(6, 64, 0) }
  advance(2000)
  shadow.observe({ ...calm, health: 15 }, { kind: 'FOLLOW' })
  await flush()
  assert.strictEqual(asked.length, 1, 'a mob gives it a choice again')
})

test('where a mob is comes from the rules: one they skip is not in the question, one by the owner gives no flight', async () => {
  const near = { name: 'zombie', danger: 'melee', nearBot: false, distance: 9, ownerDistance: 3 }
  const text = describeSituation(facts({ mobs: [near] }))
  assert.ok(text.includes('Przy bocie nie ma wrogów. Wrogowie przy graczu: zombie (walczy wręcz), 3 bloki od gracza.'), text)
  assert.deepStrictEqual(Object.keys(optionsFor(facts({ mobs: [near], hasFood: false }))), ['CARRY_ON', 'FIGHT'])

  const bot = fakeBot()
  const { shadow, asked } = shadowFor(bot)
  shadow.whereMob = e => e.id === 5 ? 'bot' : null // 6: behind a wall, as far as the rules are concerned
  bot.entities[6] = { id: 6, name: 'zombie', type: 'hostile', position: new Vec3(3, 64, 3) }
  shadow.observe(calm, { kind: 'FOLLOW' })
  await flush()
  assert.strictEqual(asked.length, 0, 'a mob the rules ignore is no news')
  bot.entities[5] = { id: 5, name: 'zombie', type: 'hostile', position: new Vec3(7, 64, 0) }
  shadow.observe(calm, { kind: 'FOLLOW' })
  await flush()
  assert.strictEqual(asked.length, 1)
  assert.ok(asked[0].situation.includes('Wrogowie przy bocie: zombie (walczy wręcz), 7 bloków od bota'), asked[0].situation)
  assert.ok(!asked[0].situation.includes('; zombie'), 'the zombie behind the wall is left out')
})
