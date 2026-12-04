const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const registry = require('minecraft-data')('1.21.11')
const { TaskManager } = require('../src/tasks/taskManager')
const { readAnswer } = require('../src/decision/llmFallback')
const { ItemNames, useItemNames } = require('../src/items/itemNames')
const { parseCommand } = require('../src/commands/chatParser')
const { describeRecipe } = require('../src/behaviors/info')
const { recipeParts } = require('../src/items/recipes')
const { ACTIONS } = require('../src/actions')

// A few names as the Polish game has them (pl_pl.json), and every wooden slab as "… płyta".
const LANG = {
  'block.minecraft.composter': 'Kompostownik',
  'item.minecraft.compass': 'Kompas',
  'block.minecraft.repeater': 'Przekaźnik',
  'block.minecraft.redstone_torch': 'Pochodnia z czerwonego kamienia',
  'item.minecraft.redstone': 'Czerwony proszek',
  'block.minecraft.stone': 'Kamień',
  'block.minecraft.torch': 'Pochodnia',
  'item.minecraft.coal': 'Węgiel',
  'item.minecraft.charcoal': 'Węgiel drzewny',
  'item.minecraft.stick': 'Patyk',
  'block.minecraft.glass': 'Szkło',
  'block.minecraft.chest': 'Skrzynia',
  'item.minecraft.bone': 'Kość'
}
for (const { name } of registry.itemsArray) {
  if (name.endsWith('_slab') && registry.recipes[registry.itemsByName.composter.id].some(r => r.inShape.flat().includes(registry.itemsByName[name].id))) {
    LANG[`block.minecraft.${name}`] = `${name.replace('_slab', '')} płyta`
  }
}
useItemNames(new ItemNames(registry, LANG))

test('"jak zrobić…?" asks for the recipe, by the Polish name or the game\'s own', () => {
  for (const [text, item] of [['Jak zrobić kompostownik?', 'composter'], ['Z czego się robi pochodnię?', 'torch'],
    ['Jak zrobić repeater?', 'repeater'], ['Przepis na przekaźnik', 'repeater'], ['Jak zrobić szkło?', 'glass']]) {
    const command = parseCommand(text)
    assert.strictEqual(command?.action, ACTIONS.RECIPE, text)
    assert.ok(command.params.items.includes(item), text)
  }
  assert.deepStrictEqual(parseCommand('Jak zrobić kompostownik?').params.items, ['composter'], 'not "kompas": only "komp" is shared')
  assert.strictEqual(parseCommand('Jak się masz?'), null, 'no item, no recipe')
  assert.strictEqual(parseCommand('Zrób pochodnie').action, ACTIONS.CRAFT, 'an order is still a craft')
})

test('the recipe comes from the game, variants as alternatives', () => {
  const composter = recipeParts(registry, 'composter')
  assert.strictEqual(composter.parts.length, 1)
  assert.strictEqual(composter.parts[0].count, 7)
  assert.ok(composter.parts[0].names.length > 2, 'any wooden slab')
  assert.strictEqual(describeRecipe(registry, { items: ['composter'], label: 'kompostownik' }),
    'Kompostownik: 7× płyta (dowolny rodzaj), na stole rzemieślniczym.')
  assert.strictEqual(describeRecipe(registry, { items: ['repeater'], label: 'przekaźnik' }),
    'Przekaźnik: 2× pochodnia z czerwonego kamienia, czerwony proszek, 3× kamień, na stole rzemieślniczym.')
  assert.match(describeRecipe(registry, { items: ['torch'], label: 'pochodnia' }), /^Pochodnia \(4 sztuki\): (węgiel albo węgiel drzewny|węgiel drzewny albo węgiel), patyk\.$/)
  assert.match(describeRecipe(registry, { items: ['glass'], label: 'szkło' }), /^Nie znam przepisu na: szkło\./)
})

test('a question is not setting the chest, and "w skrzyni" is not mining it', () => {
  assert.notStrictEqual(parseCommand('Ile tu jest skrzyni?')?.action, ACTIONS.SET_CHEST)
  assert.strictEqual(parseCommand('To jest twoja skrzynia.').action, ACTIONS.SET_CHEST)
  assert.strictEqual(parseCommand('Tu jest skrzynia').action, ACTIONS.SET_CHEST)
  assert.notStrictEqual(parseCommand('Poszukaj w skrzyni kości.')?.action, ACTIONS.COLLECT)
  assert.notStrictEqual(parseCommand('Sprawdź, czy w jakiej skrzyni są kości.')?.action, ACTIONS.COLLECT)
  assert.strictEqual(parseCommand('Poszukaj kości.').action, ACTIONS.COLLECT)
})

test('the LLM\'s recipe question may take its item from the talk: it only answers', () => {
  const answer = fields => ({ message: { content: JSON.stringify({ for_bot: true, action: 'RECIPE', command: '', say: '', ...fields }) } })
  const [recipe] = readAnswer(answer({ command: 'jak zrobić pochodnię' }), 'Jaki jest skład?').actions
  assert.strictEqual(recipe.action, ACTIONS.RECIPE)
  assert.ok(recipe.params.items.includes('torch'))
  assert.deepStrictEqual(readAnswer(answer({ command: 'jak zrobić pochodnię' }), 'Z czego się robi kompostownik?').actions, [],
    'not another item than the player named')
})

test('a recipe is answered at once, the work goes on', () => {
  const said = []
  const tasks = new TaskManager({ bot: idleBot(), owner: 'Owner', say: (key, ...args) => said.push([key, ...args]) })
  tasks.handle([{ action: ACTIONS.STAY, params: {} }])
  tasks.handle([{ action: ACTIONS.RECIPE, params: { items: ['torch'], label: 'pochodnia' } }])
  assert.match(said.at(-1)[1], /^Pochodnia \(4 sztuki\)/)
  assert.strictEqual(tasks.base, ACTIONS.STAY)
  tasks.stop()
})

function idleBot () {
  const bot = new EventEmitter()
  Object.assign(bot, {
    entity: { position: new Vec3(0, 64, 0) },
    health: 20,
    food: 20,
    players: {},
    entities: {},
    world: { raycast: () => null },
    inventory: { items: () => [], slots: [] },
    getEquipmentDestSlot: () => 0,
    registry,
    pathfinder: { setGoal () {}, goto: () => new Promise(() => {}) },
    chat () {}
  })
  return bot
}

test('Whisper\'s "przynieść" is "przynieś"', () => {
  assert.deepStrictEqual(parseCommand('Przynieść 16 żelaza.'), { action: ACTIONS.COLLECT, params: { resource: 'iron', count: 16 } })
})
