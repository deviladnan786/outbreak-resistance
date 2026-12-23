/**
 * Outbreak: Resistance — Zombie Swarm + Waves (v3 — runtime FBX)
 * FSM per zombie: chase / attack / hit / stumble / dying, plus a CRAWL mode
 * driven by leg damage. Wave spawner mixes types, separation, XP vials,
 * kills/level HUD, game-over + extraction.
 *
 * CHARACTERS + ANIMATIONS load at runtime via THREE.FBXLoader (the same
 * pipeline Leon uses — it retargets Mixamo clips correctly). Baking Mixamo
 * clips into a GLB in Blender corrupts the pose (bone rest-orientation
 * mismatch stretches limbs into spikes), so the GLB route is abandoned.
 * The character FBX files are decimated + texture-downscaled in Blender and
 * exported as FBX (which preserves the Mixamo skeleton); the animation FBX
 * files are loaded as clips and .position tracks are stripped (like Leon).
 *
 * 5 zombie types: walker / prisoner (one-hand) / zombiegirl / parasite
 * (fast) / skeleton (boss). The old sprinter + brute are REMOVED.
 * Three.js r128, classic script (global THREE).
 *
 * LEG DAMAGE (the cripple system, v4.05 Zakariya rule):
 * A zombie drops into CRAWL from a leg hit ONLY when its HP is already
 * at 30% or below at the moment the leg bullet lands. Above 30% HP a
 * leg hit just does its damage — no crawl, no stumble — even for the
 * boss at full HP. (Buddha/romero still spawns crawling: his identity.)
 * Leg shots do only 25% BODY damage (see player.js).
 */

// =========================================================================
// v3.35 — WATCHDOG LOADER (global: player.js reuses it — zombies.js loads
// before player.js in index.html, so this definition wins there).
// THREE's loaders have NO timeout: a silent TCP stall (request open, no
// data, no error) never fires onLoad or onError, so the loader waits
// forever and the loading % freezes (v3.34: stuck at 41%/60%, then the
// 90 s failsafe forced a degraded match). This wrapper gives every load a
// watchdog: if neither callback fires within timeoutMs, the attempt counts
// as failed and retries (a fresh loader.load) up to `retries` times with
// 2 s / 4 s backoff. A late callback from an abandoned attempt is ignored
// via the per-attempt `settled` flag, so a resurrected request can never
// double-apply. Worst case per asset: 3 x 15 s + backoff ~51 s — inside
// the 90 s failsafe window.
// Usage: loadWithTimeout(loader, url, onLoad, onError, { timeoutMs, retries })
// v3.35 CACHE-BUSTER on retry (proven by diag_glb_retry2_v335): the
// browser coalesces identical in-flight GETs — retrying a hung request
// with the SAME url just re-attaches to the hung fetch and never issues
// a new request (GLB hung: 3 watchdog attempts, 1 network request). A
// distinct url per attempt forces a fresh fetch. The bust token is
// unique per loadWithTimeout CALL (not just per attempt): a later
// re-invocation for the same asset (e.g. the post-match texture retry)
// must not reuse a url that an earlier call already hung. But a
// re-invocation after a SUCCESS must use the plain url — the game
// re-loads a few clips, and those must stay cache hits (busting them
// re-downloads ~1.8 MB). So only urls that previously FAILED are busted
// on re-invocation. First attempt of a first call uses the plain url
// (normal loads stay cacheable); every retry / post-failure
// re-invocation is busted.
let _loadBustSeq = 0;
const _loadFailedUrls = new Set();
// v3.92 ASSET VERSION (Zakariya OK caching): Vercel par assets/ ki files
// browser me lambe samay ke liye save hoti hain (vercel.json immutable),
// taaki refresh par dobara download na hon. Isiliye har asset URL ke
// saath ye version judta hai — jab koi model/animation/awaaz file
// badle, SIRF ye number badhao, browser purani save file chhod ke nayi
// download kar lega. Code version (?v=3.92 index.html me) alag hai;
// use badalne se assets dobara download nahi hote.
const _ASSET_V = '6'; // v4.14 menu music preview-point (25.0s) se start
function _assetUrl(url) {
  if (typeof url !== 'string' || url.indexOf('assets/') === -1) return url;
  if (/[?&]v=/.test(url)) return url;
  return url + (url.indexOf('?') === -1 ? '?' : '&') + 'v=' + _ASSET_V;
}
// v3.57 SLOW-NETWORK LOADING: stall-based timeout (progress resets the
// timer — a 500KB file on 100kbps legitimately takes ~40s and must NOT
// be killed at 15s), max 4 concurrent downloads (slow links choke on
// 35 parallel requests), essential-first priority queue, live byte stats
// for the loading screen. Low-spec phones skip normal maps.
window.__lowSpec = (navigator.hardwareConcurrency || 8) <= 4 ||
  (navigator.deviceMemory || 8) <= 4 ||
  /Android|iPhone|iPad/i.test(navigator.userAgent || '');
window.__loadStats = { bytes: 0, lastAt: Date.now(), speedKbps: 0, active: 0, queued: 0, current: [], resets: 0, pausedUntil: 0 };
// v3.65 RELIABLE LOADING (Zakariya console v3.64: ERR_CONNECTION_RESET /
// HTTP2_PING_FAILED thunder+walk-forward, parasite/skeleton 30s stall,
// loading 27% par atki). Root cause: load queue 6 parallel + audio ke
// 18 sample fetch + 3 music fetch SAB ek saath queue ke bahar ja rahe
// the (~27 connection) — HTTP/2 connection hi toot raha tha. Ab EK hi
// queue sab ke liye (FBX/GLB/texture/audio/music), cap 3; connection
// reset par queue 2.5s pause + cap 2 (30s ke liye), phir resume.
// Retry slot hold nahi karta (backoff me dusri file chalti hai).
const _loadQueue = [];
let _loadActive = 0;
let _loadSeq = 0;
let _loadCap = 3;
let _capReducedUntil = 0;
let _queuePauseUntil = 0;
let _pumpTimer = null;
const _activeUrls = new Map();
// Badi files pehle (same priority me): lambi file sabse pehle shuru ho
// to aakhir me ek badi file ke liye % atka nahi rehta.
const _SIZE_HINTS = [
  [/leon_welded\.glb/, 3500000], [/revenant\.fbx/, 1200000],
  [/romero\.fbx/, 900000], [/music_(tension|battle|boss)/, 700000],
  [/zombiegirl\.fbx/, 420000], [/skeleton\.fbx/, 380000],
  [/prisoner\.fbx/, 370000], [/parasite\.fbx/, 360000],
  [/thunder_far/, 310000], [/thunder_mid/, 230000], [/thunder_near/, 220000]
];
function _sizeHint(url) {
  for (const [re, n] of _SIZE_HINTS) if (re.test(url)) return n;
  return 0;
}
function _noteBytes(n) {
  const st = window.__loadStats, now = Date.now();
  const dt = Math.max(now - st.lastAt, 1) / 1000;
  st.bytes += n;
  st.speedKbps = Math.round((st.speedKbps * 0.7) + ((n * 8 / 1000 / dt) * 0.3));
  st.lastAt = now;
}
function _isConnError(err) {
  const s = String((err && err.message) || err || '');
  return /failed to fetch|network|connection|reset|stall|abort/i.test(s);
}
function _onConnReset() {
  const now = Date.now();
  window.__loadStats.resets++;
  _queuePauseUntil = Math.max(_queuePauseUntil, now + 2500);
  window.__loadStats.pausedUntil = _queuePauseUntil;
  _loadCap = 2; _capReducedUntil = now + 30000;
  console.warn('[Load] connection issue — queue 2.5s pause, cap 2 (30s)');
  _schedulePump(2600);
}
function _schedulePump(ms) {
  if (_pumpTimer) return;
  _pumpTimer = setTimeout(() => { _pumpTimer = null; _pumpLoadQueue(); }, ms);
}
function _enqueueLoad(priority, url, run) {
  _loadQueue.push({ priority, url, size: _sizeHint(url), seq: _loadSeq++, run });
  window.__loadStats.queued = _loadQueue.length;
  _pumpLoadQueue();
}
// Shared queued fetch (audio/music bhi isi queue se — v3.65). Retry
// exponential backoff + jitter, slot backoff me free.
window.__queuedFetch = function (url, priority) {
  url = _assetUrl(url);
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const tryOnce = (done) => {
      attempt++;
      fetch(url).then(async (resp) => {
        if (!resp.ok) throw new Error('HTTP ' + resp.status + ' ' + url);
        const reader = resp.body && resp.body.getReader ? resp.body.getReader() : null;
        let buf;
        if (reader) {
          const chunks = []; let total = 0;
          for (;;) {
            const { done: rdDone, value } = await reader.read();
            if (rdDone) break;
            chunks.push(value); total += value.length; _noteBytes(value.length);
          }
          buf = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) { buf.set(c, off); off += c.length; }
          buf = buf.buffer;
        } else buf = await resp.arrayBuffer();
        done(); resolve(buf);
      }).catch((err) => {
        done();
        if (_isConnError(err)) _onConnReset();
        if (attempt < 4) {
          const delay = Math.min(12000, 1500 * Math.pow(2, attempt - 1)) + Math.random() * 1000;
          console.warn('[Load] ' + url + ' failed (attempt ' + attempt + '/4), retrying in ' + (delay / 1000).toFixed(1) + 's');
          setTimeout(() => _enqueueLoad(priority, url, tryOnce), delay);
        } else reject(err);
      });
    };
    _enqueueLoad(priority != null ? priority : 3, url, tryOnce);
  });
};
// v3.62 ZERO-LAG PARSE GATE (Zakariya: match ke beech download start
// hone par lag phir se). Root cause v3.60/61: _idleForParse 20s baad
// FORCE parse kar deta tha chahe combat chal raha ho, aur zombie 12m
// se door ho to bhi parse match ke beech hota tha — wahi jhatka tha.
// Ab sakht niyam: FBX/GLB parse SIRF menu/loading screen, pause, ya
// wave-clear break par. Match ke dauraan sirf async download hota hai
// (bytes cache me), parse agle break/menu tak queue me rukta hai.
// Koi force-timeout nahi. Parse ek-ek karke, ek frame me ek hi.
window.__parseStats = { queued: 0, parsed: 0, parsedInActiveMatch: 0, cachedDownloads: 0 };
function _parseWindowOpen() {
  const g = window.game;
  if (!g || !g._matchStarted || g.isPaused) return true; // menu / loading / pause
  const zm = g.zombieManager;
  // Wave-clear break only (wave>=1: match-start wala 3s initial break
  // NAHI — player chal raha hota hai, wahan bhi lag mehsoos hota hai).
  return !!(zm && zm.breakActive && zm.wave >= 1 &&
    zm.zombies.length === 0 && zm.toSpawn.length === 0);
}
window.__parseWindowOpen = _parseWindowOpen;
const _parseQueue = [];
let _parsePumpScheduled = false;
function _pumpParseQueue() {
  _parsePumpScheduled = false;
  if (!_parseQueue.length) return;
  if (!_parseWindowOpen()) { // match chal raha hai — break tak ruko
    _parsePumpScheduled = true;
    setTimeout(_pumpParseQueue, 400);
    return;
  }
  const cb = _parseQueue.shift();
  window.__parseStats.queued = _parseQueue.length;
  const g = window.game;
  if (g && g._matchStarted && !g.isPaused &&
      !(g.zombieManager && g.zombieManager.breakActive)) {
    window.__parseStats.parsedInActiveMatch++; // hona hi nahi chahiye
  }
  window.__parseStats.parsed++;
  cb();
  if (_parseQueue.length && !_parsePumpScheduled) {
    _parsePumpScheduled = true;
    // Ek-ek karke parse; break me frame ko saans mile (50ms gap),
    // menu/loading par bina ruke backlog saaf ho.
    const inMatch = !!(g && g._matchStarted);
    setTimeout(_pumpParseQueue, inMatch ? 50 : 0);
  }
}
function _idleForParse(cb) {
  _parseQueue.push(cb);
  window.__parseStats.queued = _parseQueue.length;
  if (!_parsePumpScheduled) {
    _parsePumpScheduled = true;
    setTimeout(_pumpParseQueue, 0);
  }
}
window.__pumpLoadQueue = () => _pumpLoadQueue();
function _pumpLoadQueue() {
  const now = Date.now();
  if (_loadCap < 3 && now > _capReducedUntil) _loadCap = 3;
  if (now < _queuePauseUntil) { _schedulePump(_queuePauseUntil - now + 50); return; }
  // Priority pehle, phir badi file pehle, phir FIFO.
  _loadQueue.sort((a, b) => (a.priority - b.priority) || (b.size - a.size) || (a.seq - b.seq));
  while (_loadActive < _loadCap && _loadQueue.length) {
    const job = _loadQueue.shift();
    window.__loadStats.queued = _loadQueue.length;
    _loadActive++; window.__loadStats.active = _loadActive;
    _activeUrls.set(job, job.url);
    window.__loadStats.current = Array.from(_activeUrls.values());
    let released = false;
    job.run(() => {
      if (released) return; released = true;
      _loadActive--; _activeUrls.delete(job);
      window.__loadStats.active = _loadActive;
      window.__loadStats.current = Array.from(_activeUrls.values());
      _pumpLoadQueue();
    });
  }
}
function loadWithTimeout(loader, url, onLoad, onError, opts) {
  url = _assetUrl(url);
  const stallMs = Math.max((opts && opts.timeoutMs) || 15000, 30000);
  const maxAttempts = (opts && opts.retries != null) ? opts.retries + 1 : 3;
  const priority = (opts && opts.priority != null) ? opts.priority : 1;
  let attempt = 0;
  const failedBefore = _loadFailedUrls.has(url);
  const bustId = ++_loadBustSeq;
  const failAttempt = (err, done) => {
    // v3.65: slot turant free (backoff me dusri file chalegi), retry
    // exponential backoff + jitter ke saath queue me wapas.
    done();
    if (_isConnError(err)) _onConnReset();
    if (attempt < maxAttempts) {
      const delay = Math.min(12000, 1500 * Math.pow(2, attempt - 1)) + Math.random() * 1000;
      console.warn('[Load] ' + url + ' failed (attempt ' + attempt + '/' + maxAttempts + '), retrying in ' + (delay / 1000).toFixed(1) + 's');
      setTimeout(() => _enqueueLoad(priority, url, tryOnce), delay);
    } else {
      console.warn('[Load] ' + url + ' failed after ' + maxAttempts + ' attempts — giving up');
      _loadFailedUrls.add(url);
      onError(err);
    }
  };
  const tryOnce = (done) => {
    attempt++;
    let settled = false;
    let lastLoaded = 0;
    const needBust = attempt > 1 || failedBefore;
    const fetchUrl = needBust
      ? url + (url.indexOf('?') === -1 ? '?' : '&') + 'r=' + bustId + '_' + attempt
      : url;
    let timer = null;
    const abortCtl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const armStall = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (abortCtl) { try { abortCtl.abort(); } catch (e) {} } // v3.65 hung fetch connection free karo
        console.warn('[Load] STALL ' + url + ' (attempt ' + attempt + '/' + maxAttempts + ': no bytes for ' + (stallMs / 1000) + 's)');
        failAttempt(new Error('load stall: ' + url), done);
      }, stallMs);
    };
    armStall();
    // v3.62: HAR FBX/GLB = fetch (async download/cache) -> parse SIRF
    // parse-window me (menu/loading/pause/wave-break). Background
    // texture bhi pehle blob-cache, phir window me decode/upload.
    const isFbx = loader.parse && /\.fbx(\?|$)/i.test(url);
    const isGlb = loader.parse && /\.glb(\?|$)/i.test(url);
    const isBgTex = priority >= 5 && /\.(webp|png|jpe?g)(\?|$)/i.test(url);
    if (isFbx || isGlb || isBgTex) {
      fetch(fetchUrl, abortCtl ? { signal: abortCtl.signal } : undefined).then(async (resp) => {
        if (!resp.ok) throw new Error('HTTP ' + resp.status + ' ' + url);
        const reader = resp.body && resp.body.getReader ? resp.body.getReader() : null;
        let buf;
        if (reader) {
          const chunks = []; let total = 0;
          for (;;) {
            const { done: rdDone, value } = await reader.read();
            if (rdDone) break;
            if (settled) return;
            armStall();
            chunks.push(value); total += value.length;
            _noteBytes(value.length);
          }
          buf = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) { buf.set(c, off); off += c.length; }
          buf = buf.buffer;
        } else {
          buf = await resp.arrayBuffer();
        }
        if (settled) return;
        // Download complete = bytes cache me. Stall timer band — parse
        // queue me break tak ruk sakta hai, ye fail nahi hai.
        clearTimeout(timer);
        window.__parseStats.cachedDownloads++;
        // v3.62: download slot yahin free — parse queue me ruki file
        // baki downloads ko nahi rokegi; match me cache banta rahega.
        done();
        const noop = () => {};
        _idleForParse(() => {
          if (settled) return;
          if (isBgTex) {
            const objUrl = URL.createObjectURL(new Blob([buf]));
            loader.load(objUrl,
              (res) => { if (settled) return; settled = true; URL.revokeObjectURL(objUrl); onLoad(res); },
              undefined,
              (err) => { if (settled) return; settled = true; URL.revokeObjectURL(objUrl); failAttempt(err, noop); });
            return;
          }
          settled = true;
          if (isGlb) { // GLTFLoader.parse(data, path, onLoad, onError)
            try {
              loader.parse(buf, fetchUrl.replace(/[^/]*$/, ''),
                (res) => { onLoad(res); },
                (err) => failAttempt(err, noop));
            } catch (e) { failAttempt(e, noop); }
            return;
          }
          let res;
          try { res = loader.parse(buf, fetchUrl.replace(/[^/]*$/, '')); }
          catch (e) { failAttempt(e, noop); return; }
          onLoad(res);
        });
      }).catch((err) => {
        if (settled) return;
        settled = true; clearTimeout(timer); failAttempt(err, done);
      });
      return;
    }
    loader.load(fetchUrl,
      (res) => { if (settled) return; settled = true; clearTimeout(timer); done(); onLoad(res); },
      (ev) => {
        if (settled || !ev) return;
        armStall(); // bytes are flowing — never kill a slow download
        if (ev.loaded > lastLoaded) {
          const delta = ev.loaded - lastLoaded; lastLoaded = ev.loaded;
          _noteBytes(delta);
        }
      },
      (err) => { if (settled) return; settled = true; clearTimeout(timer); failAttempt(err, done); }
    );
  };
  _enqueueLoad(priority, url, tryOnce);
}

