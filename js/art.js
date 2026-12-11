/*
 * DOTLINE — art: the "Lantern Deep" look.
 * Painted-cutout style: dark silhouettes with ink outlines and soft pale rim light, layered
 * parallax cavern behind the course, glowing hazards, lanterns and drifting spores. Everything is
 * drawn procedurally (no images). Hazard shapes always stay inside their hitboxes, so what you see
 * is exactly what can hit you.
 *
 * Loaded after render.js; installs these drawing methods on DL.Renderer.
 */
(function (DL) {
  'use strict';
  const R = DL.Renderer.prototype;
  const { COLORS } = DL;
  const { rgba, mixWhite } = DL.RenderUtil;

  const INK = '#04060b';
  const RIM = 'rgba(176,198,236,0.42)';
  const SERIF = "'Palatino Linotype', 'Book Antiqua', Palatino, Georgia, serif";
  DL.ART = { INK, SERIF };

  // deterministic hash → [0, 1)
  function hash(a, b, c) {
    let h = Math.imul((a * 73856093) ^ (b * 19349663) ^ ((c || 0) * 83492791), 0x5bd1e995);
    h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
  }
  function rng(seed) {
    let a = seed | 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // smooth noise that tiles every H units: a few sines at whole-number frequencies
  function tiledNoise(rnd, H, amps) {
    const terms = amps.map((a, i) => ({ a, f: (i + 1) * 2 + Math.floor(rnd() * 3), p: rnd() * Math.PI * 2 }));
    return (y) => terms.reduce((s, t) => s + t.a * Math.sin((y / H) * Math.PI * 2 * t.f + t.p), 0);
  }

  /* ---------------- background: baked parallax layers ---------------- */

  const LAYER_H = 1400;   // world units before a layer repeats

  function buildLayer(rend, kind, seed) {
    const W = DL.CONFIG.worldWidth;
    const XL = -rend.ox / rend.scale - 20, XR = (rend.cssW - rend.ox) / rend.scale + 20;
    const s = rend.scale;                     // bake at 1 css px per screen px (soft is fine back here)
    const cv = document.createElement('canvas');
    cv.width = Math.ceil((XR - XL) * s); cv.height = Math.ceil(LAYER_H * s);
    const g = cv.getContext('2d');
    g.scale(s, s); g.translate(-XL, 0);
    const rnd = rng(seed);
    const H = LAYER_H;
    // draw f(yOffset) three times so shapes crossing the seam wrap cleanly
    const wrap = (f) => { for (const o of [-H, 0, H]) { g.save(); g.translate(0, o); f(); g.restore(); } };

    if (kind === 'far') {
      // soft fog banks
      for (let i = 0; i < 7; i++) {
        const fx = XL + rnd() * (XR - XL), fy = rnd() * H, fr = 120 + rnd() * 220;
        wrap(() => {
          const fg = g.createRadialGradient(fx, fy, 0, fx, fy, fr);
          fg.addColorStop(0, 'rgba(60,92,140,0.16)'); fg.addColorStop(1, 'rgba(60,92,140,0)');
          g.fillStyle = fg; g.fillRect(fx - fr, fy - fr, fr * 2, fr * 2);
        });
      }
      // distant cavern walls, both sides, reaching well into the shaft
      for (const side of [-1, 1]) {
        const n = tiledNoise(rnd, H, [38, 16, 7]);
        const base = side < 0 ? 40 : W - 40;
        const edge = (y) => base - side * (30 + n(y));
        wrap(() => {
          g.beginPath();
          g.moveTo(side < 0 ? XL : XR, -10);
          for (let y = -10; y <= H + 10; y += 10) g.lineTo(edge(y), y);
          g.lineTo(side < 0 ? XL : XR, H + 10);
          g.closePath();
          g.fillStyle = '#101a2c'; g.fill();
          g.strokeStyle = 'rgba(70,100,150,0.35)'; g.lineWidth = 1.5;
          g.beginPath();
          for (let y = -10; y <= H + 10; y += 10) (y === -10 ? g.moveTo : g.lineTo).call(g, edge(y), y);
          g.stroke();
        });
        // stalactite clusters hanging off the wall
        for (let i = 0; i < 9; i++) {
          const y = rnd() * H, x0 = edge(y);
          const len = 30 + rnd() * 70, w = 10 + rnd() * 14;
          wrap(() => {
            g.beginPath();
            g.moveTo(x0 + side * 4, y); g.lineTo(x0 - side * w, y + 4);
            g.quadraticCurveTo(x0 - side * w * 0.5, y + len * 0.6, x0 - side * w * 0.2, y + len);
            g.quadraticCurveTo(x0 + side * 2, y + len * 0.4, x0 + side * 4, y);
            g.fillStyle = '#101a2c'; g.fill();
          });
        }
        // glowing fungus clinging to the wall edge
        for (let i = 0; i < 6; i++) {
          const y = rnd() * H, x0 = edge(y) - side * 2;
          wrap(() => {
            const gl = g.createRadialGradient(x0, y, 0, x0, y, 26);
            gl.addColorStop(0, 'rgba(90,240,205,0.35)'); gl.addColorStop(1, 'rgba(90,240,205,0)');
            g.fillStyle = gl; g.fillRect(x0 - 26, y - 26, 52, 52);
            g.fillStyle = 'rgba(150,255,225,0.75)';
            for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(x0 - side * k * 3, y - 4 + k * 3, 1.6 - k * 0.2, 0, 7); g.fill(); }
          });
        }
      }
      // far lanterns hanging on long chains in the depths
      for (let i = 0; i < 4; i++) {
        const lx = 60 + rnd() * (W - 120), ly = rnd() * H, chain = 60 + rnd() * 90;
        wrap(() => {
          g.strokeStyle = 'rgba(60,80,110,0.5)'; g.lineWidth = 1;
          g.beginPath(); g.moveTo(lx, ly - chain); g.lineTo(lx, ly - 5); g.stroke();
          const gl = g.createRadialGradient(lx, ly, 0, lx, ly, 40);
          gl.addColorStop(0, 'rgba(255,196,120,0.4)'); gl.addColorStop(1, 'rgba(255,196,120,0)');
          g.fillStyle = gl; g.fillRect(lx - 40, ly - 40, 80, 80);
          g.fillStyle = 'rgba(255,214,150,0.8)';
          g.beginPath(); g.ellipse(lx, ly, 2.6, 3.6, 0, 0, 7); g.fill();
        });
      }
    } else {
      // mid layer: closer, darker rock buttresses and hanging roots, rim-lit
      for (const side of [-1, 1]) {
        const n = tiledNoise(rnd, H, [26, 12, 5]);
        const base = side < 0 ? 8 : W - 8;
        const edge = (y) => base - side * (14 + n(y) + 22 * Math.max(0, Math.sin((y / H) * Math.PI * 6 + side)));
        wrap(() => {
          g.beginPath();
          g.moveTo(side < 0 ? XL : XR, -10);
          for (let y = -10; y <= H + 10; y += 8) g.lineTo(edge(y), y);
          g.lineTo(side < 0 ? XL : XR, H + 10);
          g.closePath();
          g.fillStyle = '#080d18'; g.fill();
          g.strokeStyle = 'rgba(120,150,205,0.28)'; g.lineWidth = 1.2;
          g.beginPath();
          for (let y = -10; y <= H + 10; y += 8) (y === -10 ? g.moveTo : g.lineTo).call(g, edge(y) - side * 0.6, y);
          g.stroke();
        });
        // dangling roots
        for (let i = 0; i < 7; i++) {
          const y = rnd() * H, x0 = edge(y);
          const len = 50 + rnd() * 110, sway = (rnd() - 0.5) * 30;
          wrap(() => {
            g.strokeStyle = '#080d18'; g.lineWidth = 3; g.lineCap = 'round';
            g.beginPath(); g.moveTo(x0, y);
            g.bezierCurveTo(x0 - side * 18, y + len * 0.3, x0 - side * 10 + sway, y + len * 0.7, x0 - side * 6 + sway, y + len);
            g.stroke();
            g.lineWidth = 1.5;
            g.beginPath(); g.moveTo(x0 - side * 9, y + len * 0.35);
            g.quadraticCurveTo(x0 - side * 22, y + len * 0.45, x0 - side * 20 + sway * 0.5, y + len * 0.62);
            g.stroke();
          });
        }
      }
    }
    return { cv, XL, XR };
  }

  R.drawBackdrop = function (top, bottom) {
    const ctx = this.ctx;
    const key = `${this.cssW}x${this.cssH}@${this.scale.toFixed(3)}`;
    if (!this.layers || this.layers.key !== key) {
      this.layers = { key, far: buildLayer(this, 'far', 11), mid: buildLayer(this, 'mid', 29) };
    }
    for (const [L, par, alpha] of [[this.layers.far, 0.3, 1], [this.layers.mid, 0.6, 1]]) {
      const off = ((top * par) % LAYER_H + LAYER_H) % LAYER_H;
      ctx.globalAlpha = alpha;
      for (let y = top - off; y < bottom; y += LAYER_H) ctx.drawImage(L.cv, L.XL, y, L.XR - L.XL, LAYER_H);
    }
    ctx.globalAlpha = 1;
    // drifting spores: slow, soft, rising — depth without streaks
    const W = DL.CONFIG.worldWidth, viewH = bottom - top, t = this.time;
    for (let i = 0; i < 46; i++) {
      const par = 0.4 + hash(i, 1) * 0.5;
      const span = viewH + 60;
      const y = top - 30 + ((((hash(i, 2) * 2000 - top * par - t * (8 + hash(i, 3) * 14)) % span) + span) % span);
      const x = -20 + hash(i, 4) * (W + 40) + Math.sin(t * 0.6 + i) * 8;
      const a = 0.15 + 0.35 * hash(i, 5) * (0.6 + 0.4 * Math.sin(t * 1.3 + i * 2));
      ctx.fillStyle = i % 5 === 0 ? `rgba(255,210,150,${a})` : `rgba(160,220,255,${a})`;
      ctx.beginPath(); ctx.arc(x, y, 0.8 + par * 1.2, 0, Math.PI * 2); ctx.fill();
    }
  };

  /* ---------------- course walls (the lethal side rails) ---------------- */

  R.drawWalls = function (top, bottom) {
    const ctx = this.ctx, W = DL.CONFIG.worldWidth;
    const XL = -this.ox / this.scale - 4, XR = (this.cssW - this.ox) / this.scale + 4;
    for (const side of [-1, 1]) {
      const x0 = side < 0 ? 0 : W, out = side < 0 ? XL : XR;
      const y0 = Math.floor(top / 8) * 8 - 8;
      const edge = (y) => x0 + side * (1.5 + 2.5 * hash(Math.round(y / 8), side + 5));   // never inside the course
      ctx.beginPath();
      ctx.moveTo(out, y0);
      for (let y = y0; y <= bottom + 8; y += 8) ctx.lineTo(edge(y), y);
      ctx.lineTo(out, bottom + 8);
      ctx.closePath();
      ctx.fillStyle = '#060912'; ctx.fill();
      // rim light on the inner face
      ctx.beginPath();
      for (let y = y0; y <= bottom + 8; y += 8) (y === y0 ? ctx.moveTo : ctx.lineTo).call(ctx, edge(y), y);
      ctx.strokeStyle = 'rgba(150,175,225,0.55)'; ctx.lineWidth = 1.4; ctx.stroke();
      // small thorns along the face (inside the lethal strip)
      ctx.fillStyle = rgba(COLORS.spike, 0.85);
      ctx.beginPath();
      for (let y = Math.floor(top / 22) * 22; y < bottom; y += 22) {
        const h = hash(Math.round(y / 22), side + 9);
        if (h < 0.35) continue;
        const e = edge(y);
        ctx.moveTo(e, y - 3); ctx.lineTo(x0 - side * 0.5 + side * 0.01, y + 0.5); ctx.lineTo(e, y + 3);
      }
      ctx.fill();
    }
  };

  /* ---------------- obstacles: cached cutout shapes ---------------- */

  // Jagged outline that stays INSIDE the rect (x, y, w, h): `j` = max inward bite.
  function jaggedRect(x, y, w, h, j, rnd, skip) {
    const pts = [];
    const edge = (ax, ay, bx, by, nx, ny, side) => {
      const len = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.round(len / 7));
      for (let i = 0; i < n; i++) {
        const u = i / n, bite = skip === side ? 0 : rnd() * j;
        pts.push([ax + (bx - ax) * u + nx * bite, ay + (by - ay) * u + ny * bite]);
      }
    };
    edge(x, y, x + w, y, 0, 1, 't');
    edge(x + w, y, x + w, y + h, -1, 0, 'r');
    edge(x + w, y + h, x, y + h, 0, -1, 'b');
    edge(x, y + h, x, y, 1, 0, 'l');
    const p = new Path2D();
    pts.forEach(([px, py], i) => (i ? p.lineTo(px, py) : p.moveTo(px, py)));
    p.closePath();
    return p;
  }

  function blockArt(o) {
    if (o._art) return o._art;
    const rnd = rng(Math.round(o.x * 7 + o.y * 13));
    const sp = o.tip ? Math.min(9, o.w * 0.35) : 0;
    const bx = o.tip === 'l' ? o.x + sp : o.x, bw = o.w - sp;
    const body = jaggedRect(bx, o.y, bw, o.h, Math.min(2.6, o.h * 0.14), rnd, o.tip === 'l' ? 'l' : o.tip === 'r' ? 'r' : null);
    // strata cracks inside the rock
    const cracks = new Path2D();
    for (let i = 0; i < Math.max(1, Math.round(bw / 40)); i++) {
      const cx = bx + 4 + rnd() * (bw - 8), cy = o.y + o.h * (0.35 + rnd() * 0.4);
      cracks.moveTo(cx, cy); cracks.lineTo(cx + 5 + rnd() * 8, cy + (rnd() - 0.5) * 4); cracks.lineTo(cx + 12 + rnd() * 8, cy + (rnd() - 0.5) * 5);
    }
    // thorns on the exposed tip: curved hooks, all inside the spike strip
    const thorns = new Path2D();
    if (o.tip) {
      const n = Math.max(2, Math.round(o.h / 7)), sh = o.h / n;
      for (let i = 0; i < n; i++) {
        const y0 = o.y + i * sh, ym = y0 + sh / 2, curl = (rnd() - 0.5) * sh * 0.5;
        if (o.tip === 'r') {
          const b = bx + bw;
          thorns.moveTo(b, y0 + 0.5); thorns.quadraticCurveTo(b + sp * 0.55, ym - sh * 0.2, o.x + o.w, ym + curl); thorns.quadraticCurveTo(b + sp * 0.5, ym + sh * 0.25, b, y0 + sh - 0.5);
        } else {
          thorns.moveTo(bx, y0 + 0.5); thorns.quadraticCurveTo(bx - sp * 0.55, ym - sh * 0.2, o.x, ym + curl); thorns.quadraticCurveTo(bx - sp * 0.5, ym + sh * 0.25, bx, y0 + sh - 0.5);
        }
      }
    }
    return (o._art = { body, cracks, thorns, bx, bw });
  }

  R.drawObstacles = function (state, top, bottom, t) {
    this.drawWalls(top, bottom);
    const obs = state.obstacles || state.course.obstacles;
    if (!obs) return;
    for (const o of obs) {
      if (o.b[3] < top - 10 || o.b[1] > bottom + 10) continue;
      switch (o.k) {
        case 'block': this.drawBlock(o); break;
        case 'slide': this.drawSlide(o, t); break;
        case 'saw': this.drawSaw(o, t); break;
        case 'spin': this.drawSpin(o, t); break;
      }
    }
  };

  R.drawBlock = function (o) {
    const ctx = this.ctx, a = blockArt(o);
    const g = ctx.createLinearGradient(0, o.y, 0, o.y + o.h);
    g.addColorStop(0, '#2c3850'); g.addColorStop(1, '#141b2a');
    ctx.fillStyle = g; ctx.fill(a.body);
    ctx.strokeStyle = 'rgba(5,8,14,0.7)'; ctx.lineWidth = 1; ctx.stroke(a.cracks);
    // rim light along the top, ink outline around
    ctx.save(); ctx.clip(a.body);
    ctx.fillStyle = 'rgba(190,210,245,0.22)'; ctx.fillRect(a.bx, o.y, a.bw, 2.2);
    ctx.restore();
    ctx.strokeStyle = INK; ctx.lineWidth = 2.2; ctx.lineJoin = 'round'; ctx.stroke(a.body);
    if (o.tip) {
      this.drawGlow(o.tip === 'r' ? o.x + o.w : o.x, o.y + o.h / 2, o.h * 1.2, COLORS.spike, 0.3);
      const tg = ctx.createLinearGradient(o.tip === 'r' ? a.bx + a.bw : a.bx, 0, o.tip === 'r' ? o.x + o.w : o.x, 0);
      tg.addColorStop(0, '#7a2a3c'); tg.addColorStop(1, '#ffb3bd');
      ctx.fillStyle = tg; ctx.fill(a.thorns);
      ctx.strokeStyle = INK; ctx.lineWidth = 1.4; ctx.stroke(a.thorns);
    }
    ctx.lineJoin = 'miter';
  };

  R.drawSlide = function (o, t) {
    const ctx = this.ctx, x = DL.Physics.slideX(o, t), cy = o.y + o.h / 2;
    // chain track
    ctx.strokeStyle = 'rgba(160,150,110,0.32)'; ctx.lineWidth = 1.2;
    for (let xx = o.x0 + 3; xx < o.x1 + o.w - 3; xx += 7) { ctx.beginPath(); ctx.ellipse(xx, cy, 3, 1.7, 0, 0, Math.PI * 2); ctx.stroke(); }
    // stone slab with a carved, glowing rune
    if (!o._art) o._art = { body: jaggedRect(0, 0, o.w, o.h, 1.6, rng(Math.round(o.y * 11)), null) };
    ctx.save(); ctx.translate(x, o.y);
    const g = ctx.createLinearGradient(0, 0, 0, o.h);
    g.addColorStop(0, '#3a3a40'); g.addColorStop(1, '#1d1d24');
    ctx.fillStyle = g; ctx.fill(o._art.body);
    ctx.save(); ctx.clip(o._art.body); ctx.fillStyle = 'rgba(220,215,190,0.2)'; ctx.fillRect(0, 0, o.w, 2); ctx.restore();
    ctx.strokeStyle = INK; ctx.lineWidth = 2.2; ctx.lineJoin = 'round'; ctx.stroke(o._art.body);
    const pulse = 0.65 + 0.35 * Math.sin(this.time * 4 + o.y);
    ctx.strokeStyle = rgba(COLORS.slide, 0.9 * pulse); ctx.lineWidth = 1.5; ctx.lineCap = 'round';
    const m = o.w / 2, hh = o.h;
    ctx.beginPath();
    ctx.moveTo(m - 7, hh * 0.5); ctx.lineTo(m - 3, hh * 0.25); ctx.lineTo(m + 3, hh * 0.75); ctx.lineTo(m + 7, hh * 0.5);
    ctx.moveTo(m - 11, hh * 0.5); ctx.lineTo(m - 9, hh * 0.5); ctx.moveTo(m + 9, hh * 0.5); ctx.lineTo(m + 11, hh * 0.5);
    ctx.stroke();
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
    ctx.restore();
    this.drawGlow(x + o.w / 2, cy, o.w * 0.8, COLORS.slide, 0.14 * pulse);
  };

  R.drawSaw = function (o, t) {
    const ctx = this.ctx, r = o.rad;
    if (!o._art) {
      // thorn wheel: hooked blades sweeping one way, all within radius
      const n = Math.max(5, Math.round(r / 4)), p = new Path2D();
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2, a1 = a0 + (Math.PI * 2) / n * 0.95;
        const tip = a0 + (Math.PI * 2) / n * 0.25;
        p.moveTo(Math.cos(a0) * r * 0.5, Math.sin(a0) * r * 0.5);
        p.quadraticCurveTo(Math.cos(a0 - 0.15) * r * 0.95, Math.sin(a0 - 0.15) * r * 0.95, Math.cos(tip) * r, Math.sin(tip) * r);
        p.quadraticCurveTo(Math.cos(a1 - 0.35) * r * 0.62, Math.sin(a1 - 0.35) * r * 0.62, Math.cos(a1) * r * 0.5, Math.sin(a1) * r * 0.5);
      }
      p.closePath();
      o._art = { blades: p };
    }
    this.drawGlow(o.x, o.y, r * 2, COLORS.saw, 0.22);
    ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(t * 7);
    const g = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r);
    g.addColorStop(0, '#6b4a22'); g.addColorStop(1, '#f2d7a6');
    ctx.fillStyle = g; ctx.fill(o._art.blades);
    ctx.strokeStyle = INK; ctx.lineWidth = 1.8; ctx.lineJoin = 'round'; ctx.stroke(o._art.blades);
    // hub with a glowing eye
    ctx.beginPath(); ctx.arc(0, 0, r * 0.52, 0, Math.PI * 2);
    ctx.fillStyle = '#17110b'; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
    const eg = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, r * 0.32);
    eg.addColorStop(0, '#fff1cf'); eg.addColorStop(0.5, COLORS.saw); eg.addColorStop(1, 'rgba(255,178,61,0)');
    ctx.fillStyle = eg; ctx.beginPath(); ctx.arc(o.x, o.y, r * 0.32, 0, Math.PI * 2); ctx.fill();
    ctx.lineJoin = 'miter';
  };

  R.drawSpin = function (o, t) {
    const ctx = this.ctx, a = DL.Physics.spinAngle(o, t), L = o.len, th = o.th;
    ctx.setLineDash([3, 6]);
    ctx.beginPath(); ctx.arc(o.x, o.y, L + th / 2, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(COLORS.spin, 0.14); ctx.lineWidth = 1; ctx.stroke();
    ctx.setLineDash([]);
    if (!o._art) {
      // bone staff with small thorns (thorns stay within th/2 of the axis)
      const p = new Path2D(), hw = th * 0.32, n = Math.max(3, Math.round(L / 9));
      p.moveTo(-L + hw, -hw);
      for (let i = 0; i < n; i++) {
        const x0 = -L + hw + ((2 * L - 2 * hw) * i) / n, x1 = -L + hw + ((2 * L - 2 * hw) * (i + 1)) / n;
        p.lineTo(x0 + (x1 - x0) * 0.4, -hw); p.lineTo(x0 + (x1 - x0) * 0.6, -th / 2); p.lineTo(x0 + (x1 - x0) * 0.75, -hw); p.lineTo(x1, -hw);
      }
      p.arc(L - hw, 0, hw, -Math.PI / 2, Math.PI / 2);
      for (let i = n - 1; i >= 0; i--) {
        const x0 = -L + hw + ((2 * L - 2 * hw) * i) / n, x1 = -L + hw + ((2 * L - 2 * hw) * (i + 1)) / n;
        p.lineTo(x0 + (x1 - x0) * 0.75, hw); p.lineTo(x0 + (x1 - x0) * 0.6, th / 2); p.lineTo(x0 + (x1 - x0) * 0.4, hw); p.lineTo(x0, hw);
      }
      p.arc(-L + hw, 0, hw, Math.PI / 2, Math.PI * 1.5);
      p.closePath();
      o._art = { staff: p };
    }
    ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(a);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = rgba(COLORS.spin, 0.22); ctx.lineWidth = th + 6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-L, 0); ctx.lineTo(L, 0); ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
    const g = ctx.createLinearGradient(0, -th / 2, 0, th / 2);
    g.addColorStop(0, '#e9dcff'); g.addColorStop(0.5, '#8a6ab8'); g.addColorStop(1, '#3a2a58');
    ctx.fillStyle = g; ctx.fill(o._art.staff);
    ctx.strokeStyle = INK; ctx.lineWidth = 1.8; ctx.lineJoin = 'round'; ctx.stroke(o._art.staff);
    for (const e of [-1, 1]) this.drawGlow(e * (L - th * 0.3), 0, th * 1.6, COLORS.spin, 0.6);
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
    ctx.restore();
    // hub
    ctx.beginPath(); ctx.arc(o.x, o.y, th * 0.8, 0, Math.PI * 2);
    ctx.fillStyle = '#1c1428'; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.stroke();
    ctx.beginPath(); ctx.arc(o.x, o.y, th * 0.35, 0, Math.PI * 2); ctx.fillStyle = '#f3e6ff'; ctx.fill();
  };

  /* ---------------- finish: a lit gate across the shaft ---------------- */

  R.drawFinish = function (state, top, bottom) {
    const fy = state.course.finishY, W = DL.CONFIG.worldWidth;
    if (fy - 80 > bottom || fy + 80 < top) return;
    const ctx = this.ctx, c = COLORS.finish;
    const g = ctx.createLinearGradient(0, fy - 70, 0, fy + 30);
    g.addColorStop(0, rgba(c, 0)); g.addColorStop(0.75, rgba(c, 0.18)); g.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = g; ctx.fillRect(-20, fy - 70, W + 40, 100);
    ctx.strokeStyle = rgba(c, 0.9); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, fy); ctx.lineTo(W, fy); ctx.stroke();
    // rune ticks along the gate
    ctx.strokeStyle = rgba(c, 0.55); ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let x = 12; x < W; x += 24) { ctx.moveTo(x, fy - 5); ctx.lineTo(x + 4, fy); ctx.lineTo(x, fy + 5); }
    ctx.stroke();
    ctx.fillStyle = rgba(c, 0.95);
    ctx.font = `700 19px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.fillText('FINISH', W / 2, fy - 14);
  };

  /* ---------------- the ball: a soul-light with an ink shell ---------------- */

  const baseDrawBall = R.drawBall;
  R.drawBall = function (state, x, y) {
    const ctx = this.ctx, b = state.ball, r = b.r;
    // ink rim just outside the glow core keeps the cutout look
    ctx.beginPath(); ctx.arc(x, y, r + 1.6, 0, Math.PI * 2); ctx.fillStyle = INK; ctx.fill();
    baseDrawBall.call(this, state, x, y);
    // inner swirl + a highlight crescent
    ctx.save(); ctx.translate(x, y);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.2; ctx.lineCap = 'round';
    const sw = this.time * 3;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.45, sw, sw + 1.6); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.45, sw + Math.PI, sw + Math.PI + 1.6); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.78, Math.PI * 1.05, Math.PI * 1.45); ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.restore();
  };

  /* ---------------- dots: ink-ringed lanterns with a sigil ---------------- */

  R.drawDotBody = function (d, color, dead, inWin) {
    const ctx = this.ctx, t = this.time;
    if (d.type === 'release') return this.drawReleaseMark(d, color, dead, inWin);
    ctx.save(); ctx.translate(d.x, d.y);
    if (d.type === 'orbit') {
      // the circle you will swing on, faint until it is yours
      ctx.globalAlpha = dead ? 0.12 : inWin ? 0.75 : 0.35;
      ctx.setLineDash([3, 6]); ctx.lineDashOffset = -t * 20;
      ctx.strokeStyle = color; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(0, 0, d.R, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = dead ? 0.25 : 1;
    // dark lantern disc, ink outline
    ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#0a1019'; ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.stroke();
    ctx.strokeStyle = rgba(color, 0.95); ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(0, 0, 9.5, 0, Math.PI * 2); ctx.stroke();
    if (d.tol && !dead) {
      // PRECISE dot: a gold ring with four ticks — this one wants a clean tap
      ctx.strokeStyle = '#ffd36b'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(0, 0, 16, 0, Math.PI * 2); ctx.stroke();
      for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2 + t * 0.8;
        ctx.beginPath(); ctx.moveTo(Math.cos(a) * 16, Math.sin(a) * 16); ctx.lineTo(Math.cos(a) * 20, Math.sin(a) * 20); ctx.stroke();
      }
    }
    // glowing core
    const breathe = 1 + 0.1 * Math.sin(t * 5 + d.id);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 6.5 * breathe);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.5, mixWhite(color, 0.4)); g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 6.5 * breathe, 0, Math.PI * 2); ctx.fill();
    if (d.type === 'orbit') {
      // sigil: three moons circling it
      ctx.fillStyle = rgba(color, 0.95);
      for (let k = 0; k < 3; k++) {
        const a = t * (inWin ? 3 : 1.2) + (k * Math.PI * 2) / 3;
        ctx.beginPath(); ctx.arc(Math.cos(a) * 17, Math.sin(a) * 17, 2.6, 0, Math.PI * 2); ctx.fill();
      }
      if (d.expired) {
        ctx.strokeStyle = 'rgba(160,165,200,0.85)'; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.moveTo(-7, -7); ctx.lineTo(7, 7); ctx.moveTo(7, -7); ctx.lineTo(-7, 7); ctx.stroke();
      }
      ctx.restore();
      return;
    }
    // sigil: four chevrons turning around it — pointing in (pull) or out (push)
    const rot = t * (inWin ? 1.6 : 0.5) * (d.type === 'pull' ? 1 : -1);
    const inward = d.type === 'pull';
    ctx.strokeStyle = rgba(color, 0.85); ctx.lineWidth = 1.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let k = 0; k < 4; k++) {
      const a = rot + (k * Math.PI) / 2;
      ctx.save(); ctx.rotate(a);
      const r0 = 17, dir = inward ? -1 : 1;
      ctx.beginPath(); ctx.moveTo(r0 - dir * 2.5, -3.5); ctx.lineTo(r0 + dir * 1.5, 0); ctx.lineTo(r0 - dir * 2.5, 3.5); ctx.stroke();
      ctx.restore();
    }
    ctx.setLineDash([2, 5]); ctx.strokeStyle = rgba(color, 0.3); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 0, 23, -rot, -rot + Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    if (d.expired) {
      ctx.strokeStyle = 'rgba(160,165,200,0.85)'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(-7, -7); ctx.lineTo(7, 7); ctx.moveTo(7, -7); ctx.lineTo(-7, 7); ctx.stroke();
    }
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
    ctx.restore();
  };

  // Release mark: a small diamond on the orbit circle with an arrow along the throw.
  R.drawReleaseMark = function (d, color, dead, inWin) {
    const ctx = this.ctx;
    ctx.save(); ctx.translate(d.x, d.y);
    ctx.globalAlpha = dead ? 0.25 : 1;
    ctx.rotate(d.ra + Math.PI / 4);
    ctx.fillStyle = '#0a1019'; ctx.strokeStyle = INK; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.rect(-6, -6, 12, 12); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = inWin ? '#ffffff' : color; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.rect(-4.5, -4.5, 9, 9); ctx.stroke();
    ctx.restore();
    if (d.expired) {
      ctx.save(); ctx.translate(d.x, d.y);
      ctx.strokeStyle = 'rgba(160,165,200,0.85)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-5, -5); ctx.lineTo(5, 5); ctx.moveTo(5, -5); ctx.lineTo(-5, 5); ctx.stroke();
      ctx.restore();
    }
  };

  /* ---------------- text ---------------- */

  R.drawLabels = function () {
    const ctx = this.ctx;
    ctx.textAlign = 'center';
    for (const l of this.labels) {
      const k = 1 - l.life / l.max;
      const [sx, sy] = this.toScreen(l.x, l.y);
      const size = Math.round(14 * l.size * (1 + 0.15 * (1 - k)));
      ctx.globalAlpha = Math.min(1, (1 - k) * 2);
      ctx.font = `700 ${size}px ${SERIF}`;
      ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(4,6,11,0.85)'; ctx.lineJoin = 'round';
      ctx.strokeText(l.text, sx, sy - k * 26);
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, sx, sy - k * 26);
    }
    ctx.globalAlpha = 1; ctx.lineJoin = 'miter';
  };
})(globalThis.DL = globalThis.DL || {});
