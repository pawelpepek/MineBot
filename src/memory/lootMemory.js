const fs = require('fs')
const path = require('path')
const { dataPath } = require('../paths')

const LOOT_PATH = dataPath('loot.json')
const MAX_CHESTS = 2000
const MAX_AREAS = 500

// The chests the bot has already looked into and the places it has searched ("poszukaj skrzyń",
// src/behaviors/lootChests.js), kept in data/loot.json (git-ignored) so the next trip goes to new
// ones: { chests: [{ x, y, z, dimension }], areas: [{ x, z, dimension }] }. file null: in memory
// only (tests).
class LootMemory {
  constructor (file = LOOT_PATH) {
    this.file = file
    this.chests = []
    this.areas = []
    if (!file) return
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      this.chests = saved.chests ?? []
      this.areas = saved.areas ?? []
    } catch {} // none yet, or unreadable: start empty rather than not at all
  }

  looted ({ x, y, z }, dimension) {
    return this.chests.some(c => c.x === Math.floor(x) && c.y === Math.floor(y) && c.z === Math.floor(z) && c.dimension === dimension)
  }

  addChest ({ x, y, z }, dimension) {
    if (this.looted({ x, y, z }, dimension)) return
    this.chests = [...this.chests, { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z), dimension }].slice(-MAX_CHESTS)
    this.save()
  }

  // The places searched in this dimension: [{ x, z }].
  areasIn (dimension) {
    return this.areas.filter(a => a.dimension === dimension)
  }

  addArea ({ x, z }, dimension) {
    this.areas = [...this.areas, { x: Math.round(x), z: Math.round(z), dimension }].slice(-MAX_AREAS)
    this.save()
  }

  save () {
    if (!this.file) return
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, JSON.stringify({ chests: this.chests, areas: this.areas }) + '\n')
    } catch (err) {
      console.log(`Could not save the looted chests: ${err.message}`) // kept in memory until the bot restarts
    }
  }
}

module.exports = { LootMemory }
