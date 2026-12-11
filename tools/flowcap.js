#!/usr/bin/env node
/*
 * DOTLINE momentum-cap sweep. For one level recipe, raises flowCap step by step and reports:
 *
 *   A. "unbuilt": the level as built WITHOUT momentum (cap 0), flown by a perfect bot whose
 *      flow climbs to the cap — how much extra speed the plain course tolerates before even
 *      perfect taps can't follow the line any more.
 *   B. "built": the level regenerated with that cap (the generator flies the flow rule), then
 *      perfect bot time / top speed, and the share of bots that finish:
 *        perfect±  — skilled bots, every tap inside the PERFECT window (they hold max flow)
 *        ±tol      — ordinary bots anywhere inside the level's tolerance
 *      plus "over": the perfect bot on that course with flow allowed 2 steps past its cap.
 *
 * Usage: node tools/flowcap.js <levelId> [maxCap] [json overrides for the recipe]
 */
'use strict';
require('../js/config.js');
require('../js/physics.js');
require('../js/generator.js');
require('../js/levels.js');
const { CONFIG, LEVELS, Generator, Physics } = globalThis.DL;
if (process.env.FLOW_GAIN) CONFIG.flowGain = Number(process.env.FLOW_GAIN);   // probe stronger momentum

const id = process.argv[2] || 'l1';
const maxCap = Number(process.argv[3] || 10);
const over = process.argv[4] ? JSON.parse(process.argv[4]) : {};
const base = Object.assign({}, LEVELS.find((l) => l.id === id), over);

function withCap(course, cap) {
  return Object.assign({}, course, { physics: Object.assign({}, course.physics, { flowCap: cap }) });
}
// ref: designed line as x per 4-unit y-bin; returns the worst sideways miss from it
function fly(course, plan, ref) {
  let top = 0, dev = 0;
  const xs = [];
  const s = Generator.advance(Physics.createState(course, CONFIG), plan, Infinity, (st) => {
    top = Math.max(top, Math.hypot(st.ball.vx, st.ball.vy));
    const i = Math.floor(st.ball.y / 4);
    if (i >= 0) { xs[i] = st.ball.x; if (ref && ref[i] !== undefined) dev = Math.max(dev, Math.abs(ref[i] - st.ball.x)); }
  });
  return { s, top, dev, xs };
}
function finishRate(course, width, runs, seed) {
  const rnd = Generator.mulberry32(seed);
  let ok = 0;
  for (let k = 0; k < runs; k++) {
    if (fly(course, course.dots.map(() => (rnd() * 2 - 1) * width)).s.status === 'finished') ok++;
  }
  return ok / runs;
}
const pct = (v) => `${Math.round(v * 100)}%`.padStart(4);
const perfectW = CONFIG.perfectTime * 0.95;

const plain = Generator.generate(Object.assign({}, base, { physics: Object.assign({}, base.physics, { flowCap: 0 }) }), CONFIG);
const N = plain.dots.length, zeros = Array(N).fill(0);
const designed = fly(plain, zeros).xs;
console.log(`${id} "${base.name}"  ${N} dots  tol ±${base.tolerance * 1000}ms  perfect ±${CONFIG.perfectTime * 1000}ms  flowGain ${CONFIG.flowGain}`);
console.log('cap  speed× | A unbuilt: perfect bot   off-line | B built: tries  time   top  perfect±  ±tol   over(+2)');
for (let cap = 0; cap <= maxCap; cap++) {
  const a = fly(withCap(plain, cap), zeros, designed);
  const aTxt = `${a.s.status === 'finished' ? 'CLEAR' : a.s.failReason.slice(0, 14).padEnd(14)} ${a.s.t.toFixed(2)}s ${Math.round(a.top)} off${String(Math.round(a.dev)).padStart(4)}`;
  let bTxt;
  try {
    const t0 = Date.now();
    const c = Generator.generate(Object.assign({}, base, { physics: Object.assign({}, base.physics, { flowCap: cap }) }), CONFIG);
    const p = fly(c, zeros), o = fly(withCap(c, cap + 2), zeros);
    bTxt = `${String(c.genAttempts).padStart(5)} ${p.s.t.toFixed(2)}s ${String(Math.round(p.top)).padStart(4)}  ${pct(finishRate(c, perfectW, 150, 11))}    ${pct(finishRate(c, base.tolerance, 150, 22))}   ` +
      `${o.s.status === 'finished' ? 'clear' : 'CRASH'}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`;
  } catch (e) {
    bTxt = 'generation FAILED: ' + e.message.replace(/^.*?: /, '').slice(0, 60);
  }
  console.log(`${String(cap).padStart(3)}  ${(1 + CONFIG.flowGain * cap).toFixed(2)}×  | ${aTxt.padEnd(35)}| ${bTxt}`);
}
