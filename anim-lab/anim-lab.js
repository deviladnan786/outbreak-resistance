/* Animation Lab — OUTBREAK: RESISTANCE v3.41
 * Standalone clip inspector: Leon + the game's M4A1, same loader / gun /
 * solver as the game (player.js v3.41). NO game files are touched.
 * Paths are relative to anim-lab/ so the page works from the repo root on
 * GitHub Pages / Netlify / Vercel. No build step.
 *
 * Game-parity notes (from src/player.js):
 * - Leon: assets/leon_welded.glb, scale 0.01, position y = 0.95 (the GLB
 *   skeleton origin sits at the hips, so the 0.95 m lift puts the feet on
 *   the ground). Textures are the game's WebP files, loaded exactly like
 *   loadLeonTex: diffuse sRGB + colour->white on arrival, normal /
 *   roughness / metallic as-is. The "flip" lives IN the texture files
 *   (they were authored from vertically-flipped sources); the game sets
 *   no flipY, and neither does this page.
 * - Rifle: createDetailedM4A1(false) copied verbatim (adapted to plain
 *   functions), scale 63.6, parented to the right-hand socket at
 *   (0.5, 6.0, 0.5) on mixamorigRightHand.
 * - Clips: FBXLoader, bone filter (LEON_BONES), Hips Y kept rebased
 *   (Y' = bindY + (Y - 95.926)) for runFwd / sprintFwd / runOld16f, all
 *   other .position tracks stripped — same as loadMixamoFBXAnimations.
 * - Per frame, after mixer.update(): spine sway damped x0.35, run head
 *   damp +28 deg yaw / -7 deg pitch lift (runFwd only, 5/s ramp), left-hand IK onto the front-grip
 *   marker (aiming / sprinting / firing / plain-W walk, 0.90 sprint reach cap,
 *   5/s weight ramp), then the gun socket quaternion from the hand-line
 *   solver (sprint: yaw-only branch) — same as updateSurvivorKinematics
 *   + _applyLeftHandIK + _computeGunTargetQuat.
 * - Lab state mapping (the lab has no keyboard/mouse, so the game's input
 *   states are derived from the clip): sprintFwd = sprinting, idleAiming
 *   = aiming idle, walkFwd / walkAiming = aiming + moving (ADS walk),
 *   walkFiring = firing + moving (selecting it auto-arms the Firing
 *   checkbox; leaving it disarms again — uncheck after selecting to see
 *   the raw clip), runFwd = plain-W walk (IK onto the marker at z 0.30,
 *   v3.41); everything else = plain locomotion (no IK); the Firing
 *   checkbox stands in for mouseLeftHeld. The other plain walk/run clips
 *   therefore get IK weight 0, like the game. The +28 deg yaw / -7 deg pitch head damp
 *   stays runFwd only — the new walk clips show their TRUE pose.
 */
'use strict';

/* --- Clip list: data-driven. Add one line to add a clip. --------------- */
var CLIPS = [
  /* v3.39: runFwd IS the game's W — the 31f walk forward.fbx (measured
   * natural 2.06 m/s, Blender palm retarget, -0.082 m Hips-Y shift).
   * The old 23f retargeted run stays as its own entry below. */
  { key: 'runFwd',      label: 'Walk — W (walk forward 31f, v3.41)', file: '../assets/Rifle 8-Way Locomotion Pack/walk forward.fbx', hipsY: true, filter: true },
  { key: 'runOld23f',   label: 'Run — old 23f retargeted (v3.38)',        file: '../assets/Rifle Run Aimed/run rifle aimed retargeted.fbx', hipsY: true,  filter: true },
  { key: 'runOld16f',   label: 'Run — old 16f (v3.37)',             file: '../assets/Rifle Run/run forward.fbx',                    hipsY: true,  filter: true },
  { key: 'sprintFwd',   label: 'Sprint — 21f Rifle Down',           file: '../assets/Rifle Run Down/run rifle down.fbx',            hipsY: true,  filter: true },
  { key: 'walkFwd',     label: 'Walk — ADS (8-way pack)',           file: '../assets/Rifle 8-Way Locomotion Pack/walk forward.fbx',  hipsY: false, filter: false },
  { key: 'idleAiming',  label: 'Idle Aiming',                       file: '../assets/Rifle 8-Way Locomotion Pack/idle aiming.fbx',  hipsY: false, filter: true }, /* v3.39 Stage 2: 68-track bake — filter on, same pattern as runFwd/sprintFwd; arm tracks (palm retarget) kept */
  { key: 'runFwdLeft',  label: 'Run Fwd-Left (16f)',                file: '../assets/Rifle Run/run forward left.fbx',               hipsY: false, filter: true },
  { key: 'runBwdRight', label: 'Run Bwd-Right (16f)',               file: '../assets/Rifle Run/run backward right.fbx',             hipsY: false, filter: true },
  /* Rifle Walk pack (extracted 2026-11-29, Hips Y kept rebased, measured
   * two-handed in Blender) — own action names, NOT runFwd, so the +28 deg
   * yaw / -7 deg pitch head damp does NOT apply and each shows its true pose. */
  { key: 'walkAiming',  label: 'Walk Aiming — Walking While Aiming Rifle (42f)', file: '../assets/Rifle Walk/walk aiming.fbx', hipsY: true, filter: true },
  { key: 'walkDown',    label: 'Walk Down — Walking With Rifle Down (40f)',      file: '../assets/Rifle Walk/walk down.fbx',   hipsY: true, filter: true },
  { key: 'walkWaist',   label: 'Walk Waist — Walking With Rifle At Waist Level (34f)', file: '../assets/Rifle Walk/walk waist.fbx', hipsY: true, filter: true },
  { key: 'walkQuick',   label: 'Walk Quick — Quickly Walk Forward With Rifle (44f)', file: '../assets/Rifle Walk/walk quick.fbx', hipsY: true, filter: true },
  { key: 'walkFiring',  label: 'Walk Firing — Repeatedly Firing While Walking (31f)', file: '../assets/Rifle Walk/walk firing.fbx', hipsY: true, filter: true }
];
var DEFAULT_CLIP = 'runFwd';

/* Leon's skeleton (28 joints, from leon_welded.glb) — copied from player.js */
var LEON_BONES = new Set([
  'mixamorigHead', 'mixamorigHips', 'mixamorigLeftArm', 'mixamorigLeftFoot',
  'mixamorigLeftForeArm', 'mixamorigLeftHand', 'mixamorigLeftHandIndex1',
  'mixamorigLeftHandIndex2', 'mixamorigLeftHandIndex3', 'mixamorigLeftLeg',
  'mixamorigLeftShoulder', 'mixamorigLeftToeBase', 'mixamorigLeftUpLeg',
  'mixamorigNeck', 'mixamorigRightArm', 'mixamorigRightFoot',
  'mixamorigRightForeArm', 'mixamorigRightHand', 'mixamorigRightHandIndex1',
  'mixamorigRightHandIndex2', 'mixamorigRightHandIndex3', 'mixamorigRightLeg',
  'mixamorigRightShoulder', 'mixamorigRightToeBase', 'mixamorigRightUpLeg',
  'mixamorigSpine', 'mixamorigSpine1', 'mixamorigSpine2'
]);
/* v3.39 (player.js:99-100): +28 deg yaw damp, -7 deg pitch lift, runFwd
 * only. SIGN WARNINGS — DO NOT "FIX" EITHER: the pitch lift MUST stay
 * NEGATIVE (local -X = world lift; +X pushes the face DOWN, v3.37 proved
 * +14 deg drove the world pitch to -37.4 deg) and the yaw damp MUST stay
 * POSITIVE (local +Y = world +yaw 1:1). */
var RUN_HEAD_YAW_DAMP = THREE.MathUtils.degToRad(28);
var RUN_HEAD_PITCH_LIFT = THREE.MathUtils.degToRad(-7);
var HIPS_REST_Y = 95.926; /* Leonard's Hips rest height, cm — measured at extraction */

