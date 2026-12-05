const fs = require('fs')
const path = require('path')
const { dataPath } = require('../paths')

const PLANS_DIR = dataPath('plans')

// Plans survive restarts (doc/agent.md): one JSON file per plan in data/plans/ (git-ignored, it
// describes your game), plus the next plan number — numbers never shift or come back, so plan 2
// stays plan 2 when plan 1 ends. dir null keeps everything in memory (tests).
class PlanStore {
  constructor (dir = PLANS_DIR) {
    this.dir = dir
    this.plans = new Map()
    this.nextNumber = 1
    if (!dir) return
    try {
      for (const file of fs.readdirSync(dir)) {
        if (/^\d+\.json$/.test(file)) {
          const plan = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
          this.plans.set(plan.id, plan)
        }
      }
      this.nextNumber = JSON.parse(fs.readFileSync(path.join(dir, 'next.json'), 'utf8')).next
    } catch {
      // none yet, or unreadable: start from what was read
    }
    this.nextNumber = Math.max(this.nextNumber, ...[...this.plans.keys()].map(id => id + 1))
  }

  nextId () {
    const id = this.nextNumber++
    this.write('next.json', { next: this.nextNumber })
    return id
  }

  get (id) {
    return this.plans.get(id) ?? null
  }

  // Oldest first.
  all () {
    return [...this.plans.values()].sort((a, b) => a.id - b.id)
  }

  save (plan) {
    plan.updated = new Date().toISOString()
    this.plans.set(plan.id, plan)
    this.write(`${plan.id}.json`, plan)
  }

  remove (id) {
    this.plans.delete(id)
    if (!this.dir) return
    try {
      fs.rmSync(path.join(this.dir, `${id}.json`), { force: true })
    } catch (err) {
      console.log(`Could not remove plan ${id}: ${err.message}`)
    }
  }

  write (file, data) {
    if (!this.dir) return
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      fs.writeFileSync(path.join(this.dir, file), JSON.stringify(data, null, 2) + '\n')
    } catch (err) {
      console.log(`Could not save ${file}: ${err.message}`) // kept in memory until the bot restarts
    }
  }
}

module.exports = { PlanStore }