const ZOMBIE_TYPES = {
  // --- shamblers (slow, mixed in every wave) ---
  // walker = the RAGGED REVENANT (his own Meshy look, Mixamo-rigged).
  // His skeleton is auto-rigged, so the shared Mixamo clips collapse him
  // (bone rest orientations don't match). He uses his own Mixamo-retargeted
  // clips (walk/attack/hit/death/crawl_revenant) — verified walking, attacking,
  // dying and crawling in the isolated test before wiring in.
  // v3.21: the 7 missed animations (hit reactions, zone falls, second
  // death, crawl bite, crawl death) were retargeted in Blender onto his
  // rig (retarget_revenant.py) — he never plays a shared clip. After a
  // zone fall he resumes his chase clip (NO kip_up — kip_up is boss-only).
  // BALANCE v3.19 — HP tiers so types feel different (bullet damage
  // UNCHANGED: body 34 / head 68 / leg 9 body + 34 leg). Parasite has
  // MORE HP than zombiegirl (80 vs 60) — his call. Note: parasite is
  // also the fastest (3.4 m/s), so it is now the toughest regular
  // zombie after Romero; if it feels too hard, tune it down. The 70%
  // zone-fall rule now actually triggers on walker/parasite/prisoner/
  // romero/boss because they survive 2+ shots to one zone.
  walker: {
    file: 'assets/zombies/fbx/revenant.fbx',
    speed: 0.52, hp: 70, dmg: 10, range: 1.5, radius: 0.45, xp: 10, legHp: 120,
    // v3.97 running natural 1.49, speedWave2 rate ~1.24
    // v4.03: comment ne attack/attackAlt/hit/death/crawl naam kha liye
    // the (sab // ke baad tha) — walker khada bite karta, pair marne par
    // rengta nahi, attack animation dikhti nahi par HP/red aa jata tha.
    chase: 'walk_revenant', chaseWave2: 'running_revenant', speedWave2: 3.05,
    attack: 'attack_revenant', attackAlt: 'zombie_punching_revenant', hit: 'hit_revenant', death: 'death_revenant', crawl: 'crawl_revenant',
    attackWindup: 0.95, attackDur: 1.3, attackAltWindup: 0.74, attackAltDur: 1.19
  },
  prisoner: { // the ONE-HAND zombie (right hand is a stump, no fingers)
    file: 'assets/zombies/fbx/prisoner.fbx',
    speed: 1.35, hp: 90, dmg: 10, range: 1.5, radius: 0.45, xp: 10, legHp: 120,
    crawlSpeed: 0.32,
    // v3.51: Mixamo "Male Drunk Walk" (Zakariya circled pick) — natural
    // ~1.15 m/s, so 1.35 m/s at ~1.17x: sach me tez, kandhe jhatke nahi,
    // slow-motion bhi nahi (v3.49 run clip rejected for that).
    // v3.97 Zakariya: prisoner par nayi Running nahi, purani drunk chaal hi har wave
    chase: 'walk_drunk', attack: 'attack', attackAlt: 'zombie_punching', hit: 'hit_shambler', death: 'death_shambler', crawl: 'crawl',
    attackWindup: 0.95, attackDur: 1.3, attackAltWindup: 0.74, attackAltDur: 1.19
  },
  zombiegirl: {
    file: 'assets/zombies/fbx/zombiegirl.fbx',
    speed: 0.72, hp: 60, dmg: 8, range: 1.4, radius: 0.4, xp: 10, legHp: 100,
    crawlSpeed: 0.24,
    // v4.03: walker jaisa hi comment-bug — attack/crawl naam dab gaye the
    chase: 'walk_zombie', chaseWave2: 'running', speedWave2: 2.95,
    attack: 'attack', attackAlt: 'zombie_punching', hit: 'hit_shambler', death: 'death_shambler', crawl: 'crawl',
    attackWindup: 0.95, attackDur: 1.3, attackAltWindup: 0.74, attackAltDur: 1.19
  },
  // --- fast (sprinter role) ---
  parasite: {
    file: 'assets/zombies/fbx/parasite.fbx',
    // v3.87 Zakariya: sprinter thoda tez 3.4 -> 3.7. Run clip natural
    // 3.10 m/s, clip rate speed/natural se bandha hai (~1.19x, variety
    // ke saath max ~1.23x) — pair phislega/jerk nahi hoga. Player
    // sprint 5.8 hai, sprinter usse dheema hi rahega.
    // v3.97 Fast Run natural 3.34 rate ~1.29; range bada taaki paas aakar attack pakka ho
    speed: 4.3, hp: 80, dmg: 8, range: 1.9, radius: 0.45, xp: 10, legHp: 90,
    // v3.95 Fast Run natural ~3.34, 3.7 par rate ~1.11 pair nahi phislega
    chase: 'fast_run', attack: 'lunge', hit: 'hit_feral', death: 'death_feral', crawl: 'crawl',
    attackWindup: 0.45, attackDur: 0.75
  },
  // --- boss (brute role, replaced) ---
  // v3.22b — BOSS ATTACKS: chase is the normal zombie 'walk' (the
  // stomp walk is gone — he stomped non-stop because he was always
  // chasing); he attacks with BOTH 'sweep' and 'slam', alternating each
  // swing. Each attack has its own windup/duration, matched to its
  // clip: sweep connects ~1.0s into its 2.43s clip (arm extended across
  // the front at frames 31-37 of 73), slam keeps the old 0.6/1.2. He
  // also roars when he first SPOTS the player (within ~15m, in his
  // forward arc) and when he enrages after ~6s of chasing without
  // reaching attack range (roar -> run at 2.2 m/s -> jump).
  skeleton: {
    file: 'assets/zombies/fbx/skeleton.fbx',
    speed: 1.55, hp: 400, dmg: 25, range: 1.9, radius: 0.7, xp: 30, legHp: 250,
    // v4.05 Zakariya: mutant walk slow-motion lag rahi thi — 1.15 par
    // clip rate ~0.74 tha. 1.55 par rate ~1.0 (clip ki asal raftaar),
    // speed = rate x natural x scale, pair planted, phislega nahi.
    chase: 'mutant_walk', attack: 'sweep', attackAlt: 'slam', attack3: 'mutant_swiping', hit: 'hit_feral', death: 'death_brute', crawl: 'crawl',
    attackWindup: 0.92, attackDur: 2.43,
    attackAltWindup: 0.45, attackAltDur: 1.2,
    attack3Windup: 1.33, attack3Dur: 2.67,
    // v3.22 — BOSS HEIGHT: 2.5m tall (head and shoulders above Leon's
    // 1.8m). Measured in-game before the change: the stomp walk's
    // skinned height runs 1.64–2.05m (mean 1.91m), head-top 1.90m when
    // upright — so 2.5/1.90 = 1.32. Stats unchanged (HP/speed/dmg as
    // above); the scale applies to the body only, and the hitbox, health
    // bar, ground ring and hit-location thresholds scale with it.
    scale: 1.32
  },
  // --- Romero (Mixamo stock zombie, bare-chested, bloody) — joins wave 2 ---
  // NOTE: Mixamo ships his bones as mixamorig5:* — the "5" was stripped to
  // mixamorig:* in Blender so the shared clips bind (else he vanishes).
  romero: {
    file: 'assets/zombies/fbx/romero.fbx',
    speed: 3.15, hp: 120, dmg: 12, range: 1.5, radius: 0.45, xp: 15, legHp: 130, // v4.02 running rate ~0.81 (buddha rengta hai, ye khade chase ki speed)
    crawlSpeed: 1.75, // v3.95 Running Crawl natural ~1.44, buddha tez rengta // v3.48 buddha (romero) crawls TEZ — fastest crawler, clip rate capped ~1.5x (1.9x shoulders jhatke)
    // v3.51: Mixamo "Male Injured Walk" (Zakariya circled pick) — limp
    // chaal buddha par fit, natural ~0.52, 0.65 m/s at ~1.25x smooth.
    chase: 'running', attack: 'attack', attackAlt: 'zombie_punching', hit: 'hit_shambler', death: 'death_shambler', crawl: 'running_crawl',
    attackWindup: 0.95, attackDur: 1.3, attackAltWindup: 0.74, attackAltDur: 1.19
  }
};

// READABILITY LIFT: the night scene's lights are dim, and most zombie
// materials ship with emissive black (or white at intensity 0), so the
// zombies render nearly pitch-black — only their bright green health bar
// shows, which reads as a "floating bar with no zombie". The earlier fix
// was a dim emissive lift, but that washes the texture out (whitish) and
// the user wants the ORIGINAL texture/color. So: NO emissive lift here —
// the zombies keep their true colours, and visibility comes from the scene
// lighting (ambient brightened in environment.js) instead.
const ZOMBIE_BASE_EMISSIVE = 0x000000;

// Unique animation clips (shared across types). Key = clip name used in
// ZOMBIE_TYPES, value = FBX file under assets/zombies/fbx/anim/.
const ZOMBIE_CLIPS = {
  walk: 'walk.fbx',
  attack: 'attack.fbx',
  hit_shambler: 'hit_shambler.fbx',
  death_shambler: 'death_shambler.fbx',
  crawl: 'crawl.fbx',
  run: 'run.fbx',
  lunge: 'lunge.fbx',
  hit_feral: 'hit_feral.fbx',
  death_feral: 'death_feral.fbx',
  // v3.22b — boss attacks: 'sweep' (swipe) + 'slam' (overhead two-hand),
  // alternating each swing; 'roar' is his spawn intro. 'stomp' was
  // REMOVED (it was his chase clip — he stomped non-stop; 'walk' is his
  // chase now). The stomp.fbx FILE stays on disk (no-deletion rule); it
  // is simply no longer loaded or referenced by any zombie.
  slam: 'slam.fbx',
  sweep: 'sweep.fbx',
  mutant_swiping: 'mutant_swiping.fbx',
  roar: 'roar.fbx',
  death_brute: 'death_brute.fbx',
  // v3.18 — Mixamo hit/death/bite clips (animation-only FBX, extracted
  // from the pack-demo downloads). Different walks per zombie: the
  // prisoner shambles with 'walk_zombie' (Zombie Walking), the
  // zombiegirl creeps with 'walk_creeping' (Creeping Zombie Walk) —
  // 'charge' was REMOVED (never asked for, explicitly rejected).
  // v3.44: hit_reaction/head_hit REMOVED for zombies — they are human
  // Shooter-Pack clips; on a zombie they read as a gun-holding pose for
  // ~1s (Zakariya playtest). Zombies use their own hit clips only.
  // (Files stay on disk; player.js loads its own copies for Leon.)
  shoulder_hit_fall: 'shoulder_hit_fall.fbx',
  groin_hit: 'groin_hit.fbx',
  zombie_dying: 'zombie_dying.fbx',
  zombie_biting: 'zombie_biting.fbx',
  dying_lying: 'dying_lying.fbx',
  kip_up: 'kip_up.fbx', // BOSS ONLY — aam zombie par kabhi nahi (v4.02 Zakariya)
  // v4.02 Zakariya: blast ke baad aam zombie boss wali kip-up se uth
  // raha tha, galat. Ye asal Zombie Stand Up (peeth ke bal let kar
  // uthna, pack-demo n21) aam zombie ki apni uthne wali animation hai.
  zombie_stand_up: 'zombie_stand_up.fbx',
  walk_zombie: 'walk_zombie.fbx',
  walk_creeping: 'walk_creeping.fbx',
  // v3.51 — Mixamo circled Walking clips (mixamorig9: prefix stripped
  // to mixamorig: in Blender, scale tracks constant ~1). Wave-1 load.
  walk_drunk: 'walk_drunk.fbx',     // Male Drunk Walk — prisoner chase
  walk_injured: 'walk_injured.fbx', // Male Injured Walk — romero chase
  // Ragged Revenant's own retargeted clips (auto-rigged skeleton — the
  // shared clips collapse him). Extracted from the Mixamo FBX downloads.
  walk_revenant: 'walk_revenant.fbx',
  attack_revenant: 'attack_revenant.fbx',
  hit_revenant: 'hit_revenant.fbx',
  death_revenant: 'death_revenant.fbx',
  crawl_revenant: 'crawl_revenant.fbx',
  // v3.21 — the 7 missed animations retargeted IN BLENDER from the shared
  // clips onto the Revenant rig (retarget_revenant.py). Walker ONLY —
  // never give a shared clip to the walker. NO kip_up for the walker
  // (kip_up is boss-only, skeleton only); after a fall he resumes his
  // chase clip like the other non-boss zombies.
  // v3.44: hit_reaction_revenant/head_hit_revenant also removed (same
  // gun-pose source clips retargeted onto the walker).
  shoulder_hit_fall_revenant: 'shoulder_hit_fall_revenant.fbx',
  groin_hit_revenant: 'groin_hit_revenant.fbx',
  zombie_dying_revenant: 'zombie_dying_revenant.fbx',
  zombie_biting_revenant: 'zombie_biting_revenant.fbx',
  dying_lying_revenant: 'dying_lying_revenant.fbx',
  zombie_stand_up_revenant: 'zombie_stand_up_revenant.fbx', // walker rig par retarget
  // v3.22b — boss jump: Mixamo "Mutant Jumping" (Mutant Eagle Jump,
  // downloaded on the skeleton boss himself). Hop-then-big-jump:
  // small hop, deep crouch, big airborne jump, landing crouch, stand.
  // 96 frames / 3.20s. Boss-only, played in the enrage sequence
  // (roar -> run -> jump). Deferred clip.
  jump: 'jump.fbx',
  // v3.95 Zakariya Mixamo picks (mixamorig9: prefix strip, punch/jump trim)
  mutant_walk: 'mutant_walk.fbx',
  fast_run: 'fast_run.fbx',
  running: 'running.fbx',
  running_revenant: 'running_revenant.fbx',
  running_crawl: 'running_crawl.fbx',
  zombie_punching: 'zombie_punching.fbx',
  zombie_punching_revenant: 'zombie_punching_revenant.fbx',
  jump_over: 'jump_over.fbx'
};

// v3.24 — EXTERNAL WebP TEXTURES. The character FBX files no longer
// embed textures (that was 25+ MB of the 32 MB character download — each
// FBX carried 1024^2 JPEGs/PNGs, some duplicated 3-4x). The diffuse +
// normal maps live as WebP in assets/zombies/fbx/tex/ and are loaded
// alongside the FBX, assigned to the materials BY NAME. Only diffuse +
// normal are externalized: specular/glossiness maps have no visual
// effect (the matte traverse zeroes specular + shininess) and the
// skeleton's glow map is dead (emissive is forced black). Textures are
// 1024px, WebP quality 88 — NOT downscaled to 512 (user vetoed that).
// A template counts as loaded ONLY once its textures are assigned.
// Material -> { map, normalMap } (normalMap omitted where the model has
// no normal map — the Revenant's skin is diffuse-only).
const ZOMBIE_TEX = {
  walker: {
    'RevenantMat': { map: 'revenant_diffuse.webp' }
  },
  prisoner: {
    'Prisoner_material': { map: 'prisoner_diffuse.webp', normalMap: 'prisoner_normal.webp' }
  },
  zombiegirl: {
    'ZombieGirl_body_Material': { map: 'zombiegirl_body_diffuse.webp', normalMap: 'zombiegirl_normal.webp' },
    'ZombieGirl_Material': { map: 'zombiegirl_diffuse.webp', normalMap: 'zombiegirl_normal.webp' },
    'ZombieGirl_Material.001': { map: 'zombiegirl_diffuse.webp', normalMap: 'zombiegirl_normal.webp' }
  },
  parasite: {
    'parasitezombie_Material': { map: 'parasite_diffuse.webp', normalMap: 'parasite_normal.webp' },
    'parasitezombie_Material1': { map: 'parasite_body_diffuse.webp', normalMap: 'parasite_normal.webp' }
  },
  skeleton: {
    'skeletonZombie_Material': { map: 'skeleton_diffuse.webp', normalMap: 'skeleton_normal.webp' },
    'skeletonZombie_Material1': { map: 'skeleton_body_diffuse.webp', normalMap: 'skeleton_normal.webp' }
  },
  romero: {
    'Ch10_body': { map: 'romero_1001_diffuse.webp', normalMap: 'romero_1001_normal.webp' },
    'Ch10_body1': { map: 'romero_1002_diffuse.webp', normalMap: 'romero_1002_normal.webp' }
  }
};

// v3.22 — LAZY LOAD: wave-1 types/clips load at match start (menu
// START); the rest stream in during wave 1, AFTER gameplayStart fires,
// so they never count toward the CrazyGames initial download. Wave 1
// only ever needs walker/prisoner/zombiegirl.
const WAVE1_TYPES = ['walker', 'prisoner', 'zombiegirl'];
const DEFERRED_TYPES = ['parasite', 'skeleton', 'romero'];
// Clips used ONLY by deferred types (parasite: run/hit_feral/death_feral;
// skeleton: slam/sweep/roar/death_brute/kip_up/jump). Every other clip is
// needed by a wave-1 zombie — incl. 'lunge', which the constructor
// builds for EVERY zombie as the crawl-attack fallback, and 'walk',
// which the boss now uses as his chase clip (loaded at match start).
const DEFERRED_CLIPS = new Set(['hit_feral', 'death_feral', 'slam', 'sweep', 'mutant_swiping', 'roar', 'death_brute', 'kip_up', 'jump']);
// v3.57: only chase/attack/death/hit for wave-1 types gate the match
// start; every other clip streams in background after gameplayStart.
const ESSENTIAL_CLIPS = ['walk_revenant', 'attack_revenant', 'death_revenant',
  'crawl_revenant', 'walk_drunk', 'walk_zombie', 'attack', 'death_shambler', 'hit_shambler', 'crawl',
  // v3.61 CRAWLER DEATH: dying_lying background me tha — crawler marne
  // par death anim play hi nahi hoti thi, gayab ho jata tha.
  'dying_lying', 'dying_lying_revenant'];
// v3.60 T-POSE FIX: zombiegirl chase is 'walk_zombie' but it was a
// BACKGROUND clip (walk_creeping was essential instead) — she spawned
// before her chase clip arrived and stood in T-pose. Essential now
// covers every wave-1 type's chase/attack/death/crawl, and _typeReady
// additionally gates spawn on those clips actually being present.
const WAVE1_CLIPS = ESSENTIAL_CLIPS;
const BACKGROUND_CLIPS = Object.keys(ZOMBIE_CLIPS).filter((c) => !ESSENTIAL_CLIPS.includes(c));

// v3.86 Zakariya approved wave counts: ladai shuru se bhari lage —
// Wave 1 = 11, Wave 2 = 17 (sprinter saath), Wave 3 = 24 (Bone
// Brute saath), uske baad har wave badhti hai. Mixed waves — never
// a single type. Ek saath cap spawn queue me hai (phone smooth).
function waveComp(n) {
  if (n === 1) return { walker: 5, prisoner: 3, zombiegirl: 3, parasite: 0, skeleton: 0, romero: 0 };
  if (n === 2) return { walker: 6, prisoner: 4, zombiegirl: 3, parasite: 2, skeleton: 0, romero: 2 };
  if (n === 3) return { walker: 7, prisoner: 5, zombiegirl: 4, parasite: 3, skeleton: 1, romero: 4 };
  return {
    walker: 7 + (n - 3),
    prisoner: 5 + Math.floor((n - 2) / 2),
    zombiegirl: 4 + Math.floor((n - 2) / 2),
    parasite: 3 + Math.floor((n - 2) / 2),
    skeleton: 1 + Math.floor((n - 3) / 2),
    romero: 4 + Math.floor((n - 2) / 2)
  };
}

// v4.05 Zakariya: rengna sirf tab jab HP 30% ya usse kam bachi ho
// AUR pair par goli lage. Full HP boss ek pair-goli par rengne laga
// tha — purana legHp threshold system hata diya. HP is goli se pehle
// ki dekhi jaati hai: 30% se upar hai to pair-goli sirf damage karegi.
function legHitCrawls(hpBefore, maxHp) {
  return maxHp > 0 && (hpBefore / maxHp) <= 0.30;
}

