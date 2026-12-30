// Drives the wasm module from Node: loads a WAD, plays scripted input, saves frames as PNG.
import fs from 'node:fs'
import zlib from 'node:zlib'

const W = 640, H = 400
export const KEY = { fwd: 1, back: 2, left: 4, right: 8, run: 16, use: 32, fire: 64, map: 128, weapon: n => n << 8 }

const PEEK = ['x', 'y', 'z', 'angle', 'floor', 'movers', 'hp', 'living', 'kills', 'items', 'keys', 'weapon', 'ammo', 'tally', 'episode', 'map', 'skill', 'message']

export async function open(wasm, wad) {
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(wasm), {})
  const e = instance.exports
  e.__wasm_call_ctors?.()
  const bytes = fs.readFileSync(wad)
  const p = e.blood_alloc(bytes.length, 16) >>> 0
  new Uint8Array(e.memory.buffer).set(bytes, p)
  const h = e.doom_new(p, bytes.length)
  e.blood_free(p, bytes.length)
  const fb = e.blood_alloc(W * H * 4, 16) >>> 0
  return {
    h, e,
    map: (ep, m, skill = 1, keep = 0) => e.doom_map(h, ep, m, skill, keep),
    frame: (keys = 0, turn = 0, dt = 1 / 35) => e.doom_frame(h, fb, W * H, keys, turn, dt),
    place: (x, y, a) => e.doom_place(h, x, y, a),
    calm: () => e.doom_calm(h),
    arm: () => e.doom_arm(h),
    peek: () => Object.fromEntries(PEEK.map((k, i) => [k, e.doom_peek(h, i)])),
    noises() {
      const p = e.blood_alloc(288, 16) >>> 0
      const n = e.doom_noises(h, p, 72)
      const v = [...new Int32Array(e.memory.buffer, p, n * 3)]
      e.blood_free(p, 288)
      return Array.from({ length: n }, (_, i) => ({ lump: v[i * 3], volume: v[i * 3 + 1], pan: v[i * 3 + 2] }))
    },
    song: rate => e.doom_song(h, rate),
    music(n) {
      const p = e.blood_alloc(n * 4, 16) >>> 0
      e.doom_music(h, p, n)
      const v = new Float32Array(e.memory.buffer, p, n).slice()
      e.blood_free(p, n * 4)
      return v
    },
    save() {
      const n = e.doom_save(h)
      if (!n) return null
      const p = e.blood_alloc(n, 16) >>> 0
      e.doom_saved(h, p, n)
      const v = new Uint8Array(e.memory.buffer, p, n).slice()
      e.blood_free(p, n)
      return v
    },
    restore(bytes) {
      const p = e.blood_alloc(bytes.length, 16) >>> 0
      new Uint8Array(e.memory.buffer).set(bytes, p)
      const ok = e.doom_restore(h, p, bytes.length)
      e.blood_free(p, bytes.length)
      return ok === 1
    },
    pixels: () => new Uint8Array(e.memory.buffer, fb, W * H * 4).slice(),
  }
}

export function png(rgba, file) {
  const raw = Buffer.alloc((W * 4 + 1) * H)
  for (let y = 0; y < H; y++) Buffer.from(rgba.buffer, y * W * 4, W * 4).copy(raw, y * (W * 4 + 1) + 1)
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(zlib.crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 6
  fs.writeFileSync(file, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]))
}
