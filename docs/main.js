// The browser half: loads the module and the WAD, passes input in, and copies frames and sound out.
const W = 640, H = 400
const KEY = { fwd: 1, back: 2, left: 4, right: 8, run: 16, use: 32, fire: 64, map: 128 }
const KEYS = {
  KeyW: KEY.fwd, ArrowUp: KEY.fwd, KeyS: KEY.back, ArrowDown: KEY.back, KeyA: KEY.left, KeyD: KEY.right,
  ShiftLeft: KEY.run, ShiftRight: KEY.run, KeyE: KEY.use, Space: KEY.use, KeyF: KEY.fire,
}
for (let n = 1; n <= 7; n++) KEYS[`Digit${n}`] = n << 8
const NEXT_GUN = 8 << 8, LAST_GUN = 9 << 8
const TURN = { ArrowLeft: 1, ArrowRight: -1 }
// The game reads input 35 times a second; a tap shorter than that must still count.
const TAP_MS = 45

const $ = id => document.getElementById(id)
const stage = $('stage'), screen = $('screen'), menu = $('menu'), pad = $('pad'), play = $('play'), bar = $('bar'), note = $('note')
const pick = $('map'), skill = $('skill'), save = $('save'), load = $('load')
const ctx = screen.getContext('2d', { alpha: false })
const image = ctx.createImageData(W, H)
const coarse = matchMedia('(pointer: coarse)')

let engine, handle, fb
let playing = false, begun = false, last = 0, turn = 0, chart = false, noteTimer = 0
let at = { e: 1, m: 1, skill: 1 }
const down = new Set(), taps = new Map()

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

// ── Loading ──────────────────────────────────────────────────────────────────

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
  return head[0] === 0x1f && head[1] === 0x8b ? unzip(blob) : new Uint8Array(await blob.arrayBuffer())
}

const pipe = async (blob, stream) => new Uint8Array(await new Response(blob.stream().pipeThrough(stream)).arrayBuffer())
const unzip = blob => pipe(blob, new DecompressionStream('gzip'))
const zip = blob => pipe(blob, new CompressionStream('gzip'))

// Lends the module `n` bytes for the length of a call.
function lend(n, use) {
  const p = engine.blood_alloc(Math.max(n, 1), 16) >>> 0
  if (!p) throw new Error('not enough memory')
  try { return use(p) } finally { engine.blood_free(p, Math.max(n, 1)) }
}

async function boot() {
  const [code, wad] = await Promise.all([
    fetch('doom.wasm').then(r => { if (!r.ok) throw new Error(`doom.wasm answered ${r.status}`); return r.arrayBuffer() }),
    download('freedoom1.wad.gz'),
  ])
  engine = (await WebAssembly.instantiate(code, {})).instance.exports
  engine.__wasm_call_ctors?.()
  handle = lend(wad.length, p => {
    new Uint8Array(engine.memory.buffer).set(wad, p)
    return engine.doom_new(p, wad.length)
  })
  if (!handle) throw new Error('the game data is damaged')
  fb = engine.blood_alloc(W * H * 4, 16) >>> 0
  enter(1, 1, false)
  draw(0, 0, 0)
  bar.hidden = true
  play.disabled = false
  play.textContent = 'Play'
  load.disabled = !(await stored().catch(() => null))
}

function enter(e, m, keep) {
  const s = Number(skill.value)
  if (!engine.doom_map(handle, e, m, s, keep ? 1 : 0)) return false
  arrived(e, m, s)
  return true
}

function arrived(e, m, s) {
  at = { e, m, skill: s }
  pick.value = `${e} ${m}`
  skill.value = String(s)
  chart = false
  audio?.newSong()
}

// ── Playing ──────────────────────────────────────────────────────────────────

function draw(keys, angle, dt) {
  const exit = engine.doom_frame(handle, fb, W * H, keys, angle, dt)
  // Growing the module's memory replaces its buffer, so take a new view each frame.
  image.data.set(new Uint8ClampedArray(engine.memory.buffer, fb, W * H * 4))
  ctx.putImageData(image, 0, 0)
  return exit
}

