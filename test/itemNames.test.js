const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const registry = require('minecraft-data')('1.21.11')
const { ItemNames, useItemNames, polishName } = require('../src/items/itemNames')
const { normalize } = require('../src/commands/normalize')
const { parseCommand } = require('../src/commands/chatParser')
const { resolveItems } = require('../src/world/resources')
const { ReportInventory } = require('../src/behaviors/reportInventory')
const { loadLang } = require('../src/world/minecraftLang')
const { ACTIONS } = require('../src/actions')

// A few names as the Polish game has them (pl_pl.json).
const LANG = {
  'block.minecraft.oak_planks': 'Dębowe deski',
  'block.minecraft.birch_planks': 'Brzozowe deski',
  'block.minecraft.torch': 'Pochodnia',
  'block.minecraft.soul_torch': 'Pochodnia dusz',
  'block.minecraft.gold_ore': 'Złoże złota',
  'block.minecraft.deepslate_gold_ore': 'Łupkowe złoże złota',
  'block.minecraft.coal_ore': 'Złoże węgla',
  'item.minecraft.gold_ingot': 'Sztabka złota',
  'item.minecraft.raw_iron': 'Ruda żelaza',
  'item.minecraft.iron_pickaxe': 'Żelazny kilof',
  'item.minecraft.diamond_pickaxe': 'Diamentowy kilof',
  'item.minecraft.charcoal': 'Węgiel drzewny',
  'item.minecraft.bread': 'Chleb',
  'block.minecraft.andesite': 'Andezyt',
  'block.minecraft.polished_andesite': 'Gładki andezyt',
  'block.minecraft.black_wool': 'Czarna wełna',
  'block.minecraft.furnace': 'Piec',
  'block.minecraft.glass_pane': 'Szyba'
}
const names = new ItemNames(registry, LANG)
const find = (text, options) => names.find(normalize(text), options)

test('a name matches in any order and any ending', () => {
  assert.deepStrictEqual(find('daj mi desek dębowych').names, ['oak_planks'])
  assert.deepStrictEqual(find('masz pochodnie?').names, ['torch'])
  assert.strictEqual(find('masz pochodnie?').label, 'pochodnia')
  assert.strictEqual(polishName('oak_planks'), null, 'no catalog in use yet')
  assert.strictEqual(names.polish('oak_planks'), 'Dębowe deski')
})

test('a word shared by several names means all of them, unless only full names may match', () => {
  const planks = find('daj mi 10 desek')
  assert.deepStrictEqual(planks.names.sort(), ['birch_planks', 'oak_planks'])
  assert.strictEqual(planks.exact, false)
  assert.strictEqual(planks.label, 'deski')
  assert.strictEqual(find('daj mi 10 desek', { partial: false }), null)
  assert.strictEqual(find('masz czas?', { partial: false }), null, '"czas" is not "czarna"')
})

test('variants are the names that add a word, matched one to one', () => {
  assert.deepStrictEqual(find('wykop złoże złota').names, ['gold_ore'])
  assert.deepStrictEqual(find('wykop złoże złota', { variants: true }).names.sort(), ['deepslate_gold_ore', 'gold_ore'])
  assert.deepStrictEqual(find('daj mi sztabkę złota').names, ['gold_ingot'], 'złota ~ złoże must not count twice')
})

test('commands name items by the game\'s Polish names when the catalog is in use', t => {
  useItemNames(names)
  t.after(() => useItemNames(null))

  assert.deepStrictEqual(parseCommand('daj mi pochodnie'),
    { action: ACTIONS.GIVE, params: { resource: null, items: ['torch'], label: 'pochodnia' } })
  assert.deepStrictEqual(parseCommand('daj mi żelazny kilof').params.items, ['iron_pickaxe'], 'not raw iron')
  assert.deepStrictEqual(parseCommand('daj mi węgiel drzewny').params.items, ['charcoal'], 'not coal')
  assert.deepStrictEqual(parseCommand('daj mi żelazo').params, { resource: 'iron' }, 'the built-in resource')
  assert.deepStrictEqual(parseCommand('Masz chleb?'),
    { action: ACTIONS.REPORT_INVENTORY, params: { items: ['bread'], label: 'chleb' } })
  assert.deepStrictEqual(parseCommand('ile masz kilofów?').params.items.sort(), ['diamond_pickaxe', 'iron_pickaxe'])
  assert.strictEqual(parseCommand('masz czas?'), null)
  assert.deepStrictEqual(parseCommand('wykop 20 andezytu').params,
    { resource: null, count: 20, items: ['andesite', 'polished_andesite'], label: 'andezyt' })
  assert.deepStrictEqual(parseCommand('zbierz 16 drewna').params, { resource: 'wood', count: 16 })
  assert.strictEqual(polishName('oak_planks'), 'Dębowe deski')
})

