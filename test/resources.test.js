const test = require('node:test')
const assert = require('node:assert')
const { parseCommand } = require('../src/commands/chatParser')
const { resolveResource, isNaturalTerrain } = require('../src/world/resources')
const { ACTIONS } = require('../src/actions')
const registry = require('prismarine-registry')('1.21.11')

const collect = (resource, count) => ({ action: ACTIONS.COLLECT, params: { resource, count } })

test('collect commands with resource and count', () => {
  assert.deepStrictEqual(parseCommand('Zbierz 16 drewna'), collect('wood', 16))
  assert.deepStrictEqual(parseCommand('zetnij drzewo'), collect('wood', null))
  assert.deepStrictEqual(parseCommand('wykop pięć diamentów'), collect('diamond', 5))
  assert.deepStrictEqual(parseCommand('Nakop kamienia.'), collect('stone', null))
  assert.deepStrictEqual(parseCommand('kop węgiel'), collect('coal', null))
  assert.deepStrictEqual(parseCommand('przynieś mi 10 żelaza'), collect('iron', 10))
  assert.deepStrictEqual(parseCommand('zbierz trochę piasku'), collect('sand', null))
  assert.deepStrictEqual(parseCommand('zbierz stack ziemi'), collect('dirt', 64))
})

test('redstone by its English name, split or not, and as red stone in Polish', () => {
  assert.deepStrictEqual(parseCommand('wykop 16 redstone'), collect('redstone', 16))
  assert.deepStrictEqual(parseCommand('Wykop Red Stone.'), collect('redstone', null))
  assert.deepStrictEqual(parseCommand('wykop czerwony pył'), collect('redstone', null))
  assert.deepStrictEqual(parseCommand('wykop czerwony kamień'), collect('redstone', null))
  assert.deepStrictEqual(parseCommand('zbierz rudę czerwonego kamienia'), collect('redstone', null))
  assert.deepStrictEqual(parseCommand('wykop kamień'), collect('stone', null))
})

test('numbers as Whisper garbled them in game', () => {
  const count = text => parseCommand(text).params.count
  assert.strictEqual(count('Wykop przeznaście żelazo.'), 16)
  assert.strictEqual(count('Wykop przez naście żelaza.'), 16)
  assert.strictEqual(count('Wykop przez noście żelazo.'), 16)
  assert.strictEqual(count('Wykop przez nasie żelazo.'), 16)
  assert.strictEqual(count('Wykop przez gnaście żelazo.'), 16)
  assert.strictEqual(count('Wykop przesnaście żelazo.'), 16)
  assert.strictEqual(count('Wykop przesnaść żelazo.'), 16)
  assert.strictEqual(count('Wykop, przezwaście kamienia.'), 16)
  assert.strictEqual(count('Wykop przez nasz śelazo.'), null)
  assert.strictEqual(count('Znajdź szesnoście żelazo.'), 16)
  assert.strictEqual(count('Zbierz 6,4 drewno.'), 64)
  assert.strictEqual(count('Zbierz szef dziesiąt cztery drewnia.'), 64)
  assert.deepStrictEqual(parseCommand('Wykop 16 zł.'), collect('gold', 16))
})

test('number words: teens and tens with units', () => {
  const count = text => parseCommand(text).params.count
  assert.strictEqual(count('zbierz osiemnaście kamienia'), 18)
  assert.strictEqual(count('zbierz sześćdziesiąt cztery drewna'), 64)
  assert.strictEqual(count('zbierz czterdzieści drewna'), 40)
})

test('"znajdź" collects', () => {
  assert.deepStrictEqual(parseCommand('znajdź mi węgiel'), collect('coal', null))
})

test('counts are kept within a stack', () => {
  assert.strictEqual(parseCommand('zbierz 500 drewna').params.count, 64)
  assert.strictEqual(parseCommand('zbierz 0 drewna').params.count, 1)
})

