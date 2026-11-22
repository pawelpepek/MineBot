// The MineBot shortcut's icon: a pixel-art grass block, drawn here and written as a .ico (PNG images
// inside), so no image file or package is needed. Used by `npm run panel:install` (scripts/panel.js).
const zlib = require('zlib')

const COLORS = {
  g: [106, 176, 76], // grass
  G: [84, 145, 58], // darker grass
  d: [134, 96, 67], // dirt
  D: [107, 75, 52], // darker dirt
  s: [150, 150, 150] // a pebble
}
const ART = [
  'gggGggggggGggggg',
  'ggggggGgggggggGg',
  'gGgggggggGgggggg',
  'gggggGggggggGggg',
  'ggdgggggGgggggdg',
  'gddgGggdggggdddg',
  'dddgddddddggdddd',
  'dDdddddDdddddDdd',
  'dddddsdddDdddddd',
  'ddDdddddddddDddd',
  'dddddddDddsddddd',
  'dDddddddddddddDd',
  'ddddDdddddDddddd',
  'dddddddddddddddd',
  'ddsddDddddddDdsd',
  'dddddddddDdddddd'
]

function chunk (type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(zlib.crc32(body))
  return Buffer.concat([length, body, crc])
}

// The block at `size` × `size` pixels, as a PNG.
function png (size) {
  const scale = size / ART.length
  const rows = []
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4) // filter byte 0, then RGBA
    for (let x = 0; x < size; x++) {
      const [r, g, b] = COLORS[ART[Math.floor(y / scale)][Math.floor(x / scale)]]
      row.set([r, g, b, 255], 1 + x * 4)
    }
    rows.push(row)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 6, 0, 0, 0], 8) // 8 bits, RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function icon (sizes = [16, 32, 48, 256]) {
  const images = sizes.map(png)
  const header = Buffer.alloc(6)
  header.writeUInt16LE(1, 2) // an icon
  header.writeUInt16LE(sizes.length, 4)
  let offset = 6 + 16 * sizes.length
  const entries = sizes.map((size, i) => {
    const entry = Buffer.alloc(16)
    entry[0] = size % 256 // 0 means 256
    entry[1] = size % 256
    entry.writeUInt16LE(1, 4) // colour planes
    entry.writeUInt16LE(32, 6) // bits per pixel
    entry.writeUInt32LE(images[i].length, 8)
    entry.writeUInt32LE(offset, 12)
    offset += images[i].length
    return entry
  })
  return Buffer.concat([header, ...entries, ...images])
}

module.exports = { icon, png }
