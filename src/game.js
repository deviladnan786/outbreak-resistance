/**
 * Outbreak: Resistance - Core Game Controller (Three.js)
 * Master loop handling scene, multi-mode camera (Top-Down, 3rd Person GTA, 1st Person FPS),
 * ADS zoom, input capture, UI sync & CrazyGames SDK.
 */

class OutbreakGame {
  constructor() {
    this.container = document.getElementById('game-container');
    this.input = {
      keys: {},
      mouseNDC: new THREE.Vector2(),
      mouseScreen: { x: window.innerWidth / 2, y: window.innerHeight / 2 },
      mouseLeftHeld: false,
      mouseRightHeld: false,
      sensitivity: (() => { try { const v = parseFloat(localStorage.getItem('outbreak_sensitivity')); return (v >= 0.2 && v <= 3.0) ? v : 1.0; } catch (e) { return 1.0; } })(),
      fireQueued: false, // v4.10: halka sa tap bhi frame se pehle chhut jaye to shot miss nahi hoga
      // Mobile joystick (v3.8): -1..1, up = joyY -1. Set by touch controls.
      joyX: 0,
      joyY: 0,
      joyActive: false
    };
    // True only on a real touch-FIRST device (phone/tablet). A touchscreen
    // laptop still has a mouse as its primary pointer, so it must NOT get
    // the mobile layout — check pointer: coarse (plus a mobile UA fallback),
    // not just touch support. (v3.8 used touch support alone, which wrongly
    // put the joystick + auto-fullscreen on desktop touchscreen laptops.)
    const hasTouchCap = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
    const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
    const mobileUA = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    this.isTouch = hasTouchCap && (coarsePointer || mobileUA);

    // v3.23 — GRAPHICS QUALITY (Low / Medium / High + auto-detect).
    // Resolved BEFORE initThree() so the renderer is created with the
    // right antialias/pixelRatio/shadows from the start. Persisted in
    // localStorage ('outbreak_quality': 'auto' | 'low' | 'medium' |
    // 'high'). Auto-detect: Low on touch/mobile or weak hardware
    // (<=4 CPU cores or <=4 GB RAM), else Medium.
    this._qualitySetting = 'auto';
    try { this._qualitySetting = localStorage.getItem('outbreak_quality') || 'auto'; } catch (e) {}
    this.quality = this._resolveQuality(this._qualitySetting);

    this.clock = new THREE.Clock();
    this.fpsTimer = 0;
    this.framesCount = 0;
    this.missionSeconds = 600; // 10:00 Extraction Countdown
    // v3.22: paused at load — the HOME/MENU screen shows first and the
    // match only starts after the player presses START GAME.
    this.isPaused = true;
    // v3.22: match lifecycle — gameplayStart fires at match start only.
    this._matchStarted = false;
    this._matchLoadStarted = false;
    // v3.26: rotate gate state — _loadingReady = wave-1 load finished and
    // the match is only waiting for landscape; _rotateGated = the prompt
    // is currently holding the match at the loading screen.
    this._loadingReady = false;
    this._rotateGated = false;
    this._gameplayActive = false;
    this._introCutscene = null; // v3.84 STEP 4 game intro

    // Multi-Mode Camera Settings (Toggle with 'V')
    this.cameraModes = ['THIRD_PERSON', 'TOP_DOWN', 'FIRST_PERSON'];
    this.cameraModeIndex = 0;

    // Free mouse-look yaw/pitch angles for 3rd & 1st person modes
    this.cameraYaw = 0;
    this.cameraPitch = 0.05;
    // v4.10 smooth professional look: input target ko turant likhta hai,
    // dikhne wala camera har frame uski taraf frame-rate-independent
    // damp se badhta hai. Haath/mouse ke chhote jitter screen par jhatke
    // nahi bante, aur rukne par camera target par hi stable rukta hai.
    this._camYawTarget = 0;
    this._camPitchTarget = 0.05;

    // Trauma-based camera shake (game-feel). addTrauma() raises it;
    // applyCameraShake() decays it and offsets the camera after it is
    // positioned each frame, so it never desyncs aim or collision.
    this.trauma = 0;
    this._shakeT = 0;

    // Top-down camera parameters
    this.camBaseHeight = 18.0;
    this.camBaseOffsetZ = 13.5;
    this.camCurrentHeight = 18.0;
    this.camCurrentOffsetZ = 13.5;

    this.initThree();
    this.initEnvironment();
    // v3.23: apply the Quality spec to the moonlight too (Low = no
    // moonlight shadows, High = 2048 shadow map). initThree already
    // applied the renderer half.
    this.applyQuality(this._qualitySetting);
    this.initPlayer();
    this.initZombies();
    this.initInputListeners();
    this.initTouchControls();
    this.initSettingsModal();
    this.initCrazyGamesSDK();
    // v3.22: HOME/MENU first (light HTML/CSS only — no game assets load
    // until the player presses START GAME). The loading screen runs from
    // _beginMatchLoad, after START.
    this.initMenu();
    this.initPortraitMode(); // v3.25: rotate prompt support (iOS has no fullscreen/orientation-lock APIs)

    window.addEventListener('resize', () => this.onWindowResize());

    this.animate();
  }