class Zombie {
  constructor(manager, typeKey, x, z, wave) {
    this.manager = manager;
    this.typeKey = typeKey;
    this.cfg = ZOMBIE_TYPES[typeKey];
    this.wave = wave || 1;
    this.hp = this.cfg.hp;
    this.maxHp = this.cfg.hp;
    this.legHp = this.cfg.legHp;
    this.legHpMax = this.cfg.legHp;
    this.crawling = false;   // permanent once the crawl threshold is crossed
    this.stumbled = false;   // set while a stumble is resolving (avoid re-trigger)
    this.alive = true;
    this.state = 'chase';
    this.stateT = 0;
    this.damageDealt = false;
    this.attackCooldown = 0; // seconds before this zombie may swing again
    this.deathT = 0;
    this._blastVel = null; // v3.88 drum blast me udta zombie {x,y,z}
    this._blastLethal = false;
    this._blastStaggerVel = null; // v3.89 boss blast par sirf zameen par peeche kadam {x,z}
    this._burnT = 0; this._burnSprites = null;
    // v3.18 — 70% ZONE DAMAGE: hits to the upper body (shoulder) and the
    // stomach/groin accumulate separately. When a zone has taken 70% of
    // maxHp, the zombie plays that zone's fall animation and stands back
    // up (the boss kip-ups instead). Thresholds re-arm after each fall.
    this.upperDmg = 0;
    this.groinDmg = 0;
    // v4.02 Zakariya: kandhe/chest par goli lage to shoulder animation
    // usi goli par dikhe, pet/groin par pet wali usi goli par. Pehle
    // 70% HP usi zone me jama karna padta tha — 2-3 goli lagti thi aur
    // aksar zombie pehle mar jata tha, animation dikhti hi nahi thi.
    // Ab pehli sahi-zone goli (34 body damage) par animation; dobara
    // girne ke liye phir 70% HP jama karna hoga (har goli par nahi girega).
    this.nextUpperFallAt = 34;
    this.nextGroinFallAt = 34;
    // v4.03 Zakariya: shoulder fir pet dono zone animation baar-baar
    // play ho rahi thi, zombie player par attack hi nahi kar pata tha.
    // Dono me jo pehle play ho wahi EK baar — uske baad koi zone
    // animation nahi, zombie seedha attack/chase karega.
    this._zoneFallDone = false;
    this._hitAlt = 0; // alternates hit_reaction / cfg.hit so hits vary
    // v3.23 — HP-GATED FLINCH: the normal body-hit reaction only plays
    // when HP crosses 75%/50%/25% of max — otherwise the zombie takes
    // the damage and keeps walking (no hit animation, no stun).
    // Headshots and zone falls are NOT gated (separate triggers).
    this._nextFlinchAt = 0.75;

    // Clone the template character. NOTE: plain scene.clone() SHARES the
    // skeleton with the template in three r128 (SkinnedMesh.copy just
    // assigns the same skeleton object), so the clone's bones point at the
    // template's bones. SkeletonUtils.clone() re-binds a fresh skeleton to
    // the clone's own bones.
    this.scene = THREE.SkeletonUtils.clone(manager.templates[typeKey]);
    this.scene.position.set(x, 0, z);
    // v3.22 — BOSS HEIGHT: per-type body scale (skeleton 1.32 → ~2.5m).
    // Applied to the scene root so the mesh, skeleton and animations all
    // scale together. The hitbox/bar/ring below are sized against the
    // body height, not the counter-scale alone.
    const bodyScale = this.cfg.scale || 1;
    this.scene.scale.multiplyScalar(bodyScale);
    this._bodyScale = bodyScale;
    // Hit-location thresholds scale with body height — the boss's head
    // is at ~2.4m, so his headshot line is higher than a normal
    // zombie's (a shot at 1.8m is his chest, not a headshot).
    // v4.02 Zakariya asal body proportions (~1.8m zombie):
    //   sir        > 1.50m
    //   kandha/chest 1.12-1.50m  -> shoulder animation
    //   pet        0.92-1.12m    -> pet wali animation (chest se neeche)
    //   hip/groin  0.78-0.92m    -> pet/groin wali animation
    //   jaangh/pair < 0.78m      -> ladkhadana / rengna
    // Pehle chest band 1.25 se shuru tha aur zombie jhuka chalta hai,
    // isliye chest par mari goli 1.12-1.25 band me pet wali animation
    // chala deti thi aur kandhe wali dikhti hi nahi thi.
    this.headshotY = 1.5 * bodyScale;
    this.legY = 0.78 * bodyScale;
    this.upperY = 1.12 * bodyScale;
    this.groinY = 0.78 * bodyScale;
    this.scene.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        // Clone materials per instance so the death fade is per-zombie.
        // A mesh may carry an ARRAY of materials (multi-material FBX) —
        // clone each entry, not the array itself.
        if (Array.isArray(o.material)) {
          o.material = o.material.map((m) => m.clone());
        } else if (o.material) {
          o.material = o.material.clone();
        }
        o.userData.zombie = this;
        // NOTE: do NOT register the skinned mesh for bullet raycast. In three
        // r128 Mesh.raycast applies boneTransform (CPU skinning) to every
        // vertex, and it returns no hits even when the ray passes through
        // the body. Use a simple hitbox instead.
      }
    });
    // HITBOX: invisible cylinder the bullets actually raycast against.
    // Robust (plain non-skinned mesh), generous, and matches the zombie's
    // body. Headshot test still uses the hit point height (above 1.5m);
    // leg hits are hits below hip height (~0.9m).
    // SCALE FIX: Mixamo character FBX are in CM, so the template root is
    // scaled x0.01 — and the hitbox + health bar are children of that root,
    // so they inherit the 0.01 scale and shrink to 1% (hitbox 4.5mm wide,
    // bar 9mm wide at 2cm high) — invisible and unhittable. Counter-scale
    // them by the inverse so their WORLD size is the intended one.
    const invS = 1 / this.scene.scale.x;
    this._invScale = invS;
    const hitGeo = new THREE.CylinderGeometry(this.cfg.radius, this.cfg.radius, 1.9, 8);
    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    this.hitbox = new THREE.Mesh(hitGeo, hitMat);
    // v3.22: hitbox height scales with the body (boss: 1.9m × 1.32 =
    // 2.51m tall, centred at 0.95m × 1.32 = 1.25m, so it spans the full
    // body 0–2.51m). Radius stays cfg.radius (already generous for the
    // boss). The scale.y counter-scale keeps the WORLD height exact.
    this.hitbox.scale.set(invS, invS * bodyScale, invS);
    this.hitbox.position.set(0, 0.95 * bodyScale * invS, 0);
    this.hitbox.userData.zombie = this;
    this.scene.add(this.hitbox);
    this.manager.registerHitMesh(this.hitbox);

    // HEALTH BAR: small sprite above the head, green -> yellow -> red.
    // Canvas texture redrawn only when HP changes (cheap).
    // (Counter-scaled like the hitbox — see SCALE FIX above.)
    // v3.83: health bar ke upar naam NAHI (Zakariya) — boss ka naam
    // sirf entry banner me aata hai. Sab zombies ki bar ek jaisi chhoti.
    // v3.87 Zakariya: boss ki health bar ke LEFT me boss jaisa icon
    // (khopdi) rahe, BOSS likha na rahe — sirf icon. Isliye boss ka
    // canvas chauda/unchha hai: left icon zone + right health bar.
    this._hpBossIcon = this.typeKey === 'skeleton';
    this._hpCanvas = document.createElement('canvas');
    this._hpCanvas.width = this._hpBossIcon ? 88 : 64;
    this._hpCanvas.height = this._hpBossIcon ? 16 : 8;
    this._hpCtx = this._hpCanvas.getContext('2d');
    this._hpTex = new THREE.CanvasTexture(this._hpCanvas);
    this._hpMat = new THREE.SpriteMaterial({ map: this._hpTex, transparent: true, depthWrite: false });
    this._hpSprite = new THREE.Sprite(this._hpMat);
    if (this._hpBossIcon) {
      // bar hissa pehle jitna hi (0.9m), icon uske left me extra
      this._hpSprite.scale.set(0.9 * (88 / 64) * invS, 0.225 * invS, 1);
    } else {
      this._hpSprite.scale.set(0.9 * invS, 0.1125 * invS, 1);
    }
    // v3.22: bar height scales with the body — the boss's bar sits at
    // 2.15m × 1.32 = 2.84m, above his 2.5m head (not floating at 2.15m
    // in front of his chest). Bar width stays 0.9m.
    this._hpSprite.position.set(0, 2.15 * bodyScale * invS, 0);
    this.scene.add(this._hpSprite);
    this._drawHpBar();

    manager.scene.add(this.scene);

    // Animation mixer on the clone; clips are the FBX-loaded clips shared
    // across all zombies of every type (stripped of .position tracks).
    this.mixer = new THREE.AnimationMixer(this.scene);
    this.actions = {};
    // 'lunge' is loaded too — it is the low crawl-attack clip (a crawling
    // zombie lunges forward while staying on the ground).
    // v3.18: shared-skeleton zombies also build actions for the Mixamo
    // hit/death/bite clips. The walker (Revenant) gets his OWN retargeted
    // versions (v3.21) — shared clips collapse his auto-rigged skeleton,
    // so he only ever plays his own retargeted clips. NO kip_up for the
    // walker (boss-only); after a fall he resumes his chase clip.
    // v4.02: kip_up sirf boss (skeleton) ko; aam zombie ko apni
    // zombie_stand_up, walker ko uska retargeted version.
    const sharedExtra = this.typeKey === 'walker' ?
      ['shoulder_hit_fall_revenant', 'groin_hit_revenant', 'zombie_dying_revenant', 'zombie_biting_revenant', 'dying_lying_revenant', 'zombie_stand_up_revenant'] :
      ['shoulder_hit_fall', 'groin_hit', 'zombie_dying', 'zombie_biting', 'dying_lying', this.typeKey === 'skeleton' ? 'kip_up' : 'zombie_stand_up'];
    // v3.22b — boss extras: his alternate attack ('slam'), his roar
    // clip (spot roar + enrage roar), the shared 'run' clip (enrage
    // run), and the 'jump' clip slot (Mixamo "Mutant Jumping" — wired
    // when the file lands; the constructor guards with `if (clip)`, so
    // the slot is inert until then). All are deferred clips (loaded
    // during wave 1, so they exist by the time a boss spawns in wave 3).
    const bossExtra = [];
    if (this.cfg.attackAlt) bossExtra.push(this.cfg.attackAlt);
    if (this.cfg.attack3) bossExtra.push(this.cfg.attack3);
    if (this.typeKey === 'skeleton') bossExtra.push('roar', 'run', 'jump');
    for (const clipName of [this.cfg.chase, this.cfg.chaseWave2, this.cfg.attack, this.cfg.hit, this.cfg.death, this.cfg.crawl, 'lunge', ...(this.typeKey === 'parasite' ? ['jump_over'] : []), ...sharedExtra, ...bossExtra]) {
      const clip = manager.clips[clipName];
      if (clip) this.actions[clipName] = this.mixer.clipAction(clip);
    }
    this.activeAction = null;
    // v3.44 — GROUNDED LOCOMOTION (SPEED RULE, same as Leon): ground
    // speed comes from the clip's MEASURED natural speed (Blender,
    // hips travel / duration, 2026-12-20): walk 0.34, walk_zombie
    // 0.53, walk_creeping 0.32, run 3.10, crawl 0.44 m/s. Zombie move
    // speeds (0.95-1.6) were 2-5x the clips' natural stride, so legs
    // could not keep up and zombies looked like floating/sliding.
    // Fix: chase/crawl action timeScale = moveSpeed / naturalSpeed.
    // Per-zombie variety (0.92-1.12) scales BOTH speed and clip rate,
    // so feet stay planted at any rhythm. Mixer itself stays 1.0 so
    // attack/hit/death timing is exact. v3.45: speeds lowered so chase rate ~1.9x max (4-5x was jerky jhatke).
    this._speedVariety = 0.97 + Math.random() * 0.06; // v3.48 narrow variety, smooth
    // v3.48: chase clip rate cap ~1.5x (1.9x = prisoner fast + shoulders jhatke-jhatke)
    this._crawlHitSlowT = 0;
    const NATURAL = { walk: 0.34, walk_zombie: 0.53, walk_creeping: 0.32, walk_revenant: 0.34, run: 3.10, crawl: 0.44, crawl_revenant: 0.44, walk_drunk: 1.15, walk_injured: 0.52, mutant_walk: 1.18, fast_run: 4.9, running: 3.9, running_revenant: 3.9, running_crawl: 2.0 }; // v3.95 stride se measure; v4.02 Zakariya: common running rate 0.60-0.65 slow-motion lag raha tha, ground speed badha kar rate ~0.76-0.81 kiya — pair planted (speed=rate*natural), sprinter 4.3/0.88 sabse tez, prisoner drunk 1.35/1.17 waisa hi smooth
    const bodyS = this.cfg.scale || 1;
    const chaseAct = this.actions[this.cfg.chase];
    if (chaseAct && NATURAL[this.cfg.chase]) {
      chaseAct.timeScale = (this.cfg.speed * this._speedVariety) / (NATURAL[this.cfg.chase] * bodyS);
    }
    // v3.45 crawl speed capped so crawl clip rate <=1.6x (parasite crawl was 3x jerky).
    // v3.46: cfg.crawlSpeed (romero buddha 0.80) overrides the 40% rule,
    // capped at natural*1.82 so clip rate with variety (<=1.04) stays <=~1.9x smooth.
    this._crawlSpeed = this.cfg.crawlSpeed
      ? Math.min(this.cfg.crawlSpeed, (NATURAL[this.cfg.crawl] || 0.44) * bodyS * 1.5)
      : Math.min(this.cfg.speed * 0.4, (NATURAL[this.cfg.crawl] || 0.44) * bodyS * 1.5);
    const crawlAct = this.actions[this.cfg.crawl];
    if (crawlAct && NATURAL[this.cfg.crawl]) {
      crawlAct.timeScale = (this._crawlSpeed * this._speedVariety) / (NATURAL[this.cfg.crawl] * bodyS);
    }
    if (this.cfg.chaseWave2 && this.actions[this.cfg.chaseWave2] && NATURAL[this.cfg.chaseWave2]) {
      this.actions[this.cfg.chaseWave2].timeScale = ((this.cfg.speedWave2 || this.cfg.speed) * this._speedVariety) / (NATURAL[this.cfg.chaseWave2] * bodyS);
    }
    if (this.actions['zombie_punching']) this.actions['zombie_punching'].timeScale = 1.4;
    if (this.actions['zombie_punching_revenant']) this.actions['zombie_punching_revenant'].timeScale = 1.4;
    if (this.actions['jump_over']) this.actions['jump_over'].timeScale = 1.25;
    this._diveCooldown = 4 + Math.random() * 5;
    if (this.actions['run'] && this.cfg.chase !== 'run') {
      this.actions['run'].timeScale = 2.2 / NATURAL.run; // boss enrage run
    }
    this.mixer.timeScale = 1;
    this.playClip(this.cfg.chase, 0.25);
    // v4.00 Zakariya: buddha (romero) Running Crawl play nahi kar raha
    // tha, khada chal raha tha — wo rengta hua hi aayega (uski pehchan).
    if (this.typeKey === 'romero') {
      this.enterCrawl();
      this.playClip(this.cfg.crawl, 0.1);
    }
    // v3.52: contact-shadow disc REMOVED (Zakariya: circle shadow nahi
    // chahiye) — sirf body ki asli shadow, player jaisi.
    // BOSS SPOT ROAR + ENRAGE (v3.22b): the skeleton roars when he
    // SPOTS the player (within ~15m, in his forward arc) — NOT on
    // spawn. _spotRoared makes it once per boss. If he walks ~6s
    // without reaching attack range he enrages: roar, run (2.2 m/s),
    // then a jump at the player (Mixamo "Mutant Jumping"). _enrageCooldown (15s)
    // stops the sequence spamming.
    this._spotRoared = false;
    this._chaseNoRangeT = 0;
    this._enrageCooldown = 0;
    this._bossJumpCooldown = 2.5; // v3.96 entry ke turant baad jump nahi
    this._tmpVel = new THREE.Vector3();
    this._tmpDir = new THREE.Vector3();
    // v3.22c — FEET-DIP FIX (v3.23: ALL zombies): the boss's walk clip
    // sinks the feet ~0.18m below the ground, and the walker's retargeted
    // hit-reaction clip (hit_reaction_revenant) sinks his feet ~0.89m —
    // its Hips Y track holds the hips at ~0.16m (the retarget copied the
    // source offset as an absolute height, missing the ~1m rest height),
    // so a shot body-slams him halfway into the floor. The runtime
    // ground clamp in update() lifts the scene just enough that the
    // lowest foot/toe bone clears the ground. Collect the foot/toe
    // bones once here (mixamorigLeftFoot/RightFoot, ToeBase, Toe_End).
    // If none are found the clamp is inert. The clamp is a no-op for
    // clips whose feet are already on the ground (lift = 0).
    this._groundBones = [];
    this._tmpClampV = new THREE.Vector3();
    this.scene.traverse((o) => {
      if (o.isBone && /foot|toe/i.test(o.name)) this._groundBones.push(o);
    });
    // v3.48 — UPPER-BODY SMOOTHING: shoulders/spine/neck jhatke-jhatke
    // at high clip rates. Low-pass their rotations while chasing
    // (mixer overwrites each frame; slerp from last smoothed pose).
    this._upperBones = [];
    this.scene.traverse((o) => {
      if (o.isBone && /shoulder|spine|neck/i.test(o.name)) this._upperBones.push({ bone: o, prev: null });
    });
  }

  // Current chase clip + speed: crawl clip at 40% speed once crippled.
  chaseClip() {
    if (this.crawling) {
      // v4.03: crawl clip action na ho to bite clip (leta pose) — khada
      // zombie rengne ki jagah khada bite karta na dikhe
      if (this.actions[this.cfg.crawl]) return this.cfg.crawl;
      const bite = this.typeKey === 'walker' ? 'zombie_biting_revenant' : 'zombie_biting';
      return this.actions[bite] ? bite : this.cfg.crawl;
    }
    // v3.95 wave2+ aam zombie haath aage daudte (walker apni retargeted)
    if (this.wave >= 2 && this.cfg.chaseWave2 && this.actions[this.cfg.chaseWave2]) return this.cfg.chaseWave2;
    return this.cfg.chase;
  }
  speedNow() {
    const base = (this.wave >= 2 && this.cfg.speedWave2) ? this.cfg.speedWave2 : this.cfg.speed;
    let v = (this.crawling ? (this._crawlSpeed || this.cfg.speed * 0.4) : base) * (this._speedVariety || 1);
    if (this._crawlHitSlowT > 0) v *= 0.35; // shot while crawling: brief slow, stays down
    return v;
  }

  // ---- BOSS SPOT ROAR + ENRAGE (v3.22b, skeleton only) ----
  // Spot roar: he roars ONCE when he first spots the player (within
  // ~15m, in his forward arc). One-shot, stands still for the roar,
  // then resumes chasing. A hit interrupts it (takeDamage forces 'hit').
  _startSpotRoar() {
    if (!this.actions['roar']) return false;
    this._spotRoared = true;
    this.state = 'roar';
    const rc = this.actions['roar'];
    const dur = rc.getClip() ? rc.getClip().duration : 2.0;
    this.stateT = dur / this.mixer.timeScale;
    this.playOnce('roar', 0.1);
    return true;
  }
  // v3.96 BOSS MOVIE JUMP (Zakariya approved): boss player ko SAAF
  // dekhe (saamne + beech me koi rukawat nahi) aur chaal se paas
  // aane me time lag raha ho, tabhi kood jayega — kahin se bhi apne
  // aap nahi. Windup crouch (telegraph) ke baad launch ke pal player
  // ki position target lock hoti hai; asal projectile physics se
  // bahut uncha arc (doori ke hisaab se angle/unchai/waqt), khade-
  // khade pairon par land, zameen hilegi + dhool. Player wahi khada
  // raha to zor damage, hat gaya to boss khaali jagah land karega
  // aur mutant chaal se peeche aayega; door gaya to cooldown ke
  // baad phir kood jayega. Paas ho to sweep/slam attack hi chalega.
  _bossSeesPlayer(player, environment) {
    const dx = player.position.x - this.scene.position.x;
    const dz = player.position.z - this.scene.position.z;
    const dist = Math.hypot(dx, dz);
    // v3.99 Zakariya: thoda door se dekhe to kude, bahut door ho to
    // pehle chaal se paas aaye. Player peeche ho to chase me ghum ke
    // dekhega, phir kudega. Player ka boss ko dekhna zaroori nahi.
    if (dist < 6.5 || dist > 19) return 0;
    const fx = Math.sin(this.scene.rotation.y), fz = Math.cos(this.scene.rotation.y);
    if ((fx * dx + fz * dz) / dist <= 0.5) return 0; // player saamne nahi, pehle ghume
    // beech me gaadi/obstacle ho to bhi upar se kood ke aayega —
    // arc obstacle height se clear rakhenge (launch par apex badhega)
    this._bossJumpObstacleH = 0;
    const env = environment || (this.manager && this.manager.environment);
    if (env && env.obstacles) {
      const steps = Math.ceil(dist / 0.7);
      for (let i = 2; i < steps - 1; i++) {
        const t = i / steps;
        const x = this.scene.position.x + dx * t;
        const z = this.scene.position.z + dz * t;
        for (const obs of env.obstacles) {
          if (obs.disabled || obs.playerOnly || obs.isWalkablePlatform) continue;
          if ((obs.height || 0) < 1.25) continue;
          const rot = obs.rotY || 0, cos = Math.cos(rot), sin = Math.sin(rot);
          const ox = x - obs.x, oz = z - obs.z;
          const lx = ox * cos - oz * sin, lz = ox * sin + oz * cos;
          if (Math.abs(lx) <= obs.width / 2 && Math.abs(lz) <= obs.depth / 2) {
            this._bossJumpObstacleH = Math.max(this._bossJumpObstacleH, obs.height || 0);
          }
        }
      }
    }
    return dist;
  }
  _startBossJumpWindup() {
    if (!this.actions['jump']) return false;
    this.state = 'boss_jump_windup';
    this.stateT = 0.6;
    this._chaseNoRangeT = 0;
    // jump clip ke phases (measure kiye): crouch 0-1.15s, hawa
    // 1.15-2.05s, land-crouch/stand 2.05-3.2s. Har phase ki rate
    // asal waqt ke hisaab se, taaki pose physics ke saath chale.
    const jc = this.actions['jump'];
    jc.timeScale = 1.15 / 0.6;
    this.playOnce('jump', 0.08);
    if (window.soundEngine && window.soundEngine.playZombieAttack) {
      window.soundEngine.playZombieAttack('skeleton');
    }
    return true;
  }
  _launchBossJump(player, environment) {
    // target = launch ke pal ki player position (lock, homing nahi)
    const tx = Math.max(-30.4, Math.min(30.4, player.position.x));
    const tz = Math.max(-30.4, Math.min(30.4, player.position.z));
    const sx = this.scene.position.x, sz = this.scene.position.z;
    const dx = tx - sx, dz = tz - sz;
    const dist = Math.max(1, Math.hypot(dx, dz));
    const g = 18; // gravity (game-feel, blast wali se halki zyada)
    // doori zyada -> arc uncha aur waqt lamba (projectile physics)
    const apex = Math.min(7.6, Math.max(2.6 + dist * 0.24, (this._bossJumpObstacleH || 0) + 1.6)); // obstacle se upar clear
    const T = Math.sqrt(8 * apex / g);             // hawa ka kul waqt
    const groundY = (environment && environment.getGroundHeightAt)
      ? environment.getGroundHeightAt(tx, tz, this.cfg.radius) : 0;
    const startY = this.scene.position.y || 0;
    this._bj = {
      sx, sz, tx, tz, startY, groundY, dist, apex, T, t: 0, g,
      vx: dx / T, vz: dz / T,
      vy: (groundY - startY) / T + 0.5 * g * T,
      angle: Math.atan2(0.5 * g * T, dist / T) * 180 / Math.PI
    };
    this.state = 'boss_jump';
    this.scene.rotation.set(0, Math.atan2(dx, dz), 0);
    const jc = this.actions['jump'];
    if (jc) jc.timeScale = 0.9 / T; // clip ka hawa-hissa flight jitna
  }
  _landBossJump(player, environment) {
    const bj = this._bj;
    this.scene.position.set(bj.tx, bj.groundY, bj.tz);
    this.state = 'boss_jump_land';
    this.stateT = 0.9; // recovery: khada land, player ko marne ka mauka
    this._bossJumpCooldown = 7; // spam nahi
    this._chaseNoRangeT = 0;
    const jc = this.actions['jump'];
    if (jc) jc.timeScale = 1.15 / 0.9;
    if (environment && environment.spawnDustBurst) environment.spawnDustBurst(bj.tx, bj.tz, 1.6);
    const pd = Math.hypot(player.position.x - bj.tx, player.position.z - bj.tz);
    const g = window.game;
    if (g && g.addTrauma) g.addTrauma(pd <= 4 ? 0.95 : pd <= 9 ? 0.6 : pd <= 16 ? 0.35 : 0.15);
    if (window.soundEngine && window.soundEngine.playExplosion) {
      window.soundEngine.playExplosion(pd <= 6 ? 0.75 : pd <= 12 ? 0.5 : 0.3);
    }
    // player wahi khada raha to boss uske upar kooda: zor damage.
    // hat gaya (pd bada) to khaali jagah land, koi damage nahi.
    if (pd <= 2.3 && !player.isDying) this.manager.damagePlayer(35);
    else if (pd <= 3.6 && !player.isDying) this.manager.damagePlayer(14);
  }
  _updateBossJump(dt, player, environment) {
    this.scene.rotation.x = 0;
    this.scene.rotation.z = 0;
    if (this.state === 'boss_jump_windup') {
      // crouch telegraph: boss player ki taraf munh rakhta hai
      const dx = player.position.x - this.scene.position.x;
      const dz = player.position.z - this.scene.position.z;
      if (Math.hypot(dx, dz) > 0.01) this.scene.rotation.y = Math.atan2(dx, dz);
      this.stateT -= dt;
      if (this.stateT <= 0) this._launchBossJump(player, environment);
      return true;
    }
    if (this.state === 'boss_jump') {
      const bj = this._bj;
      bj.t += dt;
      const t = Math.min(bj.t, bj.T);
      // asal projectile: x/z seedhi speed, y gravity wala arc
      this.scene.position.x = bj.sx + bj.vx * t;
      this.scene.position.z = bj.sz + bj.vz * t;
      this.scene.position.y = bj.startY + bj.vy * t - 0.5 * bj.g * t * t;
      if (bj.t >= bj.T) this._landBossJump(player, environment);
      return true;
    }
    // boss_jump_land: khade-khade recovery, phir mutant chaal chase
    this.stateT -= dt;
    if (this.stateT <= 0) {
      this.state = 'chase';
      this.playClip(this.chaseClip(), 0.2);
    }
    return true;
  }

  // v4.02 Zakariya: player attack range me hai to attack animation hi
  // lagatar chalegi. Pehle har swing ke baad state chase ho jata tha aur
  // 1s cooldown ke dauran chalne wali animation dikhti thi, phir attack.
  // Ab swing khatm hote hi range check karke agla attack turant shuru;
  // player door gaya ho tabhi chase. Ek hi clip dobara aaye to use
  // shuru se restart karo taaki haath-lagne ka damage timing clip ke
  // saath sync rahe (playClip same action ko reset nahi karta).
  _startAttack() {
    this.state = 'attack';
    this.attackCooldown = 0;
    const atkList = [this.cfg.attack, this.cfg.attackAlt, this.cfg.attack3].filter(Boolean);
    this._attackIdx = ((this._attackIdx || 0) + 1) % atkList.length;
    const atkClip = atkList[this._attackIdx];
    this._attackClip = atkClip;
    const atkSuffix = atkClip === this.cfg.attackAlt ? 'Alt' : (atkClip === this.cfg.attack3 ? '3' : '');
    this._attackWindup = this.cfg['attack' + atkSuffix + 'Windup'] !== undefined ? this.cfg['attack' + atkSuffix + 'Windup'] : this.cfg.attackWindup;
    this._attackDur = this.cfg['attack' + atkSuffix + 'Dur'] !== undefined ? this.cfg['attack' + atkSuffix + 'Dur'] : this.cfg.attackDur;
    if (this.crawling) { this._attackWindup = 0.82; this._attackDur = 1.15; }
    this.stateT = this._attackDur;
    this.damageDealt = false;
    // Crawler bite clip purana wala hi: walker apna retargeted clip,
    // baaki zombie_biting; na mile to crawl clip (shared clip walker ko
    // collapse karta hai, isliye walker kabhi zombie_biting nahi lega).
    const biteClip = this.typeKey === 'walker' ? 'zombie_biting_revenant' : 'zombie_biting';
    let clipName = this.crawling
      ? (this.actions[biteClip] ? biteClip : this.cfg.crawl)
      : atkClip;
    // v4.03 Zakariya: attack animation dikhe bina HP/red aa raha tha.
    // Clip action na mile to chase clip dikhao aur damage bilkul nahi —
    // HP/red sirf tab jab attack animation asal me screen par chal rahi ho.
    this._attackClipVisible = !!this.actions[clipName];
    if (!this._attackClipVisible) clipName = this.chaseClip();
    const act = this.actions[clipName];
    if (act && this.activeAction === act) {
      act.reset().setLoop(THREE.LoopRepeat);
      act.weight = 1;
      act.play();
    } else {
      this.playClip(clipName, 0.08);
    }
    if (window.soundEngine && window.soundEngine.playZombieAttack) window.soundEngine.playZombieAttack(this.typeKey);
  }

  // v3.48 longer crossfade, smooth shoulders
  playClip(name, fade = 0.28) {
    const next = this.actions[name];
    if (!next) return;
    if (this.activeAction === next) {
      // SELF-HEAL: an action can end up faded to weight 0 (a fadeOut that
      // completed) while still being the "active" one — then the zombie
      // renders in bind pose and floats toward the player with no walk
      // animation. If the weight dropped or it stopped, restart it at
      // full weight immediately (no fade ramp — it must be visible now).
      if (next.weight < 0.99 || !next.isRunning()) {
        next.reset().setLoop(THREE.LoopRepeat);
        next.weight = 1;
        next.play();
      }
      return;
    }
    if (this.activeAction) this.activeAction.fadeOut(fade);
    next.reset().setLoop(THREE.LoopRepeat).fadeIn(fade).play();
    this.activeAction = next;
  }

  playOnce(name, fade = 0.1) {
    const next = this.actions[name];
    if (!next) return;
    if (this.activeAction) this.activeAction.fadeOut(fade);
    next.reset().setLoop(THREE.LoopOnce).clampWhenFinished = true;
    next.fadeIn(fade).play();
    this.activeAction = next;
  }

  // Enter crawl mode permanently: low profile, slow, crawl animation.
  enterCrawl() {
    if (this.crawling) return;
    this.crawling = true;
    // Lower + shorten the hitbox so body shots still land on a low target
    // (counter-scaled — see SCALE FIX in the constructor).
    // v3.22: the crawl hitbox scales with body height too (boss crawls
    // at 0.95m × 1.32 = 1.25m tall, centred at 0.45m × 1.32 = 0.59m).
    this.hitbox.scale.y = 0.5 * this._bodyScale * this._invScale;
    this.hitbox.position.y = 0.45 * this._bodyScale * this._invScale;
    if (this.state === 'chase') this.playClip(this.cfg.crawl, 0.15);
  }

  // A stumble: brief knock-down, then either stand back up (recover) or
  // drop into crawl (when the crawl threshold was crossed).
  startStumble(toCrawl) {
    if (this.state === 'dying' || this.crawling) return;
    if (this.state === 'stumble') {
      // v4.04: ladkhadate hue aur pair goliyan lagkar crawl threshold
      // paar ho jaye to wahi stumble crawl me badal jayega — jama hua
      // pair damage bekaar nahi jayega aur extra goli nahi lagegi.
      if (toCrawl) this._stumbleToCrawl = true;
      return;
    }
    this.state = 'stumble';
    this.stateT = 0.6;
    this._stumbleToCrawl = !!toCrawl;
    this.playClip(this.cfg.hit, 0.06);
  }

  // A zone fall: the zombie is knocked down by accumulated damage to one
  // body zone, then stands back up. Mirrors startStumble: a timed state
  // the update() loop resolves. The boss (skeleton) kip-ups instead of
  // just standing up (see the 'zonefall'/'kipup' branches in update()).
  startZoneFall(kind) {
    // v4.03: zone animation zindagi me sirf ek baar (jo pehle aaye)
    if (this._zoneFallDone) return false;
    if (this.state === 'dying' || this.state === 'zonefall' || this.state === 'kipup' || this.state === 'stumble' || this.crawling) return false;
    // v3.21: the walker uses his own retargeted fall clips — never a
    // shared clip (it collapses him). After the fall he resumes his
    // chase clip (see update() 'zonefall' branch) — NO kip_up, which is
    // boss-only.
    const clipName = this.typeKey === 'walker'
      ? (kind === 'groin' ? 'groin_hit_revenant' : 'shoulder_hit_fall_revenant')
      : (kind === 'groin' ? 'groin_hit' : 'shoulder_hit_fall');
    const act = this.actions[clipName];
    if (!act) return false; // clip missing: fall back to a plain hit reaction
    this.state = 'zonefall';
    this._zoneFallDone = true;
    this._zoneFallKind = kind;
    this._kipUpDone = false;
    const clip = act.getClip();
    this.stateT = clip ? clip.duration : 1.5;
    this.playOnce(clipName, 0.06);
    return true;
  }

  // v3.95 SPRINTER DIVE (Jump Over): daudte hue beech me dive, rukawat
  // ke upar pakka, goli bagal se/lagne par side dive. Teleport nahi —
  // position dive ke saath badalti hai, phir wahi se player ki taraf.
  // v3.98: point par obstacle hai kya (height band ke andar)
  _obstacleAt(x, z, minH, maxH) {
    const env = this.manager && this.manager.environment;
    if (!env || !env.obstacles) return null;
    for (const obs of env.obstacles) {
      if (obs.disabled || obs.playerOnly || obs.isWalkablePlatform) continue;
      const h = obs.height || 0;
      if (h < minH || h > maxH) continue;
      const rot = obs.rotY || 0, cos = Math.cos(rot), sin = Math.sin(rot);
      const ox = x - obs.x, oz = z - obs.z;
      const lx = ox * cos - oz * sin, lz = ox * sin + oz * cos;
      if (Math.abs(lx) <= obs.width / 2 + this.cfg.radius * 0.7 &&
          Math.abs(lz) <= obs.depth / 2 + this.cfg.radius * 0.7) return obs;
    }
    return null;
  }
  startDive(dirX, dirZ, speed) {
    if (this.typeKey !== 'parasite' || this.crawling || !this.actions['jump_over']) return false;
    if (this.state !== 'chase' && this.state !== 'hit' && this.state !== 'attack') return false;
    const d = Math.hypot(dirX, dirZ) || 1;
    this._diveDirX = dirX / d; this._diveDirZ = dirZ / d;
    this._diveSpeed = speed || 4.6;
    const clip = this.actions['jump_over'].getClip();
    this.stateT = (clip ? clip.duration : 1.3) / 1.25;
    this._diveDur = this.stateT;
    // v3.98 arc clearance: raaste ki sabse unchi jumpable rukawat se
    // upar arc, jump karte hue object ke andar se na dikhe.
    let maxH = 0;
    for (let d = 0.6; d <= 4.6; d += 0.4) {
      const obs = this._obstacleAt(this.scene.position.x + this._diveDirX * d,
                                   this.scene.position.z + this._diveDirZ * d, 0.4, 1.7);
      if (obs) maxH = Math.max(maxH, obs.height || 0);
    }
    this._diveLift = Math.max(0.45, maxH * 0.75); // clip arc ke saath kul clearance obstacle se upar, zyada uncha nahi
    this.state = 'dive';
    this._diveCooldown = 5 + Math.random() * 4;
    this.scene.rotation.set(0, Math.atan2(this._diveDirX, this._diveDirZ), 0);
    this.playOnce('jump_over', 0.08);
    return true;
  }
  onBulletNearMiss(sideSign) {
    // v4.00 Zakariya: agal-bagal goli par tackle/defend dive reliable
    // ho — random/cooldown ki wajah se aksar hota hi nahi tha. Ab
    // pakka dive, sirf chhota dodge cooldown (spam rokne ko).
    if (this.typeKey !== 'parasite' || this.crawling) return false;
    if (this.state !== 'chase' && this.state !== 'attack' && this.state !== 'hit') return false;
    if ((this._dodgeCooldown || 0) > 0) return false;
    const p = this.manager.player.position;
    let dx = p.x - this.scene.position.x, dz = p.z - this.scene.position.z;
    const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
    // goli jis taraf se guzri usse ulta side + aage ki taraf dive
    const side = sideSign >= 0 ? 1 : -1;
    const ok = this.startDive(dx * 0.65 + (-dz) * side * 0.95, dz * 0.65 + dx * side * 0.95, 5.2);
    if (ok) this._dodgeCooldown = 1.6;
    return ok;
  }

  takeDamage(amount, isLegHit, legAmount, hitY) {
    if (!this.alive || this.state === 'dying') return;
    // v3.88: hawa me udte (blast) zombie ko goli/melee lage to jaan
    // ghatti hai par state nahi badalta — girne par hi marta/uthta hai.
    if (this.state === 'boss_jump_windup' || this.state === 'boss_jump' || this.state === 'boss_jump_land') {
      this.hp -= amount; this._drawHpBar();
      if (this.hp > 0) return; // hawa me committed hai, hit reaction nahi
    }
    if (this.state === 'blast') {
      this.hp -= amount; this._drawHpBar();
      if (this.hp <= 0 && this.typeKey !== 'skeleton') this._blastLethal = true;
      return;
    }
    const _hpBeforeHit = this.hp; // v4.05: crawl rule is goli se pehle ki HP par
    // v4.05 Zakariya: kamzor zombie crawl se pehle pura dead na ho
    // jaye. Jo pair-goli crawl trigger karegi wo jaan 1 par rok degi,
    // maregi nahi — pehle rengta dikhega, agli goli se marega.
    const _relYPre = (hitY !== undefined && hitY !== null) ? hitY - this.scene.position.y : 1.2;
    if (isLegHit && !this.crawling && _relYPre < this.groinY &&
        legHitCrawls(_hpBeforeHit, this.maxHp) && amount >= this.hp) {
      amount = Math.max(0, this.hp - 1);
    }
    this.hp -= amount;
    this._drawHpBar();
    const isWalker = this.typeKey === 'walker';
    if (this.hp <= 0) {
      this.state = 'dying';
      // Hide the health bar on death.
      this._hpSprite.visible = false;
      const wasCrawling = this.crawling;
      // DEATH DURATION = the full clip length, so the whole death animation
      // plays (the zombie falls and lies on the ground) + a short linger,
      // THEN it fades and is removed. Cap at 4s: Mixamo death clips include
      // a long "lying still" tail — the fall itself is ~2-3s.
      const deathDur = (clipName) => {
        const act = this.actions[clipName];
        const dur = (act && act.getClip()) ? act.getClip().duration : 1.4;
        return Math.min(dur + 0.8, 4.0);
      };
      if (wasCrawling) {
        // CRAWL DEATH: killed while crawling, the zombie dies LYING DOWN
        // with the flat 'dying_lying' clip — it does NOT stand up to play
        // a standing death, and it does NOT just vanish in crawl pose.
        // v3.21: the walker uses his own retargeted 'dying_lying_revenant'
        // (shared clips collapse him).
        const cdClip = isWalker ? 'dying_lying_revenant' : 'dying_lying';
        if (this.actions[cdClip]) {
          this.deathT = deathDur(cdClip);
          this.playOnce(cdClip, 0.08);
        } else {
          // Fallback (clip missing): stay in crawl pose, fade in place.
          this.deathT = 1.6;
          this.playClip(this.cfg.crawl, 0.08);
        }
      } else if (this._blastDeath && this.actions[isWalker ? 'dying_lying_revenant' : 'dying_lying']) {
        // v4.07 Zakariya: blast se gira zombie hawa wala mara leta
        // pose hi rakhega — death animation dobara shuru nahi hogi,
        // wahi leta reh ke gayab hoga.
        const bdClip = isWalker ? 'dying_lying_revenant' : 'dying_lying';
        this.deathT = 2.4;
        this.playOnce(bdClip, 0.05);
        const bdAct = this.actions[bdClip];
        if (bdAct && bdAct.getClip()) bdAct.time = Math.max(0, bdAct.getClip().duration - 0.05);
      } else if (this.actions[isWalker ? 'zombie_dying_revenant' : 'zombie_dying'] && Math.random() < 0.5) {
        // STANDING DEATH VARIETY (v3.18, walker added v3.21): 50/50
        // between the zombie's configured death and the extra 'zombie_dying'
        // (falling forward), so standing zombies have BOTH death animations.
        const sdClip = isWalker ? 'zombie_dying_revenant' : 'zombie_dying';
        this.deathT = deathDur(sdClip);
        this.playOnce(sdClip, 0.08);
      } else {
        // Standing death: the configured death clip.
        const deathClip = this.actions[this.cfg.death];
        const clipDur = (deathClip && deathClip.getClip()) ? deathClip.getClip().duration : 1.4;
        this.deathT = Math.min(clipDur + 0.8, 4.0);
        this.playOnce(this.cfg.death, 0.08);
      }
      if (window.soundEngine && window.soundEngine.playZombieDeath) window.soundEngine.playZombieDeath(this.typeKey, this);
      this.manager.onZombieKilled(this);
      return;
    }
    // Leg damage (v4.05 Zakariya): pair par goli tabhi rengayegi jab
    // HP pehle se 30% ya kam ho. 30% se upar (full HP boss bhi) pair
    // goli sirf damage karegi — crawl/stumble bilkul nahi.
    const _relY0 = (hitY !== undefined && hitY !== null) ? hitY - this.scene.position.y : 1.2;
    // Pet/hip/groin band me goli lage to pet animation hi ho, pair
    // wala crawl trigger na ho. Jaangh/pair sirf groinY se neeche.
    if (isLegHit && !this.crawling && _relY0 < this.groinY &&
        legHitCrawls(_hpBeforeHit, this.maxHp)) {
      this.startStumble(true);
      return;
    }
    // v4.00 Zakariya: ek goli lagte hi sprinter dusri direction dive
    // kare, pakka (random nahi). Khuli taraf chunta hai jahan deewaar
    // na ho, phir nayi jagah se player ki taraf aata hai.
    if (this.typeKey === 'parasite' && !this.crawling &&
        (this.state === 'chase' || this.state === 'attack' || this.state === 'hit') &&
        (this._dodgeCooldown || 0) <= 0) {
      const p = this.manager.player.position;
      let dx = p.x - this.scene.position.x, dz = p.z - this.scene.position.z;
      const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
      let side = Math.random() < 0.5 ? 1 : -1;
      const blocked = (sd) => !!this._obstacleAt(
        this.scene.position.x + (dx * 0.6 + (-dz) * sd) * 2.2,
        this.scene.position.z + (dz * 0.6 + dx * sd) * 2.2, 1.71, 99);
      if (blocked(side) && !blocked(-side)) side = -side;
      if (this.startDive(dx * 0.6 + (-dz) * side, dz * 0.6 + dx * side, 5.2)) {
        this._dodgeCooldown = 1.6;
        return;
      }
    }
    // HIT-LOCATION REACTIONS (v3.18, walker added v3.21): the zombie plays
    // a DIFFERENT hit animation depending on WHERE the bullet landed —
    // head, upper body, stomach/groin — instead of one hit animation for
    // every hit. The walker uses his own retargeted clips (shared clips
    // collapse him). relY is the hit height above the zombie's feet
    // (default 1.2 = chest when the caller has no ray hit point, e.g. melee).
    // v3.44 — CRAWLER STAYS DOWN: a crawling zombie never stands up
    // when shot. No standing hit clip; brief slow in crawl pose only.
    // Only death changes its state.
    if (this.crawling) { this._crawlHitSlowT = 0.35; return; }
    const relY = (hitY !== undefined && hitY !== null) ? hitY - this.scene.position.y : 1.2;
    // v3.22: zone bands scale with body height (boss: head >1.98m,
    // upper 1.32–1.98m, groin 0.66–1.32m — his real proportions).
    if (relY > this.headshotY) {
      // v4.00 Zakariya: body/head hit par zombie ruke nahi, chalta
      // rahe. Sirf shoulder/groin zone fall aur pair ki naubat
      // (stumble/crawl) par animation se rukega.
      return;
    }
    if (relY >= this.upperY) {
      // KANDHA/CHEST (1.12-1.50m): shoulder animation pehli goli par.
      this.upperDmg += amount;
      if (this.upperDmg >= this.nextUpperFallAt && !this.crawling) {
        if (this.startZoneFall('shoulder')) {
          this.nextUpperFallAt = this.upperDmg + Math.max(0.7 * this.maxHp, 68);
          return;
        }
      }
    } else if (relY >= this.groinY) {
      // PET/HIP/GROIN (0.78-1.12m): pet wali animation pehli goli par.
      this.groinDmg += Math.max(amount, legAmount || 0);
      if (this.groinDmg >= this.nextGroinFallAt && !this.crawling) {
        if (this.startZoneFall('groin')) {
          this.nextGroinFallAt = this.groinDmg + Math.max(0.7 * this.maxHp, 68);
          return;
        }
      }
    }
    // v4.00 Zakariya: aam body hit par zombie rukta nahi, chalta
    // rehta hai. Rukna sirf shoulder/groin zone fall ya pair ki
    // stumble/crawl naubat par hota hai.
  }

  // Redraw the health bar sprite. Green > 50%, yellow 25-50%, red < 25%.
  _drawHpBar() {
    const ctx = this._hpCtx;
    const w = this._hpCanvas.width, h = this._hpCanvas.height;
    const frac = Math.max(0, this.hp / this.maxHp);
    ctx.clearRect(0, 0, w, h);
    if (this._hpBossIcon) {
      // v3.87: left me khopdi icon (koi text nahi), right me bar.
      // Icon zone 0..20, bar 22..86 (canvas 88x16).
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(22, 4, 64, 8);
      ctx.fillStyle = frac > 0.5 ? '#39d353' : (frac > 0.25 ? '#e3b341' : '#f85149');
      ctx.fillRect(23, 5, 62 * frac, 6);
      // khopdi: haddi-rang cranium + jabda, kaali aankhen, laal pupal
      ctx.fillStyle = '#e8e0cc';
      ctx.beginPath(); ctx.arc(10, 7, 6.5, 0, Math.PI * 2); ctx.fill(); // cranium
      ctx.fillRect(6.5, 10, 7, 5); // jabda
      ctx.fillStyle = '#14100c';
      ctx.beginPath(); ctx.arc(7.2, 7.5, 1.9, 0, Math.PI * 2); ctx.fill(); // aankh L
      ctx.beginPath(); ctx.arc(12.8, 7.5, 1.9, 0, Math.PI * 2); ctx.fill(); // aankh R
      ctx.beginPath(); // naak
      ctx.moveTo(10, 9.2); ctx.lineTo(8.9, 11.4); ctx.lineTo(11.1, 11.4); ctx.closePath(); ctx.fill();
      ctx.fillRect(8.2, 12.6, 1, 2.2); ctx.fillRect(10.8, 12.6, 1, 2.2); // daant ke beech lakeerein
      ctx.fillStyle = '#f85149';
      ctx.beginPath(); ctx.arc(7.2, 7.5, 0.8, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(12.8, 7.5, 0.8, 0, Math.PI * 2); ctx.fill();
      this._hpTex.needsUpdate = true;
      return;
    }
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = frac > 0.5 ? '#39d353' : (frac > 0.25 ? '#e3b341' : '#f85149');
    ctx.fillRect(1, 1, (w - 2) * frac, h - 2);
    this._hpTex.needsUpdate = true;
  }


  // v3.88 EXPLOSIVE DRUM (Zakariya approved plan):
  //  bilkul paas (<=3.2m): ud ke jalta hua door girega, mar jayega
  //  thoda door (<=6m):    ud ke girega, aadhi jaan jayegi, uth ke aayega
  //  zyada door (<=9m):    dhakka/ladkhadahat, kam damage
  //  bahut door (>9m):     kuch nahi
  // Boss blast se marta nahi — zor damage (jaan 1 par rukti hai), par
  // v3.89 Zakariya: boss bada hai, udega/girega nahi. Pair zameen par
  // rahenge, sirf halka ladkhadakar peeche kadam lega aur khada rahega.
  // Baaki zombie pehle jaise hi udenge. Crawler gir ke bhi crawler hi rahega.
  applyExplosion(cx, cz) {
    if (!this.alive || this.state === 'dying' || this.state === 'blast' || this.state === 'cutscene') return false;
    const dx = this.scene.position.x - cx;
    const dz = this.scene.position.z - cz;
    const dist = Math.hypot(dx, dz);
    if (dist > 9) return false;
    const isBoss = this.typeKey === 'skeleton';
    let dirX, dirZ;
    if (dist > 0.05) { dirX = dx / dist; dirZ = dz / dist; }
    else { const a = Math.random() * Math.PI * 2; dirX = Math.cos(a); dirZ = Math.sin(a); }
    let dmg, burn;
    if (dist <= 3.2) {
      dmg = isBoss ? 160 : 9999; burn = 2.4;
    } else if (dist <= 6) {
      dmg = isBoss ? 130 : Math.ceil(this.maxHp * 0.5); burn = 1.6;
    } else {
      dmg = isBoss ? 45 : 10; burn = 0.7;
    }
    // v3.93 BLAST PHYSICS (Zakariya): har zombie apne angle/distance
    // par natural projectile arc me ude — koi bahut upar, koi bahut
    // aage, koi thoda upar. Launch speed doori se lagatar ghat-ti
    // hai (zone ke hisaab se ek-si nahi), har zombie ka angle aur
    // taakat thodi alag (wazan ka farak), disha me halka phailav.
    // Gravity arc ko smooth rakhti hai, upar-neeche jhatka nahi.
    const power = (dist <= 3.2 ? 19 - dist * 0.8
      : dist <= 6 ? 16.4 - (dist - 3.2) * 1.2
      : 13 - (dist - 6) * 1.35) * (0.88 + Math.random() * 0.24);
    let angleDeg = dist <= 3.2 ? 35 + Math.random() * 33
      : dist <= 6 ? 28 + Math.random() * 30
      : 18 + Math.random() * 24;
    const arcKind = Math.random();
    if (arcKind < 0.3) angleDeg += 10;       // uncha arc — bahut upar
    else if (arcKind > 0.7) angleDeg -= 10;  // chapta arc — bahut aage
    angleDeg = Math.max(14, Math.min(70, angleDeg));
    const spread = (Math.random() - 0.5) * 0.24; // ±~7° disha phailav
    const cosS = Math.cos(spread), sinS = Math.sin(spread);
    const launchDirX = dirX * cosS - dirZ * sinS;
    const launchDirZ = dirX * sinS + dirZ * cosS;
    const rad = angleDeg * Math.PI / 180;
    const hSpeed = power * Math.cos(rad);
    const vSpeed = power * Math.sin(rad);
    this._blastLaunch = { angleDeg: Math.round(angleDeg), speed: +power.toFixed(1), dist: +dist.toFixed(1) };
    if (isBoss) dmg = Math.min(dmg, Math.max(0, this.hp - 1)); // boss blast se nahi marega
    this.hp -= dmg;
    this._drawHpBar();
    this._blastLethal = !isBoss && this.hp <= 0;
    this.entryTarget = null;
    this.damageDealt = true; // udte/ladkhadate hue attack damage na lage
    if (isBoss) {
      // v3.89: boss blast se UDTA/GIRTA nahi — khada rehta hai. Sirf
      // zor damage, aag, apni hit clip aur zameen par halka peeche
      // kadam (koi vertical velocity, koi tumble, koi zonefall/kip-up).
      // Kadam doori se chhota hota hai: paas ~0.8m, beech ~0.55m,
      // door ~0.3m — bada boss dhakke se feka hua nahi lagega.
      const stepSpeed = dist <= 3.2 ? 1.9 : (dist <= 6 ? 1.45 : 0.85);
      // Pehle se gire/kip-up/enrage-jump me ho to blast use khada nahi
      // karega — sirf damage + aag, uski apni animation poori hogi.
      if (this.state === 'zonefall' || this.state === 'kipup' ||
          this.state === 'stumble' || this.state === 'boss_jump_windup' ||
          this.state === 'boss_jump' || this.state === 'boss_jump_land') {
        this._startBurnFx(burn);
        return true;
      }
      this.state = 'hit';
      this.stateT = dist <= 3.2 ? 0.8 : (dist <= 6 ? 0.65 : 0.5);
      this._blastVel = null;
      this._blastStaggerVel = { x: dirX * stepSpeed, z: dirZ * stepSpeed };
      this.scene.rotation.x = 0;
      this.scene.rotation.z = 0;
      this.scene.rotation.y = Math.atan2(-dirX, -dirZ); // blast ki taraf munh, kadam peeche
      this.playClip(this.crawling ? this.cfg.crawl : this.cfg.hit, 0.05);
      this._startBurnFx(burn);
      return true;
    }
    this.state = 'blast';
    this.stateT = 0;
    this._blastVel = { x: launchDirX * hSpeed, y: vSpeed, z: launchDirZ * hSpeed };
    this._blastDir = { x: launchDirX, z: launchDirZ };
    this.scene.rotation.x = 0;
    this.scene.rotation.z = 0;
    this.scene.rotation.y = Math.atan2(dirX, dirZ);
    // v4.07 Zakariya: blast me hawa me SAB mara-hua leta pose hi
    // dikhe — HP 0 wali death animation ka aakhri leta frame, hawa
    // me wahi ruka hua. Girne wali death animation hawa me nahi
    // chalegi, palti (tumble) bhi nahi. HP bacha ho to zameen par
    // leta reh ke uthne wali animation, HP 0 ho to wahi mara leta
    // reh ke gayab.
    const lyingClip = this.typeKey === 'walker' ? 'dying_lying_revenant' : 'dying_lying';
    this._blastLyingClip = lyingClip;
    this.playOnce(lyingClip, 0.1);
    const lyingAct = this.actions[lyingClip];
    if (lyingAct) {
      const ld = lyingAct.getClip();
      if (ld) lyingAct.time = Math.max(0, ld.duration - 0.05);
    }
    const screamed = this._startBurnFx(burn); // v3.91 jalti cheekh usi pal
    if (this._blastLethal) {
      // v3.90 Zakariya: bilkul paas wala UDTE HI mar jaye — par udta/
      // jalta/girta pura dikhe laash jaise, uthe nahi. Kill abhi gin
      // lo, health bar gayab; girne par sirf leta hua death pose
      // chalega (dobara kill nahi ginega). v3.91: jalti cheekh hi
      // us pal ki awaaz hai — death voice saath me nahi chalegi
      // (ek zombie, ek awaaz); cheekh na chale to death voice fallback.
      this._blastKillCounted = true;
      if (this._hpSprite) this._hpSprite.visible = false;
      if (!screamed && window.soundEngine && window.soundEngine.playZombieDeath) window.soundEngine.playZombieDeath(this.typeKey, this);
      else if (window.soundEngine && window.soundEngine.stopZombieVoice) window.soundEngine.stopZombieVoice(this);
      if (this.manager && this.manager.onZombieKilled) this.manager.onZombieKilled(this);
    }
    return true;
  }

  // Jalta hua zombie: shareer par aag ke sprite (procedural canvas,
  // ek baar banta hai, sab zombie share karte hain — koi download nahi)
  _startBurnFx(dur) {
    this._burnT = Math.max(this._burnT || 0, dur);
    // v3.91 aag lagte hi jalti cheekh — ek zombie, ek cheekh
    // (aam: cheekh1/cheekh4 baari-baari, boss: cheekh5)
    let screamed = false;
    if (window.soundEngine && window.soundEngine.playBurningScream) {
      screamed = !!window.soundEngine.playBurningScream(this.typeKey, this);
    }
    if (this._burnSprites) return screamed;
    if (!Zombie._burnTex) {
      const c = document.createElement('canvas'); c.width = 128; c.height = 192;
      const g = c.getContext('2d');
      for (const t of [{ x: 64, w: 36, h: 186 }, { x: 38, w: 25, h: 142 }, { x: 90, w: 27, h: 154 }, { x: 52, w: 20, h: 164 }, { x: 78, w: 19, h: 128 }]) {
        const grad = g.createLinearGradient(0, 192, 0, 192 - t.h);
        grad.addColorStop(0, 'rgba(255,138,42,0.98)');
        grad.addColorStop(0.4, 'rgba(250,96,14,0.92)');
        grad.addColorStop(0.78, 'rgba(214,44,3,0.6)');
        grad.addColorStop(1, 'rgba(170,28,0,0.05)');
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(t.x, 192 - t.h);
        g.bezierCurveTo(t.x + t.w * 0.62, 192 - t.h * 0.62, t.x + t.w * 0.55, 192 - t.h * 0.22, t.x + t.w * 0.34, 188);
        g.bezierCurveTo(t.x + t.w * 0.16, 194, t.x - t.w * 0.16, 194, t.x - t.w * 0.34, 188);
        g.bezierCurveTo(t.x - t.w * 0.55, 192 - t.h * 0.22, t.x - t.w * 0.62, 192 - t.h * 0.62, t.x, 192 - t.h);
        g.fill();
      }
      Zombie._burnTex = new THREE.CanvasTexture(c);
    }
    this._burnSprites = [];
    this._burnMat = new THREE.SpriteMaterial({
      map: Zombie._burnTex, transparent: true, opacity: 0.92,
      depthWrite: false, blending: THREE.AdditiveBlending
    });
    const invS = this._invScale || 1;
    const spots = this.crawling ? [[0, 0.45, 0, 1.15]] : [[0, 0.85, 0, 1.5], [0.16, 1.45, 0.08, 1.05], [-0.18, 0.35, -0.06, 0.95]];
    for (const [x, y, z, sc] of spots) {
      const spr = new THREE.Sprite(this._burnMat);
      spr.position.set(x * invS, y * invS, z * invS);
      spr.scale.set(sc * invS, sc * 1.45 * invS, 1);
      spr.renderOrder = 9;
      spr.userData.baseScale = sc;
      this.scene.add(spr);
      this._burnSprites.push(spr);
    }
    return screamed;
  }

  _updateBurnFx(dt) {
    if (!this._burnSprites) return;
    if (this._burnT > 0) this._burnT -= dt;
    const invS = this._invScale || 1;
    const flick = 0.88 + Math.sin(performance.now() * 0.03 + this.scene.position.x) * 0.14;
    const fade = Math.max(0, Math.min(1, this._burnT / 0.45));
    if (this._burnMat) this._burnMat.opacity = 0.92 * fade;
    for (const spr of this._burnSprites) {
      const bs = spr.userData.baseScale * flick;
      spr.scale.set(bs * invS, bs * 1.45 * invS, 1);
    }
    if (this._burnT <= 0 && this.state !== 'blast') {
      for (const spr of this._burnSprites) this.scene.remove(spr);
      if (this._burnMat) { this._burnMat.dispose(); this._burnMat = null; }
      this._burnSprites = null;
    }
  }

  // Blast me udna: natural projectile — gravity arc smooth rakhti
  // hai. v3.93: chhote substep (max 1/120s) taaki kam FPS par bhi
  // upar-neeche jhatka na lage, arc har frame ek-si bane.
  _updateBlast(dt, environment) {
    const v = this._blastVel || { x: 0, y: 0, z: 0 };
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const sdt = dt / steps;
    for (let i = 0; i < steps; i++) {
      v.y -= 15.5 * sdt;
      const drag = Math.exp(-0.18 * sdt);
      v.x *= drag; v.z *= drag;
      this.scene.position.x += v.x * sdt;
      this.scene.position.z += v.z * sdt;
      this.scene.position.y += v.y * sdt;
    }
    // arena ke andar hi gire
    this.scene.position.x = Math.max(-30.6, Math.min(30.6, this.scene.position.x));
    this.scene.position.z = Math.max(-30.6, Math.min(30.6, this.scene.position.z));
    if (environment && environment.resolveCollisions) {
      if (!this._blastTmpVel) this._blastTmpVel = new THREE.Vector3();
      this._blastTmpVel.set(v.x, 0, v.z);
      environment.resolveCollisions(this.scene.position, this._blastTmpVel, this.cfg.radius, this.scene.position.y, null, true);
      v.x = this._blastTmpVel.x; v.z = this._blastTmpVel.z;
    }
    // v4.07 Zakariya: hawa me palti (tumble) nahi — mara leta pose
    // seedha rahega, shareer ghumega nahi.
    this.scene.rotation.x = 0;
    this.scene.rotation.z = 0;
    // leta pose aakhri frame par ruka rahe (mixer use aage na badhaye)
    const lyingAct = this._blastLyingClip && this.actions[this._blastLyingClip];
    if (lyingAct) {
      const ld = lyingAct.getClip();
      if (ld) lyingAct.time = Math.max(0, ld.duration - 0.05);
    }
    const groundY = (environment && environment.getGroundHeightAt)
      ? environment.getGroundHeightAt(this.scene.position.x, this.scene.position.z, this.cfg.radius) : 0;
    if (this.scene.position.y <= groundY && v.y < 0) {
      this.scene.position.y = groundY;
      this.scene.rotation.x = 0; this.scene.rotation.z = 0;
      this._blastVel = null;
      if (this._blastLethal || this.hp <= 0) {
        // jalta hua gira — laash zameen par leti rahegi, uthegi nahi
        this._blastDeath = true;
        if (this._blastKillCounted) {
          // v3.90 kill udte hi gin liya tha. v4.07 Zakariya: girne
          // par death animation dobara nahi chalegi — hawa wala
          // mara leta pose hi zameen par ruka rahega, phir gayab.
          this.state = 'dying';
          if (this._hpSprite) this._hpSprite.visible = false;
          this.deathT = 2.4;
        } else {
          this.state = 'chase'; // takeDamage death branch state set karega
          this.hp = Math.min(this.hp, 1);
          this.takeDamage(9999, false, 0, this.scene.position.y + 1.2);
        }
      } else if (this.crawling) {
        this.state = 'chase';
        this.playClip(this.cfg.crawl, 0.12); // crawler gira bhi to crawler hi
      } else {
        // v4.01 Zakariya: blast ke baad khade hokar shoulder animation
        // play karke letna galat tha. Hawa me death (dying_lying) pose
        // hi zameen par bhi leti rahegi, phir HP bacha hai to uthne
        // wali Zombie Stand Up animation se khada hoga (boss kip-up nahi).
        this.state = 'blast_land';
        this.stateT = 0.85; // leta hua pal, phir uthna
        this._blastGetUpDone = false;
        // dying_lying flight se hi chal rahi hai — restart nahi, pose wahi
      }
    }
    return true;
  }

  update(dt, player, zombies, environment) {
    if (!this.alive) return false;
    this.mixer.update(dt);
    // v3.48 upper-body low-pass (chase only; attack/hit/death exact)
    if (this.state === 'chase' && this._upperBones) {
      const blend = 1 - Math.exp(-dt * 22); // ~0.31/frame at 60fps
      for (const u of this._upperBones) {
        if (u.prev) u.bone.quaternion.slerp(u.prev, 1 - blend);
        if (!u.prev) u.prev = u.bone.quaternion.clone(); else u.prev.copy(u.bone.quaternion);
      }
    } else if (this._upperBones) {
      for (const u of this._upperBones) u.prev = null;
    }
    // Enrage cooldown ticks down (boss only — other zombies never set it).
    if (this._enrageCooldown > 0) this._enrageCooldown -= dt;
    if (this._bossJumpCooldown > 0) this._bossJumpCooldown -= dt;
    this._updateBurnFx(dt); // v3.88 jalta zombie (udte/gire/marte hue)
    // v3.88 blast me udta zombie: ground clamp/root-tilt se pehle
    // physics chalegi warna clamp use zameen par kheench lega.
    if (this.state === 'blast') return this._updateBlast(dt, environment);
    // v3.96 boss jump physics bhi clamp se pehle (warna clamp use
    // hawa se zameen par kheench lega)
    if (this.state === 'boss_jump_windup' || this.state === 'boss_jump' || this.state === 'boss_jump_land') {
      return this._updateBossJump(dt, player, environment);
    }

    // ROOT-TILT FIX: the walk clip rotates the character root for the
    // prisoner/zombiegirl rigs (measured ~0.75 rad / 43 deg pitch). The
    // mixer can re-tilt it every frame, so force x/z back to 0 here in
    // every state — yaw is set below when chasing. Zombie stays upright.
    this.scene.rotation.x = 0;
    this.scene.rotation.z = 0;

    // FEET-DIP FIX (v3.22c boss, v3.23 all zombies): after the mixer
    // updates, lift the scene just enough that the lowest foot/toe bone
    // clears the ground. The sole sits ~0.02m below the lowest foot bone
    // (measured: walk offset 0.008–0.017m), so the lift is
    // max(0, 0.02 - minFootY). Recomputed every frame, so it returns
    // to 0 when the feet are already up (jump peak) and never floats
    // the feet. Runs before every state branch, so it covers chase,
    // attack, hit reactions, dying, zonefall, kip-up, roar and the
    // enrage jump. The hitbox/bar lift WITH the body (they are scene
    // children, and the hit thresholds are relative to scene.position.y,
    // so they stay aligned).
    if (this._groundBones.length > 0) {
      let minFootY = Infinity;
      for (let i = 0; i < this._groundBones.length; i++) {
        this._groundBones[i].getWorldPosition(this._tmpClampV);
        const y = this._tmpClampV.y - this.scene.position.y;
        if (y < minFootY) minFootY = y;
      }
      // v3.44: smooth + cap the lift while chasing so a dipping foot
      // doesn't pop the whole body up (floating bob). Non-chase states
      // (hit/fall clips that sink deep) keep the full lift.
      // v3.97 Zakariya screenshot: walker aadha zameen ke neeche tha —
      // running_revenant hips rest offset gayab hai, pair ~0.8m neeche,
      // aur chase lift cap 0.08 use rok raha tha. Cap hata diya: pair
      // hamesha ground/plate ke upar rahenge, chahe clip kitna sink kare.
      let lift = Math.max(0, 0.02 - minFootY);
      // v4.00 Zakariya: Zombie Punching ke baad zombie hawa me halka
      // uth jata tha — attack->chase crossfade par chase clip ke pair
      // zyada dip karte hain aur clamp poora shareer turant utha deta
      // tha (sceneY 0.07 -> 0.18 ek pal me). Chase/attack me lift cap
      // + dono taraf naram rate; hit/fall clip ka gehra sink full lift.
      const _groundedState = this.state === 'chase' || this.state === 'attack' || this.state === 'blast_land';
      if (_groundedState) lift = Math.min(lift, 0.14);
      // v3.79 uthi/moti plate par zombie ke pair bhi plate ke upar:
      // ground height lift me jud jati hai, pair andar nahi ghusta.
      // Crawler ka shareer bhi plate ke saath uthta hai.
      const plateY = (environment && environment.getGroundHeightAt)
        ? environment.getGroundHeightAt(this.scene.position.x, this.scene.position.z, this.cfg.radius) : 0;
      lift += plateY;
      const prevY = this.scene.position.y || 0;
      const rate = _groundedState ? 8 : (lift > prevY ? 30 : 6);
      this.scene.position.y = prevY + (lift - prevY) * Math.min(1, dt * rate);
    }
    // v4.00 Zakariya: zombie player ke andar ghus jate the — har
    // grounded state me zombie ko player radius ke bahar rakho
    // (player ko nahi dhakelte, zombie peeche hat-ta hai).
    if ((this.state === 'chase' || this.state === 'attack' || this.state === 'hit') && player && player.position) {
      const pdx = this.scene.position.x - player.position.x;
      const pdz = this.scene.position.z - player.position.z;
      const pd = Math.hypot(pdx, pdz);
      const minPd = this.cfg.radius + (player.radius || 0.42) + 0.08;
      if (pd < minPd) {
        const inv = pd > 0.001 ? 1 / pd : 0;
        const pushX = pd > 0.001 ? pdx * inv : Math.sin(this.scene.rotation.y);
        const pushZ = pd > 0.001 ? pdz * inv : Math.cos(this.scene.rotation.y);
        this.scene.position.x = player.position.x + pushX * minPd;
        this.scene.position.z = player.position.z + pushZ * minPd;
        if (environment && environment.resolveCollisions) {
          if (!this._blastTmpVel) this._blastTmpVel = new THREE.Vector3();
          this._blastTmpVel.set(0, 0, 0);
          environment.resolveCollisions(this.scene.position, this._blastTmpVel, this.cfg.radius, 0, null, true);
        }
      }
    }
    if (this._crawlHitSlowT > 0) this._crawlHitSlowT -= dt;

    // Attack cooldown ticks down so swings have a readable gap.
    if (this.attackCooldown > 0) this.attackCooldown -= dt;

    if (this.state === 'dying') {
      this.deathT -= dt;
      // Fade the corpse out over the last 0.5s so it doesn't pop away.
      // SKIP the hitbox: it is an invisible raycast cylinder (opacity 0),
      // and setting its opacity to the fade value would make it render as
      // a solid WHITISH rectangle/cylinder after death.
      if (this.deathT < 0.5) {
        const op = Math.max(0, this.deathT / 0.5);
        this.scene.traverse((o) => {
          if (o.isMesh && o.material && o !== this.hitbox) {
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) { m.transparent = true; m.opacity = op; }
          }
        });
      }
      if (this.deathT <= 0) {
        this.alive = false;
        this.manager.scene.remove(this.scene);
        return false;
      }
      return true;
    }

    if (this.state === 'hit') {
      // v3.89 boss blast stagger: sirf horizontal peeche kadam, height
      // kabhi nahi badalti (pair zameen par), speed dheere-dheere rukti
      // hai. Aam hit reaction me _blastStaggerVel null rehta hai.
      if (this._blastStaggerVel) {
        const sv = this._blastStaggerVel;
        this.scene.position.x += sv.x * dt;
        this.scene.position.z += sv.z * dt;
        this.scene.position.x = Math.max(-30.6, Math.min(30.6, this.scene.position.x));
        this.scene.position.z = Math.max(-30.6, Math.min(30.6, this.scene.position.z));
        if (environment && environment.resolveCollisions) {
          if (!this._blastTmpVel) this._blastTmpVel = new THREE.Vector3();
          this._blastTmpVel.set(sv.x, 0, sv.z);
          environment.resolveCollisions(this.scene.position, this._blastTmpVel, this.cfg.radius, this.scene.position.y, null, true);
          sv.x = this._blastTmpVel.x; sv.z = this._blastTmpVel.z;
        }
        const decay = Math.exp(-3.2 * dt);
        sv.x *= decay; sv.z *= decay;
      }
      this.stateT -= dt;
      if (this.stateT <= 0) {
        this._blastStaggerVel = null;
        this.state = 'chase';
        this.playClip(this.chaseClip(), 0.25);
      }
      return true;
    }

    if (this.state === 'stumble') {
      this.stateT -= dt;
      if (this.stateT <= 0) {
        if (this._stumbleToCrawl) {
          this.enterCrawl();
        } else {
          // Stood back up — allow a later stumble at the next threshold
          this.stumbled = false;
        }
        this.state = 'chase';
        this.playClip(this.chaseClip(), 0.25);
      }
      return true;
    }

    // BLAST LAND (v4.01/v4.02 Zakariya): blast se gira survivor zameen
    // par death pose me leta rehta hai, phir aam zombie ki apni
    // Zombie Stand Up animation se khada hokar chase karta hai.
    // Boss wali kip-up yahan NAHI chalegi, shoulder fall bhi nahi.
    if (this.state === 'blast_land') {
      this.stateT -= dt;
      if (this.stateT <= 0) {
        if (!this._blastGetUpDone) {
          this._blastGetUpDone = true;
          const getUp = this.typeKey === 'walker' ? 'zombie_stand_up_revenant' : 'zombie_stand_up';
          const act = this.actions[getUp];
          if (act) {
            const clip = act.getClip();
            const dur = clip ? clip.duration : 3.1;
            // Clip ke pehle ~1.1s leta hua pal hai jo blast_land me
            // pehle hi dikh chuka — wahan se shuru karo, halki tez
            // rate par, taaki uthna natural lage, lamba na khinche.
            const startAt = Math.min(1.1, dur * 0.4);
            this.playOnce(getUp, 0.08);
            act.timeScale = 1.25;
            act.time = startAt;
            this.stateT = Math.max(0.6, (dur - startAt) / 1.25);
          } else {
            this.state = 'chase';
            this.playClip(this.chaseClip(), 0.4);
          }
        } else {
          const gu = this.actions[this.typeKey === 'walker' ? 'zombie_stand_up_revenant' : 'zombie_stand_up'];
          if (gu) gu.timeScale = 1;
          this.state = 'chase';
          this.playClip(this.chaseClip(), 0.2);
        }
      }
      return true;
    }

    // ZONE FALL (v3.18): knocked down by 70% damage to one body zone.
    // The fall clip plays out, then the zombie stands back up — EXCEPT
    // the boss (skeleton), who kip-ups to his feet instead.
    if (this.state === 'zonefall') {
      this.stateT -= dt;
      if (this.stateT <= 0) {
        if (this.typeKey === 'skeleton' && !this._kipUpDone && this.actions['kip_up']) {
          this._kipUpDone = true;
          this.state = 'kipup';
          const kc = this.actions['kip_up'];
          this.stateT = kc.getClip() ? kc.getClip().duration : 1.0;
          this.playOnce('kip_up', 0.08);
        } else {
          this.state = 'chase';
          this.playClip(this.chaseClip(), 0.25);
        }
      }
      return true;
    }

    // KIP-UP (v3.18): boss only — after the fall, springs back to his
    // feet, then resumes the chase.
    if (this.state === 'kipup') {
      this.stateT -= dt;
      if (this.stateT <= 0) {
        this.state = 'chase';
        this.playClip(this.chaseClip(), 0.25);
      }
      return true;
    }

    // BOSS ROAR (v3.22b): spot roar ('roar') or enrage roar
    // ('enrage_roar') — one-shot, stands still, then resumes. A hit
    // interrupts it (takeDamage forces the 'hit' state, so this branch
    // can never get stuck). After the spot roar he chases; after the
    // enrage roar he runs.
    if (this.state === 'roar') {
      this.stateT -= dt;
      if (this.stateT <= 0) { this.state = 'chase'; this.playClip(this.chaseClip(), 0.25); }
      return true;
    }

    if (this.state === 'dive') {
      this.stateT -= dt;
      // v3.98 Zakariya: sprinter deewaar/object ke paar nikal jata tha —
      // dive me collision hi nahi tha. Ab substep movement: unchi
      // deewaar (jump se paar nahi ho sakti, >1.7m) dive rok degi,
      // chhoti rukawat (drum/crate/barrier) ke upar se jump jayega.
      const steps = Math.max(1, Math.ceil((this._diveSpeed * dt) / 0.1));
      const sdt = dt / steps;
      for (let i = 0; i < steps; i++) {
        const nx = this.scene.position.x + this._diveDirX * this._diveSpeed * sdt;
        const nz = this.scene.position.z + this._diveDirZ * this._diveSpeed * sdt;
        if (this._obstacleAt(nx, nz, 1.71, 99)) { this.stateT = 0; break; } // deewaar par ruk, paar nahi
        this.scene.position.x = nx;
        this.scene.position.z = nz;
      }
      this.scene.position.x = Math.max(-30.6, Math.min(30.6, this.scene.position.x));
      this.scene.position.z = Math.max(-30.6, Math.min(30.6, this.scene.position.z));
      // v3.98 arc: beech me obstacle height se upar, land par zameen par
      const diveProg = Math.max(0, Math.min(1, 1 - this.stateT / (this._diveDur || 1)));
      const plateY = (environment && environment.getGroundHeightAt)
        ? environment.getGroundHeightAt(this.scene.position.x, this.scene.position.z, this.cfg.radius) : 0;
      this.scene.position.y = plateY + Math.sin(Math.PI * diveProg) * (this._diveLift || 0.6);
      // rukawat ke upar se: dive me horizontal collision nahi, clip ka
      // hips-Y arc unchai deta hai. Land hone par chase wahi se —
      // v3.97 land par depenetration, obstacle ke andar ghusa na rahe.
      if (this.stateT <= 0) {
        if (environment && environment.resolveCollisions) {
          if (!this._blastTmpVel) this._blastTmpVel = new THREE.Vector3();
          this._blastTmpVel.set(0, 0, 0);
          environment.resolveCollisions(this.scene.position, this._blastTmpVel, this.cfg.radius, 0, null, true);
        }
        this.state = 'chase';
        this.playClip(this.chaseClip(), 0.15);
      }
      return true;
    }

    if (this.state === 'attack') {
      this.stateT -= dt;
      // v4.02: khade zombie bhi attack ke dauran player ki taraf
      // naram ghumte rahen, taaki lagatar attack player ke peeche
      // jaane par khaali hawa me na chale. Pair phisalne jaisa tez
      // snap nahi — sprinter thoda tez ghumta hai.
      if (!this.crawling && player && player.position) {
        const adx = player.position.x - this.scene.position.x;
        const adz = player.position.z - this.scene.position.z;
        if (Math.hypot(adx, adz) > 0.001) {
          const targetYaw = Math.atan2(adx, adz);
          let dy = targetYaw - this.scene.rotation.y;
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          const maxTurn = (this.typeKey === 'parasite' ? 4.5 : 2.2) * dt;
          this.scene.rotation.set(0, this.scene.rotation.y + Math.max(-maxTurn, Math.min(maxTurn, dy)), 0);
        }
      }
      // v4.01 Zakariya: crawler/buddha bite purani position par kaat-ta
      // dikhta tha jab player move ho jata tha. Bite ke dauran player ki
      // taraf ghumta + rengta rahega jab tak munh pair ko touch na kare
      // (origin-player ~0.92m: sir ~0.4m aage + player radius).
      if (this.crawling && player && player.position && !this.damageDealt) {
        const bdx = player.position.x - this.scene.position.x;
        const bdz = player.position.z - this.scene.position.z;
        const bd = Math.hypot(bdx, bdz);
        if (bd > 0.001) {
          const targetYaw = Math.atan2(bdx, bdz);
          let dy = targetYaw - this.scene.rotation.y;
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          const maxTurn = 3.2 * dt;
          this.scene.rotation.set(0, this.scene.rotation.y + Math.max(-maxTurn, Math.min(maxTurn, dy)), 0);
          if (bd > 0.95) {
            const step = Math.min(bd - 0.95, Math.max(this._crawlSpeed || 0.6, 1.25) * 0.9 * dt); // bite lunge: let-ke crawler bhi pair tak pahunche
            this.scene.position.x += (bdx / bd) * step;
            this.scene.position.z += (bdz / bd) * step;
            if (environment && environment.resolveCollisions) {
              if (!this._blastTmpVel) this._blastTmpVel = new THREE.Vector3();
              this._blastTmpVel.set(bdx / bd, 0, bdz / bd);
              environment.resolveCollisions(this.scene.position, this._blastTmpVel, this.cfg.radius, 0, null, true);
            }
          }
        }
      }
      // Damage lands mid-windup ONLY if the swing really connects: the
      // player must still be in range AND in front of the zombie (facing
      // check), so dodging behind it or sprinting past avoids the hit.
      // v3.22b: the timing is the CURRENT attack's own windup/duration
      // (the boss alternates sweep/slam, each with its own timing).
      const atkWindup = (this._attackWindup !== undefined) ? this._attackWindup : this.cfg.attackWindup;
      const atkDur = (this._attackDur !== undefined) ? this._attackDur : this.cfg.attackDur;
      if (!this.damageDealt && this.stateT <= atkDur - atkWindup) {
        this.damageDealt = true;
        const d = this.scene.position.distanceTo(player.position);
        const fx = Math.sin(this.scene.rotation.y), fz = Math.cos(this.scene.rotation.y);
        const tx = (player.position.x - this.scene.position.x) / Math.max(d, 0.001);
        const tz = (player.position.z - this.scene.position.z) / Math.max(d, 0.001);
        const facing = fx * tx + fz * tz; // 1 = dead ahead, 0 = side, -1 = behind
        const hitRange = this.crawling ? 1.2 : this.cfg.range + 0.2; // bite sirf pair touch par
        if (this._attackClipVisible !== false && d <= hitRange && facing > 0.3) {
          this.manager.damagePlayer(this.cfg.dmg);
        }
      }
      if (this.stateT <= 0) {
        // v4.02 Zakariya: player abhi bhi paas hai to beech me chalne
        // wali animation bilkul nahi — agla attack turant. Range se
        // halki si hysteresis (0.15m) taaki kinare par khada player
        // attack/chase flicker na kare. Player door gaya to chase.
        const endDist = player && player.position
          ? Math.hypot(player.position.x - this.scene.position.x, player.position.z - this.scene.position.z)
          : Infinity;
        if (!this.entryTarget && endDist <= this.cfg.range + 0.15) {
          this._startAttack();
        } else {
          this.state = 'chase';
          this.attackCooldown = 0;
          this.playClip(this.chaseClip(), 0.25);
        }
      }
      return true;
    }

    // chase: seek the player, slide along obstacles, separate from other zombies
    // Keep the chase clip asserted every frame — if the walk/crawl action
    // ever dies (weight 0 after a fade), playClip self-heals it instead of
    // the zombie floating in bind pose with no leg animation.
    this.playClip(this.chaseClip(), 0.1);
    if (this._diveCooldown > 0) this._diveCooldown -= dt;
    if (this._dodgeCooldown > 0) this._dodgeCooldown -= dt;
    // v3.74 gate entry: pehle gate ke andar wala waypoint, phir player
    let px = player.position.x, pz = player.position.z;
    if (this.entryTarget) {
      const edx = this.entryTarget.x - this.scene.position.x;
      const edz = this.entryTarget.z - this.scene.position.z;
      if (Math.hypot(edx, edz) < 1.3) this.entryTarget = null;
      else { px = this.entryTarget.x; pz = this.entryTarget.z; }
    }
    const dx = px - this.scene.position.x;
    const dz = pz - this.scene.position.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    // v3.95 sprinter dive: saamne rukawat ho to pakka upar se, warna
    // beech raaste me kabhi-kabhi random dive (player ke paas nahi).
    if (this.typeKey === 'parasite' && !this.crawling && !this.entryTarget &&
        dist > 2.6 && dist < 20) {
      const fdx = dx / dist, fdz = dz / dist;
      // v3.98 smart/reliable: rukawat pehle detect (1.1/1.7/2.3m aage
      // sample), jump se paar ho sakti hai to TURANT jump — cooldown
      // obstacle-jump ko nahi rokega, ruke/late dive nahi hoga.
      let obstacleAhead = false;
      for (const look of [1.1, 1.7, 2.3]) {
        if (this._obstacleAt(this.scene.position.x + fdx * look,
                             this.scene.position.z + fdz * look, 0.4, 1.7)) { obstacleAhead = true; break; }
      }
      if (obstacleAhead) { if (this.startDive(fdx, fdz, 5.0)) return true; }
      else if (this._diveCooldown <= 0 && dist > 6 && Math.random() < dt * 0.10) {
        const side = Math.random() < 0.5 ? 1 : -1;
        if (this.startDive(fdx * 0.8 + (-fdz) * side * 0.6, fdz * 0.8 + fdx * side * 0.6, 4.8)) return true;
      }
    }
    // BOSS SPOT ROAR + ENRAGE (v3.22b, skeleton only): he roars the
    // first time he SPOTS the player (within ~15m, in his forward arc).
    // Facing is read BEFORE he turns to face the player this frame, so
    // it is a real "he sees you" check, not a tautology. If he walks
    // ~6s without reaching attack range, he enrages instead (roar ->
    // run -> jump), gated by the 15s cooldown.
    if (this.typeKey === 'skeleton' && !this.crawling && !this.entryTarget) {
      const fx = Math.sin(this.scene.rotation.y), fz = Math.cos(this.scene.rotation.y);
      const facing = dist > 0.001 ? (fx * dx + fz * dz) / dist : 1;
      if (!this._spotRoared && dist <= 15 && facing > 0.5) {
        this._startSpotRoar();
        return true;
      }
      if (dist > this.cfg.range) this._chaseNoRangeT += dt;
      else this._chaseNoRangeT = 0;
      // v3.96 movie jump: chaal se time lag raha ho (3.2s, door ho
      // to 2.2s), cooldown khatm ho, aur boss player ko SAAF dekhe
      // (saamne + rukawat nahi) tabhi kood jayega.
      const waitNeeded = dist > 12 ? 2.2 : 3.2;
      if (this._chaseNoRangeT >= waitNeeded && this._bossJumpCooldown <= 0 &&
          this._bossSeesPlayer(player, environment) > 0) {
        if (this._startBossJumpWindup()) return true;
      }
    }
    if (dist > 0.001) {
      this._tmpDir.set(dx / dist, 0, dz / dist);
      // v3.45 smooth turning (instant snap read as body jhatke): lerp
      // yaw toward player, max ~2.2 rad/s. x/z stay 0 (root-tilt bug).
      {
        const targetYaw = Math.atan2(dx, dz);
        let dy = targetYaw - this.scene.rotation.y;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        const maxTurn = (this.typeKey === 'parasite' && dist < 5 ? 4.5 : 2.2) * dt; // v3.97 sprinter paas me ghum ke attack kare, orbit na kare
        this.scene.rotation.set(0, this.scene.rotation.y + Math.max(-maxTurn, Math.min(maxTurn, dy)), 0);
      }
      // v3.97: attack range ke andar ghusne ke baad aage mat badho —
      // sprinter player ko paar karke ghumta rehta tha, attack hota hi nahi tha.
      const inAtkRange = !this.entryTarget && dist <= this.cfg.range;
      this._tmpVel.copy(this._tmpDir).multiplyScalar(inAtkRange ? 0 : this.speedNow());
      // v3.98 substep: kam FPS par bada step obstacle ke paar tunnel
      // kar sakta tha — har substep ke baad collision resolve.
      const moveSteps = Math.max(1, Math.ceil((this._tmpVel.length() * dt) / 0.12));
      for (let i = 0; i < moveSteps; i++) {
        this.scene.position.addScaledVector(this._tmpVel, dt / moveSteps);
        if (environment && environment.resolveCollisions) {
          environment.resolveCollisions(this.scene.position, this._tmpVel, this.cfg.radius, 0, null, true);
        }
      }
      // Separation: push apart from nearby zombies so they don't stack
      for (const other of zombies) {
        if (other === this || !other.alive || other.state === 'dying') continue;
        const ox = this.scene.position.x - other.scene.position.x;
        const oz = this.scene.position.z - other.scene.position.z;
        const od = Math.sqrt(ox * ox + oz * oz);
        const minD = this.cfg.radius + other.cfg.radius + 0.15;
        if (od > 0.001 && od < minD) {
          const push = (minD - od) * 0.5 * Math.min(1, dt * 10); // v3.45 smoothed, no pop
          this.scene.position.x += (ox / od) * push;
          this.scene.position.z += (oz / od) * push;
        }
      }
      // v3.97: separation push obstacle/deewaar ke andar dhakel sakta tha —
      // uske baad dobara depenetration, zombie andar ghusa nahi rahega.
      if (environment && environment.resolveCollisions) {
        environment.resolveCollisions(this.scene.position, this._tmpVel, this.cfg.radius, 0, null, true);
      }
    }

    // In attack range -> start the attack (only when the cooldown has expired)
    // CRAWL ATTACK (v3.18, walker bite added v3.21): a crawling zombie
    // attacks LOW while staying on the ground — it does NOT stand up to
    // hit. Shared skeletons bite at the player's legs with the
    // ground-level 'zombie_biting' clip (on all fours, confirmed a ground
    // animation). The Revenant now uses his own retargeted
    // 'zombie_biting_revenant' (his own crawl clip is no longer the
    // attack); falls back to the crawl clip if the retarget is missing.
    const distNow = Math.hypot(player.position.x - this.scene.position.x, player.position.z - this.scene.position.z);
    if (!this.entryTarget && distNow <= this.cfg.range && this.attackCooldown <= 0) { // v3.97 fresh dist, movement ke baad
      this._startAttack();
    }
    return true;
  }
}

