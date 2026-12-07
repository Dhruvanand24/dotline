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
        id: i, type: d.type, x: d.x, y: d.y, trigY: d.trigY,
        used: false, expired: false, grade: null, dt: 0, usedAt: -1
      })),
      obstacles: course.obstacles || null,
      oi: 0,                      // first obstacle that may still be ahead of the ball (sorted by bottom)
      forces: [],
      inputs: 0, fired: 0, perfects: 0, errSum: 0,
      events: []
    };
  }

  /* ---------- timing ---------- */

  // Seconds until the ball reaches this dot's ideal tap line (negative = already past it).
  function timeTo(state, d) {
    const vy = Math.max(60, state.ball.vy);
    return (d.trigY - state.ball.y) / vy;
  }

  // The dot a tap would fire right now: earliest live dot whose ideal moment is within the window.
  function currentDot(state) {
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
    return fire(state, d);
  }

  // Fire a specific dot now (taps go through tap(); the generator fires directly).
  function fire(state, d) {
    const dt = -timeTo(state, d);            // >0 late, <0 early (seconds)
    const grade = Math.abs(dt) <= state.p.perfectTime ? 'perfect' : dt < 0 ? 'early' : 'late';
    d.used = true; d.grade = grade; d.dt = dt; d.usedAt = state.t;
    state.fired++;
    state.errSum += Math.abs(dt);
    if (grade === 'perfect') state.perfects++;
    const steps = Math.max(1, Math.round(state.p.pulseTime / state.p.fixedDt));
    state.forces.push({ dot: d, steps, stepsLeft: steps });
    const ev = { type: 'fire', dot: d, grade, dt, x: state.ball.x, y: state.ball.y };
    state.events.push(ev);
    return ev;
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
    b.vy += (p.gravity - kv * b.vy) * dt;
    b.vx -= kv * (p.airDragX === undefined ? 1 : p.airDragX) * b.vx * dt;   // same air drag on both axes
    b.x += b.vx * dt;
    b.y += b.vy * dt;

    // Dots whose window has fully passed are gone.
    for (const d of state.dots) {
      if (!d.used && !d.expired && timeTo(state, d) < -p.windowTime) {
        d.expired = true;
        state.events.push({ type: 'expire', dot: d });
      }
    }

    // Side rails and obstacles (lethal).
    if (b.x < b.r || b.x > p.worldWidth - b.r) {
      state.status = 'crashed';
      state.failReason = 'Hit the side rail';
      state.events.push({ type: 'crash', x: b.x, y: b.y });
    } else if (state.obstacles) {
      const obs = state.obstacles, t = state.t + dt;
      while (state.oi < obs.length && obs[state.oi].b[3] < b.y - 80) state.oi++;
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

  DL.Physics = { createState, step, tap, fire, timeTo, currentDot, nextDot, progress, slideX, spinAngle, obstacleDist };
})(globalThis.DL = globalThis.DL || {});
