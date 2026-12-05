// Draws site/img/smelter.svg: an isometric, slightly exploded drawing of the metal smelter
// (doc/command-tree.md#metal-smelter) with numbered callouts; the pages carry the legend.
// Run: node scripts/drawSmelter.js. The numbers match the legend on site/skills.html and site/en/skills.html.
const fs = require('fs')
const path = require('path')
const out = process.argv[2] || path.join(__dirname, '..', 'site', 'img', 'smelter.svg')

const S = 46 // block edge in px
const A = S * 0.866
const B = S * 0.5
const GAP = 1.14 // exploded: block positions spread a little so every block reads

// x: along the row, z: 1 = front, 0 = back, y: up. Viewer at +x, +z, +y.
const blocks = []
const add = (kind, x, y, z, extra = {}) => blocks.push({ kind, x, y, z, ...extra })
// front row
for (const [i, ore] of ['iron', 'copper', 'gold'].entries()) {
  add('chest', i, 3, 1, { ore })
  add('hopper', i, 2, 1)
  add('furnace', i, 1, 1)
  add('hopper', i, 0, 1)
}
add('chest', 3, 0, 1, { ingot: 'iron' })
add('chest', 4, 0, 1, { ingot: 'gold' })
// back row: coal chest over a chain of hoppers, which feed the hoppers in the furnaces' backs
const BACK = -0.9 // pulled back so the coal row shows behind the furnaces
add('chest', 3, 3, BACK, { ore: 'coal' })
for (let x = 0; x <= 3; x++) add('hopper', x, 2, BACK)
for (let x = 0; x <= 2; x++) add('hopper', x, 1, BACK)

const ORE = { iron: '#d8af93', copper: '#e0794a', gold: '#f2c932', coal: '#2b2b2b' }
const COLORS = {
  chest: { top: '#c58f3d', left: '#9a6a26', right: '#83591f', line: '#4a3210' },
  hopper: { top: '#6b6f73', left: '#4c4f52', right: '#3d4043', line: '#232527' },
  furnace: { top: '#9a9c9e', left: '#7d7f82', right: '#686a6d', line: '#3e4042' }
}

function project (x, y, z) {
  return [(x - z) * A, (x + z) * B - y * S]
}
const P = pts => pts.map(p => p.map(n => n.toFixed(1)).join(',')).join(' ')

// faces of the unit cube at (x, y, z) scaled by k around its centre
function faces (b, k = 1) {
  const cx = b.x * GAP + 0.5; const cy = b.y * GAP; const cz = b.z * GAP + 0.5
  const h = k / 2
  const v = (dx, dy, dz) => project(cx + dx, cy + 0.5 - 0.5 * k + dy, cz + dz)
  const top = [v(-h, k, -h), v(h, k, -h), v(h, k, h), v(-h, k, h)]
  const left = [v(-h, k, h), v(h, k, h), v(h, 0, h), v(-h, 0, h)] // facing +z (down-left on screen)
  const right = [v(h, k, h), v(h, k, -h), v(h, 0, -h), v(h, 0, h)] // facing +x (down-right)
  return { top, left, right }
}

// a point on a face: u, w in 0..1 across the face
function on (face, u, w) {
  const [p0, p1, , p3] = face
  return [p0[0] + (p1[0] - p0[0]) * u + (p3[0] - p0[0]) * w, p0[1] + (p1[1] - p0[1]) * u + (p3[1] - p0[1]) * w]
}
const quad = (face, u0, w0, u1, w1) => [on(face, u0, w0), on(face, u1, w0), on(face, u1, w1), on(face, u0, w1)]

function draw (b) {
  const c = COLORS[b.kind]
  const parts = []
  const poly = (pts, fill, stroke = c.line, extra = '') => parts.push(`<polygon points="${P(pts)}" fill="${fill}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"${extra}/>`)
  if (b.kind === 'hopper') {
    const f = faces(b, 0.86)
    poly(f.top, c.top); poly(f.left, c.left); poly(f.right, c.right)
    poly(quad(f.top, 0.2, 0.2, 0.8, 0.8), '#2a2c2e', '#1c1d1e')
    poly(quad(f.left, 0.3, 0.55, 0.7, 1), '#35383a') // the spout
    return parts.join('')
  }
  const f = faces(b, b.kind === 'chest' ? 0.9 : 1)
  poly(f.top, c.top); poly(f.left, c.left); poly(f.right, c.right)
  if (b.kind === 'chest') {
    // lid seam and latch
    for (const face of [f.left, f.right]) parts.push(`<polyline points="${P([on(face, 0, 0.36), on(face, 1, 0.36)])}" stroke="${c.line}" stroke-width="2" fill="none"/>`)
    poly(quad(f.left, 0.42, 0.24, 0.58, 0.5), '#cfd3d6', '#55595c')
    if (b.ore) poly(quad(f.top, 0.3, 0.3, 0.7, 0.7), ORE[b.ore], '#3a2a10')
    if (b.ingot) {
      poly(quad(f.top, 0.18, 0.3, 0.82, 0.48), ORE[b.ingot], '#5a4a20')
      poly(quad(f.top, 0.18, 0.56, 0.82, 0.74), ORE[b.ingot], '#5a4a20')
    }
  }
  if (b.kind === 'furnace') {
    // bricks on the sides, a lit mouth in front
    for (const face of [f.left, f.right]) {
      for (const w of [0.33, 0.66]) parts.push(`<polyline points="${P([on(face, 0, w), on(face, 1, w)])}" stroke="${c.line}" stroke-opacity="0.45" stroke-width="1" fill="none"/>`)
    }
    poly(quad(f.left, 0.22, 0.42, 0.78, 0.84), '#2b2220', '#1a1412')
    poly(quad(f.left, 0.28, 0.56, 0.72, 0.8), '#ff9a3c', '#c2561a', ' class="glow"')
    poly(quad(f.top, 0.25, 0.25, 0.75, 0.75), '#7a7c7f', c.line)
  }
  return parts.join('')
}

