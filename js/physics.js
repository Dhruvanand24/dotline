/*
 * DOTLINE — physics simulation.
 * Pure logic: no DOM, no rendering, no timers. Deterministic given (course, config, taps),
 * which powers replays and the path-first level generator.
 *
 * The ball is in free fall. NOTHING pushes it sideways unless you tap: there are no
 * ambient fields and no auto-correction. A tap fires the upcoming dot: a short, violent
 * pulse along the real ball↔dot line (pull = toward, push = away) whose strength falls off
 * with distance. Momentum then carries the ball, bled off only by ordinary air drag.
 *
 *   v += (gravity·ŷ − k·v + pulse)·dt      k = gravity / maxFallSpeed (same air on both axes)
 *
 * ORBIT dots come in pairs: tapping the orbit dot latches the ball onto a circle around it
 * (radius = how far it was when you tapped; it keeps its speed, clamped to orbitMin…orbitMax).
 * The paired RELEASE dot marks a point on that circle: tap as the ball reaches it and the ball
 * flies off along the tangent at the swing speed, plus a downward kick that hands back the speed
 * it came in with (× orbitKick). Any tap while swinging lets go (early ones are graded early); not tapping
 * flings the ball off late, wherever it is.
 *
 * CINDERS (course.cinder = {dt, ys, v}): a wall of fire that sweeps down the shaft behind the ball
 * (its height every dt seconds, then a steady v). Fall behind it — slow taps, long orbits, lost flow — and you burn.
 */
