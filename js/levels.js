/*
 * DOTLINE — level recipes. Each level is generated (deterministically, from its seed) by
 * js/generator.js: dots are placed at random, the ideal run is flown, and obstacles fill
 * the space outside every path a player tapping within ±tolerance seconds could take.
 *
 *   dots        number of dots in the run
 *   types       which dot types may appear
 *   tolerance   timing error (s) the corridor is built to absorb — bigger = easier
 *   spacing     vertical gap between dots (world units)
 *   dist        how far a dot sits from the ball at its ideal moment
 *   swing       how far (x) each tap should throw the ball; vxPenalty: how much the generator
 *               prefers calm exits (lower = wilder)
 *   pad         clearance obstacles keep from the flown paths (overrides config gen.pad)
 *   lesson      guided tutorial: `guided` = how many dots wait for your tap; typeSeq fixes dot types;
 *               nearMiss: false and obstacleGap keep the course sparse
 *   physics     overrides (fall speed etc.; flowCap = momentum cap, see tools/flowcap.js)
 *   rev         bump when a recipe changes its course: retires saved bests/replays of the old one
 */
(function (DL) {
  'use strict';

  const base = { firstY: 480, tail: 360, minDeviation: 90, dist: [80, 150], swing: 110, vxPenalty: 0.15 };

  DL.LEVELS = [
    // Guided lesson: the game waits for you at the first two dots, then lets go.
    Object.assign({}, base, {
      id: 't0', name: 'Tutorial', lesson: true, seed: 3, dots: 6, typeSeq: ['pull', 'push'],
      tolerance: 0.15, spacing: [360, 420], minDeviation: 70, pad: 16,
      nearMiss: false, obstacleGap: [90, 150], showPath: true, guided: 2,
      intro: 'Learn the one move.',
      physics: { maxFallSpeed: 280, gravity: 450, dotStrength: 170 }
    }),
  ];

  /*
   * ZONE 1 — Lantern Deep. Twenty levels on one smooth ramp (t = 0 → 1):
   *   dots 14 → 36, tolerance ±100 → ±65 ms, fall speed 320 → 540, obstacle clearance 14 → 6,
   *   tighter dot spacing and wilder throws; momentum cap 6 → 2 (×1.9 → ×1.3) as the base speed rises.
   * A few levels carry a theme on top of the ramp (zig-zag, marathon, steady beat).
   * Seeds come from tools/zone.js (a seed passes when bots of every kind finish fairly).
   */
  const Z1 = [
    // name                 seed  theme
    ['First Light',            2, { fumbleEvery: 2, tutorial: true, showPath: true,
      intro: 'Tap when the ring closes on the dot. Chain PERFECT taps to build flow — the ball falls faster and your time drops.' }],
    ['Lantern Steps',          6, { fumbleEvery: 2, tutorial: true,
      intro: 'Cyan dots pull, pink dots push. Tap a cyan dot a touch early or a pink one a touch late to SLING.' }],
    ['Drift',                  5, { bursts: true, fumbleEvery: 2, intro: 'Watch for clusters: some dots come in quick bursts. Tap, tap, tap, then breathe.' }],
    ['Undertow',               1, { fumbleEvery: 2,}],
    ['Switchback',             7, { fumbleEvery: 2, alternate: 0.9, intro: 'Left, right, left. Every tap throws you back across the shaft.' }],
    ['Rootfall',               2, { fumbleEvery: 3,}],
    ['Glimmer Run',            3, { bursts: true, fumbleEvery: 3,}],
    ['Echo Well',              24, {}],
    ['The Long Fall',          2, { fumbleEvery: 3, dotsBonus: 16, intro: 'A long one. No checkpoints — keep your rhythm.' }],
    ['Thornway',               2, {}],
    ['Cinder Drop',            62, { fumbleEvery: 3,}],
    // 1-12 … 1-16 ease you into pendulums (orbits) and cinders: shorter levels, on the ramp between
    // Cinder Drop and Quickening (`base` = where on the zone's ramp the recipe sits)
    ['Undercroft',             6, { base: 10.4, dots: 50, orbits: true, orbitEvery: [6, 8], fumbleEvery: 3,
      intro: 'Violet dots catch the ball and swing it round. Tap again at the mark to let go.' }],
    ['Knife Edge',             6, { base: 10.8, dots: 52, orbits: true, orbitEvery: [5, 7], cinders: true, fumbleEvery: 3,
      intro: 'Keep moving — the cinders are coming.' }],
    ['Steady Beat',            6, { base: 11.2, dots: 54, steady: true, roomy: true, fumbleEvery: 3,
      intro: 'An even beat all the way down. Lock in and let flow carry you.' }],
    ['Ember Chase',            8, { base: 11.6, dots: 55, roomy: true, fumbleEvery: 3, alternate: true, swingBonus: 40 }],
    ['Swing Shaft',            1, { base: 11.8, dots: 56, roomy: true, bursts: true, fumbleEvery: 3 }],
    // 1-17 … 1-20: courses built earlier on the ramp, kept as they were (`frozen`: the baked course
    // of that level id, cropped to `crop` dots by tools/crop.js, with obstacles thinned around
    // pendulums and quick taps). Pendulum (1-20) is kept whole.
    ['Quickening',             10, { base: 12, frozen: 'z1-13', crop: 58, bursts: true, fumbleEvery: 3,}],
    ['Bramble Gate',           8, { base: 13, frozen: 'z1-14', crop: 60, fumbleEvery: 3,}],
    ['Gale Shaft',             7, { base: 14, frozen: 'z1-15', crop: 62, fumbleEvery: 3,}],
    ['Pendulum',               4, { base: 11, frozen: 'z1-12', fumbleEvery: 3, orbits: true, cinders: true,
      intro: 'The bottom of the Deep. Everything you have learned, all at once.' }]
  ];
  const lerp = (a, b, t) => a + (b - a) * t;
  Z1.forEach(([name, seed, theme], at) => {
    const i = theme.base ?? at;            // where on the ramp this recipe sits (usually its slot)
    const t = i / (Z1.length - 1);
    const lo = Math.round(lerp(290, 220, t));
    const spec = Object.assign({}, base, {
      id: 'z1-' + String(at + 1).padStart(2, '0'), zone: 1, name, seed,
      // ~28 s for a perfect run of 1-1, growing to roughly 45 s by 1-20 (the ball also falls faster)
      dots: theme.dots || Math.round(lerp(40, 90, t)) + (theme.dotsBonus || 0),
      types: ['pull', 'push'],
      tolerance: Math.round(lerp(0.1, 0.065, t) * 1000) / 1000,
      spacing: theme.steady ? [lo + 20, lo + 30] : [lo, lo + 50],
      swing: Math.round(lerp(140, 165, t)) + (theme.swingBonus || 0),
      vxPenalty: Math.round(lerp(0.3, 0.05, t) * 100) / 100,
      minDeviation: Math.round(lerp(90, 70, t)),
      pad: Math.round(lerp(14, 6, t)),
      physics: {
        // speed is the zone's main climb: 1-1 to 1-3 keep their original ramp (their courses and
        // bests stay valid), from 1-4 the fall speed climbs to 680 and gravity to 1000 by 1-20
        maxFallSpeed: Math.round(i < 3 ? lerp(320, 540, t) : lerp(320, 680, t)),
        gravity: Math.round(i < 3 ? lerp(560, 820, t) : lerp(560, 1000, t)),
        flowCap: i < 3 ? 4 : i < 6 ? 3 : 2   // wider speed gaps can't be built fairly on long, fast levels
      }
    });
    for (const k of ['tutorial', 'showPath', 'intro']) if (theme[k] !== undefined) spec[k] = theme[k];
    // mostly zig-zag: 70% of throws cross back over the shaft, which keeps long levels fair at full
    // difficulty; themed levels (Switchback, Last Lantern) zig-zag harder
    spec.alternate = theme.alternate || 0.7;
    spec.rev = 3;                                      // bumped when the zone's courses change
    // long, fast levels: streak-then-fumble players are simulated at every 3rd dot (tools/zone.js
    // still checks fumbles across the whole level) — at every dot they over-constrain generation
    spec.fumbleEvery = theme.fumbleEvery || 2;
    // from 1-9 (long, fast): the generator may step back a few dots when stuck, and up to one dot
    // in 25 may be skippable (skipping it still breaks your flow streak)
    if (i >= 8) { spec.backtrack = 40; spec.maxSkippable = Math.floor(spec.dots / (i >= 10 ? 10 : 25)); }
    // share of ordinary players (random ±tolerance on every tap) a level must let through: 90 %
    // up to 1-8, then 75 % at 1-9 easing to 65 % at 1-20; skilled players stay at 95 %
    if (i >= 8) spec.ordinaryBar = Math.round(lerp(75, 65, (i - 8) / 11));
    // quick-tap bursts, only on themed levels (Drift, Glimmer Run, Quickening, Heart of the Deep):
    // short runs of close dots that break the rhythm; speed is the zone's main challenge
    if (theme.bursts) spec.burst = {
      every: [Math.round(lerp(11, 6, t)), Math.round(lerp(14, 9, t))],
      len: [2, Math.round(lerp(3, 5, t))],
      gap: [Math.round(lerp(110, 125, t)), Math.round(lerp(130, 150, t))],
      // after 1-3: quick taps are smaller nudges, and a burst dot may be skippable (costs flow)
      ...(i >= 3 ? { swingScale: 0.5, skippable: true } : {})
    };
    // the SLING window shrinks with the level's tolerance: a sling may never throw the ball wider
    // than the course is built to absorb (slinging late in the zone takes real precision)
    const sling = Math.round(spec.tolerance * 0.9 * 1000) / 1000;
    if (sling < DL.CONFIG.slingTime) spec.physics.slingTime = sling;
    // ORBIT dots (Pendulum on): every few dots the ball is caught and swung round a dot, then let go
    // at a mark on the circle — it can leave sideways, diagonally, even upward
    // From Pendulum (1-12) on, every level has orbits and cinders, and falls 10 % faster.
    const twist = i >= 11;
    if (theme.orbits || twist) {
      // the swing is quick and the release throws harder than you came in (orbitKick)
      spec.orbit = { every: theme.orbitEvery || [4, 6], R: [55, 85], sweep: [0.35, 1.8], heading: 110, tries: 120, gapScale: 0.7, maxSpread: 140, trapRoom: 50 };
      Object.assign(spec.physics, { orbitMin: 210, orbitMax: 290, orbitKick: 1.3 });
      if (twist) {   // from the ramp's Pendulum point on, everything falls 10 % faster
        spec.physics.maxFallSpeed = Math.round(spec.physics.maxFallSpeed * 1.1);
        spec.physics.gravity = Math.round(spec.physics.gravity * 1.1);
      }
    }
    // CINDERS: a wall of fire sweeps down behind the ball; fall too slowly and it catches you
    if (theme.cinders || twist) spec.cinder = { lag: 0.5, margin: 16 };
    // precise dots (shown with a gold ring): built for ±60 ms instead of the level's tolerance
    if (spec.orbit) spec.precision = { tol: 0.06, max: Math.round(spec.dots / 8) };
    // past Pendulum the ball is faster than the spacing allows for: give each tap ~15 % more room
    if (i >= 12 || theme.roomy) spec.spacing = spec.spacing.map((v) => Math.round(v * 1.15));
    // newer orbit levels keep a clear zone around pendulums and quick taps (fewer obstacles there)
    if (spec.orbit && !theme.frozen && theme.base !== undefined) spec.calm = { orbit: 50, burst: 60, burstGap: 180 };
    if (theme.frozen) { spec.frozen = theme.frozen; if (theme.crop) spec.crop = theme.crop; }
    if (spec.orbit || spec.cinder) spec.traps = true;   // skipping a dot meets a saw
    DL.LEVELS.push(spec);
  });

  /*
   * ZONE 2 — Clockwork Spire. Nothing but pendulums: tap to catch the ball on a brass pendulum, and
   * it swings round and round (HOLD: it never lets go on its own) until you tap again to release it
   * — on the mark, or it flies off at the wrong angle into the gears. The mark comes round every lap,
   * so waiting costs time and flow, never the run. The ramp (t = 0 → 1):
   *   pendulums 12 → 26, tolerance ±95 → ±65 ms, fall speed 420 → 640, throws from "down-ish"
   *   (±100°) to anywhere but straight up (±150°), cinders from 2-6, faster swings late.
   */
  const Z2 = [
    // name                 seed  theme
    ['Mainspring',             3, { intro: 'Brass pendulums. Tap to catch, and the ball swings until you tap again to let go — on the mark.' }],
    ['First Tick',             5, {}],
    ['Escapement',             7, {}],
    ['Balance Wheel',          7, {}],
    ['Cog Stair',              5, {}],
    ['Ember Gears',            5, { intro: 'The furnace is lit. Every lap you wait, the cinders get closer.' }],
    ['Ratchet',                7, {}],
    ['Pinion Drop',            1, { intro: 'Arrows show which way each pendulum turns. Against your fall, it whips you round the other way.' }],
    ['Gearwork Maze',          6, {}],
    ['Hourglass',              7, {}],
    ['Flywheel',               7, {}],
    ['Counterweight',          6, {}],
    ['Spindle',                3, {}],
    ['Pendant Hall',           6, {}],
    ['Tourbillon',             7, {}],
    ['Brass Chimes',           2, {}],
    ['Mechanism',              8, {}],
    ['Grand Complication',     2, {}],
    ['The Belfry',             7, {}],
    ['Clock Heart',            6, { intro: 'The heart of the Spire. Every swing counts.' }]
  ];
  Z2.forEach(([name, seed, theme], i) => {
    const t = i / (Z2.length - 1);
    const lo = Math.round(lerp(300, 250, t));
    const pend = Math.round(lerp(12, 26, t));
    const spec = Object.assign({}, base, {
      id: 'z2-' + String(i + 1).padStart(2, '0'), zone: 2, name, seed,
      dots: pend * 2,                       // each pendulum = its catch dot + its release mark
      types: ['pull', 'push'],
      tolerance: Math.round(lerp(0.095, 0.065, t) * 1000) / 1000,
      spacing: [lo, lo + 50],
      pad: Math.round(lerp(12, 6, t)),
      alternate: 0.7, rev: 1, fumbleEvery: 2, backtrack: 40,
      maxSkippable: Math.floor(pend / 8),
      ordinaryBar: Math.round(lerp(85, 70, t)),
      physics: {
        maxFallSpeed: Math.round(lerp(420, 640, t)),
        gravity: Math.round(lerp(720, 1000, t)),
        flowCap: 2,
        orbitHold: true,
        orbitMin: Math.round(lerp(200, 250, t)), orbitMax: Math.round(lerp(270, 330, t)), orbitKick: 1.2
      },
      orbit: { only: true, every: [1, 1], R: [52, 82], sweep: [0.3, 1.9], heading: Math.round(lerp(100, 150, t)),
        tries: 120, gapScale: 0.7, maxSpread: 140, trapRoom: 50 },
      precision: { tol: 0.06, max: 0 },
      calm: { orbit: 50, burst: 60, burstGap: 0 },
      traps: true
    });
    if (theme.intro) spec.intro = theme.intro;
    const sling = Math.round(spec.tolerance * 0.9 * 1000) / 1000;
    if (sling < DL.CONFIG.slingTime) spec.physics.slingTime = sling;
    // from 2-8: every pendulum has its own direction, and more and more of them turn against you
    if (i >= 7) spec.orbit.spin = Math.round(lerp(0.3, 0.55, (i - 7) / 12) * 100) / 100;
    if (i >= 5) spec.cinder = { lag: Math.round(lerp(0.9, 0.55, (i - 5) / 14) * 100) / 100, margin: 16 };
    DL.LEVELS.push(spec);
  });

  DL.ZONES = [{ id: 1, name: 'Lantern Deep', levels: Z1.length }, { id: 2, name: 'Clockwork Spire', levels: Z2.length }];

  // Recipe for the endless "Random" mode (seed chosen at play time).
  DL.RANDOM_SPEC = Object.assign({}, base, {
    id: 'random', name: 'Random', dots: 12, types: ['pull', 'push'], tolerance: 0.085,
    spacing: [230, 290], physics: { maxFallSpeed: 420 }
  });
})(globalThis.DL = globalThis.DL || {});
