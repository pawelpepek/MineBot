const fs = require('fs')
const path = require('path')
const { botDimension } = require('../movement/ownerLocator')
const { polishName } = require('../items/itemNames')
const { dataPath } = require('../paths')

const CONTENTS_PATH = dataPath('homes.json')
const NEAR_HOME = 64 // a plan made or a step run this close to a home counts on what is in it
const MAX_LISTED = 20

// What the bot saw in each home (src/behaviors/surveyHome.js), kept in data/homes.json (git-ignored):
// { home: { furnaces: [{ x, y, z, fuel: { name, count } | null }], tables: [{ x, y, z }],
//           chests: [{ x, y, z, items: [{ name, count }] }] } }. As of the last look: someone may have
// changed it since, so whoever walks over checks the block is still there.
class HomeContents {
  constructor (file = CONTENTS_PATH) {
    this.file = file
    try {
      this.homes = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      this.homes = {} // none yet, or unreadable: it looks again on the next visit
    }
  }

  get (key) {
    return this.homes[key] ?? null
  }

  set (key, contents) {
    this.homes[key] = contents
    this.save()
  }

  remove (key) {
    delete this.homes[key]
    this.save()
  }

  // After burning or taking from one: what the next plan is told stays true.
  noteFurnace (position, fuel) {
    this.update('furnaces', position, { fuel })
  }

  noteChest (position, items) {
    this.update('chests', position, { items })
  }

  update (kind, { x, y, z }, change) {
    for (const contents of Object.values(this.homes)) {
      const entry = contents[kind].find(e => e.x === x && e.y === y && e.z === z)
      if (entry) Object.assign(entry, change)
    }
    this.save()
  }

  save () {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, JSON.stringify(this.homes, null, 2) + '\n')
    } catch (err) {
      console.log(`Could not save the homes: ${err.message}`)
    }
  }
}

// The closest home the bot has looked through, if it is near: { key, distance, contents } or null.
function nearestHome ({ bot, places, homes }) {
  if (!homes || !places) return null
  const dimension = botDimension(bot)
  let best = null
  for (const place of places.all()) {
    const contents = homes.get(place.name)
    if (!contents || place.dimension !== dimension) continue
    const distance = bot.entity.position.distanceTo(place.position)
    if (distance <= NEAR_HOME && (!best || distance < best.distance)) best = { key: place.name, distance, contents }
  }
  return best
}

// "piec (w środku 12× Węgiel), stół rzemieślniczy; w skrzyniach: 20× Sztabka żelaza"; '' for nothing.
function describeContents ({ furnaces, tables, chests }) {
  const stack = ({ name, count }) => `${count}× ${polishName(name) ?? name}`
  const blocks = [
    ...furnaces.map(({ fuel }) => fuel ? `piec (w środku ${stack(fuel)})` : 'piec (bez opału)'),
    ...tables.map(() => 'stół rzemieślniczy')
  ]
  const totals = new Map()
  for (const { name, count } of chests.flatMap(chest => chest.items)) totals.set(name, (totals.get(name) ?? 0) + count)
  const stored = [...totals].sort((a, b) => b[1] - a[1]).slice(0, MAX_LISTED).map(([name, count]) => stack({ name, count }))
  return [blocks.join(', '), stored.length > 0 ? `w skrzyniach: ${stored.join(', ')}` : ''].filter(Boolean).join('; ')
}

module.exports = { HomeContents, nearestHome, describeContents, NEAR_HOME }
