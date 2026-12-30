// The browser half: loads the module and the WAD, passes input in and copies frames out.
const W = 640, H = 400
const KEY = { fwd: 1, back: 2, left: 4, right: 8, run: 16, use: 32 }
const KEYS = {
  KeyW: KEY.fwd, ArrowUp: KEY.fwd, KeyS: KEY.back, ArrowDown: KEY.back, KeyA: KEY.left, KeyD: KEY.right,
  ShiftLeft: KEY.run, ShiftRight: KEY.run, KeyE: KEY.use, Space: KEY.use,
}
const TURN = { ArrowLeft: 1, ArrowRight: -1 }

const $ = id => document.getElementById(id)
const screen = $('screen'), menu = $('menu'), play = $('play'), pick = $('map'), bar = $('bar'), note = $('note'), use = $('use'), back = $('back')
const ctx = screen.getContext('2d', { alpha: false })
const image = ctx.createImageData(W, H)

let engine, handle, fb
let playing = false, last = 0, turn = 0, noteTimer = 0
let at = { e: 1, m: 1 }
const down = new Set()

for (let e = 1; e <= 4; e++) {
  const group = document.createElement('optgroup')
  group.label = `Episode ${e}`
  for (let m = 1; m <= 9; m++) group.append(new Option(`E${e}M${m}`, `${e} ${m}`))
  pick.append(group)
}

function say(text, ms = 2500) {
  note.textContent = text
  note.hidden = false
  clearTimeout(noteTimer)
  noteTimer = setTimeout(() => { note.hidden = true }, ms)
}

async function download(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  const total = Number(res.headers.get('content-length')) || 10_300_000
  const parts = []
  let got = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    bar.value = Math.min(got / total, 1)
  }
  const blob = new Blob(parts)
  // Some servers unpack .gz files on the way, so look at the bytes rather than the name.
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer())
  if (head[0] !== 0x1f || head[1] !== 0x8b) return new Uint8Array(await blob.arrayBuffer())
  return new Uint8Array(await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
}

async function load() {
  const [code, wad] = await Promise.all([
    fetch('doom.wasm').then(r => { if (!r.ok) throw new Error(`doom.wasm answered ${r.status}`); return r.arrayBuffer() }),
    download('freedoom1.wad.gz'),
  ])
  engine = (await WebAssembly.instantiate(code, {})).instance.exports
  engine.__wasm_call_ctors?.()
  const p = engine.blood_alloc(wad.length, 16) >>> 0
  if (!p) throw new Error('not enough memory')
  new Uint8Array(engine.memory.buffer).set(wad, p)
  handle = engine.doom_new(p, wad.length)
  engine.blood_free(p, wad.length)
  if (!handle) throw new Error('the game data is damaged')
  fb = engine.blood_alloc(W * H * 4, 16) >>> 0
  enter(1, 1)
  draw(0, 0, 0)
  bar.hidden = true
  play.disabled = false
  play.textContent = 'Play'
}

function enter(e, m) {
  if (!engine.doom_map(handle, e, m)) return false
  at = { e, m }
  pick.value = `${e} ${m}`
  return true
}

function draw(keys, angle, dt) {
  const exit = engine.doom_frame(handle, fb, W * H, keys, angle, dt)
  // Growing the module's memory replaces its buffer, so take a new view each frame.
  image.data.set(new Uint8ClampedArray(engine.memory.buffer, fb, W * H * 4))
  ctx.putImageData(image, 0, 0)
  return exit
}

function next(exit) {
  const { e, m } = at
  // The secret exit leads to map 9, and map 8 ends the episode.
  if (exit === 2) enter(e, 9)
  else if (m === 8) enter(e % 4 + 1, 1)
  else enter(e, m === 9 ? [4, 6, 7, 3][e - 1] : m + 1)
  say(`E${at.e}M${at.m}`)
}

function fail(err) {
  console.error(err)
  playing = false
  menu.hidden = false
  use.hidden = back.hidden = true
  play.disabled = true
  play.textContent = 'Stopped'
  say(`Something went wrong: ${err.message}. Reload to try again.`, 1e9)
}