/* --- loadWithTimeout: copied verbatim from src/zombies.js (v3.35) ------ */
var _loadBustSeq = 0;
var _loadFailedUrls = new Set();
function loadWithTimeout(loader, url, onLoad, onError, opts) {
  var timeoutMs = (opts && opts.timeoutMs) || 15000;
  var maxAttempts = (opts && opts.retries != null) ? opts.retries + 1 : 3;
  var attempt = 0;
  var failedBefore = _loadFailedUrls.has(url);
  var bustId = ++_loadBustSeq;
  var failAttempt = function (err) {
    if (attempt < maxAttempts) {
      var delay = 2000 * attempt;
      console.warn('[Load] ' + url + ' failed (attempt ' + attempt + '/' + maxAttempts + '), retrying in ' + (delay / 1000) + 's');
      setTimeout(tryOnce, delay);
    } else {
      console.warn('[Load] ' + url + ' failed after ' + maxAttempts + ' attempts — giving up');
      _loadFailedUrls.add(url);
      onError(err);
    }
  };
  var tryOnce = function () {
    attempt++;
    var settled = false;
    var needBust = attempt > 1 || failedBefore;
    var fetchUrl = needBust
      ? url + (url.indexOf('?') === -1 ? '?' : '&') + 'r=' + bustId + '_' + attempt
      : url;
    var timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      console.warn('[Load] TIMEOUT ' + url + ' (attempt ' + attempt + '/' + maxAttempts + ': no response in ' + (timeoutMs / 1000) + 's)');
      failAttempt(new Error('load timeout after ' + timeoutMs + 'ms: ' + url));
    }, timeoutMs);
    loader.load(fetchUrl,
      function (res) { if (settled) return; settled = true; clearTimeout(timer); onLoad(res); },
      undefined,
      function (err) { if (settled) return; settled = true; clearTimeout(timer); failAttempt(err); }
    );
  };
  tryOnce();
}

/* --- Lab state ---------------------------------------------------------- */
var lab = {
  ready: false, leonLoaded: false, leonFailed: false,
  currentClip: null, activeAction: null, actions: {},
  clipsLoaded: 0, clipsFailed: [],
  playing: false, speed: 1,
  gunClipAge: 0, gunHandBlend: 0, gunYawBlend: 0, gunYawQuat: null,
  gunHandPitchSm: null, gunHandPitchTau: 0.10, gunHandPitchRaw: null, /* v3.40: hand-line pitch low-pass state, mirrors player.js */
  runHeadLiftW: 0, hipsBind: undefined,
  lhIkWeight: 0, lhPinActive: false, ikEnabled: true, firing: false,
  cam: { az: 0, el: 0.12, dist: 2.8, target: new THREE.Vector3(0, 1.35, 0) },
  bones: {}, tpRifle: null, lhGripMarker: null, handSocket: null,
  model: null, mixer: null, root: null
};
var statusEl = document.getElementById('status');
var readoutEl = document.getElementById('readout');
function setStatus(msg, isErr) {
  statusEl.textContent = msg;
  statusEl.className = isErr ? 'err' : '';
  console.log('[Lab] ' + msg);
}