test('"zrób …" crafts any item by its name, with a count', t => {
  assert.strictEqual(parseCommand('zrób pochodnie'), null, 'no catalog yet: no idea what that is')
  useItemNames(names)
  t.after(() => useItemNames(null))

  assert.deepStrictEqual(parseCommand('Zrób pochodnie!'),
    { action: ACTIONS.CRAFT, params: { items: ['torch'], label: 'pochodnia', count: null } })
  assert.strictEqual(parseCommand('zrób 16 pochodni').params.count, 16)
  assert.deepStrictEqual(parseCommand('zrób piec').params, { items: ['furnace'], label: 'piec', count: null }, 'piec, not pięć')
  assert.strictEqual(parseCommand('zrób pięć pochodni').params.count, 5)
  assert.strictEqual(parseCommand('zrób to szybko'), null, 'szybko is not szyba')
  assert.strictEqual(parseCommand('zbierz pięć').params.items, undefined, 'still waits for what to collect')
})

test('only natural blocks among the named ones are mined', () => {
  const andesite = resolveItems(registry, ['andesite', 'polished_andesite'], 'andezyt')
  assert.deepStrictEqual(andesite.blockIds.map(id => registry.blocks[id].name), ['andesite'])
  assert.strictEqual(andesite.label, 'bloków: andezyt')
  assert.deepStrictEqual(resolveItems(registry, ['oak_planks', 'bread'], 'deski').blockIds, [])
})

test('ancient debris is mined like an ore', () => {
  const debris = resolveItems(registry, ['ancient_debris'], 'pradawne zgliszcza')
  assert.deepStrictEqual(debris.blockIds.map(id => registry.blocks[id].name), ['ancient_debris'])
  assert.ok(debris.ore)
  assert.ok(debris.drops.has('ancient_debris'))
})

test('"masz pochodnie?" answers with what it has of them', () => {
  const said = []
  const bot = {
    registry,
    inventory: { items: () => [{ name: 'torch', displayName: 'Torch', count: 12 }, { name: 'dirt', displayName: 'Dirt', count: 5 }] }
  }
  const ask = params => new ReportInventory({ bot, owner: 'Owner', say: (...args) => said.push(args) }, params).start()
  ask({ items: ['torch', 'soul_torch'], label: 'pochodnia' })
  ask({ items: ['bread'], label: 'chleb' })
  assert.deepStrictEqual(said, [['haveItems', ['torch (12)']], ['dontHave', 'chleb']])
})

test('the language file is downloaded once from the game\'s assets', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minebot-lang-'))
  const urls = []
  const reply = body => ({ ok: true, json: async () => body, text: async () => JSON.stringify(body) })
  const fetch = async url => {
    urls.push(url)
    if (url.endsWith('version_manifest_v2.json')) return reply({ versions: [{ id: '1.21.11', url: 'https://meta/1.21.11.json' }] })
    if (url === 'https://meta/1.21.11.json') return reply({ assetIndex: { url: 'https://meta/index.json' } })
    if (url === 'https://meta/index.json') return reply({ objects: { 'minecraft/lang/pl_pl.json': { hash: 'abcdef' } } })
    if (url.endsWith('/ab/abcdef')) return reply({ 'item.minecraft.bread': 'Chleb' })
    return { ok: false, status: 404 }
  }
  assert.deepStrictEqual(await loadLang('1.21.11', { dir, fetch }), { 'item.minecraft.bread': 'Chleb' })
  assert.strictEqual(urls.length, 4)
  assert.deepStrictEqual(await loadLang('1.21.11', { dir, fetch }), { 'item.minecraft.bread': 'Chleb' })
  assert.strictEqual(urls.length, 4, 'the second time it is read from disk')

  const offline = async () => { throw new Error('getaddrinfo ENOTFOUND') }
  assert.strictEqual(await loadLang('1.21.4', { dir, fetch: offline }), null)
})

test('blocks found only in the Nether are tied to it', () => {
  assert.strictEqual(resolveItems(registry, ['ancient_debris'], 'pradawne zgliszcza').dimension, 'the_nether')
  assert.strictEqual(resolveItems(registry, ['andesite'], 'andezyt').dimension, null)
})
