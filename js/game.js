/*
 * DOTLINE — game flow: menu, play loop, results, saves, replays, HUD.
 * Glues Physics + Generator (simulation) + Renderer (visuals) + Input. Contains no physics.
 */
(function (DL) {
  'use strict';

  const REWIND_LEAD = 0.8;   // s before a dot's moment that its rewind point is taken
  const REWIND_ANIM = 0.55;  // s of rewind animation
  const REWIND_HOLD = 0.45;  // s frozen afterwards so the player can get ready

  const SAVE_KEY = 'dotline.save.v3';
  const TEST_UNLOCK_ALL = true;   // testing: every level playable without clearing the one before
  const $ = (id) => document.getElementById(id);

  const fmtTime = (t) => (t == null ? '—' : t.toFixed(2));
  const fmtMs = (s) => (s == null ? '—' : Math.round(s * 1000) + 'ms');

  function loadSave() {
    try {
      const raw = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (raw && raw.best) return raw;
    } catch (e) { /* ignore corrupt/blocked storage */ }
    return { best: {}, unlocked: 1, mode: 'levels', selected: 0 };
  }

  class Game {
    constructor() {
      this.cfg = DL.CONFIG;
      this.levels = DL.LEVELS;
      this.save = loadSave();
      this.save.mode = 'levels';   // Random mode is off (its code stays, unreachable from the menu)
      DL.Sfx.setEnabled(this.save.sound !== false);
      DL.Music.setEnabled(this.save.music !== false);
      DL.Music.setMode('menu');
      // browsers start audio muted until the first gesture
      for (const t of ['pointerdown', 'keydown']) window.addEventListener(t, () => DL.Sfx.unlock(), { capture: true });
      // saves from before the tutorial existed: everything moved down one slot
      if (this.save.tutorialShift !== 1) {
        if (Object.keys(this.save.best).length) this.save.selected = (this.save.selected || 0) + 1;
        this.save.tutorialShift = 1;
      }
      // clearing a level unlocks the next — including levels added after it was cleared
      this.levels.forEach((l, i) => { if (this.save.best[l.id]) this.save.unlocked = Math.max(this.save.unlocked, Math.min(this.levels.length, i + 2)); });
      // TESTING: every level open (set TEST_UNLOCK_ALL to false to restore normal progression).
      // Real progress is still what gets saved — clearing levels unlocks them as usual.
      if (TEST_UNLOCK_ALL || /[?&]all\b/.test(location.search)) { this.realUnlocked = this.save.unlocked; this.save.unlocked = this.levels.length; }
      this.canvas = $('game');
      this.renderer = new DL.Renderer(this.canvas);
      this.input = new DL.Input(this.canvas, (a) => this.onAction(a));
      this.phase = 'menu';          // menu | playing | replay | paused | ending | result
      this.levelIndex = Math.min(this.save.selected || 0, this.save.unlocked - 1);
      const pick = /[?&]level=([\w-]+)/.exec(location.search);   // dev: ?level=z1-03 preselects a level
      if (pick) { const i = this.levels.findIndex((l) => l.id === pick[1]); if (i >= 0) this.levelIndex = i; }
      while (this.levelIndex > 0 && !this.ready(this.levelIndex)) this.levelIndex--;
      this.queue = [];
      this.acc = 0;
      this.last = performance.now();
      this.nextRandom = null;
      this.bindUI();
      this.updateSoundBtn();
      this.buildMenu();
      this.showOverlay('menu');
      this.loadAttract();
      window.addEventListener('resize', () => this.renderer.resize());
      document.addEventListener('visibilitychange', () => { if (document.hidden && this.phase === 'playing') this.pause(); });
      requestAnimationFrame((t) => this.frame(t));
      DL.game = this;   // handy for debugging from the console
    }

    /* ---------------- courses ---------------- */

    specFor(i) { return this.levels[i]; }

    // Random mode: keep one freshly generated course ready so starting is instant.
    // Generation (~1 s) runs in a Web Worker when possible so the game never stutters.
    prepareRandom() {
      if (this.nextRandom || this.generating) return;
      const spec = Object.assign({}, DL.RANDOM_SPEC, { seed: (Math.random() * 1e9) | 0 });
      if (!this.worker && typeof Worker !== 'undefined') {
        try {
          this.worker = new Worker('js/worker.js?v=43');
          this.worker.onmessage = (e) => {
            this.generating = false;
            if (e.data.course) this.nextRandom = e.data;
            if (this.waitingForRandom && this.nextRandom) { this.waitingForRandom = false; this.startRandom(); }
            else if (!this.nextRandom) this.prepareRandom();
          };
          this.worker.onerror = () => { this.worker = false; this.generating = false; };
        } catch (e) { this.worker = false; }
      }
      if (this.worker) { this.generating = true; this.worker.postMessage(spec); return; }
      try { this.nextRandom = { spec, course: DL.Generator.generate(spec, this.cfg) }; } catch (e) { /* try another seed next time */ }
    }

    loadAttract() {
      let spec = this.specFor(this.levelIndex);
      // the menu backdrop never builds a level on the spot (that can take minutes)
      if (!this.ready(this.levelIndex)) spec = this.levels[0];
      try { this.course = DL.Generator.courseFor(spec, this.cfg); } catch (e) {
        // never let the menu backdrop take the game down: show the first level instead
        console.warn(e.message);
        this.course = DL.Generator.courseFor(this.levels[0], this.cfg);
      }
      this.state = DL.Physics.createState(this.course, this.cfg);
      this.renderer.setTheme(spec.zone === 2 ? 'clockwork' : 'lantern');
      this.attractPlan = this.course.dots.map(() => 0);
      this.renderer.resetFx();
    }

    /* ---------------- UI wiring ---------------- */

    bindUI() {
      $('btn-start').addEventListener('click', () => this.startFromMenu());
      $('btn-pause').addEventListener('click', () => this.pause());
      $('btn-resume').addEventListener('click', () => this.resume());
      $('btn-pause-restart').addEventListener('click', () => this.restart());
      $('btn-pause-menu').addEventListener('click', () => this.toMenu());
      $('btn-retry').addEventListener('click', () => this.restart());
      $('btn-next').addEventListener('click', () => this.next());
      $('btn-replay').addEventListener('click', () => this.startReplay());
      $('btn-result-menu').addEventListener('click', () => this.toMenu());
      for (const btn of document.querySelectorAll('[data-mode]')) {
        btn.addEventListener('click', () => { this.save.mode = btn.dataset.mode; this.persist(); this.buildMenu(); });
      }
      // zones each get their own page: arrows, swipe left/right, or ← → on the keyboard
      $('btn-sound').addEventListener('click', (e) => { e.stopPropagation(); this.toggleSound(); });
      $('btn-music').addEventListener('click', (e) => { e.stopPropagation(); this.toggleMusic(); });
      $('zone-prev').addEventListener('click', () => this.setZone(this.menuZone - 1));
      $('zone-next').addEventListener('click', () => this.setZone(this.menuZone + 1));
      let sw = null;
      const card = document.querySelector('#menu .card');
      card.addEventListener('pointerdown', (e) => { sw = { x: e.clientX, y: e.clientY }; });
      card.addEventListener('pointerup', (e) => {
        if (!sw) return;
        const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
        sw = null;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) this.setZone(this.menuZone + (dx < 0 ? 1 : -1));
      });
      card.addEventListener('pointercancel', () => { sw = null; });
      window.addEventListener('keydown', (e) => {
        if (this.phase !== 'menu' || e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.key === 'm' || e.key === 'M') this.toggleSound();
        if (e.key === 'ArrowLeft') this.setZone(this.menuZone - 1);
        else if (e.key === 'ArrowRight') this.setZone(this.menuZone + 1);
      });
    }

    toggleSound() {
      this.save.sound = this.save.sound === false;
      DL.Sfx.setEnabled(this.save.sound);
      this.persist();
      this.updateSoundBtn();
      DL.Sfx.play('click');
    }

    toggleMusic() {
      this.save.music = this.save.music === false;
      DL.Music.setEnabled(this.save.music);
      this.persist();
      this.updateSoundBtn();
    }

    updateSoundBtn() {
      const mon = this.save.music !== false, mb = $('btn-music');
      mb.classList.toggle('off', !mon);
      mb.setAttribute('aria-label', mon ? 'Music on' : 'Music off');
      const on = this.save.sound !== false, b = $('btn-sound');
      b.textContent = on ? '♪' : '♪̸';
      b.classList.toggle('off', !on);
      b.setAttribute('aria-label', on ? 'Sound on (M to mute)' : 'Sound off (M to unmute)');
    }

    zoneOf(i) { return this.levels[i].zone || 1; }   // the tutorial sits on Zone 1's page

    // Show another zone's page; if the selected level isn't on it, select that zone's furthest open level.
    setZone(z) {
      const zones = DL.ZONES || [{ id: 1 }];
      if (!zones.some((q) => q.id === z) || z === this.menuZone) return;
      const dir = z > this.menuZone ? 1 : -1;
      this.menuZone = z;
      DL.Sfx.play('swipe');
      if (this.zoneOf(this.levelIndex) !== z) {
        const idx = this.levels.map((l, i) => i).filter((i) => this.zoneOf(i) === z && !this.levels[i].lesson);
        const open = idx.filter((i) => i < this.save.unlocked && this.ready(i));
        this.levelIndex = open.length ? open[open.length - 1] : idx[0];
        this.save.selected = this.levelIndex;
        this.persist();
        this.loadAttract();
      }
      this.buildMenu();
      const list = $('level-list');
      list.scrollTop = 0;
      list.classList.remove('slide-l', 'slide-r'); void list.offsetWidth;
      list.classList.add(dir > 0 ? 'slide-l' : 'slide-r');
    }

    buildMenu() {
      const list = $('level-list');
      const random = this.save.mode === 'random';
      list.classList.toggle('hidden', random);
      list.innerHTML = '';
      const zones = DL.ZONES || [{ id: 1, name: '', levels: 0 }];
      if (this.menuZone === undefined) this.menuZone = this.zoneOf(this.levelIndex);
      const zi = zones.findIndex((q) => q.id === this.menuZone), z = zones[zi];
      $('zone-title').innerHTML = `<span>Zone ${z.id} · ${z.name}<br><small>${z.levels} levels · swipe for more</small></span>`;
      $('zone-prev').disabled = zi <= 0;
      $('zone-next').disabled = zi >= zones.length - 1;
      $('zone-pips').innerHTML = zones.map((q) => `<i class="${q.id === z.id ? 'on' : ''}"></i>`).join('');
      this.levels.forEach((lv, i) => {
        if (this.zoneOf(i) !== this.menuZone) return;
        const locked = i >= this.save.unlocked || !this.ready(i);
        const building = i < this.save.unlocked && !this.ready(i);
        const best = this.bestOf(lv);
        const b = document.createElement('button');
        b.className = 'level-btn' + (i === this.levelIndex ? ' selected' : '') + (locked ? ' locked' : '');
        b.disabled = locked;
        b.innerHTML =
          `<span class="lv-num">${this.label(i)}</span>` +
          `<span class="lv-name">${building ? lv.name : locked ? 'Locked' : lv.name}<small>${building ? 'not built yet' : locked ? '' : lv.dots + ' dots'}</small>` +
          (best && !locked ? `<span class="lv-stats" title="best average reaction · fastest time · most perfect taps">` +
            `<i>⌀ ${fmtMs(best.err)}</i><i>⏱ ${fmtTime(best.fastest ?? best.time)}s</i><i>✦ ${best.maxPerfects ?? best.perfects}/${lv.dots}</i></span>` : '') +
          `</span>` +
          `<span class="lv-best">${locked ? '🔒' : ''}</span>`;
        b.addEventListener('click', () => { DL.Sfx.play('click'); this.levelIndex = i; this.save.selected = i; this.persist(); this.buildMenu(); this.loadAttract(); });
        b.addEventListener('dblclick', () => this.startLevel(i));
        list.appendChild(b);
      });
      for (const btn of document.querySelectorAll('[data-mode]')) btn.classList.toggle('active', btn.dataset.mode === this.save.mode);
      $('mode-desc').textContent = random
        ? 'A brand-new course every run: random dots, an obstacle course built around the path they make.'
        : 'Handcrafted-by-physics courses. Clear one to unlock the next.';
      $('btn-start').textContent = random ? 'Start · Random course' : (this.levels[this.levelIndex].lesson ? 'Start · Tutorial' : `Start · Level ${this.label(this.levelIndex)}`);
    }

    // Menu/HUD label: the tutorial is "T", real levels are numbered from 1.
    label(i) {
      const lv = this.levels[i];
      if (lv.lesson) return 'T';
      if (lv.zone) return `${lv.zone}-${this.levels.slice(0, i).filter((l) => l.zone === lv.zone).length + 1}`;
      return this.levels.slice(0, i).filter((l) => !l.lesson).length + 1;
    }

    dots(rating) { return '●'.repeat(rating || 0) + '○'.repeat(3 - (rating || 0)); }

    showOverlay(id) {
      for (const o of ['menu', 'pause', 'result']) $(o).classList.toggle('hidden', o !== id);
      $('hud').classList.toggle('hidden', !(id === null || id === 'pause' || id === 'result'));
      if (id !== null) $('hint').classList.remove('show');
    }

    persist() {
      const save = this.realUnlocked === undefined ? this.save : Object.assign({}, this.save, { unlocked: this.realUnlocked });
      try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* storage may be unavailable */ }
    }

    /* ---------------- flow ---------------- */

    startFromMenu() {
      if (this.save.mode === 'random') this.startRandom();
      else this.startLevel(this.levelIndex);
    }

    startRandom() {
      if (!this.nextRandom) {
        if (this.worker && this.generating) {          // still cooking: start as soon as it lands
          this.waitingForRandom = true;
          $('btn-start').textContent = 'Generating course…';
          return;
        }
        this.prepareRandom();
        if (!this.nextRandom) { this.waitingForRandom = true; return; }
      }
      const { spec, course } = this.nextRandom;
      this.nextRandom = null;
      this.begin(spec, course, null);
      this.prepareRandom();                             // ready the next one in the background
    }

    // A level is playable once its course is baked; unbaked ones would freeze the page while
    // they generate, so the menu shows them as not built yet.
    ready(i) { return DL.Generator.isBaked(this.levels[i], this.cfg); }

    startLevel(i, replay) {
      if (i < 0 || i >= this.levels.length || !this.ready(i)) return;
      this.levelIndex = i;
      this.save.selected = i;
      const spec = this.specFor(i);
      this.begin(spec, DL.Generator.courseFor(spec, this.cfg), replay || null);
    }

    begin(spec, course, replay) {
      this.spec = spec;
      DL.Sfx.play('start');
      DL.Music.setMode('play');
      this.renderer.setTheme(spec.zone === 2 ? 'clockwork' : 'lantern');
      this.course = course;
      this.state = DL.Physics.createState(course, this.cfg);   // full reset of physics
      this.renderer.resetFx();
      this.queue.length = 0;
      this.record = [];
      this.acc = 0;
      this.replay = replay;
      this.replayIdx = 0;
      this.phase = replay ? 'replay' : 'playing';
      const isRandom = spec.id === 'random';
      const best = isRandom ? null : this.bestOf(spec);
      $('replay-badge').classList.toggle('hidden', !replay);
      $('hud-level-num').textContent = isRandom ? '∞' : this.label(this.levelIndex);
      this.waiting = null;
      this.snaps = [];           // snapshot of the run just before each dot (for rewinds)
      this.rewinds = 0;
      this.rewindFloor = null;
      $('hud-level-name').textContent = isRandom ? `Random #${spec.seed}` : spec.name;
      $('hud-best').textContent = 'BEST ' + (best ? fmtMs(best.err) : '—');
      this.showOverlay(null);
      this.persist();
    }

    restart() {
      if (!this.spec) return;
      this.begin(this.spec, this.course, null);   // same course (random keeps its seed)
    }

    next() {
      if (this.spec.id === 'random') this.startRandom();
      else this.startLevel(this.levelIndex + 1);
    }

    startReplay() {
      if (this.spec.id === 'random') { if (this.lastRecord) this.begin(this.spec, this.course, this.lastRecord); return; }
      const best = this.bestOf(this.spec);
      if (best && best.replay) this.startLevel(this.levelIndex, best.replay);
    }

    pause() {
      if (this.phase !== 'playing' && this.phase !== 'replay') return;
      this.pausedFrom = this.phase;
      this.phase = 'paused';
      DL.Music.setMode('menu');
      this.showOverlay('pause');
    }

    resume() {
      if (this.phase !== 'paused') return;
      this.phase = this.pausedFrom;
      DL.Music.setMode('play');
      this.last = performance.now();
      this.showOverlay(null);
    }

    toMenu() {
      this.phase = 'menu';
      DL.Music.setMode('menu');
      this.buildMenu();
      this.showOverlay('menu');
      this.loadAttract();
    }

    onAction(a) {
      switch (a.type) {
        case 'tap':
          if (this.phase === 'playing') this.queue.push(1);
          break;
        case 'restart':
          if (this.phase !== 'menu') this.restart();
          break;
        case 'confirm':
          if (this.phase === 'menu') this.startFromMenu();
          else if (this.phase === 'paused') this.resume();
          else if (this.phase === 'result') {
            const r = this.lastResult;
            const canNext = r && r.win && !r.replay && (this.spec.id === 'random' || this.levelIndex + 1 < this.levels.length);
            if (canNext) this.next(); else this.restart();
          }
          break;
        case 'back':
          if (this.phase === 'playing' || this.phase === 'replay') this.pause();
          else if (this.phase === 'paused') this.resume();
          else if (this.phase === 'result') this.toMenu();
          break;
      }
    }

    // A best only counts for the exact course it was set on. Each best stores the course's key
    // (a hash of recipe + physics); when a level is rebuilt the key changes and the old best (and
    // its replay) is retired, while what it unlocked is kept. Bests saved before keys existed are
    // checked once by replaying their taps on today's course: kept only if that run still finishes.
    bestOf(spec) {
      const b = this.save.best[spec.id];
      if (!b) return null;
      const key = DL.Generator.specKey(spec, this.cfg);
      if (b.key === key) return b;
      if (b.key || !b.replay || (b.rev || 1) !== (spec.rev || 1)) return null;
      if (!this.ready(this.levels.indexOf(spec))) return null;
      const course = DL.Generator.courseFor(spec, this.cfg);
      const s = DL.Physics.createState(course, this.cfg);
      let k = 0;
      for (let i = 0; i < 60000 && s.status === 'running'; i++) {
        while (k < b.replay.length && b.replay[k] <= s.tick) { DL.Physics.tap(s); k++; }
        DL.Physics.step(s);
      }
      if (s.status !== 'finished') { delete this.save.best[spec.id]; this.persist(); return null; }
      b.key = key; this.persist();
      return b;
    }

    /* ---------------- simulation tick ---------------- */

    cloneState(s) {
      const dots = s.dots.map((d) => Object.assign({}, d));
      return Object.assign({}, s, {
        ball: Object.assign({}, s.ball), dots, orbit: s.orbit && Object.assign({}, s.orbit),
        forces: s.forces.map((f) => Object.assign({}, f, { dot: dots[f.dot.id] })),
        events: []
      });
    }

    // Crashed with a charge: go back to just before the tap that most likely caused it (the last
    // dot fired or missed) and let the player take it again. Crashing again before getting past
    // that dot goes back one dot further.
    rewind(crashed) {
      let k = -1;
      for (const d of crashed.dots) if (d.used || d.expired) k = d.id;
      if (this.rewindFloor !== null && k <= this.rewindFloor) k = this.rewindFloor - 1;
      while (k >= 0 && !this.snaps[k]) k--;
      if (k < 0) k = this.snaps.findIndex(Boolean);
      if (k < 0) return false;
      const snap = this.snaps[k];
      const r = this.cloneState(snap.state);
      r.charges = crashed.charges - 1;   // spend the charge, keep the rest
      r.streak = 0;
      this.record.length = snap.rec;     // the abandoned timeline never happened (keeps replays exact)
      this.snaps.length = k + 1;
      this.rewindFloor = k;
      this.rewinds++;
      this.queue.length = 0;
      this.renderer.rewind(crashed, r);
      DL.Sfx.play('rewind');
      this.state = r;
      this.phase = 'rewinding';
      this.rewindTimer = REWIND_ANIM + REWIND_HOLD;
      return true;
    }

    tick() {
      const s = this.state;
      if (this.phase === 'replay') {
        while (this.replayIdx < this.replay.length && this.replay[this.replayIdx] <= s.tick) {
          DL.Physics.tap(s);
          this.replayIdx++;
        }
      } else {
        for (let k = 0; k < this.queue.length; k++) {
          this.record.push(s.tick);
          DL.Physics.tap(s);
        }
        this.queue.length = 0;
        // Guided tutorial: the first dots wait, frozen at their perfect moment, until you tap.
        const d = this.spec.guided ? DL.Physics.nextDot(s) : null;
        if (d && d.id < this.spec.guided && DL.Physics.timeTo(s, d) <= 0) {
          this.waiting = d;
          s.ball.px = s.ball.x; s.ball.py = s.ball.y;
          return;
        }
        this.waiting = null;
        // Remember the run as it was shortly before each dot, so a rewind can return here.
        const nd = DL.Physics.nextDot(s);
        if (nd && !this.snaps[nd.id] && DL.Physics.timeTo(s, nd) <= REWIND_LEAD) {
          this.snaps[nd.id] = { state: this.cloneState(s), rec: this.record.length };
        }
      }
      DL.Physics.step(s);
      for (const ev of s.events) { this.renderer.handleEvent(ev, s); DL.Sfx.event(ev, s); }
      s.events.length = 0;
      if (s.status !== 'running') {
        if (this.phase === 'playing' && s.status !== 'finished' && s.charges > 0 && this.rewind(s)) return;
        this.phase = 'ending';
        this.endTimer = s.status === 'finished' ? 1.0 : 0.7;
        this.hideHint();
      }
    }

    frame(now) {
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      const fixed = this.cfg.fixedDt;

      if (this.phase === 'playing' || this.phase === 'replay') {
        this.acc += dt;
        let n = 0;
        while (this.acc >= fixed && n < 12 && (this.phase === 'playing' || this.phase === 'replay')) {
          this.tick();
          this.acc -= fixed;
          n++;
        }
        if (n >= 12) this.acc = 0;
        this.updateHint();
      } else if (this.phase === 'rewinding') {
        this.rewindTimer -= dt;
        const el = $('hint'), msg = '⟲ Rewound — retake that tap';
        if (el.textContent !== msg) el.textContent = msg;
        el.classList.add('show', 'active');
        if (this.rewindTimer <= 0) { this.phase = 'playing'; this.acc = 0; this.hideHint(); }
      } else if (this.phase === 'ending') {
        this.endTimer -= dt;
        if (this.endTimer <= 0) this.finishRun();
      } else if (this.phase === 'menu' && this.state) {
        // attract mode: the course plays itself perfectly behind the menu
        this.acc += dt;
        while (this.acc >= fixed) {
          const s = this.state;
          for (const d of s.dots) if (!d.used && !d.expired && DL.Physics.timeTo(s, d) <= 0) DL.Physics.fire(s, d);
          DL.Physics.step(s);
          for (const ev of s.events) this.renderer.handleEvent(ev, s);
          s.events.length = 0;
          this.acc -= fixed;
        }
        if (this.state.status !== 'running') this.loadAttract();
      }

      const playing = this.phase === 'playing' || this.phase === 'replay';
      const alpha = playing ? this.acc / fixed : 1;
      this.renderer.update(dt, this.state, alpha);
      this.renderer.draw(this.state, alpha, {
        showPath: this.spec ? (this.spec.showPath && this.phase !== 'menu') : false
      });
      this.updateHUD();
      requestAnimationFrame((t) => this.frame(t));
    }

    /* ---------------- HUD & hints ---------------- */

    updateHUD() {
      const s = this.state;
      if (!s || this.phase === 'menu') return;
      $('hud-time').textContent = fmtTime(s.t);
      $('hud-perfect').textContent = `✦ ${s.perfects}/${s.dots.length}`;
      const pips = $('hud-charge').querySelectorAll('i'), need = s.p.rewindStreak;
      pips.forEach((p, i) => p.classList.toggle('on', i < Math.round((s.streak / need) * pips.length)));
      $('hud-charges').textContent = s.charges ? '⟲'.repeat(s.charges) : '';
      $('progress-fill').style.transform = `scaleX(${DL.Physics.progress(s)})`;
      const cap = s.p.flowCap || 0, fl = $('hud-flow');
      fl.classList.toggle('hidden', !cap);
      if (cap) {
        fl.querySelector('.bar i').style.transform = `scaleX(${s.flow / cap})`;
        $('hud-flow-x').textContent = `×${DL.Physics.flowMult(s).toFixed(2)}`;
        fl.classList.toggle('max', s.flow >= cap);
      }
    }

    lessonHint(s) {
      const P = DL.Physics, d = P.nextDot(s), n = s.dots.length;
      if (this.waiting) {
        return [this.waiting.id === 0
          ? 'The ring has closed on the dot. TAP NOW (anywhere, or Space)!'
          : 'Again — the ring is on the dot. TAP NOW!', true];
      }
      if (!d) return ['That\'s it! Thread through to the FINISH line.', false];
      const live = P.currentDot(s) === d;
      switch (d.id) {
        case 0:
          return [P.timeTo(s, d) > 1.4 ? 'The ball falls on its own. Nothing pushes it sideways… except your taps.'
            : 'A dot! Watch its ring shrink — the game will wait for you this time.', false];
        case 1:
          return [s.t - s.dots[0].usedAt < 1.3 ? 'Thrown — and momentum carries it on.'
            : 'Next dot. Wait for its ring…', false];
        case 2:
          return ['Now the game stops waiting. Tap the moment the ring closes on the dot.', live];
        default:
          if (d.id === n - 1) return ['Last dot — then you\'re through.', live];
          return ['The dotted line is the path a perfect tap flies. Early or late bends it.', live];
      }
    }

    updateHint() {
      const s = this.state, el = $('hint');
      if (!(this.spec.tutorial || this.spec.lesson) || this.phase !== 'playing') { this.hideHint(); return; }
      let text = null, active = false;
      if (this.spec.lesson) [text, active] = this.lessonHint(s);
      else {
        const d = DL.Physics.nextDot(s);
        if (s.t < 2.2) text = this.spec.intro;
        else if (d && d.id < 3 && DL.Physics.timeTo(s, d) < 1.0) {
          text = 'Tap as the ring closes on the dot. Early or late, the ball flies a different line.';
          active = DL.Physics.currentDot(s) === d;
        } else if (s.p.flowCap && d && d.id >= 4 && d.id < 8) {
          text = 'Pro move: tap CYAN dots a touch EARLY and PINK dots a touch LATE to SLING — a harder throw down that keeps your flow.';
        }
      }
      if (text) {
        if (el.textContent !== text) el.textContent = text;
        el.classList.add('show');
        el.classList.toggle('active', active);
      } else this.hideHint();
    }

    hideHint() { $('hint').classList.remove('show', 'active'); }

    /* ---------------- results ---------------- */

    finishRun() {
      const s = this.state, spec = this.spec;
      const win = s.status === 'finished';
      const isReplay = !!this.replay;
      const isRandom = spec.id === 'random';
      const err = s.fired ? s.errSum / s.fired : null;
      const rating = win ? 1 + (err <= 0.06 ? 1 : 0) + (s.perfects >= Math.ceil(s.dots.length / 2) ? 1 : 0) : 0;
      if (!isReplay) this.lastRecord = this.record.slice();
      let newBest = false;
      if (win && !isReplay && !isRandom) {
        const prev = this.bestOf(spec);
        // personal bests, each tracked on its own: reaction (with its replay), fastest time, most perfects
        const fastest = Math.min(s.t, prev ? prev.fastest ?? prev.time : Infinity);
        const maxPerfects = Math.max(s.perfects, prev ? prev.maxPerfects ?? prev.perfects : 0);
        if (!prev || err < prev.err) {
          newBest = true;
          this.save.best[spec.id] = { err, time: s.t, perfects: s.perfects, rating: Math.max(rating, prev ? prev.rating : 0), replay: this.record.slice(), rev: spec.rev || 1, key: DL.Generator.specKey(spec, this.cfg), fastest, maxPerfects };
        } else {
          if (rating > prev.rating) prev.rating = rating;
          prev.fastest = fastest; prev.maxPerfects = maxPerfects;
        }
        this.save.unlocked = Math.max(this.save.unlocked, Math.min(this.levels.length, this.levelIndex + 2));
        if (this.realUnlocked !== undefined) this.realUnlocked = Math.max(this.realUnlocked, Math.min(this.levels.length, this.levelIndex + 2));
        this.persist();
      }
      this.lastResult = { win, replay: isReplay };
      const best = isRandom ? null : this.bestOf(spec);

      $('result').classList.toggle('win', win);
      $('result').classList.toggle('fail', !win);
      $('result-title').textContent = isReplay ? (win ? 'Replay complete' : 'Replay ended') : win ? 'Course clear' : (s.status === 'lost' ? 'Lost' : 'Crashed');
      $('result-sub').textContent = (isRandom ? `Random course #${spec.seed}` : (spec.lesson ? spec.name : `Level ${this.label(this.levelIndex)} · ${spec.name}`)) +
        (win ? '' : ` · ${Math.round(DL.Physics.progress(s) * 100)}% through`);
      $('result-time').textContent = win ? fmtMs(err) : '';
      $('result-time').title = 'average reaction: how far off the beat your taps were, on average';
      $('result-badge').classList.toggle('hidden', !newBest);

      const rows = win ? [
        ['Avg reaction', fmtMs(err)],
        ['Total time', fmtTime(s.t) + 's'],
        ['Perfect taps', `${s.perfects}/${s.dots.length}`],
        ['Best reaction', best ? fmtMs(best.err) : '—'],
        ['Fastest', best ? fmtTime(best.fastest ?? best.time) + 's' : '—'],
        ['Most perfect', best ? `${best.maxPerfects ?? best.perfects}/${s.dots.length}` : '—'],
        ...(s.p.flowCap ? [['Max flow', `×${(1 + s.p.flowGain * s.flowMax).toFixed(2)}`], ['Slings', s.slings || 0]] : []),
        ['Rewinds', this.rewinds]
      ] : [
        ['Dots fired', `${s.fired}/${s.dots.length}`],
        ['Perfect', `${s.perfects}`],
        ['Time', fmtTime(s.t)]
      ];
      $('result-stats').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
      $('result-tip').textContent = win
        ? (rating < 3 ? 'Tip: tap the instant the ring touches the dot — every millisecond bends the line.' : '')
        : this.failTip(s);

      const hasNext = isRandom || (this.levelIndex + 1 < this.levels.length && this.levelIndex + 1 < this.save.unlocked && this.ready(this.levelIndex + 1));
      $('btn-next').classList.toggle('hidden', !(win && hasNext));
      $('btn-next').innerHTML = isRandom ? 'New course <kbd>Enter</kbd>' : 'Next level <kbd>Enter</kbd>';
      const canReplay = isRandom ? !!this.lastRecord && win : !!(best && best.replay);
      $('btn-replay').classList.toggle('hidden', !canReplay);
      $('btn-replay').textContent = isRandom ? 'Watch this run' : 'Watch best run';
      this.phase = 'result';
      this.showOverlay('result');
      this.updateHUD();
    }

    failTip(s) {
      const missed = s.dots.find((d) => d.expired);
      if (missed) return 'A dot slipped by unfired. The course was built around its throw — tap when its ring closes.';
      const last = s.dots.filter((d) => d.used).pop();
      if (last && last.grade === 'sling') {
        return `Your last tap was a ${Math.round(Math.abs(last.dt) * 1000)}ms SLING — a harder throw down, but a wilder line. Lean a little less.`;
      }
      if (last && last.grade !== 'perfect') {
        return `Your last tap was ${Math.round(Math.abs(last.dt) * 1000)}ms ${last.grade}. Off-time taps hit from a different angle and distance, so the ball flies a different line.`;
      }
      return 'Watch the ring: it closes on the dot at the exact moment the designed path fires it.';
    }
  }

  DL.Game = Game;
  window.addEventListener('DOMContentLoaded', () => new Game());
})(globalThis.DL = globalThis.DL || {});
