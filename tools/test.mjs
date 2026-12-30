// End-to-end checks on the built module. Usage: node tools/test.mjs path/to/freedoom1.wad [part]
// Parts are independent, so they can run side by side: `rules`, or an episode number 1-4.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { open, KEY } from './play.mjs'

const wad = process.argv[2], part = process.argv[3]
const wasm = fileURLToPath(new URL('../docs/doom.wasm', import.meta.url))
let failed = 0
const check = (name, ok, note = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, note); if (!ok) failed++ }

// Read a map's lines straight from the WAD, so the checks don't rely on the engine's own loader.
const d = fs.readFileSync(wad)
const dir = d.readUInt32LE(8), names = []
for (let i = 0; i < d.readUInt32LE(4); i++) {
  const at = dir + i * 16
  names.push({ pos: d.readUInt32LE(at), size: d.readUInt32LE(at + 4), name: d.toString('latin1', at + 8, at + 16).replace(/\0.*/, '') })
}
function lines(map) {
  const i = names.findIndex(l => l.name === map)
  const v = names[i + 4], l = names[i + 2], s = names[i + 3], c = names[i + 8], out = []
  const vx = k => [d.readInt16LE(v.pos + k * 4), d.readInt16LE(v.pos + k * 4 + 2)]
  const sec = k => k === 0xffff ? null : { id: d.readUInt16LE(s.pos + k * 30 + 28), floor: d.readInt16LE(c.pos + 26 * d.readUInt16LE(s.pos + k * 30 + 28)) }
  for (let k = 0; k < l.size / 14; k++) {
    const at = l.pos + k * 14
    const [x1, y1] = vx(d.readUInt16LE(at)), [x2, y2] = vx(d.readUInt16LE(at + 2))
    out.push({ x1, y1, x2, y2, special: d.readUInt16LE(at + 6), tag: d.readUInt16LE(at + 8), front: sec(d.readUInt16LE(at + 10)), back: sec(d.readUInt16LE(at + 12)) })
  }
  return out
}
// Stand `dist` in front of a line's middle, facing it.
function face(g, l, dist = 32) {
  const dx = l.x2 - l.x1, dy = l.y2 - l.y1, n = Math.hypot(dx, dy)
  g.place((l.x1 + l.x2) / 2 + dy / n * dist, (l.y1 + l.y2) / 2 - dx / n * dist, Math.atan2(dx, -dy))
}
const cross = (l, p, q) => {
  const side = (ax, ay, bx, by, x, y) => Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax))
  return side(l.x1, l.y1, l.x2, l.y2, p.x, p.y) !== side(l.x1, l.y1, l.x2, l.y2, q.x, q.y) &&
    side(p.x, p.y, q.x, q.y, l.x1, l.y1) !== side(p.x, p.y, q.x, q.y, l.x2, l.y2)
}

const g = await open(wasm, wad)
check('rejects a map the WAD lacks', g.map(9, 9) === 0)

if (!part || part === 'rules') {
// Doors
g.map(1, 1)
const m1 = lines('E1M1')
const doors = m1.filter(l => l.special === 1 && l.back)
let opened = 0, passed = 0
for (const l of doors) {
  g.map(1, 1)
  face(g, l)
  g.frame(KEY.use)
  if (g.peek().movers > 0) opened++
  for (let i = 0; i < 70; i++) g.frame()
  const from = g.peek()
  for (let i = 0; i < 25; i++) g.frame(KEY.fwd)
  if (cross(l, from, g.peek())) passed++
}
check('every manual door in E1M1 opens', opened === doors.length, `${opened}/${doors.length}`)
check('and can be walked through', passed === doors.length, `${passed}/${doors.length}`)
g.map(1, 1); face(g, doors[0])
let p0 = g.peek()
for (let i = 0; i < 60; i++) g.frame(KEY.fwd | KEY.run)
check('a closed door stops the player', !cross(doors[0], p0, g.peek()))
g.map(1, 1); face(g, doors[0]); g.frame(KEY.use)
let tics = 1
while (g.peek().movers > 0 && tics < 2000) { g.frame(); tics++ }
check('a door closes again by itself', tics > 150 && tics < 400, `${tics} tics`)

// Lifts
for (const l of m1.filter(l => l.special === 62)) {
  g.map(1, 1); face(g, l); g.frame(KEY.use)
  check('a lift switch starts a lift', g.peek().movers > 0)
}

// Exit
g.map(1, 1); face(g, m1.find(l => l.special === 11))
check('the exit switch ends the map', g.frame(KEY.use) === 1)

}

// Random play on every map. A trap in the module throws and fails the run.
if (part === 'rules') process.exit(failed ? 1 : 0)
let seed = 7
const rnd = n => (seed = (seed * 48271) % 2147483647) % n
let worst = 0, walls = 0, total = 0, frames = 0
const episodes = part ? [Number(part)] : [1, 2, 3, 4]
for (const e of episodes) for (let m = 1; m <= 9; m++) {
  if (!g.map(e, m)) { check(`E${e}M${m} loads`, false); continue }
  const solid = lines(`E${e}M${m}`).filter(l => !l.back)
  let keys = KEY.fwd, turn = 0, prev = g.peek()
  try {
    for (let i = 0; i < 2500; i++) {
      if (i % 20 === 0) { keys = [1, 1, 1, 1 | 16, 17, 5, 9, 2, 4, 8][rnd(10)]; turn = (rnd(200) - 100) / 1500 }
      const t = performance.now()
      const out = g.frame(keys | (i % 8 < 4 ? KEY.use : 0), turn)
      const ms = performance.now() - t
      worst = Math.max(worst, ms); total += ms; frames++
      const now = g.peek()
      if (Math.hypot(now.x - prev.x, now.y - prev.y) < 40 && solid.some(l => cross(l, prev, now))) walls++
      prev = now
      if (out) { g.map(e, m); prev = g.peek() }
    }
  } catch (err) { check(`E${e}M${m} random play`, false, String(err)); process.exit(1) }
}
check(`${episodes.length * 9} maps of random play without a trap`, true, `${frames} frames, mean ${(total / frames).toFixed(2)} ms, worst ${worst.toFixed(1)} ms`)
check('never passed through a solid wall', walls === 0, `${walls} crossings`)
process.exit(failed ? 1 : 0)