/* --- Scene: bright neutral lab, not the game's night look --------------- */
var canvas = document.getElementById('lab-canvas');
var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
var scene = new THREE.Scene();
scene.background = new THREE.Color(0xdfe6ea);
var camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a97a3, 0.95));
var sun = new THREE.DirectionalLight(0xffffff, 0.85);
sun.position.set(3, 6, 4);
scene.add(sun);
var fill = new THREE.DirectionalLight(0xdfe8ff, 0.35);
fill.position.set(-4, 2, -3);
scene.add(fill);
var ground = new THREE.Mesh(
  new THREE.PlaneGeometry(30, 30),
  new THREE.MeshStandardMaterial({ color: 0xc7d0d6, roughness: 0.95, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);
var grid = new THREE.GridHelper(10, 20, 0x5b6d78, 0x9fb0ba);
grid.position.y = 0.001;
scene.add(grid);

lab.root = new THREE.Group();
lab.root.name = 'LabRoot'; /* facing = +Z, like the game's mesh quaternion */
scene.add(lab.root);

function resize() {
  var w = canvas.clientWidth || window.innerWidth;
  var h = canvas.clientHeight || window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

/* --- Leon: same loading code/paths as player.js loadSurvivorCharacter -- */
var leonMaterial = new THREE.MeshStandardMaterial({ color: 0x6e4a2e, roughness: 0.75, metalness: 0.15 });
leonMaterial.skinning = true;
var texLoader = new THREE.TextureLoader();
var LEON_TEX = [
  { key: 'diffuse', url: '../assets/leon_diffuse.webp', assign: function (tex) {
      tex.encoding = THREE.sRGBEncoding;
      leonMaterial.map = tex;
      leonMaterial.color.set(0xffffff);
  } },
  { key: 'normal', url: '../assets/leon_normal.webp', assign: function (tex) { leonMaterial.normalMap = tex; } },
  { key: 'roughness', url: '../assets/leon_roughness.webp', assign: function (tex) { leonMaterial.roughnessMap = tex; } },
  { key: 'metallic', url: '../assets/leon_metallic.webp', assign: function (tex) { leonMaterial.metalnessMap = tex; } }
];
var texLoaded = {};
LEON_TEX.forEach(function (spec) {
  loadWithTimeout(texLoader, spec.url, function (tex) {
    spec.assign(tex);
    leonMaterial.needsUpdate = true;
    texLoaded[spec.key] = true;
  }, function (err) {
    console.warn('[Lab] Texture failed: ' + spec.url, err);
  }, { timeoutMs: 15000, retries: 2 });
});

function setupLeon(character) {
  if (lab.leonLoaded) return;
  character.name = 'LeonSKennedy';
  character.scale.set(0.01, 0.01, 0.01);
  character.position.set(0, 0.95, 0);
  character.rotation.set(0, 0, 0);
  character.traverse(function (child) {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
      child.material = leonMaterial;
    }
  });
  var B = lab.bones;
  var byName = function (n) { return character.getObjectByName(n); };
  B.rightHand = byName('mixamorigRightHand');
  B.rightArm = byName('mixamorigRightArm');
  B.rightForeArm = byName('mixamorigRightForeArm');
  B.leftHand = byName('mixamorigLeftHand');
  B.leftArm = byName('mixamorigLeftArm');
  B.leftForeArm = byName('mixamorigLeftForeArm');
  B.leftShoulder = byName('mixamorigLeftShoulder');
  B.rightShoulder = byName('mixamorigRightShoulder');
  B.spine = byName('mixamorigSpine');
  B.spine1 = byName('mixamorigSpine1');
  B.spine2 = byName('mixamorigSpine2');
  B.neck = byName('mixamorigNeck');
  B.head = byName('mixamorigHead');
  B.hips = byName('mixamorigHips');
  B.leftUpLeg = byName('mixamorigLeftUpLeg');
  B.rightUpLeg = byName('mixamorigRightUpLeg');
  B.leftLeg = byName('mixamorigLeftLeg');
  B.rightLeg = byName('mixamorigRightLeg');
  B.leftFoot = byName('mixamorigLeftFoot');
  B.rightFoot = byName('mixamorigRightFoot');
  B.leftToe = byName('mixamorigLeftToeBase');
  B.rightToe = byName('mixamorigRightToeBase');
  /* Cargo-pants scale, copied from the game */
  if (B.leftUpLeg) B.leftUpLeg.scale.set(1.15, 1.0, 1.18);
  if (B.rightUpLeg) B.rightUpLeg.scale.set(1.15, 1.0, 1.18);
  if (B.leftLeg) B.leftLeg.scale.set(1.12, 1.0, 1.15);
  if (B.rightLeg) B.rightLeg.scale.set(1.12, 1.0, 1.15);
  /* Hand socket on the right hand, true palm centre — copied from the game */
  if (B.rightHand) {
    lab.handSocket = new THREE.Group();
    lab.handSocket.name = 'SurvivorHandSocket';
    lab.handSocket.position.set(0.5, 6.0, 0.5);
    B.rightHand.add(lab.handSocket);
  }
  lab.model = character;
  lab.mixer = new THREE.AnimationMixer(character);
  lab.root.add(character);
  lab.leonLoaded = true;
  attachRifle();
  loadClips();
  setStatus('Leon loaded — loading clips…');
}

setStatus('Loading Leon…');
loadWithTimeout(new THREE.GLTFLoader(), '../assets/leon_welded.glb',
  function (gltf) { setupLeon(gltf.scene); },
  function (err) {
    lab.leonFailed = true;
    setStatus('Leon failed to load — check connection, then reload the page.', true);
    console.error('[Lab] GLB failed', err);
  },
  { timeoutMs: 15000, retries: 2 });

/* --- M4A1: createDetailedM4A1(false) copied from src/player.js ---------
 * Adapted only to plain functions (no `this`); the third-person branch is
 * the one the game uses. Muzzle flash mesh + fire texture included.
 * Gun-local geometry: stock z=-0.35 to muzzle z=0.97, 1.32 units long;
 * scale 63.6 in the x0.01 survivor hierarchy renders a true 0.84 m M4. */
function createProceduralFireTexture() {
  var canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  var ctx = canvas.getContext('2d');
  var grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0.0, 'rgba(255, 255, 240, 1.0)');
  grad.addColorStop(0.2, 'rgba(255, 210, 60, 0.95)');
  grad.addColorStop(0.5, 'rgba(255, 100, 10, 0.70)');
  grad.addColorStop(0.8, 'rgba(200, 30, 0, 0.25)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(64, 64, 64, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 250, 200, 0.85)';
  ctx.beginPath();
  ctx.moveTo(64, 6);
  ctx.lineTo(68, 60);
  ctx.lineTo(122, 64);
  ctx.lineTo(68, 68);
  ctx.lineTo(64, 122);
  ctx.lineTo(60, 68);
  ctx.lineTo(6, 64);
  ctx.lineTo(60, 60);
  ctx.closePath();
  ctx.fill();
  return new THREE.CanvasTexture(canvas);
}
function createMuzzleFlashMesh() {
  var flashGroup = new THREE.Group();
  var fireTex = createProceduralFireTexture();
  var spriteMat = new THREE.SpriteMaterial({ map: fireTex, color: 0xffcc44, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
  var sprite = new THREE.Sprite(spriteMat);
  sprite.scale.set(0.7, 0.7, 0.7);
  flashGroup.add(sprite);
  var planeMat = new THREE.MeshBasicMaterial({ map: fireTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  var p1 = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 0.65), planeMat);
  var p2 = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 0.65), planeMat);
  p2.rotation.y = Math.PI / 2;
  flashGroup.add(p1, p2);
  return flashGroup;
}
function createDetailedM4A1() {
  var gunGroup = new THREE.Group();
  var rifleOffsetGroup = new THREE.Group();
  rifleOffsetGroup.position.set(0, 0.125, 0.09);
  gunGroup.add(rifleOffsetGroup);
  var rifleDark = new THREE.MeshStandardMaterial({ color: 0x242830, roughness: 0.52, metalness: 0.58 });
  var rifleTan = new THREE.MeshStandardMaterial({ color: 0x8c785b, roughness: 0.70, metalness: 0.15 });
  var steelMetal = new THREE.MeshStandardMaterial({ color: 0x667080, roughness: 0.35, metalness: 0.85 });
  var opticGlass = new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.55 });
  var reticleRed = new THREE.MeshBasicMaterial({ color: 0xff1133 });
  /* 1. Upper Receiver & Picatinny Rail */
  var upperRec = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.085, 0.38), rifleDark);
  upperRec.position.set(0, 0.02, 0);
  upperRec.castShadow = true;
  var topRail = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.018, 0.38), rifleDark);
  topRail.position.set(0, 0.068, 0);
  var brassDeflector = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.035, 0.045), rifleDark);
  brassDeflector.position.set(0.042, 0.025, 0.02);
  var forwardAssist = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.009, 0.040, 6), steelMetal);
  forwardAssist.position.set(0.040, 0.030, -0.06);
  forwardAssist.rotation.set(0, 0, -Math.PI / 4);
  var boltCarrier = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.026, 0.08), steelMetal);
  boltCarrier.position.set(0.035, 0.022, 0.04);
  var chargingHandle = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.015, 0.024), steelMetal);
  chargingHandle.position.set(0, 0.055, -0.19);
  rifleOffsetGroup.add(upperRec, topRail, brassDeflector, forwardAssist, boltCarrier, chargingHandle);
  /* 2. Lower Receiver, Trigger & Ergonomic Pistol Grip */
  var lowerRec = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.080, 0.28), rifleDark);
  lowerRec.position.set(0, -0.045, 0.02);
  lowerRec.castShadow = true;
  var magwell = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.085, 0.11), rifleDark);
  magwell.position.set(0, -0.080, 0.10);
  var triggerGuard = new THREE.Mesh(new THREE.BoxGeometry(0.030, 0.032, 0.080), steelMetal);
  triggerGuard.position.set(0, -0.092, -0.02);
  var trigger = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.028, 0.012), steelMetal);
  trigger.position.set(0, -0.082, -0.01);
  trigger.rotation.x = -0.18;
  var grip = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.155, 0.075), rifleTan);
  grip.position.set(0, -0.125, -0.09);
  grip.rotation.x = -0.38;
  grip.castShadow = true;
  rifleOffsetGroup.add(lowerRec, magwell, triggerGuard, trigger, grip);
  /* 3. Curved 30-Round PMAG Magazine */
  var magGroup = new THREE.Group();
  magGroup.position.set(0, -0.17, 0.09);
  magGroup.rotation.x = -0.26;
  var magBody = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.22, 0.095), rifleDark);
  magBody.castShadow = true;
  magGroup.add(magBody);
  for (var r = -1.5; r <= 1.5; r++) {
    var magRib = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.012, 0.098), rifleTan);
    magRib.position.set(0, r * 0.045, 0);
    magGroup.add(magRib);
  }
  var floorplate = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.020, 0.105), rifleTan);
  floorplate.position.set(0, -0.115, 0);
  magGroup.add(floorplate);
  rifleOffsetGroup.add(magGroup);
  /* 4. Free-Float Quad-Rail Handguard & Angled Foregrip (AFG) */
  var handguard = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.072, 0.32), rifleDark);
  handguard.position.set(0, 0.015, 0.35);
  handguard.castShadow = true;
  var s;
  for (s of [-0.038, 0.038]) {
    var railCover = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.045, 0.22), rifleTan);
    railCover.position.set(s, 0.015, 0.35);
    rifleOffsetGroup.add(railCover);
  }
  var afg = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.052, 0.14), rifleTan);
  afg.position.set(0, -0.052, 0.32);
  afg.rotation.x = -0.22;
  afg.castShadow = true;
  var afgStop = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.030, 0.022), rifleDark);
  afgStop.position.set(0, -0.070, 0.38);
  rifleOffsetGroup.add(handguard, afg, afgStop);
  /* 5. Tactical Holographic Optic Sight & PEQ-15 Laser Box */
  var holoHood = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.065, 0.13), rifleDark);
  holoHood.position.set(0, 0.082, 0.06);
  var holoBase = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.020, 0.12), rifleDark);
  holoBase.position.set(0, 0.050, 0.06);
  var holoGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.042, 0.042), opticGlass);
  holoGlass.position.set(0, 0.082, 0.122);
  var holoReticle = new THREE.Mesh(new THREE.CircleGeometry(0.006, 8), reticleRed);
  holoReticle.position.set(0, 0.082, 0.123);
  rifleOffsetGroup.add(holoHood, holoBase, holoGlass, holoReticle);
  var peqBox = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.038, 0.11), rifleTan);
  peqBox.position.set(0, 0.068, 0.36);
  var peqLens = new THREE.Mesh(new THREE.CircleGeometry(0.008, 8), reticleRed);
  peqLens.position.set(0.015, 0.068, 0.416);
  rifleOffsetGroup.add(peqBox, peqLens);
  /* 6. Barrel, Gas Block & Flash Hider */
  var barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.38, 8), steelMetal);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.015, 0.64);
  barrel.castShadow = true;
  var compensator = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.085, 8), steelMetal);
  compensator.rotation.x = Math.PI / 2;
  compensator.position.set(0, 0.015, 0.84);
  rifleOffsetGroup.add(barrel, compensator);
  /* 7. Retractable SOPMOD Stock */
  var bufferTube = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.18, 8), steelMetal);
  bufferTube.rotation.x = Math.PI / 2;
  bufferTube.position.set(0, 0.022, -0.24);
  var stockBody = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.125, 0.22), rifleTan);
  stockBody.position.set(0, 0.015, -0.32);
  stockBody.castShadow = true;
  var rubberPad = new THREE.Mesh(new THREE.BoxGeometry(0.070, 0.130, 0.025), rifleDark);
  rubberPad.position.set(0, 0.015, -0.43);
  rifleOffsetGroup.add(bufferTube, stockBody, rubberPad);
  /* Physical Muzzle Point Anchor */
  var muzzlePoint = new THREE.Object3D();
  muzzlePoint.position.set(0, 0.14, 0.99);
  gunGroup.add(muzzlePoint);
  gunGroup.muzzlePoint = muzzlePoint;
  var muzzleFlash = createMuzzleFlashMesh();
  muzzleFlash.position.copy(muzzlePoint.position);
  muzzleFlash.visible = false;
  gunGroup.add(muzzleFlash);
  gunGroup.muzzleFlash = muzzleFlash;
  var muzzleLight = new THREE.PointLight(0xffaa22, 0, 16);
  muzzleLight.position.copy(muzzlePoint.position);
  gunGroup.add(muzzleLight);
  gunGroup.muzzleLight = muzzleLight;
  return gunGroup;
}

