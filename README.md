# DOTLINE

A fast free-fall arcade game. The ball drops; **nothing pushes it sideways unless you tap.**
Each tap fires the upcoming dot with real physics: a short, heavy slam along the actual line
between ball and dot (pull = toward, push = away), stronger when the ball is closer. Momentum
carries it from there, bled off only by plain air drag — no auto-correction. The obstacles hug
the paths an on-time player flies, so every good run looks like a string of lucky near-misses.

Tap anywhere (or Space) when the shrinking ring closes on the dot. Tap early or late and the
pulse hits from a different angle and distance, so the ball flies a different line.

**Rewind:** chain 3 near-perfect taps (within ±45 ms) to earn a ⟲ rewind charge (up to 3). Crash
while holding one and time runs backwards to just before the tap that went wrong (the last dot
fired or missed), freezes for a moment, and lets you take it again. Crash again before getting
past that dot and it goes back one dot further. Any looser tap resets the streak; charges you
hold are kept. Replays and bests record only the timeline you finished on.

**Flow (momentum):** every PERFECT tap (±35 ms) raises flow by one, up to the level's cap;
any other tap, or a dot left unfired, drops it to zero. Each flow level adds +15% gravity and
terminal speed, so the ball really falls faster and your time drops: on the first levels a perfect
run (flow ×1.90) is roughly a quarter faster than a clean-but-not-perfect one. The generator
flies the same rule — including players who build full flow and then fumble one tap by the whole
tolerance — so the fast line and every recovery from it are part of the course.

**SLING:** the ball is always falling, so timing changes the angle of the pulse. Tap a cyan
(pull) dot a touch *early* — the ball is still above it, so it pulls downward — or a pink (push)
dot a touch *late* — the ball is already below it, so it pushes downward — and the throw adds
speed. Within ±80 ms on that side it grades **SLING** and keeps flow building like a perfect tap;
the other side brakes and drops flow. Slinging every tap by ~60 ms beats an all-perfect run by
about a second on the first levels. The generator flies slingers too, so those lines are safe.

Each level's cap comes from `node tools/flowcap.js <levelId> [maxCap]`, which raises the cap
until the level can no longer be built fairly (a 12-dot level strains past 2× and fails from 2.35×; long, fast levels
tolerate much less, so Zone 1's caps step from 6 (×1.9) down to 2 (×1.3)). `FLOW_GAIN=0.25` probes a stronger per-tap boost.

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

Tap in time and you thread the same line. Skip a dot and you usually hit something: from 1-9 a
long level may hold a few skippable dots (one in 25, one in ten from 1-11), and skipping one
still drops your flow. Long levels let the generator step back a few dots when it gets stuck
(`backtrack`) instead of starting over.

## Zones

Levels come in zones of 20. **Zone 1 — Lantern Deep** ramps from 1-1 (40 dots, ±100 ms, fall
speed 320) up to 1-11; 1-12 to 1-16 bring in pendulums and cinders (50 → 56 dots), and 1-17 to
1-20 are the hardest pendulum levels (58–69 dots, fall speed up to 644). A perfect run takes
~22–30 s. Speed is the main climb. Themed levels add twists:

- **Bursts** (*Drift*, *Glimmer Run*, *Swing Shaft*, *Quickening*): short runs of close dots,
  quick taps that break the rhythm.
- **Zig-zag** (*Switchback*, *Ember Chase*): every throw crosses back over the shaft.
- **Orbits / pendulums** (1-12 on): a violet dot catches the ball and swings it round a circle;
  any tap while swinging lets go (early is allowed), and the ball flies off along the tangent at
  swing speed plus a downward kick that hands back the speed it came in with. The release mark is
  a **precise** tap. Missing the catch or the release flies into a trap saw. Obstacles keep a clear
  zone around pendulums and quick taps.
- **Cinders** (1-13 on): a wall of fire sweeps down behind the ball, following the slowest fair
  player half a second behind. Fall behind every fair line and it catches you.
- **Precise dots** (gold ring, 1-12 on): built for a ±60 ms tap instead of the level's tolerance —
  every release mark, plus a few dots where nothing else fits (at most 1 in 8).
- From the ramp's Pendulum point on, levels fall 10 % faster with ~15 % more room between dots.

**Zone 2 — Clockwork Spire** (`js/art-clockwork.js` look: brass gears, chain tethers, gear-tooth
saws, clock-hand spinners) is nothing but pendulums. Tap to catch; the ball then swings round and
round (`orbitHold`: it never lets go on its own) until you tap again — on the mark, or it flies off
at the wrong angle. The mark comes round every lap, so waiting costs time and flow; from 2-6 the
cinders make waiting dangerous. The ramp: 12 → 26 pendulums, ±95 → ±65 ms, fall speed 420 → 640,
throws from roughly downward (±100°) to almost anywhere (±150°).
From 2-8 every pendulum has its own direction (`orbit.spin`, `dot.dir`): amber arrows turn
clockwise, ice-blue counter-clockwise; one turning against the ball whips it round the other way.
The share turning against you climbs from 30 % (2-8) to 55 % (2-20).

**Frozen levels** (1-17 … 1-20) keep courses built earlier: `node tools/crop.js <old-data-file>`
takes the baked course of the level id in `frozen`, crops it to `crop` dots (finish line just
before the first dropped dot), thins obstacles around pendulums and quick taps (never the ones a
skipped dot would hit) and bakes it under the new id. `tools/bake.js` keeps frozen levels as they
are; they can't be regenerated from their recipe.

Every seed is picked by `sh tools/build-level.sh <id>` (runs `node tools/zone.js` on 8 seeds at
once, writes the passing seed into `js/levels.js` and bakes it): ordinary players (±tolerance,
≥90 % up to 1-8, then 75 % → 65 %), skilled players, slingers and streak-then-fumble players
must all finish.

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
js/render.js       Canvas 2D renderer: camera, FX, particles, HUD-in-canvas
js/art.js          the Lantern Deep look: parallax cavern, cutout obstacles, ball & dot art
js/input.js        tap / keys → actions
js/game.js         menu, loop (fixed 120 Hz), HUD, hints, saves, replays, random mode
tools/check.js     generates all levels + random seeds and measures fairness
tools/bake.js      regenerates js/levels-data.js (frozen levels are kept)
tools/crop.js      bakes frozen levels: crop + thin an earlier course
tools/build-level.sh  seed search + bake for one level
tools/flowcap.js   sweeps a level's momentum cap with bots
tools/zone.js      finds a fair seed for a level (bots of every kind must finish)
```

After changing `config.js`, `generator.js` or a recipe:

```bash
node tools/check.js && node tools/bake.js
```

(The game regenerates a level at runtime if its baked data no longer matches its recipe, so a
stale bake is slow to load but never wrong.)