class ZombieManager {
  constructor(scene, environment, player, game) {
    this.scene = scene;
    this.environment = environment;
    this.player = player;
    this.game = game;
    this.templates = {};      // typeKey -> loaded FBX character Object3D
    this.clips = {};          // clipName -> THREE.AnimationClip (FBX-loaded, .position stripped)
    this.zombies = [];        // live Zombie instances
    this.hitMeshes = [];      // meshes for bullet raycast (userData.zombie set)
    this.markers = [];        // spawn ring markers
    this.xpVials = [];        // { mesh, value }
    this.wave = 0;
    this.toSpawn = [];        // queue of typeKeys
    this.spawnTimer = 0;
    this.breakTimer = 3.0;    // first wave after 3s
    this.breakActive = true;
    this.kills = 0;
    this._parasiteIntroduced = false; // v3.79 pehli parasite entry banner sirf ek baar/match
    this._bossIntroduced = false; // v3.81 boss pehli entry cutscene sirf ek baar/match
    this.totalXP = 0;
    this.level = 1;
    this.gameOver = false;
    this.loaded = false;
    this._markerGeo = new THREE.RingGeometry(0.4, 0.62, 24);
    this._markerMat = new THREE.MeshBasicMaterial({ color: 0xff2233, transparent: true, opacity: 0.9, side: THREE.DoubleSide });
    this._xpGeo = new THREE.SphereGeometry(0.14, 10, 10);
    this._xpMat = new THREE.MeshBasicMaterial({ color: 0x39ff6a });
    // v3.22 — LAZY LOAD: nothing loads in the constructor. Wave-1 assets
    // load on menu START (beginWave1Load); wave 2-3 assets stream in
    // during wave 1, after gameplayStart (beginDeferredLoad).
    this.deferredLoaded = false;
    this._deferredStarted = false;
    this._wave1Started = false;
    // v3.35 — settled wave-1 items (success OR failure). The loading %
    // must count SETTLED items, not just successes: when a template
    // fails, doneOne() still fires (so the set completes and never
    // deadlocks), but wave1LoadedCount() only counted successes — the %
    // then capped below 100% and the match-start gate never fired, so
    // the game hung on the loading screen with no retry state. A failed
    // item is settled work; the min-viable gate (not the %) decides
    // whether the match can start.
    this._settledItems = new Set();
    this._warmedTypes = new Set();
    // v3.53 texture preload/cache: shared by url, spawn gated on ready
    this._texCache = new Map();   // url -> Promise<THREE.Texture>
    this._texLoadedUrls = new Set();
    this._texReadyTypes = new Set();
    this._warmQueue = [];
    this._warmPending = [];
    this._warmTick = 0;
  }