/* Attach the rifle exactly like the game: scale 63.6, hand socket, and the
 * front-grip marker (0, 0.09, 0.30) as a child of the rifle. 0.30 is only
 * the CONSTRUCTION default — applyLeftHandIK sets .z per state every frame
 * (0.45, except ADS-walk and firing runFwd/runFwdLeft/runBwdRight, which
 * keep 0.30), exactly like the game. */
function attachRifle() {
  lab.tpRifle = createDetailedM4A1();
  lab.lhGripMarker = new THREE.Object3D();
  lab.lhGripMarker.name = 'LeftGripMarker';
  lab.lhGripMarker.position.set(0, 0.09, 0.30);
  lab.tpRifle.add(lab.lhGripMarker);
  if (lab.handSocket) {
    lab.handSocket.add(lab.tpRifle);
    lab.tpRifle.position.set(0, 0, 0);
    lab.tpRifle.rotation.set(0, 0, 0);
    lab.tpRifle.scale.set(63.6, 63.6, 63.6);
    lab.tpRifle.visible = true;
  }
}

/* --- Clips: same pipeline as player.js loadMixamoFBXAnimations --------- */
function loadClips() {
  var fbxLoader = new THREE.FBXLoader();
  var total = CLIPS.length;
  CLIPS.forEach(function (spec) {
    loadWithTimeout(fbxLoader, spec.file, function (fbx) {
      if (!fbx.animations || fbx.animations.length === 0) {
        markClipFailed(spec, 'empty (no animations)');
        return;
      }
      var clip = fbx.animations[0].clone();
      clip.name = spec.key;
      /* Hips Y keep (rebased rest-relative), same as the game: runFwd /
       * sprintFwd / runOld16f + the 5 Rifle Walk clips were extracted
       * with Hips Y kept. */
      if (spec.hipsY) {
        var hipsTrack = clip.tracks.find(function (t) { return t.name.endsWith('.position') && t.name.indexOf('Hips') >= 0; });
        if (hipsTrack && lab.bones.hips) {
          if (lab.hipsBind === undefined) lab.hipsBind = lab.bones.hips.position.clone();
          var bind = lab.hipsBind;
          var v = hipsTrack.values;
          for (var i = 0; i < v.length; i += 3) {
            v[i] = bind.x;
            v[i + 1] = bind.y + (v[i + 1] - HIPS_REST_Y);
            v[i + 2] = bind.z;
          }
          hipsTrack._keepHipsY = true;
        }
      }
      clip.tracks = clip.tracks.filter(function (t) { return !t.name.endsWith('.position') || t._keepHipsY; });
      /* Bone filter (v3.18/v3.32): drop tracks for bones Leon lacks + Armature.* */
      if (spec.filter) {
        clip.tracks = clip.tracks.filter(function (t) {
          var dot = t.name.lastIndexOf('.');
          var node = dot >= 0 ? t.name.slice(0, dot) : t.name;
          if (node.indexOf('Armature') === 0) return false;
          return LEON_BONES.has(node);
        });
      }
      var action = lab.mixer.clipAction(clip);
      action.setLoop(THREE.LoopRepeat);
      lab.actions[spec.key] = action;
      lab.clipsLoaded++;
      setStatus('Loading clips ' + lab.clipsLoaded + '/' + total + '…');
      if (lab.clipsLoaded + lab.clipsFailed.length >= total) onClipsDone();
    }, function (err) {
      markClipFailed(spec, 'load failed');
    }, { timeoutMs: 15000, retries: 2 });
  });
}
function markClipFailed(spec, why) {
  lab.clipsFailed.push(spec.key);
  console.warn('[Lab] Clip failed: ' + spec.key + ' (' + spec.file + ') — ' + why);
  var opt = document.querySelector('#clip option[value="' + spec.key + '"]');
  if (opt) { opt.disabled = true; opt.textContent = spec.label + ' — FAILED'; }
  if (lab.clipsLoaded + lab.clipsFailed.length >= CLIPS.length) onClipsDone();
}
function onClipsDone() {
  if (lab.clipsFailed.length > 0) {
    setStatus('Ready — ' + lab.clipsLoaded + '/' + CLIPS.length + ' clips loaded (' + lab.clipsFailed.join(', ') + ' failed).', lab.clipsLoaded === 0);
  } else {
    setStatus('Ready — all ' + CLIPS.length + ' clips loaded.');
  }
  lab.ready = true;
  document.getElementById('play-pause').disabled = false;
  document.getElementById('freeze').disabled = false;
  setClip(lab.currentClip || DEFAULT_CLIP, true);
  setPlaying(true);
}

function fadeToAction(name, duration) {
  duration = duration == null ? 0.25 : duration;
  var target = lab.actions[name];
  if (!target) return false;
  if (lab.activeAction === target) return true;
  if (lab.activeAction) lab.activeAction.fadeOut(duration);
  target.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).fadeIn(duration).play();
  lab.activeAction = target;
  if (lab.currentClip !== name) lab.gunClipAge = 0;
  lab.currentClip = name;
  return true;
}
function setClip(key, immediate) {
  if (!lab.actions[key]) return false;
  syncFiringForClip(key);
  var sel = document.getElementById('clip');
  if (sel.value !== key) sel.value = key;
  if (immediate) {
    if (lab.activeAction) lab.activeAction.stop();
    var a = lab.actions[key];
    a.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    lab.activeAction = a;
    lab.gunClipAge = 0;
    lab.currentClip = key;
  } else {
    fadeToAction(key, 0.25);
  }
  updatePhaseSlider();
  return true;
}

/* --- Lab game-state mapping: the game's input states, derived from the
 * clip (see header). isAiming/isSprinting/isMoving are what player.js
 * computes from keyboard/mouse each frame; here the clip IS the state.
 * walkAiming = ADS walk (aiming + moving, IK, marker 0.30, like walkFwd);
 * walkFiring = firing walk (firing auto-armed on select, IK, marker
 * 0.30); walkDown / walkWaist / walkQuick = plain locomotion (IK 0). */
function syncFiringForClip(key) {
  /* Selecting walkFiring auto-arms Firing (the clip IS firing throughout);
   * leaving it disarms again so plain clips never inherit firing. Manual
   * firing on other clips is untouched: this only fires when the previous
   * clip was walkFiring, or the new clip is walkFiring. Re-selecting
   * walkFiring re-arms; uncheck after selecting to see the raw clip. */
  var prev = lab.currentClip;
  if (key === 'walkFiring') lab.firing = true;
  else if (prev === 'walkFiring') lab.firing = false;
  else return;
  var box = document.getElementById('firing-toggle');
  if (box) box.checked = lab.firing;
}
function labState() {
  var cn = lab.currentClip || '';
  return {
    isSprinting: cn.indexOf('sprint') === 0,
    isAiming: cn === 'idleAiming' || cn === 'walkFwd' || cn === 'walkAiming',
    isMoving: cn !== 'idleAiming',
    firing: !!lab.firing,
    /* input stand-in for _applyLeftHandIK's wantIk gating */
    input: { mouseRightHeld: cn === 'idleAiming' || cn === 'walkFwd' || cn === 'walkAiming', mouseLeftHeld: !!lab.firing }
  };
}

