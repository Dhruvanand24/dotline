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
      ball: Object.assign({}, s.ball), dots,
      forces: s.forces.map((f) => Object.assign({}, f, { dot: dots[f.dot.id] })),
      events: []
    });
  }

  // Advance s, firing dot i when ball.y ≥ trigY + jit[i]·vy (jit null = skip that dot).
  function advance(s, jit, untilY, onStep) {
    let guard = 0;
    while (s.status === 'running' && s.ball.y < untilY && guard++ < 40000) {
      for (const d of s.dots) {
        if (d.used || d.expired) continue;
        const j = jit ? jit[d.id] : 0;
        if (j === null || j === undefined) continue;
        if (s.ball.y >= d.trigY + j * Math.max(60, s.ball.vy)) P().fire(s, d);
      }
      P().step(s);
      s.events.length = 0;
      if (onStep) onStep(s);
    }
    return s;
  }

  function generate(spec, cfg) {
    const t0 = Date.now();
    let lastErr = '';
    for (let attempt = 0; attempt < 80; attempt++) {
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
    const jitFor = (m, i) => {
      if (m.jit[i] === undefined) m.jit[i] = m.bias ? m.bias(i) * tol : range(-tol, tol);
      return m.jit[i];
    };
    const stopBefore = (y) => y - tol * p.maxFallSpeed * 1.3 - 12;

    let trig = spec.firstY;
    let lastSide = 0;
    // Staircase pattern: dots alternate GO (throw the ball one step sideways) and STOP (kill the
    // sideways speed so it drops straight down). Steps run one way until the wall, then turn back.
    const stairs = spec.pattern === 'stairs';
    let stairDir = 1;
    for (const m of pop) advance(m.s, m.jit, stopBefore(trig));
    for (let i = 0; i < spec.dots; i++) {
      const mode = stairs ? (i % 2 === 0 ? 'go' : 'stop') : null;
      const gap = mode === 'go' ? spec.stepRun : mode === 'stop' ? spec.stepDrop : spec.spacing;
      const next = trig + range(gap[0], gap[1]);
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
      for (let c = 0; c < 90; c++) {
        // keep the mix balanced: try the less-used type first, fall back to any type later
        const counts = types.map((ty) => course.dots.filter((d) => d.type === ty).length);
        const want = types[counts.indexOf(Math.min(...counts))];
        const type = spec.typeSeq ? spec.typeSeq[i % spec.typeSeq.length] : c < 45 ? want : types[Math.floor(rnd() * types.length)];
        // aim somewhere new: pick a direction (alternating if asked, else weighted to the roomier
        // side), then a target at least 70 units away in that direction
        const roomL = bx - 60, roomR = W - 60 - bx;
        let dir = spec.alternate && lastSide ? -lastSide : (rnd() * (roomL + roomR) < roomL ? -1 : 1);
        if (mode === 'go') dir = stairDir;
        if (mode === 'stop') dir = base.ball.vx > 0 ? -1 : 1;      // push back against the motion
        // a pull drags the ball toward the dot and it keeps going: it needs real room on that side
        if (!mode && type === 'pull' && (dir < 0 ? roomL : roomR) < 120) dir = -dir;
        const room = dir < 0 ? roomL : roomR;
        if (mode !== 'stop' && room < (type === 'pull' ? 120 : 70)) { rej('room'); continue; }
        const swing = spec.swing || 70;
        const target = mode === 'go' ? bx + dir * range(spec.stepWidth[0], spec.stepWidth[1])
          : dir < 0 ? range(40, Math.max(41, bx - swing)) : range(Math.min(W - 41, bx + swing), W - 40);
        const side = type === 'pull' ? dir : -dir;          // pull sits on the target side, push opposite
        const ang = type === 'pull' ? range(-0.55, 0.35) : range(-0.85, 0.3);  // + = below the ball
        const dist = type === 'pull' && mode !== 'stop' ? range(spec.dist[0], Math.min(spec.dist[1], 70 + Math.max(0, room) * 0.35)) : range(spec.dist[0], spec.dist[1]);
        const dot = { type, x: bx + side * Math.cos(ang) * dist, y: trig + Math.sin(ang) * dist, trigY: trig };
        if (dot.x < 24 || dot.x > W - 24) { rej('edge'); continue; }
        if (course.dots.some((d) => Math.hypot(d.x - dot.x, d.y - dot.y) < 80)) { rej('near'); continue; }

        // Fly every population member through this dot until the next dot can act on it
        // (or to the finish line for the last dot).
        const horizon = i === spec.dots - 1 ? trig + spec.tail + 60 : next + tol * p.maxFallSpeed * 1.3 + 20;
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
        if (Math.abs(idealX - xNoTap) < spec.minDeviation) { rej('weak'); continue; }  // tapping must matter
        // close to the aim, tight spread, and leave the ball controllable: not screaming
        // sideways and not hugging a wall when the next dot arrives
        const wallGap = Math.min(idealX, W - idealX);
        const wallTerm = Math.max(0, 90 - wallGap) * 1.5;
        const score = mode === 'stop' ? Math.abs(idealVx) * 2.5 + (hi - lo) * 1.2 + wallTerm   // dead stop, then straight down
          : Math.abs(idealX - target) + (hi - lo) * 1.2 + Math.abs(idealVx) * (spec.vxPenalty ?? 0.5) + wallTerm;
        if (!best || score < best.score) best = { dot, score, dir };
      }
      if (!best) return { err: `no valid spot for dot ${i} ${JSON.stringify(why)} ball x=${bx.toFixed(0)} vx=${base.ball.vx.toFixed(0)}` };
      course.dots.push(best.dot);
      for (const m of pop) {
        m.s.dots.push(Object.assign({ id: i, used: false, expired: false, grade: null }, best.dot));
        advance(m.s, m.jit, stopBefore(next));
      }
      lastSide = best.dir;
      trig = next;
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
    let path = null;
    for (const [pi, plan] of plans.entries()) {
      const pts = [], mine = [];
      const s = advance(P().createState(course, cfg), plan, course.finishY + 60, (st) => {
        mine.push(st.ball.x, st.ball.y, st.t);
        if (pi === 0 && st.tick % 3 === 0) pts.push(Math.round(st.ball.x * 10) / 10, Math.round(st.ball.y * 10) / 10);
      });
      if (s.status !== 'running' && s.status !== 'finished') {
        if (pi < pop.length) return { err: 'a validated run left the course' };
        continue;   // discard this outlier
      }
      for (let j = 0; j < mine.length; j += 3) {
        const i = Math.floor((mine[j + 1] - y0) / step);
        if (i < 0 || i >= n) continue;
        samples[i].push(mine[j], mine[j + 1], mine[j + 2]);
        lo[i] = Math.min(lo[i], mine[j]); hi[i] = Math.max(hi[i], mine[j]);
      }
      if (pi === 0) path = pts;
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
    course.obstacles = placeObstacles(course, band, W, rnd, safe, path, spec);

    // ---- Validation with obstacles in place ----
    const run = (plan) => advance(P().createState(course, cfg), plan, Infinity);
    if (run(Array(N).fill(0)).status !== 'finished') return { err: 'ideal run fails with obstacles' };
    if (run(Array(N).fill(null)).status === 'finished') return { err: 'no-tap run finishes' };
    for (let i = 0; i < N; i++) {
      const plan = Array(N).fill(0); plan[i] = null;
      if (run(plan).status === 'finished') return { err: `dot ${i} is not needed` };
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
  function placeObstacles(course, band, W, rnd, safe, path, spec) {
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

  // Baked course if still valid, else generate now.
  function courseFor(spec, cfg) {
    const baked = DL.BAKED && DL.BAKED[spec.id];
    if (baked && baked.key === specKey(spec, cfg)) return baked;
    return generate(spec, cfg);
  }

  DL.Generator = { generate, advance, mulberry32, specKey, courseFor };
})(globalThis.DL = globalThis.DL || {});
