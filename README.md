# Doom in Blood

A Doom engine written in [Blood](https://github.com/anomalyco/blood), compiled to WebAssembly and
served as plain static files.

**Play it: https://lekenzi.github.io/blood-doom/**

All 36 maps of Freedoom: Phase 1, with monsters, weapons, keys, secrets, sound, music and a saved
game. The engine is written from scratch in Blood. JavaScript only passes input in and copies
pictures and sound out.

`docs/` is the whole website. Every path in it is relative, so it works from any folder.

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
| `src/render.blood` | BSP renderer |
| `src/play.blood` | The player, collision, doors, lifts, crushers, switches, lights |
| `src/monsters.blood` | Tables of monsters, projectiles and effects |
| `src/fight.blood` | Monster behaviour, shooting and damage |
| `src/arms.blood` | Weapons and pickups |
| `src/hud.blood` | Weapon, status bar, messages, automap, tally |
| `src/music.blood` | MIDI player and FM synthesizer |
| `src/doom.blood` | The exports the page calls, and saved games |

## Differences from the original

The rules follow the original closely but not exactly, so recorded demos won't play back. There's
no Nightmare skill, no multiplayer and no story text between episodes. Saved games stop loading if
a later version changes their format.

## Game data

Maps, art, sounds and music come from [Freedoom](https://freedoom.github.io) 0.13.0 under the BSD-style license in
`docs/FREEDOOM-COPYING.txt`. Don't publish the commercial Doom WADs.
