/*
 * DOTLINE — Canvas 2D renderer.
 * Reads simulation state, never writes it. Owns only cosmetic state:
 * camera, trail, particles, shockwaves, labels, screen shake & flashes.
 */
(function (DL) {
  'use strict';

  const COLORS = {
    pull: '#38e8ff',
    push: '#ff4f8b',
    ball: '#8ff8ff',
    wall: '#6f86ff',
    spike: '#ff5a7a',
    saw: '#ffb23d',
    spin: '#c77dff',
    slide: '#ffe45c',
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
          this.label(b.x, b.y - 28, perfect ? 'PERFECT' : `${ev.grade.toUpperCase()} ${ms}ms`, perfect ? '#ffffff' : color, perfect ? 1.2 : 0.9);
          // the hit: camera knocked along the slam, a flash and a fat shockwave
          this.kick.x += ux * 14; this.kick.y += uy * 14;
          this.shake = Math.max(this.shake, perfect ? 9 : 6);
          this.flash = { a: perfect ? 0.22 : 0.14, color };
          this.ring(b.x, b.y, b.r, b.r + 110, 0.35, color, 8);
          this.squash = 1;
          break;
        }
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
        p.vx *= Math.exp(-3 * dt); p.vy *= Math.exp(-3 * dt);
        p.vy += 80 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
      }
      for (const arr of [this.rings, this.labels]) {
        for (let i = arr.length - 1; i >= 0; i--) { arr[i].life -= dt; if (arr[i].life <= 0) arr.splice(i, 1); }
      }
      this.shake *= Math.exp(-9 * dt);
      this.kick.x *= Math.exp(-10 * dt); this.kick.y *= Math.exp(-10 * dt);
      this.squash *= Math.exp(-7 * dt);
      if (state && state.status === 'running') this.checkBrush(state);
      this.flash.a *= Math.exp(-5 * dt);
      if (state) {
        const b = state.ball;
        const by = b.py + (b.y - b.py) * (alpha == null ? 1 : alpha);
        // near-hard follow: at this speed any camera lag hides what's coming
        const target = by - this.viewH * BALL_SCREEN_Y;
        this.camY = this.camY === null ? target : this.camY + (target - this.camY) * (1 - Math.exp(-25 * dt));
      }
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
      const bg = ctx.createLinearGradient(0, 0, 0, this.cssH);
      bg.addColorStop(0, '#0a0b22');
      bg.addColorStop(1, '#05060f');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, this.cssW, this.cssH);
      if (!state) return;

      const b = state.ball;
      const bx = b.px + (b.x - b.px) * alpha;
      const by = b.py + (b.y - b.py) * alpha;
      if (this.camY === null) this.camY = by - this.viewH * BALL_SCREEN_Y;
      if (state.status === 'running') this.pushTrail(bx, by);

      const shx = (Math.random() - 0.5) * this.shake - this.kick.x, shy = (Math.random() - 0.5) * this.shake - this.kick.y;
      ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (this.ox + shx), dpr * (-this.camY * s + shy));

      const top = this.camY - 40, bottom = this.camY + this.viewH + 40;
      this.drawBackdrop(top, bottom);
      if (opts.showPath && state.course.path) this.drawPath(state.course.path, top, bottom);
      this.drawFinish(state, top, bottom);
      this.drawObstacles(state, top, bottom, state.t + alpha * state.p.fixedDt);
      this.drawDots(state, top, bottom, bx, by);
      this.drawForces(state, bx, by);
      if (opts.ghost) this.drawGhost(opts.ghost, state.tick);
      this.drawTrail(b.r);
      if (state.status !== 'crashed' && state.status !== 'lost') this.drawBall(state, bx, by);
      this.drawParticles();
      this.drawRings();

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawLabels();
      this.drawSpeedVignette(state);
      if (this.flash.a > 0.01) {
        ctx.globalAlpha = this.flash.a;
        ctx.fillStyle = this.flash.color;
        ctx.fillRect(0, 0, this.cssW, this.cssH);
        ctx.globalAlpha = 1;
      }
    }

    drawBackdrop(top, bottom) {
      const ctx = this.ctx, W = DL.CONFIG.worldWidth;
      // parallax star dust, streaked vertically — sells the speed of the fall
      for (const [par, step, alpha, size] of [[0.35, 70, 0.22, 1.4], [0.7, 110, 0.3, 2]]) {
        ctx.fillStyle = `rgba(140,160,255,${alpha})`;
        const pTop = top * par;
        for (let gy = Math.floor(pTop / step) * step; gy < pTop + (bottom - top) * par + step; gy += step) {
          for (let k = 0; k < 3; k++) {
            const h = Math.sin(gy * 12.9898 + k * 78.233 + par * 10) * 43758.5453;
            const fx = (h - Math.floor(h)) * (W + 200) - 100;
            const wy = top + (gy + k * 23 - pTop) / par;
            ctx.fillRect(fx, wy, size, size * (1 + par * 3));
          }
        }
      }
      ctx.lineWidth = 1 / this.scale;
      ctx.beginPath();
      for (let gy = Math.floor(top / 60) * 60; gy < bottom; gy += 60) { ctx.moveTo(-100, gy); ctx.lineTo(W + 100, gy); }
      ctx.strokeStyle = 'rgba(120,140,255,0.05)';
      ctx.stroke();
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

    drawFinish(state, top, bottom) {
      const fy = state.course.finishY, W = DL.CONFIG.worldWidth;
      if (fy > bottom || fy + 60 < top) return;
      const ctx = this.ctx, sq = 10;
      for (let i = -4; i < W / sq + 4; i++) {
        for (let j = 0; j < 2; j++) {
          ctx.fillStyle = (i + j) % 2 ? rgba(COLORS.finish, 0.8) : 'rgba(10,30,24,0.7)';
          ctx.fillRect(i * sq, fy + j * sq, sq, sq);
        }
      }
      ctx.fillStyle = rgba(COLORS.finish, 0.95);
      ctx.font = '800 18px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('FINISH', W / 2, fy - 14);
    }

    // Side rails + the obstacle course.
    drawObstacles(state, top, bottom, t) {
      const ctx = this.ctx, W = DL.CONFIG.worldWidth;
      // side rails: lethal, hazard-striped strips just outside the course
      for (const x of [-10, W]) {
        ctx.fillStyle = '#121638';
        ctx.fillRect(x, top, 10, bottom - top);
        ctx.save();
        ctx.beginPath(); ctx.rect(x, top, 10, bottom - top); ctx.clip();
        ctx.strokeStyle = rgba(COLORS.spike, 0.35); ctx.lineWidth = 4;
        ctx.beginPath();
        for (let y = Math.floor(top / 18) * 18 - 20; y < bottom; y += 18) { ctx.moveTo(x, y); ctx.lineTo(x + 10, y + 10); }
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = '#c4d0ff';
        ctx.fillRect(x === W ? W : -1.5, top, 1.5, bottom - top);
      }
      const obs = state.obstacles || state.course.obstacles;
      if (!obs) return;
      for (const o of obs) {
        if (o.b[3] < top || o.b[1] > bottom) continue;
        switch (o.k) {
          case 'block': this.drawBlock(o.x, o.y, o.w, o.h, o.tip, COLORS.wall); break;
          case 'slide': this.drawSlide(o, t); break;
          case 'saw': this.drawSaw(o, t); break;
          case 'spin': this.drawSpin(o, t); break;
        }
      }
    }

    drawBlock(x, y, w, h, tip, color) {
      const ctx = this.ctx, sp = Math.min(9, w * 0.35);
      // body (minus the spike strip at the tip)
      const bx = tip === 'l' ? x + sp : x, bw = w - (tip ? sp : 0);
      const grd = ctx.createLinearGradient(0, y, 0, y + h);
      grd.addColorStop(0, '#2a3478'); grd.addColorStop(1, '#141a48');
      ctx.fillStyle = grd;
      ctx.fillRect(bx, y, bw, h);
      ctx.save();
      ctx.beginPath(); ctx.rect(bx, y, bw, h); ctx.clip();
      ctx.strokeStyle = rgba(color, 0.14); ctx.lineWidth = 4;
      ctx.beginPath();
      for (let xx = Math.floor(bx / 14) * 14 - h; xx < bx + bw; xx += 14) { ctx.moveTo(xx, y + h); ctx.lineTo(xx + h, y); }
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = rgba(color, 0.9); ctx.lineWidth = 1.6;
      ctx.strokeRect(bx, y, bw, h);
      if (!tip) return;
      // spikes
      const n = Math.max(2, Math.round(h / 7)), sh = h / n;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const y0 = y + i * sh;
        if (tip === 'r') { ctx.moveTo(x + bw, y0); ctx.lineTo(x + w, y0 + sh / 2); ctx.lineTo(x + bw, y0 + sh); }
        else { ctx.moveTo(x + sp, y0); ctx.lineTo(x, y0 + sh / 2); ctx.lineTo(x + sp, y0 + sh); }
      }
      ctx.fillStyle = COLORS.spike;
      ctx.fill();
      this.drawGlow(tip === 'r' ? x + w : x, y + h / 2, h * 1.3, COLORS.spike, 0.35);
    }

    drawSlide(o, t) {
      const ctx = this.ctx, x = DL.Physics.slideX(o, t);
      // track
      ctx.strokeStyle = rgba(COLORS.slide, 0.25); ctx.lineWidth = 2;
      ctx.setLineDash([4, 5]);
      ctx.beginPath(); ctx.moveTo(o.x0, o.y + o.h / 2); ctx.lineTo(o.x1 + o.w, o.y + o.h / 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#3a3216';
      ctx.fillRect(x, o.y, o.w, o.h);
      ctx.save();
      ctx.beginPath(); ctx.rect(x, o.y, o.w, o.h); ctx.clip();
      ctx.fillStyle = rgba(COLORS.slide, 0.85);
      for (let xx = x - o.h; xx < x + o.w; xx += 12) {
        ctx.beginPath(); ctx.moveTo(xx, o.y + o.h); ctx.lineTo(xx + o.h, o.y); ctx.lineTo(xx + o.h + 6, o.y); ctx.lineTo(xx + 6, o.y + o.h); ctx.fill();
      }
      ctx.restore();
      ctx.strokeStyle = COLORS.slide; ctx.lineWidth = 1.6;
      ctx.strokeRect(x, o.y, o.w, o.h);
      this.drawGlow(x + o.w / 2, o.y + o.h / 2, o.w, COLORS.slide, 0.18);
    }

    drawSaw(o, t) {
      const ctx = this.ctx, teeth = Math.max(8, Math.round(o.rad / 2.2));
      this.drawGlow(o.x, o.y, o.rad * 2.2, COLORS.saw, 0.3);
      ctx.save();
      ctx.translate(o.x, o.y);
      ctx.rotate(t * 9);
      ctx.beginPath();
      for (let i = 0; i < teeth; i++) {
        const a0 = (i / teeth) * Math.PI * 2, a1 = ((i + 0.6) / teeth) * Math.PI * 2;
        ctx.lineTo(Math.cos(a0) * o.rad * 0.78, Math.sin(a0) * o.rad * 0.78);
        ctx.lineTo(Math.cos(a1) * o.rad, Math.sin(a1) * o.rad);
      }
      ctx.closePath();
      ctx.fillStyle = '#4a3410';
      ctx.fill();
      ctx.strokeStyle = COLORS.saw; ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, o.rad * 0.5, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(COLORS.saw, 0.5); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, o.rad * 0.16, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.saw; ctx.fill();
      ctx.restore();
    }

    drawSpin(o, t) {
      const ctx = this.ctx, a = DL.Physics.spinAngle(o, t);
      const ux = Math.cos(a) * o.len, uy = Math.sin(a) * o.len;
      // faint sweep circle so the danger zone reads at a glance
      ctx.beginPath(); ctx.arc(o.x, o.y, o.len + o.th / 2, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(COLORS.spin, 0.12); ctx.lineWidth = 1; ctx.stroke();
      ctx.lineCap = 'round';
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = rgba(COLORS.spin, 0.3); ctx.lineWidth = o.th + 8;
      ctx.beginPath(); ctx.moveTo(o.x - ux, o.y - uy); ctx.lineTo(o.x + ux, o.y + uy); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = '#3b2160'; ctx.lineWidth = o.th;
      ctx.stroke();
      ctx.strokeStyle = COLORS.spin; ctx.lineWidth = 2;
      ctx.stroke();
      ctx.lineCap = 'butt';
      ctx.beginPath(); ctx.arc(o.x, o.y, o.th * 0.75, 0, Math.PI * 2);
      ctx.fillStyle = '#e9d4ff'; ctx.fill();
    }

    drawDots(state, top, bottom, bx, by) {
      const ctx = this.ctx, t = this.time, p = state.p;
      const cur = DL.Physics.currentDot(state);
      const next = DL.Physics.nextDot(state);
      for (const d of state.dots) {
        if (d.y - 90 > bottom || d.y + 90 < top) continue;
        const color = COLORS[d.type];
        const isNext = d === next && state.status === 'running';
        const inWin = d === cur;
        const dead = d.used || d.expired;
        const flash = d.used ? Math.max(0, 1 - (state.t - d.usedAt) * 3) : 0;

        // preview of the pulse: a tether from the ball plus an arrow showing which way it would shove
        if (isNext) {
          const tt = DL.Physics.timeTo(state, d);
          const near = Math.max(0, 1 - Math.max(0, tt) / 0.9);
          ctx.setLineDash([3, 6]);
          ctx.lineDashOffset = (d.type === 'pull' ? 1 : -1) * t * 60;
          ctx.strokeStyle = rgba(color, 0.12 + 0.4 * near);
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(d.x, d.y); ctx.stroke();
          ctx.setLineDash([]);
          let ux = d.x - bx, uy = d.y - by;
          const len = Math.hypot(ux, uy) || 1;
          ux /= len; uy /= len;
          if (d.type === 'push') { ux = -ux; uy = -uy; }
          const ax = bx + ux * 22, ay = by + uy * 22;
          ctx.strokeStyle = rgba(color, 0.25 + 0.6 * near);
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(ax - ux * 8 - uy * 6, ay - uy * 8 + ux * 6); ctx.lineTo(ax, ay); ctx.lineTo(ax - ux * 8 + uy * 6, ay - uy * 8 - ux * 6);
          ctx.stroke();
        }

        this.drawGlow(d.x, d.y, (inWin ? 60 : 38) + flash * 50, color, dead ? 0.15 + flash * 0.8 : inWin ? 0.95 : 0.55);
        ctx.save();
        ctx.translate(d.x, d.y);
        ctx.globalAlpha = dead ? 0.25 : 1;
        ctx.lineWidth = 2;
        for (let k = 0; k < 3; k++) {
          const ph = (t * (inWin ? 2 : 0.9) + k / 3) % 1;
          const r = d.type === 'pull' ? 7 + 28 * (1 - ph) : 7 + 28 * ph;
          const al = d.type === 'pull' ? ph : 1 - ph;
          ctx.strokeStyle = rgba(color, al * 0.85);
          ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill();
        // glyph: + pulls, − pushes
        ctx.strokeStyle = '#061018';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(-5, 0); ctx.lineTo(5, 0);
        if (d.type === 'pull') { ctx.moveTo(0, -5); ctx.lineTo(0, 5); }
        ctx.stroke();
        if (d.expired) {
          ctx.strokeStyle = 'rgba(160,165,200,0.8)';
          ctx.beginPath(); ctx.moveTo(-9, -9); ctx.lineTo(9, 9); ctx.moveTo(9, -9); ctx.lineTo(-9, 9); ctx.stroke();
        }
        ctx.restore();

        // Approach ring: closes onto the dot exactly at the ideal moment.
        if (isNext) {
          const tt = DL.Physics.timeTo(state, d);
          if (tt > -p.windowTime && tt < 1.1) {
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
    }

    drawForces(state, bx, by) {
      const ctx = this.ctx;
      for (const f of state.forces) {
        const d = f.dot, life = f.stepsLeft / f.steps, color = COLORS[d.type];
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 6]);
        ctx.lineDashOffset = (d.type === 'push' ? 1 : -1) * this.time * 160;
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

    drawTrail(r) {
      const ctx = this.ctx, t = this.trail;
      if (t.length < 2) return;
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (let i = 1; i < t.length; i++) {
        const k = i / t.length;
        ctx.strokeStyle = rgba(COLORS.ball, 0.5 * k * k);
        ctx.lineWidth = r * 1.6 * k;
        ctx.beginPath(); ctx.moveTo(t[i - 1].x, t[i - 1].y); ctx.lineTo(t[i].x, t[i].y); ctx.stroke();
      }
      ctx.lineCap = 'butt';
      ctx.globalCompositeOperation = 'source-over';
    }

    drawBall(state, x, y) {
      const ctx = this.ctx, b = state.ball, r = b.r;
      ctx.globalCompositeOperation = 'lighter';
      this.drawGlow(x, y, r * 5, COLORS.ball, 0.8);
      ctx.globalCompositeOperation = 'source-over';
      ctx.save();
      ctx.translate(x, y);
      const sp = Math.hypot(b.vx, b.vy);
      const st = Math.min(0.25, sp / 1800) + this.squash * 0.35;
      ctx.rotate(Math.atan2(b.vy, b.vx));
      ctx.scale(1 + st, 1 - st * 0.6);
      const g = ctx.createRadialGradient(-r * 0.25, -r * 0.25, 0, 0, 0, r);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.45, '#d8feff');
      g.addColorStop(0.85, COLORS.ball);
      g.addColorStop(1, 'rgba(143,248,255,0.6)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    drawParticles() {
      const ctx = this.ctx;
      ctx.globalCompositeOperation = 'lighter';
      for (const p of this.particles) {
        ctx.globalAlpha = Math.min(1, (p.life / p.max) * 1.5);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }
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

    drawLabels() {
      const ctx = this.ctx;
      ctx.textAlign = 'center';
      for (const l of this.labels) {
        const k = 1 - l.life / l.max;
        const [sx, sy] = this.toScreen(l.x, l.y);
        ctx.globalAlpha = Math.min(1, (1 - k) * 2);
        ctx.fillStyle = l.color;
        ctx.font = `800 ${Math.round(13 * l.size * (1 + 0.15 * (1 - k)))}px system-ui, sans-serif`;
        ctx.fillText(l.text, sx, sy - k * 26);
      }
      ctx.globalAlpha = 1;
    }

    // Edge darkening that tightens with fall speed.
    drawSpeedVignette(state) {
      const ctx = this.ctx, w = this.cssW, h = this.cssH;
      const sp = Math.min(1, Math.max(0, (state.ball.vy - 250) / 300));
      if (sp <= 0.02) return;
      const g = ctx.createRadialGradient(w / 2, h * 0.4, Math.min(w, h) * 0.35, w / 2, h * 0.4, Math.max(w, h) * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, `rgba(0,0,10,${0.45 * sp})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
  }

  DL.Renderer = Renderer;
})(globalThis.DL = globalThis.DL || {});
