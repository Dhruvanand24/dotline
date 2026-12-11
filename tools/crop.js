#!/usr/bin/env node
/*
 * Bakes the `frozen` levels of js/levels.js: each takes the baked course of another level id
 * (spec.frozen) as it is, crops it to `spec.crop` dots (the finish line moves up to just before
 * the first dropped dot), thins obstacles around pendulums and quick taps (traps that keep a
 * dot from being skipped come back if needed), checks fairness like tools/zone.js, and writes it
 * into js/levels-data.js under its own id.
 *   node tools/crop.js [source-data-file] [levelId …]
 * The source file defaults to js/levels-data.js (it must still hold the frozen level ids).
 */
'use strict';
const fs = require('fs');
const path = require('path');
require('../js/config.js');
require('../js/physics.js');
require('../js/generator.js');
require('../js/levels.js');
const { CONFIG, LEVELS, Generator, Physics } = globalThis.DL;

const file = path.join(__dirname, '..', 'js', 'levels-data.js');
const args = process.argv.slice(2);
const src = args[0] && args[0].endsWith('.js') ? args.shift() : file;
const load = (f) => { const o = {}; new Function('DL', fs.readFileSync(f, 'utf8').replace('(globalThis.DL = globalThis.DL || {})', '(DL)'))(o); return o.BAKED || {}; };
const SRC = load(src), OUT = load(file);
const CALM = { orbit: 50, burst: 60, burstGap: 180 };

for (const spec of LEVELS) {
  if (!spec.frozen || (args.length && !args.includes(spec.id))) continue;
  const from = SRC[spec.frozen];
  if (!from) { console.log(`${spec.id}: no baked ${spec.frozen} in ${src} — skipped`); continue; }
  const c = JSON.parse(JSON.stringify(from));
  delete c.key;
  const all = c.dots;
  let n = Math.min(spec.crop || all.length, all.length);
  // never split a pendulum from its release mark
  while (n < all.length && (all[n].type === 'release' || all[n - 1].type === 'orbit')) n++;
  if (n < all.length) {
    c.finishY = all[n].trigY - 70;   // before anyone could have tapped the first dropped dot
    c.dots = all.slice(0, n);
    if (c.path) { const p = []; for (let k = 0; k < c.path.length; k += 2) if (c.path[k + 1] <= c.finishY + 60) p.push(c.path[k], c.path[k + 1]); c.path = p; }
    c.obstacles = c.obstacles.filter((o) => o.b[1] < c.finishY + 300);
  }
  const N = c.dots.length, tol = spec.tolerance;
  const fly = (plan) => Generator.advance(Physics.createState(c, CONFIG), plan, Infinity);
  const skippable = () => {
    const out = [];
    for (let i = 0; i < N; i++) { const p = Array(N).fill(0); p[i] = null; if (fly(p).status === 'finished') out.push(i); }
    return out;
  };
  const was = new Set(skippable()), total = c.obstacles.length;
  if (process.env.DEBUG) console.error(spec.id, "skippable after crop", [...was].join(" "));
  // thin around pendulums and quick taps (a kept-whole level stays exactly as it was)
  const kept = new Set(spec.crop ? Generator.calmObstacles(c, CALM) : c.obstacles);
  // never thin an obstacle that a skipped dot's line runs into: that is what makes the dot matter
  if (spec.crop) for (let i = 0; i < N; i++) {
    const p = Array(N).fill(0); p[i] = null;
    const pts = [];
    const end = Generator.advance(Physics.createState(c, CONFIG), p, Infinity, (s) => pts.push(s.ball.x, s.ball.y, s.t));
    if (end.status === 'finished') continue;
    for (const o of c.obstacles) {
      if (kept.has(o)) continue;
      for (let k = Math.max(0, pts.length - 90); k < pts.length; k += 3) {   // the last ~30 ticks before the crash
        if (Physics.obstacleDist(o, pts[k], pts[k + 1], pts[k + 2]) < CONFIG.ballRadius + 6) { kept.add(o); break; }
      }
    }
  }
  let removed = c.obstacles.filter((o) => !kept.has(o));
  c.obstacles = c.obstacles.filter((o) => kept.has(o));
  // a removed trap may have been all that stopped a skip: put back obstacles on that skip line
  const tried = new Set();
  for (let guard = 0; guard < 60; guard++) {
    const i = skippable().find((k) => !was.has(k) && !tried.has(k));
    if (i === undefined) break;   // no dot became skippable (or none can be fixed)
    tried.add(i);
    const p = Array(N).fill(0); p[i] = null;
    const line = [];
    Generator.advance(Physics.createState(c, CONFIG), p, Infinity, (s) => line.push(s.ball.x, s.ball.y, s.t));
    // removed obstacles near that skip line, closest first: put back just enough to stop it
    const near = removed.map((o) => {
      let md = Infinity;
      for (let k = 0; k < line.length; k += 3) md = Math.min(md, Physics.obstacleDist(o, line[k], line[k + 1], line[k + 2]));
      return [md, o];
    }).filter(([md]) => md < CONFIG.ballRadius + 40).sort((a, b) => a[0] - b[0]);
    for (const [, o] of near) {
      c.obstacles.push(o);
      removed = removed.filter((x) => x !== o);
      if (fly(p).status !== 'finished') { tried.delete(i); break; }
    }
    if (process.env.DEBUG) console.error(spec.id, 'skip', i, 'candidates', near.length, 'fixed', fly(p).status !== 'finished');
  }
  if (fly(Array(N).fill(0)).status !== 'finished') { console.log(`${spec.id}: ideal run fails — skipped`); continue; }
  if (fly(Array(N).fill(null)).status === 'finished') { console.log(`${spec.id}: no-tap run finishes — skipped`); continue; }

  // fairness, as tools/zone.js measures it
  const pt = CONFIG.perfectTime * 0.95, sl = (spec.physics.slingTime || CONFIG.slingTime) * 0.9;
  const sling = (a) => (d) => (d.type === 'pull' ? -a : a);
  const rate = (gen, k, sd) => { const r = Generator.mulberry32(sd); let ok = 0; for (let q = 0; q < k; q++) if (fly(Array.from({ length: N }, () => gen(r))).status === 'finished') ok++; return Math.round((ok / k) * 100); };
  const ordinary = rate((r) => (r() * 2 - 1) * tol, 200, 9);
  const skilled = rate((r) => (r() < 0.8 ? (r() * 2 - 1) * pt : (r() * 2 - 1) * tol), 200, 5);
  const slingers = rate((r) => sling(pt + r() * (sl - pt)), 200, 4);
  const perfect = fly(Array(N).fill(0));
  c.genMs = 0;
  OUT[spec.id] = Object.assign({ key: Generator.specKey(spec, CONFIG) }, c);
  console.log(JSON.stringify({ id: spec.id, name: spec.name, from: spec.frozen, dots: `${from.dots.length} → ${N}`,
    obstacles: `${total} → ${c.obstacles.length}`, skippable: skippable().length, ordinary, skilled, slingers, perfect: +perfect.t.toFixed(2) }));
}
// keep only ids the level list still has
const out = {};
for (const spec of LEVELS) if (OUT[spec.id]) out[spec.id] = OUT[spec.id];
fs.writeFileSync(file, '/* Generated by tools/bake.js — do not edit by hand. */\n' +
  '(function (DL) {\n  DL.BAKED = ' + JSON.stringify(out) + ';\n})(globalThis.DL = globalThis.DL || {});\n');
console.log(`wrote ${path.relative(process.cwd(), file)} (${(fs.statSync(file).size / 1024).toFixed(0)} KB)`);