  // v3.22 — LAZY LOAD entry points. Wave-1 assets load on menu START;
  // deferred (wave 2-3) assets stream in during wave 1, after
  // gameplayStart fires, so they never count toward the CrazyGames
  // initial download.
  beginWave1Load() {
    if (this._wave1Started) return;
    this._wave1Started = true;
    this._preloadTextures(WAVE1_TYPES); // textures first, before FBX flood
    this._loadSet(WAVE1_TYPES, WAVE1_CLIPS, () => {
      // Bone filter first (it needs the templates), then pre-warm the
      // wave-1 types, THEN flip loaded — spawnOne requires warmed types.
      this._filterClipBones();
      this._preWarm(WAVE1_TYPES);
      this.loaded = true;
      console.log('[Zombies] Wave-1 characters + clips loaded (FBX runtime).');
    });
  }

  beginDeferredLoad() {
    if (this._deferredStarted) return;
    this._deferredStarted = true;
    this._preloadTextures(DEFERRED_TYPES);
    this._loadSet(DEFERRED_TYPES, BACKGROUND_CLIPS, () => {
      this.deferredLoaded = true;
      console.log('[Zombies] Deferred characters + clips loaded (FBX runtime).');
      // Re-run the bone filter now that all 5 shared templates exist,
      // so the new clips get filtered against the full intersection.
      this._filterClipBones();
      this._preWarm(DEFERRED_TYPES); // v3.63 warm bhi loading par hi
    }, true);
  }

