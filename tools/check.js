#!/usr/bin/env node
/*
 * DOTLINE level checker. Generates every level (and a batch of random-mode seeds) and reports:
 *   - generation attempts/time, obstacle mix
 *   - fairness: share of fresh simulated players finishing with timing error within ±tolerance,
 *     and at 1.5× tolerance (sloppier players)
 * Usage: node tools/check.js [--random N]
 */
'use strict';
require('../js/config.js');
require('../js/physics.js');
require('../js/generator.js');
require('../js/levels.js');
require('../js/levels-data.js');
const { CONFIG, LEVELS, RANDOM_SPEC, Generator, Physics } = globalThis.DL;

function fairness(course, tol, runs, seed) {
  const rnd = Generator.mulberry32(seed);
  let ok = 0;
  for (let k = 0; k < runs; k++) {
    const plan = course.dots.map(() => (rnd() * 2 - 1) * tol);
    const s = Generator.advance(Physics.createState(course, CONFIG), plan, Infinity);
    if (s.status === 'finished') ok++;
  }
  return ok / runs;
}

function report(spec) {
  const c = spec.frozen ? Generator.courseFor(spec, CONFIG) : Generator.generate(spec, CONFIG);   // frozen: baked only
  const kinds = {};
  for (const o of c.obstacles) kinds[o.k] = (kinds[o.k] || 0) + 1;
  const f1 = fairness(c, spec.tolerance, 200, 99);
  const f15 = fairness(c, spec.tolerance * 1.5, 200, 77);
  const ideal = Generator.advance(Physics.createState(c, CONFIG), c.dots.map(() => 0), Infinity);
  console.log(`${spec.id.padEnd(8)} seed ${String(spec.seed).padEnd(9)} dots ${c.dots.length} (${c.dots.map((d) => (d.type === 'pull' ? '+' : '-')).join('')})  ` +
    `${c.genAttempts} tries ${c.genMs}ms  time ${ideal.t.toFixed(1)}s  obstacles ${c.obstacles.length} ${JSON.stringify(kinds)}  ` +
    `finish@±tol ${(f1 * 100).toFixed(0)}%  @±1.5tol ${(f15 * 100).toFixed(0)}%`);
  return f1;
}

let ok = true;
for (const spec of LEVELS) ok = report(spec) >= 0.9 && ok;
const ri = process.argv.indexOf('--random');
const nRandom = ri > 0 ? Number(process.argv[ri + 1]) : 10;
for (let k = 0; k < nRandom; k++) {
  try { report(Object.assign({}, RANDOM_SPEC, { seed: 1000 + k * 37 })); } catch (e) { ok = false; console.log('random seed failed: ' + e.message); }
}
process.exit(ok ? 0 : 1);