/* --- Left-hand IK: _applyLeftHandIK from player.js (v3.30/v3.33/v3.35/
 * v3.36), adapted only to the lab's plain state (lab.* instead of this.*,
 * labState() instead of live input). The lab has no pose-owners
 * (punch/kick/holster/hit/stunt) and the gun is always in HAND, so those
 * guards are constant-false here — the gating that matters is wantIk.
 * Runs after mixer.update() + spine/head damps and BEFORE the gun solver,
 * exactly like the game (updateSurvivorKinematics calls it first, and
 * _computeGunTargetQuat reads _lhPinActive). */
function applyLeftHandIK(delta) {
  var st = labState();
  var input = st.input;
  /* IK toggle OFF = game with no aiming/sprinting/firing: weight ramps
   * back to 0 at 5/s and the arm eases back to the clip's raw pose. */
  /* v3.41: plain-W runFwd joins the IK set, mirrors player.js — the
   * lab's runFwd IS the game's W (walk forward 31f). */
  var wantIk = lab.ikEnabled && (Boolean(input && input.mouseRightHeld) || st.isAiming ||
    Boolean(st.isSprinting) || Boolean(input && input.mouseLeftHeld) || lab.currentClip === 'runFwd');
  lab.lhPinActive = wantIk;
  var rate = 5;
  lab.lhIkWeight = THREE.MathUtils.clamp(
    lab.lhIkWeight + THREE.MathUtils.clamp((wantIk ? 1 : 0) - lab.lhIkWeight, -(delta || 0) * rate, (delta || 0) * rate), 0, 1);
  if (lab.lhIkWeight <= 0) return;
  var LArm = lab.bones.leftArm, LFore = lab.bones.leftForeArm;
  var LHand = lab.bones.leftHand, LSh = lab.bones.leftShoulder;
  if (!LArm || !LFore || !LHand || !LSh || !lab.lhGripMarker) return;
  // v3.36 PER-STATE MARKER (live probes v336b/v336d/v336f, standing):
  // 0.45 puts the palm mid-handguard in ADS idle (tSeg 0.531, LH 0.033,
  // elbow 89-92), sprint (tSeg 0.33, LH 0.051, elbow 52.2) and firing
  // Left/Right/Bwd/FwdRight/BwdLeft (tSeg ~0.53, LH 0.033-0.046,
  // elbow 31-81) — but it locks the elbow nearly straight (7.2 deg,
  // the v3.34 failure mode) in ADS WALK (7.2-21.6 deg) and in firing
  // Fwd/FwdLeft/BwdRight (7.2 deg constant; at 0.30 Fwd is 27-35 deg
  // and the two diagonals are 7-18 deg — pre-existing clip poses, not
  // a v3.36 regression). Those states keep 0.30. walkFiring joins the
  // 0.30 firing set (firing walk, like firing Fwd); walkAiming keeps
  // 0.30 via the ADS-walk branch below. Set every frame so the marker
  // is correct the moment the IK engages.
  var firingLock = Boolean(input && input.mouseLeftHeld) &&
    (lab.currentClip === 'runFwd' || lab.currentClip === 'runFwdLeft' || lab.currentClip === 'runBwdRight' ||
     lab.currentClip === 'walkFiring');
  /* v3.41: plain-W runFwd joins the 0.30 set, mirrors player.js. */
  lab.lhGripMarker.position.z = ((st.isAiming && st.isMoving) || firingLock || lab.currentClip === 'runFwd') ? 0.30 : 0.45;
  // Fresh world matrices: the mixer + spine dampening already ran
  // this frame, but the gun socket quat is one frame old here (the
  // gun solver runs later in this same function) — the marker
  // lags ~1 frame, which the closed loop absorbs.
  if (lab.model) lab.model.updateMatrixWorld(true);
  var S = LArm.getWorldPosition(new THREE.Vector3());
  var E = LFore.getWorldPosition(new THREE.Vector3());
  var W = LHand.getWorldPosition(new THREE.Vector3());
  var T = lab.lhGripMarker.getWorldPosition(new THREE.Vector3());
  var L1 = E.distanceTo(S);
  var L2 = W.distanceTo(E);
  if (L1 < 1e-4 || L2 < 1e-4) return;
  // Clamp the target into the arm's reach annulus.
  // v3.35 SPRINT ARM CAP: in sprint the marker sits beyond the arm's
  // reach (shoulder→marker 0.59–0.65 m vs 0.513 m max reach), so the
  // unclamped IK locks the elbow dead straight (7° at 3/5 phases) and
  // the arm reads as forcibly dragged onto the gun (v3.34 playtest).
  // Cap the reach at 90% while sprinting (not aiming/firing) so the
  // elbow keeps a natural ~50° bend; the hand then sits ~13–19 cm
  // short of the marker — a natural arm beats a perfect hand (the
  // accepted trade-off). ADS/firing keep full reach: their markers
  // are in reach, and the v3.33 firing numbers must not move.
  var toT = T.clone().sub(S);
  var d = toT.length();
  var sprintCap = (st.isSprinting && !st.isAiming && !(input && input.mouseLeftHeld)) ? 0.90 : 1.0;
  var maxD = (L1 + L2) * sprintCap - 0.001, minD = Math.abs(L1 - L2) + 0.001;
  if (d > maxD) { toT.multiplyScalar(maxD / d); d = maxD; }
  else if (d < minD) { toT.multiplyScalar(minD / d); d = minD; }
  var Tc = S.clone().add(toT);
  var n = toT.clone().normalize();
  // Pole: the elbow stays on the same side the clip bends it.
  var eDir = E.clone().sub(S);
  var pole = eDir.clone().addScaledVector(n, -eDir.dot(n));
  if (pole.lengthSq() < 1e-6) {
    pole = new THREE.Vector3(0, -1, 0).addScaledVector(n, n.y);
    if (pole.lengthSq() < 1e-6) pole = new THREE.Vector3(1, 0, 0).addScaledVector(n, -n.x);
  }
  pole.normalize();
  var cosA = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  var sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  var E2 = S.clone().addScaledVector(n, L1 * cosA).addScaledVector(pole, L1 * sinA);
  // Upper arm: rotate (E-S) onto (E2-S).
  var u = eDir.clone().normalize();
  var u2 = E2.clone().sub(S).normalize();
  var qU = new THREE.Quaternion().setFromUnitVectors(u, u2);
  var qArmWorld = LArm.getWorldQuaternion(new THREE.Quaternion());
  var qArmWorldNew = qU.clone().multiply(qArmWorld);
  // Forearm: after the upper-arm rotation its direction is qU * f;
  // rotate that onto (Tc-E2).
  var f = W.clone().sub(E).normalize();
  var fAfter = f.clone().applyQuaternion(qU);
  var f2 = Tc.clone().sub(E2).normalize();
  var qF = new THREE.Quaternion().setFromUnitVectors(fAfter, f2);
  var qForeWorld = LFore.getWorldQuaternion(new THREE.Quaternion());
  var qForeWorldNew = qF.clone().multiply(qU).multiply(qForeWorld);
  // World -> local (LeftArm's parent is LeftShoulder; LeftForeArm's
  // parent is LeftArm, whose world quat is now qArmWorldNew).
  var qShWorld = LSh.getWorldQuaternion(new THREE.Quaternion());
  var qArmLocal = qShWorld.clone().invert().multiply(qArmWorldNew);
  var qForeLocal = qArmWorldNew.clone().invert().multiply(qForeWorldNew);
  // Blend: slerp the clip pose toward the IK pose by the weight.
  LArm.quaternion.slerp(qArmLocal, lab.lhIkWeight);
  LFore.quaternion.slerp(qForeLocal, lab.lhIkWeight);
}

/* --- Gun solver: _computeGunTargetQuat from player.js, lab gates --------
 * aimPitch = 0. _lhPinActive comes from applyLeftHandIK above (true while
 * aiming / sprinting / firing with the IK toggle ON); while it is active
 * the barrel stays face-aligned and the IK holds the hand on the gun
 * instead — the hand line NEVER follows the IK hand (v3.31 regression).
 * The yaw-only branch runs on the sprint clip only, like the game.
 * Hand line needs the clip to be a locomotion/idle clip that has played
 * > 0.25 s. */
