/*
 * DOTLINE — Canvas 2D renderer.
 * Reads simulation state, never writes it. Owns only cosmetic state:
 * camera, trail, particles, shockwaves, labels, screen shake & flashes.
 */
(function (DL) {
  'use strict';

  const COLORS = {
    pull: '#38e8ff',          // cyan pulls the ball toward it
    push: '#ff4f8b',          // pink pushes it away
    orbit: '#b58cff',         // violet catches the ball and swings it round
    release: '#d9c4ff',       // the mark on the circle where you let go
    cinder: '#ff7a2e',
    sling: '#7dffb2',
    ball: '#8ff8ff',
    wall: '#6f86ff',
    spike: '#ff5a7a',
    saw: '#ffb23d',
    spin: '#c77dff',
    slide: '#ffe45c',
    charge: '#ffd54a',
    finish: '#4dffb0',
    crash: '#ff4f6a',
    perfect: '#ffffff'
  };
  DL.COLORS = COLORS;

  const MARGIN = 14;        // world units shown beyond each side of the course
  const MIN_VIEW_H = 600;   // world units of height we try to keep visible (fast fall → see ahead)
  const BALL_SCREEN_Y = 0.24;

  function rgba(hex, a) {
    const v = parseInt(hex.slice(1), 16);
    return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
  }

  // Ball colour by speed: cool cyan cruising → deep azure → electric indigo → white-hot plasma at terminal velocity.
  const HEAT = [[0, [143, 248, 255]], [380, [143, 248, 255]], [520, [90, 160, 255]], [640, [130, 120, 255]], [740, [190, 170, 255]], [860, [240, 244, 255]]];
  function heatRGB(sp) {
    if (sp <= HEAT[0][0]) return HEAT[0][1];
    for (let i = 1; i < HEAT.length; i++) {
      if (sp <= HEAT[i][0]) {
        const [s0, c0] = HEAT[i - 1], [s1, c1] = HEAT[i], u = (sp - s0) / (s1 - s0);
        return c0.map((v, j) => Math.round(v + (c1[j] - v) * u));
      }
    }
    return HEAT[HEAT.length - 1][1];
  }
  function mixWhite(hex, t) {
    const v = parseInt(hex.slice(1), 16), m = (c) => Math.round(c + (255 - c) * t);
    return `rgb(${m((v >> 16) & 255)},${m((v >> 8) & 255)},${m(v & 255)})`;
  }
  const toHex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
  const SPEED_TIERS = [520, 650, 760];   // crossing one of these flashes a ring in the new colour

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.sprites = new Map();
      this.time = 0;
      this.resetFx();
      this.resize();
    }

    resetFx() {
      this.trail = [];
      this.particles = [];
      this.rings = [];
      this.labels = [];
      this.flash = { a: 0, color: '#fff' };
      this.shake = 0;
      this.kick = { x: 0, y: 0 };
      this.squash = 0;
      this.speedK = 0;          // 0 = cruising … 1 = insane velocity (drives blur, streaks, rumble)
      this.heatSp = 0;          // smoothed speed driving the ball colour
      this.ballHex = COLORS.ball;
      this.tier = 0;
      this.emit = 0;            // fractional speed-spark emission carried between frames
      this.rew = null;          // active rewind animation
      this.brushed = new Set();
      this.camY = null;
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth, h = window.innerHeight;
      this.dpr = dpr; this.cssW = w; this.cssH = h;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
      const W = DL.CONFIG.worldWidth;
      this.scale = Math.min(w / (W + MARGIN * 2), h / MIN_VIEW_H);
      this.ox = (w - W * this.scale) / 2;
      this.viewH = h / this.scale;
    }

    glow(color) {
      let s = this.sprites.get(color);
      if (!s) {
        s = document.createElement('canvas');
        s.width = s.height = 128;
        const g = s.getContext('2d');
        const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
        grd.addColorStop(0, rgba(color, 0.9));
        grd.addColorStop(0.25, rgba(color, 0.35));
        grd.addColorStop(1, rgba(color, 0));
        g.fillStyle = grd;
        g.fillRect(0, 0, 128, 128);
        this.sprites.set(color, s);
      }
      return s;
    }

    drawGlow(x, y, radius, color, alpha) {
      const ctx = this.ctx;
      ctx.globalAlpha = alpha;
      ctx.drawImage(this.glow(color), x - radius, y - radius, radius * 2, radius * 2);
      ctx.globalAlpha = 1;
    }

    toScreen(x, y) { return [this.ox + x * this.scale, (y - this.camY) * this.scale]; }

    /* ---------------- events from the simulation ---------------- */

    handleEvent(ev, state) {
      const b = state.ball;
      switch (ev.type) {
        case 'fire': {
          const d = ev.dot, color = COLORS[d.type];
          const perfect = ev.grade === 'perfect';
          this.ring(d.x, d.y, 6, 80, 0.5, color, 4);
          this.ring(b.x, b.y, b.r, b.r + (perfect ? 60 : 36), 0.45, perfect ? '#ffffff' : color, perfect ? 4 : 2.5);
          // exhaust particles opposite the pulse direction
          let ux = d.x - b.x, uy = d.y - b.y;
          const len = Math.hypot(ux, uy) || 1;
          ux /= len; uy /= len;
          if (d.type === 'push') { ux = -ux; uy = -uy; }
          for (let i = 0; i < (perfect ? 60 : 36); i++) {
            const a = Math.atan2(-uy, -ux) + (Math.random() - 0.5) * 1.3;
            const sp = 120 + Math.random() * 420;
            this.particles.push({ x: b.x, y: b.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.4 + Math.random() * 0.4, max: 0.8, color: Math.random() < 0.3 ? '#ffffff' : color, size: 1.5 + Math.random() * 2 });
          }
          const ms = Math.round(Math.abs(ev.dt) * 1000);
          if (ev.grade === 'sling') {
            this.label(b.x, b.y - 28, 'SLING ⇣', COLORS.sling, 1.15);
            this.ring(b.x, b.y, b.r, b.r + 70, 0.45, COLORS.sling, 4);
          } else this.label(b.x, b.y - 28, perfect ? 'PERFECT' : `${ev.grade.toUpperCase()} ${ms}ms`, perfect ? '#ffffff' : color, perfect ? 1.2 : 0.9);
          // the hit: camera knocked along the slam, a flash and a fat shockwave
          this.kick.x += ux * 14; this.kick.y += uy * 14;
          this.shake = Math.max(this.shake, perfect ? 9 : 6);
          this.flash = { a: perfect ? 0.22 : 0.14, color };
          this.ring(b.x, b.y, b.r, b.r + 110, 0.35, color, 8);
          this.squash = 1;
          break;
        }
        case 'release': {
          // let go: a flick of violet sparks along the throw
          this.ring(b.x, b.y, b.r, b.r + 50, 0.4, COLORS.orbit, 3);
          for (let i = 0; i < 24; i++) {
            const a = Math.atan2(b.vy, b.vx) + Math.PI + (Math.random() - 0.5) * 1.1, sp = 80 + Math.random() * 260;
            this.particles.push({ x: b.x, y: b.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.3 + Math.random() * 0.4, max: 0.7, color: Math.random() < 0.4 ? '#ffffff' : COLORS.orbit, size: 1.2 + Math.random() * 1.8 });
          }
          break;
        }
        case 'charge':
          this.ring(b.x, b.y, b.r, b.r + 90, 0.6, COLORS.charge, 5);
          this.label(b.x, b.y - 46, ev.charges > 1 ? `⟲ REWIND READY ×${ev.charges}` : '⟲ REWIND READY', COLORS.charge, 1.1);
          this.flash = { a: 0.18, color: COLORS.charge };
          break;
        case 'flow': {
          // momentum up: a ring in the ball's (speed) colour and the new multiplier
          const max = ev.flow >= (state.p.flowCap || 0);
          this.ring(b.x, b.y, b.r * 1.4, b.r + 70 + ev.flow * 8, 0.5, this.ballHex, 3);
          this.label(b.x, b.y - 64, `${max ? 'MAX FLOW' : 'FLOW'} ×${ev.mult.toFixed(2)}`, max ? '#ffffff' : mixWhite(this.ballHex, 0.3), max ? 1.05 : 0.85);
          for (let i = 0; i < 10 + ev.flow * 3; i++) this.spark(b, Math.hypot(b.vx, b.vy), 1.4);
          break;
        }
        case 'flow-lost':
          if (ev.prev >= 2) this.label(b.x, b.y - 64, 'FLOW LOST', '#8a90b8', 0.85);
          break;
        case 'expire':
          this.label(ev.dot.x, ev.dot.y - 20, 'MISSED', '#8a90b8', 0.85);
          break;
        case 'miss':
          this.ring(b.x, b.y, b.r, b.r + 16, 0.25, '#8a90b8', 1.5);
          break;
        case 'crash': {
          for (let i = 0; i < 80; i++) {
            const a = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 360;
            this.particles.push({ x: b.x, y: b.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 80, life: 0.6 + Math.random() * 0.7, max: 1.3, color: Math.random() < 0.5 ? COLORS.crash : COLORS.ball, size: 1.5 + Math.random() * 3 });
          }
          this.ring(b.x, b.y, 4, 130, 0.6, COLORS.crash, 4);
          this.shake = 16;
          this.flash = { a: 0.35, color: COLORS.crash };
          break;
        }
        case 'lost':
          this.flash = { a: 0.3, color: COLORS.crash };
          break;
        case 'finish': {
          for (let i = 0; i < 90; i++) {
            const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.6, sp = 100 + Math.random() * 320;
            this.particles.push({ x: b.x, y: b.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.8 + Math.random() * 0.8, max: 1.6, color: Math.random() < 0.5 ? COLORS.finish : '#ffffff', size: 1.5 + Math.random() * 2.5 });
          }
          this.ring(b.x, b.y, 4, 170, 0.8, COLORS.finish, 4);
          this.flash = { a: 0.25, color: COLORS.finish };
          break;
        }
      }
    }

    ring(x, y, r0, r1, life, color, width) { this.rings.push({ x, y, r0, r1, life, max: life, color, width }); }
    label(x, y, text, color, size) { this.labels.push({ x, y, text, color, size: size || 1, life: 0.9, max: 0.9 }); }

    /* ---------------- per-frame cosmetic update ---------------- */

    update(dt, state, alpha) {
      this.time += dt;
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.life <= 0) { this.particles.splice(i, 1); continue; }
        const drag = p.drag || 3;
        p.vx *= Math.exp(-drag * dt); p.vy *= Math.exp(-drag * dt);
        p.vy += 80 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
      }
      if (state) this.speedFx(dt, state);
      for (const arr of [this.rings, this.labels]) {
        for (let i = arr.length - 1; i >= 0; i--) { arr[i].life -= dt; if (arr[i].life <= 0) arr.splice(i, 1); }
      }
      this.shake *= Math.exp(-9 * dt);
      this.kick.x *= Math.exp(-10 * dt); this.kick.y *= Math.exp(-10 * dt);
      this.squash *= Math.exp(-7 * dt);
      if (state && state.status === 'running') this.checkBrush(state);
      this.flash.a *= Math.exp(-5 * dt);
      if (state) this.camV = state.status === 'running' ? state.ball.vy : 0;
      if (state) {
        const b = state.ball;
        const by = b.py + (b.y - b.py) * (alpha == null ? 1 : alpha);
        // near-hard follow: at this speed any camera lag hides what's coming
        const target = by - this.viewH * (state.course.cinder ? 0.36 : BALL_SCREEN_Y);
        if (this.rew) {
          this.rew.t += dt;
          const e = this.rewindEase();
          if (e < 1) this.camY = this.rew.fromCam + (target - this.rew.fromCam) * e;   // sweep back in time
          else this.camY = target;
          if (this.rew.t > this.rew.dur + 0.6) this.rew = null;
        } else {
          this.camY = this.camY === null ? target : this.camY + (target - this.camY) * (1 - Math.exp(-25 * dt));
        }
      }
    }

    // Speed colour + sparks shed off the ball's shoulders, both scaling with velocity.
    speedFx(dt, state) {
      const b = state.ball, sp = Math.hypot(b.vx, b.vy);
      const live = state.status === 'running' && !this.rew;
      this.heatSp += ((live ? sp : this.heatSp) - this.heatSp) * (1 - Math.exp(-8 * dt));
      const rgb = heatRGB(this.heatSp);
      this.ballHex = toHex(rgb.map((v) => Math.min(255, Math.round(v / 8) * 8)));   // quantised: glow sprites are cached per colour
      if (!live) { this.tier = 0; return; }
      let tier = 0;
      while (tier < SPEED_TIERS.length && sp >= SPEED_TIERS[tier]) tier++;
      if (tier > this.tier) {
        this.ring(b.x, b.y, b.r * 1.5, b.r * 7, 0.4, this.ballHex, 2.5);
        for (let i = 0; i < 14; i++) this.spark(b, sp, 1.6);
      }
      this.tier = tier;
      const I = Math.min(1, Math.max(0, (sp - 300) / 500));
      if (I <= 0) return;
      this.emit += dt * 120 * I * I;
      while (this.emit >= 1) { this.emit -= 1; this.spark(b, sp, 1); }
    }

    spark(b, sp, boost) {
      const ang = Math.atan2(b.vy, b.vx), side = Math.random() < 0.5 ? -1 : 1;
      const a = ang + side * (Math.PI * 0.5 + Math.random() * 0.9);    // shoulders and back half
      const out = ang + side * Math.PI * 0.5;
      const kick = (40 + Math.random() * 90) * boost;
      const keep = 0.45 + Math.random() * 0.35;                          // < 1: left behind, streams off the back
      const hot = Math.random() < 0.35;
      this.particles.push({
        x: b.x + Math.cos(a) * b.r, y: b.y + Math.sin(a) * b.r,
        vx: b.vx * keep + Math.cos(out) * kick, vy: b.vy * keep + Math.sin(out) * kick,
        life: 0.2 + Math.random() * 0.3, max: 0.5, color: hot ? '#ffffff' : this.ballHex,
        size: 1.2 + Math.random() * 1.6, streak: true, drag: 6
      });
    }

    // Near-miss sparks: the ball skimmed an obstacle without touching it.
    checkBrush(state) {
      const obs = state.obstacles, b = state.ball;
      if (!obs) return;
      for (let i = state.oi; i < obs.length; i++) {
        const o = obs[i];
        if (o.b[3] > b.y + 220) break;
        if (this.brushed.has(o) || o.b[1] > b.y + 30 || o.b[3] < b.y - 30 || o.b[0] > b.x + 30 || o.b[2] < b.x - 30) continue;
        const d = DL.Physics.obstacleDist(o, b.x, b.y, state.t) - b.r;
        if (d >= 0 && d < 12) {
          this.brushed.add(o);
          const color = COLORS[o.k === 'block' ? 'spike' : o.k];
          for (let k = 0; k < 14; k++) {
            const a = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 200;
            this.particles.push({ x: b.x, y: b.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.3 + Math.random() * 0.3, max: 0.6, color: Math.random() < 0.5 ? '#ffffff' : color, size: 1 + Math.random() * 1.5 });
          }
          this.label(b.x + (Math.random() - 0.5) * 30, b.y - 18, d < 8 ? 'WHOA' : 'CLOSE', '#ffffff', 0.7);
          this.shake = Math.max(this.shake, 3);
        }
      }
    }

    // Crash with a charge → time runs backwards to the rewind point.
    rewind(from, to) {
      this.rew = { t: 0, dur: 0.55, fromCam: this.camY, fx: from.ball.x, fy: from.ball.y };
      this.trail = [];
      this.brushed = new Set();
      this.flash = { a: 0.4, color: '#7fe8ff' };
      this.shake = 10;
      this.ring(from.ball.x, from.ball.y, 4, 120, 0.5, '#7fe8ff', 4);
    }
    rewindEase() {
      if (!this.rew) return 1;
      const u = Math.min(1, this.rew.t / this.rew.dur);
      return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    }

    // VHS-style rewind overlay: scanlines, colour split, rushing reverse streaks, big ⟲.
    drawRewindOverlay() {
      const r = this.rew;
      if (!r) return;
      const ctx = this.ctx, w = this.cssW, h = this.cssH;
      const a = r.t < r.dur ? 1 : Math.max(0, 1 - (r.t - r.dur) / 0.6);
      ctx.fillStyle = `rgba(10,30,60,${0.25 * a})`;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = `rgba(127,232,255,${0.07 * a})`;
      const off = (this.time * 220) % 6;
      for (let y = off; y < h; y += 6) ctx.fillRect(0, y, w, 1.5);
      if (r.t < r.dur) {
        ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 28; i++) {
          const x = Math.random() * w, y = Math.random() * h, len = 80 + Math.random() * 220;
          ctx.strokeStyle = `rgba(127,232,255,${0.25 * a})`;
          ctx.lineWidth = 1 + Math.random() * 2;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + len); ctx.stroke();   // streaks run the other way
        }
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.save();
      ctx.globalAlpha = a;
      ctx.textAlign = 'center';
      ctx.font = '800 34px system-ui, sans-serif';
      ctx.shadowColor = '#7fe8ff'; ctx.shadowBlur = 24;
      ctx.fillStyle = 'rgba(255,79,139,0.7)'; ctx.fillText('⟲ REWIND', w / 2 + 3, h * 0.42);
      ctx.fillStyle = 'rgba(56,232,255,0.7)'; ctx.fillText('⟲ REWIND', w / 2 - 3, h * 0.42);
      ctx.fillStyle = '#ffffff'; ctx.fillText('⟲ REWIND', w / 2, h * 0.42);
      ctx.restore();
    }

    pushTrail(x, y) {
      const t = this.trail, last = t[t.length - 1];
      if (!last || Math.hypot(x - last.x, y - last.y) > 3) t.push({ x, y });
      if (t.length > 40) t.shift();
    }

    /* ---------------- drawing ---------------- */

    draw(state, alpha, opts) {
      const ctx = this.ctx, dpr = this.dpr, s = this.scale;
      opts = opts || {};

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      // velocity intensity, smoothed
      const sb = state && state.ball;
      const spd = sb && state.status === 'running' ? Math.hypot(sb.vx, sb.vy) : 0;
      const kT = Math.min(1, Math.max(0, (spd - 320) / 520));
      this.speedK += (kT - this.speedK) * 0.12;
      const k = this.speedK;
      const bg = ctx.createLinearGradient(0, 0, 0, this.cssH);
      bg.addColorStop(0, COLORS.bgTop || '#0c1424');   // (js/art-clockwork.js swaps palettes per zone)
      bg.addColorStop(1, COLORS.bgBot || '#03050a');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, this.cssW, this.cssH);
      if (!state) return;

      const b = state.ball;
      let bx = b.px + (b.x - b.px) * alpha;
      let by = b.py + (b.y - b.py) * alpha;
      if (this.camY === null) this.camY = by - this.viewH * (state.course.cinder ? 0.36 : BALL_SCREEN_Y);
      if (this.rew && this.rew.t < this.rew.dur) {
        // ball slides back along its path from the crash to the rewind point
        const e = this.rewindEase();
        bx = this.rew.fx + (bx - this.rew.fx) * e;
        by = this.rew.fy + (by - this.rew.fy) * e;
      } else if (state.status === 'running') this.pushTrail(bx, by);

      const rumble = this.shake + k * k * 2.2;   // the whole world shudders at terminal velocity
      const shx = (Math.random() - 0.5) * rumble - this.kick.x, shy = (Math.random() - 0.5) * rumble - this.kick.y;
      ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (this.ox + shx), dpr * (-this.camY * s + shy));

      const top = this.camY - 40, bottom = this.camY + this.viewH + 40;
      this.drawBackdrop(top, bottom);
      this.drawSpeedLines(top, bottom, k, b.vy);
      if (opts.showPath && state.course.path) this.drawPath(state.course.path, top, bottom);
      this.drawFinish(state, top, bottom);
      this.drawObstacles(state, top, bottom, state.t + alpha * state.p.fixedDt);
      this.drawOrbit(state, bx, by);
      this.drawDots(state, top, bottom, bx, by);
      this.drawForces(state, bx, by);
      if (opts.ghost) this.drawGhost(opts.ghost, state.tick);
      this.drawTrail(b.r, k);
      if (state.status !== 'crashed' && state.status !== 'lost') {
        this.drawBallBlur(state, bx, by, k);
        this.drawBall(state, bx, by);
        this.drawForceField(state, bx, by);
      }
      this.drawParticles();
      this.drawRings();
      this.drawCinder(state, top, bottom, state.t + alpha * state.p.fixedDt);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawLabels();
      this.drawSpeedVignette(state, k);
      this.drawCinderWarning(state, by, state.t + alpha * state.p.fixedDt);
      this.drawRewindOverlay();
      if (this.flash.a > 0.01) {
        ctx.globalAlpha = this.flash.a;
        ctx.fillStyle = this.flash.color;
        ctx.fillRect(0, 0, this.cssW, this.cssH);
        ctx.globalAlpha = 1;
      }
    }

    drawPath(path, top, bottom) {
      const ctx = this.ctx;
      ctx.setLineDash([2, 10]);
      ctx.lineDashOffset = -this.time * 40;
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < path.length; i += 2) {
        const y = path[i + 1];
        if (y < top - 50 || y > bottom + 50) { started = false; continue; }
        if (!started) { ctx.moveTo(path[i], y); started = true; } else ctx.lineTo(path[i], y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // One dot design; colour says what it does — cyan pulls, pink pushes. Knowing which lets a
    // smart player lean their timing to SLING (see physics.fire).
    drawDots(state, top, bottom, bx, by) {
      const ctx = this.ctx, t = this.time, p = state.p;
      const cur = DL.Physics.currentDot(state);
      const next = DL.Physics.nextDot(state);
      for (const d of state.dots) {
        if (d.y - 90 - (d.R || 0) > bottom || d.y + 90 + (d.R || 0) < top) continue;
        // a release mark only shows once you are swinging on its orbit (or it is done)
        if (d.type === 'release' && !(state.orbit && state.orbit.rid === d.id) && !d.used && !d.expired) {
          const od = state.dots[d.id - 1];
          if (od.used || od.expired) continue;
        }
        const color = COLORS[d.type];
        const isNext = d === next && state.status === 'running';
        const dead = d.used || d.expired;
        const flash = d.used ? Math.max(0, 1 - (state.t - d.usedAt) * 3) : 0;
        const tt = isNext ? DL.Physics.timeTo(state, d) : 9;
        // (a release can be tapped any time on its orbit; it lights up as the mark comes round)
        const inWin = d === cur && (d.type !== 'release' || Math.abs(tt) <= p.windowTime);
        const near = isNext ? Math.max(0, 1 - Math.max(0, tt) / 0.9) : 0;

        if (isNext) {
          // faint tether: which dot the next tap fires
          ctx.setLineDash([2, 7]);
          ctx.strokeStyle = rgba(color, 0.08 + 0.22 * near);
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(d.x, d.y); ctx.stroke();
          ctx.setLineDash([]);
        }

        this.drawGlow(d.x, d.y, (inWin ? 56 : 34) + flash * 50, color, dead ? 0.12 + flash * 0.8 : inWin ? 0.9 : 0.45);
        this.drawDotBody(d, color, dead, inWin);   // js/art.js

        // Approach ring: closes onto the dot exactly at the ideal moment.
        if (isNext && tt > -p.windowTime && tt < 1.1) {
          const r = 12 + 64 * Math.min(1, Math.max(0, tt) / 0.9);
          const perfectNow = Math.abs(tt) <= p.perfectTime;
          ctx.strokeStyle = perfectNow ? '#ffffff' : rgba(inWin ? '#ffffff' : color, inWin ? 0.95 : 0.55);
          ctx.lineWidth = perfectNow ? 4 : inWin ? 3 : 2;
          ctx.beginPath(); ctx.arc(d.x, d.y, r, 0, Math.PI * 2); ctx.stroke();
          if (inWin) {
            ctx.fillStyle = '#ffffff';
            ctx.font = '800 12px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('TAP', d.x, d.y - r - 6);
          }
        }
      }
    }

    // Live pulse: a beam from the dot and a burst at the ball along the throw.
    drawForces(state, bx, by) {
      const ctx = this.ctx;
      for (const f of state.forces) {
        const d = f.dot, life = f.stepsLeft / f.steps, color = COLORS[d.type];
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 6]);
        ctx.lineDashOffset = (d.type === 'push' ? 1 : -1) * this.time * 160;   // energy flows the way the ball goes
        for (let k = -1; k <= 1; k++) {
          ctx.strokeStyle = rgba(color, 0.75 * life * (k === 0 ? 1 : 0.5));
          const mx = (d.x + bx) / 2 + k * 18, my = (d.y + by) / 2 - k * 18;
          ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.quadraticCurveTo(mx, my, bx, by); ctx.stroke();
        }
        ctx.setLineDash([]);
      }
    }

    drawGhost(ghost, tick) {
      const i = Math.floor(tick / 4) * 2;
      if (i + 1 >= ghost.length) return;
      const ctx = this.ctx;
      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.arc(ghost[i], ghost[i + 1], DL.CONFIG.ballRadius, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }

    // Comet trail: one smooth tapered ribbon (no overlapping blobs), longer and brighter with speed.
    drawTrail(r, speedK) {
      const ctx = this.ctx, t = this.trail, n = t.length;
      if (n < 3) return;
      const k = speedK || 0, left = [], right = [];
      for (let i = 0; i < n; i++) {
        const p = t[i], q = t[Math.min(n - 1, i + 1)], o = t[Math.max(0, i - 1)];
        let dx = q.x - o.x, dy = q.y - o.y;
        const l = Math.hypot(dx, dy) || 1;
        dx /= l; dy /= l;
        const w = r * (0.15 + 0.85 * Math.pow(i / (n - 1), 1.6)) * (1 + 0.35 * k);
        left.push([p.x - dy * w, p.y + dx * w]);
        right.push([p.x + dy * w, p.y - dx * w]);
      }
      const g = ctx.createLinearGradient(t[0].x, t[0].y, t[n - 1].x, t[n - 1].y);
      const c = this.ballHex;
      g.addColorStop(0, rgba(c, 0));
      g.addColorStop(0.6, rgba(c, 0.18 + 0.12 * k));
      g.addColorStop(1, rgba(c, 0.55 + 0.2 * k));
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(left[0][0], left[0][1]);
      for (let i = 1; i < n; i++) ctx.lineTo(left[i][0], left[i][1]);
      for (let i = n - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
      ctx.closePath();
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }

    drawBall(state, x, y) {
      const ctx = this.ctx, b = state.ball, r = b.r;
      ctx.globalCompositeOperation = 'lighter';
      const bc = this.ballHex;
      this.drawGlow(x, y, r * 5, bc, 0.8);
      if (state.charges > 0) {
        // charged: pulsing golden aura + one orbiting spark per charge
        const pulse = 0.75 + 0.25 * Math.sin(this.time * 12);
        this.drawGlow(x, y, r * (6 + state.charges), COLORS.charge, 0.55 * pulse);
        ctx.fillStyle = COLORS.charge;
        for (let k = 0; k < state.charges; k++) {
          const a = this.time * 7 + (k / state.charges) * Math.PI * 2;
          ctx.beginPath(); ctx.arc(x + Math.cos(a) * r * 2, y + Math.sin(a) * r * 2, 2.6, 0, Math.PI * 2); ctx.fill();
        }
        ctx.strokeStyle = `rgba(255,213,74,${0.6 * pulse})`; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, r * 1.6, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.save();
      ctx.translate(x, y);
      const sp = Math.hypot(b.vx, b.vy);
      const st = Math.min(0.25, sp / 1800) + this.squash * 0.35;
      ctx.rotate(Math.atan2(b.vy, b.vx));
      ctx.scale(1 + st, 1 - st * 0.6);
      const g = ctx.createRadialGradient(-r * 0.25, -r * 0.25, 0, 0, 0, r);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.45, mixWhite(bc, 0.7));
      g.addColorStop(0.85, bc);
      g.addColorStop(1, rgba(bc, 0.6));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    drawParticles() {
      const ctx = this.ctx;
      ctx.globalCompositeOperation = 'lighter';
      const cv = this.camV || 0;
      ctx.lineCap = 'round';
      for (const p of this.particles) {
        ctx.globalAlpha = Math.min(1, (p.life / p.max) * 1.5);
        if (p.streak) {
          // drawn as a short streak along its motion as seen by the (following) camera
          const rx = p.vx, ry = p.vy - cv, l = Math.hypot(rx, ry) || 1, len = Math.min(5, l * 0.01);
          ctx.strokeStyle = p.color; ctx.lineWidth = p.size;
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - (rx / l) * len, p.y - (ry / l) * len); ctx.stroke();
        } else {
          ctx.fillStyle = p.color;
          ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
        }
      }
      ctx.lineCap = 'butt';
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    drawRings() {
      const ctx = this.ctx;
      ctx.globalCompositeOperation = 'lighter';
      for (const g of this.rings) {
        const k = 1 - g.life / g.max;
        const r = g.r0 + (g.r1 - g.r0) * (1 - (1 - k) * (1 - k));
        ctx.strokeStyle = rgba(g.color, (1 - k) * 0.9);
        ctx.lineWidth = g.width * (1 - k * 0.6);
        ctx.beginPath(); ctx.arc(g.x, g.y, r, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    // Edge darkening that tightens with fall speed.
    // The orbit you are swinging on: the tether to its dot, and the arc still to go to the release mark.
    drawOrbit(state, bx, by) {
      const o = state.orbit;
      if (!o || state.status !== 'running') return;
      const ctx = this.ctx, rel = state.dots[o.rid];
      const tt = DL.Physics.timeTo(state, rel), p = state.p;
      // the circle you are on, and a lit hub
      ctx.setLineDash([3, 6]); ctx.lineDashOffset = -this.time * 30 * Math.sign(o.w);
      ctx.strokeStyle = rgba(COLORS.orbit, 0.55); ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(o.cx, o.cy, o.R, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      this.drawGlow(o.cx, o.cy, 40, COLORS.orbit, 0.7);
      // tether
      ctx.strokeStyle = rgba(COLORS.orbit, 0.85); ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(o.cx, o.cy); ctx.lineTo(bx, by); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(o.cx, o.cy); ctx.lineTo(bx, by); ctx.stroke();
      // remaining arc to the mark: bright, and white inside the PERFECT window
      const a = Math.atan2(by - o.cy, bx - o.cx), left = Math.max(0, o.S - o.swept), sg = Math.sign(o.w);
      if (left > 0.01) {
        ctx.strokeStyle = Math.abs(tt) <= p.perfectTime ? '#ffffff' : rgba(COLORS.release, 0.8);
        ctx.lineWidth = 3.5; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(o.cx, o.cy, o.R, a, a + sg * left, sg < 0); ctx.stroke();
        ctx.lineCap = 'butt';
      }
    }

    // Cinder wall: a ragged band of fire whose lower edge is the line you must stay below.
    drawCinder(state, top, bottom, t) {
      const cy = DL.Physics.cinderY(state.course, t);
      if (cy === null || cy + 60 < top) return;
      const ctx = this.ctx, W = state.p.worldWidth, x0 = -MARGIN - 20, x1 = W + MARGIN + 20;
      const y0 = Math.min(top - 10, cy - 240);
      const g = ctx.createLinearGradient(0, cy - 240, 0, cy + 50);
      g.addColorStop(0, 'rgba(34,6,4,0.97)');
      g.addColorStop(0.7, 'rgba(150,32,8,0.92)');
      g.addColorStop(0.86, 'rgba(255,110,30,0.75)');
      g.addColorStop(1, 'rgba(255,90,20,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x0, y0, x1 - x0, cy + 50 - y0);
      // licking flame edge (the deadly line is cy; flames reach a little past it)
      const tm = this.time;
      for (const [amp, col, off] of [[9, 'rgba(255,120,40,0.9)', 0], [6, 'rgba(255,214,120,0.95)', -7]]) {
        ctx.beginPath(); ctx.moveTo(x0, cy - 40);
        for (let x = x0; x <= x1; x += 8) {
          const y = cy + off + Math.sin(x * 0.07 + tm * 6) * amp * 0.6 + Math.sin(x * 0.19 - tm * 9) * amp * 0.4;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(x1, cy - 40); ctx.closePath();
        ctx.fillStyle = col; ctx.fill();
      }
      ctx.fillStyle = g; ctx.globalAlpha = 0.6; ctx.fillRect(x0, cy - 60, x1 - x0, 30); ctx.globalAlpha = 1;
      // embers rising off it
      if (this.particles.length < 600) for (let k = 0; k < 2; k++) {
        this.particles.push({ x: Math.random() * W, y: cy + Math.random() * 10, vx: (Math.random() - 0.5) * 40,
          vy: 40 + Math.random() * 120, life: 0.5 + Math.random() * 0.8, max: 1.3, color: Math.random() < 0.3 ? '#ffd27a' : COLORS.cinder, size: 1 + Math.random() * 2 });
      }
    }

    // Screen-edge heat when the cinders are close behind (or just off the top of the view).
    drawCinderWarning(state, by, t) {
      const cy = DL.Physics.cinderY(state.course, t);
      if (cy === null || state.status !== 'running') return;
      const gap = by - cy;
      const k = Math.max(0, Math.min(1, 1 - (gap - 60) / 320));
      if (k <= 0) return;
      const ctx = this.ctx, h = this.cssH * 0.35;
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, `rgba(255,80,20,${0.45 * k})`);
      g.addColorStop(1, 'rgba(255,80,20,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, this.cssW, h);
    }

    drawSpeedVignette(state, k) {
      const ctx = this.ctx, w = this.cssW, h = this.cssH;
      const sp = Math.min(1, Math.max(0, (state.ball.vy - 250) / 300));
      if (sp <= 0.02 && k <= 0.02) return;
      // tunnel vision: edges darken and close in as speed climbs
      const g = ctx.createRadialGradient(w / 2, h * 0.32, Math.min(w, h) * (0.35 - 0.12 * k), w / 2, h * 0.32, Math.max(w, h) * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, `rgba(0,0,10,${0.32 * sp + 0.14 * k})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }

    // Rushing rail lights: short dashes fixed to the side rails, stretched by speed. They sit
    // outside the course, so they sell the velocity without cluttering the play area.
    drawSpeedLines(top, bottom, k, vy) {
      if (k < 0.03) return;
      const ctx = this.ctx, W = DL.CONFIG.worldWidth;
      const len = 10 + Math.max(0, vy) * 0.12 * k;
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = `rgba(170,205,255,${0.4 * k})`;
      ctx.beginPath();
      for (let gy = Math.floor(top / 90) * 90; gy < bottom; gy += 90) {
        for (const x of [-5, W + 5]) { ctx.moveTo(x, gy); ctx.lineTo(x, gy + len); }
      }
      ctx.stroke();
      ctx.lineCap = 'butt';
      ctx.globalCompositeOperation = 'source-over';
    }

    /*
     * Cutting the air: thin streamlines meet the ball head-on, split around its nose and peel
     * away behind it, with dashes racing along them at the ball's speed (the air rushing past).
     * A soft compression glow sits on the nose — no hard shield. Line count, reach, flow speed and
     * brightness all scale with velocity; near top speed the nose heats up.
     */
    drawForceField(state, x, y) {
      const b = state.ball, sp = Math.hypot(b.vx, b.vy);
      const I = Math.min(1, Math.max(0, (sp - 260) / 560));   // 0 at a gentle fall … 1 at ~820
      if (I <= 0.01) return;
      const ctx = this.ctx, r = b.r, t = this.time;
      const heat = Math.max(0, (I - 0.55) / 0.45);
      const fc = mixWhite(this.ballHex, 0.45 - 0.2 * heat).match(/\d+/g).join(',');   // air glows in the ball's colour
      const tint = (al) => `rgba(${fc},${al})`;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.atan2(b.vy, b.vx));       // +x = direction of travel, air flows toward −x
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';

      // bow shock: a thin parabola hugging the nose; sharper (swept back harder) the faster you go
      const s0 = r * (1.9 + 0.6 * I) + Math.sin(t * 47) * r * 0.04;
      const rc = r * (1.5 - 0.85 * I);
      const W = r * (1.9 + 1.3 * I);
      const shockX = (yy) => s0 - (yy * yy) / (2 * rc);
      // nose compression: small and tight, not a halo
      const ng = ctx.createRadialGradient(s0 - r * 0.25, 0, 0, s0 - r * 0.25, 0, r * 0.9);
      ng.addColorStop(0, tint(0.32 * I));
      ng.addColorStop(1, tint(0));
      ctx.fillStyle = ng;
      ctx.beginPath(); ctx.arc(s0 - r * 0.25, 0, r * 0.9, 0, Math.PI * 2); ctx.fill();
      // the shock line, brightest at the apex and dissolving toward its wings (two shells)
      ctx.lineCap = 'butt';                     // segments overlap at round caps → beads under 'lighter'
      for (const [off, al, lw] of [[0, 0.9, 1.4], [r * 0.55, 0.35, 0.8]]) {
        const N = 12;
        for (let i = 0; i < N; i++) {
          const y0 = -W + (2 * W * i) / N, y1 = -W + (2 * W * (i + 1)) / N, ym = Math.abs((y0 + y1) / 2) / W;
          ctx.strokeStyle = tint(al * I * Math.pow(1 - ym, 1.6));
          ctx.lineWidth = lw;
          ctx.beginPath();
          ctx.moveTo(shockX(y0 * (1 + off / r * 0.25)) + off, y0 * (1 + off / r * 0.25));
          ctx.lineTo(shockX(y1 * (1 + off / r * 0.25)) + off, y1 * (1 + off / r * 0.25));
          ctx.stroke();
        }
      }

      ctx.lineCap = 'round';
      // air sheets peeling off the shock and streaming back past the ball along a narrowing cone
      const slope = 0.42 - 0.22 * I;           // half-angle of the wake cone
      const flow = t * sp * 0.6;
      const lanes = I > 0.5 ? [0.3, 0.55, 0.8, 1.0] : [0.4, 0.75, 1.0];
      for (const side of [-1, 1]) {
        lanes.forEach((f, li) => {
          const y0 = f * W * 0.95, x0 = shockX(y0);
          const flick = 0.75 + 0.25 * Math.sin(t * (9 + li * 3.7) + li * 2.1 + (side > 0 ? 1.3 : 0));
          const Lk = r * (2.5 + 11 * I) * (0.6 + 0.4 * f) * flick;
          const x1 = x0 - Lk, y1 = y0 + slope * Lk;
          const g = ctx.createLinearGradient(x0, 0, x1, 0);
          g.addColorStop(0, tint(0.55 * I));
          g.addColorStop(1, tint(0));
          ctx.strokeStyle = g;
          ctx.lineWidth = Math.max(0.5, 1 - li * 0.15);
          ctx.setLineDash([r * (1.5 + 3 * I), r * (0.5 + 0.3 * li)]);
          ctx.lineDashOffset = -(flow + li * 11 + (side > 0 ? 5 : 0));
          ctx.beginPath();
          // leave the shock along its own tangent, then straighten onto the cone
          ctx.moveTo(x0, side * y0);
          ctx.quadraticCurveTo(x0 - Lk * 0.3, side * (y0 + Math.min(1, rc / y0) * Lk * 0.3 * 0.7), x1, side * y1);
          ctx.stroke();
        });
      }
      ctx.setLineDash([]);
      ctx.lineCap = 'butt';
      ctx.restore();
    }

    // Ball motion blur: a short tapered smear behind the ball along its velocity.
    drawBallBlur(state, x, y, k) {
      const b = state.ball, sp = Math.hypot(b.vx, b.vy);
      if (sp < 200) return;
      const ctx = this.ctx, len = sp * (0.03 + 0.05 * k), ang = Math.atan2(b.vy, b.vx);
      ctx.save();
      ctx.translate(x, y); ctx.rotate(ang);
      const g = ctx.createLinearGradient(-len, 0, 0, 0);
      const c = state.charges > 0 ? COLORS.charge : this.ballHex;
      g.addColorStop(0, rgba(c, 0));
      g.addColorStop(1, rgba(c, 0.35 + 0.25 * k));
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, -b.r); ctx.quadraticCurveTo(-len * 0.5, -b.r * 0.7, -len, 0);
      ctx.quadraticCurveTo(-len * 0.5, b.r * 0.7, 0, b.r); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }

  DL.Renderer = Renderer;
  DL.RenderUtil = { rgba, mixWhite };   // js/art.js draws the course art with these
})(globalThis.DL = globalThis.DL || {});
