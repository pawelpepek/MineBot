const { equipBestArmor, equipBestWeapon } = require('../items/equipment')
const { Job } = require('./job')

// "Załóż zbroję": puts on the best armor and shield it has and takes its best weapon in hand.
class EquipBest extends Job {
  async run () {
    const { bot, say } = this.ctx
    const [armor, weapon] = await Promise.all([equipBestArmor(bot), equipBestWeapon(bot)])
    say(armor > 0 || weapon ? 'equipped' : 'nothingToEquip')
  }
}

module.exports = { EquipBest }
