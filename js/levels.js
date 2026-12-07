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
 *   pattern     'stairs': dots alternate a sideways throw (stepWidth over stepRun) and a dead
 *               stop followed by a straight drop (stepDrop)
 *   pad         clearance obstacles keep from the flown paths (overrides config gen.pad)
 *   lesson      guided tutorial: `guided` = how many dots wait for your tap; typeSeq fixes dot types;
 *               nearMiss: false and obstacleGap keep the course sparse
 *   physics     overrides (fall speed etc.)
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
    Object.assign({}, base, {
      id: 'l1', name: 'First Drop', seed: 4, dots: 5, types: ['pull'], tolerance: 0.1,
      spacing: [270, 320], showPath: true, tutorial: true,
      intro: 'Tap anywhere when the shrinking ring closes on the dot. Cyan dots PULL the ball toward them.',
      physics: { maxFallSpeed: 320 }
    }),
    Object.assign({}, base, {
      id: 'l2', name: 'Push Back', seed: 23, dots: 7, types: ['pull', 'push'], tolerance: 0.1,
      spacing: [260, 310], alternate: true, showPath: true, tutorial: true,
      intro: 'Pink dots PUSH the ball away. Tap early or late and the force points a different way.',
      physics: { maxFallSpeed: 350 }
    }),
    Object.assign({}, base, {
      id: 'l3', name: 'Momentum', seed: 37, dots: 10, types: ['pull', 'push'], tolerance: 0.09,
      spacing: [240, 300],
      intro: 'Every tap is a slam. Where it throws you decides where the next dot can catch you.',
      physics: { maxFallSpeed: 390 }
    }),
    Object.assign({}, base, {
      id: 'l4', name: 'Velocity', seed: 42, dots: 12, types: ['pull', 'push'], tolerance: 0.08,
      spacing: [230, 290],
      physics: { maxFallSpeed: 430 }
    }),
    Object.assign({}, base, {
      id: 'l5', name: 'Terminal', seed: 13, dots: 14, types: ['pull', 'push'], tolerance: 0.07,
      spacing: [220, 280],
      physics: { maxFallSpeed: 480, gravity: 640 }
    }),
    Object.assign({}, base, {
      id: 'l6', name: 'The Long Fall', seed: 7, dots: 36, types: ['pull', 'push'], tolerance: 0.08,
      spacing: [230, 300],
      intro: 'A marathon: 36 dots, no checkpoints. Keep your rhythm.',
      physics: { maxFallSpeed: 450 }
    }),
    Object.assign({}, base, {
      id: 'l7', name: 'Needle', seed: 1, dots: 24, types: ['pull', 'push'], tolerance: 0.055,
      spacing: [200, 250], swing: 140, vxPenalty: 0, pad: 5,
      intro: 'Faster, wilder, tighter. Obstacles sit a hair from your line — be on the beat or be scrap.',
      physics: { maxFallSpeed: 540, gravity: 760 }
    }),
    Object.assign({}, base, {
      id: 'l8', name: 'Punisher', seed: 6, dots: 26, types: ['pull', 'push'], tolerance: 0.065,
      spacing: [200, 250], swing: 110, vxPenalty: 0.15, minDeviation: 65, pad: 8,
      intro: 'Fast and mean. Stay within ±65ms of every ring.',
      physics: { maxFallSpeed: 540, gravity: 820 }
    }),
    Object.assign({}, base, {
      id: 'l9', name: 'Zig Zag', seed: 1, dots: 30, types: ['pull', 'push'], tolerance: 0.06,
      spacing: [270, 320], alternate: true, swing: 200, vxPenalty: 0, minDeviation: 80, pad: 4,
      intro: 'Left, right, left, right. Every tap throws you across the course — catch it and throw it back.',
      physics: { maxFallSpeed: 520, gravity: 760 }
    }),
    Object.assign({}, base, {
      id: 'l10', name: 'Staircase', seed: 2, dots: 28, types: ['pull', 'push'], tolerance: 0.065,
      pattern: 'stairs', stepWidth: [60, 80], stepRun: [140, 175], stepDrop: [220, 270],
      minDeviation: 50, vxPenalty: 0, pad: 6,
      intro: 'Step, stop, drop. One tap throws you a step sideways, the next one kills it dead.',
      physics: { maxFallSpeed: 520, gravity: 760 }
    })
  ];

  // Recipe for the endless "Random" mode (seed chosen at play time).
  DL.RANDOM_SPEC = Object.assign({}, base, {
    id: 'random', name: 'Random', dots: 12, types: ['pull', 'push'], tolerance: 0.085,
    spacing: [230, 290], physics: { maxFallSpeed: 420 }
  });
})(globalThis.DL = globalThis.DL || {});