function computeGunTargetQuat(delta) {
  lab.gunClipAge = (lab.gunClipAge || 0) + (delta || 0);
  var faceQuat = lab.root.quaternion.clone();
  var handQuat = null;
  var gripLHDist = 0, gripLHDir = null, gripLHFacing = null;
  if (lab.tpRifle && lab.bones.leftHand) {
    var gripW = lab.tpRifle.getWorldPosition(new THREE.Vector3());
    var lhW = lab.bones.leftHand.getWorldPosition(new THREE.Vector3());
    var toLH = new THREE.Vector3().subVectors(lhW, gripW);
    var dist = toLH.length();
    var dir = dist > 1e-6 ? toLH.clone().normalize() : null;
    var facing = new THREE.Vector3(0, 0, 1).applyQuaternion(lab.root.quaternion);
    gripLHDist = dist; gripLHDir = dir; gripLHFacing = facing;
    if (dir && dist > 0.15 && dist < 0.55 && dir.dot(facing) > 0.25) {
      /* v3.40: floor 0.20 -> 0.15 m + pitch low-pass, mirrors player.js
       * (re-targeted walk clip cycle minimum 0.1988 m; old 0.20 floor sat
       * ON the minimum and snapped the barrel to 0 deg once per cycle).
       * Only the pitch of the grip->LH direction is smoothed (tau 0.10 s);
       * yaw passes through untouched, so turns cannot lag. */
      var pitchRaw = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
      lab.gunHandPitchRaw = pitchRaw;
      var tau = lab.gunHandPitchTau;
      var a = tau > 0 ? 1 - Math.exp(-(delta || 0) / tau) : 1;
      if (lab.gunHandPitchSm == null) lab.gunHandPitchSm = pitchRaw;
      else lab.gunHandPitchSm += (pitchRaw - lab.gunHandPitchSm) * a;
      var yawHL = Math.atan2(dir.x, dir.z);
      var cp = Math.cos(lab.gunHandPitchSm), sp = Math.sin(lab.gunHandPitchSm);
      var dirSm = new THREE.Vector3(Math.sin(yawHL) * cp, sp, Math.cos(yawHL) * cp);
      var up = new THREE.Vector3(0, 1, 0);
      var x = new THREE.Vector3().crossVectors(up, dirSm);
      if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
      x.normalize();
      var y = new THREE.Vector3().crossVectors(dirSm, x);
      handQuat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, dirSm));
    } else {
      lab.gunHandPitchSm = null; /* v3.40: gate failed — drop stale pitch */
    }
  } else {
    lab.gunHandPitchSm = null; /* v3.40: no gun/hand — drop stale pitch */
  }
  var cn = lab.currentClip || '';
  var st = labState();
  var clipOK = cn === 'idleAiming' || cn === 'idle' ||
    cn.indexOf('run') === 0 || cn.indexOf('walk') === 0 || cn.indexOf('crouch') === 0;
  var pinActive = !!lab.lhPinActive;
  /* Game: hand line off while the LH IK is active (sprint / ADS / firing)
   * and off while aiming/firing — the barrel stays face-aligned so the
   * crosshair stays true, and the IK moves the hand to the gun. */
  var wantHand = Boolean(handQuat) && clipOK && lab.gunClipAge > 0.25 && !pinActive && !st.isAiming && !st.firing;
  var target = wantHand ? 1 : 0;
  var step = delta > 0 ? delta / 0.22 : 1;
  lab.gunHandBlend = THREE.MathUtils.clamp(
    lab.gunHandBlend + THREE.MathUtils.clamp(target - lab.gunHandBlend, -step, step), 0, 1);
  /* Yaw-only hand line — sprint only (v3.34) */
  var yawQuat = null;
  var isSprintClip = cn.indexOf('sprint') === 0;
  if (gripLHDir && gripLHFacing && pinActive && st.isSprinting && isSprintClip &&
      gripLHDist > 0.12 && gripLHDist < 0.55 && gripLHDir.dot(gripLHFacing) > 0.25 &&
      lab.gunClipAge > 0.25 && !st.isAiming && !st.firing) {
    var yawDir = Math.atan2(gripLHDir.x, gripLHDir.z);
    var yawFace = Math.atan2(gripLHFacing.x, gripLHFacing.z);
    var dYaw = yawDir - yawFace;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    dYaw = THREE.MathUtils.clamp(dYaw, -0.6, 0.6);
    yawQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dYaw).multiply(faceQuat);
  }
  if (yawQuat) lab.gunYawQuat = yawQuat;
  var yawTarget = yawQuat ? 1 : 0;
  var yawStep = delta > 0 ? delta / 0.22 : 1;
  lab.gunYawBlend = THREE.MathUtils.clamp(
    lab.gunYawBlend + THREE.MathUtils.clamp(yawTarget - lab.gunYawBlend, -yawStep, yawStep), 0, 1);
  var out = faceQuat;
  if (handQuat && lab.gunHandBlend > 0) {
    out = lab.gunHandBlend >= 1 ? handQuat : faceQuat.clone().slerp(handQuat, lab.gunHandBlend);
  }
  if (lab.gunYawQuat && lab.gunYawBlend > 0) {
    out = lab.gunYawBlend >= 1 ? lab.gunYawQuat.clone() : out.clone().slerp(lab.gunYawQuat, lab.gunYawBlend);
  }
  return out;
}

/* --- Per-frame: mixer + spine damp + head-yaw damp + gun (game order) -- */
function applyFrameCorrections(delta) {
  var B = lab.bones;
  if (B.spine) { B.spine.rotation.z *= 0.35; B.spine.rotation.y *= 0.35; }
  if (B.spine1) { B.spine1.rotation.z *= 0.35; B.spine1.rotation.y *= 0.35; }
  if (B.spine2) { B.spine2.rotation.z *= 0.35; B.spine2.rotation.y *= 0.35; }
  /* v3.39 run head damp: +28 deg yaw / -7 deg pitch lift total (+14 deg
   * yaw / -3.5 deg pitch each on Neck/Head), runFwd only, weight ramps at
   * 5/s toward the action's weight. Pitch lift is NEGATIVE local X — DO
   * NOT flip the sign (see RUN_HEAD_PITCH_LIFT above). */
  var liftTarget = (lab.currentClip === 'runFwd' && lab.activeAction)
    ? lab.activeAction.getEffectiveWeight() : 0;
  var rate = 5;
  lab.runHeadLiftW = THREE.MathUtils.clamp(
    lab.runHeadLiftW + THREE.MathUtils.clamp(liftTarget - lab.runHeadLiftW, -(delta || 0) * rate, (delta || 0) * rate), 0, 1);
  if (lab.runHeadLiftW > 0) {
    if (B.neck) B.neck.rotation.y += RUN_HEAD_YAW_DAMP * 0.5 * lab.runHeadLiftW;
    if (B.head) B.head.rotation.y += RUN_HEAD_YAW_DAMP * 0.5 * lab.runHeadLiftW;
    /* v3.39 pitch lift: NEGATIVE local X lifts the world pitch (inverted,
     * slope -0.95 measured live on this clip). DO NOT flip the sign. */
    if (B.neck) B.neck.rotation.x += RUN_HEAD_PITCH_LIFT * 0.5 * lab.runHeadLiftW;
    if (B.head) B.head.rotation.x += RUN_HEAD_PITCH_LIFT * 0.5 * lab.runHeadLiftW;
  }
  if (lab.model) lab.model.updateMatrixWorld(true);
  /* v3.30 left-hand IK — runs BEFORE the gun solver, exactly like the
   * game (updateSurvivorKinematics calls _applyLeftHandIK first, and
   * _computeGunTargetQuat reads _lhPinActive). */
  applyLeftHandIK(delta);
  /* Gun: socket quaternion from the hand-line / yaw-only solver. */
  if (lab.handSocket && lab.bones.rightHand && lab.tpRifle) {
    var targetGunQuat = computeGunTargetQuat(delta);
    var handWorldQuat = new THREE.Quaternion();
    lab.bones.rightHand.getWorldQuaternion(handWorldQuat);
    lab.handSocket.quaternion.copy(handWorldQuat.clone().invert().multiply(targetGunQuat));
  }
}