(function (DL) {
  'use strict';

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  function params(cfg, course) {
    return Object.assign({}, cfg, course.physics || {});
  }

  // course: { start, finishY, dots: [{type, x, y, trigY}], obstacles?: [...], physics }
  function createState(course, cfg) {
    const p = params(cfg, course);
    const sx = course.start ? course.start.x : p.worldWidth / 2;
    const sy = course.start ? course.start.y : 0;
    return {
      course, p,
      tick: 0, t: 0,
      status: 'running',          // running | crashed | lost | finished
      failReason: null,
      ball: { x: sx, y: sy, vx: 0, vy: p.initialFallSpeed, r: p.ballRadius, px: sx, py: sy },
      dots: course.dots.map((d, i) => ({
        id: i, type: d.type, x: d.x, y: d.y, trigY: d.trigY, ra: d.ra, R: d.R, tol: d.tol, dir: d.dir,
        used: false, expired: false, grade: null, dt: 0, usedAt: -1
      })),
      obstacles: course.obstacles || null,
      oi: 0,                      // first obstacle that may still be ahead of the ball (sorted by bottom)
      forces: [],
      inputs: 0, fired: 0, perfects: 0, errSum: 0,
      streak: 0, charges: 0,      // near-perfect taps in a row → rewind charges (used by the game)
      flow: 0, flowMax: 0,        // momentum from perfect taps in a row (see CONFIG.flowGain)
      orbit: null,                // {cx, cy, R, a, w, spd, S, swept, rid} while latched to an orbit dot
      events: []
    };
  }

  // Top edge of the cinder wall at time t (null when the course has none).
  function cinderY(course, t) {
    const c = course.cinder;
    if (!c) return null;
    const k = t / c.dt, i = Math.floor(k), n = c.ys.length;
    if (i >= n - 1) return c.ys[n - 1] + c.v * (t - (n - 1) * c.dt);   // past the slowest finish: keeps coming
    return c.ys[i] + (c.ys[i + 1] - c.ys[i]) * (k - i);
  }

  /* ---------- timing ---------- */

  // Seconds until the ball reaches this dot's ideal tap line (negative = already past it).
  function timeTo(state, d) {
    if (d.type === 'release') {
      const o = state.orbit;
      return o && o.rid === d.id ? (o.S - o.swept) / Math.abs(o.w) : 99;   // 99: not latched yet
    }
    const vy = Math.max(60, state.ball.vy);
    return (d.trigY - state.ball.y) / vy;
  }

  // The dot a tap would fire right now: earliest live dot whose ideal moment is within the window.
  function currentDot(state) {
    // swinging on an orbit: any tap lets go — early, on the mark or late (graded like any tap)
    if (state.orbit) return state.dots[state.orbit.rid];
    const w = state.p.windowTime;
    for (const d of state.dots) {
      if (d.used || d.expired) continue;
      const tt = timeTo(state, d);
      if (tt > w) return null;          // dots are ordered; the next one isn't due yet
      if (tt >= -w) return d;
    }
    return null;
  }

  // Next live dot (for approach rings / hints), even if not yet in the window.
  function nextDot(state) {
    for (const d of state.dots) if (!d.used && !d.expired) return d;
    return null;
  }

  /* ---------- input ---------- */

  function tap(state) {
    if (state.status !== 'running') return null;
    state.inputs++;
    const d = currentDot(state);
    if (!d) {
      const ev = { type: 'miss', x: state.ball.x, y: state.ball.y };
      state.events.push(ev);
      return ev;
    }
    const ev = fire(state, d);
    // Only real taps build the streak (the generator and attract mode fire dots directly).
    if (Math.abs(ev.dt) <= state.p.nearPerfectTime) {
      if (++state.streak >= state.p.rewindStreak) {
        state.streak = 0;
        if (state.charges < state.p.maxCharges) {
          state.charges++;
          state.events.push({ type: 'charge', charges: state.charges, x: state.ball.x, y: state.ball.y });
        }
      }
    } else if (state.streak > 0) {
      state.streak = 0;
      state.events.push({ type: 'streak-lost' });
    }
    return ev;
  }

  // Fire a specific dot now (taps go through tap(); the generator fires directly).
  function fire(state, d) {
    const dt = -timeTo(state, d);            // >0 late, <0 early (seconds)
    // SLING: off-beat on purpose, on the side that throws the ball DOWN harder. The ball is falling,
    // so tapping a pull dot early (ball still above it) pulls more downward; tapping a push dot late
    // (ball already below it) pushes more downward. A sling keeps flow building like a perfect tap.
    const slingSide = d.type === 'pull' ? dt < 0 : d.type === 'push' ? dt > 0 : false;
    const grade = Math.abs(dt) <= state.p.perfectTime ? 'perfect'
      : slingSide && Math.abs(dt) <= (state.p.slingTime || 0) ? 'sling'
      : dt < 0 ? 'early' : 'late';
    d.used = true; d.grade = grade; d.dt = dt; d.usedAt = state.t;
    state.fired++;
    state.errSum += Math.abs(dt);
    if (grade === 'perfect') state.perfects++;
    if (grade === 'sling') state.slings = (state.slings || 0) + 1;
    setFlow(state, grade === 'perfect' || grade === 'sling' ? Math.min(state.p.flowCap || 0, state.flow + 1) : 0);
    if (d.type === 'orbit') capture(state, d);
    else if (d.type === 'release') release(state);
    else {
      const steps = Math.max(1, Math.round(state.p.pulseTime / state.p.fixedDt));
      state.forces.push({ dot: d, steps, stepsLeft: steps });
    }
    const ev = { type: 'fire', dot: d, grade, dt, x: state.ball.x, y: state.ball.y };
    state.events.push(ev);
    return ev;
  }

  /* ---------- orbit ---------- */

  function capture(state, d) {
    const p = state.p, b = state.ball;
    let rx = b.x - d.x, ry = b.y - d.y;
    const dist = Math.hypot(rx, ry) || 1;
    const R = Math.max(p.orbitMinR || 28, dist);
    rx *= R / dist; ry *= R / dist;
    b.x = d.x + rx; b.y = d.y + ry;
    // keep turning the way it was going — unless the pendulum has its own direction (Zone 2 spin)
    const sg = d.dir || (rx * b.vy - ry * b.vx >= 0 ? 1 : -1);
    const spd = clamp(Math.hypot(b.vx, b.vy), p.orbitMin || 200, p.orbitMax || 320);
    const w = (sg * spd) / R, a = Math.atan2(ry, rx);
    const rel = state.dots[d.id + 1];
    // angle still to sweep to the release mark (a mark just passed counts as late, not a lap away)
    const TAU = Math.PI * 2;
    let S = (((rel.ra - a) * sg) % TAU + TAU) % TAU;
    if (S > TAU - p.windowTime * Math.abs(w)) S -= TAU;
    state.forces.length = 0;
    state.orbit = { cx: d.x, cy: d.y, R, a, w, spd, vin: Math.hypot(b.vx, b.vy), S, swept: 0, rid: rel.id };
  }

  function release(state) {
    const o = state.orbit, b = state.ball;
    if (!o) return;
    // you leave along the circle at the swing speed, and the swing hands back the momentum you
    // came in with: (entry speed × orbitKick − swing speed) is added straight DOWN — an orbit is
    // a slingshot into the dive, not a brake (and not a cannon into the side rail)
    const sg = Math.sign(o.w), kick = Math.max(0, (o.vin || 0) * (state.p.orbitKick || 0) - o.spd);
    b.vx = -Math.sin(o.a) * o.spd * sg;
    b.vy = Math.cos(o.a) * o.spd * sg + kick;
    state.orbit = null;
    state.events.push({ type: 'release', x: b.x, y: b.y });
  }

  // Momentum multiplier on gravity and terminal speed.
  function flowMult(state) { return 1 + (state.p.flowGain || 0) * state.flow; }

  function setFlow(state, f) {
    if (f === state.flow) return;
    const prev = state.flow;
    state.flow = f;
    if (f > state.flowMax) state.flowMax = f;
    state.events.push({ type: f > prev ? 'flow' : 'flow-lost', flow: f, prev, mult: flowMult(state), x: state.ball.x, y: state.ball.y });
  }

  /* ---------- obstacles ----------
   * block {x,y,w,h}            static rect (ledges stick out of the side rails, spikes at the tip)
   * saw   {x,y,rad}            spinning blade
   * spin  {x,y,len,th,a0,w}    bar of half-length len rotating about (x,y) at w rad/s
   * slide {x0,x1,y,w,h,per,ph} rect whose left edge shuttles between x0 and x1
   * Every obstacle carries b:[x0,y0,x1,y1], the box it can ever occupy (used by the generator
   * to keep it clear of the flown paths, and here to skip far-away obstacles).
   */
  function slideX(o, t) {
    return o.x0 + (o.x1 - o.x0) * (0.5 - 0.5 * Math.cos((t / o.per) * Math.PI * 2 + o.ph));
  }
  function spinAngle(o, t) { return o.a0 + o.w * t; }

  // Distance from point (x, y) to the obstacle's surface at time t (≤ 0 inside).
  function obstacleDist(o, x, y, t) {
    switch (o.k) {
      case 'block': return rectDist(x, y, o.x, o.y, o.w, o.h);
      case 'slide': return rectDist(x, y, slideX(o, t), o.y, o.w, o.h);
      case 'saw': return Math.hypot(x - o.x, y - o.y) - o.rad;
      case 'spin': {
        const a = spinAngle(o, t), ux = Math.cos(a), uy = Math.sin(a);
        const proj = clamp((x - o.x) * ux + (y - o.y) * uy, -o.len, o.len);
        return Math.hypot(x - (o.x + ux * proj), y - (o.y + uy * proj)) - o.th / 2;
      }
    }
    return Infinity;
  }
  function rectDist(cx, cy, x, y, w, h) {
    const dx = cx - clamp(cx, x, x + w), dy = cy - clamp(cy, y, y + h);
    return Math.hypot(dx, dy);
  }

  const CRASH_TEXT = { block: 'Hit a block', saw: 'Hit a saw', spin: 'Swatted by a spinner', slide: 'Hit a slider' };

  /* ---------- integration ---------- */

  function pulseFactor(p, r) {
    return clamp(Math.pow(p.falloffRef / Math.max(r, 1), p.falloffPower), p.falloffMin, p.falloffMax);
  }

  function step(state) {
    if (state.status !== 'running') return;
    const p = state.p, dt = p.fixedDt, b = state.ball;
    b.px = b.x; b.py = b.y;

    const o = state.orbit;
    if (o) {
      // latched: the ball runs round the circle at constant speed, no gravity, no drag
      o.a += o.w * dt; o.swept += Math.abs(o.w) * dt;
      const sg = Math.sign(o.w);
      b.x = o.cx + o.R * Math.cos(o.a); b.y = o.cy + o.R * Math.sin(o.a);
      b.vx = -Math.sin(o.a) * o.spd * sg; b.vy = Math.cos(o.a) * o.spd * sg;
      if (o.S - o.swept < -p.windowTime * Math.abs(o.w) && p.orbitHold) {
        // HOLD (Zone 2): the ball keeps swinging; the mark comes round again next lap (flow is lost)
        o.S += Math.PI * 2;
        setFlow(state, 0);
        state.events.push({ type: 'lap', x: b.x, y: b.y });
      } else if (o.S - o.swept < -p.windowTime * Math.abs(o.w)) {
        // never released: flung off late, wherever it is now
        const rel = state.dots[o.rid];
        rel.expired = true;
        state.events.push({ type: 'expire', dot: rel });
        setFlow(state, 0);
        release(state);
      }
    } else integrate(state, p, dt, b);

    // Dots whose window has fully passed are gone (nothing else expires while the ball is latched).
    if (!state.orbit) for (const d of state.dots) {
      if (d.used || d.expired) continue;
      if (d.type === 'release') {
        if (state.dots[d.id - 1].expired) d.expired = true;   // its orbit was never caught
        continue;
      }
      if (timeTo(state, d) < -p.windowTime) {
        d.expired = true;
        state.events.push({ type: 'expire', dot: d });
        setFlow(state, 0);
      }
    }
    collide(state, p, dt, b);
  }

  function integrate(state, p, dt, b) {
    // Tap pulses: real direction & distance, re-evaluated every step.
    for (let i = state.forces.length - 1; i >= 0; i--) {
      const f = state.forces[i], d = f.dot;
      let dx = d.x - b.x, dy = d.y - b.y;
      const r = Math.hypot(dx, dy) || 1;
      dx /= r; dy /= r;
      const s = (d.type === 'pull' ? 1 : -1) * (p.dotStrength * pulseFactor(p, r)) / f.steps;
      b.vx += dx * s;
      b.vy += dy * s;
      f.dirX = dx * Math.sign(s); f.dirY = dy * Math.sign(s);
      if (--f.stepsLeft <= 0) state.forces.splice(i, 1);
    }

    const kv = p.gravity / p.maxFallSpeed;
    b.vy += (p.gravity * flowMult(state) - kv * b.vy) * dt;   // terminal speed = maxFallSpeed × flow multiplier
    b.vx -= kv * (p.airDragX === undefined ? 1 : p.airDragX) * b.vx * dt;   // same air drag on both axes
    b.x += b.vx * dt;
    b.y += b.vy * dt;
  }

  function collide(state, p, dt, b) {
    // Side rails and obstacles (lethal).
    if (b.x < b.r || b.x > p.worldWidth - b.r) {
      state.status = 'crashed';
      state.failReason = 'Hit the side rail';
      state.events.push({ type: 'crash', x: b.x, y: b.y });
    } else if (state.obstacles) {
      const obs = state.obstacles, t = state.t + dt;
      while (state.oi < obs.length && obs[state.oi].b[3] < b.y - 300) state.oi++;   // the ball can climb (orbits)
      for (let i = state.oi; i < obs.length; i++) {
        const o = obs[i];
        if (o.b[3] > b.y + 220) break;   // sorted by bottom, all shorter than 200 → nothing further can touch
        if (o.b[1] > b.y + b.r || o.b[3] < b.y - b.r || o.b[0] > b.x + b.r || o.b[2] < b.x - b.r) continue;
        if (obstacleDist(o, b.x, b.y, t) < b.r) {
          state.status = 'crashed';
          state.failReason = CRASH_TEXT[o.k] || 'Crashed';
          state.events.push({ type: 'crash', x: b.x, y: b.y, obstacle: o });
          break;
        }
      }
    }

    if (state.status === 'running' && state.course.cinder && b.y - b.r < cinderY(state.course, state.t + dt)) {
      state.status = 'crashed';
      state.failReason = 'Caught by the cinders';
      state.events.push({ type: 'crash', x: b.x, y: b.y, cinder: true });
    }
    if (state.status === 'running' && b.y < -300) {
      state.status = 'lost';
      state.failReason = 'Flew out of the course';
      state.events.push({ type: 'lost', x: b.x, y: b.y });
    }
    if (state.status === 'running' && b.y >= state.course.finishY) {
      state.status = 'finished';
      state.events.push({ type: 'finish', x: b.x, y: b.y });
    }

    state.tick++;
    state.t = state.tick * dt;
  }

  function progress(state) {
    return clamp(state.ball.y / state.course.finishY, 0, 1);
  }

  DL.Physics = { createState, step, tap, fire, flowMult, timeTo, currentDot, nextDot, progress, slideX, spinAngle, obstacleDist, cinderY };
})(globalThis.DL = globalThis.DL || {});
