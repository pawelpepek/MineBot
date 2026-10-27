const test = require('node:test')
const assert = require('node:assert')
const { parseCommand, isNegated } = require('../src/commands/chatParser')
const { ACTIONS } = require('../src/actions')

const cases = [
  ['chodź', ACTIONS.FOLLOW],
  ['Chodź za mną!', ACTIONS.FOLLOW],
  ['za mną', ACTIONS.FOLLOW],
  ['chodź tu', ACTIONS.COME_HERE],
  ['do mnie', ACTIONS.COME_HERE],
  ['wróć do mnie', ACTIONS.COME_HERE],
  ['stój', ACTIONS.STOP],
  ['STOP', ACTIONS.STOP],
  ['przestań', ACTIONS.STOP],
  ['zostań tutaj', ACTIONS.STAY],
  ['czekaj', ACTIONS.STAY],
  ['broń mnie', ACTIONS.DEFEND_PLAYER],
  ['pilnuj mnie', ACTIONS.DEFEND_PLAYER],
  ['atakuj', ACTIONS.ATTACK_NEAREST],
  ['zabij go', ACTIONS.ATTACK_NEAREST],
  ['uciekaj!', ACTIONS.FLEE],
  ['ustaw spawn', ACTIONS.SET_SPAWN],
  ['ustaw sobie spawn na łóżku', ACTIONS.SET_SPAWN],
  ['idź spać', ACTIONS.SLEEP],
  ['śpij', ACTIONS.SLEEP],
  ['weź to', ACTIONS.PICK_UP],
  ['podnieś', ACTIONS.PICK_UP],
  ['łap!', ACTIONS.PICK_UP],
  ['załóż zbroję', ACTIONS.EQUIP_BEST],
  ['ubierz się', ACTIONS.EQUIP_BEST],
  ['Wróć po rzeczy', ACTIONS.RECOVER_ITEMS],
  ['idź po swoje rzeczy', ACTIONS.RECOVER_ITEMS],
  ['zbierz swoje rzeczy', ACTIONS.RECOVER_ITEMS],
  ['Co masz?', ACTIONS.REPORT_INVENTORY],
  ['pokaż ekwipunek', ACTIONS.REPORT_INVENTORY]
]

for (const [text, expected] of cases) {
  test(`"${text}" → ${expected}`, () => {
    assert.deepStrictEqual(parseCommand(text), { action: expected, params: {} })
  })
}

test('"ustaw spawn tutaj" sets the spawn on the spot, not on a bed', () => {
  assert.deepStrictEqual(parseCommand('ustaw spawn tutaj'), { action: ACTIONS.SET_SPAWN, params: { here: true } })
  assert.deepStrictEqual(parseCommand('Ustaw sobie spawn tu!'), { action: ACTIONS.SET_SPAWN, params: { here: true } })
  assert.deepStrictEqual(parseCommand('ustaw spawn'), { action: ACTIONS.SET_SPAWN, params: {} })
})

test('questions about parts of the inventory', () => {
  const report = category => ({ action: ACTIONS.REPORT_INVENTORY, params: category ? { category } : {} })
  assert.deepStrictEqual(parseCommand('Jakie masz rudy?'), report('valuable'))
  assert.deepStrictEqual(parseCommand('Masz diamenty?'), report('valuable'))
  assert.deepStrictEqual(parseCommand('Masz jedzenie?'), report('food'))
  assert.deepStrictEqual(parseCommand('Jakie masz inne przedmioty?'), report('other'))
  assert.deepStrictEqual(parseCommand('Co masz?'), report())
  assert.strictEqual(parseCommand('wykop rudy').action, ACTIONS.COLLECT, 'mining ore is not a question')
})

test('"daj mi swoje rzeczy" gives everything, it is not going back for them', () => {
  const everything = { action: ACTIONS.GIVE, params: { resource: null, all: true } }
  assert.deepStrictEqual(parseCommand('Daj mi wszystkie swoje rzeczy.'), everything)
  assert.deepStrictEqual(parseCommand('Oddaj mi wszystkie twoje rzeczy.'), everything)
})

test('unknown text is not a command', () => {
  assert.strictEqual(parseCommand('jaka ładna pogoda'), null)
  assert.strictEqual(parseCommand(''), null)
})

test('keywords inside other words do not match', () => {
  assert.strictEqual(parseCommand('bijatyka'), null)
  assert.strictEqual(parseCommand('stopień'), null)
})

test('"ile masz…" asks how much of one resource', () => {
  const report = params => ({ action: ACTIONS.REPORT_INVENTORY, params })
  assert.deepStrictEqual(parseCommand('Ile masz żelazo?'), report({ resource: 'iron' }))
  assert.deepStrictEqual(parseCommand('ile masz diamentów?'), report({ resource: 'diamond' }))
  assert.deepStrictEqual(parseCommand('Ile masz rudy?'), report({ category: 'valuable' }))
  assert.deepStrictEqual(parseCommand('Masz diamenty?'), report({ category: 'valuable' }), 'without "ile": the list')
})

test('"nie," before a pause takes back what was said; it does not negate the command', () => {
  assert.deepStrictEqual(parseCommand('Nie, przyjdź do mnie.'), { action: ACTIONS.COME_HERE, params: {} })
  assert.deepStrictEqual(parseCommand('Nie. Chodź za mną.'), { action: ACTIONS.FOLLOW, params: {} })
  assert.strictEqual(parseCommand('Nie, nie atakuj.'), null)
  assert.strictEqual(parseCommand('nie przychodź'), null)
  assert.ok(!isNegated('Nie, przyjdź do mnie.'))
  assert.ok(isNegated('nie atakuj'))
})

test('negated commands are ignored, except stop', () => {
  assert.strictEqual(parseCommand('nie atakuj'), null)
  assert.strictEqual(parseCommand('nie uciekaj'), null)
  assert.deepStrictEqual(parseCommand('nie, stój'), { action: ACTIONS.STOP, params: {} })
})

test('"daj mi rudy" gives the valuables "jakie masz rudy?" lists', () => {
  const valuables = { action: ACTIONS.GIVE, params: { resource: null, category: 'valuable' } }
  assert.deepStrictEqual(parseCommand('Daj mi rudy.'), valuables)
  assert.deepStrictEqual(parseCommand('daj mi wszystkie rudy'), valuables, 'not everything')
  assert.deepStrictEqual(parseCommand('daj mi rudę złota').params.resource, 'gold', 'a named ore is that resource')
})

test('"pójdę spać" is the player talking about themselves', () => {
  assert.strictEqual(parseCommand('Pójdę spać.'), null)
  assert.strictEqual(parseCommand('Idę spać'), null)
  assert.strictEqual(parseCommand('Idź spać!').action, ACTIONS.SLEEP)
  assert.strictEqual(parseCommand('pora spać').action, ACTIONS.SLEEP)
})