test('collect without a known resource still parses, so the bot can ask', () => {
  assert.deepStrictEqual(parseCommand('wykop coś'), collect(null, null))
})

test('give commands', () => {
  assert.deepStrictEqual(parseCommand('daj mi drewno'), { action: ACTIONS.GIVE, params: { resource: 'wood' } })
  assert.deepStrictEqual(parseCommand('oddaj wszystko'), { action: ACTIONS.GIVE, params: { resource: null, all: true } })
  assert.strictEqual(parseCommand('nie dawaj'), null)
})

test('"nie kop" does not mine', () => {
  assert.strictEqual(parseCommand('nie kop tutaj'), null)
})

test('resources resolve to blocks and the items they drop', () => {
  const stone = resolveResource(registry, 'stone')
  assert.ok(stone.drops.has('cobblestone'))
  assert.ok(!stone.blockIds.includes(registry.blocksByName.cobblestone.id), 'cobblestone is a building block')
  const iron = resolveResource(registry, 'iron')
  assert.deepStrictEqual([...iron.drops], ['raw_iron'])
  const wood = resolveResource(registry, 'wood')
  assert.ok(wood.blockIds.includes(registry.blocksByName.oak_log.id))
  assert.ok(!wood.blockIds.includes(registry.blocksByName.stripped_oak_log.id))
  assert.ok(!wood.blockIds.includes(registry.blocksByName.oak_planks.id))
})

test('only natural terrain may be dug through', () => {
  for (const name of ['stone', 'dirt', 'grass_block', 'iron_ore', 'deepslate_diamond_ore']) assert.ok(isNaturalTerrain(name), name)
  for (const name of ['cobblestone', 'oak_planks', 'stone_bricks', 'glass', 'oak_log', 'chest']) assert.ok(!isNaturalTerrain(name), name)
})

test('"szukaj" collects, and ores can be asked for all at once', () => {
  assert.deepStrictEqual(parseCommand('Szukaj 16 żelazo.'), collect('iron', 16))
  assert.deepStrictEqual(parseCommand('Poszukaj diamentów'), collect('diamond', null))
  assert.deepStrictEqual(parseCommand('Szukaj wszystkich rud.').params, { resource: null, count: null, ores: 'all' })
  assert.deepStrictEqual(parseCommand('Zbierz 16 cennych rud').params, { resource: null, count: 16, ores: 'valuable' })
  assert.deepStrictEqual(parseCommand('wykop rudę złota'), collect('gold', null), 'a named ore is that resource')
  assert.strictEqual(parseCommand('Jakie masz rudy?').action, ACTIONS.REPORT_INVENTORY, 'a question, not mining')
})

test('valuable ores are all but coal and copper', () => {
  const { ORE_GROUPS, resolveOreGroup } = require('../src/world/resources')
  assert.deepStrictEqual(ORE_GROUPS.valuable.keys.filter(k => k === 'coal' || k === 'copper'), [])
  const valuable = resolveOreGroup(registry, 'valuable')
  assert.ok(valuable.drops.has('diamond') && valuable.drops.has('raw_iron') && !valuable.drops.has('coal'))
  assert.ok(valuable.ore && valuable.underground)
})

test('ores that lie deep say how deep; iron and coal lie within reach of the surface', () => {
  const { resolveOreGroup, resolveItems } = require('../src/world/resources')
  assert.strictEqual(resolveResource(registry, 'diamond').richY, -58)
  assert.strictEqual(resolveResource(registry, 'iron').richY, undefined)
  assert.strictEqual(resolveOreGroup(registry, 'valuable').richY, -58, 'as deep as its deepest ore')
  assert.strictEqual(resolveOreGroup(registry, 'all').richY, -58)
  assert.strictEqual(resolveItems(registry, ['deepslate_diamond_ore'], 'złoże diamentu').richY, -58)
  assert.strictEqual(resolveItems(registry, ['andesite'], 'andezyt').richY, undefined)
})