function tick(now) {
  if (!playing) return
  const dt = Math.min((now - last) / 1000, 0.25)
  last = now
  let keys = touch.keys
  for (const code of down) {
    keys |= KEYS[code] ?? 0
    turn += (TURN[code] ?? 0) * (down.has('ShiftLeft') || down.has('ShiftRight') ? 4 : 2.4) * dt
  }
  const angle = turn
  turn = 0
  try {
    const exit = draw(keys, angle, dt)
    if (exit) next(exit)
  } catch (err) { return fail(err) }
  requestAnimationFrame(tick)
}

function start() {
  const [e, m] = pick.value.split(' ').map(Number)
  if (e !== at.e || m !== at.m) { enter(e, m); say(`E${e}M${m}`) }
  menu.hidden = true
  use.hidden = back.hidden = !matchMedia('(pointer: coarse)').matches
  playing = true
  last = performance.now()
  screen.focus()
  lock()
  requestAnimationFrame(tick)
}

function pause() {
  if (!playing) return
  playing = false
  down.clear()
  touch.keys = 0
  menu.hidden = false
  use.hidden = back.hidden = true
  play.textContent = 'Resume'
  play.focus()
}

// Mouse look is a bonus: browsers may refuse it, and the arrow keys still turn.
function lock() {
  if (matchMedia('(pointer: coarse)').matches) return
  try { screen.requestPointerLock?.()?.catch?.(() => {}) } catch {}
}

play.addEventListener('click', start)
back.addEventListener('click', pause)
pick.addEventListener('change', () => { play.textContent = 'Play' })
screen.addEventListener('click', () => { if (playing && !document.pointerLockElement) lock() })
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) pause() })
document.addEventListener('mousemove', ev => { if (playing && document.pointerLockElement) turn -= ev.movementX * 0.0025 })
addEventListener('keydown', ev => {
  if (!playing) return
  if (ev.code === 'Escape') return pause()
  if (ev.code in KEYS || ev.code in TURN) { down.add(ev.code); ev.preventDefault() }
})
addEventListener('keyup', ev => down.delete(ev.code))
addEventListener('blur', pause)
document.addEventListener('visibilitychange', () => { if (document.hidden) pause() })

// Touch: the left half of the view is a stick, the right half looks around.
const touch = { keys: 0, stick: null, look: null }
screen.addEventListener('pointerdown', ev => {
  if (!playing || ev.pointerType === 'mouse') return
  screen.setPointerCapture(ev.pointerId)
  const spot = { id: ev.pointerId, x: ev.clientX, y: ev.clientY }
  if (ev.clientX < innerWidth / 2) touch.stick = spot
  else touch.look = spot
})
screen.addEventListener('pointermove', ev => {
  if (ev.pointerId === touch.stick?.id) {
    const dx = ev.clientX - touch.stick.x, dy = ev.clientY - touch.stick.y
    touch.keys = (touch.keys & KEY.use) | (dy < -16 ? KEY.fwd : dy > 16 ? KEY.back : 0) | (dx < -24 ? KEY.left : dx > 24 ? KEY.right : 0) | (dy < -64 ? KEY.run : 0)
  } else if (ev.pointerId === touch.look?.id) {
    turn -= (ev.clientX - touch.look.x) * 0.006
    touch.look.x = ev.clientX
  }
})
const lift = ev => {
  if (ev.pointerId === touch.stick?.id) { touch.stick = null; touch.keys &= KEY.use }
  if (ev.pointerId === touch.look?.id) touch.look = null
}
screen.addEventListener('pointerup', lift)
screen.addEventListener('pointercancel', lift)
use.addEventListener('pointerdown', ev => { use.setPointerCapture(ev.pointerId); touch.keys |= KEY.use })
use.addEventListener('pointerup', () => { touch.keys &= ~KEY.use })
use.addEventListener('pointercancel', () => { touch.keys &= ~KEY.use })

load().catch(fail)