  // v4.10: ek hi look raasta mouse + touch + fire-drag ke liye.
  // ADS/scope par sensitivity apne aap kam (4x sabse stable), upar-neeche
  // halka kam taaki nishana idhar-udhar na bhage. Ek event ke bade spike
  // (pointer-lock jump / touch report glitch) clamp hote hain.
  _applyLookDelta(dx, dy, baseSens) {
    if (this.cameraModes[this.cameraModeIndex] === 'TOP_DOWN' || this.isPaused) return;
    const clampPx = 90;
    dx = Math.max(-clampPx, Math.min(clampPx, dx || 0));
    dy = Math.max(-clampPx, Math.min(clampPx, dy || 0));
    let adsFactor = 1.0;
    if (this.player && this.player.isAiming) {
      const scope = this.player._gunScopeKey || 'reddot';
      adsFactor = scope === 'x4' ? 0.34 : scope === 'x2' ? 0.48 : 0.64;
    }
    const sens = baseSens * this.input.sensitivity * adsFactor;
    this._camYawTarget -= dx * sens;
    this._camPitchTarget -= dy * sens * 0.82;
    const lim = Math.PI / 2.5;
    this._camPitchTarget = Math.max(-lim, Math.min(lim, this._camPitchTarget));
  }
  _snapCameraLook(yaw, pitch) {
    this.cameraYaw = this._camYawTarget = yaw;
    this.cameraPitch = this._camPitchTarget = pitch;
  }
  _smoothCameraLook(delta) {
    // ADS me thoda zyada damp (stable nishana), aam look tez par smooth.
    const rate = (this.player && this.player.isAiming) ? 17.0 : 24.0;
    const a = 1 - Math.exp(-rate * Math.max(0, Math.min(delta, 0.05)));
    let dyaw = this._camYawTarget - this.cameraYaw;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw)); // sabse chhota raasta
    this.cameraYaw += dyaw * a;
    this.cameraPitch += (this._camPitchTarget - this.cameraPitch) * a;
    if (Math.abs(dyaw) < 0.00001) this.cameraYaw = this._camYawTarget;
    if (Math.abs(this._camPitchTarget - this.cameraPitch) < 0.00001) this.cameraPitch = this._camPitchTarget;
  }

  // v4.11 touchpad reliability: pointer lock sirf container 'click' par
  // manga jata tha — HUD par click/fire se lock nahi lagta tha, cursor
  // screen kinare par atak jata tha aur camera ruk jata tha; fire ke
  // baad click container tak pahuncha to lock lagkar camera chalne
  // lagta tha. Ab fire/aim mousedown par bhi lock manga jata hai, aur
  // lock na ho to clientX/Y delta se look chalta hai (movementX
  // touchpad par kabhi 0 aata hai). Esc ke baad Chrome ka cooldown
  // rejection promise me aata hai — pakad liya, error nahi.
  _requestPointerLock() {
    if (this.isTouch || this.isPaused) return;
    if (this.cameraModes[this.cameraModeIndex] === 'TOP_DOWN') return;
    if (document.pointerLockElement === this.container) return;
    if (!this.container.requestPointerLock) return;
    try {
      const r = this.container.requestPointerLock();
      if (r && r.catch) r.catch(() => {});
    } catch (e) { /* cooldown — agla click phir try karega */ }
  }

  // ================================================================
  // v3.22 — HOME / MENU SCREEN. The page loads straight into this
  // light HTML/CSS menu (no 3D models, no game assets), so the
  // initial download is just the page + code. The game world renders
  // behind it (frozen, paused) for atmosphere; the in-game HUD and
  // touch UI stay hidden until the match starts (body.menu-open).
  // ================================================================
  initMenu() {
    this.isPaused = true;
    document.body.classList.add('menu-open');
    const menu = document.getElementById('menu-screen');
    const loading = document.getElementById('loading-screen');
    if (loading) loading.classList.add('hidden');
    if (!menu) { this.onMenuStart(); return; } // no menu markup: skip straight to loading
    const startBtn = document.getElementById('menu-start');
    if (startBtn) startBtn.addEventListener('click', () => this.onMenuStart());
    // v3.60 MENU PRELOAD: while the player sits on the menu, stream
    // everything in the background (essential first by priority, then
    // deferred types/clips + Leon stunt anims one-at-a-time in idle
    // windows). By the time START is pressed most parsing is already
    // done, so the match itself has almost no background work left.
    // The loading screen still gates the match start on START.
    setTimeout(() => {
      if (this._matchStarted) return;
      // v3.65: thunder loading set me — audio samples (shared queue se)
    // abhi shuru karo taaki gate unka wait kare, match me download na ho.
    try { if (window.soundEngine) window.soundEngine.ensureContext(); } catch (e) { console.error('[Load] audio loader crashed', e); }
    try { if (this.player && this.player.beginLoading) this.player.beginLoading(); } catch (e) { console.error('[Load] menu preload player', e); }
      try { if (this.zombieManager && this.zombieManager.beginWave1Load) this.zombieManager.beginWave1Load(); } catch (e) { console.error('[Load] menu preload zombies', e); }
      try { if (this.zombieManager && this.zombieManager.beginDeferredLoad) this.zombieManager.beginDeferredLoad(); } catch (e) { console.error('[Load] menu preload deferred', e); }
      const stuntPoll = setInterval(() => {
        if (this._matchStarted || (this.player && this.player._stuntAnimsStarted)) { clearInterval(stuntPoll); return; }
        if (this.player && this.player.loadStuntAnims) this.player.loadStuntAnims();
      }, 3000);
    }, 2000);
    const settingsBtn = document.getElementById('menu-settings');
    if (settingsBtn) settingsBtn.addEventListener('click', () => this.toggleSettingsModal(true));
    const howtoBtn = document.getElementById('menu-howto');
    const howtoPanel = document.getElementById('menu-howto-panel');
    if (howtoBtn && howtoPanel) {
      howtoBtn.addEventListener('click', () => howtoPanel.classList.remove('hidden'));
      const backBtn = document.getElementById('menu-howto-close');
      if (backBtn) backBtn.addEventListener('click', () => howtoPanel.classList.add('hidden'));
    }
    // v4.09 LOADOUT catalog: badi 3D gun preview + skin/scope image
    // cards. Select karte hi preview update (skin shader uniform shared
    // hai player ke saath, scope visibility preview me alag toggle),
    // chunna localStorage me save (player.setGunSkin/setGunScope).
    const loadoutBtn = document.getElementById('menu-loadout');
    const loadoutPanel = document.getElementById('menu-loadout-panel');
    if (loadoutBtn && loadoutPanel) {
      const SKINS = [
        ['Default Black', 'STANDARD'], ['Glacier Ice', 'LEGENDARY'],
        ['Crimson Dragon', 'LEGENDARY'], ['Neon Cyber', 'EPIC'],
        ['Royal Gold', 'MYTHIC'], ['Tactical Camo', 'RARE']];
      const SCOPES = { none: 'Bina Scope', reddot: 'Red Dot', x2: '2x Scope', x4: '4x Scope' };
      const markSel = () => {
        const sk = this.player ? this.player._gunSkinId : 0;
        const sc = this.player ? this.player._gunScopeKey : 'reddot';
        loadoutPanel.querySelectorAll('[data-skin]').forEach((b) =>
          b.classList.toggle('sel', parseInt(b.dataset.skin, 10) === sk));
        loadoutPanel.querySelectorAll('[data-scope]').forEach((b) =>
          b.classList.toggle('sel', b.dataset.scope === sc));
        const eq = document.getElementById('loadout-equipped');
        if (eq) eq.textContent = 'EQUIPPED: ' + SKINS[sk][0].toUpperCase() + ' + ' + SCOPES[sc].toUpperCase();
        const pr = document.getElementById('loadout-preview-rarity');
        const ps = document.getElementById('loadout-preview-skin');
        const pc = document.getElementById('loadout-preview-scope');
        if (pr) pr.textContent = SKINS[sk][1];
        if (ps) ps.textContent = SKINS[sk][0];
        if (pc) pc.textContent = '+ ' + SCOPES[sc];
        if (this._loadoutScopes) {
          for (const k in this._loadoutScopes) this._loadoutScopes[k].visible = (k === sc);
        }
      };
      loadoutBtn.addEventListener('click', () => {
        loadoutPanel.classList.remove('hidden');
        markSel();
        this._initLoadoutPreview();
      });
      const lback = document.getElementById('menu-loadout-close');
      if (lback) lback.addEventListener('click', () => loadoutPanel.classList.add('hidden'));
      loadoutPanel.querySelectorAll('[data-skin]').forEach((b) =>
        b.addEventListener('click', () => { if (this.player) this.player.setGunSkin(parseInt(b.dataset.skin, 10)); markSel(); }));
      loadoutPanel.querySelectorAll('[data-scope]').forEach((b) =>
        b.addEventListener('click', () => { if (this.player) this.player.setGunScope(b.dataset.scope); markSel(); }));
      markSel();
    }
  }

  // v4.09 LOADOUT badi preview: asli M416 model alag chhote renderer me.
  // Skin shader player wala hi hai (shared uniform), isliye card select
  // karte hi preview ki gun par wahi skin turant dikhti hai. Scope
  // teeno load hote hain, selected wala visible. Render sirf panel
  // khula ho tab — band panel par koi kharcha nahi.
  _initLoadoutPreview() {
    if (this._loadoutPreviewStarted) return;
    const canvas = document.getElementById('loadout-preview');
    if (!canvas || typeof THREE === 'undefined' || typeof THREE.GLTFLoader === 'undefined') return;
    this._loadoutPreviewStarted = true;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputEncoding = THREE.sRGBEncoding;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 2.4, 0.05, 20);
    camera.position.set(0.18, 0.16, 1.04);
    camera.lookAt(0, -0.02, 0);
    scene.add(new THREE.HemisphereLight(0xdfeaff, 0x1a1410, 0.95));
    const key = new THREE.DirectionalLight(0xffffff, 1.35);
    key.position.set(0.8, 1.2, 1.4); scene.add(key);
    const rim = new THREE.DirectionalLight(0x7fb4ff, 0.8);
    rim.position.set(-1.2, 0.5, -1.0); scene.add(rim);
    const warm = new THREE.PointLight(0xffb400, 0.25, 4);
    warm.position.set(-0.7, -0.35, 0.8); scene.add(warm);
    const gunGroup = new THREE.Group();
    gunGroup.position.set(-0.05, 0.075, 0); // sculta frame centre par
    scene.add(gunGroup);
    this._loadoutScopes = {};
    const loader = new THREE.GLTFLoader();
    const loadingEl = document.getElementById('loadout-preview-loading');
    let pending = 4;
    const done = () => { if (--pending <= 0 && loadingEl) loadingEl.classList.add('hidden'); };
    const load = (keyName, url, isScope) => loader.load(url, (g) => {
      const root = g.scene;
      if (this.player && this.player._applyGunSkinShader) this.player._applyGunSkinShader(root, isScope);
      if (isScope) {
        root.position.set(-0.02, 0.062, 0);
        root.visible = (keyName === (this.player ? this.player._gunScopeKey : 'reddot'));
        this._loadoutScopes[keyName] = root;
      }
      gunGroup.add(root);
      done();
    }, undefined, () => done());
    load('rifle', 'assets/gun/m416.glb', false);
    load('reddot', 'assets/gun/scope_reddot.glb', true);
    load('x2', 'assets/gun/scope_2x.glb', true);
    load('x4', 'assets/gun/scope_4x.glb', true);
    // Drag se ghumao; chhodo to dheere-dheere khud ghumti rahe.
    let yaw = -0.32, pitch = 0.06, dragging = false, px = 0, py = 0, lastDrag = 0;
    canvas.addEventListener('pointerdown', (e) => { dragging = true; px = e.clientX; py = e.clientY; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      yaw += (e.clientX - px) * 0.008;
      pitch = Math.max(-0.45, Math.min(0.45, pitch + (e.clientY - py) * 0.005));
      px = e.clientX; py = e.clientY; lastDrag = performance.now();
    });
    const endDrag = () => { dragging = false; lastDrag = performance.now(); };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    const panel = document.getElementById('menu-loadout-panel');
    let prevT = performance.now();
    const tick = (t) => {
      requestAnimationFrame(tick);
      const dt = Math.min(0.05, (t - prevT) / 1000); prevT = t;
      if (!panel || panel.classList.contains('hidden')) return;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      if (canvas.width !== Math.round(w * renderer.getPixelRatio())) {
        renderer.setSize(w, h, false);
        camera.aspect = w / h; camera.updateProjectionMatrix();
      }
      if (!dragging && t - lastDrag > 2500) yaw += dt * 0.35;
      gunGroup.rotation.y = yaw;
      gunGroup.rotation.x = pitch;
      if (this.player && this.player._gunTimeUniform) this.player._gunTimeUniform.value = t / 1000;
      renderer.render(scene, camera);
    };
    requestAnimationFrame(tick);
  }

  // Menu START GAME: hide the menu, show the loading screen, and start
  // loading wave-1 assets only.
  onMenuStart() {
    const menu = document.getElementById('menu-screen');
    if (menu) menu.classList.add('gone');
    document.body.classList.remove('menu-open');
    const loading = document.getElementById('loading-screen');
    if (loading) loading.classList.remove('hidden');
    // Mobile: fullscreen on this tap (a real user gesture). The
    // goFullscreenOnce listener skips menu taps (see initTouchControls),
    // so this is the single fullscreen request — no double toggle.
    if (this.isTouch) this.toggleFullscreen();
    this._beginMatchLoad();
    // v3.26: ~900ms after START (loading screen is up, fullscreen +
    // orientation lock have had a beat to engage), check the LIVE
    // orientation. Android auto-rotated by now → no prompt, ever. Still
    // portrait (iPhone — no fullscreen/lock APIs) → the prompt shows over
    // the loading screen and the match waits for a rotation.
    setTimeout(() => this._syncRotatePrompt(), 900);
  }

  // Start loading wave-1 assets only; the loading screen shows progress
  // and auto-starts the match when wave-1 is ready.
  _beginMatchLoad() {
    if (this._matchLoadStarted) return;
    this._matchLoadStarted = true;
    // v3.62: loading screen par naye bg downloads hold — chal rahe
    // downloads khatm hokar yahin parse honge, gate backlog-zero par
    // khulega. Baki match me cache, parse wave-break par.
    window.__loadingGateHold = false; // v3.63 sab loading par hi download hoga
    // v3.59: each loader isolated — a crash in one must never block
    // the others or the progress screen (that was the stuck-0% bug).
    // v3.65: thunder loading set me — audio samples (shared queue se)
    // abhi shuru karo taaki gate unka wait kare, match me download na ho.
    try { if (window.soundEngine) window.soundEngine.ensureContext(); } catch (e) { console.error('[Load] audio loader crashed', e); }
    try { if (this.player && this.player.beginLoading) this.player.beginLoading(); } catch (e) { console.error('[Load] player loader crashed', e); }
    try { if (this.zombieManager && this.zombieManager.beginWave1Load) this.zombieManager.beginWave1Load(); } catch (e) { console.error('[Load] zombie loader crashed', e); }
    // v3.63 (Zakariya: beech me load/download mat karo, loading me hi
    // sab kar lo): deferred zombie types/clips + Leon ke saare anims
    // bhi ABHI loading screen par. Match me koi download/parse nahi.
    try { if (this.zombieManager && this.zombieManager.beginDeferredLoad) this.zombieManager.beginDeferredLoad(); } catch (e) { console.error('[Load] deferred loader crashed', e); }
    const stuntPoll = setInterval(() => {
      if (this._matchStarted || (this.player && this.player._stuntAnimsStarted)) { clearInterval(stuntPoll); return; }
      if (this.player && this.player.loadStuntAnims) this.player.loadStuntAnims();
    }, 500);
    this.initLoadingScreen();
  }

  // v3.22 — THE MATCH STARTS: wave-1 assets are ready, the player can
  // move/shoot. This is the "playable state" — fire gameplayStart HERE
  // (never at page load), fade out the menu theme, start the in-game
  // ambience, and kick off the deferred (wave 2-3) background loads.
  beginMatch() {
    if (this._matchStarted) return;
    // v3.26: the match only ever starts in landscape (loading gate) —
    // drop the prompt, whatever path got us here.
    this._setRotatePrompt(false, false);
    this._rotateGated = false;
    this._matchStarted = true;
    this._loadingDone = true;
    const screen = document.getElementById('loading-screen');
    if (screen) {
      screen.classList.add('fading');
      setTimeout(() => screen.classList.add('gone'), 650);
    }
    this.isPaused = false;
    // v3.43: menu music OUT at game start, and NO background ambient/
    // groan loop in game — only per-zombie voices + essential SFX.
    if (window.soundEngine) {
      if (window.soundEngine.stopMenuMusic) window.soundEngine.stopMenuMusic(0.25);
      // v3.44: adaptive licensed music starts with the match (low
      // background under voices/gun; state driven by zombie manager).
      if (window.soundEngine.startGameMusic) window.soundEngine.startGameMusic();
    }
    // v3.85 STEP 4: pehle 13.5s cinematic intro (4 shots: aasmaan/
    // sheher/battlefield/player), phir control + wave 1. gameplayStart tabhi fire
    // hoga jab player sach me khel sakta hai (intro end/skip).
    // v3.22 debug snapshot: asset state at the exact gameplayStart
    // moment (used by the v3.22 verifier — proves the deferred assets
    // weren't loaded yet when gameplayStart fired; a live check seconds
    // later is meaningless on localhost, where the deferred files
    // download in under 2s).
    if (typeof window !== 'undefined') {
      window.__atGameplayStart = {
        templates: this.zombieManager ? Object.keys(this.zombieManager.templates) : [],
        clips: this.zombieManager ? Object.keys(this.zombieManager.clips).length : 0,
        stuntAnims: this.player && this.player.actions ? ['wallRunLeft', 'wallRunRight', 'wallFlip', 'flyingKick', 'jumpForward', 'jumpBackward'].filter((k) => this.player.actions[k]) : []
      };
    }
    // Deferred loads run in the background during wave 1 (after
    // gameplayStart, so they don't count toward the initial download).
    // v3.63: match me koi download/parse shuru nahi hota — sab
    // loading screen par ready ho chuka hai (gate wahi check karta hai).
    this.startIntroCutscene(() => {
      this._sdkGameplayStart();
      if (this.zombieManager) this.zombieManager.startWave(1);
      this.notify('MISSION START: DEFEND QUARANTINE SECTOR 04');
    });
  }

  // CrazyGames SDK lifecycle (all calls guarded — the SDK CDN is blocked
  // in the local test sandbox, and the game must run without it).
  _sdkGameplayStart() {
    if (this._gameplayActive) return;
    try {
      if (window.CrazyGames && window.CrazyGames.SDK && window.CrazyGames.SDK.game) {
        window.CrazyGames.SDK.game.gameplayStart();
        this._gameplayActive = true;
        console.log('[CrazyGames] gameplayStart (match started).');
      }
    } catch (e) { /* SDK unavailable — local sandbox */ }
  }
  _sdkGameplayStop() {
    if (!this._gameplayActive) return;
    try {
      if (window.CrazyGames && window.CrazyGames.SDK && window.CrazyGames.SDK.game) {
        window.CrazyGames.SDK.game.gameplayStop();
        this._gameplayActive = false;
        console.log('[CrazyGames] gameplayStop.');
      }
    } catch (e) { /* noop */ }
  }

  // LOADING SCREEN (v3.22): runs AFTER the menu START GAME tap — that
  // tap was the user gesture browsers require for fullscreen +
  // orientation lock on mobile, so mobile goes fullscreen + landscape
  // there (see onMenuStart). The ring + bar track WAVE-1 asset loads
  // only (deferred wave 2-3 assets stream in during wave 1, after
  // gameplayStart). The displayed % eases smoothly toward the real
  // target (no jumps), and the match AUTO-STARTS the moment the display
  // reads 100% — no second tap (the menu START was the gesture).
  initLoadingScreen() {
    // Pause gameplay until START (the world still renders behind the screen).
    this.isPaused = true;
    this._loadingDone = false;
    const screen = document.getElementById('loading-screen');
    const fill = document.getElementById('load-fill');
    const ring = document.getElementById('load-ring-fg');
    const pct = document.getElementById('load-pct');
    const tip = document.getElementById('load-tip');
    const itemEl = document.getElementById('load-item');
    const startBtn = document.getElementById('load-start');
    if (!screen) { this.isPaused = false; return; }
    let lastItem = '';
    // v3.35 — loading label: the oldest still-pending item, so a stall
    // reads as "LOADING: ZOMBIE WALKER" instead of only a frozen %.
    // Leon first (the single biggest item), then his textures, then the
    // oldest pending wave-1 item.
    const currentLoadItem = () => {
      // v3.65: jo file ABHI download ho rahi hai wahi dikhao + queue
      // pause ho to RECONNECTING — % atka lage hi nahi.
      const st0 = window.__loadStats || {};
      if (st0.pausedUntil && Date.now() < st0.pausedUntil) return 'RECONNECTING…';
      if (st0.current && st0.current.length) {
        const f = decodeURIComponent(st0.current[0].split('/').pop().split('?')[0]);
        return 'LOADING: ' + f.toUpperCase() + (st0.queued ? ' (+' + st0.queued + ' QUEUED)' : '');
      }
      const p = this.player, zm = this.zombieManager;
      if (p && !p.isSurvivorLoaded) {
        if (p._leonLoadFailed) return 'LEON — LOAD FAILED';
        return 'LOADING: LEON — LEON_WELDED.GLB';
      }
      if (p && p.isSurvivorLoaded && !p._m416Installed) return 'LOADING: M416 RIFLE';
      if (p && p.leonTexPending) {
        const tex = p.leonTexPending();
        if (tex) return 'LOADING: LEON TEXTURE — ' + tex.toUpperCase();
      }
      if (zm && zm.allPendingNames) {
        const pending = zm.allPendingNames();
        if (pending.length) return 'LOADING: ' + pending[0].toUpperCase();
      }
      if (window.__parseStats && window.__parseStats.queued > 0) {
        return 'FINALIZING ANIMATIONS (' + window.__parseStats.queued + ')…';
      }
      return 'FINALIZING…';
    };
    // v3.35 MINIMUM-VIABLE-SET: a match needs Leon + at least one zombie
    // type + the core locomotion/idle clips. A load set can complete
    // with failures (a failed item still counts as done, so the loader
    // never deadlocks) — so "everything settled" is not the same as
    // "enough to play". The normal path requires Leon + a zombie type;
    // the 90 s failsafe requires the full set (core clips included —
    // at 90 s a missing core clip is a real failure, not slowness).
    const minViableLoaded = () => {
      const zm = this.zombieManager;
      const leonOk = !!(this.player && this.player.isSurvivorLoaded);
      const zombieOk = !!(zm && zm.templates && Object.keys(zm.templates).length >= 1 &&
        zm.wave1TexturesReady && zm.wave1TexturesReady());
      const clipsOk = !!(this.player && this.player.actions &&
        (this.player.actions['runFwd'] || this.player.actions['rifleRun']) &&
        this.player.actions['idleAiming']);
      return leonOk && zombieOk && clipsOk;
    };
    const coreAssetsLoaded = () => {
      const zm = this.zombieManager;
      return !!(this.player && this.player.isSurvivorLoaded) &&
        !!(zm && zm.templates && Object.keys(zm.templates).length >= 1 &&
        zm.wave1TexturesReady && zm.wave1TexturesReady());
    };
    // v3.35 — connection-issue retry state: the loading screen stays up,
    // the ring/bar freeze, and RETRY reloads the page for a fresh attempt
    // (cached assets make the retry fast). Used instead of starting a
    // degraded match when the minimum-viable set never arrives.
    const showLoadError = () => {
      this._loadingDone = true; // stops the rAF tick + the tip timer
      const errEl = document.getElementById('load-error');
      if (errEl) errEl.classList.remove('hidden');
      const retryBtn = document.getElementById('load-retry');
      if (retryBtn) retryBtn.addEventListener('click', () => location.reload());
      if (tip) tip.textContent = 'CONNECTION ISSUE — SOME FILES DID NOT LOAD';
      if (itemEl) itemEl.textContent = 'CHECK YOUR CONNECTION, THEN TAP RETRY';
    };
    const RING_LEN = 326.7; // 2 * PI * 52
    const tips = ['SECTOR 04 — NIGHT PATROL', 'HORDE INBOUND — STAY SHARP', 'CHECK YOUR AMMO', 'THE DEAD DON\u2019T REST'];
    let tipIdx = 0;
    let shown = 0.02; // v3.59 never sit at 0%
    const setProgress = (p) => {
      const pc = Math.round(p * 100);
      if (fill) fill.style.width = pc + '%';
      if (ring) ring.style.strokeDashoffset = (RING_LEN * (1 - p)).toFixed(1);
      if (pct) pct.textContent = pc + '%';
    };
    const targetProgress = () => {
      // v3.63 HONEST ALL-SET progress: Leon GLB+textures+saare anims,
      // saare zombie types/clips/textures — sab settled tabhi 100%.
      if (allLoaded()) return 1;
      const zm = this.zombieManager, pl = this.player;
      let done = 0, total = 0;
      total += 1; if (pl && pl.isSurvivorLoaded) done += 1; // Leon GLB
      total += 4; if (pl && pl._leonTexLoaded) done += Object.keys(pl._leonTexLoaded).filter((k) => pl._leonTexLoaded[k]).length;
      if (pl && pl.animProgress) { const ap = pl.animProgress(); done += ap[0]; total += Math.max(ap[1], 55); }
      else total += 55;
      if (zm && zm.allTotal) { done += zm.allLoadedCount(); total += zm.allTotal(); }
      total += 4; if (pl) done += Math.min(pl._m416PartsSettled || 0, 4); // v4.12 M416+scopes
      total += 3; if (window.soundEngine && window.soundEngine.thunderSettledCount) done += window.soundEngine.thunderSettledCount(); // v3.65 thunder set
      total += 2; if (window.soundEngine && window.soundEngine.playerVoiceSettledCount) done += window.soundEngine.playerVoiceSettledCount(); // v3.67 player voice set
      total += 3; if (window.soundEngine && window.soundEngine.burningScreamSettledCount) done += window.soundEngine.burningScreamSettledCount(); // v3.91 jalti cheekh set
      let p = 0.02 + 0.96 * (total ? done / total : 0);
      if (window.__parseStats && window.__parseStats.queued > 0) p = Math.min(p, 0.97);
      return Math.min(p, 0.99);
    };
    const allLoaded = () => {
      // v3.63 ALL-LOAD GATE: match tabhi jab SAB ready — Leon +
      // saari textures + saare Leon anims, saare zombie types/clips/
      // textures settled, parse backlog zero. Slow network par loading
      // lambi hogi, par match ke beech koi download/parse/lag nahi.
      const pl = this.player, zm = this.zombieManager;
      return !!(pl && pl.isSurvivorLoaded && pl.leonTexAllLoaded && pl.leonTexAllLoaded() &&
        pl.animsSettled && pl.animsSettled() &&
        pl.actions && pl.actions['idleAiming'] && pl._m416Installed && // v4.12 purani procedural gun par match shuru nahi hoga
        zm && zm.allSettled && zm.allSettled() &&
        (!window.soundEngine || !window.soundEngine.thunderSettled || window.soundEngine.thunderSettled()) &&
        (!window.soundEngine || !window.soundEngine.playerVoiceSettled || window.soundEngine.playerVoiceSettled()) &&
        (!window.soundEngine || !window.soundEngine.burningScreamSettled || window.soundEngine.burningScreamSettled()) &&
        !(window.__parseStats && window.__parseStats.queued > 0) &&
        !(window.__loadStats && window.__loadStats.active > 0));
    };
    // v3.20 SMOOTH LOADER: drive the displayed % on requestAnimationFrame
    // (the bar only repaints on rAF anyway) with faster easing (0.25) plus
    // a small minimum creep, so the ring/bar sweep continuously instead of
    // stepping every 50ms and stalling while a big FBX parses. START is
    // still gated on allLoaded() + shown >= 0.999, so the creep can never
    // reveal it early.
    const tick = () => {
      if (this._loadingDone) return;
      // Ease the displayed % toward the real target — smooth, no jumps.
      const target = targetProgress();
      const gap = target - shown;
      // Normal: 3%/frame cap — on a 10 FPS device one frame can never jump
      // the bar (that was the laggy look). Rush (failsafe): 10%/frame, so a
      // slow device still sweeps to 100% in ~0.7s once assets are loaded.
      const cap = this._loadingRush ? 0.10 : 0.05;
      shown += Math.min(Math.max(gap * 0.25, 0.002), cap); // min creep: never stalls
      if (shown > target) shown = target;
      if (target - shown < 0.002) shown = target;
      setProgress(shown);
      // v3.35: loading label — WHAT is stuck, not just a frozen %.
      if (itemEl) {
        const item = currentLoadItem();
        const st = window.__loadStats || {};
        const liveSpeed = (st.lastAt && Date.now() - st.lastAt < 2500) ? st.speedKbps : 0;
        const speedTxt = liveSpeed ? ' · ' + liveSpeed + ' kbps' : '';
        const mbTxt = st.bytes ? ' · ' + (st.bytes / 1048576).toFixed(1) + ' MB' : '';
        const fullItem = item + speedTxt + mbTxt;
        if (fullItem !== lastItem) { itemEl.textContent = fullItem; lastItem = fullItem; }
      }
      // v3.22: the match AUTO-STARTS when the display reads 100% (no
      // second START tap — the menu START was the gesture). beginMatch
      // fires gameplayStart and kicks off the deferred loads.
      if (allLoaded() && shown >= 0.999) {
        // v3.35: the wave-1 set can complete with every zombie template
        // failed — a match with no zombies is not a match. Only start
        // when Leon + at least one zombie type are in (core clips stream
        // in after the match starts and are NOT gated here — gating them
        // would false-positive on a slow clip).
        if (!coreAssetsLoaded()) { showLoadError(); return; }
        setProgress(1);
        this._loadingDone = true;
        setTimeout(() => {
          if (tip) tip.textContent = 'ALL SYSTEMS READY';
          // v3.26: don't start yet on a portrait phone — the match waits
          // for landscape (hard gate, no escape hatch).
          this._loadingReady = true;
          this._maybeBeginMatch();
        }, 500);
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    // Rotate the flavour tip while loading.
    const tipTimer = setInterval(() => {
      if (this._loadingDone || !tip) { clearInterval(tipTimer); return; }
      tipIdx = (tipIdx + 1) % tips.length;
      tip.textContent = tips[tipIdx];
    }, 2600);
    if (startBtn) {
      // v3.22 safety net: the START button stays hidden (the match
      // auto-starts above), but if anything ever reveals it, tapping it
      // starts the match the same way.
      startBtn.addEventListener('click', () => this.beginMatch());
    }
    // Failsafe: never SNAP the bar to 100% (the old 30s failsafe did exactly
    // that — on a slow device the bar jumped 31% -> 100% in one frame, the
    // "laggy" look). Instead: if assets ARE loaded but the display is just
    // lagging, rush the easing (10%/frame cap, still smooth). If assets are
    // NOT loaded yet, wait and re-check; only as a last resort (90s) let
    // the player in with the bar at its true progress (v3.22: beginMatch,
    // not a START reveal).
    let failsafeCount = 0;
    const failsafe = () => {
      if (this._loadingDone) return;
      failsafeCount++;
      if (allLoaded()) {
        this._loadingRush = true;
      } else if (failsafeCount >= 3 &&
          !(window.__loadStats && Date.now() - window.__loadStats.lastAt < 45000)) {
        // v3.57: bytes still flowing on a slow network = keep waiting
        // (status line shows speed), never a false CONNECTION ISSUE.
        // v3.35: the failsafe must NOT start a broken match. Only force
        // it when the minimum-viable set is in (Leon + a zombie type +
        // core clips); otherwise the player gets the retry state, not a
        // degraded match with no zombies or no Leon.
        if (false) { // v3.63: aadha load karke match kabhi shuru nahi
        } else {
          showLoadError();
        }
      } else {
        setTimeout(failsafe, 30000);
      }
    };
    setTimeout(failsafe, 30000);
  }

  initThree() {
    this.scene = new THREE.Scene();
    // v3.55: deep blue-black night (not pure black) — matches the sky
    // dome gradient horizon in environment.js initSky().
    this.scene.background = new THREE.Color(0x14100e);
    this.scene.fog = new THREE.FogExp2(0x14100e, 0.022);

    this.camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.5, 140); // v3.78 near 0.2->0.5 depth precision, FP me cycleCameraMode near ghata deta hai
    this.camera.position.set(0, this.camBaseHeight, this.camBaseOffsetZ);
    this.camera.lookAt(0, 0, 0);
    this.scene.add(this.camera); // Critical: ensures camera children (FPS weapon rig) render in scene!

    // PERFORMANCE: the game was running at 10-11 FPS on a laptop and on
    // mobile. The big costs are (1) pixel ratio — a phone with DPR 2 renders
    // 4x the pixels; (2) antialiasing — very expensive on mobile GPUs;
    // (3) shadows. The REAL killer was the 4 street-lamp point lights each
    // casting shadows (a point-light shadow renders the scene 6x — 24 extra
    // renders/frame); those are now shadow-free in environment.js. So the
    // pixel ratio can be a bit higher without killing FPS: mobile 1.5
    // (sharper than 1, still 2.25x pixels not 4x), desktop capped at 1.5.
    // v3.13 used 1.0 on mobile and it looked blurry — 1.5 is the balance.
    // v3.23: renderer settings come from the Quality spec (see
    // _qualitySpec) — Low is pixelRatio 1.0, no antialias, no shadows;
    // Medium is the previous behaviour; High pushes pixelRatio to 2
    // and the shadow map to 2048. Antialias is fixed at creation, so a
    // quality change that touches it applies on the next page load
    // (the Settings UI says so); pixelRatio/shadows apply immediately.
    const qs = this._qualitySpec(this.quality);
    this._rendererAA = qs.antialias;
    this.renderer = new THREE.WebGLRenderer({ antialias: qs.antialias, powerPreference: 'high-performance' });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(qs.pixelRatio);
    this.renderer.shadowMap.enabled = qs.shadows;
    this.renderer.shadowMap.type = qs.shadowType;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.container.appendChild(this.renderer.domElement);
  }

  // ================================================================
  // v3.23 — GRAPHICS QUALITY (Low / Medium / High + auto-detect).
  // Low: pixelRatio 1.0, antialias OFF, moonlight shadows OFF — the
  // cheapest render, for low-end laptops and phones. Medium: the
  // previous settings (pixelRatio up to 1.5, antialias on desktop,
  // shadows on, shadow map 1024). High: pixelRatio up to 2, shadow
  // map 2048. No geometry, lights or zombie detail is ever removed —
  // only render cost (resolution, shadows, antialias).
  // ================================================================
  _resolveQuality(setting) {
    if (setting === 'low' || setting === 'medium' || setting === 'high') return setting;
    // Auto-detect: Low on touch/mobile or weak hardware.
    const cores = navigator.hardwareConcurrency || 8;
    const mem = navigator.deviceMemory || 8;
    if (this.isTouch || cores <= 4 || mem <= 4) return 'low';
    return 'medium';
  }

  _qualitySpec(q) {
    const dpr = window.devicePixelRatio || 1;
    if (q === 'low') {
      return { pixelRatio: Math.min(dpr, 1.3), antialias: true, shadows: false, shadowSize: 1024, shadowType: THREE.PCFShadowMap }; // v3.78 AA on + halka PR: shimmer/flicker kam, shadows off se cost balance
    }
    if (q === 'high') {
      return { pixelRatio: Math.min(dpr, 2), antialias: true, shadows: true, shadowSize: 2048, shadowType: this.isTouch ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap };
    }
    // medium (default): the previous settings.
    return { pixelRatio: this.isTouch ? 1.5 : Math.min(dpr, 1.5), antialias: true, shadows: true, shadowSize: 1536, shadowType: this.isTouch ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap };
  }

  // Apply a quality level. Pixel ratio / shadows / shadow size apply
  // immediately; antialias is fixed when the renderer is created, so
  // if the new level wants a different antialias the note in Settings
  // says it applies after a page reload (the choice is still saved,
  // so the next load uses it).
  applyQuality(q) {
    const setting = (q === 'low' || q === 'medium' || q === 'high' || q === 'auto') ? q : 'auto';
    this._qualitySetting = setting;
    try { localStorage.setItem('outbreak_quality', setting); } catch (e) {}
    this.quality = this._resolveQuality(setting);
    const spec = this._qualitySpec(this.quality);
    if (this.renderer) {
      this.renderer.setPixelRatio(spec.pixelRatio);
      this.renderer.shadowMap.enabled = spec.shadows;
      this.renderer.shadowMap.type = spec.shadowType;
      // Shadow settings only take effect after a material recompile.
      this.scene.traverse((o) => {
        if (o.isMesh && o.material) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) m.needsUpdate = true;
        }
      });
    }
    const ml = this.environment && this.environment.moonLight;
    if (ml) {
      ml.castShadow = spec.shadows;
      if (ml.shadow.mapSize.width !== spec.shadowSize) {
        ml.shadow.mapSize.set(spec.shadowSize, spec.shadowSize);
        if (ml.shadow.map) { ml.shadow.map.dispose(); ml.shadow.map = null; }
      }
    }
    // Antialias note (Settings UI).
    const note = document.getElementById('quality-note');
    if (note) {
      note.textContent = (this.renderer && spec.antialias !== this._rendererAA)
        ? 'Antialiasing changes on the next page reload — everything else applied now.'
        : '';
    }
    return this.quality;
  }

  initEnvironment() {
    this.environment = new CityEnvironment(this.scene, Math.min(16, this.renderer.capabilities.getMaxAnisotropy())); // v3.78 texture shimmer fix
  }

  initPlayer() {
    this.player = new PlayerOperator(this.scene, this.camera);
  }

  initZombies() {
    // Zombie swarm + waves. game.zombies is the live array (shared reference —
    // the manager mutates it with push/splice, never reassigns it).
    this.zombieManager = new ZombieManager(this.scene, this.environment, this.player, this);
    this.zombies = this.zombieManager.zombies;
    this.extracted = false;
  }

  // Player died: stop the swarm, show the game-over overlay with run stats
  onPlayerDeath() {
    this.isPaused = true;
    if (window.soundEngine && window.soundEngine.stopGameMusic) window.soundEngine.stopGameMusic();
    this._sdkGameplayStop(); // v3.22: the gameplay session ends here
    const over = document.getElementById('gameover-overlay');
    if (over) {
      const stats = document.getElementById('gameover-stats');
      if (stats) {
        const mins = Math.floor((600 - this.missionSeconds) / 60);
        const secs = Math.floor((600 - this.missionSeconds) % 60);
        stats.textContent = `SURVIVED ${mins}:${secs.toString().padStart(2, '0')} · WAVE ${Math.max(1, this.zombieManager.wave)} · ${this.zombieManager.kills} KILLS · LEVEL ${this.zombieManager.level}`;
      }
      over.classList.remove('hidden');
    }
    if (document.exitPointerLock) document.exitPointerLock();
  }

  // v3.20 TRY AGAIN — restart the match IN PLACE (no page reload, no
  // asset re-load, no loading screen). Resets the player, clears every
  // zombie/vial/marker from the scene, resets wave/kills/level/timer,
  // hides the overlay and starts wave 1 immediately.
  restartMatch() {
    const p = this.player;
    const zm = this.zombieManager;
    if (!p || !zm) return;
    // --- player ---
    p.hp = p.maxHp;
    p.isDead = false;
    p.isDying = false;
    p._deathTriggered = false;
    p._deathOverlayShown = false;
    p._deathTimer = 0;
    if (window.soundEngine) window.soundEngine._playerDeathPlayed = false; // v3.67 restart par death voice phir chalegi
    p.ammoClip = p.maxClip;
    p.ammoReserve = 180;
    p.stamina = 100;
    p.position.set(0, 0, 0);
    p.velocity.set(0, 0, 0);
    p.velocityY = 0;
    p.isGrounded = true;
    // clear every combat/stunt flag so nothing from the death carries over
    p.isPunching = false; p.punchTimer = 0;
    p._punchSeq = null; // v3.27: cancel any armed-E punch sequence
    p._punchUseMocap = false; p._kickUseMocap = false; p._meleeStrikeT = 0; // v3.29: cancel any mocap strike
    p._gunHandBlend = 0; p._gunClipAge = 0; p._gunPostHitT = 0; p._lhPinActive = false; // v3.29 gun solver reset
    p.boxingCombatTimer = 0;
    p.isHolstering = false; p.holsterTimer = 0;
    p.isKicking = false; p.kickTimer = 0;
    p.isDropkicking = false; p.dropkickTimer = 0;
    p.isRolling = false;
    p.isShootdodging = false;
    p.isWallRunning = false; p.isWallBackflipping = false;
    p.isReloading = false;
    p.hitFlinchT = 0;
    p._hitReactT = 0;
    p.userWeaponPreference = 'HAND';
    p.setWeaponLocation('HAND');
    if (p.mesh) { p.mesh.rotation.set(0, 0, 0); p.mesh.position.copy(p.position); }
    if (p.survivorModel) p.survivorModel.position.y = p.survivorBaseY !== undefined ? p.survivorBaseY : 0.95;
    if (p.actions && p.actions['idleAiming']) p.fadeToAction('idleAiming', 0.2);
    if (p.updateHUD) p.updateHUD();
    // --- zombies: remove every live zombie + vial + marker from the scene ---
    for (const z of zm.zombies) {
      if (z.scene) zm.scene.remove(z.scene);
    }
    zm.zombies.length = 0; // shared reference with game.zombies
    if (window.soundEngine && window.soundEngine.stopAllZombieVoices) {
      window.soundEngine.stopAllZombieVoices();
    }
    if (window.soundEngine && window.soundEngine.startGameMusic) window.soundEngine.startGameMusic();
    zm.hitMeshes.length = 0;
    zm.toSpawn.length = 0;
    for (const v of zm.xpVials) zm.scene.remove(v.mesh);
    zm.xpVials.length = 0;
    for (const m of zm.markers) zm.scene.remove(m.mesh);
    zm.markers.length = 0;
    zm.kills = 0;
    zm.totalXP = 0;
    zm.level = 1;
    zm.wave = 0;
    zm._parasiteIntroduced = false; // v3.79 restart par parasite banner phir ek baar
    zm._bossIntroduced = false; // v3.81 restart par boss cutscene phir ek baar
    this._bossCutscene = null;
    this._introCutscene = null;
    document.body.classList.remove('cutscene');
    document.body.classList.remove('intro');
    const _skipBtn = document.getElementById('cutscene-skip');
    if (_skipBtn) _skipBtn.classList.add('hidden');
    this.hideThreatBanner();
    if (this.environment && this.environment.resetBossBreach) this.environment.resetBossBreach();
    if (this.environment && this.environment.resetExplosiveDrums) this.environment.resetExplosiveDrums(); // v3.88 restart par drum wapas
    zm.gameOver = false;
    zm.breakActive = false;
    zm.updateWaveHUD();
    // --- game ---
    this.missionSeconds = 600;
    this.extracted = false;
    this.isPaused = false;
    const over = document.getElementById('gameover-overlay');
    if (over) over.classList.add('hidden');
    const title = document.getElementById('gameover-title');
    if (title) title.textContent = 'YOU DIED';
    // v3.84: restart par bhi wahi intro (skip hamesha), wave uske baad
    this.startIntroCutscene(() => {
      this._sdkGameplayStart(); // v3.22: a new gameplay session starts
      zm.startWave(1);
      this.notify('MISSION RESTART — WAVE 1 INCOMING');
    });
  }

  // Timer hit zero and the player is still alive: extraction win
  onExtraction() {
    if (this.extracted || this.zombieManager.gameOver) return;
    this.extracted = true;
    this.isPaused = true;
    if (window.soundEngine && window.soundEngine.stopGameMusic) window.soundEngine.stopGameMusic();
    this._sdkGameplayStop(); // v3.22: the gameplay session ends here
    const over = document.getElementById('gameover-overlay');
    if (over) {
      const title = document.getElementById('gameover-title');
      if (title) title.textContent = 'EXTRACTION COMPLETE';
      const stats = document.getElementById('gameover-stats');
      if (stats) {
        stats.textContent = `YOU SURVIVED THE FULL 10 MINUTES · WAVE ${Math.max(1, this.zombieManager.wave)} · ${this.zombieManager.kills} KILLS · LEVEL ${this.zombieManager.level}`;
      }
      over.classList.remove('hidden');
    }
    if (document.exitPointerLock) document.exitPointerLock();
  }

  initInputListeners() {
    // Keyboard Input
    window.addEventListener('keydown', (e) => {
      this.input.keys[e.code] = true;
      if (e.key === 'Alt') this.input.keys['Alt'] = true;

      if (e.code === 'Space' || e.code === 'AltLeft' || e.code === 'AltRight' || e.key === 'Alt') {
        e.preventDefault();
      }

      // [V] Switch Camera Mode
      if (e.code === 'KeyV') {
        this.cycleCameraMode();
      }

      if (e.code === 'Escape') {
        this.toggleSettingsModal();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.input.keys[e.code] = false;
      if (e.key === 'Alt') {
        this.input.keys['Alt'] = false;
        this.input.keys['AltLeft'] = false;
        this.input.keys['AltRight'] = false;
      }
    });

    // Prevent stuck keys on tab switch, window blur, or modal open
    window.addEventListener('blur', () => {
      this.input.keys = {};
      this.input.mouseLeftHeld = false;
      this.input.mouseRightHeld = false;
      this.input.fireQueued = false;
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.input.keys = {};
        this.input.mouseLeftHeld = false;
        this.input.mouseRightHeld = false;
      }
    });

    // Mouse Movement & Crosshair
    const crosshairEl = document.getElementById('custom-crosshair');

    window.addEventListener('mousemove', (e) => {
      this.input.mouseScreen.x = e.clientX;
      this.input.mouseScreen.y = e.clientY;

      // Update Custom Reticle Position
      if (crosshairEl) {
        if (this.cameraModes[this.cameraModeIndex] === 'TOP_DOWN') {
          crosshairEl.style.left = `${e.clientX}px`;
          crosshairEl.style.top = `${e.clientY}px`;
        } else {
          crosshairEl.style.left = `50%`;
          crosshairEl.style.top = `50%`;
        }
      }

      this.input.mouseNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.input.mouseNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;

      // v4.11: lock ho to movementX/Y (kinara nahi), lock na ho to
      // client delta — touchpad par movementX kabhi 0 aata hai, isliye
      // camera kabhi chalta tha kabhi nahi.
      const locked = document.pointerLockElement === this.container;
      let dx, dy;
      if (locked) { dx = e.movementX || 0; dy = e.movementY || 0; }
      else if (this._lastMouseX === undefined || this._lastMouseX === null) { dx = 0; dy = 0; }
      else { dx = e.clientX - this._lastMouseX; dy = e.clientY - this._lastMouseY; }
      this._lastMouseX = e.clientX; this._lastMouseY = e.clientY;
      this._applyLookDelta(dx, dy, 0.0020);
    });

    // Pointer lock for immersive 3rd/1st person modes (desktop only — touch
    // devices use drag-to-look and have no pointer lock).
    this.container.addEventListener('click', () => this._requestPointerLock());
    document.addEventListener('pointerlockchange', () => {
      this._lastMouseX = null; this._lastMouseY = null; // lock badle to jump nahi
    });

    // Mouse Buttons (desktop only — on touch the Fire/ADS buttons set these
    // flags directly; a synthetic mousedown from a camera-drag touch must
    // never fire the gun).
    window.addEventListener('mousedown', (e) => {
      if (this.isPaused || this.isTouch) return;
      // v4.11: fire/aim dabate hi lock — HUD par click bhi kaam kare.
      if (!(e.target && e.target.closest && e.target.closest('button, .modal-backdrop, #menu-screen, #settings-modal'))) {
        this._requestPointerLock();
      }
      if (e.button === 0) { this.input.mouseLeftHeld = true; this.input.fireQueued = true; if (this.player) this.player.fireTimer = 0; }
      if (e.button === 2) {
        // Hold Right-Click to Aim (Combat Strafe Mode / ADS)
        this.player.isAiming = true;
        this.input.mouseRightHeld = true;
        if (window.soundEngine && window.soundEngine.playScope) window.soundEngine.playScope(true);
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (this.isTouch) return;
      if (e.button === 0) this.input.mouseLeftHeld = false;
      if (e.button === 2) {
        // Releasing Right-Click returns immediately to Free-Roam Turning!
        this.player.isAiming = false;
        this.input.mouseRightHeld = false;
        if (window.soundEngine && window.soundEngine.playScope) window.soundEngine.playScope(false);
      }
    });

    window.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // --- MOBILE TOUCH CONTROLS (v3.8, PUBG-style) ---
  // Left thumb: floating virtual joystick (movement). Right thumb: drag the
  // game area to look around, plus icon buttons for every keyboard action.
  // All of it drives the SAME window.input object the keyboard/mouse use,
  // so no player logic is duplicated. Desktop (no touch) never sees this.
  initTouchControls() {
    if (!this.isTouch) return;
    document.body.classList.add('touch');
    const touchUI = document.getElementById('touch-ui');
    if (touchUI) touchUI.setAttribute('aria-hidden', 'false');
    // Short camera label from the start (the HTML ships the long desktop one).
    const camTextEl = document.getElementById('camera-mode-text');
    if (camTextEl) camTextEl.textContent = '3RD';
    const input = this.input;
    const self = this;

    // Keep the touch state in one place so a lost finger never sticks a key.
    const clearTouchInput = () => {
      input.joyX = 0; input.joyY = 0; input.joyActive = false;
      input.keys['ShiftLeft'] = false;
      input.mouseLeftHeld = false;
      input.mouseRightHeld = false;
      input.fireQueued = false;
      ['Space', 'KeyR', 'KeyE', 'AltLeft', 'KeyC', 'KeyK', 'KeyQ'].forEach((k) => { input.keys[k] = false; });
    };
    window.addEventListener('blur', clearTouchInput);
    document.addEventListener('visibilitychange', () => { if (document.hidden) clearTouchInput(); });

    // ---- Virtual joystick (floating: appears where the left thumb lands) ----
    const zone = document.getElementById('joystick-zone');
    const base = document.getElementById('joystick-base');
    const knob = document.getElementById('joystick-knob');
    if (zone && base && knob) {
      const R = 40; // knob travel radius (px) — base is 96px wide
      let joyId = null;
      let cx = 0, cy = 0; // base centre in screen px
      const setKnob = (dx, dy) => { knob.style.transform = `translate(${dx}px, ${dy}px)`; };
      const endJoy = () => {
        joyId = null;
        setKnob(0, 0);
        input.joyX = 0; input.joyY = 0; input.joyActive = false;
        input.keys['ShiftLeft'] = false;
        // Park the base back at its home spot (clear top so bottom wins)
        base.style.left = '20px'; base.style.top = 'auto'; base.style.bottom = '20px';
      };
      zone.addEventListener('touchstart', (e) => {
        e.preventDefault();
        if (joyId !== null) return;
        const t = e.changedTouches[0];
        joyId = t.identifier;
        // Float the base to the thumb (clamped inside the zone)
        const zr = zone.getBoundingClientRect();
        cx = Math.max(zr.left + 48, Math.min(t.clientX, zr.right - 48));
        cy = Math.max(zr.top + 48, Math.min(t.clientY, zr.bottom - 48));
        base.style.left = (cx - zr.left - 48) + 'px';
        base.style.top = (cy - zr.top - 48) + 'px';
        base.style.bottom = 'auto';
        input.joyActive = true;
      }, { passive: false });
      zone.addEventListener('touchmove', (e) => {
        e.preventDefault();
        for (const t of e.changedTouches) {
          if (t.identifier !== joyId) continue;
          let dx = t.clientX - cx;
          let dy = t.clientY - cy;
          const len = Math.hypot(dx, dy);
          if (len > R) { dx = dx / len * R; dy = dy / len * R; }
          setKnob(dx, dy);
          input.joyX = dx / R;
          input.joyY = dy / R;
          input.joyActive = true;
          // Push the stick to the edge = sprint (PUBG auto-sprint)
          input.keys['ShiftLeft'] = len >= R * 0.92;
        }
      }, { passive: false });
      const joyEnd = (e) => {
        for (const t of e.changedTouches) {
          if (t.identifier === joyId) endJoy();
        }
      };
      zone.addEventListener('touchend', joyEnd);
      zone.addEventListener('touchcancel', joyEnd);
    }

    // ---- Camera drag: drag the game area (right side) to look ----
    // Touches on buttons/joystick never reach the container (separate DOM),
    // so this is only the bare game area. Also feeds mouseNDC so top-down
    // aiming follows the last touch point, and moves the crosshair with the
    // finger in TOP_DOWN (like the desktop mouse does).
    let camId = null;
    let lastX = 0, lastY = 0;
    const crosshairEl = document.getElementById('custom-crosshair');
    const moveCrosshair = (x, y) => {
      if (!crosshairEl) return;
      if (this.cameraModes[this.cameraModeIndex] === 'TOP_DOWN') {
        crosshairEl.style.left = x + 'px';
        crosshairEl.style.top = y + 'px';
      } else {
        crosshairEl.style.left = '50%';
        crosshairEl.style.top = '50%';
      }
    };
    const onCamStart = (e) => {
      const t = e.changedTouches[0];
      camId = t.identifier;
      lastX = t.clientX; lastY = t.clientY;
      input.mouseScreen.x = t.clientX;
      input.mouseScreen.y = t.clientY;
      input.mouseNDC.x = (t.clientX / window.innerWidth) * 2 - 1;
      input.mouseNDC.y = -(t.clientY / window.innerHeight) * 2 + 1;
      moveCrosshair(t.clientX, t.clientY);
    };
    const onCamMove = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier !== camId) continue;
        e.preventDefault();
        const dx = t.clientX - lastX;
        const dy = t.clientY - lastY;
        lastX = t.clientX; lastY = t.clientY;
        input.mouseScreen.x = t.clientX;
        input.mouseScreen.y = t.clientY;
        input.mouseNDC.x = (t.clientX / window.innerWidth) * 2 - 1;
        input.mouseNDC.y = -(t.clientY / window.innerHeight) * 2 + 1;
        moveCrosshair(t.clientX, t.clientY);
        // v4.10 mobile: pehle 0.00484 rad/px tha (jhatka), ab stable gain.
        this._applyLookDelta(dx, dy, 0.0036);
      }
    };
    const onCamEnd = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === camId) camId = null;
      }
    };
    this.container.addEventListener('touchstart', (e) => {
      e.preventDefault();
      onCamStart(e);
    }, { passive: false });
    this.container.addEventListener('touchmove', onCamMove, { passive: false });
    this.container.addEventListener('touchend', onCamEnd);
    this.container.addEventListener('touchcancel', onCamEnd);

    // ---- Action buttons ----
    // Hold actions set state while the finger is down; tap actions pulse a
    // key once (the player code edge-triggers on those, same as a keypress).
    const pulseKey = (code, ms = 160) => {
      input.keys[code] = true;
      setTimeout(() => { input.keys[code] = false; }, ms);
    };
    const bindBtn = (action, down, up) => {
      // v3.52: bind ALL buttons with the action (two FIRE buttons L+R).
      const btns = document.querySelectorAll(`#touch-buttons [data-action="${action}"]`);
      btns.forEach((btn) => {
        const pointers = new Set();
        // v3.53 STUCK-FIRE FIX: one finger fires BOTH pointerdown and
        // touchstart, so press() ran twice (fireHeld=2) but up() ran
        // once — the count leaked and firing continued seconds after
        // release. down() now fires only on the FIRST id, up() only
        // when the LAST id leaves, whatever ids the browser gave us.
        const press = (id) => {
          if (pointers.has(id)) return;
          const first = pointers.size === 0;
          pointers.add(id);
          btn.classList.add('active');
          if (first) down();
        };
        const release = (id) => {
          if (!pointers.delete(id)) return;
          if (pointers.size === 0) { btn.classList.remove('active'); if (up) up(); }
        };
        const releaseAll = () => {
          if (pointers.size === 0) return;
          pointers.clear();
          btn.classList.remove('active');
          if (up) up();
        };
        // v3.52 PUBG drag-aim: RIGHT fire button hold+drag rotates
        // camera/aim while firing continues; left fire is plain hold.
        const dragAim = btn.classList.contains('tbtn-fire-right');
        let lastPX = 0, lastPY = 0;
        const dragMove = (x, y) => {
          const dx = x - lastPX, dy = y - lastPY;
          lastPX = x; lastPY = y;
          input.mouseScreen.x = x; input.mouseScreen.y = y;
          input.mouseNDC.x = (x / window.innerWidth) * 2 - 1;
          input.mouseNDC.y = -(y / window.innerHeight) * 2 + 1;
          self._applyLookDelta(dx, dy, 0.0036); // fire-drag aim, camera-drag jaisa hi smooth
        };
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault(); e.stopPropagation();
          try { btn.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
          lastPX = e.clientX; lastPY = e.clientY;
          press(e.pointerId);
        }, { passive: false });
        if (dragAim) {
          btn.addEventListener('pointermove', (e) => {
            if (!pointers.has(e.pointerId)) return;
            e.preventDefault(); dragMove(e.clientX, e.clientY);
          }, { passive: false });
          btn.addEventListener('touchmove', (e) => {
            e.preventDefault(); e.stopPropagation();
            for (const tt of e.changedTouches)
              if (pointers.has('t' + tt.identifier)) dragMove(tt.clientX, tt.clientY);
          }, { passive: false });
        }
        // touchstart fallback: some Android browsers delay/drop pointerdown
        // on rapid taps — firing must start on the FIRST tap, every time.
        btn.addEventListener('touchstart', (e) => {
          e.preventDefault(); e.stopPropagation();
          for (const t of e.changedTouches) { lastPX = t.clientX; lastPY = t.clientY; press('t' + t.identifier); }
        }, { passive: false });
        btn.addEventListener('pointerup', (e) => release(e.pointerId));
        btn.addEventListener('pointercancel', (e) => release(e.pointerId));
        btn.addEventListener('lostpointercapture', (e) => release(e.pointerId));
        btn.addEventListener('touchend', (e) => { e.preventDefault(); for (const t of e.changedTouches) release('t' + t.identifier); }, { passive: false });
        btn.addEventListener('touchcancel', (e) => { for (const t of e.changedTouches) release('t' + t.identifier); });
        btn.addEventListener('contextmenu', (e) => e.preventDefault());
        // v3.53: release can land off-button (drag-aim slide-off,
        // capture lost, app switch) — window-level ends + blur clear
        // held state immediately. Release = band, turant.
        window.addEventListener('pointerup', (e) => release(e.pointerId));
        window.addEventListener('pointercancel', (e) => release(e.pointerId));
        window.addEventListener('touchend', (e) => { for (const t of e.changedTouches) release('t' + t.identifier); }, { passive: true });
        window.addEventListener('touchcancel', (e) => { for (const t of e.changedTouches) release('t' + t.identifier); }, { passive: true });
        window.addEventListener('blur', releaseAll);
        document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
      });
    };
    // v3.52: fire held-count across BOTH fire buttons; releasing one
    // finger never stops firing while the other is held. Tap = instant
    // first shot (fireTimer zeroed), hold = continuous auto fire.
    let fireHeld = 0;
    bindBtn('fire',
      () => { fireHeld++; input.mouseLeftHeld = true; input.fireQueued = true; if (self.player) self.player.fireTimer = 0; },
      () => { fireHeld = Math.max(0, fireHeld - 1); if (fireHeld === 0) input.mouseLeftHeld = false; });
    bindBtn('aim',
      () => { input.mouseRightHeld = true; },
      () => { input.mouseRightHeld = false; });
    bindBtn('jump', () => pulseKey('Space'));
    bindBtn('crouch', () => pulseKey('ControlLeft')); // Ctrl is a toggle in player.js
    bindBtn('reload', () => pulseKey('KeyR'));
    bindBtn('punch', () => pulseKey('KeyE'));
    bindBtn('sprint',
      () => { input.keys['ShiftLeft'] = true; },
      () => { input.keys['ShiftLeft'] = false; });
    bindBtn('dodge', () => pulseKey('AltLeft'));
    bindBtn('roll', () => pulseKey('KeyC'));
    bindBtn('kick', () => pulseKey('KeyK'));
    bindBtn('holster', () => pulseKey('KeyQ'));
    bindBtn('view', () => self.cycleCameraMode());
    bindBtn('fullscreen', () => self.toggleFullscreen());
    // v4.09 corner pause (mobile): settings/pause panel khulta hai,
    // wahan RESUME + BACK TO MENU dono hain.
    bindBtn('pause', () => self.toggleSettingsModal(true));

    // Auto-fullscreen on the FIRST tap anywhere (a user gesture, so the
    // browser allows it). After that the fullscreen button toggles it.
    // (Skips taps on the fullscreen button itself — its own handler toggles —
    // and on the loading screen / START button, which handles fullscreen
    // itself; otherwise START would toggle fullscreen twice.)
    // BUG FIX: the listener was NOT removed when it skipped the START tap,
    // so the player's first gameplay tap (2-3s after START) toggled
    // fullscreen OFF again. Now: if fullscreen is already on, just remove
    // the listener and do nothing.
    const goFullscreenOnce = (e) => {
      if (document.fullscreenElement) {
        document.removeEventListener('touchstart', goFullscreenOnce);
        document.removeEventListener('pointerdown', goFullscreenOnce);
        return;
      }
      // v3.22: also skip taps on the menu screen — onMenuStart requests
      // fullscreen itself on the START tap, and a second request from
      // this listener would toggle it straight back off.
      if (e.target && e.target.closest && (e.target.closest('[data-action="fullscreen"]') || e.target.closest('#loading-screen') || e.target.closest('#menu-screen'))) return;
      self.toggleFullscreen();
      document.removeEventListener('touchstart', goFullscreenOnce);
      document.removeEventListener('pointerdown', goFullscreenOnce);
    };
    document.addEventListener('touchstart', goFullscreenOnce, { passive: true });
    document.addEventListener('pointerdown', goFullscreenOnce, { passive: true });

    // Top-bar camera box is also tappable on touch (same as the View button).
    const camBox = document.getElementById('camera-mode-box');
    if (camBox) {
      camBox.style.pointerEvents = 'auto';
      camBox.addEventListener('click', () => self.cycleCameraMode());
    }
  }

  // --- Portrait mode / rotate prompt (v3.25, reworked v3.26) ---
  // iOS Safari has no fullscreen API and no orientation lock, and no
  // browser can force a rotation — so the rotate overlay does the asking.
  // v3.26: the overlay is shown ONLY by JS (body.show-rotate-prompt),
  // never by a CSS media query at page load — v3.25's auto-show covered
  // the menu on portrait phones, so Android users could never reach
  // START. This code: (a) shows the iPhone "Add to Home Screen" tip when
  // not in standalone mode, (b) pauses the match while the overlay covers
  // the screen so zombies don't kill a player who can't see, and
  // auto-resumes on landscape ONLY if this listener paused it — never
  // touches a manual/settings pause (settings close re-applies this rule
  // too, see toggleSettingsModal). The prompt itself is driven by
  // _syncRotatePrompt(), which mirrors the pause state and the loading
  // gate; _applyPortraitPause() itself is unchanged from v3.25.
  initPortraitMode() {
    this._isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) && !window.MSStream;
    this._isStandalone = (window.navigator && window.navigator.standalone === true) ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    if (this._isIOS && !this._isStandalone) {
      document.body.classList.add('ios-not-standalone');
      const hsTip = document.getElementById('menu-hs-tip');
      if (hsTip) hsTip.classList.remove('hidden');
    }
    if (!window.matchMedia) return;
    this._portraitMQ = window.matchMedia('(orientation: portrait) and (pointer: coarse)');
    // v3.26: every rotation event also re-syncs the prompt (loading gate
    // + mid-match pause). _applyPortraitPause() itself is untouched.
    const onChange = () => { this._applyPortraitPause(); this._syncRotatePrompt(); };
    if (this._portraitMQ.addEventListener) this._portraitMQ.addEventListener('change', onChange);
    else if (this._portraitMQ.addListener) this._portraitMQ.addListener(onChange);
    // Rotation also fires orientationchange — a second trigger, so the
    // pause never depends on one event type alone.
    window.addEventListener('orientationchange', onChange);
    this._applyPortraitPause();
  }

  // --- Rotate prompt + loading gate (v3.26) ---
  // Portrait is read from the LIVE viewport dimensions (always fresh),
  // never from a MediaQueryList value (which can lag a rotation) — the
  // same rule _applyPortraitPause uses.
  _isPortraitPhone() {
    return this.isTouch && window.innerHeight > window.innerWidth;
  }

  // Show/hide the rotate prompt. loadingMode=true renders it as a slim
  // bottom banner over the loading screen (progress bar stays visible);
  // false is the full-screen overlay used for the mid-match pause.
  _setRotatePrompt(show, loadingMode) {
    document.body.classList.toggle('show-rotate-prompt', !!show);
    document.body.classList.toggle('rp-loading', !!show && !!loadingMode);
    const rp = document.getElementById('rotate-prompt');
    if (rp) rp.setAttribute('aria-hidden', show ? 'false' : 'true');
  }

  // The loading-phase gate: while wave-1 is loading (or finished and
  // waiting), a portrait touch device sees the prompt banner and the
  // match is held; landscape clears it and starts the match if loading
  // is already done. No-op before loading starts and after the match
  // starts — the mid-match pause owns the prompt from then on.
  // GRACE: a portrait reading can be TRANSIENT — on Android, entering
  // fullscreen fires a resize while still portrait, and the orientation
  // lock rotates a beat later. Showing the prompt on that first portrait
  // reading would flash it on every Android start. So a portrait reading
  // only ARMS a 500ms grace timer; the prompt shows only if the device
  // is STILL portrait when it fires. Any landscape reading cancels the
  // pending show. (Proven by probe_android_flash.mjs: the banner showed
  // ~14s after START on a blocked main thread — the 900ms timer itself
  // can also fire late, so the grace re-checks live dimensions.)
  _checkRotateGate() {
    if (!this._matchLoadStarted || this._matchStarted) return;
    if (this._isPortraitPhone()) {
      if (this._rotateGateTimer) return; // grace already pending
      this._rotateGateTimer = setTimeout(() => {
        this._rotateGateTimer = null;
        if (this._matchLoadStarted && !this._matchStarted && this._isPortraitPhone()) {
          this._setRotatePrompt(true, true);
          this._rotateGated = true;
        }
      }, 500);
    } else {
      if (this._rotateGateTimer) { clearTimeout(this._rotateGateTimer); this._rotateGateTimer = null; }
      this._setRotatePrompt(false, false);
      this._rotateGated = false;
      if (this._loadingReady) this.beginMatch();
    }
  }

  // Start the match only when loading is done AND the device is
  // landscape (on touch). A portrait phone waits at the loading screen
  // with the rotate prompt until it is turned — hard gate, no escape
  // hatch (user's explicit instruction). Desktop / landscape start
  // immediately, exactly as before.
  _maybeBeginMatch() {
    if (this._matchStarted || !this._loadingReady) return;
    if (this._isPortraitPhone()) {
      this._setRotatePrompt(true, true);
      this._rotateGated = true;
      return;
    }
    this._setRotatePrompt(false, false);
    this._rotateGated = false;
    this.beginMatch();
  }

  // Single source of truth for prompt visibility, called after every
  // event that can change orientation or match phase (post-START timer,
  // resize, rotation events, settings close). Menu phase: nothing to do
  // (the prompt never shows there). Loading phase: the gate owns it.
  // Match running: it follows the portrait-pause state; a manual /
  // settings pause leaves it alone.
  _syncRotatePrompt() {
    if (!this._matchStarted) {
      this._checkRotateGate();
      return;
    }
    if (this._portraitPaused) this._setRotatePrompt(true, false);
    else if (!this.isPaused) this._setRotatePrompt(false, false);
  }

  _applyPortraitPause() {
    if (!this._matchStarted) return;
    const modal = document.getElementById('settings-modal');
    const over = document.getElementById('gameover-overlay');
    const blocked = (modal && !modal.classList.contains('hidden')) ||
      (over && !over.classList.contains('hidden'));
    // Portrait is read from the live viewport dimensions (always fresh),
    // not the MediaQueryList value (which can lag a rotation).
    const portraitPhone = this.isTouch && window.innerHeight > window.innerWidth;
    if (portraitPhone) {
      // Portrait phone: pause behind the overlay (only if actually running).
      if (!this.isPaused && !blocked) {
        this.isPaused = true;
        this._portraitPaused = true;
        this._sdkGameplayStop();
      }
    } else if (this._portraitPaused) {
      // Back to landscape: resume only if WE paused it and nothing else holds a pause.
      if (!blocked) {
        this.isPaused = false;
        this._portraitPaused = false;
        this._sdkGameplayStart();
      }
    }
  }

  // --- Fullscreen (mobile) ---
  // Browsers only allow fullscreen from a user gesture, so we request it on
  // the first tap and also offer the fullscreen button to toggle it back.
  // On entering fullscreen we also try to lock landscape (Android Chrome
  // only — iOS Safari does not support it; wrapped so it never breaks).
  toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        if (document.exitFullscreen) document.exitFullscreen();
      } else {
        const el = document.documentElement;
        const p = el.requestFullscreen ? el.requestFullscreen()
          : (el.webkitRequestFullscreen ? el.webkitRequestFullscreen() : null);
        if (p && p.then) {
          p.then(() => { this.lockLandscape(); }).catch(() => {});
        } else {
          this.lockLandscape();
        }
      }
    } catch (_) { /* fullscreen unavailable — the game still fills the viewport */ }
  }

  lockLandscape() {
    try {
      if (screen.orientation && screen.orientation.lock) {
        screen.orientation.lock('landscape').catch(() => {});
      }
    } catch (_) { /* orientation lock unsupported — user rotates manually */ }
  }

  cycleCameraMode() {
    this.cameraModeIndex = (this.cameraModeIndex + 1) % this.cameraModes.length;
    const mode = this.cameraModes[this.cameraModeIndex];

    // v3.78 depth precision: TP/TOP me near 0.5 (gate/wall flicker kam),
    // FP me gun paas hai isiliye near 0.08.
    this.camera.near = (mode === 'FIRST_PERSON') ? 0.08 : 0.5;
    this.camera.updateProjectionMatrix();
    const modeTextEl = document.getElementById('camera-mode-text');
    // Touch HUD is icon-first: short 3-letter codes instead of the long label.
    const short = this.isTouch;
    let label = short ? '3RD' : '3RD PERSON (GTA)';
    if (mode === 'TOP_DOWN') label = short ? 'TOP' : 'TOP-DOWN (50°)';
    else if (mode === 'FIRST_PERSON') label = short ? '1ST' : '1ST PERSON (FPS)';

    if (modeTextEl) modeTextEl.textContent = label;
    this.notify(`CAMERA VIEW: ${label}`);

    // If switching to 3rd or 1st person, initialize yaw to player's current facing direction
    if (mode !== 'TOP_DOWN') {
      this._snapCameraLook(this.player.mesh.rotation.y, 0.05);
      this._requestPointerLock();
    } else {
      if (document.exitPointerLock) {
        document.exitPointerLock();
      }
    }
  }

  initSettingsModal() {
    const modal = document.getElementById('settings-modal');
    const closeBtn = document.getElementById('close-settings-btn');
    const resumeBtn = document.getElementById('resume-game-btn');
    const sensSlider = document.getElementById('sensitivity-slider');
    const sensVal = document.getElementById('sensitivity-val');
    const camSlider = document.getElementById('camera-height-slider');
    const camVal = document.getElementById('cam-height-val');
    const laserSelect = document.getElementById('laser-color-select');
    const sfxToggle = document.getElementById('sfx-toggle');

    if (closeBtn) closeBtn.addEventListener('click', () => this.toggleSettingsModal(false));
    if (resumeBtn) resumeBtn.addEventListener('click', () => this.toggleSettingsModal(false));
    const backMenuBtn = document.getElementById('back-to-menu-btn');
    if (backMenuBtn) backMenuBtn.addEventListener('click', () => this.returnToMenu());

    if (sensSlider) {
      sensSlider.value = String(this.input.sensitivity);
      if (sensVal) sensVal.textContent = `${this.input.sensitivity.toFixed(1)}x`;
      sensSlider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        this.input.sensitivity = val;
        sensVal.textContent = `${val.toFixed(1)}x`;
        try { localStorage.setItem('outbreak_sensitivity', String(val)); } catch (err) {}
      });
    }

    if (camSlider) {
      camSlider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        this.camBaseHeight = val;
        this.camBaseOffsetZ = val * 0.75;
        camVal.textContent = `${val}m`;
      });
    }

    if (laserSelect) {
      laserSelect.addEventListener('change', (e) => {
        this.player.setLaserColor(parseInt(e.target.value.replace('#', '0x')));
      });
    }

    if (sfxToggle) {
      sfxToggle.addEventListener('change', (e) => {
        window.soundEngine.enabled = e.target.checked;
      });
    }

    // v3.22: menu theme music toggle (Settings). Mute stops the theme;
    // re-enabling restarts it while the menu is still showing.
    const musicToggle = document.getElementById('menu-music-toggle');
    if (musicToggle) {
      musicToggle.addEventListener('change', (e) => {
        if (window.soundEngine && window.soundEngine.setMenuMusicEnabled) {
          window.soundEngine.setMenuMusicEnabled(e.target.checked);
        }
      });
    }

    // v3.23: Graphics Quality select. The choice persists (localStorage)
    // and applies immediately for pixel ratio / shadows; antialiasing
    // needs a page reload (the note under the select says so).
    const qualitySelect = document.getElementById('quality-select');
    if (qualitySelect) {
      qualitySelect.value = this._qualitySetting;
      qualitySelect.addEventListener('change', (e) => {
        this.applyQuality(e.target.value);
      });
    }
  }

  toggleSettingsModal(forceState) {
    const modal = document.getElementById('settings-modal');
    if (!modal) return;
    // v3.23 FIX: modal visibility is decided by the INTENT (open / close
    // / toggle), not by isPaused. The old code drove visibility from
    // isPaused AFTER the menu guard forced isPaused=true — so in the
    // menu the close/resume buttons could never hide the modal: it
    // stayed open over the screen and the START button was unclickable.
    // (Found by the v3.23 smoke test: the match never started after the
    // settings modal was opened and "closed" from the menu.)
    let show;
    if (forceState !== undefined) {
      show = !!forceState;
    } else {
      // Toggle: open if currently hidden, close if currently visible.
      show = modal.classList.contains('hidden');
    }
    // v3.22: before the match starts (menu), the game stays paused no
    // matter what the modal buttons do — but the modal itself closes.
    this.isPaused = show ? true : (this._matchStarted ? false : true);

    modal.classList.toggle('hidden', !show);
    // v4.09: match ke beech pause se khule to title PAUSED, menu se
    // khule to settings wala title. Resume button sirf match me.
    const title = document.getElementById('settings-title');
    if (title) title.textContent = this._matchStarted ? '⏸ PAUSED — SETTINGS' : 'TACTICAL CONFIGURATION';
    const resumeBtn = document.getElementById('resume-game-btn');
    if (resumeBtn) resumeBtn.style.display = this._matchStarted ? '' : 'none';
    const backBtn = document.getElementById('back-to-menu-btn');
    if (backBtn) backBtn.style.display = this._matchStarted ? '' : 'none';
    // v3.25: closing settings must not unpause a portrait-paused match.
    // v3.26: re-sync the prompt too (a portrait-paused match keeps it).
    if (!show) { this._applyPortraitPause(); this._syncRotatePrompt(); }
    if (show) {
      this.input.mouseLeftHeld = false;
      this.input.mouseRightHeld = false;
      if (document.exitPointerLock) document.exitPointerLock();
      // v3.22: pausing stops the gameplay session (CrazyGames SDK).
      if (this._matchStarted) this._sdkGameplayStop();
    } else if (this._matchStarted) {
      // Resuming re-starts the gameplay session.
      this._sdkGameplayStart();
    }
  }

  // v4.09 BACK TO MENU (pause/settings + game-over se): match band,
  // maidan saaf, menu wapas. Dobara START dabane par loading gate
  // (sab cache me hai, turant) -> intro -> wave 1, bilkul naya match.
  returnToMenu() {
    const p = this.player, zm = this.zombieManager;
    const modal = document.getElementById('settings-modal');
    if (modal) modal.classList.add('hidden');
    this._sdkGameplayStop();
    if (window.soundEngine) {
      if (window.soundEngine.stopGameMusic) window.soundEngine.stopGameMusic();
      if (window.soundEngine.stopAllZombieVoices) window.soundEngine.stopAllZombieVoices();
      if (window.soundEngine.startMenuMusic) window.soundEngine.startMenuMusic();
    }
    if (zm) {
      for (const z of zm.zombies) if (z.scene) zm.scene.remove(z.scene);
      zm.zombies.length = 0;
      zm.hitMeshes.length = 0;
      zm.toSpawn.length = 0;
      for (const v of zm.xpVials) zm.scene.remove(v.mesh);
      zm.xpVials.length = 0;
      for (const m of zm.markers) zm.scene.remove(m.mesh);
      zm.markers.length = 0;
      zm.kills = 0; zm.totalXP = 0; zm.level = 1; zm.wave = 0;
      zm._parasiteIntroduced = false; zm._bossIntroduced = false;
      zm.gameOver = false; zm.breakActive = false;
      if (zm.updateWaveHUD) zm.updateWaveHUD();
    }
    if (p) {
      p.hp = p.maxHp; p.isDead = false; p.isDying = false;
      p._deathTriggered = false; p._deathOverlayShown = false; p._deathTimer = 0;
      p.ammoClip = p.maxClip; p.ammoReserve = 180; p.stamina = 100;
      p.position.set(0, 0, 0); p.velocity.set(0, 0, 0); p.velocityY = 0;
      p.isPunching = false; p.isKicking = false; p.isRolling = false;
      p.isShootdodging = false; p.isWallRunning = false; p.isWallBackflipping = false;
      p.isReloading = false; p._punchSeq = null;
      p.userWeaponPreference = 'HAND';
      if (p.setWeaponLocation) p.setWeaponLocation('HAND');
      if (p.mesh) { p.mesh.rotation.set(0, 0, 0); p.mesh.position.copy(p.position); }
      if (p.updateHUD) p.updateHUD();
    }
    this._bossCutscene = null; this._introCutscene = null;
    document.body.classList.remove('cutscene', 'intro');
    const skipBtn = document.getElementById('cutscene-skip');
    if (skipBtn) skipBtn.classList.add('hidden');
    if (this.hideThreatBanner) this.hideThreatBanner();
    if (this.environment && this.environment.resetBossBreach) this.environment.resetBossBreach();
    if (this.environment && this.environment.resetExplosiveDrums) this.environment.resetExplosiveDrums();
    this.missionSeconds = 600;
    this.extracted = false;
    this.input.mouseLeftHeld = false; this.input.mouseRightHeld = false;
    this.input.joyX = 0; this.input.joyY = 0; this.input.joyActive = false;
    const over = document.getElementById('gameover-overlay');
    if (over) over.classList.add('hidden');
    const loading = document.getElementById('loading-screen');
    if (loading) loading.classList.add('hidden');
    this._matchStarted = false;
    this._matchLoadStarted = false;
    this._loadingDone = false;
    this._loadingReady = false;
    this.isPaused = true;
    const menu = document.getElementById('menu-screen');
    if (menu) menu.classList.remove('gone');
    document.body.classList.add('menu-open');
    if (document.exitPointerLock) document.exitPointerLock();
  }

  async initCrazyGamesSDK() {
    try {
      if (window.CrazyGames && window.CrazyGames.SDK) {
        await window.CrazyGames.SDK.init();
        console.log('[CrazyGames] SDK v3 Initialized successfully.');
        // v3.22: gameplayStart is NOT fired here — it fires in beginMatch,
        // when the player enters a playable state. Firing it at startup
        // counted the whole menu + loading time as "initial download".
      }
    } catch (err) {
      console.warn('[CrazyGames] SDK Init skipped (running in local sandbox):', err);
    }
  }

  // v3.79 STEP 2 — special zombie pehli baar aaye to lower-third naam
  // banner. Koi pause/cutscene/camera-move nahi: player khelta rehta hai.
  showThreatBanner(name, sub, opts) {
    const banner = document.getElementById('threat-banner');
    if (!banner) return;
    const nameEl = document.getElementById('threat-banner-name');
    const subEl = document.getElementById('threat-banner-sub');
    const kickEl = document.getElementById('threat-banner-kicker-text');
    if (nameEl) nameEl.textContent = name || 'SPRINTER';
    if (subEl) subEl.textContent = sub || 'EXTREME SPEED — KEEP YOUR DISTANCE';
    if (kickEl) kickEl.textContent = (opts && opts.kicker) || 'NEW THREAT DETECTED';
    banner.classList.toggle('boss', !!(opts && opts.boss)); // v3.81 boss naam bada
    banner.classList.remove('show');
    void banner.offsetWidth; // animation restart
    banner.classList.add('show');
    clearTimeout(this._threatBannerTimer);
    this._threatBannerTimer = setTimeout(() => banner.classList.remove('show'),
      (opts && opts.dur) || 5000); // v3.80: 5s padhne layak
  }

  hideThreatBanner() {
    const banner = document.getElementById('threat-banner');
    if (banner) banner.classList.remove('show');
    clearTimeout(this._threatBannerTimer);
  }


  // Skip button dono cutscenes ke liye ek hi hai — jo chal raha ho
  // wahi finish hoga.
  _showCutsceneSkip() {
    const skip = document.getElementById('cutscene-skip');
    if (!skip) return;
    skip.classList.remove('hidden');
    if (!skip._bound) {
      skip._bound = true;
      skip.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (!window.game) return;
        if (window.game._introCutscene) window.game.finishIntroCutscene(true);
        else window.game.finishBossCutscene(true);
      });
    }
  }

  // ================================================================
  // v3.85 STEP 4 — CINEMATIC GAME INTRO (match start, 13.5s,
  // skip hamesha). Zakariya approved: ek tez sweep nahi, 4 alag
  // shots alag angles se, har shot ko uska pura time —
  //   1) AASMAAN 3.5s: toofani baadal, pakki bijli + garaj,
  //      camera dheere neeche jhukta hai
  //   2) JALA SHEHER 4s: buildings ke beech dheere guzarta camera,
  //      jalti khidkiyaan/dhuaan/street light
  //   3) BATTLEFIELD 3s: upar se poora map, gate/gaadi/drum
  //   4) PLAYER 3s: camera peeche se paas, title, phir control
  // Shots ke beech halki fade (cut jhatka na lage). Sab in-engine
  // hai — koi nayi file/download nahi, loading/size zero effect.
  // Intro ke dauraan zombie/timer ruke rehte hain.
  // ================================================================
  startIntroCutscene(onDone) {
    if (this._introCutscene) return;
    const p = this.player.position;
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    // Aakhri camera jagah = aam third-person jagah (yaw 0), taaki
    // control milte hi camera jhatke se na ghume.
    const endPos = V(p.x + 0.55, p.y + 1.5, p.z - 3.2);
    const lookEnd = V(p.x, p.y + 1.65, p.z + 20);
    const shots = [
      { // 1 AASMAAN — neeche se baadalon ki taraf, dheere jhukav
        dur: 3.5, fov: 58,
        posFrom: V(19, 2.0, 25), posTo: V(15, 3.4, 20),
        lookFrom: V(-16, 36, -58), lookTo: V(-9, 23, -50)
      },
      { // 2 JALA SHEHER — camera boundary ke andar se paschim jalti
        // buildings ke saath dheere glide, nazar facades par
        dur: 4.0, fov: 55,
        posFrom: V(-15, 10.5, 27), posTo: V(-23, 7.5, 1),
        lookFrom: V(-56, 14, 0), lookTo: V(-54, 11, 27)
      },
      { // 3 BATTLEFIELD — upar kone se poora map dheere push-in
        dur: 3.0, fov: 54,
        posFrom: V(36, 36, 40), posTo: V(28, 29, 32),
        lookFrom: V(-2, 0, -2), lookTo: V(0, 0.5, 0)
      },
      { // 4 PLAYER — peeche-side se dheere paas, aakhir me control
        // wali jagah; nazar player se saamne ki taraf aakhri hisse me
        dur: 3.0, fov: 50,
        posFrom: V(p.x - 4.6, p.y + 2.7, p.z - 6.8), posTo: endPos,
        lookFrom: V(p.x, p.y + 1.3, p.z), lookTo: lookEnd, playerShot: true
      }
    ];
    let acc = 0;
    for (const sh of shots) { sh.start = acc; acc += sh.dur; sh.end = acc; }
    this._introCutscene = {
      t: 0, dur: acc, shots, onDone: onDone || null, struck: false,
      prevFov: this.camera.fov, endPos, lookEnd,
      lookPlayer: V(p.x, p.y + 1.35, p.z)
    };
    this._snapCameraLook(0, 0.05);
    this.cameraModeIndex = 0; // THIRD_PERSON — intro wahi par khatm hota hai
    this.input.keys = {};
    this.input.mouseLeftHeld = false;
    this.input.mouseRightHeld = false;
    document.body.classList.add('cutscene');
    document.body.classList.add('intro');
    this._showCutsceneSkip();
    this._updateIntroCutscene(0);
  }

  _updateIntroCutscene(dt) {
    const cs = this._introCutscene;
    if (!cs) return;
    cs.t += dt;
    const t = Math.min(cs.t, cs.dur);
    // Shot 1 (aasmaan) me ~1.1s par ek pakki bijli + garaj —
    // camera tab baadalon ki taraf dekh raha hai, bolt frame me.
    if (!cs.struck && cs.t >= 1.1) {
      cs.struck = true;
      if (this.environment && this.environment.triggerIntroLightning) {
        this.environment.triggerIntroLightning();
        // Intro ke baaki shots me doosri random bijli na ghuse —
        // agli aam bijli match ke andar apne interval par aayegi.
        this.environment._nextLightning =
          (this.environment._skyTime || 0) + 18 + Math.random() * 10;
      }
    }
    const shot = cs.shots.find(sh => t < sh.end) || cs.shots[cs.shots.length - 1];
    cs.shotIndex = cs.shots.indexOf(shot);
    const f = Math.min(1, Math.max(0, (t - shot.start) / shot.dur));
    // Har shot ke andar dheera ease-in-out: shuru/aakhir naram,
    // beech me steady — koi shot rushed nahi lagta.
    const e = f * f * (3 - 2 * f);
    this.camera.position.lerpVectors(shot.posFrom, shot.posTo, e);
    const look = new THREE.Vector3();
    if (shot.playerShot) {
      // Player shot: pehle 65% nazar player par, phir dheere
      // saamne (aim direction) taaki control smooth mile.
      if (f < 0.65) look.copy(cs.lookPlayer);
      else {
        const k = (f - 0.65) / 0.35;
        look.lerpVectors(cs.lookPlayer, cs.lookEnd, k * k * (3 - 2 * k));
      }
    } else {
      look.lerpVectors(shot.lookFrom, shot.lookTo, e);
    }
    this.camera.lookAt(look);
    this.camera.fov += (shot.fov - this.camera.fov) *
      Math.min(1, 2.2 * Math.max(dt, 0.001));
    this.camera.updateProjectionMatrix();
    // Shots ke beech halki fade-to-black (0.22s dono taraf) +
    // shuru me fade-in — cut cinematic lage, jhatka nahi.
    const fadeEl = document.getElementById('intro-fade');
    if (fadeEl) {
      let op = 0;
      if (t < 0.55) op = 1 - t / 0.55;
      for (let i = 1; i < cs.shots.length; i++) {
        const cut = cs.shots[i].start;
        const d = Math.abs(t - cut);
        if (d < 0.22) op = Math.max(op, 1 - d / 0.22);
      }
      fadeEl.style.opacity = (op * 0.92).toFixed(3);
    }
    // Title sirf player shot me (aakhri 3s): fade-in, phir control
    // milne se pehle halka fade-out. Intro ke apne time se bandha
    // hai — slow phone par bhi sahi time par dikhega.
    const titleEl = document.getElementById('intro-title');
    if (titleEl) {
      const pStart = cs.shots[3].start;
      let op = 0, ty = 14;
      if (t >= pStart) {
        const pt = t - pStart;
        if (pt < 0.7) { const k = pt / 0.7; op = k; ty = 14 * (1 - k); }
        else if (pt > 2.45) { const k = Math.min(1, (pt - 2.45) / 0.5); op = 1 - k; ty = -8 * k; }
        else { op = 1; ty = 0; }
      }
      titleEl.style.opacity = op.toFixed(3);
      titleEl.style.transform = `translate(-50%, ${ty.toFixed(1)}px)`;
    }
    // Player idle khada saans leta dikhe, frozen statue nahi
    if (this.player && this.player.mixer) this.player.mixer.update(dt);
    if (cs.t >= cs.dur) this.finishIntroCutscene(false);
  }

  finishIntroCutscene(skipped) {
    const cs = this._introCutscene;
    if (!cs) return;
    this._introCutscene = null;
    // Skip ho ya pura chale, aakhri haalat ek hi: camera player ke
    // peeche, control player ke paas.
    this.camera.position.copy(cs.endPos);
    this.camera.lookAt(cs.lookEnd);
    this.camera.fov = 50;
    this.camera.updateProjectionMatrix();
    this.input.keys = {};
    this.input.mouseLeftHeld = false;
    this.input.mouseRightHeld = false;
    document.body.classList.remove('cutscene');
    document.body.classList.remove('intro');
    const titleEl = document.getElementById('intro-title');
    if (titleEl) { titleEl.style.opacity = '0'; }
    const fadeEl = document.getElementById('intro-fade');
    if (fadeEl) { fadeEl.style.opacity = '0'; }
    const skip = document.getElementById('cutscene-skip');
    if (skip) skip.classList.add('hidden');
    if (cs.onDone) cs.onDone();
  }

  // ================================================================
  // v3.81 STEP 3 — BOSS ENTRY CUTSCENE (boss pehli baar, wave 3).
  // v3.94 Zakariya: entry rushed lagri thi — ab ~7.2s araam se,
  // camera dheere, boss ka wazan mehsoos ho. In-engine: camera gate par, boss andheri gufa se daud ke
  // deewaar todta hai (malba/dhool, bada gap), naam bade aksharon me,
  // roar, phir camera player par wapas aur khel shuru. Skip button
  // hamesha. Cutscene me player + baaki zombie + timer ruke rehte
  // hain — player bilkul safe, koi nuksaan nahi ho sakta. Boss music
  // entry ke pehle pal se.
  // ================================================================
  startBossCutscene(boss, gate, gateIdx) {
    if (this._bossCutscene || !boss || !gate) return;
    const perpX = gate.iz, perpZ = gate.ix;
    // camera gate ke andar, side se — boss aur tootta gap dono dikhen
    const camPos = new THREE.Vector3(
      gate.x + gate.ix * 10.5 + perpX * 5.2, 3.1,
      gate.z + gate.iz * 10.5 + perpZ * 5.2);
    camPos.x = Math.max(-29, Math.min(29, camPos.x));
    camPos.z = Math.max(-29, Math.min(29, camPos.z));
    boss.scene.position.set(gate.x - gate.ix * 3.6, 0, gate.z - gate.iz * 3.6);
    boss.scene.rotation.set(0, Math.atan2(gate.ix, gate.iz), 0);
    boss.state = 'cutscene';
    if (boss._hpSprite) boss._hpSprite.visible = false; // cutscene me health bar nahi
    boss.entryTarget = { x: gate.x + gate.ix * 4.6, z: gate.z + gate.iz * 4.6 };
    boss._spotRoared = true; // cutscene me roar ho gaya, dobara nahi
    this._bossCutscene = {
      boss, gate, gateIdx, t: 0, breached: false, roared: false,
      prevCamPos: this.camera.position.clone(),
      prevCamQuat: this.camera.quaternion.clone(),
      camPos,
      lookAt: new THREE.Vector3(gate.x + gate.ix * 0.8, 1.7, gate.z + gate.iz * 0.8),
      bossFrom: -3.6, bossTo: 2.7
    };
    document.body.classList.add('cutscene');
    this._showCutsceneSkip(); // v3.84 shared skip (intro/boss)
    if (this.environment && this.environment.warnGate) this.environment.warnGate(gateIdx);
    if (window.soundEngine && window.soundEngine.setMusicState) {
      window.soundEngine.setMusicState('boss', true); // boss music entry se
      if (this.zombieManager) this.zombieManager._musicMode = 'boss';
    }
    boss.playClip('walk', 0.15); // gufa me aata hua (andhere me halka dikhega)
  }

  _updateBossCutscene(dt) {
    const cs = this._bossCutscene;
    if (!cs) return;
    cs.t += dt;
    const t = cs.t;
    const boss = cs.boss, gate = cs.gate;
    const ease = (a, b, f) => a + (b - a) * (f * f * (3 - 2 * f));
    // boss ki jagah gate ke hisaab se (andar ki doori)
    const setBossDist = (d) => {
      boss.scene.position.x = gate.x + gate.ix * d;
      boss.scene.position.z = gate.z + gate.iz * d;
    };
    if (t < 1.4) {
      // camera player se gate ki taraf — dheere, araam se
      const f = Math.min(1, t / 1.4);
      this.camera.position.lerpVectors(cs.prevCamPos, cs.camPos, f * f * (3 - 2 * f));
      this.camera.lookAt(cs.lookAt);
      setBossDist(ease(cs.bossFrom, -3.0, f));
      if (boss.mixer) boss.mixer.update(dt);
    } else if (t < 2.4) {
      // boss gufa se daud ke deewaar ki taraf
      if (!cs.charging) {
        cs.charging = true;
        boss.playClip('run', 0.08);
        if (boss.actions['run']) boss.actions['run'].timeScale = 1.3; // v3.94 dheera bhaari charge, rushed nahi
        if (window.soundEngine && window.soundEngine.playZombieAttack) {
          window.soundEngine.playZombieAttack('skeleton');
        }
      }
      const f = (t - 1.4) / 1.0;
      setBossDist(ease(-3.0, -0.35, f * f));
      this.camera.position.copy(cs.camPos);
      this.camera.lookAt(cs.lookAt);
      this.addTrauma(0.12 * dt * 8); // kadmon ki halki thartharahat
      if (boss.mixer) boss.mixer.update(dt);
    } else {
      if (!cs.breached) {
        // DEEWAAR TOOTI — malba, dhool, bada gap, naam banner
        cs.breached = true;
        if (this.environment && this.environment.breakGate) this.environment.breakGate(cs.gateIdx);
        this.addTrauma(0.85);
        if (window.soundEngine && window.soundEngine.playWallBreak) window.soundEngine.playWallBreak();
        this.showThreatBanner('BONE BRUTE', 'BOSS — IT BREAKS THROUGH WALLS', // v3.82 asal zombie naam (SKELETON model file naam tha)
          { kicker: 'WARNING', boss: true, dur: 5600 });
        boss.playClip('run', 0.05);
      }
      if (t < 3.6) {
        // boss toote gap se andar aata hai, raftaar kam hoti hai
        const f = (t - 2.4) / 1.2;
        setBossDist(ease(-0.35, cs.bossTo, 1 - Math.pow(1 - f, 2)));
        if (boss.mixer) boss.mixer.update(dt);
      } else if (t < 5.9) {
        // ruk ke roar, araam se — boss hai, pal bhar ruke — camera dheere paas jata hai
        if (!cs.roared) {
          cs.roared = true;
          setBossDist(cs.bossTo);
          boss.playOnce('roar', 0.12);
          if (window.soundEngine && window.soundEngine.playZombieAttack) {
            window.soundEngine.playZombieAttack('skeleton');
          }
          // player ki taraf munh
          const p = this.player.position;
          boss.scene.rotation.y = Math.atan2(p.x - boss.scene.position.x, p.z - boss.scene.position.z);
        }
        if (boss.mixer) boss.mixer.update(dt);
      }
      if (t < 5.9) {
        const push = Math.min(1, Math.max(0, (t - 2.4) / 3.5));
        this.camera.position.lerpVectors(cs.camPos,
          new THREE.Vector3(
            gate.x + gate.ix * 8.2 + gate.iz * 3.6, 2.6,
            gate.z + gate.iz * 8.2 + gate.ix * 3.6),
          push * 0.55);
        this.camera.lookAt(boss.scene.position.x, 1.8, boss.scene.position.z);
      } else if (t < 7.2) {
        // camera player par wapas — dheere
        const f = (t - 5.9) / 1.3;
        const from = new THREE.Vector3(
          gate.x + gate.ix * 8.2 + gate.iz * 3.6, 2.6,
          gate.z + gate.iz * 8.2 + gate.ix * 3.6);
        this.camera.position.lerpVectors(from, cs.prevCamPos, f * f * (3 - 2 * f));
        this.camera.lookAt(boss.scene.position.x, 1.8, boss.scene.position.z);
        if (boss.mixer) boss.mixer.update(dt);
      } else {
        this.finishBossCutscene(false);
        return;
      }
    }
    this.applyCameraShake(dt);
  }

  finishBossCutscene(skipped) {
    const cs = this._bossCutscene;
    if (!cs) return;
    this._bossCutscene = null;
    const boss = cs.boss, gate = cs.gate;
    if (skipped) {
      // turant aakhri haalat: gap toota, boss andar, camera player par
      if (this.environment && this.environment.finishBossBreach) {
        this.environment.finishBossBreach(cs.gateIdx);
      }
      boss.scene.position.x = gate.x + gate.ix * cs.bossTo;
      boss.scene.position.z = gate.z + gate.iz * cs.bossTo;
      this.camera.position.copy(cs.prevCamPos);
      this.camera.quaternion.copy(cs.prevCamQuat);
      this.hideThreatBanner();
    }
    if (boss.actions && boss.actions['run']) boss.actions['run'].timeScale = 2.2 / 3.10;
    if (boss._hpSprite) boss._hpSprite.visible = true;
    this.hideThreatBanner();
    boss.state = 'chase';
    boss.playClip(boss.chaseClip ? boss.chaseClip() : 'walk', 0.2);
    document.body.classList.remove('cutscene');
    const skip = document.getElementById('cutscene-skip');
    if (skip) skip.classList.add('hidden');
  }

  notify(text) {
    const container = document.getElementById('game-notifications');
    if (!container) return;
    const item = document.createElement('div');
    item.className = 'tactical-notify';
    item.textContent = text;
    container.appendChild(item);
    setTimeout(() => {
      if (item.parentNode) item.parentNode.removeChild(item);
    }, 2600);
  }

  updateCamera(delta) {
    this._smoothCameraLook(delta); // v4.10
    const isADS = this.player.isAiming;
    const mode = this.cameraModes[this.cameraModeIndex];

    const scopeOverlay = document.getElementById('scope-overlay');
    const crosshairEl = document.getElementById('custom-crosshair');
    const scopeDistEl = document.getElementById('scope-dist');

    if (scopeOverlay) scopeOverlay.classList.toggle('hidden', !isADS);
    if (crosshairEl) crosshairEl.classList.toggle('scoped', isADS);
    if (scopeDistEl) {
      scopeDistEl.textContent = this.player.position.distanceTo(this.player.aimTarget).toFixed(1);
    }

    // ==========================================
    // CAMERA MODE 0: TOP-DOWN (50° Isometric)
    // ==========================================
    if (mode === 'TOP_DOWN') {
      let targetHeight = this.camBaseHeight;
      let targetOffsetZ = this.camBaseOffsetZ;

      const aimDir = new THREE.Vector3().subVectors(this.player.aimTarget, this.player.position);
      aimDir.y = 0;
      const aimDist = aimDir.length();
      if (aimDist > 0.1) aimDir.normalize();

      let targetLookAt = this.player.position.clone();

      if (isADS) {
        // ADS zooms in (lower + closer) but the camera NEVER shifts toward the
        // aim point — the lookAt stays exactly on the player, so the view
        // cannot rotate or drift while walking.
        targetHeight = this.camBaseHeight * 0.65;
        targetOffsetZ = this.camBaseOffsetZ * 0.65;
      }

      this.camCurrentHeight += (targetHeight - this.camCurrentHeight) * Math.min(1, 6.0 * delta);
      this.camCurrentOffsetZ += (targetOffsetZ - this.camCurrentOffsetZ) * Math.min(1, 6.0 * delta);

      const desiredPos = new THREE.Vector3(
        targetLookAt.x,
        this.player.position.y + this.camCurrentHeight,
        targetLookAt.z + this.camCurrentOffsetZ
      );

      this.camera.position.lerp(desiredPos, 1 - Math.exp(-10.0 * delta)); // v3.52 frame-rate independent damp
      this.camera.lookAt(targetLookAt.x, this.player.position.y + 0.6, targetLookAt.z);
    }

    // ==========================================
    // CAMERA MODE 1: 3RD PERSON (GTA / Resident Evil 4 Style)
    // ==========================================
    else if (mode === 'THIRD_PERSON') {
      // Smooth dynamic FOV (50° normal -> 30° when scoped)
      const targetFov = isADS ? 30 : 50;

      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-10.0 * delta));
      this.camera.updateProjectionMatrix();

      // PUBG TPP Over-the-Right-Shoulder Aim View:
      // Steady, fluid camera framing during all stunts (Roll, Shootdodge Dive, Jumps) with zero camera jarring or swapping!
      const distance = isADS ? 2.2 : 3.2;
      const shoulderOffset = isADS ? 0.82 : 0.55;
      const eyeHeight = isADS ? 1.55 : 1.65;

      const cosPitch = Math.cos(this.cameraPitch);
      const sinPitch = Math.sin(this.cameraPitch);
      const cosYaw = Math.cos(this.cameraYaw);
      const sinYaw = Math.sin(this.cameraYaw);

      const forward = new THREE.Vector3(sinYaw * cosPitch, sinPitch, cosYaw * cosPitch).normalize();
      const right = new THREE.Vector3(cosYaw, 0, -sinYaw).normalize();

      const playerFocusPos = new THREE.Vector3(
        this.player.position.x,
        this.player.position.y + eyeHeight,
        this.player.position.z
      );

      const camPos = playerFocusPos.clone()
        .add(right.clone().multiplyScalar(shoulderOffset))
        .sub(forward.clone().multiplyScalar(distance));

      if (camPos.y < this.player.currentGroundY + 0.3) {
        camPos.y = this.player.currentGroundY + 0.3;
      }

      const camLerpRate = 18.0;
      this.camera.position.lerp(camPos, 1 - Math.exp(-camLerpRate * delta)); // v3.52 no sprint stepping
      const lookTarget = this.camera.position.clone().add(forward.clone().multiplyScalar(20));
      this.camera.lookAt(lookTarget);
    }

    // ==========================================
    // CAMERA MODE 2: 1ST PERSON (True FPS View)
    // ==========================================
    else if (mode === 'FIRST_PERSON') {
      const targetFov = isADS ? 38 : 65;
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-12.0 * delta));
      this.camera.updateProjectionMatrix();

      const cosPitch = Math.cos(this.cameraPitch);
      const sinPitch = Math.sin(this.cameraPitch);
      const cosYaw = Math.cos(this.cameraYaw);
      const sinYaw = Math.sin(this.cameraYaw);

      const forward = new THREE.Vector3(sinYaw * cosPitch, sinPitch, cosYaw * cosPitch).normalize();

      const eyeHeight = 1.62;
      const camPos = new THREE.Vector3(
        this.player.position.x,
        this.player.position.y + eyeHeight,
        this.player.position.z
      );

      this.camera.position.copy(camPos);
      const lookTarget = camPos.clone().add(forward.clone().multiplyScalar(20));
      this.camera.lookAt(lookTarget);
    }
  }

  updateMissionTimer(delta) {
    if (this.missionSeconds > 0) {
      this.missionSeconds -= delta;
      if (this.missionSeconds < 0) this.missionSeconds = 0;

      const mins = Math.floor(this.missionSeconds / 60);
      const secs = Math.floor(this.missionSeconds % 60);
      const ms = Math.floor((this.missionSeconds % 1) * 100);

      const timerEl = document.getElementById('mission-timer');
      if (timerEl) {
        timerEl.textContent = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(2, '0')}`;
      }
      if (this.missionSeconds <= 0 && !this.extracted) {
        this.onExtraction();
      }
    }
  }

  updateFPS(delta) {
    this.framesCount++;
    this.fpsTimer += delta;
    if (this.fpsTimer >= 0.5) {
      const fps = Math.round((this.framesCount / this.fpsTimer));
      const fpsEl = document.getElementById('fps-display');
      if (fpsEl) fpsEl.textContent = `${fps} FPS`;
      this.framesCount = 0;
      this.fpsTimer = 0;
    }
  }

  onWindowResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    // v3.25: a rotation is also a resize — re-apply the portrait-pause
    // rule here too, so the pause doesn't depend on the MediaQueryList
    // 'change' event alone (some browsers dispatch it unreliably).
    // v3.26: a rotation is also the loading gate's trigger — re-sync the
    // prompt here too (same call order: pause first, prompt second).
    this._applyPortraitPause();
    this._syncRotatePrompt();
  }

  // v3.88 EXPLOSIVE DRUM (Zakariya approved): laal drum goli lagte
  // phatega — badi aag/dhuaan, zor awaaz, camera shake doori ke hisaab
  // se. Zombie dayre ke hisaab se udenge/jalenge (zombies.js), player
  // bilkul paas ho to chot, thoda door ho to sirf camera hilega.
  // Paas wala dusra laal drum chain me thodi der baad phatega.
  explodeDrum(drum) {
    if (!drum || !this.environment || !this.environment.detonateExplosiveDrum(drum)) return false;
    const p = this.player;
    const pd = p ? Math.hypot(p.position.x - drum.x, p.position.z - drum.z) : 30;
    if (window.soundEngine && window.soundEngine.playExplosion) {
      window.soundEngine.playExplosion(pd <= 6 ? 1 : pd <= 12 ? 0.8 : pd <= 20 ? 0.55 : 0.35);
    }
    this.addTrauma(pd <= 6 ? 0.9 : pd <= 12 ? 0.6 : pd <= 20 ? 0.38 : 0.18);
    if (this.zombieManager && this.zombieManager.applyExplosion) {
      this.zombieManager.applyExplosion(drum.x, drum.z);
    }
    // player ko chot sirf paas hone par; door ho to sirf shake (upar)
    if (p && !p.isDying && this.zombieManager) {
      const dmg = pd <= 3.2 ? 35 : pd <= 6 ? 18 : pd <= 9 ? 6 : 0;
      if (dmg > 0) this.zombieManager.damagePlayer(dmg);
    }
    // chain: 4.5m ke andar wala dusra laal drum bhi phatega
    for (const other of this.environment.explosiveDrums || []) {
      if (other !== drum && other.active &&
          Math.hypot(other.x - drum.x, other.z - drum.z) <= 4.5) {
        setTimeout(() => { if (!this.isPaused) this.explodeDrum(other); }, 150);
      }
    }
    return true;
  }

  // Trauma-based camera shake (game-feel): shake = trauma^2, summed sines
  // (smooth, never a per-frame random buzz), decays in real time so it
  // never freezes off-centre. Called AFTER the camera is positioned.
  addTrauma(amount) {
    this.trauma = Math.min(1, (this.trauma || 0) + amount);
  }
  applyCameraShake(realDt) {
    if (!this.trauma || this.trauma <= 0) return;
    this.trauma = Math.max(0, this.trauma - 1.2 * realDt);
    const s = this.trauma * this.trauma;
    this._shakeT = (this._shakeT || 0) + realDt * 30;
    const t = this._shakeT;
    this.camera.position.x += 0.25 * s * Math.sin(t * 1.7);
    this.camera.position.y += 0.18 * s * Math.sin(t * 2.3);
    this.camera.rotation.z += 0.02 * s * Math.sin(t * 1.1);
  }

  animate() {
    requestAnimationFrame(() => this.animate());

    // v3.52 sprint jitter fix: smooth delta (mobile frame times swing
    // 8-40ms; raw delta made player/camera step aage-peeche at sprint).
    const rawDt = Math.min(this.clock.getDelta(), 0.05);
    this._smoothDt = this._smoothDt === undefined ? rawDt
      : this._smoothDt + (rawDt - this._smoothDt) * 0.35;
    const rawDelta = Math.min(this._smoothDt, 0.05);
    const timeScale = (this.player && typeof this.player.timeScale === 'number') ? this.player.timeScale : 1.0;
    const delta = rawDelta * timeScale;
    const time = this.clock.getElapsedTime();
    const activeCameraMode = this.cameraModes[this.cameraModeIndex];

    if (!this.isPaused) {
      if (this._introCutscene) {
        // v3.85 intro: sirf camera + sheher (aag/dhuaan/bijli) chalta
        // hai; zombie/timer wave 1 ke saath intro ke baad shuru honge
        this.environment.update(delta, time);
        this._updateIntroCutscene(rawDelta);
      } else if (this._bossCutscene) {
        // v3.81 boss cutscene: player/baaki zombie/timer ruke — player safe
        this.environment.update(delta, time);
        this._updateBossCutscene(rawDelta);
      } else {
        this.player.update(delta, this.input, this.environment, activeCameraMode);
        if (this.zombieManager) this.zombieManager.update(delta);
        this.environment.update(delta, time);
        this.updateCamera(rawDelta); // Keep camera smooth even during bullet time
        this.applyCameraShake(rawDelta);
        this.updateMissionTimer(rawDelta);
      }
    }

    this.updateFPS(delta);
    this.renderer.render(this.scene, this.camera);
  }
}

// --- Hit feedback helpers (global so player.js / zombies.js can call them) ---
// Hit marker: white X on a hit, gold on a headshot, red on a kill.
window.showHitMarker = function (headshot, isKill) {
  const el = document.getElementById('hitmarker');
  if (!el) return;
  el.classList.toggle('kill', !!isKill);
  el.classList.toggle('headshot', !!headshot && !isKill);
  el.classList.remove('show');
  void el.offsetWidth; // restart the animation
  el.classList.add('show');
};
// Damage vignette: red flash at the screen edges when the player is hit.
window.showDamageVignette = function () {
  const el = document.getElementById('damage-vignette');
  if (!el) return;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
};

window.addEventListener('DOMContentLoaded', () => {
  window.game = new OutbreakGame();
});
