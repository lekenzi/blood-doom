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
  const sec = k => k === 0xffff ? null : { id: d.readUInt16LE(s.pos + k * 30 + 28), floor: d.readInt16LE(c.pos + 26 * d.readUInt16LE(s.pos + k * 30 + 28)), tag: d.readUInt16LE(c.pos + 26 * d.readUInt16LE(s.pos + k * 30 + 28) + 24) }
  for (let k = 0; k < l.size / 14; k++) {
    const at = l.pos + k * 14
    const [x1, y1] = vx(d.readUInt16LE(at)), [x2, y2] = vx(d.readUInt16LE(at + 2))
    out.push({ x1, y1, x2, y2, flags: d.readUInt16LE(at + 4), special: d.readUInt16LE(at + 6), tag: d.readUInt16LE(at + 8), front: sec(d.readUInt16LE(at + 10)), back: sec(d.readUInt16LE(at + 12)) })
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
  face(g, l); g.calm()
  g.frame()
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
g.map(1, 1); face(g, doors[0]); g.calm(); g.frame(); g.frame(KEY.use)
let tics = 1
while (g.peek().movers > 0 && tics < 2000) { g.frame(); tics++ }
check('a door closes again by itself', tics > 150 && tics < 400, `${tics} tics`)

// Lifts
for (const l of m1.filter(l => l.special === 62)) {
  g.map(1, 1); face(g, l); g.frame(); g.frame(KEY.use)
  check('a lift switch starts a lift', g.peek().movers > 0)
}

// Exit
g.map(1, 1); face(g, m1.find(l => l.special === 11)); g.frame()
g.frame(KEY.use)
g.frame()
check('the exit switch shows the tally', g.peek().tally === 1)
check('and use moves on', g.frame(KEY.use) === 1)

// Things
const things = map => {
  const t = names[names.findIndex(l => l.name === map) + 1], out = []
  for (let at = t.pos; at < t.pos + t.size; at += 10) out.push({ x: d.readInt16LE(at), y: d.readInt16LE(at + 2), what: d.readUInt16LE(at + 6), flags: d.readUInt16LE(at + 8) })
  return out
}
const visit = (what, map = 'E1M1') => {
  const t = things(map).find(t => t.what === what && t.flags & 2 && !(t.flags & 16))
  if (!t) return false
  g.map(Number(map[1]), Number(map[3])); g.place(t.x, t.y, 0); g.frame()
  return true
}
let armed = 0, guns = 0
for (const [what, weapon] of [[2001, 2], [2002, 3], [2003, 4], [2005, 7]]) {
  for (let m = 1; m <= 9; m++) {
    if (!visit(what, `E1M${m}`)) continue
    guns++
    for (let i = 0; i < 40; i++) g.frame()
    if (g.peek().weapon === weapon) armed++
    break
  }
}
check('walking over a weapon picks it up and draws it', guns > 2 && armed === guns, `${armed}/${guns}`)

// Locked doors
const keys = { 5: 1, 6: 2, 13: 4 }, locks = { 26: 1, 27: 2, 28: 4 }
for (const [special, key] of Object.entries(locks)) {
  let done = false
  for (let m = 1; m <= 9 && !done; m++) {
    const l = lines(`E1M${m}`).find(l => l.special === Number(special) && l.back)
    if (!l) continue
    done = true
    g.map(1, m); face(g, l); g.frame(); g.frame(KEY.use)
    const shut = g.peek().movers === 0 && g.peek().message > 0
    g.map(1, m); face(g, l); g.arm(); g.frame(); g.frame(KEY.use)
    check(`door type ${special} needs its key`, shut && g.peek().movers > 0)
  }
}
check('a key can be picked up', visit(5) && (g.peek().keys & 1) === 1)

// Fighting: stand still in front of the nearest monsters and lose; shoot back and win some.
g.map(1, 1, 2)
for (let i = 0; i < 80; i++) g.frame(KEY.fwd | KEY.run)
let i = 0
while (g.peek().hp > 0 && i++ < 6000) g.frame(i % 50 < 2 ? KEY.fire : 0)
check('monsters can kill the player', g.peek().hp === 0, `after ${i} tics`)
for (let k = 0; k < 60; k++) g.frame()
check('use restarts the map after dying', g.frame(KEY.use) === 3)
let kills = 0
for (const gun of [1, 2, 3, 4, 5, 6, 7]) {
  let best = 0
  for (const t of things('E1M1').filter(t => [3004, 9, 3001, 3002].includes(t.what) && t.flags & 2 && !(t.flags & 16))) {
    g.map(1, 1); g.place(t.x - (gun === 1 ? 44 : 120), t.y, 0); g.arm()
    for (let k = 0; k < 60; k++) g.frame(KEY.weapon(gun))
    for (let k = 0; k < 150; k++) g.frame(KEY.fire)
    best = Math.max(best, g.peek().kills)
    if (best) break
  }
  if (best) kills++
  else console.log('     weapon', gun, 'killed nothing')
}
check('every weapon can kill', kills === 7, `${kills}/7`)

// Crushers
{
  let tested = false, hurt = false
  for (let e = 1; e <= 4 && !tested; e++) for (let m = 1; m <= 9 && !tested; m++) {
    const all = lines(`E${e}M${m}`), l = all.find(l => [6, 25, 73, 77, 141].includes(l.special) && l.front && l.back && l.tag)
    if (!l) continue
    const edge = all.filter(k => k.back && (k.front.tag === l.tag) !== (k.back.tag === l.tag))
    if (!edge.length) continue
    tested = true
    // Set it off by stepping over the line, then stand on the crusher's edge.
    for (const k of edge) {
      g.map(e, m); face(g, l, 20); g.frame()
      for (let i = 0; i < 20; i++) g.frame(KEY.fwd)
      if (!g.peek().movers) { face(g, { ...l, x1: l.x2, y1: l.y2, x2: l.x1, y2: l.y1 }, 20); for (let i = 0; i < 20; i++) g.frame(KEY.fwd) }
      hurt ||= g.peek().movers > 0
      break
    }
  }
  check('a crusher starts when its line is crossed', tested && hurt)
}

// Saves
g.map(1, 3); g.arm()
for (let i = 0; i < 300; i++) g.frame(KEY.fwd | (i % 9 < 5 ? KEY.fire : 0), Math.sin(i / 20) / 20)
const slot = g.save(), then = JSON.stringify(g.peek())
const run = () => { for (let i = 0; i < 200; i++) g.frame(KEY.fwd | KEY.fire, 0.01); return JSON.stringify(g.peek()) }
const ahead = run()
g.map(2, 2)
check('a save restores', g.restore(slot) && JSON.stringify(g.peek()) === then)
check('and play carries on identically', run() === ahead)
check('a damaged save is refused', !g.restore(slot.slice(0, slot.length / 2)) && !g.restore(new TextEncoder().encode('no')))
g.map(1, 1); g.arm(); g.frame()
g.map(1, 2, 1, 1)
check('weapons and health carry to the next map', g.peek().hp === 200 && g.peek().keys === 0)
}