function next(exit) {
  const { e, m } = at
  // Dying restarts the map. The secret exit leads to map 9, and map 8 ends the episode.
  if (exit === 3) enter(e, m, false)
  else if (exit === 2) enter(e, 9, true)
  else if (m === 8) enter(e % 4 + 1, 1, false)
  else enter(e, m === 9 ? [4, 6, 7, 3][e - 1] : m + 1, true)
  say(`E${at.e}M${at.m}`)
}

function fail(err) {
  console.error(err)
  playing = begun = false
  menu.hidden = false
  pad.hidden = true
  audio?.pause()
  for (const b of [play, save, load]) b.disabled = true
  play.textContent = 'Stopped'
  say(`Something went wrong: ${err.message}. Reload to try again.`, 1e9)
}

function tap(bits) { taps.set(bits, performance.now() + TAP_MS) }

function tick(now) {
  if (!playing) return
  const dt = Math.max(0, Math.min((now - last) / 1000, 0.25))
  last = now
  let keys = touch.keys | (chart ? KEY.map : 0)
  let gun = 0
  const hold = bits => { if (bits > 255) gun = bits; else keys |= bits }
  for (const code of down) {
    hold(KEYS[code] ?? (code === 'Mouse' ? KEY.fire : 0))
    turn += (TURN[code] ?? 0) * (down.has('ShiftLeft') || down.has('ShiftRight') ? 4 : 2.4) * dt
  }
  for (const [bits, until] of taps) { if (until > now) hold(bits); else taps.delete(bits) }
  const angle = turn
  turn = 0
  try {
    const exit = draw(keys | gun, angle, dt)
    audio?.update()
    if (exit) next(exit)
  } catch (err) { return fail(err) }
  requestAnimationFrame(tick)
}

function start() {
  const [e, m] = pick.value.split(' ').map(Number)
  if (!begun || e !== at.e || m !== at.m || Number(skill.value) !== at.skill) enter(e, m, false)
  go()
}

function go() {
  begun = playing = true
  menu.hidden = true
  pad.hidden = !coarse.matches
  save.disabled = false
  last = performance.now()
  audio ??= makeAudio()
  audio?.resume()
  screen.focus()
  lock()
  requestAnimationFrame(tick)
}

function pause() {
  if (!playing) return
  playing = false
  down.clear()
  taps.clear()
  touch.keys = 0
  touch.stick = touch.look = null
  audio?.pause()
  menu.hidden = false
  pad.hidden = true
  label()
  play.focus()
}

function label() {
  const same = pick.value === `${at.e} ${at.m}` && Number(skill.value) === at.skill
  play.textContent = begun && same ? 'Resume' : begun ? 'New game' : 'Play'
}

// Mouse look is a bonus: browsers may refuse it, and the arrow keys still turn.
function lock() {
  if (coarse.matches) return
  try { screen.requestPointerLock?.()?.catch?.(() => {}) } catch {}
}

// ── Sound ────────────────────────────────────────────────────────────────────

let audio

