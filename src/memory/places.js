const fs = require('fs')
const path = require('path')
const { Vec3 } = require('vec3')
const { dataPath } = require('../paths')

const PLACES_PATH = dataPath('places.json')

// Places the player showed the bot ("tu jest kopalnia"), kept in data/places.json (git-ignored) so
// they survive a restart: { name: { x, y, z, dimension } }.
class Places {
  constructor (file = PLACES_PATH) {
    this.file = file
    try {
      this.places = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      this.places = {} // none yet, or unreadable: start empty rather than not at all
    }
  }

  // → { position: Vec3, dimension } or null
  get (name) {
    const place = this.places[name]
    return place ? { position: new Vec3(place.x, place.y, place.z), dimension: place.dimension } : null
  }

  // Every remembered place: [{ name, position, dimension }] — "jakie znasz miejsca?"
  all () {
    return Object.keys(this.places).map(name => ({ name, ...this.get(name) }))
  }

  set (name, position, dimension) {
    const { x, y, z } = position.floored()
    this.places[name] = { x, y, z, dimension }
    this.save()
  }

  remove (name) {
    delete this.places[name]
    this.save()
  }

  save () {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, JSON.stringify(this.places, null, 2) + '\n')
    } catch (err) {
      console.log(`Could not save places: ${err.message}`) // kept in memory until the bot restarts
    }
  }
}

module.exports = { Places }