// Random play on every map. A trap in the module throws and fails the run.
if (part === 'rules') process.exit(failed ? 1 : 0)
let seed = 7
const rnd = n => (seed = (seed * 48271) % 2147483647) % n
const specials = new Set()
let fought = 0, died = 0, worst = 0, walls = 0, total = 0, frames = 0
const episodes = part ? [Number(part)] : [1, 2, 3, 4]
for (const e of episodes) for (let m = 1; m <= 9; m++) {
  if (!g.map(e, m)) { check(`E${e}M${m} loads`, false); continue }
  const all = lines(`E${e}M${m}`), solid = all.filter(l => !l.back)
  // Press and cross every line that does something, and let it run.
  try {
    let n = 0
    for (const l of all.filter(l => l.special && l.special !== 48)) {
      if (n++ % 40 === 0) g.map(e, m)
      g.arm(); face(g, l, 20); g.frame(); g.frame(KEY.use)
      for (let i = 0; i < 12; i++) if (g.frame(KEY.fwd | KEY.run | KEY.fire)) break
      if (g.peek().tally || g.peek().hp === 0) g.map(e, m)
      specials.add(l.special)
    }
    for (let i = 0; i < 400; i++) g.frame()
  } catch (err) { check(`E${e}M${m} specials`, false, String(err)); process.exit(1) }
  g.map(e, m, m % 3); g.arm()
  let keys = KEY.fwd, turn = 0, prev = g.peek()
  try {
    for (let i = 0; i < 2500; i++) {
      if (i % 20 === 0) { keys = [1, 1, 1, 1 | 16, 17, 5, 9, 2, 4, 8][rnd(10)]; turn = (rnd(200) - 100) / 1500 }
      const t = performance.now()
      const out = g.frame(keys | (i % 8 < 4 ? KEY.use : 0) | (i % 60 < 40 ? KEY.fire : 0) | (i % 200 < 3 ? KEY.weapon(1 + rnd(9)) : 0) | (i % 500 > 480 ? KEY.map : 0), turn)
      const ms = performance.now() - t
      worst = Math.max(worst, ms); total += ms; frames++
      const now = g.peek()
      if (Math.hypot(now.x - prev.x, now.y - prev.y) < 40 && solid.some(l => cross(l, prev, now))) walls++
      prev = now
      if (out) { if (out === 3) died++; else fought += now.kills; g.map(e, m, m % 3); g.arm(); prev = g.peek() }
    }
    fought += g.peek().kills
    const s = g.save()
    if (g.peek().hp > 0 && !g.peek().tally && !(s && g.restore(s))) check(`E${e}M${m} save`, false)
  } catch (err) { check(`E${e}M${m} random play`, false, String(err)); process.exit(1) }
}
check(`${episodes.length * 9} maps of random play without a trap`, true, `${frames} frames, mean ${(total / frames).toFixed(2)} ms, worst ${worst.toFixed(1)} ms`)
check('monsters died and the player did too', fought > 0 && died > 0, `${fought} kills, ${died} deaths, ${specials.size} kinds of special line used`)
check('never passed through a solid wall', walls === 0, `${walls} crossings`)
process.exit(failed ? 1 : 0)
