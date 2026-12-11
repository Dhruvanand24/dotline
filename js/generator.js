/*
 * DOTLINE — path-first level generator.
 *
 *   1. Drop the ball. Place a dot at a random spot near where the ball will be, fire it at
 *      the ideal moment, and keep it if it sends the ball somewhere useful. Repeat.
 *   2. Replay the finished run many times with human timing error on every tap and record
 *      the whole spread of paths a reasonable player could fly.
 *   3. Fill the space those paths never touch (+ ball radius + padding) with obstacles:
 *      spiked ledges, saws, spinners, sliders. Tap in time and you thread the same line;
 *      skip a dot and you hit something.
 *
 * Deterministic for a given spec/seed, so levels are reproducible and replays stay valid.
 */
(function (DL) {
  'use strict';
  const P = () => DL.Physics;

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clone(s) {
    const dots = s.dots.map((d) => Object.assign({}, d));
    return Object.assign({}, s, {
      ball: Object.assign({}, s.ball), dots, orbit: s.orbit && Object.assign({}, s.orbit),
      forces: s.forces.map((f) => Object.assign({}, f, { dot: dots[f.dot.id] })),
      events: []
    });
  }

  // Advance s, firing dot i when ball.y ≥ trigY + jit[i]·vy (jit null = skip that dot).
  function advance(s, jit, untilY, onStep) {
    let guard = 0;
    // (a ball latched to an orbit always flies on until it is let go)
    while (s.status === 'running' && (s.ball.y < untilY || s.orbit) && guard++ < 40000) {
      // HOLD orbits swing until released: a plan that never lets go is stuck there for good
      if (s.orbit && s.p.orbitHold && jit && jit[s.orbit.rid] === null) break;
      for (const d of s.dots) {
        if (d.used || d.expired) continue;
        let j = jit ? jit[d.id] : 0;
        if (typeof j === 'function') j = j(d);        // timing that depends on the dot (slingers)
        if (j === null || j === undefined) continue;
        if (d.tol) j = Math.max(-d.tol, Math.min(d.tol, j));   // PRECISE dot: built for a tighter hand
        if (s.orbit && d.type !== 'release') continue;           // while swinging, only the release can fire
        if (d.type === 'release' ? P().timeTo(s, d) <= -j : s.ball.y >= d.trigY + j * Math.max(60, s.ball.vy)) P().fire(s, d);
      }
      P().step(s);
      s.events.length = 0;
      if (onStep) onStep(s);
    }
    return s;
  }

  function generate(spec, cfg) {
    if (spec.frozen) throw new Error(`DOTLINE: ${spec.id} is a frozen course (tools/crop.js) and is not baked`);
    const t0 = Date.now();
    let lastErr = '';
    for (let attempt = 0; attempt < (spec.maxAttempts || 80); attempt++) {
      const out = tryGenerate(spec, cfg, mulberry32(spec.seed * 7919 + attempt * 104729 + 1));
      if (out.course) {
        out.course.genAttempts = attempt + 1;
        out.course.genMs = Date.now() - t0;
        return out.course;
      }
      lastErr = out.err;
    }
    throw new Error(`DOTLINE: could not generate level (seed ${spec.seed}): ${lastErr}`);
  }

  function tryGenerate(spec, cfg, rnd) {
    const p = Object.assign({}, cfg, spec.physics || {});
    const W = p.worldWidth, r = p.ballRadius, g = cfg.gen;
    const tol = spec.tolerance;
    const types = spec.types || ['pull', 'push'];
    const range = (a, b) => a + (b - a) * rnd();
    const course = { start: { x: W / 2, y: 0 }, finishY: 1e9, dots: [], physics: spec.physics, seed: spec.seed };

    // A population of imperfect players flies along with the design, each with their own
    // timing error on every tap; a dot is accepted only if it keeps all of them on course.
    const POP = 28;
    const pop = Array.from({ length: POP }, (_, k) => ({
      jit: [], s: P().createState(course, cfg),
      // ideal, always early, always late, zig-zag both ways, then random hands
      bias: [() => 0, () => -1, () => 1, (i) => (i % 2 ? 1 : -1), (i) => (i % 2 ? -1 : 1)][k] || null
    }));
    // With momentum on, skilled players matter most: they hold max flow while drifting inside the
    // PERFECT window, so their fast lines must be on course too (always a touch early / late / random).
    const flowOn = (p.flowCap || 0) > 0, pt = p.perfectTime * 0.9;
    // slingers tap a pull dot early / a push dot late by `a` — the fast, flow-keeping line
    const sling = (a) => (d) => (d.type === 'pull' ? -a : a);
    const sl = (p.slingTime || 0) * 0.92;
    if (flowOn) {
      [() => -pt, () => pt, (i) => (i % 2 ? pt : -pt), null, null,
        () => sling(sl), () => sling((pt + sl) / 2), (i) => sling(i % 2 ? sl : pt)]
        .forEach((f, j) => { pop[5 + j].jf = f; pop[5 + j].skilled = true; });
    }
    // Fumblers (momentum only): at every dot, two players who flew the perfect run so far — full
    // flow — miss THIS tap by the whole tolerance (early / late), then play on cleanly. So a sloppy
    // tap at top speed is always survivable, wherever it happens.
    const addFumblers = (i) => {
      for (const sign of [-1, 1]) {
        const m = { jit: pop[0].jit.slice(0, i), s: clone(pop[0].s), skilled: true,
          jf: (j) => (j === i ? sign * tol : (j % 2 ? 0.5 : -0.5) * pt) };
        pop.push(m);
      }
    };
    const jitFor = (m, i) => {
      if (m.jit[i] === undefined) {
        if (m.jf) m.jit[i] = m.jf(i);
        else if (m.skilled) m.jit[i] = range(-pt, pt);
        else m.jit[i] = m.bias ? m.bias(i) * tol : range(-tol, tol);
      }
      return m.jit[i];
    };
    const vTop = p.maxFallSpeed * (1 + (p.flowGain || 0) * (p.flowCap || 0));   // fastest a perfect player can fall
    const stopBefore = (y) => y - tol * vTop * 1.3 - 12;

    let trig = spec.firstY;
    let lastSide = 0;
    // Staircase pattern: dots alternate GO (throw the ball one step sideways) and STOP (kill the
    // sideways speed so it drops straight down). Steps run one way until the wall, then turn back.
    const stairs = spec.pattern === 'stairs';
    let stairDir = 1;
    // Bursts: every so often a short run of dots comes close together — quick taps that break the
    // rhythm. Only levels whose recipe has `burst` draw these (so other courses stay identical).
    const B = spec.burst;
    const roll = (r) => Math.round(range(r[0], r[1]));
    let untilBurst = B ? roll(B.every) : 0, burstLeft = 0;
    const burstDots = new Set();   // dots that start a quick gap (a skipped one only costs flow)
    // Orbits (recipes with `orbit`): every few dots, an orbit dot + its release mark take the place of
    // a throw. The ball circles the orbit dot until released, then flies off along the tangent.
    const O = spec.orbit;
    // Precise dots (recipes with `precision`): a few dots are built for a ±precision.tol hand instead of
    // ±tolerance — release marks always, and ordinary dots where nothing else fits (at most `max`).
    const PR = spec.precision;
    let untilOrbit = O ? roll(O.every) : 0;
    let softUsed = 0;   // dots placed without room for a trap (see the skip check)
    // Traps (recipes with `traps`): the path the ball takes if a dot is NOT tapped, per dot — the
    // obstacle pass drops a saw on it wherever no fair path goes, so skipping a dot is never free.
    const traps = [];
    for (const m of pop) advance(m.s, m.jit, stopBefore(trig));
    // Backtracking (recipes with `backtrack`: a budget of step-backs): when no spot works for a
    // dot, rewind 1-4 dots and re-place them instead of throwing the whole course away. The same
    // fairness rules apply to every dot, so a long level just stops failing late by bad luck.
    let backtracks = spec.backtrack || 0;
    const snaps = [];
    const snap = (i) => (snaps[i] = {
      popLen: pop.length, members: pop.map((m) => ({ s: clone(m.s), jit: m.jit.slice() })),
      trig, lastSide, stairDir, untilBurst, burstLeft, untilOrbit, softUsed, dots: course.dots.length
    });
    const restore = (i) => {
      const sn = snaps[i];
      pop.length = sn.popLen;
      sn.members.forEach((m, k) => { pop[k].s = clone(m.s); pop[k].jit = m.jit.slice(); });
      ({ trig, lastSide, stairDir, untilBurst, burstLeft, untilOrbit, softUsed } = sn);
      course.dots.length = sn.dots;
      traps.length = Math.min(traps.length, sn.dots);
      for (const d of [...burstDots]) if (d >= i) burstDots.delete(d);
      snaps.length = i + 1;
    };
    // Try orbits around the ball at dot i: a circle that fits the shaft, a release mark somewhere
    // round it, and every population member (capture AND release with their own timing error)
    // flown on to where the next dot can act. Keeps the tightest, best-aimed one.
    const placeOrbit = (i, base, gap, rej) => {
      for (const m of pop) jitFor(m, i + 1);
      const bx = base.ball.x, vx0 = base.ball.vx, vy0 = base.ball.vy;
      let best = null;
      for (let c = 0; c < (O.tries || 70); c++) {
        const R = range(O.R[0], O.R[1]);
        const sides = [-1, 1].filter((sd) => { const cx = bx + sd * R; return cx - R > r + 22 && cx + R < W - r - 22; });
        if (!sides.length) { rej('o-room'); continue; }
        const sd = sides[Math.floor(rnd() * sides.length)];
        const ang = range(-0.5, 0.5);
        const cx = bx + sd * Math.cos(ang) * R, cy = trig + Math.sin(ang) * R;
        if (cx - R < r + 22 || cx + R > W - r - 22) { rej('o-room'); continue; }
        if (course.dots.some((d) => d.type !== 'release' && Math.hypot(d.x - cx, d.y - cy) < R + (d.R ? d.R + 40 : 60))) { rej('o-near'); continue; }
        const rx = bx - cx, ry = trig - cy;
        // SPIN pendulums (`O.spin` = chance to turn against the ball): each has a set direction,
        // clockwise or counter-clockwise; against the ball's motion it snaps it round the other way
        const natural = rx * vy0 - ry * vx0 >= 0 ? 1 : -1;
        const sg = O.spin !== undefined ? (rnd() < O.spin ? -natural : natural) : natural;
        let ra;
        if (O.heading) {
          // aim the throw: leave within ±heading° of straight down (h), at least a third of a lap on
          const h = (range(-O.heading, O.heading) * Math.PI) / 180;
          ra = sg > 0 ? -h : Math.PI - h;
          const TAU = Math.PI * 2, sw = (((ra - Math.atan2(ry, rx)) * sg) % TAU + TAU) % TAU;
          if (sw < O.sweep[0] * Math.PI || sw > O.sweep[1] * Math.PI) { rej('o-sweep'); continue; }
        } else ra = Math.atan2(ry, rx) + sg * range(O.sweep[0], O.sweep[1]) * Math.PI;
        const odot = { type: 'orbit', x: cx, y: cy, trigY: trig, R: Math.round(R) };
        if (O.spin !== undefined) odot.dir = sg;   // +1 clockwise on screen, -1 counter-clockwise
        const rdot = { type: 'release', x: cx + R * Math.cos(ra), y: cy + R * Math.sin(ra), trigY: trig, ra };
        if (PR) rdot.tol = PR.tol;   // letting go is a precise tap
        const next = cy + R + range(gap[0], gap[1]) * (O.gapScale || 0.7);
        // the last pendulum's throw is flown all the way to the finish line
        const horizon = i + 1 === spec.dots - 1 ? next + spec.tail + 60 : next + tol * vTop * 1.3 + 20;
        const tx = range(60, W - 60);
        // the lines flown if the orbit dot is never caught, and if the ball is never let go
        const skipLines = [];
        for (const skip of (p.orbitHold ? [i] : [i, i + 1])) {   // (a held orbit can't be skipped out of)
          const st = clone(base), pts = [], plan = [];
          st.dots.push(Object.assign({ id: i, used: false, expired: false, grade: null }, odot));
          st.dots.push(Object.assign({ id: i + 1, used: false, expired: false, grade: null }, rdot));
          plan[i] = skip === i ? null : 0; plan[i + 1] = null;
          advance(st, plan, horizon, (x) => { if (x.tick % 3 === 0 && x.ball.y > trig + 20) pts.push(x.ball.x, x.ball.y); });
          skipLines.push(pts);
        }
        const fair = [];   // where the population flies (x, y), to measure how far the skip lines stray
        let ok = true, idealX = 0, idealVx = 0, lo = Infinity, hi = -Infinity;
        for (const [k, m] of pop.entries()) {
          const st = clone(m.s);
          st.dots.push(Object.assign({ id: i, used: false, expired: false, grade: null }, odot));
          st.dots.push(Object.assign({ id: i + 1, used: false, expired: false, grade: null }, rdot));
          let mn = Infinity, mx = -Infinity, xAtNext = null, vxAtNext = 0;
          advance(st, m.jit, horizon, (x) => {
            mn = Math.min(mn, x.ball.x); mx = Math.max(mx, x.ball.x);
            if (x.tick % 2 === 0) fair.push(x.ball.x, x.ball.y);
            if (xAtNext === null && !x.orbit && x.ball.y >= next) { xAtNext = x.ball.x; vxAtNext = x.ball.vx; }
          });
          const edge = k === 0 ? r + 30 : r + 8;
          if (st.status !== 'running' || mn < edge || mx > W - edge || st.ball.vy < p.maxFallSpeed * 0.45) {
            rej(st.status !== 'running' ? 'o-dead:' + st.failReason + ':' + k : st.ball.vy < p.maxFallSpeed * 0.45 ? 'o-slow' : 'o-edge'); ok = false; break;
          }
          const xa = xAtNext === null ? st.ball.x : xAtNext;
          if (k === 0) { idealX = xa; idealVx = vxAtNext; }
          lo = Math.min(lo, xa); hi = Math.max(hi, xa);
        }
        if (!ok) continue;
        if (hi - lo > (O.maxSpread || Infinity)) { rej('o-spread'); continue; }
        // skipping either half must stray far enough from every fair line for a trap to fit
        const stray = (pts) => {
          let far = 0;
          for (let q = 0; q < pts.length; q += 2) {
            let md = Infinity;
            for (let j = 0; j < fair.length; j += 2) {
              if (Math.abs(fair[j + 1] - pts[q + 1]) > 14) continue;
              const dd = Math.abs(fair[j] - pts[q]);
              if (dd < md) md = dd;
            }
            if (md > far) far = md;
          }
          return far;
        };
        if (O.trapRoom && skipLines.some((pts) => stray(pts) < O.trapRoom)) { rej('o-trap'); continue; }
        const wallGap = Math.min(idealX, W - idealX);
        const score = Math.abs(idealX - tx) * 0.5 + (hi - lo) * 1.5 + Math.abs(idealVx) * 0.3 + Math.max(0, 90 - wallGap) * 1.5;
        if (!best || score < best.score) best = { dots: [odot, rdot], next, score, dir: idealX < bx ? -1 : 1, traps: skipLines };
      }
      return best;
    };
    for (let i = 0; i < spec.dots; i++) {
      if (backtracks) snap(i);
      const mode = stairs ? (i % 2 === 0 ? 'go' : 'stop') : null;
      let inBurst = false;
      if (B && i > 0 && i < spec.dots - 2) {
        if (burstLeft > 0) { inBurst = true; burstLeft--; }
        else if (--untilBurst <= 0) { inBurst = true; burstLeft = roll(B.len) - 1; untilBurst = roll(B.every); }
      }
      const gap = inBurst ? B.gap : mode === 'go' ? spec.stepRun : mode === 'stop' ? spec.stepDrop : spec.spacing;
      // a quick tap can't bend the line as far before the next dot: ask less of each one
      const minDev = inBurst ? spec.minDeviation * (B.devScale || 0.5) : spec.minDeviation;
      if (inBurst) burstDots.add(i);
      const next = trig + range(gap[0], gap[1]);
      if (flowOn && i > 0 && i % (spec.fumbleEvery || 1) === 0) addFumblers(i);
      for (const m of pop) jitFor(m, i);
      // Ideal ball state at this dot's ideal moment.
      const base = advance(clone(pop[0].s), null, trig);
      if (base.status !== 'running') return { err: `ball died before dot ${i}` };
      const bx = base.ball.x;
      if (mode === 'go' && (stairDir < 0 ? bx - 40 : W - 40 - bx) < spec.stepWidth[1] + 10) stairDir = -stairDir;
      const xNoTap = advance(clone(base), null, next).ball.x;   // where it goes if you don't tap

      let best = null;
      const why = {};
      const rej = (k) => { why[k] = (why[k] || 0) + 1; };
      if (O && !inBurst && i > 0 && i < spec.dots - 3) untilOrbit--;
      // `only` (Zone 2): every dot pair is a pendulum, start to finish — no other dots, no fallback
      const orbitTurn = O && (O.only ? i < spec.dots - 1 : !inBurst && i > 0 && i < spec.dots - 3 && untilOrbit <= 0);
      if (orbitTurn) best = placeOrbit(i, base, gap, rej);
      // no orbit fits here: place a normal dot instead and try the orbit again at the next one
      let bestSoft = null;
      const orbitPlaced = orbitTurn && best;
      if (orbitTurn && !best) untilOrbit = 1;
      const precOk = PR && i > 0 && course.dots.filter((d) => d.tol && d.type !== 'release').length < PR.max;
      for (let c = 0; c < (orbitPlaced || (O && O.only) ? 0 : precOk ? 135 : 90); c++) {
        if (c === 90 && best) break;   // an ordinary dot fit: no need for a precise one
        // keep the mix balanced: try the less-used type first, fall back to any type later
        const counts = types.map((ty) => course.dots.filter((d) => d.type === ty).length);
        const want = types[counts.indexOf(Math.min(...counts))];
        const type = spec.typeSeq ? spec.typeSeq[i % spec.typeSeq.length] : c < 45 ? want : types[Math.floor(rnd() * types.length)];
        // aim somewhere new: pick a direction (alternating if asked, else weighted to the roomier
        // side), then a target at least 70 units away in that direction
        const roomL = bx - 60, roomR = W - 60 - bx;
        // alternate: true = strict zig-zag; a number = chance each throw crosses back over the shaft
        // (crossing pulls a spread of off-beat players back together, which long levels need)
        const alt = spec.alternate === true ? 1 : spec.alternate || 0;
        let dir = alt && lastSide && (alt === 1 || rnd() < alt) ? -lastSide : (rnd() * (roomL + roomR) < roomL ? -1 : 1);
        if (mode === 'go') dir = stairDir;
        if (mode === 'stop') dir = base.ball.vx > 0 ? -1 : 1;      // push back against the motion
        // a pull drags the ball toward the dot and it keeps going: it needs real room on that side
        if (!mode && type === 'pull' && (dir < 0 ? roomL : roomR) < 120) dir = -dir;
        const room = dir < 0 ? roomL : roomR;
        if (mode !== 'stop' && room < (type === 'pull' ? 120 : 70)) { rej('room'); continue; }
        // quick taps are nudges, not big throws (only when the recipe asks: older courses unchanged)
        const swing = (spec.swing || 70) * (inBurst && B.swingScale ? B.swingScale : 1);
        const target = mode === 'go' ? bx + dir * range(spec.stepWidth[0], spec.stepWidth[1])
          : dir < 0 ? range(40, Math.max(41, bx - swing)) : range(Math.min(W - 41, bx + swing), W - 40);
        const side = type === 'pull' ? dir : -dir;          // pull sits on the target side, push opposite
        const ang = type === 'pull' ? range(-0.55, 0.35) : range(-0.85, 0.3);  // + = below the ball
        const dist = type === 'pull' && mode !== 'stop' ? range(spec.dist[0], Math.min(spec.dist[1], 70 + Math.max(0, room) * 0.35)) : range(spec.dist[0], spec.dist[1]);
        const dot = { type, x: bx + side * Math.cos(ang) * dist, y: trig + Math.sin(ang) * dist, trigY: trig };
        if (c >= 90) dot.tol = PR.tol;   // nothing fit for an ordinary hand: try it as a PRECISE dot
        if (dot.x < 24 || dot.x > W - 24) { rej('edge'); continue; }
        if (course.dots.some((d) => d.type !== 'release' && Math.hypot(d.x - dot.x, d.y - dot.y) < (d.R ? d.R + 50 : 80))) { rej('near'); continue; }

        // Fly every population member through this dot until the next dot can act on it
        // (or to the finish line for the last dot).
        // the last dot is flown all the way to the finish line, which sits `tail` below the last gap
        // (older recipes kept the shorter check so their baked courses stay as they are)
        const horizon = i === spec.dots - 1 ? (spec.traps ? next : trig) + spec.tail + 60 : next + tol * vTop * 1.3 + 20;
        let ok = true, idealX = 0, idealVx = 0, lo = Infinity, hi = -Infinity;
        for (const [k, m] of pop.entries()) {
          const st = clone(m.s);
          st.dots.push(Object.assign({ id: i, used: false, expired: false, grade: null }, dot));
          let mn = Infinity, mx = -Infinity;
          let xAtNext = null, vxAtNext = 0;
          advance(st, m.jit, horizon, (x) => {
            mn = Math.min(mn, x.ball.x); mx = Math.max(mx, x.ball.x);
            if (xAtNext === null && x.ball.y >= next) { xAtNext = x.ball.x; vxAtNext = x.ball.vx; }
          });
          const edge = k === 0 ? r + 30 : r + 8;
          if (st.status !== 'running') { ok = false; rej('pop-dead' + (k < 5 ? k : '')); break; }
          if (mn < edge || mx > W - edge) { ok = false; rej('pop-edge' + (k < 5 ? k : '')); break; }
          if (st.ball.vy < p.maxFallSpeed * 0.45) { ok = false; rej('pop-slow' + (k < 5 ? k : '')); break; }
          const xa = xAtNext === null ? st.ball.x : xAtNext;
          if (k === 0) { idealX = xa; idealVx = vxAtNext; }
          lo = Math.min(lo, xa); hi = Math.max(hi, xa);
        }
        if (!ok) continue;
        // tapping must matter. Trap recipes ask it differently: the no-tap line must land clear of every
        // fair line (so a saw fits on it) — that replaces the fixed minimum deviation
        const trapCheck = spec.traps && !inBurst && i < spec.dots - 1;
        if (!trapCheck && Math.abs(idealX - xNoTap) < minDev) { rej('weak'); continue; }
        // (a dot with no room for a trap is kept only as a last resort: it may end up skippable)
        const soft = trapCheck && xNoTap > lo - 30 && xNoTap < hi + 30;
        if (soft) rej('skip');
        // close to the aim, tight spread, and leave the ball controllable: not screaming
        // sideways and not hugging a wall when the next dot arrives
        const wallGap = Math.min(idealX, W - idealX);
        const wallTerm = Math.max(0, 90 - wallGap) * 1.5;
        const score = mode === 'stop' ? Math.abs(idealVx) * 2.5 + (hi - lo) * 1.2 + wallTerm   // dead stop, then straight down
          : Math.abs(idealX - target) + (hi - lo) * 1.2 + Math.abs(idealVx) * (spec.vxPenalty ?? 0.5) + wallTerm;
        if (soft) { if (Math.abs(idealX - xNoTap) >= minDev && (!bestSoft || score < bestSoft.score)) bestSoft = { dot, score, dir }; continue; }
        if (!best || score < best.score) best = { dot, score, dir };
      }
      // last resort: a dot a skip could get past, while the level's skippable budget lasts
      if (!best && bestSoft && softUsed < (spec.maxSkippable || 0)) { best = bestSoft; softUsed++; }
      if (!best && backtracks > 0 && i > 0) {
        backtracks--;
        let back = Math.max(0, i - 1 - Math.floor(rnd() * Math.min(4, i)));
        while (back > 0 && !snaps[back]) back--;   // the release half of an orbit has no snapshot
        restore(back);
        i = back - 1;
        continue;
      }
      if (!best) return { err: `no valid spot for dot ${i} ${JSON.stringify(why)} ball x=${bx.toFixed(0)} vx=${base.ball.vx.toFixed(0)}` };
      const added = best.dots || [best.dot], to = best.next || next;
      if (spec.traps) {
        const pts = [];
        advance(clone(base), null, to + 80, (x) => { if (x.tick % 3 === 0) pts.push(x.ball.x, x.ball.y); });
        traps[i] = pts;
        if (best.traps) best.traps.forEach((t, k) => { traps[i + k] = t; });
      }
      course.dots.push(...added);
      for (const m of pop) {
        added.forEach((dd, k) => m.s.dots.push(Object.assign({ id: i + k, used: false, expired: false, grade: null }, dd)));
        advance(m.s, m.jit, stopBefore(to));
      }
      lastSide = best.dir;
      trig = to;
      if (best.dots) { i += best.dots.length - 1; untilOrbit = roll(O.every); }
    }
    course.finishY = trig + spec.tail;

    // ---- Every path (and its timing) flown by imperfect players ----
    const y0 = -260, step = g.binStep;
    const n = Math.ceil((course.finishY + 400 - y0) / step);
    const lo = new Array(n).fill(Infinity), hi = new Array(n).fill(-Infinity);
    const samples = Array.from({ length: n }, () => []);   // per y-bin: x, y, t, x, y, t, …
    const N = course.dots.length;
    // the validated population must all survive; extra random hands count where they stay on course
    const plans = pop.map((m) => m.jit.slice(0, N));
    for (let k = 0; k < g.jitterRuns; k++) plans.push(Array.from({ length: N }, () => range(-tol, tol)));
    // skilled hands: mostly inside the PERFECT window (flow builds), now and then off by up to ±tol
    if (flowOn) {
      for (let k = 0; k < 90; k++) plans.push(Array.from({ length: N }, () => (rnd() < 0.8 ? range(-pt, pt) : range(-tol, tol))));
      // slingers of every strength, sometimes mixing in perfect taps
      if (sl > pt) for (let k = 0; k < 90; k++) {
        plans.push(Array.from({ length: N }, () => (rnd() < 0.75 ? sling(range(pt, sl)) : range(-pt, pt))));
      }
      // a clean streak, one fumble anywhere by any amount
      for (let k = 0; k < 120; k++) {
        const f = Math.floor(rnd() * N);
        plans.push(Array.from({ length: N }, (_, j) => (j === f ? range(-tol, tol) : range(-pt, pt))));
      }
    }
    let path = null;
    const flown = [];   // validated runs' (y, t) samples, for the cinder wall
    for (const [pi, plan] of plans.entries()) {
      const pts = [], mine = [];
      const s = advance(P().createState(course, cfg), plan, course.finishY + 60, (st) => {
        mine.push(st.ball.x, st.ball.y, st.t);
        if (pi === 0 && st.tick % 3 === 0) pts.push(Math.round(st.ball.x * 10) / 10, Math.round(st.ball.y * 10) / 10);
      });
      if (s.status !== 'running' && s.status !== 'finished') {
        if (pi < pop.length) return { err: `a validated run left the course (run ${pi}: ${s.failReason} at y=${Math.round(s.ball.y)}, near dot ${course.dots.findIndex((d) => d.trigY > s.ball.y) - 1})` };
        continue;   // discard this outlier
      }
      for (let j = 0; j < mine.length; j += 3) {
        const i = Math.floor((mine[j + 1] - y0) / step);
        if (i < 0 || i >= n) continue;
        samples[i].push(mine[j], mine[j + 1], mine[j + 2]);
        lo[i] = Math.min(lo[i], mine[j]); hi[i] = Math.max(hi[i], mine[j]);
      }
      if (pi === 0) path = pts;
      if (spec.cinder && pi < pop.length) flown.push(mine);
    }
    // Cinder wall: follows the SLOWEST fair player (every validated run), `lag` seconds behind and
    // `margin` clear of the ball. Fall behind every fair line and it catches you.
    if (spec.cinder) {
      const dtk = 0.1, L = Math.round(spec.cinder.lag / dtk);
      let K = 0;
      for (const m of flown) K = Math.max(K, Math.ceil(m[m.length - 1] / dtk) + 1);
      const env = new Array(K).fill(Infinity);
      for (const m of flown) {
        let k = 0;
        for (let j = 0; j < m.length && k < K; j += 3) while (k < K && m[j + 2] >= k * dtk) { env[k] = Math.min(env[k], m[j + 1]); k++; }
        for (; k < K; k++) env[k] = Math.min(env[k], m[m.length - 2]);
      }
      const ys = env.map((_, k) => (k >= L ? env[k - L] : env[0] - (L - k) * 60) - r - spec.cinder.margin);
      for (let k = ys.length - 2; k >= 0; k--) ys[k] = Math.min(ys[k], ys[k + 1]);   // never retreats
      const tail = Math.min(10, ys.length - 1);
      course.cinder = { dt: dtk, ys: ys.map(Math.floor), v: Math.floor((ys[ys.length - 1] - ys[ys.length - 1 - tail]) / (tail * dtk)) };
    }
    // fill gaps (above the spawn, any missed bins)
    let first = lo.findIndex((v) => v !== Infinity);
    for (let i = 0; i < n; i++) {
      if (lo[i] === Infinity) { const j = i < first ? first : i - 1; lo[i] = lo[j]; hi[i] = hi[j]; }
    }
    course.path = path;

    // ---- Obstacles packed around those paths ----
    const pad = spec.pad ?? g.pad;          // levels may squeeze obstacles closer
    const clear = r + pad;
    const band = { y0, step, left: lo.map((v) => v - clear), right: hi.map((v) => v + clear) };
    // An obstacle is safe if, at every tick of every flown path, the ball clears it by `pad`.
    // Moving obstacles are checked at the actual moment each path passes, so a spinner can
    // sweep straight across the line and still miss you — because of when you get there.
    const safe = (o) => {
      const need = r + pad;
      const i0 = Math.max(0, Math.floor((o.b[1] - need - y0) / step)), i1 = Math.min(n - 1, Math.floor((o.b[3] + need - y0) / step));
      for (let i = i0; i <= i1; i++) {
        const sm = samples[i];
        for (let j = 0; j < sm.length; j += 3) {
          const x = sm[j];
          if (x < o.b[0] - need || x > o.b[2] + need) continue;
          if (P().obstacleDist(o, x, sm[j + 1], sm[j + 2]) < need) return false;
        }
      }
      return true;
    };
    course.obstacles = placeObstacles(course, band, W, rnd, safe, path, spec, traps);
    if (spec.calm) course.obstacles = calmObstacles(course, spec.calm);

    // ---- Validation with obstacles in place ----
    const run = (plan) => advance(P().createState(course, cfg), plan, Infinity);
    if (run(Array(N).fill(0)).status !== 'finished') return { err: 'ideal run fails with obstacles' };
    if (run(Array(N).fill(null)).status === 'finished') return { err: 'no-tap run finishes' };
    // long levels may allow a few skippable dots (`maxSkippable`): skipping one still costs flow
    let skippable = 0;
    for (let i = 0; i < N; i++) {
      // a burst dot (or the one right after it) may be skippable: the next quick dot can rescue the
      // line, but skipping still breaks your flow streak
      if (B && B.skippable && (burstDots.has(i) || burstDots.has(i - 1))) continue;
      const plan = Array(N).fill(0); plan[i] = null;
      if (run(plan).status === 'finished' && ++skippable > (spec.maxSkippable || 0)) return { err: `dot ${i} is not needed` };
    }
    return { course };
  }


  /*
   * Build the obstacle course in two passes:
   *   1. structure — both sides of the flown band get spiked ledges, saws, spinners and
   *      sliders, pushed in as far as the paths allow;
   *   2. near misses — extra saws, spinners and sliders dropped right on the ideal line,
   *      kept only where every flown path (at its real timing) slips past them.
   * `safe(o)` checks an obstacle against every flown path; `path` is the ideal path (x, y, …).
   */
  function placeObstacles(course, band, W, rnd, safe, path, spec, traps) {
    const stairs = spec.pattern === 'stairs';
    const gapR = spec.obstacleGap || [30, 70];   // space between obstacles along each rail
    const range = (a, b) => a + (b - a) * rnd();
    const r1 = (v) => Math.round(v * 10) / 10;
    const n = band.left.length;
    const bin = (y) => Math.max(0, Math.min(n - 1, Math.floor((y - band.y0) / band.step)));
    // Free width from the rail on `side` (-1 left, +1 right) across [ya, yb].
    const free = (side, ya, yb) => {
      let f = Infinity;
      for (let i = bin(ya); i <= bin(yb); i++) f = Math.min(f, side < 0 ? band.left[i] : W - band.right[i]);
      return Math.max(0, f);
    };
    const obstacles = [];
    const nearDot = (bx) => course.dots.some((d) =>
      d.x > bx[0] - 30 && d.x < bx[2] + 30 && d.y > bx[1] - 30 && d.y < bx[3] + 30);
    const overlaps = (bx, gap) => obstacles.some((o) =>
      bx[0] < o.b[2] + gap && bx[2] > o.b[0] - gap && bx[1] < o.b[3] + gap && bx[3] > o.b[1] - gap);
    const fits = (o, gap) => o.b[0] >= 0 && o.b[2] <= W && !nearDot(o.b) && !overlaps(o.b, gap) && safe(o);
    const wx = (side, d) => (side < 0 ? d : W - d);
    const endY = course.finishY - 40;

    const mk = {
      block(x, y, w, h, tip) { return { k: 'block', x: r1(x), y: r1(y), w: r1(w), h: r1(h), tip, b: [x, y, x + w, y + h] }; },
      saw(cx, cy, rad) { return { k: 'saw', x: r1(cx), y: r1(cy), rad: r1(rad), b: [cx - rad, cy - rad, cx + rad, cy + rad] }; },
      spin(cx, cy, len) {
        const th = 10, reach = len + th / 2;
        return { k: 'spin', x: r1(cx), y: r1(cy), len: r1(len), th, a0: r1(range(0, 6.28)),
          w: r1((rnd() < 0.5 ? -1 : 1) * range(2, 3.6)), b: [cx - reach, cy - reach, cx + reach, cy + reach] };
      },
      slide(xa, xb, y, w, h) {
        const o = { k: 'slide', x0: r1(Math.min(xa, xb)), x1: r1(Math.max(xa, xb)), y: r1(y), w: r1(w), h: r1(h),
          per: r1(range(1.1, 2.2)), ph: r1(range(0, 6.28)) };
        o.b = [o.x0, o.y, o.x1 + o.w, o.y + o.h];
        return o;
      }
    };
    const add = (o) => { o.b = o.b.map(r1); obstacles.push(o); return o; };

    // 0. staircase: solid stepped walls beside every straight drop, on both sides, so the walls
    //    themselves climb in steps alongside the ball
    if (stairs) {
      const ds = course.dots;
      for (let i = 1; i < ds.length; i += 2) {
        const ya = ds[i].trigY + 30, yb = (i + 1 < ds.length ? ds[i + 1].trigY : course.finishY) - 10;
        for (const side of [-1, 1]) {
          // stack ≤190-tall slabs down the drop, each pushed in as far as the paths allow
          for (let y = ya; y < yb - 30; y += 190) {
            const h = Math.min(190, yb - y);
            for (let len = free(side, y, y + h) + 6; len >= 24; len -= 6) {
              const c = mk.block(side < 0 ? 0 : W - len, y, len, h, side < 0 ? 'r' : 'l');
              if (fits(c, 2)) { add(c); break; }
            }
          }
        }
      }
    }

    // 0b. traps (first, before the rails fill up): a saw on the line the ball would fly if a dot were skipped
    if (traps) for (const pts of traps) {
      if (!pts) continue;
      const m = pts.length / 2;
      for (let q = Math.floor(m * 0.25); q < m; q += 3) {
        const o = mk.saw(pts[q * 2], pts[q * 2 + 1], range(12, 20));
        if (fits(o, 6)) { if (spec.calm) o.trap = 1; add(o); break; }
      }
    }

    // 1. structure along both rails
    for (const side of [-1, 1]) {
      let y = range(120, 190), last = '';
      while (y < endY) {
        let placed = null;
        const fw = free(side, y - 4, y + 40);
        for (let tries = 0; tries < 8 && !placed; tries++) {
          const roll = rnd();
          let o;
          if (roll < 0.25 && last !== 'spin' && fw > 40) {
            // spinner hub near the band edge: its arm reaches into the line, timing must clear it
            const len = range(34, 62);
            o = mk.spin(wx(side, Math.max(len * 0.5, fw - range(0, len * 0.7))), y + len + 5, len);
          } else if (roll < 0.5 && last !== 'saw' && fw > 30) {
            const rad = range(14, 30);
            o = mk.saw(wx(side, fw - rad + range(-6, 10)), y + rad, rad);
          } else if (roll < 0.7 && last !== 'slide') {
            // slider shuttles from the rail out across the line
            const w = range(34, 54), h = range(13, 18);
            const out = fw + range(10, 70), far = range(2, 20);
            o = side < 0 ? mk.slide(far, out - w, y, w, h) : mk.slide(W - out, W - far - w, y, w, h);
          } else {
            // ledge from the rail, pushed in until it would touch a path
            const h = range(14, 24);
            let len = Math.max(20, fw + 20);
            o = null;
            for (; len >= 18; len -= 6) {
              const c = mk.block(side < 0 ? 0 : W - len, y, len, h, side < 0 ? 'r' : 'l');
              if (fits(c, 10)) { o = c; break; }
            }
            if (o && rnd() < 0.2) o = mk.block(side < 0 ? 0 : W - o.w * 0.6, y, o.w * 0.6, h, o.tip);   // stub
          }
          if (o && fits(o, 10)) placed = o;
          else y += 6;
        }
        if (placed) { add(placed); last = placed.k; y = placed.b[3] + range(gapR[0], gapR[1]); }
        else y += 12;
      }
    }

    // 2. near misses right on the ideal line
    if (path && spec.nearMiss !== false) {
      const tries = Math.round((endY / 100) * 90);
      for (let c = 0; c < tries; c++) {
        const j = Math.floor(rnd() * (path.length / 2)) * 2;
        const px = path[j], py = path[j + 1];
        if (py < 160 || py > endY) continue;
        const roll = rnd();
        let o;
        if (roll < 0.35) {
          const len = range(28, 56);
          o = mk.spin(px + range(-len, len), py + range(-20, 20), len);
        } else if (roll < 0.7) {
          const w = range(30, 50), h = range(12, 16), span = range(90, 200);
          const xa = Math.max(2, px - range(0.2, 0.8) * span);
          o = mk.slide(xa, Math.min(W - w - 2, xa + span), py + range(-20, 20), w, h);
        } else {
          const rad = range(10, 22);
          o = mk.saw(px + (rnd() < 0.5 ? -1 : 1) * range(rad + 12, rad + 40), py + range(-30, 30), rad);
        }
        if (fits(o, 14)) add(o);
      }
    }

    obstacles.sort((a, b) => a.b[3] - b.b[3]);
    return obstacles;
  }

  // Fingerprint of everything that shapes a generated course — baked data is used only if it matches.
  function specKey(spec, cfg) {
    const str = JSON.stringify([spec, cfg]);
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }

  // Clear zones: drop obstacles (traps excepted) near pendulums and quick taps, so those moments are
  // about timing, not threading saws. A dot is a quick tap when it comes < burstGap after the last.
  function calmObstacles(course, opt) {
    const zones = [], ds = course.dots;
    for (let k = 0; k < ds.length; k++) {
      const d = ds[k];
      if (d.type === 'orbit') zones.push([d.x, d.y, d.R + opt.orbit]);
      else if (d.type !== 'release' && k > 0 && d.trigY - ds[k - 1].trigY < opt.burstGap) {
        zones.push([d.x, d.y, opt.burst]);
        if (ds[k - 1].type !== 'release') zones.push([ds[k - 1].x, ds[k - 1].y, opt.burst]);
      }
    }
    const near = (o) => zones.some(([x, y, r]) => {
      const dx = Math.max(o.b[0] - x, 0, x - o.b[2]), dy = Math.max(o.b[1] - y, 0, y - o.b[3]);
      return dx * dx + dy * dy < r * r;
    });
    return course.obstacles.filter((o) => o.trap || !near(o));
  }

  // Baked course if still valid, else generate now.
  function courseFor(spec, cfg) {
    const baked = DL.BAKED && DL.BAKED[spec.id];
    if (baked && baked.key === specKey(spec, cfg)) return baked;
    return generate(spec, cfg);
  }

  // True when a level's baked course matches its recipe (loads instantly).
  function isBaked(spec, cfg) {
    const baked = DL.BAKED && DL.BAKED[spec.id];
    return !!(baked && baked.key === specKey(spec, cfg));
  }

  DL.Generator = { generate, tryGenerate, calmObstacles, advance, mulberry32, specKey, courseFor, isBaked };
})(globalThis.DL = globalThis.DL || {});