function makeAudio() {
  const Context = window.AudioContext ?? window.webkitAudioContext
  if (!Context) return null
  const ac = new Context()
  const sound = ac.createGain(), music = ac.createGain()
  sound.connect(ac.destination)
  music.connect(ac.destination)
  const levels = () => {
    sound.gain.value = Number($('sound').value) ** 2
    music.gain.value = Number($('music').value) ** 2
  }
  levels()
  const clips = new Map()
  let ahead = 0, playingSong = []

  // Sounds are unsigned bytes after an 8-byte header, with 16 bytes of padding at each end.
  function clip(lump) {
    if (clips.has(lump)) return clips.get(lump)
    const size = engine.doom_lump(handle, lump, 0, 0)
    const out = size < 48 ? null : lend(size, p => {
      engine.doom_lump(handle, lump, p, size)
      const v = new DataView(engine.memory.buffer, p, size)
      const rate = v.getUint16(2, true), n = Math.min(v.getUint32(4, true), size - 8) - 32
      if (n <= 0) return null
      const b = ac.createBuffer(1, n, Math.max(rate, 8000))
      const to = b.getChannelData(0)
      for (let i = 0; i < n; i++) to[i] = (v.getUint8(24 + i) - 128) / 128
      return b
    })
    clips.set(lump, out)
    return out
  }

  function effects() {
    lend(288, p => {
      const n = engine.doom_noises(handle, p, 72)
      const list = new Int32Array(engine.memory.buffer, p, n * 3).slice()
      for (let i = 0; i < n; i++) {
        const buffer = list[i * 3] >= 0 ? clip(list[i * 3]) : null
        if (!buffer) continue
        const src = ac.createBufferSource(), gain = ac.createGain()
        src.buffer = buffer
        gain.gain.value = list[i * 3 + 1] / 255 * 0.8
        src.connect(gain)
        if (ac.createStereoPanner) {
          const pan = ac.createStereoPanner()
          pan.pan.value = list[i * 3 + 2] / 100
          gain.connect(pan).connect(sound)
        } else gain.connect(sound)
        src.start()
      }
    })
  }

  // Music is made a little ahead of time, in chunks that butt up against each other.
  function song() {
    const chunk = 4096
    if (ahead < ac.currentTime) ahead = ac.currentTime + 0.05
    for (let k = 0; k < 2 && ahead < ac.currentTime + 0.35; k++) {
      const b = ac.createBuffer(1, chunk, ac.sampleRate)
      lend(chunk * 4, p => {
        engine.doom_music(handle, p, chunk)
        b.copyToChannel(new Float32Array(engine.memory.buffer, p, chunk).slice(), 0)
      })
      const src = ac.createBufferSource()
      src.buffer = b
      src.connect(music)
      src.start(ahead)
      playingSong.push(src)
      src.onended = () => { playingSong = playingSong.filter(s => s !== src) }
      ahead += chunk / ac.sampleRate
    }
  }

  function newSong() {
    for (const s of playingSong) s.stop()
    playingSong = []
    ahead = 0
    engine.doom_song(handle, ac.sampleRate)
  }

  newSong()
  return {
    levels, newSong,
    update() { effects(); if (ac.state === 'running' && Number($('music').value) > 0) song() },
    pause() { ac.suspend().catch(() => {}) },
    resume() { ac.resume().catch(() => {}) },
  }
}

for (const id of ['sound', 'music']) {
  try { $(id).value = localStorage.getItem(`blood-doom-${id}`) ?? $(id).value } catch {}
  $(id).addEventListener('input', () => {
    audio?.levels()
    try { localStorage.setItem(`blood-doom-${id}`, $(id).value) } catch {}
  })
}

// ── Saved games: one slot, in this browser ───────────────────────────────────

function shelf(mode, work) {
  return new Promise((done, bad) => {
    const open = indexedDB.open('blood-doom', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('saves')
    open.onerror = () => bad(open.error)
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('saves', mode)
      const req = work(tx.objectStore('saves'))
      tx.oncomplete = () => { db.close(); done(req.result) }
      tx.onerror = tx.onabort = () => { db.close(); bad(tx.error) }
    }
  })
}
const stored = () => shelf('readonly', s => s.get('slot'))

async function saveGame() {
  const n = engine.doom_save(handle)
  if (!n) return say("You can't save right now")
  const bytes = lend(n, p => {
    engine.doom_saved(handle, p, n)
    return new Uint8Array(engine.memory.buffer, p, n).slice()
  })
  try {
    const packed = await zip(new Blob([bytes]))
    await shelf('readwrite', s => s.put(packed, 'slot'))
    load.disabled = false
    say(`Saved in E${at.e}M${at.m}`)
  } catch (err) {
    console.error(err)
    say("Couldn't save: this browser isn't letting the page store data")
  }
}