/* --- Readout: same measurement math as the probes (verify_v338.mjs) --- */
function sample() {
  var s = { ok: false };
  if (!lab.leonLoaded || !lab.model) return s;
  var T = THREE;
  var V3 = function (o) { var v = new T.Vector3(); o.getWorldPosition(v); return v; };
  s.ok = true;
  s.clip = lab.currentClip;
  s.phase = lab.activeAction ? lab.activeAction.time / lab.activeAction.getClip().duration : null;
  s.clipDur = lab.activeAction ? lab.activeAction.getClip().duration : null;
  s.speed = lab.speed;
  s.playing = lab.playing;
  s.liftW = lab.runHeadLiftW;
  s.handBlend = lab.gunHandBlend;
  s.yawBlend = lab.gunYawBlend;
  s.ikOn = lab.ikEnabled;
  s.ikW = lab.lhIkWeight;
  s.ikPin = lab.lhPinActive;
  s.firing = lab.firing;
  var B = lab.bones;
  if (B.head) {
    var q = new T.Quaternion();
    B.head.getWorldQuaternion(q);
    var fwd = new T.Vector3(0, 0, 1).applyQuaternion(q);
    s.headPitch = T.MathUtils.radToDeg(Math.asin(T.MathUtils.clamp(fwd.y, -1, 1)));
    s.headYaw = T.MathUtils.radToDeg(Math.atan2(fwd.x, fwd.z));
    s.headPos = V3(B.head).toArray();
  }
  var facing = new T.Vector3(0, 0, 1).applyQuaternion(lab.root.quaternion).normalize();
  if (lab.tpRifle && s.headPos) {
    var grip = V3(lab.tpRifle);
    s.grip = grip.toArray();
    var mz = lab.tpRifle.muzzlePoint ? V3(lab.tpRifle.muzzlePoint) : null;
    s.muzzle = mz ? mz.toArray() : null;
    var head = new T.Vector3().fromArray(s.headPos);
    /* Diagnosis occlusion metric: gun point at rifle-local y=0.14, z=0.30 */
    var P = lab.tpRifle.localToWorld(new T.Vector3(0, 0.14, 0.30));
    var rel = P.clone().sub(head);
    s.barrel030BelowHead = -rel.y; /* positive = below the head */
    if (mz) {
      var d = mz.clone().sub(grip);
      var gl = d.length();
      var u = d.clone().normalize();
      s.barrelLen = gl;
      var h = head.clone().sub(grip);
      var along = h.dot(u);
      s.gunBelowHeadY = head.y - grip.y;
      s.gunLineDistHead = Math.hypot(h.x - along * u.x, h.y - along * u.y, h.z - along * u.z);
      var proj = function (pt) {
        var v = pt.clone().sub(grip);
        var t = v.dot(u) / gl;
        var perp = Math.hypot(v.x - t * gl * u.x, v.y - t * gl * u.y, v.z - t * gl * u.z);
        return { tSeg: t, gap: perp };
      };
      if (B.leftHand) {
        var lh = V3(B.leftHand);
        s.lh = lh.toArray();
        var pr = proj(lh);
        s.tSeg = pr.tSeg;
        s.lhTubeGap = pr.gap;
        s.lhToMuzzle = lh.distanceTo(mz);
        var lhLocal = lab.tpRifle.worldToLocal(lh.clone());
        s.lhLocal = lhLocal.toArray().map(function (v) { return +v.toFixed(3); });
        if (lab.lhGripMarker) {
          var mk = V3(lab.lhGripMarker);
          s.markerPos = mk.toArray();
          s.lhMarkerDist = lh.distanceTo(mk);
          var mpr = proj(mk);
          s.markerTSeg = mpr.tSeg;
        }
      }
      s.markerZ = lab.lhGripMarker ? lab.lhGripMarker.position.z : null;
    }
    var elb = function (arm, fore, hand) {
      if (!arm || !fore || !hand) return null;
      var S = V3(arm), E = V3(fore), W = V3(hand);
      var a = S.clone().sub(E).normalize(), b = W.clone().sub(E).normalize();
      return 180 - T.MathUtils.radToDeg(Math.acos(T.MathUtils.clamp(a.dot(b), -1, 1)));
    };
    s.elbowL = elb(B.leftArm, B.leftForeArm, B.leftHand);
    s.elbowR = elb(B.rightArm, B.rightForeArm, B.rightHand);
  }
  if (B.leftToe) s.lToeY = V3(B.leftToe).y;
  if (B.rightToe) s.rToeY = V3(B.rightToe).y;
  if (s.lToeY != null && s.rToeY != null) s.toeMinY = Math.min(s.lToeY, s.rToeY);
  return s;
}
function fmt(v, digits) {
  if (v == null || isNaN(v)) return '—';
  return (+v).toFixed(digits == null ? 2 : digits);
}
function updateReadout() {
  var s = sample();
  if (!s.ok) { readoutEl.textContent = 'Leon not loaded yet…'; return; }
  var pct = s.phase == null ? '—' : Math.round(s.phase * 100) + '%';
  readoutEl.innerHTML =
    '<span><b>Clip</b> ' + (s.clip || '—') + '</span><span><b>Phase</b> ' + pct + ' · ' + fmt(s.clipDur, 2) + ' s</span>' +
    '<span><b>Head pitch</b> ' + fmt(s.headPitch, 1) + '°</span><span><b>Head yaw</b> ' + fmt(s.headYaw, 1) + '°</span>' +
    '<span><b>Gun below head</b> ' + fmt(s.gunBelowHeadY, 2) + ' m</span><span><b>Barrel@0.30</b> ' + fmt(s.barrel030BelowHead, 2) + ' m below</span>' +
    '<span><b>LH→tube</b> ' + fmt(s.lhTubeGap, 3) + ' m</span><span><b>Palm tSeg</b> ' + fmt(s.tSeg, 2) + '</span>' +
    '<span><b>LH→marker</b> ' + fmt(s.lhMarkerDist, 3) + ' m</span><span><b>IK</b> ' + (s.ikOn ? 'ON' : 'OFF') + ' · w ' + fmt(s.ikW, 2) + (s.ikPin ? ' · pin' : '') + '</span>' +
    '<span><b>Elbow L</b> ' + fmt(s.elbowL, 1) + '°</span><span><b>Elbow R</b> ' + fmt(s.elbowR, 1) + '°</span>' +
    '<span><b>Toe min Y</b> ' + fmt(s.toeMinY, 3) + ' m</span><span><b>Rate</b> ' + fmt(s.speed, 2) + 'x ' + (s.playing ? '▶' : '❚❚') + '</span>';
}

/* --- Camera: orbit around the chest + presets -------------------------- */
var CAM_PRESETS = {
  front: { az: 0, el: 0.12, dist: 2.8 },
  side: { az: Math.PI / 2, el: 0.08, dist: 3.2 },
  back: { az: Math.PI, el: 0.12, dist: 2.8 },
  threequarter: { az: Math.PI / 4, el: 0.25, dist: 3.0 }
};
function applyCamPreset(mode) {
  var p = CAM_PRESETS[mode];
  if (!p) return false;
  lab.cam.az = p.az;
  lab.cam.el = p.el;
  lab.cam.dist = p.dist;
  document.querySelectorAll('[data-cam]').forEach(function (b) {
    b.classList.toggle('active', b.getAttribute('data-cam') === mode);
  });
  updateCamera(); /* apply at once — no one-frame lag, deterministic for probes */
  return true;
}
function updateCamera() {
  var B = lab.bones;
  var target = lab.cam.target;
  if (B.spine2) {
    B.spine2.getWorldPosition(target);
  } else {
    target.set(0, 1.35, 0);
  }
  var az = lab.cam.az, el = lab.cam.el, dist = lab.cam.dist;
  camera.position.set(
    target.x + Math.sin(az) * Math.cos(el) * dist,
    target.y + Math.sin(el) * dist,
    target.z + Math.cos(az) * Math.cos(el) * dist
  );
  camera.lookAt(target);
}
var dragging = false, lastX = 0, lastY = 0;
canvas.addEventListener('pointerdown', function (e) {
  dragging = true; lastX = e.clientX; lastY = e.clientY;
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', function (e) {
  if (!dragging) return;
  var dx = e.clientX - lastX, dy = e.clientY - lastY;
  lastX = e.clientX; lastY = e.clientY;
  lab.cam.az -= dx * 0.005;
  lab.cam.el = THREE.MathUtils.clamp(lab.cam.el + dy * 0.005, -0.05, 1.2);
  document.querySelectorAll('[data-cam]').forEach(function (b) { b.classList.remove('active'); });
});
canvas.addEventListener('pointerup', function () { dragging = false; });
canvas.addEventListener('pointercancel', function () { dragging = false; });
canvas.addEventListener('wheel', function (e) {
  e.preventDefault();
  lab.cam.dist = THREE.MathUtils.clamp(lab.cam.dist * (1 + e.deltaY * 0.001), 1.2, 6);
}, { passive: false });

