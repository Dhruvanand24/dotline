# DOTLINE

A fast free-fall arcade game. The ball drops; **nothing pushes it sideways unless you tap.**
Each tap fires the upcoming dot with real physics: a short, heavy slam along the actual line
between ball and dot (pull = toward, push = away), stronger when the ball is closer. Momentum
carries it from there, bled off only by plain air drag — no auto-correction. The obstacles hug
the paths an on-time player flies, so every good run looks like a string of lucky near-misses.

Tap anywhere (or Space) when the shrinking ring closes on the dot. Tap early or late and the
pulse hits from a different angle and distance, so the ball flies a different line.

## How levels are made (path first)

`js/generator.js` builds every course backwards from the physics:

1. Drop the ball and place a dot at a random spot near where it will be. Fire it at the ideal
   moment and keep it if it sends the ball somewhere useful (and a population of imperfect
   players — always early, always late, zig-zag, random hands — all stay on course). Repeat.
2. Replay the finished run many times with timing error up to the level's `tolerance` and
   record the whole spread of paths.
3. Fill the space those paths never touch (+ ball radius + padding) with an obstacle course:
   spiked ledges, spinning saws, rotating bars and shuttling sliders, each sized so everything
   it can ever sweep stays clear of the flown paths. The side rails are lethal too.

Tap in time and you thread the same line. Skip any dot and you hit something — the generator
rejects a layout unless every single dot is required.

A guided **Tutorial** comes first: the game freezes at the first two dots and waits for your tap, then lets you time the rest yourself. Levels are recipes in `js/levels.js` (seed, dot count, tolerance, speed), pre-generated
into `js/levels-data.js`. **Random** mode generates a brand-new course every run.

## Run

```bash
python3 dotline/tools/serve.py   # no-cache static server on :8765
```

Open http://localhost:8765 (add `?all` to unlock every level).

| Action | Touch | Keyboard |
|---|---|---|
| Fire the dot | tap anywhere | `Space`, arrows, `A` `D` `J` `K` |
| Restart | Retry | `R` |
| Pause | ❚❚ | `Esc` / `P` |

## Structure

```
js/config.js       physics, timing and generator parameters
js/physics.js      deterministic simulation (no DOM): createState / step / tap / fire
js/generator.js    path-first course generator (+ baked-course lookup)
js/levels.js       level recipes; js/levels-data.js = baked output (generated)
js/render.js       Canvas 2D renderer + FX
js/input.js        tap / keys → actions
js/game.js         menu, loop (fixed 120 Hz), HUD, hints, saves, replays, random mode
tools/check.js     generates all levels + random seeds and measures fairness
tools/bake.js      regenerates js/levels-data.js
```

After changing `config.js`, `generator.js` or a recipe:

```bash
node tools/check.js && node tools/bake.js
```

(The game regenerates a level at runtime if its baked data no longer matches its recipe, so a
stale bake is slow to load but never wrong.)