async function loadGame() {
  try {
    const packed = await stored()
    if (!packed) return say('There is no saved game')
    const bytes = await unzip(new Blob([packed]))
    const ok = lend(bytes.length, p => {
      new Uint8Array(engine.memory.buffer).set(bytes, p)
      return engine.doom_restore(handle, p, bytes.length)
    })
    if (!ok) return say('That save is from a different version of the game')
  } catch (err) {
    console.error(err)
    return say("Couldn't load the saved game")
  }
  arrived(engine.doom_peek(handle, 14), engine.doom_peek(handle, 15), engine.doom_peek(handle, 16))
  go()
}

// ── Input ────────────────────────────────────────────────────────────────────

play.addEventListener('click', start)
save.addEventListener('click', saveGame)
load.addEventListener('click', loadGame)
pick.addEventListener('change', label)
skill.addEventListener('change', label)
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) pause() })
document.addEventListener('mousemove', ev => { if (playing && document.pointerLockElement) turn -= ev.movementX * 0.0025 })
screen.addEventListener('mousedown', ev => {
  if (!playing || coarse.matches) return
  if (!document.pointerLockElement) lock()
  if (ev.button === 0) { down.add('Mouse'); tap(KEY.fire) }
})
addEventListener('mouseup', () => down.delete('Mouse'))
addEventListener('wheel', ev => { if (playing && ev.deltaY) tap(ev.deltaY > 0 ? NEXT_GUN : LAST_GUN) }, { passive: true })
addEventListener('keydown', ev => {
  if (!playing) return
  if (ev.code === 'Escape') return pause()
  if (ev.code === 'Tab' || ev.code === 'KeyM') {
    if (!ev.repeat) chart = !chart
    return ev.preventDefault()
  }
  if (ev.metaKey || ev.ctrlKey) return
  if (ev.code in KEYS || ev.code in TURN) {
    down.add(ev.code)
    if (!ev.repeat && KEYS[ev.code]) tap(KEYS[ev.code])
    ev.preventDefault()
  }
})
addEventListener('keyup', ev => down.delete(ev.code))
addEventListener('blur', pause)
document.addEventListener('visibilitychange', () => { if (document.hidden) pause() })

// Touch: the left half of the page is a stick, the right half looks around.
const touch = { keys: 0, stick: null, look: null }
const HELD = KEY.use | KEY.fire
stage.addEventListener('pointerdown', ev => {
  if (!playing || ev.pointerType === 'mouse' || ev.target.closest('button')) return
  const spot = { id: ev.pointerId, x: ev.clientX, y: ev.clientY }
  if (ev.clientX < innerWidth / 2) touch.stick = spot
  else touch.look = spot
})
addEventListener('pointermove', ev => {
  if (ev.pointerId === touch.stick?.id) {
    const dx = ev.clientX - touch.stick.x, dy = ev.clientY - touch.stick.y
    touch.keys = (touch.keys & HELD) | (dy < -16 ? KEY.fwd : dy > 16 ? KEY.back : 0) | (dx < -24 ? KEY.left : dx > 24 ? KEY.right : 0) | (Math.hypot(dx, dy) > 64 ? KEY.run : 0)
  } else if (ev.pointerId === touch.look?.id) {
    turn -= (ev.clientX - touch.look.x) * 0.006
    touch.look.x = ev.clientX
  }
})
const lift = ev => {
  if (ev.pointerId === touch.stick?.id) { touch.stick = null; touch.keys &= HELD }
  if (ev.pointerId === touch.look?.id) touch.look = null
}
addEventListener('pointerup', lift)
addEventListener('pointercancel', lift)
for (const [id, bit] of [['use', KEY.use], ['fire', KEY.fire]]) {
  const b = $(id)
  b.addEventListener('pointerdown', () => { touch.keys |= bit; tap(bit) })
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(end, () => { touch.keys &= ~bit })
  b.addEventListener('contextmenu', ev => ev.preventDefault())
}
$('back').addEventListener('click', pause)
$('chart').addEventListener('click', () => { chart = !chart })
$('swap').addEventListener('click', () => tap(NEXT_GUN))

boot().catch(fail)