  // Loading-screen progress: wave-1 only (the deferred assets are NOT
  // part of the match-start load, so START must not wait for them).
  // v3.35: counts SETTLED items (loaded or failed), not just successes —
  // see the _settledItems note in the constructor.
  _texUrlsFor(typeKeys) {
    const urls = new Set();
    for (const k of typeKeys) for (const sp of Object.values(ZOMBIE_TEX[k] || {})) {
      if (sp.map) urls.add(sp.map);
      if (sp.normalMap && !window.__lowSpec) urls.add(sp.normalMap);
    }
    return [...urls];
  }
  wave1TexturesReady() {
    return WAVE1_TYPES.every((k) => this._texReadyTypes.has(k));
  }
  wave1Total() {
    return WAVE1_TYPES.length + WAVE1_CLIPS.length + this._texUrlsFor(WAVE1_TYPES).length;
  }
  wave1LoadedCount() {
    let n = 0;
    for (const k of WAVE1_TYPES) if (this._settledItems.has('t:' + k)) n++;
    for (const c of WAVE1_CLIPS) if (this._settledItems.has('c:' + c)) n++;
    for (const u of this._texUrlsFor(WAVE1_TYPES)) if (this._texLoadedUrls.has(u)) n++;
    return n;
  }

  // v3.63 ALL-LOAD GATE (Zakariya: beech me load/download mat karo,
  // loading me hi sab kar lo): progress + gate poore set par —
  // saare zombie types, saare clips, saari textures.
  allTotal() {
    const types = WAVE1_TYPES.concat(DEFERRED_TYPES);
    return types.length + Object.keys(ZOMBIE_CLIPS).length + this._texUrlsFor(types).length;
  }
  allLoadedCount() {
    const types = WAVE1_TYPES.concat(DEFERRED_TYPES);
    let n = 0;
    for (const k of types) if (this._settledItems.has('t:' + k)) n++;
    for (const c of Object.keys(ZOMBIE_CLIPS)) if (this._settledItems.has('c:' + c)) n++;
    for (const u of this._texUrlsFor(types)) if (this._texLoadedUrls.has(u)) n++;
    return n;
  }
  allTexturesReady() {
    return WAVE1_TYPES.concat(DEFERRED_TYPES).every((k) => this._texReadyTypes.has(k));
  }
  allPendingNames() {
    const types = WAVE1_TYPES.concat(DEFERRED_TYPES);
    const out = [];
    for (const u of this._texUrlsFor(types)) if (!this._texLoadedUrls.has(u)) out.push('texture ' + u.replace('.webp', ''));
    for (const k of types) if (!this._settledItems.has('t:' + k)) out.push('zombie ' + k);
    for (const c of Object.keys(ZOMBIE_CLIPS)) if (!this._settledItems.has('c:' + c)) out.push('clip ' + c);
    return out;
  }
  allSettled() {
    return this.loaded && this.deferredLoaded && this.allTexturesReady() &&
      this.allLoadedCount() >= this.allTotal();
  }

