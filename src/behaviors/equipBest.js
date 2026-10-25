const { equipBestArmor, equipBestWeapon } = require('../equipment')

// "Załóż zbroję": puts on the best armor and shield it has and takes its best weapon in hand.
class EquipBest {
  constructor (ctx) {
    this.ctx = ctx
    this.done = false
  }

  start () {
    const { bot, say } = this.ctx
    Promise.all([equipBestArmor(bot), equipBestWeapon(bot)])
      .then(([armor, weapon]) => say(armor > 0 || weapon ? 'equipped' : 'nothingToEquip'))
      .catch(err => console.log(`Equipping failed: ${err.message}`))
      .finally(() => { this.done = true })
  }

  stop () {}
}

module.exports = { EquipBest }
