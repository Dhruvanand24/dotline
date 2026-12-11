#!/usr/bin/env node
/*
 * DOTLINE seed search for one level: tries seeds until the course passes every fairness bar.
 *   node tools/zone.js <levelId> [firstSeed] [lastSeed] [maxAttempts]
 * Prints one JSON line per seed; the first passing seed is marked "pass": true and the search stops.
 * Bars: ordinary players (uniform ±tolerance) ≥ 90 % (or the recipe's `ordinaryBar`), skilled (mostly inside PERFECT) ≥ 95 %,
 * slingers ≥ 93 %, and a full-flow streak with one fumble (70 ms either way) at sampled dots ≥ 90 %.
 */
'use strict';
require('../js/config.js');
require('../js/physics.js');
require('../js/generator.js');
require('../js/levels.js');
const { CONFIG, LEVELS, Generator, Physics } = globalThis.DL;

const [id, s0 = '1', s1 = '12', maxA = '30'] = process.argv.slice(2);
const found = LEVELS.find((l) => l.id === id);
// RECIPE='{"physics":{"flowCap":3}}' overrides parts of the recipe (physics merged) for experiments
const over = process.env.RECIPE ? JSON.parse(process.env.RECIPE) : {};
const recipe = found && Object.assign({}, found, over, { physics: Object.assign({}, found.physics, over.physics) });
if (!recipe) { console.error('no level ' + id); process.exit(2); }
const pt = CONFIG.perfectTime * 0.95, sl = ((recipe && recipe.physics.slingTime) || CONFIG.slingTime || 0.08) * 0.9;
const sling = (a) => (d) => (d.type === 'pull' ? -a : a);

for (let seed = +s0; seed <= +s1; seed++) {
  const spec = Object.assign({}, recipe, { seed, maxAttempts: +maxA });
  const t0 = Date.now();
  let c;
  try { c = Generator.generate(spec, CONFIG); } catch (e) {
    console.log(JSON.stringify({ id, seed, fail: e.message.replace(/^.*?\): /, '').slice(0, 80), s: Math.round((Date.now() - t0) / 1000) }));
    continue;
  }
  const N = c.dots.length, tol = recipe.tolerance;
  const fly = (plan) => Generator.advance(Physics.createState(c, CONFIG), plan, Infinity);
  const deaths = {};   // how ordinary players die, for tuning
  const rate = (gen, n, sd) => {
    const r = Generator.mulberry32(sd);
    let ok = 0;
    for (let k = 0; k < n; k++) {
      const st = fly(Array.from({ length: N }, () => gen(r)));
      if (st.status === 'finished') ok++;
      else if (n === 200 && sd === 9) deaths[st.failReason] = (deaths[st.failReason] || 0) + 1;
    }
    return Math.round((ok / n) * 100);
  };
  const ordinary = rate((r) => (r() * 2 - 1) * tol, 200, 9);
  const skilled = rate((r) => (r() < 0.8 ? (r() * 2 - 1) * pt : (r() * 2 - 1) * tol), 200, 5);
  const slingers = rate((r) => sling(pt + r() * (sl - pt)), 200, 4);
  let fum = 0, tot = 0;
  for (let b = 1; b < N; b += Math.max(1, Math.floor(N / 8))) {
    for (const e of [-0.07, 0.07]) { tot++; if (fly(Array.from({ length: N }, (_, i) => (i === b ? e : 0))).status === 'finished') fum++; }
  }
  const fumble = Math.round((fum / tot) * 100);
  const perfect = fly(Array(N).fill(0)), slung = fly(Array(N).fill(sling(sl * 0.85)));
  const pass = ordinary >= (recipe.ordinaryBar || 90) && skilled >= 95 && slingers >= 93 && fumble >= 90 && perfect.status === 'finished';
  console.log(JSON.stringify({ id, seed, pass, tries: c.genAttempts, ordinary, skilled, slingers, fumble,
    perfect: +perfect.t.toFixed(2), sling: slung.status === 'finished' ? +slung.t.toFixed(2) : null,
    obstacles: c.obstacles.length, deaths, s: Math.round((Date.now() - t0) / 1000) }));
  if (pass) break;
}