/* --- UI wiring ---------------------------------------------------------- */
var clipSel = document.getElementById('clip');
CLIPS.forEach(function (spec) {
  var opt = document.createElement('option');
  opt.value = spec.key;
  opt.textContent = spec.label;
  clipSel.appendChild(opt);
});
clipSel.value = DEFAULT_CLIP;
clipSel.addEventListener('change', function () { setClip(clipSel.value, false); });

/* --- Left-hand IK toggle + Firing stand-in (JS-only DOM, no HTML edit) --
 * IK defaults ON = game parity: sprint/ADS/firing pull the left palm onto
 * the grip marker; OFF shows the clip's raw hand. Firing stands in for
 * mouseLeftHeld (game: IK also engages while firing). Toggling while
 * paused re-applies the current frame at once so the hand moves
 * immediately; while playing the weight ramps at 5/s like the game. */
function reapplyFrame() {
  if (!lab.mixer || !lab.activeAction) return;
  lab.mixer.update(0);
  lab.gunClipAge = 1; /* steady state for this pose, like scrubTo */
  applyFrameCorrections(0.25);
  updateReadout();
}
function makeToggleRow() {
  var row = document.createElement('div');
  row.className = 'row';
  row.id = 'ik-row';
  var ikLabel = document.createElement('label');
  ikLabel.style.minWidth = '0';
  ikLabel.style.fontWeight = '600';
  var ikBox = document.createElement('input');
  ikBox.type = 'checkbox';
  ikBox.id = 'ik-toggle';
  ikBox.checked = lab.ikEnabled;
  ikLabel.appendChild(ikBox);
  ikLabel.appendChild(document.createTextNode(' Left-hand IK (game)'));
  var fireLabel = document.createElement('label');
  fireLabel.style.minWidth = '0';
  fireLabel.style.fontWeight = '600';
  var fireBox = document.createElement('input');
  fireBox.type = 'checkbox';
  fireBox.id = 'firing-toggle';
  fireBox.checked = lab.firing;
  fireLabel.appendChild(fireBox);
  fireLabel.appendChild(document.createTextNode(' Firing'));
  row.appendChild(ikLabel);
  row.appendChild(fireLabel);
  var hint = document.createElement('span');
  hint.className = 'hint';
  hint.style.marginTop = '0';
  hint.textContent = 'IK on = game result · off = clip-raw hand';
  row.appendChild(hint);
  var controls = document.getElementById('controls');
  var clipRow = clipSel.closest('.row');
  controls.insertBefore(row, clipRow.nextSibling);
  ikBox.addEventListener('change', function () {
    lab.ikEnabled = ikBox.checked;
    if (!lab.playing) reapplyFrame();
  });
  fireBox.addEventListener('change', function () {
    lab.firing = fireBox.checked;
    if (!lab.playing) reapplyFrame();
  });
}
makeToggleRow();
var hintEl = document.querySelector('#controls .hint');
if (hintEl) {
  hintEl.textContent = 'Drag on the scene to orbit · scroll / pinch to zoom · 1x = the clip\'s natural speed · ' +
    'head damp +28° yaw / −7° pitch applies on the W walk (runFwd) only, exactly like the game · ' +
    'left-hand IK engages on sprint / ADS / firing / plain-W walk (other plain walk/run: clip-raw hand) · ' +
    'Walk Aiming = ADS walk (IK, marker 0.30) · Walk Firing auto-arms Firing on select (IK, marker 0.30) · ' +
    'gun follows the clip\'s hand line (sprint: yaw-only, like the game).';
}

var playBtn = document.getElementById('play-pause');
var freezeBtn = document.getElementById('freeze');
var speedEl = document.getElementById('speed');
var speedVal = document.getElementById('speed-val');
var phaseEl = document.getElementById('phase');
var phaseVal = document.getElementById('phase-val');
function updatePlayUI() {
  playBtn.innerHTML = lab.playing ? '❚❚ Pause' : '▶ Play';
  phaseEl.disabled = lab.playing;
}
function setPlaying(v) {
  lab.playing = !!v;
  updatePlayUI();
}
playBtn.addEventListener('click', function () { setPlaying(!lab.playing); });
freezeBtn.addEventListener('click', function () {
  setPlaying(false);
  updatePhaseSlider();
  updateReadout();
});
speedEl.addEventListener('input', function () {
  lab.speed = parseFloat(speedEl.value);
  speedVal.textContent = lab.speed.toFixed(2) + 'x';
});
function updatePhaseSlider() {
  var s = sample();
  if (s.phase != null) {
    phaseEl.value = Math.round(s.phase * 1000);
    phaseVal.textContent = Math.round(s.phase * 100) + '%';
  }
}
function scrubTo(frac) {
  if (!lab.activeAction) return;
  setPlaying(false);
  var clip = lab.activeAction.getClip();
  lab.activeAction.time = frac * clip.duration;
  lab.mixer.update(0.001); /* apply the pose at the scrubbed time */
  /* Force the solver to its steady state for this pose: the clip has
   * "been playing", so the hand-line blend converges to 1 and the
   * head-yaw weight reaches its target. Without this, a scrubbed frame
   * shows the face-aligned gun (blend 0) instead of the game's pose. */
  lab.gunClipAge = 1;
  applyFrameCorrections(0.25);
  updatePhaseSlider();
  updateReadout();
}
phaseEl.addEventListener('input', function () {
  scrubTo(parseFloat(phaseEl.value) / 1000);
});
document.querySelectorAll('[data-cam]').forEach(function (b) {
  b.addEventListener('click', function () { applyCamPreset(b.getAttribute('data-cam')); });
});

/* --- Main loop ---------------------------------------------------------- */
var clock = new THREE.Clock();
var lastReadout = 0;
function loop() {
  requestAnimationFrame(loop);
  var delta = Math.min(clock.getDelta(), 0.05);
  if (lab.playing && lab.mixer) {
    var scaled = delta * lab.speed;
    lab.mixer.update(scaled);
    applyFrameCorrections(scaled);
  }
  updateCamera();
  renderer.render(scene, camera);
  var now = performance.now();
  if (now - lastReadout > 120) {
    lastReadout = now;
    updateReadout();
    if (lab.playing) updatePhaseSlider();
  }
}
applyCamPreset('front');
updatePlayUI();
loop();

/* --- Test API for Playwright -------------------------------------------- */
window.__lab = {
  lab: lab,
  CLIPS: CLIPS,
  camera: camera,
  renderer: renderer,
  ready: function () { return lab.ready; },
  leonLoaded: function () { return lab.leonLoaded; },
  sample: sample,
  setClip: function (key) { return setClip(key, false); },
  setClipImmediate: function (key) { return setClip(key, true); },
  setSpeed: function (v) {
    lab.speed = v;
    speedEl.value = v;
    speedVal.textContent = (+v).toFixed(2) + 'x';
  },
  setPlaying: setPlaying,
  setCam: applyCamPreset,
  scrubTo: scrubTo,
  setIk: function (v) {
    lab.ikEnabled = !!v;
    var box = document.getElementById('ik-toggle');
    if (box) box.checked = lab.ikEnabled;
    if (!lab.playing) reapplyFrame();
  },
  setFiring: function (v) {
    lab.firing = !!v;
    var box = document.getElementById('firing-toggle');
    if (box) box.checked = lab.firing;
    if (!lab.playing) reapplyFrame();
  },
  labState: labState,
  clipKeys: function () { return CLIPS.map(function (c) { return c.key; }); }
};
