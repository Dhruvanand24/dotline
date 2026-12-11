/*
 * DOTLINE — art: the "Clockwork Spire" look (Zone 2).
 * Brass and iron inside a giant clock: turning gears behind the course, riveted girders on the
 * walls, gear-tooth saws, clock-hand spinners, pistons, and pendulums with chain tethers. Warm
 * amber light instead of the Deep's cold blue. Like js/art.js, every hazard stays inside its hitbox.
 *
 * Loaded after art.js. The renderer draws with whichever look `setTheme` picked: each themed
 * method below dispatches to the clockwork version when theme === 'clockwork', else to the
 * Lantern Deep one. Palettes swap DL.COLORS in place.
 */
(function (DL) {
  'use strict';
  const R = DL.Renderer.prototype;
  const { COLORS } = DL;
  const { rgba, mixWhite } = DL.RenderUtil;
  const { INK, SERIF } = DL.ART;

  const PALETTES = {
    lantern: Object.assign({ bgTop: '#0c1424', bgBot: '#03050a' }, COLORS),
    clockwork: Object.assign({}, COLORS, {
      bgTop: '#1d1309', bgBot: '#070402',
      orbit: '#ffb347',        // brass pendulum
      release: '#ffe2a8',      // the mark to let go on
      spike: '#ff6a3d',        // hot blade teeth
      saw: '#ffc861',
      spin: '#ffd98a',
      slide: '#ff9d4d',
      finish: '#7dffd0'
    })
  };

  R.setTheme = function (name) {
    if (!PALETTES[name]) name = 'lantern';
    if (this.theme === name) return;
    this.theme = name;
    Object.assign(COLORS, PALETTES[name]);
    if (DL.Sfx) DL.Sfx.setTheme(name);   // the Spire clanks, the Deep rings
  };

  function hash(a, b, c) {
    let h = Math.imul((a * 73856093) ^ (b * 19349663) ^ ((c || 0) * 83492791), 0x5bd1e995);
    h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
  }

  // A gear outline (teeth on the rim) centred at 0,0; cached per shape.
  const gearCache = new Map();
  function gearPath(r, teeth, th) {
    const key = `${r.toFixed(1)}|${teeth}|${th.toFixed(1)}`;
    if (gearCache.has(key)) return gearCache.get(key);
    const p = new Path2D(), n = teeth * 4;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2, phase = i % 4;
      const rr = phase === 1 || phase === 2 ? r : r - th;
      const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
      i ? p.lineTo(x, y) : p.moveTo(x, y);
    }
    p.closePath();
    gearCache.set(key, p);
    return p;
  }

  function drawGear(ctx, x, y, r, teeth, rot, fill, edge, spokes) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    const p = gearPath(r, teeth, Math.max(2.5, r * 0.12));
    ctx.fillStyle = fill; ctx.fill(p);
    if (edge) { ctx.strokeStyle = edge; ctx.lineWidth = 1.2; ctx.stroke(p); }
    // hollowed spokes
    if (spokes) {
      ctx.globalCompositeOperation = 'destination-out';
      for (let k = 0; k < spokes; k++) {
        const a0 = (k / spokes) * Math.PI * 2 + 0.25, a1 = a0 + (Math.PI * 2) / spokes - 0.5;
        ctx.beginPath(); ctx.arc(0, 0, r * 0.68, a0, a1); ctx.arc(0, 0, r * 0.32, a1, a0, true); ctx.closePath(); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.beginPath(); ctx.arc(0, 0, r * 0.14, 0, Math.PI * 2); ctx.fillStyle = edge || fill; ctx.fill();
    ctx.restore();
  }

  const CW = {};

  /* ---------------- background: a clock's insides, turning ---------------- */

  const TILE = 1400;
  CW.drawBackdrop = function (top, bottom) {
    const ctx = this.ctx, W = DL.CONFIG.worldWidth, t = this.time;
    const XL = -this.ox / this.scale - 20, XR = (this.cssW - this.ox) / this.scale + 20;
    // far: huge dim gears, slow parallax, slowly turning (neighbours turn opposite ways)
    for (const [layer, par, count, rMin, rMax, fill, edge] of [
      [0, 0.25, 7, 90, 190, 'rgba(70,45,22,0.55)', 'rgba(150,100,50,0.18)'],
      [1, 0.5, 6, 45, 95, 'rgba(46,30,15,0.55)', 'rgba(220,160,80,0.14)']
    ]) {
      const shift = top * par;
      const k0 = Math.floor((top - shift - 400) / TILE), k1 = Math.floor((bottom - shift + 400) / TILE);
      for (let k = k0; k <= k1; k++) {
        for (let i = 0; i < count; i++) {
          const gx = XL + hash(i, k, layer + 1) * (XR - XL);
          const gy = k * TILE + hash(i, k, layer + 7) * TILE + shift;
          const r = rMin + hash(i, k, layer + 3) * (rMax - rMin);
          if (gy + r < top || gy - r > bottom) continue;
          const teeth = Math.round(r / 7);
          const dir = (i + k) % 2 ? 1 : -1;
          drawGear(ctx, gx, gy, r, teeth, dir * t * (18 / r) + i, fill, edge, layer ? 5 : 6);
        }
      }
    }
    // girders up the walls (mid layer)
    const par = 0.7, shift = top * par;
    ctx.strokeStyle = 'rgba(120,80,40,0.35)'; ctx.lineWidth = 3;
    for (const side of [-1, 1]) {
      const x0 = side < 0 ? 26 : W - 26, x1 = side < 0 ? 6 : W - 6;
      ctx.beginPath(); ctx.moveTo(x0, top - 20); ctx.lineTo(x0, bottom + 20); ctx.stroke();
      ctx.lineWidth = 1.5;
      const y0 = Math.floor((top - shift) / 60) * 60 + shift;
      ctx.beginPath();
      for (let y = y0 - 60; y < bottom + 60; y += 60) { ctx.moveTo(x0, y); ctx.lineTo(x1, y + 30); ctx.lineTo(x0, y + 60); }
      ctx.stroke();
      ctx.lineWidth = 3;
    }
    // warm dust drifting up through the light
    const viewH = bottom - top;
    for (let i = 0; i < 40; i++) {
      const pz = 0.4 + hash(i, 11) * 0.5, span = viewH + 60;
      const y = top - 30 + ((((hash(i, 12) * 2000 - top * pz - t * (6 + hash(i, 13) * 12)) % span) + span) % span);
      const x = -20 + hash(i, 14) * (W + 40) + Math.sin(t * 0.5 + i) * 6;
      const a = 0.12 + 0.3 * hash(i, 15) * (0.6 + 0.4 * Math.sin(t * 1.1 + i * 2));
      ctx.fillStyle = i % 4 === 0 ? `rgba(255,236,190,${a})` : `rgba(255,170,80,${a})`;
      ctx.beginPath(); ctx.arc(x, y, 0.8 + pz * 1.1, 0, Math.PI * 2); ctx.fill();
    }
  };

  /* ---------------- walls: riveted brass rails with a strip of teeth ---------------- */

  CW.drawWalls = function (top, bottom) {
    const ctx = this.ctx, W = DL.CONFIG.worldWidth;
    const XL = -this.ox / this.scale - 4, XR = (this.cssW - this.ox) / this.scale + 4;
    for (const side of [-1, 1]) {
      const x0 = side < 0 ? 0 : W, out = side < 0 ? XL : XR;
      const g = ctx.createLinearGradient(x0, 0, out, 0);
      g.addColorStop(0, '#3a2814'); g.addColorStop(0.25, '#1b120a'); g.addColorStop(1, '#0c0805');
      ctx.fillStyle = g;
      ctx.fillRect(Math.min(x0, out), top - 10, Math.abs(out - x0), bottom - top + 20);
      // brass edge
      ctx.strokeStyle = 'rgba(232,176,96,0.75)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(x0 + side * 0.8, top - 10); ctx.lineTo(x0 + side * 0.8, bottom + 10); ctx.stroke();
      // rivets
      ctx.fillStyle = 'rgba(232,176,96,0.55)';
      for (let y = Math.floor(top / 34) * 34; y < bottom + 34; y += 34) {
        ctx.beginPath(); ctx.arc(x0 + side * 7, y, 1.6, 0, Math.PI * 2); ctx.fill();
      }
      // teeth along the face, inside the lethal strip
      ctx.fillStyle = rgba(COLORS.spike, 0.8);
      ctx.beginPath();
      for (let y = Math.floor(top / 14) * 14; y < bottom; y += 14) {
        ctx.moveTo(x0, y - 4); ctx.lineTo(x0 - side * 3.5, y); ctx.lineTo(x0, y + 4);
      }
      ctx.fill();
    }
  };

  /* ---------------- obstacles ---------------- */

  CW.drawBlock = function (o) {
    const ctx = this.ctx;
    const sp = o.tip ? Math.min(9, o.w * 0.35) : 0;
    const bx = o.tip === 'l' ? o.x + sp : o.x, bw = o.w - sp;
    // iron plate with a brass trim and rivets
    const g = ctx.createLinearGradient(0, o.y, 0, o.y + o.h);
    g.addColorStop(0, '#4a3420'); g.addColorStop(1, '#22170d');
    ctx.fillStyle = g; ctx.fillRect(bx, o.y, bw, o.h);
    ctx.strokeStyle = 'rgba(236,184,108,0.65)'; ctx.lineWidth = 1.2;
    ctx.strokeRect(bx + 1.5, o.y + 1.5, bw - 3, o.h - 3);
    ctx.fillStyle = 'rgba(255,214,150,0.6)';
    for (let x = bx + 6; x < bx + bw - 3; x += 14) {
      ctx.beginPath(); ctx.arc(x, o.y + 4, 1.1, 0, Math.PI * 2); ctx.arc(x, o.y + o.h - 4, 1.1, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.strokeRect(bx, o.y, bw, o.h);
    if (o.tip) {
      // saw-teeth blade at the exposed end, red-hot
      this.drawGlow(o.tip === 'r' ? o.x + o.w : o.x, o.y + o.h / 2, o.h * 1.2, COLORS.spike, 0.3);
      const n = Math.max(2, Math.round(o.h / 6)), sh = o.h / n;
      const base = o.tip === 'r' ? bx + bw : bx, tipX = o.tip === 'r' ? o.x + o.w : o.x;
      ctx.beginPath();
      for (let i = 0; i < n; i++) { ctx.moveTo(base, o.y + i * sh); ctx.lineTo(tipX, o.y + i * sh + sh * 0.5); ctx.lineTo(base, o.y + (i + 1) * sh); }
      const tg = ctx.createLinearGradient(base, 0, tipX, 0);
      tg.addColorStop(0, '#8a3a18'); tg.addColorStop(1, '#ffd0a0');
      ctx.fillStyle = tg; ctx.fill();
      ctx.strokeStyle = INK; ctx.lineWidth = 1.2; ctx.stroke();
    }
  };

  CW.drawSlide = function (o, t) {
    const ctx = this.ctx, x = DL.Physics.slideX(o, t), cy = o.y + o.h / 2;
    // piston rod and its track
    ctx.strokeStyle = 'rgba(200,150,90,0.35)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(o.x0, cy); ctx.lineTo(o.x1 + o.w, cy); ctx.stroke();
    ctx.fillStyle = 'rgba(200,150,90,0.4)';
    for (const e of [o.x0, o.x1 + o.w]) { ctx.beginPath(); ctx.arc(e, cy, 2.5, 0, Math.PI * 2); ctx.fill(); }
    // piston head
    const g = ctx.createLinearGradient(0, o.y, 0, o.y + o.h);
    g.addColorStop(0, '#d9a25a'); g.addColorStop(0.5, '#8a5a2a'); g.addColorStop(1, '#4a2e14');
    ctx.fillStyle = g; ctx.fillRect(x, o.y, o.w, o.h);
    ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.strokeRect(x, o.y, o.w, o.h);
    const pulse = 0.6 + 0.4 * Math.sin(this.time * 4 + o.y);
    ctx.strokeStyle = rgba(COLORS.slide, 0.9 * pulse); ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let xx = x + 5; xx < x + o.w - 3; xx += 6) { ctx.moveTo(xx, o.y + 3); ctx.lineTo(xx, o.y + o.h - 3); }
    ctx.stroke();
    this.drawGlow(x + o.w / 2, cy, o.w * 0.8, COLORS.slide, 0.14 * pulse);
  };

  CW.drawSaw = function (o, t) {
    const ctx = this.ctx, r = o.rad;
    this.drawGlow(o.x, o.y, r * 2, COLORS.saw, 0.22);
    ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(t * 6);
    const teeth = Math.max(8, Math.round(r * 0.9));
    const p = new Path2D();
    for (let i = 0; i < teeth; i++) {
      const a0 = (i / teeth) * Math.PI * 2, a1 = ((i + 1) / teeth) * Math.PI * 2;
      const pt = (a, rr) => [Math.cos(a) * rr, Math.sin(a) * rr];
      const [x0, y0] = pt(a0, r * 0.78), [x1, y1] = pt(a0 + (a1 - a0) * 0.2, r), [x2, y2] = pt(a1, r * 0.78);
      i ? p.lineTo(x0, y0) : p.moveTo(x0, y0); p.lineTo(x1, y1); p.lineTo(x2, y2);
    }
    p.closePath();
    const g = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, r);
    g.addColorStop(0, '#6a4416'); g.addColorStop(1, '#ffe0a0');
    ctx.fillStyle = g; ctx.fill(p);
    ctx.strokeStyle = INK; ctx.lineWidth = 1.6; ctx.stroke(p);
    ctx.beginPath(); ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
    ctx.fillStyle = '#2a1a0a'; ctx.fill(); ctx.strokeStyle = 'rgba(255,214,150,0.7)'; ctx.lineWidth = 1.2; ctx.stroke();
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI * 2) / 3;
      ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.24, Math.sin(a) * r * 0.24, 1.3, 0, Math.PI * 2); ctx.fillStyle = '#ffd99a'; ctx.fill();
    }
    ctx.restore();
  };

  CW.drawSpin = function (o, t) {
    const ctx = this.ctx, a = DL.Physics.spinAngle(o, t), L = o.len, th = o.th;
    ctx.setLineDash([2, 6]);
    ctx.beginPath(); ctx.arc(o.x, o.y, L + th / 2, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(COLORS.spin, 0.16); ctx.lineWidth = 1; ctx.stroke();
    ctx.setLineDash([]);
    // a clock hand: pointed blade one way, counterweight the other — all within th/2 of the axis
    ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(a);
    const hw = th / 2;
    const p = new Path2D();
    p.moveTo(L, 0);
    p.lineTo(L * 0.55, -hw); p.lineTo(L * 0.2, -hw * 0.45); p.lineTo(-L * 0.55, -hw * 0.45);
    p.lineTo(-L + hw, -hw); p.arc(-L + hw, 0, hw, -Math.PI / 2, Math.PI / 2, true);
    p.lineTo(-L * 0.55, hw * 0.45); p.lineTo(L * 0.2, hw * 0.45); p.lineTo(L * 0.55, hw);
    p.closePath();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = rgba(COLORS.spin, 0.2); ctx.lineWidth = th + 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-L, 0); ctx.lineTo(L, 0); ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
    const g = ctx.createLinearGradient(0, -hw, 0, hw);
    g.addColorStop(0, '#fff0c8'); g.addColorStop(0.5, '#c88a3a'); g.addColorStop(1, '#5a3612');
    ctx.fillStyle = g; ctx.fill(p);
    ctx.strokeStyle = INK; ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.stroke(p);
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
    ctx.restore();
    ctx.beginPath(); ctx.arc(o.x, o.y, th * 0.8, 0, Math.PI * 2);
    ctx.fillStyle = '#2a1a0a'; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.stroke();
    ctx.beginPath(); ctx.arc(o.x, o.y, th * 0.35, 0, Math.PI * 2); ctx.fillStyle = '#ffe2a8'; ctx.fill();
  };

  /* ---------------- finish: a brass gate with clock ticks ---------------- */

  CW.drawFinish = function (state, top, bottom) {
    const fy = state.course.finishY, W = DL.CONFIG.worldWidth;
    if (fy - 80 > bottom || fy + 80 < top) return;
    const ctx = this.ctx, c = COLORS.finish;
    const g = ctx.createLinearGradient(0, fy - 70, 0, fy + 30);
    g.addColorStop(0, rgba(c, 0)); g.addColorStop(0.75, rgba(c, 0.16)); g.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = g; ctx.fillRect(-20, fy - 70, W + 40, 100);
    ctx.strokeStyle = '#d9a25a'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, fy); ctx.lineTo(W, fy); ctx.stroke();
    ctx.strokeStyle = rgba(c, 0.9); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(0, fy); ctx.lineTo(W, fy); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,214,150,0.6)'; ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let x = 10, k = 0; x < W; x += 20, k++) { const h = k % 5 === 0 ? 8 : 4; ctx.moveTo(x, fy - h); ctx.lineTo(x, fy + h); }
    ctx.stroke();
    ctx.fillStyle = rgba(c, 0.95);
    ctx.font = `700 19px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.fillText('FINISH', W / 2, fy - 14);
  };

  /* ---------------- pendulums and their release marks ---------------- */

  CW.drawDotBody = function (d, color, dead, inWin) {
    const ctx = this.ctx, t = this.time;
    if (d.type === 'release') return CW.drawReleaseMark.call(this, d, color, dead, inWin);
    ctx.save(); ctx.translate(d.x, d.y);
    if (d.type === 'orbit') {
      // the swing circle: a faint dial with hour ticks
      ctx.globalAlpha = dead ? 0.1 : inWin ? 0.7 : 0.32;
      ctx.strokeStyle = color; ctx.lineWidth = 1.2;
      ctx.setLineDash([2, 7]); ctx.lineDashOffset = -t * 16;
      ctx.beginPath(); ctx.arc(0, 0, d.R, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      for (let k = 0; k < 12; k++) {
        const a = (k * Math.PI) / 6, r0 = d.R - (k % 3 ? 3 : 6);
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); ctx.lineTo(Math.cos(a) * d.R, Math.sin(a) * d.R);
      }
      ctx.stroke();
      if (d.dir) {
        // which way it turns: arrowheads riding round the dial (clockwise = +1 on screen)
        ctx.globalAlpha = dead ? 0.12 : inWin ? 1 : 0.7;
        ctx.fillStyle = d.dir > 0 ? '#ffd27a' : '#7fd8ff';
        for (let k = 0; k < 3; k++) {
          const a = d.dir * t * 0.9 + (k * Math.PI * 2) / 3;
          ctx.save(); ctx.translate(Math.cos(a) * d.R, Math.sin(a) * d.R); ctx.rotate(a + (d.dir > 0 ? Math.PI / 2 : -Math.PI / 2));
          ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-4, -4.5); ctx.lineTo(-1.5, 0); ctx.lineTo(-4, 4.5); ctx.closePath(); ctx.fill();
          ctx.restore();
        }
      }
    }
    ctx.globalAlpha = dead ? 0.25 : 1;
    // brass gear hub, turning faster when it's your turn
    drawGear(ctx, 0, 0, 15, 10, t * (inWin ? 2.4 : 0.6) * (d.id % 2 ? 1 : -1), '#8a5a22', 'rgba(255,214,150,0.85)', 0);
    ctx.beginPath(); ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
    ctx.fillStyle = '#1e1208'; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.stroke();
    ctx.strokeStyle = rgba(color, 0.95); ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(0, 0, 7.5, 0, Math.PI * 2); ctx.stroke();
    if (d.tol && !dead) {
      ctx.strokeStyle = '#ffd36b'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(0, 0, 20, 0, Math.PI * 2); ctx.stroke();
    }
    if (d.dir && !dead) {
      // a curved arrow round the hub: amber = clockwise, ice blue = counter-clockwise
      const c = d.dir > 0 ? '#ffd27a' : '#7fd8ff', a0 = -Math.PI * 0.9, a1 = Math.PI * 0.4;
      ctx.strokeStyle = c; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.arc(0, 0, 24, d.dir > 0 ? a0 : -a0, d.dir > 0 ? a1 : -a1, d.dir < 0); ctx.stroke();
      const ae = d.dir > 0 ? a1 : -a1;
      ctx.save(); ctx.translate(Math.cos(ae) * 24, Math.sin(ae) * 24); ctx.rotate(ae + (d.dir > 0 ? Math.PI / 2 : -Math.PI / 2));
      ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(5, 0); ctx.lineTo(-3, -4); ctx.lineTo(-3, 4); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // glowing jewel
    const breathe = 1 + 0.1 * Math.sin(t * 5 + d.id);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 5.5 * breathe);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.5, mixWhite(color, 0.4)); g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 5.5 * breathe, 0, Math.PI * 2); ctx.fill();
    if (d.expired) {
      ctx.strokeStyle = 'rgba(200,170,130,0.85)'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(-7, -7); ctx.lineTo(7, 7); ctx.moveTo(7, -7); ctx.lineTo(-7, 7); ctx.stroke();
    }
    ctx.restore();
  };

  // Release mark: a clock hand pointing the way the ball will be thrown.
  CW.drawReleaseMark = function (d, color, dead, inWin) {
    const ctx = this.ctx;
    ctx.save(); ctx.translate(d.x, d.y);
    ctx.globalAlpha = dead ? 0.25 : 1;
    ctx.beginPath(); ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = '#1e1208'; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.strokeStyle = inWin ? '#ffffff' : color; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(0, 0, 4.5, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    if (d.expired) {
      ctx.save(); ctx.translate(d.x, d.y);
      ctx.strokeStyle = 'rgba(200,170,130,0.85)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-5, -5); ctx.lineTo(5, 5); ctx.moveTo(5, -5); ctx.lineTo(-5, 5); ctx.stroke();
      ctx.restore();
    }
  };

  // While swinging: the tether is a brass chain.
  CW.drawOrbit = function (lanternDrawOrbit, state, bx, by) {
    lanternDrawOrbit.call(this, state, bx, by);
    const o = state.orbit;
    if (!o || state.status !== 'running') return;
    const ctx = this.ctx, dx = bx - o.cx, dy = by - o.cy, len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len, n = Math.floor(len / 7);
    ctx.save();
    ctx.strokeStyle = 'rgba(255,214,150,0.9)'; ctx.lineWidth = 1.4;
    for (let k = 1; k < n; k++) {
      const x = o.cx + ux * k * 7, y = o.cy + uy * k * 7;
      ctx.beginPath();
      if (k % 2) ctx.ellipse(x, y, 3.4, 1.8, Math.atan2(uy, ux), 0, Math.PI * 2);
      else ctx.ellipse(x, y, 3.4, 1.2, Math.atan2(uy, ux) + Math.PI / 2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  };

  // install: each method draws the clockwork look when that theme is on
  for (const name of ['drawBackdrop', 'drawWalls', 'drawBlock', 'drawSlide', 'drawSaw', 'drawSpin', 'drawFinish', 'drawDotBody', 'drawReleaseMark']) {
    const lantern = R[name];
    R[name] = function (...args) { return (this.theme === 'clockwork' ? CW[name] : lantern).apply(this, args); };
  }
  const lanternOrbit = R.drawOrbit;
  R.drawOrbit = function (state, bx, by) {
    return this.theme === 'clockwork' ? CW.drawOrbit.call(this, lanternOrbit, state, bx, by) : lanternOrbit.call(this, state, bx, by);
  };
})(globalThis.DL = globalThis.DL || {});