  // v3.35 — loading-screen label: friendly names of the wave-1 items
  // still waiting (characters first, then clips), so the player sees WHAT
  // is stuck instead of only a frozen %. First entry is the oldest
  // pending item (they all start together, so it is the longest-waiting).
  wave1PendingNames() {
    const out = [];
    // v3.35: settled (loaded or failed) items leave the pending list —
    // a failed item must not sit in the label forever as if it were
    // still loading.
    for (const u of this._texUrlsFor(WAVE1_TYPES)) if (!this._texLoadedUrls.has(u)) out.push('texture ' + u.replace('.webp', ''));
    for (const k of WAVE1_TYPES) if (!this._settledItems.has('t:' + k)) out.push('zombie ' + k);
    for (const c of WAVE1_CLIPS) if (!this._settledItems.has('c:' + c)) out.push('clip ' + c);
    return out;
  }

  // A type is spawnable only when its template is loaded AND warmed.
  // A type whose file FAILED to load counts as ready once its load pass
  // is done — spawnOne no-ops without a template, so the queue drains
  // instead of deadlocking the wave.
  _typeReady(key) {
    if (!this.templates[key]) {
      const deferred = DEFERRED_TYPES.includes(key);
      return deferred ? this.deferredLoaded : this.loaded;
    }
    // v3.53: never spawn a type whose textures are not in (grey zombie)
    // v3.60: never spawn before chase/attack/death clips are in
    // (T-pose zombie) — the type stays queued, other ready types spawn.
    return this._warmedTypes.has(key) && this._texReadyTypes.has(key) && this._clipsReady(key);
  }

  _clipsReady(key) {
    const cfg = ZOMBIE_TYPES[key];
    if (!cfg) return false;
    const need = [cfg.chase, cfg.chaseWave2, cfg.attack, cfg.death, cfg.attackAlt, cfg.crawl, key === 'parasite' ? 'jump_over' : null,
      key === 'walker' ? 'dying_lying_revenant' : 'dying_lying'].filter(Boolean);
    return need.every((c) => !!this.clips[c]);
  }

  // Queue deferred types for warm-up, one per ~0.75s during wave 1.
  _queueWarm(typeKeys) {
    for (const k of typeKeys) this._warmQueue.push(k);
  }

