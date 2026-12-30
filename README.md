# Doom in Blood

A Doom engine written in [Blood](https://github.com/anomalyco/blood), compiled to WebAssembly and
served as plain static files.

`docs/` is the whole website. Every path in it is relative, so it works from any folder, including
a GitHub Pages project site.

## Build and test

Needs Blood 0.0.28 and, on macOS, `brew install llvm lld`.

```sh
./build.sh                               # writes docs/doom.wasm
blood test                               # unit tests
tools/test.sh path/to/freedoom1.wad      # plays every map
python3 -m http.server -d docs 8666      # http://localhost:8666
```

## Source

| File | What it does |
|---|---|
| `src/wad.blood` | Reads the WAD's lump directory |
| `src/gfx.blood` | Palette, flats, textures, sprites and their animations |
| `src/things.blood` | Map thing numbers to sprites |
| `src/level.blood` | Loads a map |
| `src/render.blood` | BSP renderer at 640x400 |
| `src/play.blood` | Movement, collision, doors, lifts, switches, lights |
| `src/doom.blood` | The exports the page calls |

## Not there yet

Fighting, monster AI, pickups, keys (locked doors open anyway), damage, crushers, the status bar,
sound and saved games.

## Game data

Maps and art come from [Freedoom](https://freedoom.github.io) 0.13.0 under the BSD-style license in
`docs/FREEDOOM-COPYING.txt`. Don't publish the commercial Doom WADs.
