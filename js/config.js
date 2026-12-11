/*
 * DOTLINE — tunable physics, timing and level-generation parameters.
 * Levels (js/levels.js) may override physics values per level.
 */
(function (DL) {
  'use strict';

  DL.CONFIG = {
    // World
    worldWidth: 400,          // course width in world units
    fixedDt: 1 / 120,         // physics step (s) — fixed: deterministic replays & generation

    // Free fall
    gravity: 560,             // units/s²
    initialFallSpeed: 140,    // vy at spawn
    maxFallSpeed: 380,        // terminal velocity; sets the linear air drag k = gravity/maxFallSpeed
    airDragX: 1,              // sideways air drag as a multiple of k (1 = same air on both axes)

    ballRadius: 9,

    // Dots: nothing happens until you tap. A tap fires a short pulse along the real
    // ball↔dot line, strength falling off with distance: (falloffRef / r)^falloffPower.
    dotStrength: 300,         // Δv (units/s) delivered at r = falloffRef — a slam, not a nudge
    falloffRef: 110,
    falloffPower: 1.0,
    falloffMin: 0.35,         // clamp on the distance factor
    falloffMax: 1.4,
    pulseTime: 0.08,          // seconds the pulse lasts (direction re-evaluated every step)

    // Timing (seconds relative to the dot's ideal moment)
    windowTime: 0.26,         // a tap within ±this fires the dot
    perfectTime: 0.035,       // within ±this counts as perfect

    // Flow (momentum): every PERFECT tap raises flow by one, up to the level's flowCap; any other
    // tap — or a dot left unfired — drops it to zero. Each flow level adds flowGain × gravity and
    // × terminal speed (same drag), so the ball really runs faster and finish times drop. The
    // generator flies the same rule, so a perfect player's faster line is part of the course.
    flowGain: 0.15,           // +15% gravity & terminal speed per flow level
    flowCap: 0,               // per level; 0 = no momentum build-up
    slingTime: 0.08,          // SLING: tap a pull dot up to this early / a push dot this late —
                              // throws the ball down harder and keeps flow (wrong side brakes)

    // Rewind: a streak of near-perfect taps earns a charge; crashing with a charge rewinds time
    // to just before the tap that went wrong instead of ending the run.
    rewindStreak: 3,          // near-perfect taps in a row per charge
    nearPerfectTime: 0.045,   // a tap within ±this counts toward the streak
    maxCharges: 3,

    // Level generation (see js/generator.js)
    gen: {
      binStep: 6,             // corridor resolution along y (units)
      pad: 7,                 // clearance every flown path keeps from every obstacle
      jitterRuns: 160         // extra simulated imperfect players every obstacle must let through
    }
  };
})(globalThis.DL = globalThis.DL || {});
