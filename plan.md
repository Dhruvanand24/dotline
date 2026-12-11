# DOTLINE — plan

## Now: visuals
- [x] One dot design for both types; colour (cyan pull / pink push) is kept because it matters:
      SLING (pull early / push late) adds speed and keeps flow. No direction arrow.
- [x] Lantern Deep art pass (js/art.js): parallax cavern layers, spores, cutout rock ledges with
      thorns, thorn-wheel saws, bone-staff spinners, rune-slab sliders, lantern dots with sigils,
      ink-shelled ball, rim-lit walls, serif type, carved-frame menus.

## Level structure (Zone 1 done: 20 levels, see js/levels.js)

### Goals
- A proper campaign with a smooth difficulty ramp: each level a small step harder than the last.
- Longer levels throughout (perfect taps and flow should have room to pay off).
- Every level carries a momentum cap (`physics.flowCap`) found with `tools/flowcap.js`.

### Changes
1. **Remove Staircase** (`l10`). Drop the `pattern: 'stairs'` generator path too if nothing else
   uses it.
2. **Re-order and re-tune** so difficulty rises monotonically. Difficulty knobs, roughly in order
   of impact:
   - `tolerance` (timing window the corridor absorbs): 0.10 → ~0.055
   - `maxFallSpeed` / `gravity` (pace): 320/560 → ~720/1400
   - `pad` (obstacle clearance): 16 → ~4
   - `spacing` (time between taps), `swing` / `vxPenalty` (how wild each throw is)
   - `flowCap` (how much extra speed a perfect player can carry)
   - SLING is on wherever flowCap > 0; the generator then adds slinging players to the population
3. **Longer levels**: target dot counts per tier, e.g.

   | Tier | Levels | Dots | Tolerance | Fall speed | Flow cap |
   |---|---|---|---|---|---|
   | Learn | Tutorial, 1–2 | 6 / 12–16 | 0.10–0.09 | 320–360 | sweep |
   | Build | 3–5 | 18–24 | 0.09–0.075 | 380–450 | sweep |
   | Test | 6–8 | 26–32 | 0.075–0.065 | 480–540 | sweep |
   | Master | 9–11 | 32–40 | 0.065–0.055 | 540–720 | sweep |

   Exact values come from bot fairness (`tools/check.js` ≥ 90 % at ±tol) and the flow sweep.
4. **Per-level flow cap**: run `node tools/flowcap.js <id>` for each level, take the largest cap
   that still generates in a handful of attempts with ≥ 95 % skilled / ±tol fairness, then step
   one back for margin.
5. **Bests**: bump `rev` on every level whose course changes (old bests/replays retire, unlocks stay).
   Consider ranking bests by finish time now that flow makes skilled runs faster.
6. Re-bake (`node tools/bake.js`), update README level list, play-test each tier in the browser.

### Open questions
- Keep Zig Zag and Overdrive as named "theme" levels inside the ramp, or fold them into tiers?
- Should Random mode pick its difficulty from the player's furthest unlocked tier?