  // v3.24 — load a character's external WebP textures (ZOMBIE_TEX) and
  // assign them to its materials by name. The template counts as loaded
  // only once its textures are assigned (onDone fires after that), so a
  // template with a missing texture is never treated as ready. A texture
  // that fails to load logs an error and the zombie renders untextured
  // rather than deadlocking the load — doneOne still fires.
  // FLIP: THREE.TextureLoader defaults flipY=true; the embedded FBX
  // textures rendered correctly as-is. If a zombie renders with a
  // flipped/scrambled skin, set tex.flipY = false here and re-verify.
  // v3.53 — SHARED TEXTURE CACHE + PRELOAD. Root cause of the grey
  // zombie: ~35 FBX/clip/texture loads flooded the connection at once,
  // a texture timed out/failed, the template still counted as
  // "settled", the match started and grey-fallback zombies spawned —
  // and the 8s retry only healed the TEMPLATE while spawned clones
  // have cloned materials, so grey zombies stayed grey until refresh.
  // Now: textures preload FIRST (before the FBX flood), one shared
  // promise per url (stable url, browser-cacheable — no ?v= bust),
  // image fully decoded before assign, retries with backoff, and
  // onDone/spawn are gated on every texture actually being in.
  _loadTextureShared(file) {
    if (this._texCache.has(file)) return this._texCache.get(file);
    const url = 'assets/zombies/fbx/tex/' + file;
    // v3.65: texture bhi shared queue se (pehle Image() seedha ja raha
    // tha — queue cap ke bahar ~10 aur parallel, wahi reset ki wajah).
    const attempt = (n) => window.__queuedFetch(n > 1 ? url + '?r=' + n + '_' + Date.now() : url, 1)
      .then((buf) => new Promise((resolve, reject) => {
        const img = new Image();
        const objUrl = URL.createObjectURL(new Blob([buf]));
        img.onload = () => {
          const done = () => {
            const tex = new THREE.Texture(img);
            tex.needsUpdate = true;
            this._texLoadedUrls.add(file);
            resolve(tex);
          };
          if (img.decode) img.decode().then(done).catch(done); else done();
        };
        img.onerror = () => { URL.revokeObjectURL(objUrl); reject(new Error('texture decode failed ' + url)); };
        img.src = objUrl;
      })).catch((err) => {
        if (n >= 3) throw err;
        console.warn('[Zombies] Texture ' + file + ' attempt ' + n + ' failed, retrying…');
        return new Promise((res) => setTimeout(res, Math.min(8000, 1500 * n) + Math.random() * 1000)).then(() => attempt(n + 1));
      });
    const promise = attempt(1);
    this._texCache.set(file, promise);
    return promise;
  }
  _preloadTextures(typeKeys) {
    for (const u of this._texUrlsFor(typeKeys)) this._loadTextureShared(u).catch(() => {});
  }
  _assignZombieTextures(key, fbxObj, onDone) {
    const spec = ZOMBIE_TEX[key] || {};
    const urls = this._texUrlsFor([key]);
    if (urls.length === 0) { this._texReadyTypes.add(key); onDone(); return; }
    Promise.all(urls.map((u) => this._loadTextureShared(u).then((tex) => [u, tex])))
      .then((pairs) => {
        const loaded = Object.fromEntries(pairs);
        fbxObj.traverse((o) => {
          if (o.isMesh && o.material) {
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) {
              const sp = spec[m.name];
              if (!sp) continue;
              if (sp.map && loaded[sp.map]) { loaded[sp.map].encoding = THREE.sRGBEncoding; m.map = loaded[sp.map]; if (m.color) m.color.setHex(0xffffff); }
              if (sp.normalMap && loaded[sp.normalMap] && !window.__lowSpec) m.normalMap = loaded[sp.normalMap];
              m.needsUpdate = true;
            }
          }
        });
        this._texReadyTypes.add(key);
        onDone();
      })
      .catch((err) => {
        // Never settle grey: keep retrying during loading; the loading
        // gate waits (90s failsafe shows connection-issue retry).
        console.error('[Zombies] Textures for ' + key + ' not in yet, retrying:', err);
        for (const u of urls) { this._texCache.delete(u); this._texLoadedUrls.delete(u); }
        setTimeout(() => this._assignZombieTextures(key, fbxObj, onDone), 5000);
      });
  }

  // v3.22 — generic loader for one set (wave-1 or deferred). onDone runs
  // when every file in the set has loaded (or failed).
  _loadSet(typeKeys, clipNames, onDone, background) {
    if (typeof THREE.FBXLoader === 'undefined') {
      console.error('[Zombies] FBXLoader unavailable — zombies cannot load.');
      return;
    }
    const loader = new THREE.FBXLoader();
    let pending = typeKeys.length + clipNames.length;
    // v3.35: record every settled item (success or failure) so the
    // loading % reaches 100% when the set completes — a failed item
    // still counts as done work (the min-viable gate decides whether
    // the match can start, not the %).
    const doneOne = (key) => {
      if (key) this._settledItems.add(key);
      pending--;
      if (pending === 0 && onDone) onDone();
    };
    // --- characters ---
    for (const key of typeKeys) {
      // v3.35: watchdog — a stalled template must time out + retry, not
      // freeze the % forever (see loadWithTimeout above).
      loadWithTimeout(loader, ZOMBIE_TYPES[key].file, (fbxObj) => {
        // UNIT NORMALIZE: Mixamo character FBX files are in cm (~200 tall),
        // the Meshy-rigged walker FBX is in meters (~1.89). FBXLoader does
        // not convert units, so scale cm rigs down to meters by bbox height.
        const bb = new THREE.Box3().setFromObject(fbxObj);
        const h = bb.max.y - bb.min.y;
        if (h > 10) {
          fbxObj.scale.setScalar(0.01);
          // re-center so feet sit on the ground after scaling
          const bb2 = new THREE.Box3().setFromObject(fbxObj);
          fbxObj.position.y -= bb2.min.y;
        }
        // MATTE FIX: FBXLoader makes MeshPhongMaterial whose specular
        // highlight reads as polished gold under the warm night lights.
        // Kill the shine so skin/cloth read as matte, not metal.
        // (The emissive stays at ZOMBIE_BASE_EMISSIVE = black so the
        // zombie keeps its ORIGINAL texture colours; visibility comes
        // from the brightened ambient light, not a self-glow.)
        fbxObj.traverse((o) => {
          if (o.isMesh && o.material) {
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) {
              if (m.isMeshPhongMaterial) {
                if (m.specular) m.specular.setHex(0x000000);
                m.shininess = 0;
                if (m.emissive) m.emissive.setHex(ZOMBIE_BASE_EMISSIVE);
                m.emissiveIntensity = 1;
              }
            }
          }
        });
        this._assignZombieTextures(key, fbxObj, () => {
          this.templates[key] = fbxObj;
          doneOne('t:' + key);
        });
      }, (err) => {
        console.error('[Zombies] Failed to load', ZOMBIE_TYPES[key].file, err);
        doneOne('t:' + key);
      }, { timeoutMs: 15000, retries: 2, priority: background ? 5 : 1 });
    }
    // --- animation clips (shared across types) ---
    for (const name of clipNames) {
      // v3.35: watchdog — same as the templates above.
      loadWithTimeout(loader, 'assets/zombies/fbx/anim/' + ZOMBIE_CLIPS[name], (fbxObj) => {
        if (fbxObj.animations && fbxObj.animations.length > 0) {
          const clip = fbxObj.animations[0].clone();
          clip.name = name;
          // Position tracks: the game moves the zombie, and Mixamo bone
          // translations are in cm and would sink/fling the character.
          // EXCEPTION — the Hips Y (vertical bob): without it the feet
          // never plant and the walk reads as floating. Keep Hips Y,
          // freeze Hips X/Z at their rest values (no forward drift).
          clip.tracks = clip.tracks.filter((t) => {
            if (!t.name.endsWith('.position')) return true;
            const node = t.name.slice(0, -'.position'.length);
            if (node === 'mixamorigHips' || node === 'mixamorig:Hips') {
              const v = t.values;
              // v3.97: Jump Over jaisi clip me hips Z 209cm travel karta hai;
              // use freeze karne se body scene se 2m aage dikhta aur dive
              // khatm hote hi purani jagah snap hota tha. Bada offset = 0.
              // v4.00: running/punching revenant hips rest offset gayab
              // hai (Y ~0.17, pair ~0.8m neeche) — attack_revenant ke
              // y0=1.01 par rebase karo, warna clamp shareer uthata hai.
              if (name === 'running_revenant' || name === 'zombie_punching_revenant') {
                let mx = -1e9; for (let i = 1; i < v.length; i += 3) mx = Math.max(mx, v[i]);
                if (mx < 0.6) { const off = 0.97 - v[1]; for (let i = 1; i < v.length; i += 3) v[i] += off; }
              }
              // v4.01 kip_up_revenant hips offset negative hai (leta -0.8
              // -> khada -0.15) — end ko 0.82 par rebase, warna clamp
              // shareer ~0.95m utha deta tha.
              if (name === 'kip_up_revenant' || name === 'zombie_stand_up_revenant') {
                let mx = -1e9; for (let i = 1; i < v.length; i += 3) mx = Math.max(mx, v[i]);
                if (mx < 0.6) { const off = 0.82 - mx; for (let i = 1; i < v.length; i += 3) v[i] += off; }
              }
              // v4.06 Mutant Swiping Amethyst par download hui thi — uski
              // hips Y meter me hai, loader use cm samajh kar ~0.01 kar
              // deta hai, boss zameen me dhans jata tha. Y x100 karo.
              if (name === 'mutant_swiping') {
                let mx = -1e9; for (let i = 1; i < v.length; i += 3) mx = Math.max(mx, v[i]);
                if (mx > 0 && mx < 10) { for (let i = 1; i < v.length; i += 3) v[i] *= 100; }
              }
              const x0 = Math.abs(v[0]) > 20 ? 0 : v[0];
              const z0 = Math.abs(v[2]) > 20 ? 0 : v[2];
              for (let i = 0; i < v.length; i += 3) { v[i] = x0; v[i + 2] = z0; }
              return true;
            }
            return false; // drop every other bone's .position track
          });
          this.clips[name] = clip;
        } else {
          console.warn('[Zombies] No animation in', ZOMBIE_CLIPS[name]);
        }
        doneOne('c:' + name);
      }, (err) => {
        console.error('[Zombies] Failed to load clip', ZOMBIE_CLIPS[name], err);
        doneOne('c:' + name);
      }, { timeoutMs: 15000, retries: 2, priority: background ? 5 : 2 });
    }
  }

  // BONE FILTER (v3.18): drop every clip track whose bone does not exist
  // on the zombies that will play it, plus any 'Armature.*' root tracks
  // (the game positions zombies itself — a root track would move/scale
  // the whole zombie). Shared clips must survive on ALL FIVE shared
  // templates (prisoner / zombiegirl / parasite / skeleton / romero), so
  // a track is kept only if its node is in the intersection of their
  // bone sets — that removes the finger tracks the Prisoner's stump hand
  // lacks, and any type-specific bone. The Revenant's 5 clips are
  // filtered against HIS template only (his auto-rigged skeleton differs).
  // Track node name = everything before the last '.' (e.g. 'mixamorigHips'
  // from 'mixamorigHips.quaternion'). The Hips-Y position filtering above
  // already ran at load time; this pass only removes whole tracks.
  _filterClipBones() {
    const namesByType = {};
    for (const key of Object.keys(this.templates)) {
      const set = new Set();
      const tpl = this.templates[key];
      if (tpl) tpl.traverse((o) => { if (o.name) set.add(o.name); });
      namesByType[key] = set;
    }
    const sharedKeys = ['prisoner', 'zombiegirl', 'parasite', 'skeleton', 'romero'];
    const loadedShared = sharedKeys.filter((k) => namesByType[k] && namesByType[k].size > 0);
    // v3.22: at wave-1 time only 2 shared templates are loaded
    // (prisoner, zombiegirl) — the filter must run with 2, or the
    // Prisoner's stump-hand finger tracks would bind to root (190m
    // giant bug). It re-runs after the deferred load, when all 5 exist.
    if (loadedShared.length < 2) {
      console.warn('[Zombies] Bone filter skipped — too few shared templates loaded (' + loadedShared.length + ').');
      return;
    }
    // Intersection of all loaded shared templates' bone sets.
    let sharedNames = new Set(namesByType[loadedShared[0]]);
    for (let i = 1; i < loadedShared.length; i++) {
      const s = namesByType[loadedShared[i]];
      sharedNames = new Set([...sharedNames].filter((n) => s.has(n)));
    }
    const revenantNames = namesByType['walker'] || new Set();
    const revenantClips = new Set(['walk_revenant', 'attack_revenant', 'hit_revenant', 'death_revenant', 'crawl_revenant', 'running_revenant', 'zombie_punching_revenant', 'zombie_stand_up_revenant']);
    let dropped = 0, kept = 0;
    for (const [name, clip] of Object.entries(this.clips)) {
      const allowed = revenantClips.has(name) ? revenantNames : sharedNames;
      clip.tracks = clip.tracks.filter((t) => {
        const dot = t.name.lastIndexOf('.');
        const node = dot >= 0 ? t.name.slice(0, dot) : t.name;
        if (node.startsWith('Armature')) { dropped++; return false; }
        if (!allowed.has(node)) { dropped++; return false; }
        kept++;
        return true;
      });
    }
    console.log('[Zombies] Bone filter: kept ' + kept + ' tracks, dropped ' + dropped + ' unbound/root tracks.');
  }

  // SHADER PRE-WARM (fixes the 2-3s freeze when a wave starts): the first
  // time a new zombie type renders, three.js compiles its shaders and uploads
  // its textures to the GPU — that compile stalls the game for seconds. Wave 1
  // froze at ~5s (first zombies), wave 2 froze (parasite + Romero first
  // appear), wave 3 froze (skeleton first appears). So once everything is
  // loaded, we render one of EACH type (hidden far below the ground) and
  // force a compile + render, so every shader + texture is ready BEFORE
  // gameplay. No more freeze when a new type spawns.
  // typeKeys: which types to warm (wave-1 at match load; deferred types
  // warm one-by-one via _queueWarm during wave 1). Warmed types are
  // marked ready for spawning.
  _preWarm(typeKeys) {
    const game = this.game;
    if (!game || !game.renderer || !game.camera) return;
    const keys = (typeKeys && typeKeys.length) ? typeKeys : Object.keys(ZOMBIE_TYPES);
    const warmed = [];
    try {
      for (const key of keys) {
        const tpl = this.templates[key];
        if (!tpl) continue;
        const clone = THREE.SkeletonUtils.clone(tpl);
        clone.position.set(0, -60, 0); // far below ground, invisible
        // Play its chase clip so the skinned-mesh shader path compiles.
        const clipName = ZOMBIE_TYPES[key].chase;
        const clip = this.clips[clipName];
        if (clip) {
          const mixer = new THREE.AnimationMixer(clone);
          mixer.clipAction(clip).play();
          mixer.update(0.1);
        }
        this.scene.add(clone);
        warmed.push(clone);
      }
      game.renderer.compile(game.scene, game.camera);
      game.renderer.render(game.scene, game.camera);
    } catch (e) {
      console.warn('[Zombies] Pre-warm failed (non-fatal):', e);
    }
    for (const c of warmed) this.scene.remove(c);
    for (const key of keys) if (this.templates[key]) this._warmedTypes.add(key);
    console.log('[Zombies] Pre-warmed zombie shaders/textures: ' + keys.join(', ') + '.');
  }

  registerHitMesh(mesh) {
    this.hitMeshes.push(mesh);
  }

  getZombieMeshes() {
    // Only meshes of zombies that are still alive and not dying
    return this.hitMeshes.filter((m) => m.userData.zombie && m.userData.zombie.alive && m.userData.zombie.state !== 'dying' && m.userData.zombie.state !== 'blast'); // v3.88 udte zombie par goli nahi (girne par lagegi)
  }

  startWave(n) {
    this.wave = n;
    // v3.88 har wave me laal blast drum wapas aa jayenge
    if (this.environment && this.environment.resetExplosiveDrums) this.environment.resetExplosiveDrums();
    const comp = waveComp(n);
    this.toSpawn = [];
    for (const key of Object.keys(comp)) {
      for (let i = 0; i < comp[key]; i++) this.toSpawn.push(key);
    }
    // Shuffle so types mix
    for (let i = this.toSpawn.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = this.toSpawn[i]; this.toSpawn[i] = this.toSpawn[j]; this.toSpawn[j] = t;
    }
    // v3.87 BUG FIX (Zakariya: wave 3 aaya par boss entry scene nahi
    // hua, boss dikha hi nahi): boss shuffle me queue ke kahin peeche
    // pad jata tha aur cap 9 ke peeche atka rehta tha — cutscene tab
    // aata jab aadhi wave mar chuki hoti. Boss pehli baar wave ke
    // SABSE PEHLE spawn hoga, entry cutscene wave shuru hote hi.
    if (!this._bossIntroduced) {
      const bi = this.toSpawn.indexOf('skeleton');
      if (bi > 0) { this.toSpawn.splice(bi, 1); this.toSpawn.unshift('skeleton'); }
    }
    this._bossWaitT = 0;
    this.spawnTimer = 0;
    this.breakActive = false;
    if (this.game && this.game.notify) {
      this.game.notify(`WAVE ${n} INCOMING — ${this.toSpawn.length} HOSTILES`);
    }
    this.updateWaveHUD();
  }

  spawnOne(typeKey) {
    // v3.22: never spawn a type that isn't loaded AND warmed (a
    // deferred type still downloading/warming stays queued).
    if (!this.templates[typeKey] || !this._warmedTypes.has(typeKey) || !this._texReadyTypes.has(typeKey) || !this._clipsReady(typeKey)) return; // v3.53 texture + v3.60 clip gate (no T-pose)
    // v3.74 GATE ENTRY: zombie toote hue gate ke bahar andheri gali se
    // chal ke andar aata hai — pop-in khatm. Player ke paas wale gate
    // se nahi aata (paas pop jaisa lagega), gate beacon blink karta hai.
    const gates = (this.environment && this.environment.gates) || null;
    if (!gates || !gates.length) return;
    const px = this.player.position.x, pz = this.player.position.z;
    let cands = gates.map((g, i) => ({ g, i, d: Math.hypot(g.x - px, g.z - pz) })).filter(c => c.d > 13);
    if (!cands.length) cands = gates.map((g, i) => ({ g, i, d: Math.hypot(g.x - px, g.z - pz) }))
      .sort((a, b) => b.d - a.d).slice(0, 1);
    let pick = cands[Math.floor(Math.random() * cands.length)];
    // v3.81 STEP 3: boss pehli baar sabse door wale gate se aayega taaki
    // cutscene me deewaar todta saaf dikhe aur player se doori rahe.
    const isBossIntro = typeKey === 'skeleton' && !this._bossIntroduced;
    if (isBossIntro) {
      pick = gates.map((g, i) => ({ g, i, d: Math.hypot(g.x - px, g.z - pz) }))
        .sort((a, b) => b.d - a.d)[0];
    }
    const g = pick.g;
    // v3.76 patla gap: zombie gufa ke beech se seedha nikalta hai,
    // lateral offset chhota taaki toote kinaron se takraye nahi
    const lat = (Math.random() - 0.5) * 0.7;
    const perpX = g.iz, perpZ = g.ix;
    // v3.86: gate ke bilkul paas se spawn (1.7m bahar, andheri gufa
    // ke andar hi) — zombie nikalta turant dikhta hai, chal ki speed
    // wahi hai. Pehle 4.6m andar se aata tha, ladai der se shuru hoti thi.
    const x = g.x - g.ix * 1.7 + perpX * lat;
    const z = g.z - g.iz * 1.7 + perpZ * lat;
    const zombie = new Zombie(this, typeKey, x, z, this.wave);
    zombie.entryTarget = { x: g.x + g.ix * 3.4 + perpX * lat * 0.5, z: g.z + g.iz * 3.4 + perpZ * lat * 0.5 };
    zombie.scene.rotation.y = Math.atan2(g.ix, g.iz);
    this.zombies.push(zombie);
    if (this.environment.warnGate) this.environment.warnGate(pick.i);
    // v3.79 STEP 2: parasite pehli baar gate se daudta aaye to naam
    // banner + khatarnak attack awaaz. Khel/camera nahi rukta. Ladki,
    // crawler aur aam zombies ka koi banner nahi. Restart par flag
    // game.restartMatch reset karta hai, isliye har match me ek baar.
    // v3.81 STEP 3: boss pehli baar — 3-5s in-engine cutscene (camera
    // boss par, deewaar tod ke bada gap, naam banner, skip button).
    // Baad wale boss aam gate entry se aayenge, cutscene dobara nahi.
    if (isBossIntro) {
      this._bossIntroduced = true;
      if (this.game && this.game.startBossCutscene) {
        this.game.startBossCutscene(zombie, g, pick.i);
      }
    }
    if (typeKey === 'parasite' && !this._parasiteIntroduced) {
      this._parasiteIntroduced = true;
      if (this.game && this.game.showThreatBanner) {
        this.game.showThreatBanner('SPRINTER', 'EXTREME SPEED — KEEP YOUR DISTANCE') // v3.80 asal plan naam;
      }
      if (window.soundEngine && window.soundEngine.playParasiteWarning) {
        window.soundEngine.playParasiteWarning();
      } else if (window.soundEngine && window.soundEngine.playZombieAttack) {
        window.soundEngine.playZombieAttack('parasite');
      }
    }
  }

  spawnMarker(x, z) {
    const m = new THREE.Mesh(this._markerGeo, this._markerMat.clone());
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.06, z);
    this.scene.add(m);
    this.markers.push({ mesh: m, t: 0.9 });
  }

  onZombieKilled(zombie) {
    this.kills++;
    // Drop an XP vial at the corpse
    const vial = new THREE.Mesh(this._xpGeo, this._xpMat);
    vial.position.set(zombie.scene.position.x, 0.5, zombie.scene.position.z);
    this.scene.add(vial);
    this.xpVials.push({ mesh: vial, value: zombie.cfg.xp, bob: Math.random() * Math.PI * 2 });
    this.updateWaveHUD();
  }

  // v3.88 laal drum blast: dayre ke andar ke zombie udenge/jalenge
  applyExplosion(cx, cz) {
    let hit = 0;
    for (const z of [...this.zombies]) if (z.applyExplosion && z.applyExplosion(cx, cz)) hit++;
    return hit;
  }

  damagePlayer(dmg) {
    if (this.gameOver) return;
    const p = this.player;
    p.hp = Math.max(0, p.hp - dmg);
    if (p.updateHUD) p.updateHUD();
    // Feedback: red vignette + Leon hit reaction so the player can SEE
    // and FEEL that a real hit landed (not just proximity drain).
    if (window.showDamageVignette) window.showDamageVignette();
    if (p && p.playHitReaction && !p.isDying) p.playHitReaction();
    if (p.hp > 0 && window.soundEngine && window.soundEngine.playHurt) window.soundEngine.playHurt(); // v3.67 killing blow par hurt nahi, death voice chalegi
    // PLAYER DEATH (v3.18): do NOT show the game-over popup the same frame
    // HP hits 0. Flag the player as dying — his update plays the full
    // 'dyingKneel' animation first, and only then calls onPlayerDeath()
    // (which pauses the game and shows the overlay). The popup must wait
    // for the animation.
    if (p.hp <= 0 && !p.isDying) {
      p.isDying = true;
      if (window.soundEngine && window.soundEngine.playPlayerDeath) window.soundEngine.playPlayerDeath(); // v3.67 ek baar
    }
  }

  updateWaveHUD() {
    // v3.87 BUG FIX (Zakariya: wave 1 khatm par 1 LEFT, wave 2 par
    // 2 LEFT dikhta raha): marte hue (dying) zombie ka alive flag
    // death animation khatm hone tak true rehta hai, isliye aakhri
    // kill par LEFT 1 (do ek saath mare to 2) atka dikhta tha.
    // Dying zombie mara hua hai — LEFT me nahi ginega.
    const left = this.zombies.filter((z) => z.alive && z.state !== 'dying' && !z._blastLethal).length + this.toSpawn.length; // v3.90 udti laash LEFT me nahi
    const wave = Math.max(1, this.wave);
    // Icon-chip HUD (v3.8): separate number spans; fall back to the legacy
    // single text if the chips are missing.
    const setNum = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setNum('stat-wave', wave);
    setNum('stat-left', left);
    setNum('stat-kills', this.kills);
    setNum('stat-level', this.level);
    const el = document.getElementById('wave-info');
    if (el && !document.getElementById('stat-wave')) {
      el.textContent = `WAVE ${wave} · ${left} LEFT · KILLS ${this.kills} · LV ${this.level}`;
    }
  }

  update(dt) {
    if (this.gameOver) return;

    // v3.22 — DEFERRED WARM-UP: warm one queued type at a time, spread
    // across frames during wave 1, so the shader compile never hitches
    // a single frame. The clone renders hidden (y=-60) through the
    // normal render loop, then is removed and the type marked ready.
    this._warmTick = (this._warmTick || 0) + dt;
    // v3.62: warm-up (clone + shader compile) bhi match ke beech nahi —
    // sirf parse-window (menu/loading/pause/wave-break) me.
    if (this._warmQueue.length > 0 && this._warmTick >= 0.75 &&
        (!window.__parseWindowOpen || window.__parseWindowOpen())) {
      this._warmTick = 0;
      const key = this._warmQueue.shift();
      const tpl = this.templates[key];
      if (tpl) {
        const clone = THREE.SkeletonUtils.clone(tpl);
        clone.position.set(0, -60, 0);
        const clip = this.clips[ZOMBIE_TYPES[key].chase];
        if (clip) {
          const mixer = new THREE.AnimationMixer(clone);
          mixer.clipAction(clip).play();
          mixer.update(0.1);
        }
        this.scene.add(clone);
        this._warmPending.push({ key, clone, t: 0.6 });
      } else {
        // Template missing (failed load) — mark ready so the spawn
        // queue drains instead of stalling on this type.
        this._warmedTypes.add(key);
      }
    }
    for (let i = this._warmPending.length - 1; i >= 0; i--) {
      const w = this._warmPending[i];
      w.t -= dt;
      if (w.t <= 0) {
        this.scene.remove(w.clone);
        this._warmedTypes.add(w.key);
        this._warmPending.splice(i, 1);
      }
    }

    // Spawn queue — only spawn types that are fully loaded AND warmed.
    // A deferred type whose files are still downloading/warming stays
    // queued; the next READY type spawns instead, so one slow download
    // never blocks the wave.
    // v3.86: lagatar gate se aayen (0.55s gap), par ek saath cap 9
    // zinda zombie — phone smooth rahe. Cap full ho to queue rukti
    // hai, jaise marte jayenge naye nikalte jayenge.
    const aliveNow = this.zombies.reduce((a, z) => a + ((z.alive && z.state !== 'dying' && !z._blastLethal) ? 1 : 0), 0);
    if (this.loaded && this.toSpawn.length > 0 && aliveNow < 9) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        // v3.87: boss entry pending ho to sirf boss spawn hoga, baaki
        // queue uske peeche rukegi — warna ready type boss se pehle
        // nikal jate aur cutscene wave ke beech me aata. Boss type
        // ready na ho to 15s tak intezaar (load fail ho to wave atke
        // nahi, phir aam spawn chal padega aur boss ready hote hi aayega).
        const bossPending = !this._bossIntroduced && this.toSpawn.includes('skeleton');
        let idx = -1;
        if (bossPending && (this._bossWaitT || 0) < 15) {
          this._bossWaitT = (this._bossWaitT || 0) + dt;
          const bi = this.toSpawn.indexOf('skeleton');
          if (this._typeReady('skeleton')) idx = bi;
        } else {
          idx = this.toSpawn.findIndex((k) => this._typeReady(k));
        }
        if (idx >= 0) {
          this.spawnTimer = 0.55;
          this.spawnOne(this.toSpawn.splice(idx, 1)[0]);
          this.updateWaveHUD();
        }
        // else: no ready type yet — retry next frame (timer stays <= 0)
      }
    }

    // Wave flow: break -> next wave when the field is clear
    if (this.loaded && this.toSpawn.length === 0 && this.zombies.length === 0) {
      if (!this.breakActive) {
        this.breakActive = true;
        this.breakTimer = 5.0;
        if (this.game && this.game.notify) {
          this.game.notify(`WAVE ${this.wave} CLEARED — NEXT WAVE IN 5s`);
        }
        this.updateWaveHUD(); // v3.87: break me LEFT 0 dikhe, atka number nahi
      }
    }
    if (this.breakActive && this.loaded) {
      this.breakTimer -= dt;
      // v3.62: wave-break hi parse window hai — agar downloaded files
      // ka parse/warm backlog bacha hai to break thoda hold karo
      // (max ~25s), taaki agli wave ke type ready hokar aayein aur
      // parse match ke beech kabhi na ho.
      const parseBacklog = (window.__parseStats && window.__parseStats.queued) || 0;
      if (this.wave >= 1 && this.breakTimer <= 0.2 &&
          (parseBacklog > 0 || this._warmQueue.length > 0 || this._warmPending.length > 0)) {
        this._breakHoldT = (this._breakHoldT || 0) + dt;
        if (this._breakHoldT < 25) this.breakTimer = 0.2;
      } else {
        this._breakHoldT = 0;
      }
      if (this.breakTimer <= 0) {
        this.startWave(this.wave + 1);
      }
    }

    // Update zombies
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i];
      const keep = z.update(dt, this.player, this.zombies, this.environment);
      if (!keep) {
        if (window.soundEngine && window.soundEngine.stopZombieVoice) {
          window.soundEngine.stopZombieVoice(z);
        }
        // Remove its meshes from the raycast list
        this.hitMeshes = this.hitMeshes.filter((m) => m.userData.zombie !== z);
        this.zombies.splice(i, 1);
        this.updateWaveHUD(); // v3.87: corpse hatne par bhi LEFT fresh
      }
    }

    // v3.43 — PER-ZOMBIE GROANS: every zombie groans with its own
    // voice, volume by ITS OWN distance (near = loud, far = faint,
    // boss audible from farther ~38m vs common/girl ~20m). All nearby
    // zombies are heard at once; audio engine caps to loudest 8.
    // Dead/dying zombies are excluded (death voice once, then silent).
    this._groanSyncT = (this._groanSyncT === undefined ? 0 : this._groanSyncT) - dt;
    if (this._groanSyncT <= 0) {
      this._groanSyncT = 0.12;
      if (window.soundEngine && window.soundEngine.syncZombieGroans) {
        const entries = [];
        for (const z of this.zombies) {
          if (!z.alive || z.state === 'dying' || z.state === 'blast') continue; // v3.88 udta zombie groan nahi
          const d = z.scene.position.distanceTo(this.player.position);
          const range = z.typeKey === 'skeleton' ? 36 : 18;
          const vol = Math.max(0, Math.min(1, 1 - (d - 2) / range));
          if (vol > 0.02) entries.push({ zombie: z, typeKey: z.typeKey, volume: vol });
        }
        window.soundEngine.syncZombieGroans(entries);
      }
      // v3.46 — adaptive music: battle ONLY on real combat (v3.45
      // thresholds), boss theme ONLY while boss alive. Wave clear /
      // no zombies alive => battle+boss stop IMMEDIATELY (forced fast
      // crossfade to tension, no 9s calm / 10s hold through the 5s
      // intermission). Boss death => boss theme ends at once.
      if (window.soundEngine && window.soundEngine.setMusicState) {
        let bossAlive = false, near8 = 0, near45 = 0, near12 = 0, near14 = 0, attacking = false, aliveCount = 0;
        for (const z of this.zombies) {
          if (!z.alive || z.state === 'dying') continue;
          aliveCount++;
          if (z.typeKey === 'skeleton') bossAlive = true;
          if (z.state === 'attack') attacking = true;
          const d = z.scene.position.distanceTo(this.player.position);
          if (d < 8) near8++;
          if (d < 4.5) near45++;
          if (d < 12) near12++;
          if (d < 14) near14++;
        }
        const se = window.soundEngine;
        const nowS = performance.now() / 1000;
        const shots = (se._gunShots || []).filter(t => nowS - t < 2).length; // v3.48: >=3 shots/2s
        // Gunfire alone never starts battle with an empty field
        // (shooting air during intermission stays tension).
        // v3.48 battle entry lowered (was >=4@10m / 6 shots/3s — only started on attack):
        const combat = aliveCount > 0 && (near8 >= 2 || near45 >= 1 || attacking || (shots >= 3 && near14 > 0));
        if (this._musicMode === undefined) { this._musicMode = 'tension'; this._calmT = 0; }
        let force = false;
        if (aliveCount === 0) {
          // Wave cleared / intermission / all dead: action + boss OFF now.
          if (this._musicMode !== 'tension') force = true;
          this._musicMode = 'tension'; this._calmT = 0;
        } else if (bossAlive) { this._musicMode = 'boss'; this._calmT = 0; }
        else if (this._musicMode === 'boss') {
          // Boss dead (others may remain): boss theme stops immediately.
          this._musicMode = combat ? 'battle' : 'tension'; this._calmT = 0; force = true;
        } else if (combat) { this._musicMode = 'battle'; this._calmT = 0; }
        else if (this._musicMode === 'battle') {
          if (near12 === 0) this._calmT += 0.12; else this._calmT = 0;
          if (this._calmT >= 9) { this._musicMode = 'tension'; this._calmT = 0; }
        }
        se.setMusicState(this._musicMode, force);
      }
    }

    // Spawn markers (expand + fade)
    for (let i = this.markers.length - 1; i >= 0; i--) {
      const mk = this.markers[i];
      mk.t -= dt;
      const k = 1 + (0.9 - mk.t) * 2.5;
      mk.mesh.scale.set(k, k, k);
      mk.mesh.material.opacity = Math.max(0, mk.t / 0.9) * 0.9;
      if (mk.t <= 0) {
        this.scene.remove(mk.mesh);
        mk.mesh.material.dispose();
        this.markers.splice(i, 1);
      }
    }

    // XP vials: bob, magnet to the player, collect
    const pp = this.player.position;
    for (let i = this.xpVials.length - 1; i >= 0; i--) {
      const v = this.xpVials[i];
      v.bob += dt * 3;
      v.mesh.position.y = 0.5 + Math.sin(v.bob) * 0.12;
      const dx = pp.x - v.mesh.position.x;
      const dz = pp.z - v.mesh.position.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < 3.5) {
        const pull = 7 * dt;
        v.mesh.position.x += (dx / d) * pull;
        v.mesh.position.z += (dz / d) * pull;
      }
      if (d < 0.8) {
        this.totalXP += v.value;
        this.level = Math.floor(this.totalXP / 100) + 1;
        this.scene.remove(v.mesh);
        this.xpVials.splice(i, 1);
        this.updateWaveHUD();
      }
    }
  }
}
