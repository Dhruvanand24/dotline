/*
 * DOTLINE — game flow: menu, play loop, results, saves, replays, HUD.
 * Glues Physics + Generator (simulation) + Renderer (visuals) + Input. Contains no physics.
 */
(function (DL) {
  'use strict';

  const SAVE_KEY = 'dotline.save.v3';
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
      // saves from before the tutorial existed: everything moved down one slot
      if (this.save.tutorialShift !== 1) {
        if (Object.keys(this.save.best).length) this.save.selected = (this.save.selected || 0) + 1;
        this.save.tutorialShift = 1;
      }
      // clearing a level unlocks the next — including levels added after it was cleared
      this.levels.forEach((l, i) => { if (this.save.best[l.id]) this.save.unlocked = Math.max(this.save.unlocked, Math.min(this.levels.length, i + 2)); });
      if (/[?&]all\b/.test(location.search)) this.save.unlocked = this.levels.length;
      this.canvas = $('game');
      this.renderer = new DL.Renderer(this.canvas);
      this.input = new DL.Input(this.canvas, (a) => this.onAction(a));
      this.phase = 'menu';          // menu | playing | replay | paused | ending | result
      this.levelIndex = Math.min(this.save.selected || 0, this.save.unlocked - 1);
      this.queue = [];
      this.acc = 0;
      this.last = performance.now();
      this.nextRandom = null;
      this.bindUI();
      this.buildMenu();
      this.showOverlay('menu');
      this.loadAttract();
      window.addEventListener('resize', () => this.renderer.resize());
      document.addEventListener('visibilitychange', () => { if (document.hidden && this.phase === 'playing') this.pause(); });
      requestAnimationFrame((t) => this.frame(t));
      this.prepareRandom();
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
          this.worker = new Worker('js/worker.js?v=17');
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
      const spec = this.specFor(this.levelIndex);
      this.course = DL.Generator.courseFor(spec, this.cfg);
      this.state = DL.Physics.createState(this.course, this.cfg);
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
    }

    buildMenu() {
      const list = $('level-list');
      const random = this.save.mode === 'random';
      list.classList.toggle('hidden', random);
      list.innerHTML = '';
      this.levels.forEach((lv, i) => {
        const locked = i >= this.save.unlocked;
        const best = this.save.best[lv.id];
        const b = document.createElement('button');
        b.className = 'level-btn' + (i === this.levelIndex ? ' selected' : '') + (locked ? ' locked' : '');
        b.disabled = locked;
        b.innerHTML =
          `<span class="lv-num">${this.label(i)}</span>` +
          `<span class="lv-name">${locked ? 'Locked' : lv.name}<small>${locked ? '' : lv.dots + ' dots'}</small></span>` +
          `<span class="lv-best">${best ? fmtMs(best.err) + ' ' + this.dots(best.rating) : locked ? '🔒' : '—'}</span>`;
        b.addEventListener('click', () => { this.levelIndex = i; this.save.selected = i; this.persist(); this.buildMenu(); this.loadAttract(); });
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
      if (this.levels[i].lesson) return 'T';
      return this.levels.slice(0, i).filter((l) => !l.lesson).length + 1;
    }

    dots(rating) { return '●'.repeat(rating || 0) + '○'.repeat(3 - (rating || 0)); }

    showOverlay(id) {
      for (const o of ['menu', 'pause', 'result']) $(o).classList.toggle('hidden', o !== id);
      $('hud').classList.toggle('hidden', !(id === null || id === 'pause' || id === 'result'));
      if (id !== null) $('hint').classList.remove('show');
    }

    persist() {
      try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.save)); } catch (e) { /* storage may be unavailable */ }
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

    startLevel(i, replay) {
      if (i < 0 || i >= this.levels.length) return;
      this.levelIndex = i;
      this.save.selected = i;
      const spec = this.specFor(i);
      this.begin(spec, DL.Generator.courseFor(spec, this.cfg), replay || null);
    }

    begin(spec, course, replay) {
      this.spec = spec;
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
      const best = isRandom ? null : this.save.best[spec.id];
      $('replay-badge').classList.toggle('hidden', !replay);
      $('hud-level-num').textContent = isRandom ? '∞' : this.label(this.levelIndex);
      this.waiting = null;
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
      const best = this.save.best[this.spec.id];
      if (best && best.replay) this.startLevel(this.levelIndex, best.replay);
    }

    pause() {
      if (this.phase !== 'playing' && this.phase !== 'replay') return;
      this.pausedFrom = this.phase;
      this.phase = 'paused';
      this.showOverlay('pause');
    }

    resume() {
      if (this.phase !== 'paused') return;
      this.phase = this.pausedFrom;
      this.last = performance.now();
      this.showOverlay(null);
    }

    toMenu() {
      this.phase = 'menu';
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

    /* ---------------- simulation tick ---------------- */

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
      }
      DL.Physics.step(s);
      for (const ev of s.events) this.renderer.handleEvent(ev, s);
      s.events.length = 0;
      if (s.status !== 'running') {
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
      } else if (this.phase === 'ending') {
        this.endTimer -= dt;
        if (this.endTimer <= 0) this.finishRun();
      } else if (this.phase === 'menu' && this.state) {
        // attract mode: the course plays itself perfectly behind the menu
        this.acc += dt;
        while (this.acc >= fixed) {
          const s = this.state;
          for (const d of s.dots) if (!d.used && !d.expired && s.ball.y >= d.trigY) DL.Physics.fire(s, d);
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
      $('progress-fill').style.transform = `scaleX(${DL.Physics.progress(s)})`;
    }

    lessonHint(s) {
      const P = DL.Physics, d = P.nextDot(s), n = s.dots.length;
      if (this.waiting) {
        return [this.waiting.type === 'pull'
          ? 'Cyan + dots PULL the ball toward them. TAP NOW (anywhere, or Space)!'
          : 'Pink − dots PUSH the ball away. TAP NOW!', true];
      }
      if (!d) return ['That\'s it! Thread through to the FINISH line.', false];
      const live = P.currentDot(s) === d;
      switch (d.id) {
        case 0:
          return [P.timeTo(s, d) > 1.4 ? 'The ball falls on its own. Nothing pushes it sideways… except your taps.'
            : 'A dot! Watch its ring shrink — the game will wait for you this time.', false];
        case 1:
          return [s.t - s.dots[0].usedAt < 1.3 ? 'Yanked toward the dot — and momentum carries it on.'
            : 'Here comes a pink dot. Wait for its ring…', false];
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
          text = d.type === 'pull' ? 'PULL dot (+): tap as the ring closes — the ball is yanked toward the dot.'
            : 'PUSH dot (−): tap as the ring closes — the ball is shoved away from the dot.';
          active = DL.Physics.currentDot(s) === d;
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
        const prev = this.save.best[spec.id];
        if (!prev || err < prev.err) {
          newBest = true;
          this.save.best[spec.id] = { err, time: s.t, perfects: s.perfects, rating: Math.max(rating, prev ? prev.rating : 0), replay: this.record.slice() };
        } else if (rating > prev.rating) prev.rating = rating;
        this.save.unlocked = Math.max(this.save.unlocked, Math.min(this.levels.length, this.levelIndex + 2));
        this.persist();
      }
      this.lastResult = { win, replay: isReplay };
      const best = isRandom ? null : this.save.best[spec.id];

      $('result').classList.toggle('win', win);
      $('result').classList.toggle('fail', !win);
      $('result-title').textContent = isReplay ? (win ? 'Replay complete' : 'Replay ended') : win ? 'Course clear' : (s.status === 'lost' ? 'Lost' : 'Crashed');
      $('result-sub').textContent = (isRandom ? `Random course #${spec.seed}` : (spec.lesson ? spec.name : `Level ${this.label(this.levelIndex)} · ${spec.name}`)) +
        (win ? '' : ` · ${Math.round(DL.Physics.progress(s) * 100)}% through`);
      $('result-time').textContent = win ? fmtMs(err) : '';
      $('result-time').title = 'average timing error';
      $('result-badge').classList.toggle('hidden', !newBest);
      $('result-dots').textContent = win ? this.dots(rating) : '';

      const rows = win ? [
        ['Avg error', fmtMs(err)],
        ['Best', best ? fmtMs(best.err) : '—'],
        ['Perfect', `${s.perfects}/${s.dots.length}`],
        ['Taps', s.inputs],
        ['Time', fmtTime(s.t)],
        ['Dots', s.dots.length]
      ] : [
        ['Dots fired', `${s.fired}/${s.dots.length}`],
        ['Perfect', `${s.perfects}`],
        ['Time', fmtTime(s.t)]
      ];
      $('result-stats').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
      $('result-tip').textContent = win
        ? (rating < 3 ? 'Tip: tap the instant the ring touches the dot — every millisecond bends the line.' : '')
        : this.failTip(s);

      const hasNext = isRandom || (this.levelIndex + 1 < this.levels.length && this.levelIndex + 1 < this.save.unlocked);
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
      if (missed) return 'A dot slipped by unfired. The course was built around its push — tap when its ring closes.';
      const last = s.dots.filter((d) => d.used).pop();
      if (last && last.grade !== 'perfect') {
        return `Your last tap was ${Math.round(Math.abs(last.dt) * 1000)}ms ${last.grade}. Off-time taps hit from a different angle and distance, so the ball flies a different line.`;
      }
      return 'Watch the ring: it closes on the dot at the exact moment the designed path fires it.';
    }
  }

  DL.Game = Game;
  window.addEventListener('DOMContentLoaded', () => new Game());
})(globalThis.DL = globalThis.DL || {});