// painter's order: back to front, bottom to top
const order = [...blocks].sort((p, q) => (p.x + p.z) - (q.x + q.z) || p.y - q.y || p.z - q.z)
const body = order.map(draw).join('\n')

// grass ground under it
const ground = []
for (let x = -1.6; x < 5.4; x += 1) {
  for (let z = -1.4; z < 2.2; z += 1) {
    const g = project
    const y = -0.12
    const pts = [g(x, y, z), g(x + 1, y, z), g(x + 1, y, z + 1), g(x, y, z + 1)]
    ground.push({ x, z, pts })
  }
}
const groundSvg = ground.map(({ pts }) => `<polygon points="${P(pts)}" fill="#6fae4f" stroke="#5a9a3c" stroke-width="1"/>`).join('')
const edge = [project(-1.6, -0.12, 2.6), project(5.4 + 0, -0.12, 2.6), project(5.4, -0.62, 2.6), project(-1.6, -0.62, 2.6)]
const edge2 = [project(5.4, -0.12, 2.6), project(5.4, -0.12, -1.4), project(5.4, -0.62, -1.4), project(5.4, -0.62, 2.6)]

// callouts: [number, block, which face point, label direction]
const centre = (x, y, z, k = 1) => project(x * GAP + 0.5, y * GAP + 0.5 * k, z * GAP + 0.5)
const callouts = [
  [1, centre(0, 3, 1), [-150, -40]], // ore chests
  [2, centre(0, 2, 1, 0.86), [-150, -10]], // top hoppers
  [3, centre(0, 1, 1), [-150, 20]], // blast furnaces
  [4, centre(3, 3, BACK), [90, -40]], // coal chest
  [5, centre(3, 2, BACK, 0.86), [110, 10]], // coal hopper chain
  [6, centre(1, 0, 1, 0.86), [-110, 80]], // output hoppers
  [7, centre(3.5, 0, 1), [90, 60]] // double chest of ingots
]
const calloutSvg = callouts.map(([n, [x, y], [dx, dy]]) => {
  const tx = x + dx; const ty = y + dy
  return `<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${tx.toFixed(1)}" y2="${ty.toFixed(1)}" class="lead"/>` +
    `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" class="dot"/>` +
    `<circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="15" class="num"/>` +
    `<text x="${tx.toFixed(1)}" y="${(ty + 5).toFixed(1)}" text-anchor="middle" class="numt">${n}</text>`
}).join('\n')

// bounds
const all = [...blocks.flatMap(b => Object.values(faces(b)).flat()), ...ground.flatMap(g => g.pts), ...edge, ...edge2,
  ...callouts.map(([, [x, y], [dx, dy]]) => [x + dx, y + dy])]
const xs = all.map(p => p[0]); const ys = all.map(p => p[1])
const pad = 24
const minX = Math.min(...xs) - pad; const minY = Math.min(...ys) - pad
const w = Math.max(...xs) - minX + pad; const h = Math.max(...ys) - minY + pad

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX.toFixed(0)} ${minY.toFixed(0)} ${w.toFixed(0)} ${h.toFixed(0)}" role="img">
<style>
  .lead { stroke: #1f2421; stroke-width: 1.5; }
  .dot { fill: #1f2421; }
  .num { fill: #ffffff; stroke: #1f2421; stroke-width: 2; }
  .numt { font: 700 16px "Segoe UI", system-ui, sans-serif; fill: #1f2421; }
  @media (prefers-color-scheme: dark) {
    .lead { stroke: #e6e9e6; } .dot { fill: #e6e9e6; }
    .num { fill: #1f2321; stroke: #e6e9e6; } .numt { fill: #e6e9e6; }
  }
</style>
<polygon points="${P(edge)}" fill="#845a3a" stroke="#6b4429"/>
<polygon points="${P(edge2)}" fill="#6b4429" stroke="#5a3820"/>
${groundSvg}
${body}
${calloutSvg}
</svg>
`
fs.writeFileSync(out, svg)
console.log('written', out, w.toFixed(0), 'x', h.toFixed(0))
