/*
 * DOTLINE — sound effects and music. Everything is synthesized with the Web Audio API (no audio
 * files): short envelopes on oscillators and filtered noise, and a step sequencer for the music.
 *
 *   DL.Sfx.unlock()          call from a user gesture (browsers start audio suspended)
 *   DL.Sfx.event(ev, state)  a physics event (fire, release, lap, crash, finish, …)
 *   DL.Sfx.play(name)        a UI sound: 'click', 'swipe', 'rewind', 'start'
 *   DL.Sfx.setEnabled(bool)  sound effects on / off
 *   DL.Music.setEnabled(bool), DL.Music.setMode('menu' | 'play' | 'off')
 *
 * Music: a driving loop per zone (Lantern Deep: A minor synthwave at 140 BPM; Clockwork Spire:
 * D minor at 150 BPM with ticking clock percussion). On the menu it plays muffled and sparse;
 * in a run it opens up with drums and bass.
 */
(function (DL) {
  'use strict';

  let ctx = null, sfxBus = null, musicBus = null, noiseBuf = null;
  let sfxOn = true, theme = 'lantern';

  function init() {
    if (ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.2;
    comp.connect(ctx.destination);
    sfxBus = ctx.createGain(); sfxBus.gain.value = 0.6; sfxBus.connect(comp);
    musicBus = ctx.createGain(); musicBus.gain.value = 0; musicBus.connect(comp);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    Music._init();
    return true;
  }

  // one oscillator voice into `out`: type, frequency (or [from, to] glide), length, volume, start time
  function voice(out, type, freq, len, vol, t, attack) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    const [f0, f1] = Array.isArray(freq) ? freq : [freq, freq];
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + len);
    const atk = attack || 0.004;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + len + 0.03);
    return o;
  }
  // filtered noise burst into `out`
  function hiss(out, ftype, freq, q, len, vol, t) {
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noiseBuf;
    f.type = ftype; f.Q.value = q;
    const [f0, f1] = Array.isArray(freq) ? freq : [freq, freq];
    f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + len);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    src.connect(f); f.connect(g); g.connect(out);
    src.start(t, Math.random() * 0.5); src.stop(t + len + 0.03);
  }
  const tone = (type, freq, len, vol, delay, attack) => ctx && voice(sfxBus, type, freq, len, vol, ctx.currentTime + (delay || 0), attack);
  const noise = (ftype, freq, q, len, vol, delay) => ctx && hiss(sfxBus, ftype, freq, q, len, vol, ctx.currentTime + (delay || 0));
  const semis = (base, n) => base * Math.pow(2, n / 12);
  const clock = () => theme === 'clockwork';

  // a struck bell: a few inharmonic sine partials that ring down (warm, not tinny)
  function bell(f, vol, len, delay) {
    tone('sine', f, len, vol, delay, 0.002);
    tone('sine', f * 2.01, len * 0.6, vol * 0.35, delay, 0.002);
    tone('sine', f * 3.01, len * 0.35, vol * 0.12, delay, 0.002);
  }

  const SOUNDS = {
    // a tap: a clean pluck — up for pulls, down for pushes; perfect taps chime higher with flow
    fire(ev, s) {
      const d = ev.dot, flow = (s && s.flow) || 0;
      if (d.type === 'orbit') return SOUNDS.catch();
      if (d.type === 'release') {   // (the whoosh comes with the 'release' event) a clean let-go rings
        if (ev.grade === 'perfect') bell(clock() ? 1175 : 1047, 0.14, 0.45, 0.02);
        return;
      }
      const up = d.type === 'pull';
      tone('sine', up ? [392, 587] : [523, 349], 0.14, 0.3, 0, 0.003);
      tone('triangle', up ? [784, 1175] : [1047, 698], 0.08, 0.06, 0, 0.003);
      if (ev.grade === 'perfect') {
        const n = semis(880, [0, 3, 5, 7, 10, 12][Math.min(5, flow)]);
        bell(n, 0.16, 0.4, 0.015);
      } else if (ev.grade === 'sling') {
        noise('lowpass', [3000, 400], 0.7, 0.25, 0.22);
        tone('sine', [160, 70], 0.22, 0.35);
      }
    },
    // latching onto a pendulum: a soft low bell (the Spire's is a deeper, brassier gong)
    catch() {
      if (clock()) { bell(294, 0.22, 0.6); noise('bandpass', 2400, 3, 0.03, 0.08); }
      else bell(392, 0.2, 0.55);
    },
    // letting go: an airy whoosh rising along the throw
    release() {
      noise('bandpass', [500, 2600], 1.4, 0.2, 0.2);
      tone('sine', [330, 660], 0.16, 0.12);
    },
    // a lap without letting go (Zone 2): a soft tick-tock
    lap() {
      noise('bandpass', 2600, 6, 0.03, 0.22);
      noise('bandpass', 1900, 6, 0.03, 0.18, 0.13);
    },
    flow(ev) {
      const n = semis(660, ev.flow * 4);
      tone('sine', n, 0.22, 0.12);
      tone('sine', n * 1.5, 0.22, 0.07, 0.06);
    },
    'flow-lost'(ev) { if (ev.prev >= 2) tone('sine', [440, 260], 0.28, 0.1); },
    expire() { tone('sine', [220, 150], 0.18, 0.18); },
    miss() { tone('sine', 260, 0.05, 0.06); },
    charge() { for (let k = 0; k < 4; k++) tone('sine', semis(988, k * 4), 0.28, 0.08, k * 0.05); },
    // crash: a heavy, short impact — sub drop, a body thump and a dark burst, no harsh hiss
    crash() {
      tone('sine', [110, 32], 0.55, 0.65, 0, 0.002);
      tone('triangle', [220, 55], 0.18, 0.3, 0, 0.002);
      noise('lowpass', [1400, 120], 0.5, 0.35, 0.35);
      tone('sine', [520, 130], 0.4, 0.07, 0.04);   // the light going out
      Music.duck(1.2);
    },
    lost() { tone('sine', [300, 90], 0.6, 0.3); Music.duck(1.2); },
    finish() {
      const base = clock() ? 392 : 523;
      [0, 4, 7, 12].forEach((n, k) => bell(semis(base, n), 0.13, 0.6, k * 0.08));
    },
    // UI
    click() { tone('sine', 880, 0.05, 0.1); },
    swipe() { noise('bandpass', [700, 2200], 2, 0.15, 0.14); },
    start() { tone('sine', [440, 880], 0.16, 0.14); },
    rewind() { noise('bandpass', [2800, 400], 1.2, 0.4, 0.18); tone('sine', [880, 330], 0.4, 0.1); }
  };

  /* ---------------- music: a 16-step sequencer per zone ---------------- */

  const N = (name) => {   // note name → frequency ('A2', 'C#4' …)
    const m = /^([A-G])(#|b)?(-?\d)$/.exec(name);
    const base = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 }[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
    return 440 * Math.pow(2, (base + (m[3] - 4) * 12) / 12);
  };
  // chord = [root (bass), chord tones for the arp]
  const SONGS = {
    lantern: {
      bpm: 140,
      chords: [['A1', ['A3', 'C4', 'E4', 'A4']], ['F1', ['F3', 'A3', 'C4', 'F4']], ['C2', ['G3', 'C4', 'E4', 'G4']], ['G1', ['G3', 'B3', 'D4', 'G4']]],
      arp: [0, 1, 2, 3, 2, 1, 0, 2, 0, 1, 2, 3, 3, 2, 1, 2],
      bass: [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 1],          // 8ths & 16ths, octave jumps on 2s
      lead: 'triangle', bassWave: 'sawtooth', tick: false
    },
    clockwork: {
      bpm: 150,
      chords: [['D2', ['D4', 'F4', 'A4', 'D5']], ['Bb1', ['D4', 'F4', 'Bb4', 'D5']], ['C2', ['C4', 'E4', 'G4', 'C5']], ['A1', ['C#4', 'E4', 'A4', 'C#5']]],
      arp: [0, 2, 1, 3, 0, 2, 1, 3, 3, 1, 2, 0, 3, 1, 2, 0],
      bass: [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0],
      lead: 'square', bassWave: 'sawtooth', tick: true
    }
  };

  const Music = {
    on: true, mode: 'off', step: 0, next: 0, timer: null, filter: null, delay: null, gainTarget: 0,
    _init() {
      // music chain: voices → lowpass (opens up in a run) → bus; the arp also feeds a soft echo
      this.filter = ctx.createBiquadFilter();
      this.filter.type = 'lowpass'; this.filter.frequency.value = 900; this.filter.Q.value = 0.7;
      this.filter.connect(musicBus);
      this.delay = ctx.createDelay(1);
      const fb = ctx.createGain(); fb.gain.value = 0.32;
      const wet = ctx.createGain(); wet.gain.value = 0.35;
      this.delay.connect(fb); fb.connect(this.delay); this.delay.connect(wet); wet.connect(this.filter);
      if (this.mode !== 'off') this._run();
    },
    setEnabled(on) { this.on = !!on; this._apply(); },
    setMode(mode) { if (mode === this.mode) return; this.mode = mode; this._apply(); },
    duck(sec) {   // a crash: the music drops away, then comes back
      if (!ctx || !this.on) return;
      const t = ctx.currentTime, g = musicBus.gain;
      g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(0.0001, t + 0.08);
      g.linearRampToValueAtTime(this.gainTarget, t + 0.08 + sec);
    },
    _apply() {
      if (!ctx) return;
      const play = this.mode === 'play', live = this.on && this.mode !== 'off';
      this.gainTarget = live ? (play ? 0.34 : 0.22) : 0;
      const t = ctx.currentTime;
      musicBus.gain.cancelScheduledValues(t);
      musicBus.gain.setTargetAtTime(this.gainTarget, t, 0.25);
      this.filter.frequency.setTargetAtTime(play ? 9000 : 1100, t, 0.3);
      if (live) this._run(); else this._halt();
    },
    _run() {
      if (this.timer) return;
      this.next = ctx.currentTime + 0.05;
      this.timer = setInterval(() => this._schedule(), 25);
    },
    _halt() {
      if (!this.timer) return;
      // let the tail ring out, then stop scheduling
      setTimeout(() => { if (!(this.on && this.mode !== 'off')) { clearInterval(this.timer); this.timer = null; } }, 600);
    },
    _schedule() {
      const song = SONGS[theme] || SONGS.lantern, dt = 60 / song.bpm / 4;
      while (this.next < ctx.currentTime + 0.12) {
        this._step(song, this.step, this.next, dt);
        this.step = (this.step + 1) % 64;
        this.next += dt;
      }
    },
    _step(song, step, t, dt) {
      const play = this.mode === 'play', s = step % 16;
      const [root, tones] = song.chords[Math.floor(step / 16) % song.chords.length];
      const F = this.filter;
      // pad: the chord, held for the bar
      if (s === 0) for (const n of tones.slice(0, 3)) voice(F, 'triangle', N(n) / 2, dt * 16, 0.035, t, 0.25);
      // arp: 16ths through the chord tones, into the echo
      voice(this.delay, song.lead, N(tones[song.arp[s]]), dt * 0.9, play ? 0.035 : 0.03, t);   // echo send
      voice(F, song.lead, N(tones[song.arp[s]]), dt * 0.9, play ? 0.045 : 0.035, t);
      if (!play) return;   // the menu gets only pad and arp
      // drums: four-on-the-floor kick, claps on 2 and 4, offbeat hats
      if (s % 4 === 0) { voice(F, 'sine', [150, 45], 0.18, 0.55, t, 0.002); }
      if (s === 4 || s === 12) hiss(F, 'bandpass', 1500, 0.9, 0.12, 0.22, t);
      if (s % 2 === 1 || (s % 4 === 2)) hiss(F, 'highpass', song.tick ? 6000 : 8000, 1, s % 4 === 2 ? 0.05 : 0.025, s % 4 === 2 ? 0.1 : 0.05, t);
      // clockwork: a ticking woodblock on every 8th
      if (song.tick && s % 2 === 0) hiss(F, 'bandpass', s % 4 === 0 ? 2600 : 1900, 8, 0.03, 0.12, t);
      // bass: driving 16ths following the bar's root, octave up on accents
      if (song.bass[s]) {
        const f = N(root) * (s % 8 === 6 ? 2 : 1);
        const o = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
        o.type = song.bassWave; o.frequency.value = f;
        lp.type = 'lowpass'; lp.Q.value = 6;
        lp.frequency.setValueAtTime(1400, t); lp.frequency.exponentialRampToValueAtTime(220, t + dt * 1.6);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + dt * 1.8);
        o.connect(lp); lp.connect(g); g.connect(F);
        o.start(t); o.stop(t + dt * 2);
      }
    }
  };

  DL.Sfx = {
    unlock() {
      if (!init()) return;
      if (ctx.state === 'suspended') ctx.resume();
      Music._apply();
    },
    setEnabled(on) { sfxOn = !!on; },
    get enabled() { return sfxOn; },
    setTheme(name) { theme = name === 'clockwork' ? 'clockwork' : 'lantern'; },
    event(ev, s) {
      if (!sfxOn || !ctx || ctx.state !== 'running') return;
      const f = SOUNDS[ev.type];
      if (f) f(ev, s);
    },
    play(name) {
      if (!sfxOn || !ctx || ctx.state !== 'running') return;
      const f = SOUNDS[name];
      if (f) f();
    }
  };
  DL.Music = {
    setEnabled(on) { Music.setEnabled(on); },
    setMode(m) { Music.setMode(m); },
    get enabled() { return Music.on; }
  };
})(globalThis.DL = globalThis.DL || {});
