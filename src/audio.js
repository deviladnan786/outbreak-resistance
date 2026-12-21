/**
 * Audio Engine (Web Audio API) — REAL recorded sounds + procedural fallback.
 * Real MP3 samples live in assets/audio/ (zombie voices: Stable Audio,
 * commercial licence incl. games; other SFX SoundBible CC-BY 3.0 — see
 * assets/audio/AUDIO_CREDITS.txt). Samples are fetched
 * and decoded into buffers on first user interaction (autoplay policy).
 * If a sample fails to load, the method falls back to the old synth so the
 * game never goes silent.
 */
const AUDIO_SAMPLES = {
  gunshot: 'assets/audio/gunshot.mp3',
  hitTick: 'assets/audio/hit_tick.mp3',
  hurt: 'assets/audio/player_hurt.mp3', // v3.67 Zakariya pick A (MrFossy CC0)
  playerDeath: 'assets/audio/player_death.mp3', // v3.67 pick new3 (MrFossy CC0)
  // v3.42 — per-type zombie voices (ear-passed set): common / boss / girl.
  commonIdle1: 'assets/audio/zombie_common_idle1.mp3',
  commonIdle2: 'assets/audio/zombie_common_idle2.mp3',
  commonAttack: 'assets/audio/zombie_common_attack.mp3',
  commonDeath: 'assets/audio/zombie_common_death.mp3',
  bossIdle1: 'assets/audio/zombie_boss_idle1.mp3',
  bossIdle2: 'assets/audio/zombie_boss_idle2.mp3',
  bossAttack: 'assets/audio/zombie_boss_attack.mp3',
  bossDeath: 'assets/audio/zombie_boss_death.mp3',
  girlIdle1: 'assets/audio/zombie_girl_idle1.mp3',
  girlIdle2: 'assets/audio/zombie_girl_idle2.mp3',
  girlAttack: 'assets/audio/zombie_girl_attack.mp3',
  girlDeath: 'assets/audio/zombie_girl_death.mp3',
  // v3.91 — jalte zombie ki cheekh (Zakariya ear picks, Freesound CC0):
  // aam zombie cheekh1 lambi / cheekh4 chhoti baari-baari, boss cheekh5.
  burnScream1: 'assets/audio/zombie_burning_scream1.mp3',
  burnScream4: 'assets/audio/zombie_burning_scream4.mp3',
  bossBurnScream5: 'assets/audio/zombie_boss_burning_scream5.mp3',
  punch: 'assets/audio/melee_punch.mp3',
  // v3.64 — REAL recorded thunder (Freesound CC0, see AUDIO_CREDITS):
  // distance-matched to the bolt — near kadak / mid / far goonj.
  thunderNear: 'assets/audio/thunder_near.mp3',
  thunderMid: 'assets/audio/thunder_mid.mp3',
  thunderFar: 'assets/audio/thunder_far.mp3'
};

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.masterGain = null;
    this.buffers = {}; // name -> AudioBuffer (decoded real samples)
    this._zombieVoices = new Map(); // v3.43: zombie -> {src, gain} looping idle groan
    this._voiceSets = {
      common: { idle: ['commonIdle1', 'commonIdle2'], attack: ['commonAttack'], death: ['commonDeath'] },
      boss: { idle: ['bossIdle1', 'bossIdle2'], attack: ['bossAttack'], death: ['bossDeath'] },
      girl: { idle: ['girlIdle1', 'girlIdle2'], attack: ['girlAttack'], death: ['girlDeath'] }
    };
    this._voiceIdx = {}; // anti-repeat rotation per set+state
    // v3.22 — home-screen theme music (synthesized, no audio file).
    this._menuMusic = null;
    this._music = null;
    this._musicBuffers = {};
    this._musicRaw = {}; // name -> Promise<ArrayBuffer> (fetched pre-gesture)
    this._menuMusicEnabled = true;
    this._samplesStarted = false;
    this._samplesSettled = new Set(); // v3.65 thunder loading-set gate
    // v3.65: music preload ek tick baad — tab tak zombies.js ki shared
    // load queue ban chuki hogi, music bhi usi cap-3 queue se jayega
    // (pehle 18 sample + 3 music + 6 FBX ek saath connection tod rahe the).
    setTimeout(() => this.preloadMusic(), 0);
    this.initOnInteraction();
  }

  // Create the AudioContext on first user interaction (autoplay policy).
  // Split out so the match-start path can ensure audio exists too.
  ensureContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    }
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return null;
    this.ctx = new AudioContext();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.setValueAtTime(0.35, this.ctx.currentTime);
    // v3.90: blast awaaz ka buffer loading ke time hi bana lo,
    // blast ke pal loop na chale (freeze fix)
    setTimeout(() => { try { this._makeExplosionBuffer(); } catch (e) {} }, 50);
    // v3.43: limiter so many simultaneous zombie voices don't clip.
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.setValueAtTime(-18, this.ctx.currentTime);
    comp.knee.setValueAtTime(18, this.ctx.currentTime);
    comp.ratio.setValueAtTime(8, this.ctx.currentTime);
    comp.attack.setValueAtTime(0.003, this.ctx.currentTime);
    comp.release.setValueAtTime(0.25, this.ctx.currentTime);
    this.masterGain.connect(comp);
    comp.connect(this.ctx.destination);
    this.loadSamples();
    this._decodeMusic();
    return this.ctx;
  }

  initOnInteraction() {
    // v3.52 mobile: keep retrying unlock on EVERY gesture until the
    // context is actually running (old code removed listeners after the
    // first tap even if resume() was rejected/pending -> music never
    // started on some phones). touchstart/touchend included: iOS Safari
    // pointerdown alone is unreliable for audio unlock.
    const unlock = () => {
      if (!this.ctx) {
        this.ensureContext();
        if (!window.game || !window.game._matchStarted) this.startMenuMusic();
        else this.stopMenuMusic(0.2);
      }
      if (!this.ctx) return;
      const kick = () => {
        if (this.ctx.state !== 'running') return;
        for (const ev of ['pointerdown','touchstart','touchend','click','keydown'])
          window.removeEventListener(ev, unlock);
        // Match already started but music never began (unlock was late):
        // start it now, fade-in handled in startGameMusic.
        if (window.game && window.game._matchStarted && !this._music) this.startGameMusic();
      };
      if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') {
        const p = this.ctx.resume();
        if (p && p.then) p.then(kick).catch(() => {});
      }
      kick();
    };
    for (const ev of ['pointerdown','touchstart','touchend','click','keydown'])
      window.addEventListener(ev, unlock, { passive: true });
    // Returning from background / screen lock suspends iOS audio.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    });
  }

  // Fetch + decode every real sample. Failures are silent (synth fallback).
  // v3.65: sab shared load queue se (cap 3 total) — thunder pehle
  // (priority 2, loading set me hai), baki samples priority 3.
  loadSamples() {
    if (this._samplesStarted) return;
    this._samplesStarted = true;
    for (const [name, url] of Object.entries(AUDIO_SAMPLES)) {
      const prio = (name.startsWith('thunder') || name==='hurt' || name==='playerDeath' || name.includes('urnScream')) ? 2 : 3; // v3.91 cheekh bhi loading set
      const get = window.__queuedFetch
        ? window.__queuedFetch(url, prio)
        : fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); });
      get.then((buf) => this.ctx.decodeAudioData(buf))
        .then((audioBuf) => { this.buffers[name] = audioBuf; })
        .catch(() => { /* keep synth fallback */ })
        .then(() => { this._samplesSettled.add(name); });
    }
  }
  // v3.65 loading gate: teeno thunder settled (load ya fail+synth
  // fallback) tabhi match — thunder match ke beech download nahi hoga.
  thunderSettled() {
    return ['thunderNear', 'thunderMid', 'thunderFar']
      .every((n) => this._samplesSettled.has(n));
  }
  thunderSettledCount() {
    return ['thunderNear', 'thunderMid', 'thunderFar']
      .filter((n) => this._samplesSettled.has(n)).length;
  }
  // v3.67 player voice loading set (hurt + death settled tabhi match)
  playerVoiceSettled() {
    return ['hurt', 'playerDeath'].every((n) => this._samplesSettled.has(n));
  }
  playerVoiceSettledCount() {
    return ['hurt', 'playerDeath'].filter((n) => this._samplesSettled.has(n)).length;
  }
  // v3.91 jalti cheekh loading set (teeno settled tabhi match —
  // cheekh match ke beech download nahi hogi)
  burningScreamSettled() {
    return ['burnScream1', 'burnScream4', 'bossBurnScream5']
      .every((n) => this._samplesSettled.has(n));
  }
  burningScreamSettledCount() {
    return ['burnScream1', 'burnScream4', 'bossBurnScream5']
      .filter((n) => this._samplesSettled.has(n)).length;
  }
  // v3.67 player hurt voice — zombie hit par, 0.8s cooldown (spam nahi)
  playHurt() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    if (this._lastHurtAt && now - this._lastHurtAt < 0.8) return;
    this._lastHurtAt = now;
    this.playSample('hurt', 0.95);
  }
  // v3.67 player death voice — marne par ek baar
  playPlayerDeath() {
    if (this._playerDeathPlayed) return;
    this._playerDeathPlayed = true;
    this.playSample('playerDeath', 1.0);
  }

  // Play a decoded real sample through the master gain. Returns true if played.
  playSample(name, volume = 1, delay = 0, pan = 0) {
    if (!this.ctx || !this.enabled) return false;
    const buf = this.buffers[name];
    if (!buf) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    const at = this.ctx.currentTime + Math.max(0, delay || 0);
    g.gain.setValueAtTime(Math.max(0, Math.min(1, volume)), at);
    src.connect(g);
    // v3.93: direction — awaaz usi taraf se aaye jidhar zombie hai
    // (left wala left kaan, right wala right kaan), lage munh se
    // nikal rahi hai. StereoPanner na ho to seedha master.
    if (pan && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), at);
      g.connect(p);
      p.connect(this.masterGain);
    } else {
      g.connect(this.masterGain);
    }
    src.start(at);
    return true;
  }


  // ================================================================
  // v3.44 — ADAPTIVE GAME MUSIC. A tension (normal), B battle (horde
  // close), boss (boss alive). LOW background gain under zombie
  // voices/gun/attack; crossfades; ducks on gunfire. Files are loops
  // with baked crossfade loop points (tension/battle 57s; v3.47 boss =
  // Pro 4 symphonic metal, 52s seamless loop, no sudden end — loops
  // while boss alive, stops on boss death -> battle/tension per
  // zombies.js v3.46 logic), loaded lazily at match start.
  // ================================================================
  // v3.53 — MUSIC PRELOAD: fetch the 3 loops at page load (no gesture
  // needed for fetch), decode as soon as a context exists (menu START
  // click). Before this, startGameMusic fetched+decoded ~2 MB at match
  // start: the 2.5s fade ramp ran while the files were still
  // downloading, so the track entered at FULL volume seconds later
  // (sudden start on laptop + mobile), and if zombies were already
  // near, battle was the first music heard instead of tension.
  preloadMusic() {
    const files = { tension: 'assets/audio/music_tension.mp3', battle: 'assets/audio/music_battle.mp3', boss: 'assets/audio/music_boss.mp3' };
    this._musicFiles = files;
    for (const [name, url] of Object.entries(files)) {
      if (this._musicRaw[name]) continue;
      // v3.65: shared queue (retry/backoff queue ke andar hai)
      const attempt = () => window.__queuedFetch
        ? window.__queuedFetch(url, 3)
        : fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); });
      this._musicRaw[name] = attempt();
      this._musicRaw[name].catch(() => {}); // decoded later; avoid unhandled rejection
    }
  }
  _decodeMusic() {
    if (!this.ctx) return;
    for (const name of Object.keys(this._musicFiles || {})) {
      if (this._musicBuffers[name] || !this._musicRaw[name]) continue;
      this._musicRaw[name]
        .then(buf => this.ctx.decodeAudioData(buf.slice(0)))
        .then(audioBuf => { this._musicBuffers[name] = audioBuf; })
        .catch(() => {});
    }
  }
  // v3.53 — THE fade-in, used by EVERY music start path (first unlock,
  // refresh, match start, restart): gain starts at 0 and ramps to the
  // low background level over 3s, beginning when the first track
  // actually starts sounding — never at fetch time, never bypassed.
  _fadeMusicIn() {
    const m = this._music; if (!m || !m.master || !this.ctx || m.fadeStarted) return;
    m.fadeStarted = true;
    const now = this.ctx.currentTime;
    const target = this.enabled ? 0.22 : 0;
    m.master.gain.cancelScheduledValues(now);
    m.master.gain.setValueAtTime(0, now);
    m.master.gain.linearRampToValueAtTime(target, now + 3.0);
    m.fadeDoneAt = now + 3.0;
    // A combat state requested during the fade applies only after it,
    // as a smooth crossfade — tension always fades in first.
    if (m.pendingState && m.pendingState !== 'tension') {
      const st = m.pendingState; m.pendingState = null;
      setTimeout(() => { if (this._music === m) this.setMusicState(st, true); }, 3100);
    }
  }
  startGameMusic() {
    if (!this.ctx) this.ensureContext();
    if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    if (!this.ctx) return;
    if (this._music) { // restart path: same fade rules, no sudden jump
      if (!this._music.fadeStarted) this._fadeMusicIn();
      this.setMusicState('tension', true);
      return;
    }
    this.preloadMusic(); this._decodeMusic();
    this._music = { tracks: {}, state: 'tension', since: 0, master: null, fadeStarted: false, fadeDoneAt: 0, pendingState: null };
    const m = this._music;
    const master = this.ctx.createGain();
    master.gain.setValueAtTime(0, this.ctx.currentTime); // silent until _fadeMusicIn
    master.connect(this.masterGain);
    m.master = master;
    for (const name of Object.keys(this._musicFiles)) {
      const start = (buf) => {
        if (this._music !== m || m.tracks[name]) return;
        const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(name === m.state ? 1 : 0, this.ctx.currentTime);
        src.connect(g); g.connect(master); src.start();
        m.tracks[name] = { src, gain: g };
        // Fade begins when tension (the normal state) first sounds.
        // If tension somehow fails but another track lands, fade that
        // in instead of staying silent — still from gain 0.
        if (name === 'tension') this._fadeMusicIn();
        else if (!m.fadeStarted && !this._musicBuffers.tension) {
          setTimeout(() => { if (this._music === m && !m.tracks.tension) this._fadeMusicIn(); }, 4000);
        }
      };
      if (this._musicBuffers[name]) start(this._musicBuffers[name]);
      else if (this._musicRaw[name]) {
        this._musicRaw[name]
          .then(buf => this.ctx.decodeAudioData(buf.slice(0)))
          .then(audioBuf => { this._musicBuffers[name] = audioBuf; start(audioBuf); })
          .catch(() => { delete this._musicRaw[name]; this.preloadMusic(); });
      }
    }
  }
  setMusicState(state, force) {
    const m = this._music; if (!m || !this.ctx) return;
    const now = this.ctx.currentTime;
    // v3.53: before/during the fade-in, queue combat states — tension
    // fades in first, then a smooth crossfade. Never sudden.
    if (!m.fadeStarted || now < m.fadeDoneAt) {
      if (state !== 'tension') m.pendingState = state;
      return;
    }
    if (!force && state === m.state) return;
    if (!force && now - m.since < 10) return; // v3.45 min hold 10s: no flip-flop
    m.state = state; m.since = now;
    for (const [name, t] of Object.entries(m.tracks)) {
      t.gain.gain.cancelScheduledValues(now);
      t.gain.gain.setTargetAtTime(name === state ? 1 : 0, now, force ? 0.35 : 1.2); // smooth crossfade, never a cut
    }
    // NOTE: master gain is NOT touched here — v3.52 set it straight to
    // 0.22, which could jump volume mid-fade (sudden start).
  }
  duckMusic() {
    const m = this._music; if (!m || !m.master || !this.ctx) return;
    const now = this.ctx.currentTime, base = this.enabled ? 0.22 : 0;
    if (!m.fadeStarted || now < m.fadeDoneAt) return; // never fight the fade-in ramp
    m.master.gain.cancelScheduledValues(now);
    m.master.gain.setTargetAtTime(base * 0.75, now, 0.03); // v3.45 gentler duck
    m.master.gain.setTargetAtTime(base, now + 0.25, 0.35);
  }
  stopGameMusic() {
    const m = this._music; if (!m) return; this._music = null;
    if (!this.ctx) return; const now = this.ctx.currentTime;
    if (m.master) { m.master.gain.cancelScheduledValues(now); m.master.gain.setTargetAtTime(0, now, 0.4); }
    setTimeout(() => { for (const t of Object.values(m.tracks)) { try { t.src.stop(); t.src.disconnect(); t.gain.disconnect(); } catch (_) {} } if (m.master) m.master.disconnect(); }, 1600);
  }

  // v3.43: old background ambient/groan loop REMOVED (Zakariya: game
  // start par purani groan/music nahi chahiye). Kept as a no-op so any
  // stale caller can never restart it.
  startAmbient() { /* removed in v3.43 */ }

  // ================================================================
  // v3.22 — HOME SCREEN THEME MUSIC (fully synthesized, no audio file,
  // no licensing risk). Mood: zombie-apocalypse — dark, atmospheric,
  // tense but beautiful. Slow minor-key pad chords (Am – F – Dm – E,
  // 4s each), a sparse haunting A-minor-pentatonic melody through a
  // feedback delay, and a low sub pulse. A 16s loop driven by a
  // lookahead scheduler, so it loops seamlessly. Quiet (tasteful).
  // Starts on first user interaction (autoplay policy); fades out when
  // the match starts (stopMenuMusic) and the ambient drone takes over.
  // ================================================================
  startMenuMusic() {
    if (!this.ctx || this._menuMusic || !this._menuMusicEnabled) return;
    const ctx = this.ctx;
    const musicGain = ctx.createGain();
    musicGain.gain.setValueAtTime(0, ctx.currentTime);
    musicGain.gain.linearRampToValueAtTime(this.enabled ? 0.12 : 0, ctx.currentTime + 2.5); // v3.53 fade-in, no sudden start
    musicGain.connect(this.masterGain);
    // Feedback delay for the melody — space and haunt.
    const delay = ctx.createDelay(1.0);
    delay.delayTime.setValueAtTime(0.42, ctx.currentTime);
    const fb = ctx.createGain();
    fb.gain.setValueAtTime(0.35, ctx.currentTime);
    const wet = ctx.createGain();
    wet.gain.setValueAtTime(0.5, ctx.currentTime);
    delay.connect(fb); fb.connect(delay);
    delay.connect(wet); wet.connect(musicGain);
    this._menuMusic = {
      gain: musicGain, delay, fb, wet,
      timer: null, step: 0, nextTime: ctx.currentTime + 0.1, padNodes: [], fadeDoneAt: ctx.currentTime + 2.5
    };
    this._menuMusic.timer = setInterval(() => this._menuMusicTick(), 200);
    console.log('[Audio] Menu theme started.');
  }

  _menuMusicTick() {
    const m = this._menuMusic;
    if (!m || !this.ctx) return;
    const ctx = this.ctx;
    // Respect the mute toggle live (the settings checkbox assigns
    // soundEngine.enabled directly).
    if (!m.fadeDoneAt || ctx.currentTime >= m.fadeDoneAt) m.gain.gain.setTargetAtTime(this.enabled ? 0.12 : 0, ctx.currentTime, 0.1); // v3.53: don't override fade-in
    // If the tab was throttled, skip missed steps instead of bursting.
    if (m.nextTime < ctx.currentTime - 0.1) m.nextTime = ctx.currentTime + 0.1;
    // Schedule ahead so the loop never gaps.
    while (m.nextTime < ctx.currentTime + 0.6) {
      this._menuMusicScheduleStep(m.step, m.nextTime);
      m.step = (m.step + 1) % 32;
      m.nextTime += 0.5;
    }
  }

  _menuMusicScheduleStep(step, t) {
    const m = this._menuMusic;
    if (!m) return;
    const ctx = this.ctx;
    // Chord progression: Am – F – Dm – E, one chord per 8 steps (4s).
    const CHORDS = [
      [110.00, 130.81, 164.81], // Am
      [87.31, 110.00, 130.81],  // F
      [73.42, 87.31, 110.00],   // Dm
      [82.41, 103.83, 123.47]   // E (harmonic-minor tension)
    ];
    if (step % 8 === 0) {
      // Release the previous chord's nodes (their 4.6s life is nearly
      // over; the new chord's attack masks the cut) — keeps the node
      // list bounded on a long menu session.
      for (const n of m.padNodes) { try { if (n.disconnect) n.disconnect(); } catch (_) { /* noop */ } }
      m.padNodes = [];
      const chord = CHORDS[(step / 8) | 0];
      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(750, t);
      filt.connect(m.gain);
      m.padNodes.push(filt);
      for (let i = 0; i < chord.length; i++) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(chord[i], t);
        osc.detune.setValueAtTime(i % 2 === 0 ? -4 : 4, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.14, t + 1.5);
        g.gain.setValueAtTime(0.14, t + 2.5);
        g.gain.linearRampToValueAtTime(0, t + 4.5);
        osc.connect(g); g.connect(filt);
        osc.start(t); osc.stop(t + 4.6);
        m.padNodes.push(osc, g);
      }
    }
    // Sparse haunting melody (A minor pentatonic) — one note per phrase.
    const MELODY = [0, 0, 659.25, 0, 0, 0, 523.25, 0, 0, 0, 440.00, 0, 0, 0, 392.00, 0, 0, 0, 659.25, 0, 0, 0, 587.33, 0, 0, 0, 523.25, 0, 0, 0, 440.00, 0];
    const note = MELODY[step];
    if (note) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.05);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.4);
      osc.connect(g); g.connect(m.gain); g.connect(m.delay);
      osc.start(t); osc.stop(t + 1.5);
    }
    // Low sub pulse every 4s (offset by half a bar from the chord).
    if (step % 8 === 4) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(55, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.3, t + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
      osc.connect(g); g.connect(m.gain);
      osc.start(t); osc.stop(t + 1.0);
    }
  }

  // Fade the theme out (match start) and tear the scheduler down.
  stopMenuMusic(fadeSec = 1.5) {
    const m = this._menuMusic;
    if (!m) return;
    this._menuMusic = null;
    // v3.53: stray copy-paste removed — this used to null _music and
    // _musicBuffers, wiping preloaded music if called after
    // startGameMusic (unlock path) and forcing a late re-fetch.
    if (m.timer) clearInterval(m.timer);
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    m.gain.gain.setTargetAtTime(0, t, Math.max(0.1, fadeSec / 3));
    const nodes = m.padNodes.slice();
    const delay = m.delay;
    const gain = m.gain;
    setTimeout(() => {
      try {
        for (const n of nodes) { try { if (n.stop) n.stop(); } catch (_) { /* already stopped */ } if (n.disconnect) n.disconnect(); }
        if (delay) delay.disconnect();
        if (gain) gain.disconnect();
      } catch (_) { /* teardown best-effort */ }
    }, fadeSec * 1000 + 300);
  }

  // Menu-music mute toggle (Settings). Off stops the theme; on restarts
  // it if the menu is still showing.
  setMenuMusicEnabled(on) {
    this._menuMusicEnabled = !!on;
    if (!on) {
      this.stopMenuMusic(0.5);
    } else if (this.ctx && (!window.game || !window.game._matchStarted)) {
      this.startMenuMusic();
    }
  }

  // Map a zombie typeKey to its voice set: skeleton = boss,
  // zombiegirl = girl, everything else (walker/prisoner/romero/
  // parasite) shares the common voice, like real games.
  _voiceSet(typeKey) {
    if (typeKey === 'skeleton' || typeKey === 'boss') return 'boss';
    if (typeKey === 'zombiegirl' || typeKey === 'girl') return 'girl';
    return 'common';
  }

  // Rotate variations so the same take never repeats back to back.
  _nextVoice(typeKey, state) {
    const set = this._voiceSets[this._voiceSet(typeKey)][state];
    const key = this._voiceSet(typeKey) + ':' + state;
    const i = (this._voiceIdx[key] || 0) % set.length;
    this._voiceIdx[key] = i + 1;
    return set[i];
  }

  // ================================================================
  // v3.43 — PER-ZOMBIE VOICES. Every zombie has its OWN looping idle
  // groan node with its own gain (volume by ITS distance to player),
  // so all nearby zombies are heard simultaneously. Attack/death are
  // independent one-shot sources: one zombie attacking never stops
  // another zombie's groan or attack. Death stops only that zombie.
  // ================================================================
  syncZombieGroans(entries) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    // Nearest/loudest 8 only, so a big horde doesn't turn to mud.
    const audible = (entries || [])
      .filter((e) => e && e.zombie && e.volume > 0.02)
      .sort((x, y) => y.volume - x.volume)
      .slice(0, 8);
    const keep = new Set(audible.map((e) => e.zombie));
    // Stop groans for zombies no longer audible / dead / removed.
    for (const [zombie, node] of Array.from(this._zombieVoices.entries())) {
      if (!keep.has(zombie)) this._stopZombieGroan(zombie, node);
    }
    for (const e of audible) {
      let node = this._zombieVoices.get(e.zombie);
      if (!node) {
        const name = this._nextVoice(e.typeKey, 'idle');
        const buf = this.buffers[name];
        if (!buf) continue; // sample still loading; retry next sync
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0, now);
        src.connect(gain);
        gain.connect(this.masterGain);
        // Random start offset so zombies don't groan in unison.
        try { src.start(0, Math.random() * Math.max(0, buf.duration - 0.5)); }
        catch (_) { src.start(); }
        node = { src, gain };
        this._zombieVoices.set(e.zombie, node);
      }
      const target = this.enabled ? Math.min(1, e.volume) * 0.65 : 0;
      node.gain.gain.setTargetAtTime(target, now, 0.15);
    }
  }

  _stopZombieGroan(zombie, node) {
    node = node || this._zombieVoices.get(zombie);
    if (!node) return;
    this._zombieVoices.delete(zombie);
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    try {
      node.gain.gain.cancelScheduledValues(now);
      node.gain.gain.setTargetAtTime(0, now, 0.05);
      node.src.stop(now + 0.25);
    } catch (_) { /* already stopped */ }
    setTimeout(() => { try { node.src.disconnect(); node.gain.disconnect(); } catch (_) {} }, 400);
  }

  stopZombieVoice(zombie) { this._stopZombieGroan(zombie); }

  stopAllZombieVoices() {
    for (const zombie of Array.from(this._zombieVoices.keys())) {
      this._stopZombieGroan(zombie);
    }
  }

  // Legacy single-groan entry point — retired in v3.43 (it was the bug:
  // only the nearest zombie ever groaned). Kept as no-op.
  playGroan() { /* replaced by syncZombieGroans */ }

  // v3.79 parasite first-entry warning: wahi ear-passed common attack
  // awaaz, pitch change bilkul nahi, bas warning ke liye thodi tez.
  playParasiteWarning() {
    this.playSample('commonAttack', 1.0);
  }

  // v3.81 STEP 3 boss entry: deewaar tootne ki awaaz — gehra dhadaka
  // (sub thump) + concrete crash noise + girte malbe ki khadkhadahat.
  playWallBreak() {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, t0);
    osc.frequency.exponentialRampToValueAtTime(30, t0 + 0.55);
    og.gain.setValueAtTime(0.85, t0);
    og.gain.exponentialRampToValueAtTime(0.001, t0 + 0.7);
    osc.connect(og); og.connect(this.masterGain);
    osc.start(t0); osc.stop(t0 + 0.75);
    const dur = 1.15;
    const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate * dur, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const t = i / this.ctx.sampleRate;
      // pehla crash tez, phir malba girne ki alag-alag khadkhad
      let v = (Math.random() * 2 - 1) * Math.exp(-t * 5.5);
      if (t > 0.18 && Math.random() < 0.012) v += (Math.random() * 2 - 1) * 0.8 * Math.exp(-(t - 0.18) * 2.2);
      data[i] = v;
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(2600, t0);
    filt.frequency.exponentialRampToValueAtTime(320, t0 + dur);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.75, t0);
    ng.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    noise.connect(filt); filt.connect(ng); ng.connect(this.masterGain);
    noise.start(t0);
  }

  // v3.90: blast noise buffer ek baar (loading me prewarm hota hai)
  _makeExplosionBuffer() {
    if (this._explosionBuffer) return this._explosionBuffer;
    const dur = 1.5;
    const buffer = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * dur), this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / this.ctx.sampleRate;
      const white = Math.random() * 2 - 1;
      lp += 0.22 * (white - lp);
      let v = white * Math.exp(-t * 26) * 0.9;
      v += lp * Math.exp(-t * 3.4) * 1.5;
      if (t > 0.25 && Math.random() < 0.01) v += (Math.random() * 2 - 1) * 0.35 * Math.exp(-(t - 0.25) * 2.4);
      data[i] = Math.max(-1, Math.min(1, v));
    }
    this._explosionBuffer = buffer;
    return buffer;
  }

  // v3.88 laal drum blast — apni banayi synthesized awaaz (licence-clean,
  // koi file/download nahi): pehle tez crack, phir gehra boom + garajti
  // hui noise jo dheere bujhti hai. intensity doori se (paas = zor).
  playExplosion(intensity = 1) {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.ctx.currentTime;
    const vol = Math.max(0.12, Math.min(1, intensity));
    // gehra boom
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(118, t0);
    osc.frequency.exponentialRampToValueAtTime(27, t0 + 0.85);
    og.gain.setValueAtTime(1.15 * vol, t0);
    og.gain.exponentialRampToValueAtTime(0.001, t0 + 1.05);
    osc.connect(og); og.connect(this.masterGain);
    osc.start(t0); osc.stop(t0 + 1.1);
    // crack + aag ki garaj — buffer cache se (v3.90 freeze fix)
    const dur = 1.5;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this._makeExplosionBuffer();
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(5200, t0);
    filt.frequency.exponentialRampToValueAtTime(240, t0 + dur);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(1.05 * vol, t0);
    ng.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    noise.connect(filt); filt.connect(ng); ng.connect(this.masterGain);
    noise.start(t0);
  }

  // Attack voice for THIS zombie; independent source, others keep going.
  playZombieAttack(typeKey) {
    this.playSample(this._nextVoice(typeKey, 'attack'), 0.85);
  }

  // Death voice once; stops ONLY this zombie's groan, then it is silent.
  playZombieDeath(typeKey, zombie) {
    if (zombie) this._stopZombieGroan(zombie);
    this.playSample(this._nextVoice(typeKey, 'death'), 0.9);
  }

  // v3.91 — aag lagne par jalti cheekh (Zakariya picks): boss ke
  // alawa har zombie par cheekh1 (lambi) ya cheekh4 (chhoti) me se
  // EK, har zombie par random mix — ek zombie, ek cheekh. Boss par
  // cheekh5. Har cheekh apna alag one-shot source hai, ek zombie ki
  // cheekh dusre ki cheekh/groan ko rokti nahi. Volume doori se
  // (groan wali hi range: aam ~18m, boss ~36m). Pitch change nahi.
  playBurningScream(typeKey, zombie) {
    const isBoss = typeKey === 'skeleton' || typeKey === 'boss';
    // v3.93 FIX (Zakariya: baar-baar pehli lambi cheekh hi sun rahi,
    // chauthi nahi; aur lambi-chhoti-lambi fixed pattern bhi NAHI):
    // har zombie ki cheekh RANDOM hogi — kuch lambi, kuch chhoti,
    // mix. Bas ek blast me kai zombie hon to dono awaazein pakki
    // sunai dein (dusra zombie pehle se alag cheekhega, uske baad
    // phir random). Door wale zombie ki cheekh sunai diye bina
    // hisaab me nahi ginegi, aur ek saath wali cheekhen halki si
    // der se ek-ke-baad-ek chalengi taaki lambi (1.48s) chhoti
    // (0.56s) ko dabaye nahi, har zombie alag sunai de.
    let vol = 0.95;
    let pan = 0;
    const player = window.game && window.game.player;
    if (zombie && zombie.scene && player && player.position) {
      const d = zombie.scene.position.distanceTo(player.position);
      const range = isBoss ? 36 : 18;
      vol = 0.95 * Math.max(0, Math.min(1, 1 - (d - 2) / range));
      if (vol <= 0.02) return false; // bahut door — hisaab me nahi ginegi
      // Direction: camera ke right ki taraf zombie kitna hai —
      // utna hi awaaz us kaan ki taraf (har zombie apni jagah se).
      const cam = window.game.camera;
      if (cam && cam.matrixWorld && d > 0.1) {
        const e = cam.matrixWorld.elements;
        let rx = e[0], rz = e[2];
        const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
        const dx = (zombie.scene.position.x - player.position.x) / d;
        const dz = (zombie.scene.position.z - player.position.z) / d;
        pan = Math.max(-0.85, Math.min(0.85, (rx * dx + rz * dz) * 0.85));
      }
    }
    if (!this.ctx || !this.enabled) return false;
    const now = this.ctx.currentTime;
    let name;
    if (isBoss) {
      name = 'bossBurnScream5';
    } else {
      // Ek blast = 0.6s ke andar aayi cheekhen ek group. Group ke
      // dusre zombie ko pehle se ALAG cheekh milegi (dono awaazein
      // sunai dein), baaki sab random — fixed pattern nahi.
      let grp = this._burnScreamGroup;
      if (!grp || now > grp.until) {
        grp = this._burnScreamGroup = { until: now + 0.6, voices: new Set(), count: 0 };
      } else {
        grp.until = Math.max(grp.until, now + 0.6);
      }
      if (grp.count >= 1 && grp.voices.size === 1) {
        name = grp.voices.has('burnScream1') ? 'burnScream4' : 'burnScream1';
      } else {
        name = Math.random() < 0.5 ? 'burnScream1' : 'burnScream4';
      }
    }
    if (!this.buffers[name]) return false;
    // Ek saath blast wali cheekhen 0.22s ke antar se — chhoti cheekh
    // lambi ke neeche dabegi nahi, har zombie alag sunai dega.
    const last = this._lastBurnScreamAt || 0;
    const delay = Math.min(0.66, Math.max(0, last + 0.22 - now));
    const gain = name === 'burnScream4' ? Math.min(1, vol * 1.15)
      : name === 'burnScream1' ? vol * 0.92 : vol;
    const played = this.playSample(name, gain, delay, pan);
    if (played) {
      this._lastBurnScreamAt = now + delay;
      if (!isBoss) {
        this._burnScreamGroup.voices.add(name);
        this._burnScreamGroup.count++;
      }
    }
    return played;
  }

  playFootstep(isSprint = false) {
    if (!this.ctx || !this.enabled) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    osc.type = 'triangle';
    const baseFreq = isSprint ? 90 : 70;
    osc.frequency.setValueAtTime(baseFreq, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(30, this.ctx.currentTime + 0.08);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(220, this.ctx.currentTime);

    gain.gain.setValueAtTime(isSprint ? 0.25 : 0.15, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.09);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.1);
  }

  playJump() {
    if (!this.ctx || !this.enabled) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(320, this.ctx.currentTime + 0.15);

    gain.gain.setValueAtTime(0.18, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.18);

    osc.connect(gain);
    gain.connect(this.masterGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.2);
  }

  playLand() {
    if (!this.ctx || !this.enabled) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(120, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(40, this.ctx.currentTime + 0.12);

    gain.gain.setValueAtTime(0.3, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.14);

    osc.connect(gain);
    gain.connect(this.masterGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.15);
  }

  playSlide() {
    if (!this.ctx || !this.enabled) return;
    // White noise buffer for ground friction slide
    const bufferSize = this.ctx.sampleRate * 0.25;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(800, this.ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(250, this.ctx.currentTime + 0.25);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.2, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.25);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    noise.start();
    noise.stop(this.ctx.currentTime + 0.26);
  }

  playScope(scopedIn) {
    if (!this.ctx || !this.enabled) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    if (scopedIn) {
      osc.frequency.setValueAtTime(450, this.ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, this.ctx.currentTime + 0.08);
    } else {
      osc.frequency.setValueAtTime(800, this.ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(350, this.ctx.currentTime + 0.08);
    }

    gain.gain.setValueAtTime(0.1, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.09);

    osc.connect(gain);
    gain.connect(this.masterGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.1);
  }

  // Gunshot: real M4A1 recording. (The game calls playShoot(); playGunfire
  // is the old name — both now play the real sample.)
  playShoot() {
    this.duckMusic();
    this._gunShots = (this._gunShots || []).filter(t => performance.now()/1000 - t < 4); this._gunShots.push(performance.now()/1000); // v3.45 combat detection
    if (this.playSample('gunshot', 0.9)) return;
    this.playGunfireSynth();
  }
  playGunfire() {
    this.playShoot();
  }
  playGunfireSynth() {
    if (!this.ctx || !this.enabled) return;
    // Punchy gunshot noise burst + low-end thud (synth fallback)
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(240, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(40, this.ctx.currentTime + 0.08);
    oscGain.gain.setValueAtTime(0.35, this.ctx.currentTime);
    oscGain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.08);
    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.09);

    const bufferSize = this.ctx.sampleRate * 0.12;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.03));
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.35, this.ctx.currentTime);
    nGain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.12);
    noise.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start();
  }

  // v3.62: HD thunder (Zakariya: aur HD, baad me goonjta rahe,
  // precisely). Door ki bijli: pehle halki kadak, phir gehra rumble
  // jo 5-6s tak goonjta hai — synthesized convolution reverb tail
  // (exponential-decay noise IR) + multi-layer brown/pink rumble +
  // sub. Full volume, music ke upar, compressor clip se bachata hai.
  // v3.64: REAL recorded thunder, distance-matched to the bolt tier
  // (Zakariya: synthesized thunderstorm jaisa nahi lagta). Volume
  // moderate, zyada high nahi. 20ms fade-in — head par 'chh'/click
  // nahi, files pehle se head-trimmed hain. Sample na mile to purana
  // synth fallback.
  playThunder(tier = 'far') {
    if (!this.ctx || !this.enabled) return;
    const name = tier === 'near' ? 'thunderNear' : tier === 'mid' ? 'thunderMid' : 'thunderFar';
    const buf = this.buffers[name];
    if (buf) {
      const vol = tier === 'near' ? 0.95 : tier === 'mid' ? 1.35 : 1.55; // v3.65 door/beech clearly sunai de (Zakariya: sirf paas wala suna), paas waisa hi
      const src = this.ctx.createBufferSource(); src.buffer = buf;
      const g = this.ctx.createGain();
      const now = this.ctx.currentTime;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(vol, now + 0.02);
      src.connect(g); g.connect(this.masterGain);
      src.start();
      return;
    }
    this._playThunderSynth();
  }

  _playThunderSynth() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const dur = 6.0;
    // Master thunder bus -> compressor-friendly gain.
    // v3.62 HEAD-CLEAN: bus 8ms fade-in — koi click/hiss pehle nahi,
    // seedha kadak se shuru.
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, now);
    bus.gain.linearRampToValueAtTime(1.0, now + 0.008);
    bus.connect(this.masterGain);
    // Convolution reverb: 4.5s decaying noise IR = pahado/sheher me
    // goonjti garaj. Wet mix sirf rumble par, crack dry+saaf.
    let verb = null, verbGain = null;
    try {
      verb = ctx.createConvolver();
      const irLen = Math.floor(ctx.sampleRate * 4.5);
      const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        let lpState = 0;
        for (let i = 0; i < irLen; i++) {
          const t = i / irLen;
          const white = Math.random() * 2 - 1;
          lpState += 0.08 * (white - lpState); // dark tail, no hiss
          const headFade = Math.min(1, i / (ctx.sampleRate * 0.03)); // IR head fade, pre-hiss nahi
          d[i] = lpState * Math.pow(1 - t, 2.6) * 2.4 * headFade;
        }
      }
      verb.buffer = ir;
      verbGain = ctx.createGain(); verbGain.gain.value = 0.55;
      verb.connect(verbGain); verbGain.connect(bus);
    } catch (e) { verb = null; }
    // Layered rumble: brown noise, slow swell, long decay, do
    // rolling peaks (asli garaj ek saath nahi, lehar me aati hai).
    const mkRumble = (startAt, peak, lpFrom, lpTo, len) => {
      const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0, pink = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        pink += 0.05 * (white - pink);
        data[i] = last * 3.4 + pink * 0.55;
      }
      const src = ctx.createBufferSource(); src.buffer = buffer;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.4;
      lp.frequency.setValueAtTime(lpFrom, startAt);
      lp.frequency.exponentialRampToValueAtTime(lpTo, startAt + len);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.exponentialRampToValueAtTime(peak, startAt + 0.025); // v3.63 body turant — crack akela hiss jaisa na sune
      gain.gain.exponentialRampToValueAtTime(Math.max(peak * 0.45, 0.0002), startAt + len * 0.55);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + len);
      src.connect(lp); lp.connect(gain);
      gain.connect(bus);
      if (verb) gain.connect(verb); // goonj
      src.start(startAt); src.stop(startAt + len);
    };
    mkRumble(now, 1.05, 520, 60, dur);             // v3.63 main body, volume thoda kam, dark
    mkRumble(now + 0.55, 0.62, 480, 45, dur - 0.8); // dusri lehar
    mkRumble(now + 1.6, 0.45, 380, 38, dur - 2.0);  // door ki goonj
    // Kadak (crack): door hai isliye tez cheekh nahi, saaf snap.
    const crackBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate);
    const cd = crackBuf.getChannelData(0);
    // v3.62: crack safed noise nahi ('chh' hiss wahi tha) — lowpassed
    // noise + 6ms attack fade buffer ke andar, saaf kadak.
    let cLp = 0;
    const attackSamples = Math.floor(ctx.sampleRate * 0.006);
    for (let i = 0; i < cd.length; i++) {
      cLp += 0.07 * ((Math.random() * 2 - 1) - cLp); // v3.63 crack aur dark — 'chh' hiss band
      const atk = i < attackSamples ? i / attackSamples : 1;
      cd[i] = cLp * 2.6 * atk * Math.pow(1 - i / cd.length, 2.0);
    }
    const crack = ctx.createBufferSource(); crack.buffer = crackBuf;
    const bp = ctx.createBiquadFilter(); bp.type = 'lowpass';
    bp.frequency.value = 520; bp.Q.value = 0.4; // v3.63 bandpass hiss hataaya
    const cGain = ctx.createGain();
    cGain.gain.setValueAtTime(0.0001, now);
    cGain.gain.linearRampToValueAtTime(0.42, now + 0.012); // v3.63 crack halka, body ke saath
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    crack.connect(bp); bp.connect(cGain); cGain.connect(bus);
    if (verb) cGain.connect(verb);
    crack.start(now);
    // Sub-bass thump jo seene me mehsoos ho, lambi tail ke saath.
    const osc = ctx.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(52, now);
    osc.frequency.exponentialRampToValueAtTime(30, now + 3.4);
    const oGain = ctx.createGain();
    oGain.gain.setValueAtTime(0.0001, now);
    oGain.gain.exponentialRampToValueAtTime(0.30, now + 0.25);
    oGain.gain.exponentialRampToValueAtTime(0.0001, now + 4.2);
    osc.connect(oGain); oGain.connect(bus);
    osc.start(now); osc.stop(now + 4.3);
  }

  // Realistic Multi-Stage Weapon Reload Foley
  // Hit marker tick: real click sample; headshot gets a second tick.
  playHit(headshot = false) {
    if (!this.enabled || !this.ctx) return;
    if (this.playSample('hitTick', 0.9)) {
      if (headshot) setTimeout(() => this.playSample('hitTick', 0.9), 70);
      return;
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(headshot ? 1900 : 1400, now);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(gain); gain.connect(this.masterGain);
    osc.start(now); osc.stop(now + 0.08);
    if (headshot) {
      const osc2 = this.ctx.createOscillator();
      const gain2 = this.ctx.createGain();
      osc2.type = 'square';
      osc2.frequency.setValueAtTime(2400, now + 0.07);
      gain2.gain.setValueAtTime(0.22, now + 0.07);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc2.connect(gain2); gain2.connect(this.masterGain);
      osc2.start(now + 0.07); osc2.stop(now + 0.16);
    }
  }

  playReload() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;

    // Helper: Short metallic click/snap
    const playClick = (time, freq, gainVal = 0.25) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, time);
      osc.frequency.exponentialRampToValueAtTime(120, time + 0.04);
      gain.gain.setValueAtTime(gainVal, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.04);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(time);
      osc.stop(time + 0.05);
    };

    // Helper: Metal friction scrape/slide
    const playScrape = (time, duration, startFreq, endFreq, gainVal = 0.15) => {
      const bufferSize = Math.floor(this.ctx.sampleRate * duration);
      const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * 0.7;
      }
      const noise = this.ctx.createBufferSource();
      noise.buffer = buffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(startFreq, time);
      filter.frequency.exponentialRampToValueAtTime(endFreq, time + duration);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(gainVal, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + duration);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      noise.start(time);
      noise.stop(time + duration);
    };

    // Stage 1 (0.0s): Magazine Release Catch & Ejection Slide Out
    playClick(now, 1400, 0.35);
    playScrape(now + 0.04, 0.22, 1200, 450, 0.18);

    // Stage 2 (0.35s): Tactical pouch rustle & fresh magazine handling
    playScrape(now + 0.35, 0.18, 550, 850, 0.12);

    // Stage 3 (0.65s): Magazine Insert & Heavy Mechanical Lock Clank
    setTimeout(() => {
      if (!this.ctx) return;
      const t3 = this.ctx.currentTime;
      playClick(t3, 1100, 0.35);
      playClick(t3 + 0.04, 520, 0.4); // Solid deep latch thud
      playScrape(t3, 0.1, 900, 1600, 0.2);
    }, 650);

    // Stage 4 (1.05s): Charging Handle Bolt Rack & Spring Snap Forward
    setTimeout(() => {
      if (!this.ctx) return;
      const t4 = this.ctx.currentTime;
      playScrape(t4, 0.12, 1600, 800, 0.25); // Pull back
      playClick(t4 + 0.12, 1800, 0.45);      // Heavy bolt slam
      playClick(t4 + 0.14, 380, 0.4);       // Steel chamber lock
    }, 1050);
  }

  playSlowMo(entering = true) {
    if (!this.ctx || !this.enabled) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    osc.type = 'sine';
    const now = this.ctx.currentTime;
    if (entering) {
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(45, now + 0.4);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(600, now);
      filter.frequency.exponentialRampToValueAtTime(180, now + 0.4);
      gain.gain.setValueAtTime(0.4, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.45);
    } else {
      osc.frequency.setValueAtTime(45, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.25);
      gain.gain.setValueAtTime(0.25, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
    }
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start();
    osc.stop(now + 0.5);
  }

  playKick() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    // Whoosh
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(70, now + 0.18);
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.18);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start();
    osc.stop(now + 0.2);
  }

  playFlyingDropkick() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.35);
    gain.gain.setValueAtTime(0.35, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.35);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start();
    osc.stop(now + 0.38);
  }

  playPunch() {
    if (this.playSample('punch', 0.9)) return;
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    // Fast boxing whoosh + thud impact (synth fallback)
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(80, now + 0.12);
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.14);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start();
    osc.stop(now + 0.15);
  }

  playWeaponSling() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(950, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.08);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.08);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start();
    osc.stop(now + 0.1);
  }

  playWallRun() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    // Athletic wall shoe scuff friction
    const bufferSize = Math.floor(this.ctx.sampleRate * 0.14);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.05));
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(800, now);
    filter.Q.setValueAtTime(2.5, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.13);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now);
  }

  playWallBackflip() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    // Powerful wall spring push + whoosh
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(450, now + 0.12);
    osc.frequency.exponentialRampToValueAtTime(80, now + 0.35);
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.35);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.38);
  }
}

window.soundEngine = new SoundEngine();
