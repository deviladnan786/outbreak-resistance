/**
 * 3D Realistic Player Operator (Three.js)
 * Master AAA Tactical Third-Person Controller:
 * - High-Detail Professional Procedural Humanoid Operator (FAST Helmet, NVG Visor, Plate Carrier, Belt, Holster, Cargo Pants, Boots)
 * - Fluid TPS Movement:
 *   - Free-Roam Locomotion (Not aiming): Player smoothly turns into movement direction (A turns left, D turns right, S runs back, W runs forward)
 *   - Combat Strafe Mode (Aiming / Firing): Body locks to crosshair, A/D strafes with weapon raised
 * - Two-Handed Forward Weapon Grip:
 *   - M4A1 Tactical Carbine held firmly forward in FRONT of player's chest in plain sight
 *   - Right hand on pistol grip with trigger finger, left hand wrapped around front handguard/AFG
 *   - Stock tucked against right shoulder, barrel dynamically locks onto crosshair
 * - True Max Payne Bullet-Time Shootdodge Dive:
 *   - High airborne launch (elevates 1.8m into air!)
 *   - 100% Horizontal mid-air glide with both arms forward aiming at crosshair in bullet-time (timeScale = 0.25)
 *   - Mid-air firing allowed throughout the glide
 *   - Authentic touchdown, stomach slide along pavement, hand push-up and knee tuck recovery to feet!
 * - Prince of Persia Wall Mechanics:
 *   - Wall proximity priority (never triggers shootdodge near walls!)
 *   - Front Wall Climb & 360° Backflip: Runs up vertical wall face, kicks off backward, full 360° mid-air tuck backflip
 *   - Side Wall Run: Runs along wall face at 7.8 m/s, body tilted against wall, real-time length tracking (drops off when wall ends, zero clipping!)
 * - Prince of Persia Crouch Roll (C / Ctrl + WASD):
 *   - Drops low, executes athletic forward shoulder roll on ground, springs to feet
 * - Martial Arts Flying Kick (WASD + K):
 *   - Leaps into air, extends powerful flying side kick, lands gracefully
 */

// v3.35 — natural ground speeds (m/s) of the locomotion clips, measured
// from the stepped clip (probe_natural_speed_v335.json): the foot's
// average BACKWARD speed during its relZ-decreasing (stance) phase.
// The v3.34 diagnosis estimate (3.4 for run/sprint) was the foot's speed
// averaged over a wider window and UNDERESTIMATES the stance speed, so
// ts=0.71/1.71 still left the foot sliding backward ~0.6 / ~2.3 m/s.
// Corrected: run ~4.4, walk ~1.9, sprint ~4.6, crouch ~2.0.
// The 8-way variants of a gait share the gait's cycle, so one value
// covers all directions. Used by _applyLocoTimeScale:
// timeScale = moveSpeed / naturalSpeed.
// NOTE: timeScale fixes the horizontal slide only. It does NOT fix the
// foot's vertical float (min Y 0.19-0.26 m) — the Hips Y is stripped at
// extraction, so the leg cannot reach the ground; that needs a
// Hips-Y re-extraction (follow-up, not v3.35).
const LOCO_NATURAL_SPEED = {
  // v3.39 (Stage 2): runFwd is now the RETARGETED 31f "Walking
  // Forward With Rifle" clip (assets/Rifle 8-Way Locomotion Pack/
  // walk forward.fbx) — Blender palm retarget of the Mixamo walk,
  // Hips Y kept (rebased, rest-relative). Measured natural 2.06 m/s
  // (Hips travel 2.1275 m over 31f @30fps; method calibrated: 23f
  // run 2.778 ~ 2.8, 21f sprint 3.791 ~ 3.8). Plain W is a WALK at
  // 2.06 m/s, not a run. The 34f walkWaist clip (v3.39 Stage 1) and
  // the 23f retargeted run clip (v3.38) both stay on disk and in the
  // lab — simply unwired from W. All other 8 run directions stay the
  // 16f 8-way clips (4.4) — see the v3.39 diagonal note in the
  // report: W+A / W+D still play run clips while straight W walks.
  // v3.39 Stage 2: walkFwd is the SAME walk forward.fbx file (ADS walk)
  // and now carries its MEASURED natural 2.06 — ADS ts is 1.6/2.06 =
  // 0.78 (was 0.842 on the old 1.9 estimate, ~0.135 m/s backward foot
  // slide in ADS walk, now zeroed). The other seven walk* directions
  // still sit at the old 1.9 estimate (only walk forward was measured).
  runFwd: 2.06, runBwd: 4.4, runLeft: 4.4, runRight: 4.4,
  runFwdLeft: 4.4, runFwdRight: 4.4, runBwdLeft: 4.4, runBwdRight: 4.4,
  walkFwd: 2.06, walkBwd: 1.9, walkLeft: 1.9, walkRight: 1.9,
  walkFwdLeft: 1.9, walkFwdRight: 1.9, walkBwdLeft: 1.9, walkBwdRight: 1.9,
  // v3.36: sprintFwd is the 21f "Rifle Run / Running With Rifle Down" —
  // measured natural 3.8 m/s. Other sprint directions keep old clips (4.6).
  sprintFwd: 3.8, sprintBwd: 4.6, sprintLeft: 4.6, sprintRight: 4.6,
  sprintFwdLeft: 4.6, sprintFwdRight: 4.6, sprintBwdLeft: 4.6, sprintBwdRight: 4.6,
  crouchWalkFwd: 2.0, crouchWalkBwd: 2.0, crouchWalkLeft: 2.0, crouchWalkRight: 2.0,
  crouchWalkFwdLeft: 2.0, crouchWalkFwdRight: 2.0, crouchWalkBwdLeft: 2.0, crouchWalkBwdRight: 2.0,
};

// v3.39 STAGE 2 — RUN HEAD DAMP, RETUNED LIVE on the 31f walk-forward
// clip (probe_head_pitch_v339.json, 12 rounds x +/-10 deg per axis,
// restore drift 0.0 deg; baseline n=30 plain W, liftW=1, old +8 yaw damp):
// live baseline pitch -20.2 deg (range -20.9...-19.6), yaw -19.6 deg
// (range -23.5...-16.8). Lab native (no damp): pitch -21.2, yaw -28.0.
// PITCH (local X): slope -0.95 deg world per deg local X — INVERTED on
// this clip, as in v3.37/v3.38 (there -0.996): local +X rotates the face
// DOWN, so a world LIFT takes NEGATIVE local X. Cross-coupling to yaw
// +0.169 deg per deg local X. YAW (local Y): slope +1.036 deg world per
// deg local Y — NOT inverted, local +Y maps 1:1 to world yaw. Cross-
// coupling to pitch +0.176 deg per deg local Y.
// The two axes are COUPLED (~0.17 cross each way — the head's local
// frame sits ~10 deg off the world axes), so the constants were solved
// as a 2x2 system, not independently: wanted world moves from baseline
// are pitch +10.2 deg (to -10) and yaw +19.6 deg (to 0). Solving
//   -0.95*dX + 0.176*dY = +10.18
//   +0.169*dX + 1.036*dY = +19.60
// gives dX = -7.0, dY = +20.1 — i.e. pitch lift -7 deg TOTAL (local X)
// and yaw damp +28 deg TOTAL (local Y, was +8). NOTE the pitch value is
// NOT -10.6: the extra +20 deg of yaw damp itself lifts the pitch by
// ~+3.5 deg through the cross-coupling, so -7 deg of local X is enough.
// Baking -10 deg of pitch lift instead would overshoot to ~-6.6 deg.
// KNOB: if the live head still reads off, change these two values; the
// 50/50 Neck/Head split stays. runFwd ONLY — see the gate in
// updateSurvivorKinematics.
// SIGN WARNINGS — DO NOT "FIX" EITHER: the pitch lift MUST stay
// NEGATIVE (local -X = world lift; +X pushes the face DOWN, v3.37
// proved +14 deg drove the world pitch to -37.4 deg) and the yaw damp
// MUST stay POSITIVE (local +Y = world +yaw 1:1).
const _RUN_HEAD_YAW_DAMP = THREE.MathUtils.degToRad(+28);
const _RUN_HEAD_PITCH_LIFT = THREE.MathUtils.degToRad(-7);

class PlayerOperator {
  constructor(scene, camera) {
    this.scene = scene;
    this.camera = camera;

    // Movement & Physics
    this.position = new THREE.Vector3(0, 0, 0);
    this.velocity = new THREE.Vector3(0, 0, 0);
    this.velocityY = 0;
    this.isGrounded = true;
    this.currentGroundY = 0;
    this.radius = 0.42;

    // v3.39 (Stage 2): walkSpeed = the runFwd clip's MEASURED natural
    // speed (2.06 — retargeted 31f 8-way walk forward), never hardcoded
    // — 1.17 was the v3.39 Stage-1 walkWaist clip's measured value.
    // (User rule 2026-11-28: speed is set FROM the clip's measurement.)
    this.walkSpeed = 2.06;
    this.sprintSpeed = 5.8;
    this.adsSpeed = 1.6;
    // v3.36: crouch keeps its v3.35 absolute speed (1.39) — it must not
    // inherit the new run speed (walkSpeed * 0.58 would be 2.55, and the
    // crouch clip (natural 2.0) would slide forward at ts 1.28).
    this.crouchSpeed = 1.39;

    this.acceleration = 48.0;
    this.friction = 16.0;
    this.gravity = 25.0;
    this.jumpForce = 7.2;

    // Vitals & Stamina
    this.maxHp = 100;
    this.hp = 100;
    this.maxStamina = 100;
    this.stamina = 100;
    this.staminaDrain = 24.0;
    this.staminaRecover = 32.0;
    this.staminaDepleted = false;
    // v3.18 — player death flow: isDying is set by ZombieManager the frame
    // HP hits 0; the death animation plays first and the game-over popup
    // only shows after it (see updateSurvivorKinematics death branch).
    this.isDying = false;
    this.isDead = false;
    this._deathTimer = 0;
    this._deathOverlayShown = false;
    // v3.18 — hit-reaction one-shot: _hitReactT ticks down only while the
    // kinematics branch is actually playing the clip.
    this._hitReactT = 0;
    this._hitReactClip = 'hitReaction';

    // State Flags
    this.isSprinting = false;
    this.isAiming = false;
    this.aimToggled = false; // scope toggle state (tap to enter/exit scope)
    this._prevRightHeld = false; // rising-edge detector for the scope toggle
    this.isCrouching = false;
    this.isInvulnerable = false;
    this.moveState = 'COMBAT READY';
    this.cameraMode = 'THIRD_PERSON';
    this.isMoving = false;
    this.moveDir = new THREE.Vector3();

    // Weapon & Ammo
    this.maxClip = 30;
    this.ammoClip = 30;
    this.ammoReserve = 180;
    this.fireRate = 0.11;
    this.fireTimer = 0;
    this.isReloading = false;
    this.recoilOffset = 0;
    this.recoilRot = 0;

    this.footstepTimer = 0;
    this.breathTimer = 0;
    this.walkTimer = 0;
    this.aimTarget = new THREE.Vector3(0, 0, 0);
    this.aimAngle = 0;
    this.laserColor = 0x00ff66;

    // Active projectiles & casings
    this.activeTracers = [];
    this.activeCasings = [];
    this.activeSparks = [];
    this._shotRaycaster = new THREE.Raycaster();
    this._shotRaycaster.far = 80;

    // Weapon Location: 'HAND' or 'BACK'
    this.weaponLocation = 'HAND';
    this.userWeaponPreference = 'HAND';
    this.isHolstering = false;
    this.holsterTimer = 0.0;
    this.holsterDuration = 0.44;
    this.holsterAction = 'HOLSTER'; // 'HOLSTER' (to back) or 'DRAW' (to hand)
    this.holsterSwapped = false;
    this._gunHandBlend = 0; // v3.28: 0 = face-aligned barrel, 1 = clip hand-line
    this._gunYawBlend = 0; // v3.34: 0 = face-aligned barrel, 1 = yaw-only hand line (sprint)
    this._gunYawQuat = null; // v3.34: last yaw-only target quat (held while the blend decays)
    // v3.40: hand-line pitch low-pass state (see _computeGunTargetQuat).
    // _gunHandPitchSm = smoothed pitch (rad) of the grip->LH direction,
    // null = uninitialised (re-seeds on the next trusted frame). Tau 0.10 s
    // attenuates the ~2 Hz gait bob without lagging turns (yaw untouched).
    // Set _gunHandPitchTau = 0 to disable the smoothing (probe A/B).
    this._gunHandPitchSm = null;
    this._gunHandPitchTau = 0.10;
    this._gunHandPitchRaw = null; // v3.40 diagnostic: raw hand-line pitch (rad)
    // v3.29 release-twist guard: blend back to the hand line ONLY when
    // the active clip is a valid two-handed grip clip that has been
    // playing long enough, and not during/just after a hit reaction.
    this._gunClipAge = 0; // seconds since the current action started
    this._gunPostHitT = 0; // face-aligned hold after a hit reaction ends
    // v3.30 left-hand IK: closed-loop two-bone IK drives the left arm
    // onto the handguard every frame (sprint / ADS) so the gun stays
    // face-aligned while the hand grips. The v3.29 fixed-angle pin
    // could not track the bobbing gun (sprint LH gap 0.21-0.40 m,
    // probe probe_sprint_lh_ik.json) — the IK solves shoulder+elbow
    // from the live grip-marker position, so any gun model works by
    // moving its marker (see _lhGripMarker, next to tpRifle).
    this._lhPinActive = false; // kept name: the gun solver reads it
    this._lhIkWeight = 0; // 0 = clip pose, 1 = full IK; ramps at 5/s
    // v4.08 M416 skin/scope select (menu LOADOUT), localStorage me save.
    this._gunSkinUniform = { value: 0 };
    this._gunTimeUniform = { value: 0 };
    this._gunSkinId = 0; this._gunScopeKey = 'reddot';
    try {
      const _sk = parseInt(localStorage.getItem('outbreak_gun_skin') || '0', 10);
      if (_sk >= 0 && _sk <= 5) this._gunSkinId = _sk;
      const _sc = localStorage.getItem('outbreak_gun_scope');
      if (['none','reddot','x2','x4'].includes(_sc)) this._gunScopeKey = _sc;
    } catch (e) {}
    this._gunSkinUniform.value = this._gunSkinId;
    this._gunScopes = {}; this._gunScopesFp = {}; this._m416LoadStarted = false;
    this._m416Installed = false; this._m416PartsSettled = 0; // v4.12 loading gate
    // v3.39 Stage 2: run head damp blend (see _RUN_HEAD_YAW_DAMP /
    // _RUN_HEAD_PITCH_LIFT) — 0 = clip pose, 1 = full +28 deg yaw damp
    // + -7 deg pitch lift, both measured live on the retargeted 31f
    // walk-forward clip (pitch local X INVERTED, yaw local Y 1:1,
    // ~0.17 cross-coupling each way, solved as a 2x2 system).
    // Ramps at 5/s both ways and snaps to 0 only when dead/dying —
    // never snaps on a plain runFwd exit, or the head pops (see
    // updateSurvivorKinematics).
    this._runHeadLiftW = 0;

    // Combat & Stunts System
    this.timeScale = 1.0;

    // 1. Directional Max Payne Shootdodge Dive
    this.isShootdodging = false;
    this.shootdodgeTimer = 0.0;
    this.shootdodgeDuration = 1.65;
    this.shootdodgeDir = new THREE.Vector3();
    this.shootdodgeType = 'FORWARD'; // 'LEFT', 'RIGHT', 'FORWARD', 'BACKWARD'

    // 2. Prince of Persia Crouch Roll
    this.isRolling = false;
    this.rollTimer = 0.0;
    this.rollDuration = 0.65;
    this.rollDir = new THREE.Vector3();

    // 3. Martial Arts Kick (Stationary K)
    this.isKicking = false;
    this.kickTimer = 0.0;
    this.kickDuration = 0.52;

    // 4. Directional Flying Dropkick (WASD + K)
    this.isDropkicking = false;
    this.dropkickTimer = 0.0;
    this.dropkickDuration = 0.78;
    this.dropkickDir = new THREE.Vector3();

    // 5. Prince of Persia Side Wall Run (WASD + Space near wall)
    this.isWallRunning = false;
    this.wallRunTimer = 0.0;
    this.wallRunDuration = 1.65;
    this.wallRunSide = 'LEFT'; // 'LEFT' or 'RIGHT'
    this.wallRunDir = new THREE.Vector3();
    this.activeWallObs = null;

    // 6. Prince of Persia Front Wall Run & Backflip (Facing wall + Space)
    this.isWallBackflipping = false;
    this.wallFlipTimer = 0.0;
    this.wallFlipDuration = 1.35;
    this.wallNormal = new THREE.Vector3();

    // Single-Fire Edge Trigger Flags
    this._kickConsumed = false;
    this._spaceConsumed = false;
    this._rollConsumed = false;
    this._altConsumed = false;
    this._qConsumed = false;
    this._eConsumed = false;

    // Idle & Melee Combat
    this.idleTimer = 0.0;
    this.isPunching = false;
    this.punchTimer = 0.0;
    this.punchDuration = 0.28;
    this.punchCombo = 0;
    this.boxingCombatTimer = 0.0; // 5s timer for boxing guard after punch
    // v3.27 PUNCH SEQUENCE: armed-E punch chains HOLSTER -> PUNCH -> DRAW
    // so the gun reliably goes to the back, the punch swings, and the gun
    // is drawn back into the hand. null = no sequence running.
    this._punchSeq = null;
    // v3.29 Mixamo combat: the current punch/kick plays a real mocap
    // clip (not the procedural override) — section 1 must hold the clip
    // instead of fading back to locomotion.
    this._punchUseMocap = false;
    this._kickUseMocap = false;
    // v3.29 strike timing: mocap damage lands when the strike lands
    // (mid-clip), not at the button press.
    this._meleeStrikeT = 0;
    this._meleeStrikeDone = false;
    this.kickCombo = 0; // 0 = Push snap kick, 1 = High neck roundhouse
    this.dropkickType = 'FORWARD'; // 'FORWARD', 'SIDE', 'BACKWARD'

    this.initRootGroup();
    this.buildFirstPersonWeaponRig();
    this.initLaserSight();
    this.buildProfessionalOperator();
    // v3.22: Leon's GLB + animations load on demand (beginLoading), NOT
    // at construction — the menu shows first and the initial download
    // stays small. The procedural operator renders until Leon loads.
    this._survivorLoadStarted = false;
    this._stuntAnimsStarted = false;
  }

  // v3.22 — start loading Leon (GLB + textures + ESSENTIAL animations).
  // Called from the menu START flow; safe to call twice.
  beginLoading() {
    if (this._survivorLoadStarted) return;
    this._survivorLoadStarted = true;
    this.loadSurvivorCharacter();
    this.loadM416(); // v4.08 gun+scopes bhi loading screen par hi
  }

  initRootGroup() {
    this.mesh = new THREE.Group();
    this.scene.add(this.mesh);
    this.hitFlinchT = 0; // seconds left on the damage flinch lean
    // NOTE: the old fake "blob shadow" (a black CircleGeometry decal under
    // Leon) is REMOVED — it read as a flat black disc, not a real shadow,
    // and it cost a draw call. The real shadow now comes from the moonlight
    // directional shadow map (the model's own cast shadow).
  }

  // =========================================================================
  // HIGH-DETAIL PROFESSIONAL PROCEDURAL HUMANOID OPERATOR
  // =========================================================================
  buildProfessionalOperator() {
    this.operatorGroup = new THREE.Group();
    this.operatorGroup.name = 'ProfessionalOperator';

    // Rich, professional military PBR materials
    // v3.29: brightened to Leon's palette (brown jacket, mid-grey plates,
    // tan gloves) so the placeholder operator is NEVER a black silhouette
    // if Leon's model fails to load (it renders until Leon loads).
    const matSuit = new THREE.MeshStandardMaterial({ color: 0x6e4a2e, roughness: 0.68, metalness: 0.12 });
    const matArmor = new THREE.MeshStandardMaterial({ color: 0x565b66, roughness: 0.40, metalness: 0.28 });
    const matPouches = new THREE.MeshStandardMaterial({ color: 0x6e5e48, roughness: 0.80, metalness: 0.05 });
    const matHelmet = new THREE.MeshStandardMaterial({ color: 0x4a4438, roughness: 0.35, metalness: 0.30 });
    const matVisor = new THREE.MeshStandardMaterial({ color: 0x00f0ff, emissive: 0x00b4cc, emissiveIntensity: 0.85, roughness: 0.18, metalness: 0.85 });
    const matChemlight = new THREE.MeshStandardMaterial({ color: 0x00ff66, emissive: 0x00ff66, emissiveIntensity: 1.5, roughness: 0.2 });
    const matBalaclava = new THREE.MeshStandardMaterial({ color: 0x3a3f45, roughness: 0.75 });
    const matSkin = new THREE.MeshStandardMaterial({ color: 0xc28d6c, roughness: 0.60 });
    const matBoots = new THREE.MeshStandardMaterial({ color: 0x3a2c22, roughness: 0.70, metalness: 0.15 });
    const matGloves = new THREE.MeshStandardMaterial({ color: 0x6e5e48, roughness: 0.55, metalness: 0.25 });
    const matGlovePalm = new THREE.MeshStandardMaterial({ color: 0x584a38, roughness: 0.85 });
    const matSteel = new THREE.MeshStandardMaterial({ color: 0x5a6472, roughness: 0.28, metalness: 0.88 });
    const matGold = new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.25, metalness: 0.85 });
    const matKnife = new THREE.MeshStandardMaterial({ color: 0x8a95a5, roughness: 0.20, metalness: 0.95 });
    const matScreen = new THREE.MeshBasicMaterial({ color: 0x00ff88 });

    // 1. ROOT JOINT: Pelvis / Hips (y = 0.95m above ground)
    this.hips = new THREE.Group();
    this.hips.position.set(0, 0.95, 0);
    this.operatorGroup.add(this.hips);

    // Anatomical Pelvis & Pants Waist (tall, overlapping into abdomen - ZERO GAP!)
    const pelvisGeo = new THREE.CylinderGeometry(0.175, 0.150, 0.28, 16);
    const pelvisMesh = new THREE.Mesh(pelvisGeo, matSuit);
    pelvisMesh.position.set(0, 0.02, 0);
    pelvisMesh.castShadow = true;
    this.hips.add(pelvisMesh);

    // High Inner Uniform Core (Rises up from hips deep into ribcage - Physically prevents any gap!)
    const innerTorsoGeo = new THREE.CylinderGeometry(0.188, 0.176, 0.32, 16);
    const innerTorsoMesh = new THREE.Mesh(innerTorsoGeo, matSuit);
    innerTorsoMesh.position.set(0, 0.09, 0);
    this.hips.add(innerTorsoMesh);

    // Flexible Waist Cummerbund / Inner Armor Layer (completely envelopes hip-to-spine transition)
    const waistGeo = new THREE.CylinderGeometry(0.190, 0.180, 0.28, 16);
    const waistMesh = new THREE.Mesh(waistGeo, matArmor);
    waistMesh.position.set(0, 0.06, 0);
    this.hips.add(waistMesh);

    // Heavy Tactical Combat Belt
    const beltGeo = new THREE.CylinderGeometry(0.192, 0.192, 0.10, 16);
    const beltMesh = new THREE.Mesh(beltGeo, matArmor);
    beltMesh.position.set(0, 0.05, 0);
    this.hips.add(beltMesh);

    // Rear Lumbar Protective Armor Guard on Belt (Covers lower back above belt - Zero gap in rear!)
    const lumbarPlate = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.065), matArmor);
    lumbarPlate.position.set(0, 0.09, -0.132);
    lumbarPlate.castShadow = true;
    this.hips.add(lumbarPlate);

    // AustriAlpin Cobra Metal Quick-Release Buckle
    const buckleMesh = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.046, 0.038), matSteel);
    buckleMesh.position.set(0, 0.05, 0.142);
    this.hips.add(buckleMesh);

    // Right Hip: Safariland Drop-Leg Holster with Glock 19 Sidearm
    const holsterGroup = new THREE.Group();
    holsterGroup.position.set(0.19, -0.05, 0.02);
    holsterGroup.rotation.z = -0.10;

    const holsterMesh = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.17, 0.090), matArmor);
    holsterMesh.castShadow = true;
    holsterGroup.add(holsterMesh);

    // Glock 19: Machined slide with front/rear serrations, polymer frame & magazine floorplate
    const sidearmSlide = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.042, 0.14), matSteel);
    sidearmSlide.position.set(0, 0.065, 0.01);
    const sidearmGrip = new THREE.Mesh(new THREE.BoxGeometry(0.030, 0.082, 0.045), matArmor);
    sidearmGrip.position.set(0, 0.02, -0.04);
    sidearmGrip.rotation.x = -0.28;
    const sidearmMagPlate = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.015, 0.048), matSteel);
    sidearmMagPlate.position.set(0, -0.025, -0.055);
    sidearmMagPlate.rotation.x = -0.28;
    holsterGroup.add(sidearmSlide, sidearmGrip, sidearmMagPlate);
    this.hips.add(holsterGroup);

    // Left Hip: Double 9mm Pistol Mag Pouches & Tactical IFAK Trauma Medical Kit
    const pistolMagPouch = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.10, 0.075), matPouches);
    pistolMagPouch.position.set(-0.185, 0.05, 0.04);
    const ifakPouch = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.12, 0.090), matPouches);
    ifakPouch.position.set(-0.19, 0.03, -0.04);
    const ifakTab = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.035, 0.015), matChemlight);
    ifakTab.position.set(-0.21, 0.04, -0.04);
    this.hips.add(pistolMagPouch, ifakPouch, ifakTab);

    // Rear Hip: Roll-Up Cordura Dump Pouch
    const dumpPouch = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.11, 0.065), matPouches);
    dumpPouch.position.set(0, 0.02, -0.165);
    this.hips.add(dumpPouch);

    // 2. LOWER SPINE JOINT (Abdomen)
    this.spine = new THREE.Group();
    this.spine.position.set(0, 0.05, 0);
    this.hips.add(this.spine);

    // Deep Abdomen Cylinder starting well below the belt line and extending into ribcage
    const abdoGeo = new THREE.CylinderGeometry(0.208, 0.188, 0.32, 16);
    const abdoMesh = new THREE.Mesh(abdoGeo, matSuit);
    abdoMesh.position.set(0, 0.06, 0);
    abdoMesh.castShadow = true;
    this.spine.add(abdoMesh);

    // 3. UPPER CHEST JOINT (Ribcage & Plate Carrier)
    this.chest = new THREE.Group();
    this.chest.position.set(0, 0.15, 0);
    this.spine.add(this.chest);

    // Dedicated Two-Handed Forward Weapon Socket Rig on Chest (Holds M4A1 in front of chest!)
    this.tpRifleRig = new THREE.Group();
    this.tpRifleRig.name = 'ChestRifleRig';
    this.tpRifleRig.position.set(0.09, 0.04, 0.24);
    this.chest.add(this.tpRifleRig);

    // Athletic V-Taper Torso
    const chestGeo = new THREE.CylinderGeometry(0.230, 0.195, 0.26, 16);
    const chestMesh = new THREE.Mesh(chestGeo, matSuit);
    chestMesh.position.set(0, 0.125, 0);
    chestMesh.castShadow = true;
    this.chest.add(chestMesh);

    // Crye Precision JPC 2.0 Tactical Plate Carrier (Front & Back Multi-Curve Ballistic Plates)
    const frontPlate = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.34, 0.070), matArmor);
    frontPlate.position.set(0, 0.10, 0.115);
    frontPlate.castShadow = true;

    // Extended Back Plate reaching deeply down over lower back (overlaps lumbar plate & belt - ZERO GAP!)
    const backPlate = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.38, 0.065), matArmor);
    backPlate.position.set(0, 0.07, -0.115);
    backPlate.castShadow = true;
    this.chest.add(frontPlate, backPlate);

    // Left and Right Elastic Cummerbund Panels with MOLLE Webbing
    for (let side of [-0.155, 0.155]) {
      const cummerbund = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.18, 0.22), matArmor);
      cummerbund.position.set(side, 0.05, 0);
      this.chest.add(cummerbund);
    }

    // Emergency Evacuation Drag Handle on Upper Rear Plate Carrier
    const dragHandle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.025, 0.035), matPouches);
    dragHandle.position.set(0, 0.27, -0.13);
    this.chest.add(dragHandle);

    // 3x 5.56 PMAG Magazine Pouches on Front Plate with Visible Brass Cartridge Tips!
    for (let p = -1; p <= 1; p++) {
      const pmagPouch = new THREE.Mesh(new THREE.BoxGeometry(0.080, 0.15, 0.052), matPouches);
      pmagPouch.position.set(p * 0.090, 0.10, 0.155);
      pmagPouch.castShadow = true;

      // Realistic 5.56 PMAG Magazine Body
      const magBase = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.040, 0.045), matArmor);
      magBase.position.set(p * 0.090, 0.18, 0.155);

      // Visible Golden Brass Cartridge Tip
      const brassTip = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.028, 8), matGold);
      brassTip.position.set(p * 0.090, 0.205, 0.155);
      this.chest.add(pmagPouch, magBase, brassTip);
    }

    // Glowing Neon-Green Tactical Chemlight Stick Clipped to Front MOLLE Loop
    const chemlight = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.14, 8), matChemlight);
    chemlight.position.set(0.11, 0.18, 0.16);
    chemlight.rotation.set(0, 0, 0.22);
    this.chest.add(chemlight);

    // Inverted Tactical Combat Dagger in Kydex Sheath on Upper Left Shoulder Strap
    const daggerSheath = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.14, 0.025), matArmor);
    daggerSheath.position.set(-0.115, 0.22, 0.14);
    daggerSheath.rotation.z = 0.15;
    const daggerHilt = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.010, 0.08, 6), matArmor);
    daggerHilt.position.set(-0.125, 0.13, 0.15);
    daggerHilt.rotation.z = 0.15;
    this.chest.add(daggerSheath, daggerHilt);

    // Left Chest: Tactical Admin Zipper Pouch with Velcro Unit Badge
    const adminPouch = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.070, 0.032), matArmor);
    adminPouch.position.set(-0.085, 0.21, 0.15);
    this.chest.add(adminPouch);

    // Upper Back: Military Harris Radio with Flexible Whip Antenna
    const radioMesh = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.16, 0.058), matArmor);
    radioMesh.position.set(-0.095, 0.16, -0.155);
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.003, 0.44, 6), matSteel);
    antenna.position.set(-0.115, 0.39, -0.165);
    antenna.rotation.z = -0.14;
    this.chest.add(radioMesh, antenna);

    // Back Sling Socket (Mounted diagonally across upper back armor plate - clearly & prominently visible in 3rd person!)
    this.backSlingSocket = new THREE.Group();
    this.backSlingSocket.name = 'ProBackSlingSocket';
    this.backSlingSocket.position.set(0.04, 0.10, -0.19);
    this.backSlingSocket.rotation.set(-1.63, -0.47, 1.48);
    this.chest.add(this.backSlingSocket);

    // 4. NECK & HEAD JOINTS
    this.neck = new THREE.Group();
    this.neck.position.set(0, 0.26, 0.02);
    this.chest.add(this.neck);

    const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.070, 0.080, 0.095, 12), matSkin);
    neckMesh.position.set(0, 0.045, 0);
    this.neck.add(neckMesh);

    this.head = new THREE.Group();
    this.head.position.set(0, 0.095, 0);
    this.neck.add(this.head);

    // Sculpted Head Core with Balaclava Hood
    const headCore = new THREE.Mesh(new THREE.SphereGeometry(0.118, 16, 14), matBalaclava);
    headCore.scale.set(0.92, 1.15, 1.05);
    headCore.position.set(0, 0.10, 0);
    headCore.castShadow = true;
    this.head.add(headCore);

    // Balaclava Eye Opening Revealing Skin & Focused Brow
    const eyeOpening = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.038, 0.06), matSkin);
    eyeOpening.position.set(0, 0.11, 0.09);
    this.head.add(eyeOpening);

    // Ops-Core FAST High-Cut Maritime Ballistic Combat Helmet
    const helmetGroup = new THREE.Group();
    helmetGroup.position.set(0, 0.125, 0.0);

    const helmetDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.128, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.58),
      matHelmet
    );
    helmetDome.position.set(0, 0.02, -0.01);
    helmetDome.castShadow = true;
    helmetGroup.add(helmetDome);

    // Wilcox L4 G24 Night Vision Shroud on Helmet Forehead
    const nvgMount = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.048, 0.020), matSteel);
    nvgMount.position.set(0, 0.045, 0.120);
    helmetGroup.add(nvgMount);

    // ARC Accessory Side Rails on Left & Right Temples
    for (let side of [-0.122, 0.122]) {
      const arcRail = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.025, 0.12), matArmor);
      arcRail.position.set(side, 0.02, 0.02);
      helmetGroup.add(arcRail);
    }

    // Tactical LED Mini-Flashlight Mounted on Right Helmet Rail
    const helmetLight = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.055, 8), matSteel);
    helmetLight.rotation.x = Math.PI / 2;
    helmetLight.position.set(0.135, 0.025, 0.06);
    helmetGroup.add(helmetLight);

    // Counterweight / Battery Pack Pouch on Rear of Helmet
    const batteryPouch = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.045, 0.035), matPouches);
    batteryPouch.position.set(0, 0.03, -0.125);
    helmetGroup.add(batteryPouch);

    // Luminescent Panoramic Tactical HUD Visor Goggles
    const visorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.048, 0.040), matArmor);
    visorFrame.position.set(0, -0.015, 0.118);
    const visorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.152, 0.038, 0.042), matVisor);
    visorMesh.position.set(0, -0.015, 0.120);
    helmetGroup.add(visorFrame, visorMesh);

    // Comms Headset: Peltor ComTac Ear Defenders with Boom Mic
    for (let side of [-0.120, 0.120]) {
      const earCup = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.030, 10), matArmor);
      earCup.rotation.z = Math.PI / 2;
      earCup.position.set(side, -0.02, -0.01);
      helmetGroup.add(earCup);
    }
    const boomMic = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.13, 6), matSteel);
    boomMic.position.set(-0.085, -0.045, 0.085);
    boomMic.rotation.set(0.6, 0.4, 0);
    helmetGroup.add(boomMic);

    this.head.add(helmetGroup);

    // 5. RIGHT ARM & TWO-HANDED RIFLE SOCKET
    this.rightClavicle = new THREE.Group();
    this.rightClavicle.position.set(0.20, 0.18, 0.0);
    this.chest.add(this.rightClavicle);

    this.rightShoulder = new THREE.Group();
    this.rightClavicle.add(this.rightShoulder);

    // Deltoid Shoulder Pad with Tactical Flag Velcro Patch
    const rShoulderMesh = new THREE.Mesh(new THREE.SphereGeometry(0.076, 12, 10), matSuit);
    rShoulderMesh.position.set(0.02, -0.02, 0);
    const rPatch = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.045, 0.065), matPouches);
    rPatch.position.set(0.085, -0.02, 0);
    this.rightShoulder.add(rShoulderMesh, rPatch);

    const rUpperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.049, 0.24, 12), matSuit);
    rUpperArm.position.set(0.02, -0.14, 0);
    rUpperArm.castShadow = true;
    this.rightShoulder.add(rUpperArm);

    this.rightElbow = new THREE.Group();
    this.rightElbow.position.set(0.02, -0.26, 0);
    this.rightShoulder.add(this.rightElbow);

    // Molded Hard-Shell Tactical Elbow Guard
    const rElbowPad = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.085, 0.045), matArmor);
    rElbowPad.position.set(0, -0.02, -0.035);
    this.rightElbow.add(rElbowPad);

    const rForearmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.041, 0.22, 12), matSuit);
    rForearmMesh.position.set(0, -0.11, 0);
    rForearmMesh.castShadow = true;
    this.rightElbow.add(rForearmMesh);

    this.rightWrist = new THREE.Group();
    this.rightWrist.position.set(0, -0.22, 0);
    this.rightElbow.add(this.rightWrist);

    // Articulated Right Tactical Assault Glove with 5 Defined Fingers & Knuckles
    const rGlovePalm = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.075, 0.048), matGloves);
    rGlovePalm.position.set(0, -0.035, 0.01);

    // Hard-Shell Carbon-Fiber Knuckle Guard
    const rKnuckleGuard = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.022, 0.024), matArmor);
    rKnuckleGuard.position.set(0, -0.022, 0.034);

    // 1. Articulated Thumb (2 segments, opposes fingers around pistol grip)
    const rThumbGroup = new THREE.Group();
    rThumbGroup.position.set(-0.032, -0.028, 0.018);
    rThumbGroup.rotation.set(0.2, 0.4, -0.4);
    const rThumbBase = new THREE.Mesh(new THREE.BoxGeometry(0.020, 0.032, 0.022), matGlovePalm);
    rThumbBase.position.set(0, -0.014, 0);
    const rThumbTip = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.026, 0.020), matGloves);
    rThumbTip.position.set(0, -0.036, 0.005);
    rThumbTip.rotation.x = -0.35;
    rThumbGroup.add(rThumbBase, rThumbTip);

    // 2. Index Finger (Trigger Finger curled into trigger guard around trigger!)
    const rIndexGroup = new THREE.Group();
    rIndexGroup.position.set(-0.022, -0.065, 0.015);
    const rIndexPhalanx = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.028, 0.018), matGloves);
    rIndexPhalanx.position.set(0, -0.012, 0);
    const rIndexTip = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.024, 0.016), matGlovePalm);
    rIndexTip.position.set(0, -0.028, 0.008);
    rIndexTip.rotation.x = -0.65; // Curled around trigger!
    rIndexGroup.add(rIndexPhalanx, rIndexTip);

    // 3. Middle Finger (Curled tightly around front of pistol grip)
    const rMiddleGroup = new THREE.Group();
    rMiddleGroup.position.set(-0.007, -0.068, 0.014);
    const rMidPhalanx = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.030, 0.018), matGloves);
    rMidPhalanx.position.set(0, -0.013, 0);
    const rMidTip = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.024, 0.016), matGlovePalm);
    rMidTip.position.set(0, -0.030, 0.008);
    rMidTip.rotation.x = -0.85; // Tightly gripping
    rMiddleGroup.add(rMidPhalanx, rMidTip);

    // 4. Ring Finger (Wrapped around pistol grip)
    const rRingGroup = new THREE.Group();
    rRingGroup.position.set(0.008, -0.066, 0.013);
    const rRingPhalanx = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.028, 0.018), matGloves);
    rRingPhalanx.position.set(0, -0.012, 0);
    const rRingTip = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.022, 0.016), matGlovePalm);
    rRingTip.position.set(0, -0.028, 0.008);
    rRingTip.rotation.x = -0.85;
    rRingGroup.add(rRingPhalanx, rRingTip);

    // 5. Pinky Finger (Wrapped around lower pistol grip)
    const rPinkyGroup = new THREE.Group();
    rPinkyGroup.position.set(0.022, -0.062, 0.012);
    const rPinkyPhalanx = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.024, 0.016), matGloves);
    rPinkyPhalanx.position.set(0, -0.010, 0);
    const rPinkyTip = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.020, 0.014), matGlovePalm);
    rPinkyTip.position.set(0, -0.024, 0.007);
    rPinkyTip.rotation.x = -0.85;
    rPinkyGroup.add(rPinkyPhalanx, rPinkyTip);

    this.rightWrist.add(rGlovePalm, rKnuckleGuard, rThumbGroup, rIndexGroup, rMiddleGroup, rRingGroup, rPinkyGroup);
    this.rFingers = [rThumbGroup, rIndexGroup, rMiddleGroup, rRingGroup, rPinkyGroup];

    // Primary Hand Weapon Socket attached directly into Right Palm (PHYSICALLY ATTACHED - ZERO FLOAT!)
    this.rightHandSocket = new THREE.Group();
    this.rightHandSocket.name = 'ProRifleHandSocket';
    this.rightHandSocket.position.set(-0.01, -0.045, 0.02);
    this.rightHandSocket.rotation.set(1.54, -0.05, -0.15);
    this.rightWrist.add(this.rightHandSocket);

    // 6. LEFT ARM & FORWARD HANDGUARD GRIP
    this.leftClavicle = new THREE.Group();
    this.leftClavicle.position.set(-0.20, 0.18, 0.0);
    this.chest.add(this.leftClavicle);

    this.leftShoulder = new THREE.Group();
    this.leftClavicle.add(this.leftShoulder);

    const lShoulderMesh = new THREE.Mesh(new THREE.SphereGeometry(0.076, 12, 10), matSuit);
    lShoulderMesh.position.set(-0.02, -0.02, 0);
    const lPatch = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.045, 0.065), matPouches);
    lPatch.position.set(-0.085, -0.02, 0);
    this.leftShoulder.add(lShoulderMesh, lPatch);

    const lUpperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.049, 0.24, 12), matSuit);
    lUpperArm.position.set(-0.02, -0.14, 0);
    lUpperArm.castShadow = true;
    this.leftShoulder.add(lUpperArm);

    this.leftElbow = new THREE.Group();
    this.leftElbow.position.set(-0.02, -0.26, 0);
    this.leftShoulder.add(this.leftElbow);

    const lElbowPad = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.085, 0.045), matArmor);
    lElbowPad.position.set(0, -0.02, -0.035);
    this.leftElbow.add(lElbowPad);

    const lForearmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.041, 0.22, 12), matSuit);
    lForearmMesh.position.set(0, -0.11, 0);
    lForearmMesh.castShadow = true;
    this.leftElbow.add(lForearmMesh);

    // Tactical GPS Smartwatch on Left Forearm with Illuminated Green Display
    const smartWatchBody = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.038, 0.056), matArmor);
    smartWatchBody.position.set(0, -0.16, 0.032);
    const smartWatchScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.026, 0.026), matScreen);
    smartWatchScreen.position.set(0, -0.16, 0.061);
    this.leftElbow.add(smartWatchBody, smartWatchScreen);

    this.leftWrist = new THREE.Group();
    this.leftWrist.position.set(0, -0.22, 0);
    this.leftElbow.add(this.leftWrist);

    // Articulated Left Tactical Assault Glove with 5 Defined Fingers wrapped around Foregrip
    const lGlovePalm = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.075, 0.048), matGloves);
    lGlovePalm.position.set(0, -0.035, 0.01);

    const lKnuckleGuard = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.022, 0.024), matArmor);
    lKnuckleGuard.position.set(0, -0.022, 0.034);

    // Left Thumb (Wrapped over top of handguard / rail)
    const lThumbGroup = new THREE.Group();
    lThumbGroup.position.set(0.032, -0.028, 0.018);
    lThumbGroup.rotation.set(0.2, -0.4, 0.4);
    const lThumbBase = new THREE.Mesh(new THREE.BoxGeometry(0.020, 0.032, 0.022), matGlovePalm);
    lThumbBase.position.set(0, -0.014, 0);
    const lThumbTip = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.026, 0.020), matGloves);
    lThumbTip.position.set(0, -0.036, 0.005);
    lThumbTip.rotation.x = -0.35;
    lThumbGroup.add(lThumbBase, lThumbTip);

    // Left 4 Fingers (Curled firmly around the front handguard / angled foregrip)
    const lFingerList = [lThumbGroup];
    for (let f = 0; f < 4; f++) {
      const fX = -0.022 + f * 0.0145;
      const fingerGroup = new THREE.Group();
      fingerGroup.position.set(fX, -0.065, 0.014);
      const phalanx = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.028, 0.017), matGloves);
      phalanx.position.set(0, -0.012, 0);
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.024, 0.015), matGlovePalm);
      tip.position.set(0, -0.028, 0.008);
      tip.rotation.x = -0.90; // Wrapped tightly around handguard!
      fingerGroup.add(phalanx, tip);
      this.leftWrist.add(fingerGroup);
      lFingerList.push(fingerGroup);
    }
    this.lFingers = lFingerList;

    this.leftWrist.add(lGlovePalm, lKnuckleGuard, lThumbGroup);

    // 7. RIGHT LEG (Crye G3 Tactical Cargo Pants, Knee Pad & Salomon Assault Boots)
    this.rightHip = new THREE.Group();
    this.rightHip.position.set(0.115, -0.05, 0.0);
    this.hips.add(this.rightHip);

    this.rightThigh = new THREE.Group();
    this.rightHip.add(this.rightThigh);

    const rThighMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.084, 0.070, 0.38, 14), matSuit);
    rThighMesh.position.set(0, -0.19, 0);
    rThighMesh.castShadow = true;
    this.rightThigh.add(rThighMesh);

    // Cargo Pocket on Outside of Right Thigh
    const rCargoPocket = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.12, 0.095), matPouches);
    rCargoPocket.position.set(0.085, -0.18, 0);
    this.rightThigh.add(rCargoPocket);

    this.rightKnee = new THREE.Group();
    this.rightKnee.position.set(0, -0.38, 0);
    this.rightThigh.add(this.rightKnee);

    // AirFlex Anatomical Hard-Shell Knee Pad with Dual Retention Straps
    const rKneePad = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.13, 0.065), matArmor);
    rKneePad.position.set(0, -0.02, 0.070);
    const rKneePlate = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.085, 0.020), matSteel);
    rKneePlate.position.set(0, -0.02, 0.105);
    this.rightKnee.add(rKneePad, rKneePlate);

    const rShinMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.056, 0.36, 14), matSuit);
    rShinMesh.position.set(0, -0.18, 0);
    rShinMesh.castShadow = true;
    this.rightKnee.add(rShinMesh);

    this.rightAnkle = new THREE.Group();
    this.rightAnkle.position.set(0, -0.36, 0);
    this.rightKnee.add(this.rightAnkle);

    // Salomon Quest 4D GTX High-Top Assault Boots with Deep-Lugged Vibram Soles
    const rBootFoot = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.095, 0.22), matBoots);
    rBootFoot.position.set(0, -0.045, 0.05);
    rBootFoot.castShadow = true;
    const rBootSole = new THREE.Mesh(new THREE.BoxGeometry(0.098, 0.032, 0.24), matArmor);
    rBootSole.position.set(0, -0.095, 0.05);
    const rToeCap = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.045, 0.065), matArmor);
    rToeCap.position.set(0, -0.065, 0.145);
    this.rightAnkle.add(rBootFoot, rBootSole, rToeCap);

    // 8. LEFT LEG
    this.leftHip = new THREE.Group();
    this.leftHip.position.set(-0.115, -0.05, 0.0);
    this.hips.add(this.leftHip);

    this.leftThigh = new THREE.Group();
    this.leftHip.add(this.leftThigh);

    const lThighMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.084, 0.070, 0.38, 14), matSuit);
    lThighMesh.position.set(0, -0.19, 0);
    lThighMesh.castShadow = true;
    this.leftThigh.add(lThighMesh);

    const lCargoPocket = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.12, 0.095), matPouches);
    lCargoPocket.position.set(-0.085, -0.18, 0);
    this.leftThigh.add(lCargoPocket);

    this.leftKnee = new THREE.Group();
    this.leftKnee.position.set(0, -0.38, 0);
    this.leftThigh.add(this.leftKnee);

    const lKneePad = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.13, 0.065), matArmor);
    lKneePad.position.set(0, -0.02, 0.070);
    const lKneePlate = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.085, 0.020), matSteel);
    lKneePlate.position.set(0, -0.02, 0.105);
    this.leftKnee.add(lKneePad, lKneePlate);

    const lShinMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.056, 0.36, 14), matSuit);
    lShinMesh.position.set(0, -0.18, 0);
    lShinMesh.castShadow = true;
    this.leftKnee.add(lShinMesh);

    this.leftAnkle = new THREE.Group();
    this.leftAnkle.position.set(0, -0.36, 0);
    this.leftKnee.add(this.leftAnkle);

    const lBootFoot = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.095, 0.22), matBoots);
    lBootFoot.position.set(0, -0.045, 0.05);
    lBootFoot.castShadow = true;
    const lBootSole = new THREE.Mesh(new THREE.BoxGeometry(0.098, 0.032, 0.24), matArmor);
    lBootSole.position.set(0, -0.095, 0.05);
    const lToeCap = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.045, 0.065), matArmor);
    lToeCap.position.set(0, -0.065, 0.145);
    this.leftAnkle.add(lBootFoot, lBootSole, lToeCap);

    // Build Detailed 3D M4A1 Tactical Carbine & Socket in Hand
    this.tpRifle = this.createDetailedM4A1(false);
    // v3.30 FRONT-GRIP MARKER: the single source of truth for where the
    // left palm goes. Gun-local (0, 0.09, 0.30): z = rearmost handguard
    // (tube spans z 0.28-0.60; v3.30 used the centre 0.44, but the
    // marker then sat 0.59-0.65 m from the left shoulder during sprint
    // — beyond the arm's 0.513 m reach, so the IK could not close the
    // gap). y = just under the handguard's bottom face (handguard
    // centre y 0.14, half-height 0.036) so the wrist sits below the
    // tube and the palm wraps up around it. LH->tube reads ~0.032 m
    // at the marker (target band 0.02-0.05 m, probe
    // probe_sprint_lh_ik.json).
    // SWAPPING GUN MODELS: move this marker to the new model's
    // handguard (same idea — just under its bottom face, rear end);
    // the IK puts the left hand on the new gun with no other change.
    this._lhGripMarker = new THREE.Object3D();
    this._lhGripMarker.name = 'LeftGripMarker';
    // v3.36: 0.30 is only the CONSTRUCTION default — _applyLeftHandIK
    // sets .z per state every frame (0.45 everywhere except ADS-walk and
    // firing runFwd/runFwdLeft/runBwdRight, which keep 0.30; see there
    // for the numbers).
    this._lhGripMarker.position.set(0, 0.09, 0.30);
    this.tpRifle.add(this._lhGripMarker);
    this.setWeaponLocation('HAND');

    this.mesh.add(this.operatorGroup);
  }

  // Switch weapon between Hand Socket and Back Sling Socket dynamically
  setWeaponLocation(location) {
    this.weaponLocation = location;
    if (!this.tpRifle) return;

    if (this.tpRifle.parent) {
      this.tpRifle.parent.remove(this.tpRifle);
    }

    // v3.29: the gun model is 1.32 local units long (stock z=-0.35 to
    // muzzle z=0.97), NOT 1.0 — scale 76.0 rendered it at 1.007 m
    // stock-to-muzzle. Net 63.6 in the x0.01 survivor hierarchy (0.636 in
    // the scale-1.0 operator) renders a true 0.84 m M4.
    // vanguard.fbx root has scale 0.01, so a child gun requires scale 63.6 to render at true 0.84m tactical scale.
    // Procedural operator root has scale 1.0, so gun scale is 0.636.
    const gunScale = this.isSurvivorLoaded ? 63.6 : 0.636;

    if (location === 'BACK') {
      const targetSocket = (this.isSurvivorLoaded && this.survivorBackSocket) ? this.survivorBackSocket : this.backSlingSocket;
      if (targetSocket) {
        targetSocket.add(this.tpRifle);
        this.tpRifle.position.set(0, 0, 0);
        this.tpRifle.rotation.set(0, 0, 0);
        this.tpRifle.scale.set(gunScale, gunScale, gunScale);
        this.tpRifle.visible = true;
      }
      if (window.soundEngine && window.soundEngine.playWeaponSling) {
        window.soundEngine.playWeaponSling();
      }
    } else { // 'HAND'
      const targetSocket = (this.isSurvivorLoaded && this.survivorHandSocket) ? this.survivorHandSocket : this.rightHandSocket;
      if (targetSocket) {
        targetSocket.add(this.tpRifle);
        this.tpRifle.position.set(0, 0, 0);
        this.tpRifle.rotation.set(0, 0, 0);
        this.tpRifle.scale.set(gunScale, gunScale, gunScale);
        this.tpRifle.visible = true;
      }
    }
  }

  // =========================================================================
  // OFFICIAL MIXAMO CHARACTER & MOCAP FBX ANIMATION ENGINE (LEON S. KENNEDY)
  // =========================================================================
  loadSurvivorCharacter() {
    this.isSurvivorLoaded = false;
    this.actions = {};
    this.activeAction = null;
    this.currentActionName = 'rifleIdle';
    this.survivorBaseY = 0.95;

    if (typeof THREE.FBXLoader === 'undefined') {
      console.warn('[Player] FBXLoader unavailable, keeping procedural operator active.');
      return;
    }

    const gltfLoader = (typeof THREE.GLTFLoader !== 'undefined') ? new THREE.GLTFLoader() : null;

    // Load ultra-optimized WebP PBR textures (Reduced from 10.8 MB to only 878 KB!)
    // v3.29 TEXTURE RESILIENCE: the old code loaded the diffuse with no
    // onError and no fallback — one failed/decode-failed texture left
    // Leon pure black forever. The material starts as jacket brown and
    // only turns white (map * color) once the diffuse actually arrives;
    // every texture retries 3x before giving up.
    const leonMaterial = new THREE.MeshStandardMaterial({
      color: 0x4a4238, // v3.52 neutral dark fallback — never orange/white/black
      roughness: 0.75,
      metalness: 0.15
    });
    leonMaterial.skinning = true;
    const texLoader = new THREE.TextureLoader();
    // v3.35 TEXTURE RESILIENCE: the v3.29 retry only fired on ERROR — a
    // silent stall (the v3.34 orange-Leon bug: the diffuse stalled, the
    // material stayed jacket-brown forever) never errored, so it never
    // retried. Every texture load now goes through the watchdog
    // (loadWithTimeout: 15 s per attempt, 3 attempts), and any texture
    // still missing is re-attempted every 15 s for the rest of the
    // session, so a stalled diffuse heals mid-match instead of leaving
    // Leon permanently orange. (Leon materials/colours are NOT changed
    // here — diagnosis proved they are correct as-is.)
    const LEON_TEX = [
      { key: 'diffuse', url: 'assets/leon_diffuse.webp', assign: (tex) => {
        // v3.29 sRGB FIX: the old line `if (diffMap.colorSpace !== undefined)
        // diffMap.colorSpace = THREE.SRGBColorSpace` is dead code in r128
        // (Texture has no colorSpace until r152) — the diffuse was sampled
        // as linear and rendered too dark. r128 API: texture.encoding.
        tex.encoding = THREE.sRGBEncoding;
        leonMaterial.map = tex;
        leonMaterial.color.set(0xffffff);
      } },
      { key: 'normal', url: 'assets/leon_normal.webp', assign: (tex) => { leonMaterial.normalMap = tex; } },
      { key: 'roughness', url: 'assets/leon_roughness.webp', assign: (tex) => { leonMaterial.roughnessMap = tex; } },
      { key: 'metallic', url: 'assets/leon_metallic.webp', assign: (tex) => { leonMaterial.metalnessMap = tex; } },
    ];
    this._leonTexSpecs = LEON_TEX;
    this._leonTexLoaded = {};
    this._leonTexLoading = {};
    const loadLeonTex = (spec) => {
      if (this._leonTexLoaded[spec.key] || this._leonTexLoading[spec.key]) return;
      this._leonTexLoading[spec.key] = true;
      loadWithTimeout(texLoader, spec.url, (tex) => {
        this._leonTexLoading[spec.key] = false;
        if (this._leonTexLoaded[spec.key]) return; // a parallel attempt already assigned it
        spec.assign(tex);
        leonMaterial.needsUpdate = true;
        this._leonTexLoaded[spec.key] = true;
      }, (err) => {
        this._leonTexLoading[spec.key] = false;
        console.warn('[Player] Texture ' + spec.url + ' failed after retries — keeping fallback, will retry on the timer');
      }, { timeoutMs: 15000, retries: 2, priority: (spec.key === 'diffuse' ? 2 : 3) }); // v3.59 only diffuse essential; other maps background, never hog queue
    };
    for (const spec of LEON_TEX) loadLeonTex(spec);
    // Post-match retry: every 15 s, re-attempt any Leon texture still
    // missing. Stops itself once all four are in. Cheap: a missing file
    // 404s fast, a stalled one is cut off by the watchdog.
    this._leonTexRetryTimer = setInterval(() => {
      const specs = this._leonTexSpecs;
      if (!specs) return;
      const missing = specs.filter((s) => !this._leonTexLoaded[s.key]);
      if (missing.length === 0) { clearInterval(this._leonTexRetryTimer); this._leonTexRetryTimer = null; return; }
      for (const spec of missing) loadLeonTex(spec);
    }, 6000); // v3.52 faster heal

    const setupLeonCharacter = (character) => {
      // v3.35: a late GLB success (from an abandoned attempt) must not
      // set the character up twice — the watchdog ignores it, but guard
      // here too, cheap insurance.
      if (this.isSurvivorLoaded) return;
      character.name = 'LeonSKennedy';
      character.scale.set(0.01, 0.01, 0.01);
      character.position.set(0, this.survivorBaseY, 0);
      character.rotation.set(0, 0, 0);

      character.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          child.material = leonMaterial;
        }
      });

      // Resolve Mixamo skeleton bones
      this.survivorModel = character;
      this.survivorRightHand = character.getObjectByName('mixamorigRightHand');
      this.survivorRightArm = character.getObjectByName('mixamorigRightArm');
      this.survivorRightForeArm = character.getObjectByName('mixamorigRightForeArm');
      this.survivorLeftHand = character.getObjectByName('mixamorigLeftHand');
      this.survivorLeftArm = character.getObjectByName('mixamorigLeftArm');
      this.survivorLeftForeArm = character.getObjectByName('mixamorigLeftForeArm');
      // v3.27: shoulders were NEVER captured — animateSurvivorPunch() and
      // animateSurvivorHolster() early-returned on the missing refs, so the
      // procedural punch/holster arm motion never rendered (the punch was a
      // no-op, the holster moved forearms only). Capture them so the
      // overrides actually drive the arms.
      this.survivorLeftShoulder = character.getObjectByName('mixamorigLeftShoulder');
      this.survivorRightShoulder = character.getObjectByName('mixamorigRightShoulder');
      this.survivorSpine = character.getObjectByName('mixamorigSpine');
      this.survivorSpine1 = character.getObjectByName('mixamorigSpine1');
      this.survivorSpine2 = character.getObjectByName('mixamorigSpine2');
      // v3.37: Neck/Head captured for the run head-yaw damp (see
      // _RUN_HEAD_YAW_DAMP) — no code wrote these bones before.
      this.survivorNeck = character.getObjectByName('mixamorigNeck');
      this.survivorHead = character.getObjectByName('mixamorigHead');
      this.survivorHips = character.getObjectByName('mixamorigHips');
      this.survivorLeftUpLeg = character.getObjectByName('mixamorigLeftUpLeg');
      this.survivorRightUpLeg = character.getObjectByName('mixamorigRightUpLeg');
      this.survivorLeftLeg = character.getObjectByName('mixamorigLeftLeg');
      this.survivorRightLeg = character.getObjectByName('mixamorigRightLeg');
      this.survivorLeftFoot = character.getObjectByName('mixamorigLeftFoot');
      this.survivorRightFoot = character.getObjectByName('mixamorigRightFoot');

      // Authentic Tactical Cargo Pants Scale (Balances heavy shearling jacket silhouette)
      if (this.survivorLeftUpLeg) this.survivorLeftUpLeg.scale.set(1.15, 1.0, 1.18);
      if (this.survivorRightUpLeg) this.survivorRightUpLeg.scale.set(1.15, 1.0, 1.18);
      if (this.survivorLeftLeg) this.survivorLeftLeg.scale.set(1.12, 1.0, 1.15);
      if (this.survivorRightLeg) this.survivorRightLeg.scale.set(1.12, 1.0, 1.15);

      // Create Hand Socket on Right Hand (Placed inside palm center)
      if (this.survivorRightHand) {
        this.survivorHandSocket = new THREE.Group();
        this.survivorHandSocket.name = 'SurvivorHandSocket';
        // True palm center inside mixamorigRightHand bone (matches rifle grip exactly)
        this.survivorHandSocket.position.set(0.5, 6.0, 0.5);
        this.survivorRightHand.add(this.survivorHandSocket);
      }

      // Create Back Sling Socket on Spine2 (Diagonally across upper back)
      if (this.survivorSpine2) {
        this.survivorBackSocket = new THREE.Group();
        this.survivorBackSocket.name = 'SurvivorBackSocket';
        this.survivorBackSocket.position.set(8.0, 5.0, -14.0);
        this.survivorBackSocket.rotation.set(0.35, Math.PI, 0.75);
        this.survivorSpine2.add(this.survivorBackSocket);
      }

      this.mixer = new THREE.AnimationMixer(character);

      // Load all Mixamo Mocap FBX Animations
      this.loadMixamoFBXAnimations();

      // Seamless activation:
      // Hide procedural primitives, add Leon into operator group
      if (this.hips) this.hips.visible = false;
      this.operatorGroup.add(character);
      this.isSurvivorLoaded = true;

      // Re-attach weapon to the Mixamo hand socket with 63.6 scale (v3.29: true 0.84 m M4)
      this.setWeaponLocation(this.weaponLocation || 'HAND');
      console.log('[Player] Leon S. Kennedy Loaded & Activated (Optimized GLB + WebP Textures)!');
    };

    // v3.35 — GLB ONLY. The 13.8 MB leon.fbx fallback is REMOVED (user
    // decision: the GLB is reliable, the fallback is dead weight; the
    // file is kept as a backup outside the deploy tree). The GLB load
    // goes through the watchdog (15 s per attempt, 3 attempts) so a
    // silent stall times out + retries instead of freezing the %.
    // On final failure Leon is marked FAILED — the v3.35 failsafe in
    // game.js then shows the connection-issue retry state instead of
    // starting a degraded match with the operator.
    this._leonLoadFailed = false;
    const onGlbFailed = (err) => {
      console.error('[Player] Could not load leon_welded.glb after retries — Leon unavailable:', err);
      this._leonLoadFailed = true;
    };
    if (gltfLoader) {
      loadWithTimeout(gltfLoader, 'assets/leon_welded.glb',
        (gltf) => setupLeonCharacter(gltf.scene),
        onGlbFailed,
        { timeoutMs: 15000, retries: 2, priority: 0 }); // v3.59 Leon GLB first
    } else {
      console.error('[Player] GLTFLoader unavailable — Leon cannot load.');
      this._leonLoadFailed = true;
    }
  }

  // v3.35 — loading-screen label: the first Leon texture still missing
  // (e.g. 'diffuse'), or null when all four are in. The label shows it
  // while Leon himself is loaded but his skin is still arriving.
  leonTexPending() {
    const specs = this._leonTexSpecs;
    if (!specs || !this._leonTexLoaded) return null;
    const missing = specs.find((s) => s.key === 'diffuse' && !this._leonTexLoaded[s.key]); // v3.59 bg maps don't block label
    return missing ? missing.key : null;
  }

  // v3.22 — STUNT clips: never needed to start the match, so they
  // stream in AFTER gameplayStart (loadStuntAnims) during wave 1.
  loadMixamoFBXAnimations(deferredOnly = false) {
    if (typeof THREE.FBXLoader === 'undefined') return;
    const fbxLoader = new THREE.FBXLoader();

    const animMap = {
      // --- Mixamo Rifle 8-Way Locomotion Pack (Leon S. Kennedy) ---
      // Idles:
      idleAiming: 'assets/Rifle 8-Way Locomotion Pack/idle aiming.fbx',
      idle: 'assets/Rifle 8-Way Locomotion Pack/idle.fbx',
      crouchIdle: 'assets/Rifle 8-Way Locomotion Pack/idle crouching.fbx',
      crouchIdleAim: 'assets/Rifle 8-Way Locomotion Pack/idle crouching aiming.fbx',

      // 8-Way Run (Combat Jog / Free-roam Run):
      // v3.32: re-extracted for Leonard from the Rifle 8-Way Locomotion
      // Pack (assets/Rifle Run/) — replaces the original pack files,
      // which were downloads for a different character. Same motion,
      // namespace-stripped + Hips location stripped at extraction.
      // v3.39 (Stage 2): runFwd is the RETARGETED 31f "Walking Forward
      // With Rifle" (assets/Rifle 8-Way Locomotion Pack/walk forward.fbx)
      // — Blender palm retarget, see LOCO_NATURAL_SPEED. Plain W walks
      // at 2.06 m/s. The 34f walkWaist clip and the v3.38 23f retargeted
      // run clip both stay on disk (and in the lab) — unwired.
      // Hips Y kept (rebased, rest-relative) at extraction; see loader.
      runFwd: 'assets/Rifle 8-Way Locomotion Pack/walk forward.fbx',
      runBwd: 'assets/Rifle Run/run backward.fbx',
      runLeft: 'assets/Rifle Run/run left.fbx',
      runRight: 'assets/Rifle Run/run right.fbx',
      runFwdLeft: 'assets/Rifle Run/run forward left.fbx',
      runFwdRight: 'assets/Rifle Run/run forward right.fbx',
      runBwdLeft: 'assets/Rifle Run/run backward left.fbx',
      runBwdRight: 'assets/Rifle Run/run backward right.fbx',

      // 8-Way Walk (ADS Strafe / Tactical Walk):
      walkFwd: 'assets/Rifle 8-Way Locomotion Pack/walk forward.fbx',
      walkBwd: 'assets/Rifle 8-Way Locomotion Pack/walk backward.fbx',
      walkLeft: 'assets/Rifle 8-Way Locomotion Pack/walk left.fbx',
      walkRight: 'assets/Rifle 8-Way Locomotion Pack/walk right.fbx',
      walkFwdLeft: 'assets/Rifle 8-Way Locomotion Pack/walk forward left.fbx',
      walkFwdRight: 'assets/Rifle 8-Way Locomotion Pack/walk forward right.fbx',
      walkBwdLeft: 'assets/Rifle 8-Way Locomotion Pack/walk backward left.fbx',
      walkBwdRight: 'assets/Rifle 8-Way Locomotion Pack/walk backward right.fbx',

      // 8-Way Sprint (Shift + Movement):
      // v3.36: 21f "Rifle Run / Running With Rifle Down" (Leonard) —
      // two-handed (LH-RH 0.42 m, steady) per Blender measurement, so it
      // replaces the one-handed sprintFwd. Hips Y kept. The sprint IK
      // stays (the clip holds the hands near the receiver, not on the
      // handguard — the IK still has to bring the palm to the marker).
      sprintFwd: 'assets/Rifle Run Down/run rifle down.fbx',
      sprintBwd: 'assets/Rifle 8-Way Locomotion Pack/sprint backward.fbx',
      sprintLeft: 'assets/Rifle 8-Way Locomotion Pack/sprint left.fbx',
      sprintRight: 'assets/Rifle 8-Way Locomotion Pack/sprint right.fbx',
      sprintFwdLeft: 'assets/Rifle 8-Way Locomotion Pack/sprint forward left.fbx',
      sprintFwdRight: 'assets/Rifle 8-Way Locomotion Pack/sprint forward right.fbx',
      sprintBwdLeft: 'assets/Rifle 8-Way Locomotion Pack/sprint backward left.fbx',
      sprintBwdRight: 'assets/Rifle 8-Way Locomotion Pack/sprint backward right.fbx',

      // 8-Way Crouch Walk:
      crouchWalkFwd: 'assets/Rifle 8-Way Locomotion Pack/walk crouching forward.fbx',
      crouchWalkBwd: 'assets/Rifle 8-Way Locomotion Pack/walk crouching backward.fbx',
      crouchWalkLeft: 'assets/Rifle 8-Way Locomotion Pack/walk crouching left.fbx',
      crouchWalkRight: 'assets/Rifle 8-Way Locomotion Pack/walk crouching right.fbx',
      crouchWalkFwdLeft: 'assets/Rifle 8-Way Locomotion Pack/walk crouching forward left.fbx',
      crouchWalkFwdRight: 'assets/Rifle 8-Way Locomotion Pack/walk crouching forward right.fbx',
      crouchWalkBwdLeft: 'assets/Rifle 8-Way Locomotion Pack/walk crouching backward left.fbx',
      crouchWalkBwdRight: 'assets/Rifle 8-Way Locomotion Pack/walk crouching backward right.fbx',

      // Stationary Pivots & Crouch Pivots:
      turn90Left: 'assets/Rifle 8-Way Locomotion Pack/turn 90 left.fbx',
      turn90Right: 'assets/Rifle 8-Way Locomotion Pack/turn 90 right.fbx',
      crouchTurn90Left: 'assets/Rifle 8-Way Locomotion Pack/crouching turn 90 left.fbx',
      crouchTurn90Right: 'assets/Rifle 8-Way Locomotion Pack/crouching turn 90 right.fbx',

      // Airborne & Jumping:
      jumpUp: 'assets/Rifle 8-Way Locomotion Pack/jump up.fbx',
      jumpLoop: 'assets/Rifle 8-Way Locomotion Pack/jump loop.fbx',
      jumpDown: 'assets/Rifle 8-Way Locomotion Pack/jump down.fbx',

      // Deaths:
      deathFront: 'assets/Rifle 8-Way Locomotion Pack/death from the front.fbx',
      deathBack: 'assets/Rifle 8-Way Locomotion Pack/death from the back.fbx',
      deathRight: 'assets/Rifle 8-Way Locomotion Pack/death from right.fbx',
      deathFrontHeadshot: 'assets/Rifle 8-Way Locomotion Pack/death from front headshot.fbx',
      deathBackHeadshot: 'assets/Rifle 8-Way Locomotion Pack/death from back headshot.fbx',
      deathCrouchHeadshot: 'assets/Rifle 8-Way Locomotion Pack/death crouching headshot front.fbx',

      // Stunts & Actions:
      rifleFire: 'assets/Shooter Pack/firing rifle.fbx',
      jumpForward: 'assets/Shooter Pack/jump forward.fbx',
      jumpBackward: 'assets/Shooter Pack/jump backward.fbx',
      wallRunLeft: 'assets/left Wall Run.fbx',
      wallRunRight: 'assets/right Wall Run.fbx',
      wallFlip: 'assets/Run To Flip.fbx',
      flyingKick: 'assets/Flying Kick.fbx',

      // v3.29 — Mixamo Combat Pack (Leon): real punch/kick mocap, wired
      // in updateSurvivorKinematics. punchCombo.fbx is a bonus 4-punch
      // sequence, NOT the jab+cross+hook triple — extracted but NOT wired.
      punchJab: 'assets/Combat Pack/punch jab.fbx',
      punchCross: 'assets/Combat Pack/punch cross.fbx',
      punchHook: 'assets/Combat Pack/punch hook.fbx',
      kickFront: 'assets/Combat Pack/kick front.fbx',
      kickRoundhouse: 'assets/Combat Pack/kick roundhouse.fbx',

      // v3.18 — Mixamo hit/death clips (animation-only FBX, extracted from
      // the pack-demo downloads; same pipeline as the zombie clips).
      // hitReaction = armed hit, headHit = melee-mode hit, dyingKneel =
      // the full player-death animation (kneeling collapse).
      hitReaction: 'assets/zombies/fbx/anim/hit_reaction.fbx',
      headHit: 'assets/zombies/fbx/anim/head_hit.fbx',
      dyingKneel: 'assets/zombies/fbx/anim/dying_kneel.fbx'
    };

    // Leon's skeleton (28 joints, from leon_welded.glb) — FBXLoader
    // normalizes bone names to 'mixamorigX' (no colon). The three new
    // Mixamo clips carry tracks for bones Leon does NOT have (full finger
    // sets, HeadTop_End, Toe_End); in r128 an unbound track falls back to
    // the mixer ROOT and would twist/scale the whole character, so those
    // tracks are dropped at load (see below).
    const LEON_BONES = new Set([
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
    const hitClipKeys = new Set(['hitReaction', 'headHit', 'dyingKneel']);

    // v3.29: rifleFire LOOPS now (was LoopOnce+clamped — its frozen end
    // frame held the LH 0.78 m off the gun pointing backward, and the
    // release blend whipped the barrel to that hand line: the v3.28
    // fire-release twist). While firing it loops; on release the
    // kinematics switches to idleAiming.
    const singleShotActions = new Set([
      'wallFlip', 'flyingKick',
      'jumpUp', 'jumpDown',
      'turn90Left', 'turn90Right', 'crouchTurn90Left', 'crouchTurn90Right',
      'deathFront', 'deathBack', 'deathRight', 'deathFrontHeadshot', 'deathBackHeadshot', 'deathCrouchHeadshot',
      'hitReaction', 'headHit', 'dyingKneel',
      // v3.29 combat strikes: self-contained (start + end at guard),
      // so clamping at the end frame is a guard pose, not a twist.
      'punchJab', 'punchCross', 'punchHook', 'kickFront', 'kickRoundhouse'
    ]);

    // v3.22 — STUNT clips (wall run / backflip / shootdodge / kick):
    // deferred to after gameplayStart. Everything else is essential
    // (locomotion, aim/shoot, reload, hit, death) and loads at match
    // start. fadeToAction falls back if a stunt clip is missing.
    const STUNT_ANIM_KEYS = new Set(['wallRunLeft', 'wallRunRight', 'wallFlip', 'flyingKick', 'jumpForward', 'jumpBackward']);
    // v3.57: only these gate match start on slow networks; all other
    // Leon clips stream in background (loadStuntAnims after start).
    const ESSENTIAL_ANIM_KEYS = new Set(['idleAiming', 'runFwd', 'walkFwd', 'sprintFwd', 'rifleFire']);
    // v3.35: watchdog — a stalled clip must time out + retry (15 s per
    // attempt, 3 attempts), not hang forever. A missing clip is a
    // T-pose / fallback risk (v3.27), so the retry matters here most.
    // (Replaces the v3.27 error-only retry: a silent stall never errored.)
    // v3.63: saare Leon anims loading par hi — settled counter gate ke liye.
    this._animTotal = (this._animTotal || 0);
    this._animSettled = this._animSettled || new Set();
    const loadOneAnim = (key, path) => {
      this._animTotal++;
      const settleAnim = () => this._animSettled.add(key);
      loadWithTimeout(fbxLoader, path,
        (fbx) => {
          if (!fbx.animations || fbx.animations.length === 0) settleAnim();
          if (fbx.animations && fbx.animations.length > 0) {
            const clip = fbx.animations[0].clone();
            clip.name = key;

            // v3.20 DEATH DROP: dyingKneel's Hips Y falls 94.9 -> 12.4cm,
            // but the strip below removes ALL .position tracks, so the kneel
            // played with hips frozen at standing height and Leon floated
            // mid-air. Keep the Hips Y for this clip only, rebased onto
            // Leon's OWN bind pose: Y' = bindY + (Y - Y0). Both are in cm
            // (Leon's skeleton is cm-scale inside the x0.01 character
            // group), so NO unit scaling — x0.01 would shrink the 82cm
            // drop to 0.8cm. X/Z frozen at the bind pose so he drops
            // straight down instead of sliding forward 1.3m.
            // (Measured: Leon's Hips bind Y = 19.73cm local; clip Y0 = 94.9.)
            if (key === 'dyingKneel') {
              const hipsTrack = clip.tracks.find((t) => t.name.endsWith('.position') && t.name.indexOf('Hips') >= 0);
              if (hipsTrack && this.survivorHips) {
                const v = hipsTrack.values;
                const y0 = v[1];
                const bind = this.survivorHips.position;
                for (let i = 0; i < v.length; i += 3) {
                  v[i] = bind.x;
                  v[i + 1] = bind.y + (v[i + 1] - y0);
                  v[i + 2] = bind.z;
                }
                hipsTrack._keepDeathDrop = true;
              }
            }

            // v3.36/v3.37: keep Hips Y for the two re-extracted Rifle Run clips
            // (runFwd 16f, sprintFwd 21f) — Hips Y was stripped at
            // v3.39 Stage 2: runFwd is now the retargeted 31f walk-forward
            // clip (same character, same 95.926 cm rest height) — the
            // rebase below still applies.
            // extraction before v3.36, leaving Hips Y constant so the
            // 0.89 m leg could not reach the ground (foot float ~0.25 m).
            // Rebase is REST-RELATIVE, not first-frame-relative:
            // Y' = bindY + (Y - 95.926). The dyingKneel formula
            // (Y - Y0, Y0 = first keyframe) does NOT work here — frame 1
            // is mid-bob near the bottom, so (Y - Y0) is mostly positive
            // and RAISES the hips (simulated: +0.187 m float, WORSE than
            // stripping). 95.926 cm is Leonard's Hips rest height,
            // measured at extraction (both clips, same character). X/Z
            // frozen at bind so the clip stays in place (In Place).
            // bind is cached on first use: the Hips bone's live
            // .position is only the bind pose until a Hips-animating
            // clip plays, so read it once before any of these clips run.
            const HIPS_Y_KEEP_KEYS = new Set(['runFwd', 'sprintFwd']);
            if (HIPS_Y_KEEP_KEYS.has(key)) {
              const hipsTrack = clip.tracks.find((t) => t.name.endsWith('.position') && t.name.indexOf('Hips') >= 0);
              if (hipsTrack && this.survivorHips) {
                if (this._hipsBind === undefined) this._hipsBind = this.survivorHips.position.clone();
                const bind = this._hipsBind;
                const v = hipsTrack.values;
                for (let i = 0; i < v.length; i += 3) {
                  v[i] = bind.x;
                  v[i + 1] = bind.y + (v[i + 1] - 95.926);
                  v[i + 2] = bind.z;
                }
                hipsTrack._keepHipsY = true;
              }
            }

            // Strip root translation track to ensure game physics manages player position & collisions cleanly
            // (except the dyingKneel Hips drop above — it IS the fall — and
            // the v3.36 Hips Y bob above, which IS the foot plant).
            clip.tracks = clip.tracks.filter(t => !t.name.endsWith('.position') || t._keepDeathDrop || t._keepHipsY);

            // v3.18 BONE FILTER (new hit/death clips only): drop tracks for
            // bones Leon doesn't have + 'Armature.*' root tracks (see
            // LEON_BONES above — an unbound track would bind to the mixer
            // root and twist the whole character).
            // v3.29: the Combat Pack clips carry the same extra bones
            // (full finger sets, HeadTop_End, Toe_End) — filter them too.
            // v3.32: the Rifle Run extracts carry the same extra bones
            // (520 fcurves, all-bones bake) — filter them too, or the
            // unbound tracks bind to the mixer root and twist the body.
            // v3.36: the new 21f sprint clip is also an all-bones bake
            // (659 fcurves) — sprintFwd joins the filter set.
            // v3.39 (Stage 2): idleAiming is a 68-track bake carrying the
            // same extra bones — it joins the filter set (option b,
            // one-line filter, same proven pattern as runFwd/sprintFwd).
            // The filter keeps the clip's arm tracks, so the idleAiming
            // palm retarget in the FBX is preserved — do NOT re-export it.
            const boneFilterKeys = new Set([...hitClipKeys, 'punchJab', 'punchCross', 'punchHook', 'kickFront', 'kickRoundhouse',
              'runFwd', 'runBwd', 'runLeft', 'runRight', 'runFwdLeft', 'runFwdRight', 'runBwdLeft', 'runBwdRight', 'sprintFwd', 'idleAiming']);
            if (boneFilterKeys.has(key)) {
              clip.tracks = clip.tracks.filter((t) => {
                const dot = t.name.lastIndexOf('.');
                const node = dot >= 0 ? t.name.slice(0, dot) : t.name;
                if (node.startsWith('Armature')) return false;
                return LEON_BONES.has(node);
              });
            }

            const action = this.mixer.clipAction(clip);
            if (singleShotActions.has(key)) {
              action.setLoop(THREE.LoopOnce);
              action.clampWhenFinished = true;
            } else {
              action.setLoop(THREE.LoopRepeat);
            }

            this.actions[key] = action;

            // Maintain aliases so all existing references work seamlessly
            if (key === 'idleAiming') this.actions['rifleIdle'] = action;
            if (key === 'runFwd') this.actions['rifleRun'] = action;
            if (key === 'walkFwd') this.actions['rifleWalk'] = action;
            if (key === 'runBwd') this.actions['runBackward'] = action;
            if (key === 'runRight') this.actions['strafe'] = action;

            settleAnim();
            // Start playing idle aiming immediately once available
            if ((key === 'idleAiming' || key === 'rifleIdle') && !this.activeAction) {
              this.fadeToAction('idleAiming', 0.25);
            }
          }
        },
        (err) => {
          settleAnim();
          console.warn(`[Player] Failed to load anim ${key} from ${path} after retries:`, err);
        },
        { timeoutMs: 15000, retries: 2, priority: deferredOnly ? 4 : 2 } // v3.62 Leon deferred clips zombie-bg se pehle (ADS/directional), parse gate phir bhi
      );
    };
    for (const [key, path] of Object.entries(animMap)) {
      if (deferredOnly ? ESSENTIAL_ANIM_KEYS.has(key) : !ESSENTIAL_ANIM_KEYS.has(key)) continue;
      loadOneAnim(key, path);
    }
  }

  // v3.22 — load Leon's stunt clips in the background during wave 1
  // (after gameplayStart). Safe to call twice; no-ops if the mixer
  // doesn't exist yet (Leon hasn't loaded).
  loadStuntAnims() {
    if (this._stuntAnimsStarted || !this.mixer) return;
    this._stuntAnimsStarted = true;
    this.loadMixamoFBXAnimations(true);
  }

  // v3.63 loading gate helpers: saare Leon anims + textures settled?
  animsSettled() {
    return !!(this._animTotal && this._animSettled && this._animSettled.size >= this._animTotal);
  }
  animProgress() {
    return [this._animSettled ? this._animSettled.size : 0, this._animTotal || 0];
  }
  leonTexAllLoaded() {
    return !!(this._leonTexLoaded && this._leonTexLoaded.diffuse &&
      this._leonTexLoaded.normal && this._leonTexLoaded.roughness && this._leonTexLoaded.metallic);
  }

  fadeToAction(name, duration = 0.2) {
    if (!this.actions) return;
    let target = name;
    if (!this.actions[target]) {
      // Graceful fallback while directional clips finish streaming
      if (target.includes('sprint') && this.actions['runFwd']) target = 'runFwd';
      else if (target.includes('walk') && this.actions['walkFwd']) target = 'walkFwd';
      else if (target.includes('Fwd') && this.actions['runFwd']) target = 'runFwd';
      else if (target.includes('Bwd') && this.actions['runBwd']) target = 'runBwd';
      else if ((target.includes('Left') || target.includes('Right')) && this.actions['runRight']) target = 'runRight';
      else if (target.includes('crouch') && this.actions['crouchIdle']) target = 'crouchIdle';
      else if (target.includes('jump') && this.actions['jumpLoop']) target = 'jumpLoop';
      else if (this.actions['rifleRun'] && target.includes('run')) target = 'rifleRun';
      else target = this.actions['idleAiming'] ? 'idleAiming' : 'rifleIdle';
    }
    if (!this.actions[target]) return;

    const nextAction = this.actions[target];
    if (this.activeAction === nextAction) return;

    if (this.activeAction) {
      this.activeAction.fadeOut(duration);
    }

    nextAction
      .reset()
      .setEffectiveTimeScale(1)
      .setEffectiveWeight(1)
      .fadeIn(duration)
      .play();

    this.activeAction = nextAction;
    // v3.29: the release-twist guard counts time on the current clip —
    // reset whenever the action actually changes.
    if (this.currentActionName !== target) this._gunClipAge = 0;
    this.currentActionName = target;
  }

  // Hit reaction: called when a zombie's attack actually lands (see
  // ZombieManager.damagePlayer). Camera trauma shake + a brief backward
  // lean of the model, so the hit reads on screen and not just in the HP
  // bar. The flinch decays in update(); the shake decays in game.js.
  // v3.18: ALSO plays a real Mixamo one-shot hit animation — 'hitReaction'
  // with the rifle in hand, 'headHit' in melee mode (weapon on the back).
  // The kinematics branch asserts the clip while _hitReactT runs, then
  // locomotion resumes; the procedural flinch stays as well so the
  // reaction reads even if a clip hasn't loaded yet.
  playHitReaction() {
    this.hitFlinchT = 0.25;
    if (window.game && window.game.addTrauma) window.game.addTrauma(0.45);
    if (this.isDead || this.isDying) return;
    const clipName = this.weaponLocation === 'BACK' ? 'headHit' : 'hitReaction';
    const action = this.actions && this.actions[clipName];
    if (!action) return;
    this._hitReactClip = clipName;
    const clip = action.getClip();
    // v4.00 Zakariya: hit par haath/gun achanak peeche glitch hota tha.
    // Poora lamba clip + clamp end-pose (baanh peeche) atak jata tha,
    // aur dobara hit par wahi frozen pose rehta tha. Ab chhota hissa,
    // naram fade, aur repeat hit par clip restart.
    this._hitReactT = clip ? Math.min(clip.duration, 0.6) : 0.5;
    if (this.activeAction === action) {
      action.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).fadeIn(0.14).play();
    } else {
      this.fadeToAction(clipName, 0.14);
    }
  }

  updateSurvivorKinematics(delta, isMoving, input, aimPitch) {
    if (this.mixer) {
      this.mixer.update(delta);
      if (this.survivorModel) {
        // Dampen excessive mocap spine sway so upper torso stays rock-solid locked onto crosshair
        if (this.survivorSpine) {
          this.survivorSpine.rotation.z *= 0.35;
          this.survivorSpine.rotation.y *= 0.35;
        }
        if (this.survivorSpine1) {
          this.survivorSpine1.rotation.z *= 0.35;
          this.survivorSpine1.rotation.y *= 0.35;
        }
        if (this.survivorSpine2) {
          this.survivorSpine2.rotation.z *= 0.35;
          this.survivorSpine2.rotation.y *= 0.35;
        }
        // v3.39 Stage 2 RUN HEAD DAMP (yaw +28 deg, pitch lift -7 deg
        // local X — see the constants): the gate fires on
        // currentActionName === 'runFwd', the retargeted 31f
        // walk-forward clip. Live-measured on this clip (probe
        // 12 rounds x +/-10 deg/axis): baseline pitch -20.2 / yaw
        // -19.6 deg, pitch slope -0.95 (INVERTED — negative local X
        // lifts the world pitch), yaw slope +1.036, cross-coupling
        // ~0.17 each way, solved as a 2x2 system for pitch -10 /
        // yaw 0. The -7 deg pitch value already accounts for the
        // +3.5 deg of pitch lift the +28 deg yaw damp contributes
        // through cross-coupling — do not "correct" it to -10.
        // runFwd ONLY: gated on currentActionName. The weight ramps at
        // 5/s toward the runFwd
        // action's effective weight on entry AND ramps back down at 5/s
        // toward 0 on exit / when a pose-owner (punch/kick/holster/
        // dropkick/roll/wall-run/shootdodge/hit-react) takes over — it
        // must NOT snap to 0: the v3.37 verifier measured the snap
        // jumping the head +14.5 deg in one step on W-release (-37.9 deg
        // -> -23.4 deg) while the body crossfades over ~0.15 s.
        // Snap-to-0 survives ONLY for dead/dying, the hard pose-owner
        // case (the death clip owns the head outright). Runs after
        // mixer.update() so it wins the frame; the mixer re-writes the
        // bones next frame, so the += is not cumulative.
        const _headPoseOwned = this.isPunching || this.isKicking || this.isHolstering || this.isDropkicking ||
          this.isRolling || this.isWallRunning || this.isWallBackflipping || this.isShootdodging ||
          this._hitReactT > 0 || this.isDead || this.isDying;
        if (this.isDead || this.isDying) {
          this._runHeadLiftW = 0;
        } else {
          const _liftTarget = (this.currentActionName === 'runFwd' && !_headPoseOwned)
            ? (this.activeAction ? this.activeAction.getEffectiveWeight() : 1) : 0;
          const _liftRate = 5;
          this._runHeadLiftW = THREE.MathUtils.clamp(
            this._runHeadLiftW + THREE.MathUtils.clamp(_liftTarget - this._runHeadLiftW, -(delta || 0) * _liftRate, (delta || 0) * _liftRate), 0, 1);
        }
        if (this._runHeadLiftW > 0) {
          if (this.survivorNeck) this.survivorNeck.rotation.y += _RUN_HEAD_YAW_DAMP * 0.5 * this._runHeadLiftW;
          if (this.survivorHead) this.survivorHead.rotation.y += _RUN_HEAD_YAW_DAMP * 0.5 * this._runHeadLiftW;
          // v3.39 Stage 2 pitch lift: NEGATIVE local X lifts the world
          // pitch (inverted, slope -0.95 measured live on this clip).
          // DO NOT flip the sign — +X pushes the face DOWN.
          if (this.survivorNeck) this.survivorNeck.rotation.x += _RUN_HEAD_PITCH_LIFT * 0.5 * this._runHeadLiftW;
          if (this.survivorHead) this.survivorHead.rotation.x += _RUN_HEAD_PITCH_LIFT * 0.5 * this._runHeadLiftW;
        }
        this.survivorModel.updateMatrixWorld(true);
      }
    }

    // Death animation handler (v3.18): when HP hits 0, play the FULL
    // 'dyingKneel' animation FIRST — the game-over popup waits until the
    // clip finishes (clip duration + 0.3s), it is NOT shown the same frame
    // HP hits 0. The player can't move or fire while dying (update()
    // gates locomotion/weapon when isDead/isDying).
    if (this.hp <= 0 || this.isDead) {
      if (!this._deathTriggered) {
        this._deathTriggered = true;
        this.isDead = true;
        this._punchSeq = null; // v3.27: cancel any armed-E punch sequence
        this._punchUseMocap = false; this._kickUseMocap = false; this._meleeStrikeT = 0; // v3.29: cancel any mocap strike
        if (this.actions && this.actions['dyingKneel']) {
          this.fadeToAction('dyingKneel', 0.15);
          const clip = this.actions['dyingKneel'].getClip();
          this._deathTimer = (clip ? clip.duration : 2.0) + 0.3;
        } else {
          // Fallback: the old random rifle-pack death clips.
          const deathClips = ['deathFront', 'deathBack', 'deathRight', 'deathFrontHeadshot', 'deathBackHeadshot'];
          const chosen = deathClips[Math.floor(Math.random() * deathClips.length)];
          this.fadeToAction(chosen, 0.15);
          this._deathTimer = 2.0;
        }
      } else if (!this._deathOverlayShown) {
        this._deathTimer -= delta;
        if (this._deathTimer <= 0) {
          this._deathOverlayShown = true;
          const zm = window.game && window.game.zombieManager;
          if (zm) zm.gameOver = true; // stop the swarm together with the overlay
          if (window.game && window.game.onPlayerDeath) window.game.onPlayerDeath();
        }
      }
      return;
    }

    // v3.20 MELEE LOCK — ROOT CAUSE: punch/boxing/holster timers were ONLY
    // decremented in updateOperatorKinematics, which early-returns when
    // isSurvivorLoaded — so after the first E press isPunching stayed true
    // FOREVER (E-toggle + Q + punch + walk-animation all dead, and the
    // isPunching branch froze Leon on the flyingKick clip). Decrement them
    // HERE, in the survivor path. The arm overrides run after the mixer
    // (same pattern as the spine dampening above) so they win the frame.
    if (this.isPunching) {
      this.punchTimer -= delta;
      if (this.punchTimer <= 0) { this.punchTimer = 0; this.isPunching = false; }
    }
    if (this.boxingCombatTimer > 0) {
      this.boxingCombatTimer -= delta;
      if (this.boxingCombatTimer < 0) this.boxingCombatTimer = 0;
    }
    if (this.isHolstering) this.animateSurvivorHolster(delta);
    if (this.isPunching && !this._punchUseMocap) this.animateSurvivorPunch();
    if (this.isKicking && !this._kickUseMocap) this.animateSurvivorStandingKick();
    // v3.29 strike timing: a mocap strike's damage lands mid-clip.
    if (this._meleeStrikeT > 0) {
      this._meleeStrikeT -= delta;
      if (this._meleeStrikeT <= 0 && !this._meleeStrikeDone) {
        this._meleeStrikeDone = true;
        this.performMeleeAttack();
      }
    }
    // v3.30 left-hand IK (sprint / ADS; v3.33 also firing) — closed-loop
    // two-bone solve drives the left palm onto the front-grip marker;
    // runs after the mixer so it wins the frame. Skipped while a
    // punch/kick/holster/hit owns the arms (see _applyLeftHandIK).
    this._applyLeftHandIK(delta, input);

    // v3.27 PUNCH SEQUENCE CHAIN (armed-E): HOLSTER -> PUNCH -> DRAW.
    // Each phase starts when the previous one ends (timers above); the
    // gun is swapped by the holster animation's midpoint, never instantly.
    // If the player dies mid-sequence the death handler above returns
    // first, and _punchSeq is cleared on death/restart, so it can never
    // stick and trap the weapon on the back.
    if (this._punchSeq === 'holster' && !this.isHolstering) {
      this._punchSeq = 'punch';
      this.isPunching = true;
      this.punchCombo = (this.punchCombo + 1) % 3;
      // v3.29 MIXAMO PUNCH: jab -> cross -> hook from the Combat Pack,
      // replacing the procedural arm override. The clips are full strikes
      // (start + end at guard); play them snappy at 1.75x and let the
      // phase last the whole clip. Damage lands on the strike (mid-clip),
      // not at the button press. If a clip hasn't loaded, fall back to
      // the v3.27 procedural punch (same durations, immediate damage).
      const punchClips = ['punchJab', 'punchCross', 'punchHook'];
      const punchStrikeFrac = [0.32, 0.55, 0.50];
      const punchKey = punchClips[this.punchCombo];
      const punchAction = this.actions && this.actions[punchKey];
      this._punchUseMocap = Boolean(punchAction);
      if (this._punchUseMocap) {
        const punchTs = 1.75;
        this.fadeToAction(punchKey, 0.12);
        punchAction.setEffectiveTimeScale(punchTs);
        const punchClip = punchAction.getClip();
        this.punchDuration = (punchClip ? punchClip.duration : 0.5) / punchTs;
        this._meleeStrikeT = punchStrikeFrac[this.punchCombo] * this.punchDuration;
        this._meleeStrikeDone = false;
      } else {
        const comboDurations = [0.38, 0.44, 0.46];
        this.punchDuration = comboDurations[this.punchCombo];
        this._meleeStrikeT = 0;
        this.performMeleeAttack();
      }
      this.punchTimer = this.punchDuration;
      this.idleTimer = 0.0;
      this.boxingCombatTimer = 2.0;
      if (window.soundEngine && window.soundEngine.playPunch) {
        window.soundEngine.playPunch();
      }
    } else if (this._punchSeq === 'punch' && !this.isPunching) {
      this._punchSeq = 'draw';
      this.userWeaponPreference = 'HAND';
      this.isHolstering = true;
      this.holsterTimer = this.holsterDuration;
      this.holsterAction = 'DRAW';
      this.holsterSwapped = false;
      if (window.soundEngine && window.soundEngine.playWeaponSling) {
        window.soundEngine.playWeaponSling();
      }
    } else if (this._punchSeq === 'draw' && !this.isHolstering) {
      this._punchSeq = null;
    }

    // v3.27 POSE OWNERSHIP: when no stunt/punch/holster override owns the
    // arms, Leon shows a boxing guard in melee mode (gun on back) instead
    // of the rifle-aim arms holding an invisible rifle. When no mixer
    // action is running at all (clips failed to load / still streaming),
    // a procedural neutral pose replaces the Mixamo bind pose (T-pose) so
    // Leon NEVER renders as a T-pose statue while moving.
    const _poseOwned = this.isHolstering || this.isPunching || this.isKicking || this.isDropkicking || this.isRolling || this.isWallRunning || this.isWallBackflipping || this.isShootdodging || this.isDead || this.isDying;
    if (!_poseOwned) {
      if (this.weaponLocation === 'BACK') {
        this._applyMeleeGuard();
      } else if (!this.activeAction || !this.activeAction.isRunning()) {
        this._applyNoClipFallbackPose(delta, isMoving);
      }
    }

    const isFiring = Boolean(input && input.mouseLeftHeld);
    const isAiming = Boolean(input && input.mouseRightHeld);

    // 1. Dynamic Animation Transitions with Mocap Clips & Procedural Stunts
    if (this.isWallRunning) {
      // WALL RUN: use the real Mixamo mocap wall-run clips (feet plant on
      // the wall, proper Prince of Persia pose). The old procedural pose
      // bent the legs by hand and the feet clipped THROUGH the wall.
      // The snap distance (0.5m) keeps the body close enough that the
      // mocap feet reach the wall surface without going through it.
      const clipName = this.wallRunSide === 'LEFT' ? 'wallRunLeft' : 'wallRunRight';
      this.fadeToAction(clipName, 0.12);
      // Keep the athletic lean into the wall on top of the mocap clip.
      if (this.survivorModel) {
        const isLeftWall = this.wallRunSide === 'LEFT';
        this.survivorModel.rotation.z = isLeftWall ? -0.38 : 0.38;
        this.survivorModel.rotation.x = 0.12;
      }
    } else {
      if (this.survivorModel && (this.survivorModel.rotation.z !== 0 || this.survivorModel.rotation.x !== 0)) {
        this.survivorModel.rotation.z = 0;
        this.survivorModel.rotation.x = 0;
      }
      if (this.isWallBackflipping) {
        this.fadeToAction('wallFlip', 0.12);
      } else if (this.isDropkicking) {
        // v3.27: ONLY the moving/airborne dropkick plays flyingKick. A
        // stationary kick (isKicking) keeps the locomotion/idle clip as
        // the body base and plays the procedural standing kick in
        // animateSurvivorStandingKick() (applied after the mixer above).
        this.fadeToAction('flyingKick', 0.10);
      } else if (this.isRolling) {
        // v3.20: the old `else if (this.isPunching)` branch played the
        // flyingKick clip every time E was pressed (there is no punch
        // mocap clip in the assets). A punch is now the procedural arm
        // override in animateSurvivorPunch() (applied after the mixer),
        // while the body keeps its locomotion/idle clip below.
        this.fadeToAction('wallFlip', 0.12);
      } else if (this.isShootdodging) {
        // Multi-Directional Max Payne Shootdodge Kinematics using authentic Mocap Jump Clips
        if (this.survivorModel) {
          const diveP = 1.0 - (this.shootdodgeTimer / this.shootdodgeDuration);
          const baseY = this.survivorBaseY !== undefined ? this.survivorBaseY : 0.95;
          if (diveP < 0.70) {
            if (this.shootdodgeType === 'BACKWARD') {
              this.survivorModel.position.y = 0.40;
              this.survivorModel.rotation.set(-0.75, 0, 0);
              this.fadeToAction('jumpBackward', 0.10);
            } else if (this.shootdodgeType === 'LEFT') {
              this.survivorModel.position.y = 0.48;
              this.survivorModel.rotation.set(0.20, 0, -0.65);
              this.fadeToAction('sprintLeft', 0.10);
            } else if (this.shootdodgeType === 'RIGHT') {
              this.survivorModel.position.y = 0.48;
              this.survivorModel.rotation.set(0.20, 0, 0.65);
              this.fadeToAction('sprintRight', 0.10);
            } else { // FORWARD (Superman Leap)
              this.survivorModel.position.y = 0.50;
              this.survivorModel.rotation.set(0.70, 0, 0);
              this.fadeToAction('jumpForward', 0.10);
            }
          } else {
            // Touchdown & athletic recovery back to feet
            const blend = (diveP - 0.70) / 0.30;
            this.survivorModel.position.y = THREE.MathUtils.lerp(0.45, baseY, blend);
            this.survivorModel.rotation.set(0, 0, 0);
            this.fadeToAction('idleAiming', 0.20);
          }
        }
      } else if (this._hitReactT > 0) {
        // HIT REACTION (v3.18): a real Mixamo one-shot hit animation, set
        // by playHitReaction(). The timer only ticks while this branch
        // runs, so a stunt in progress delays the reaction instead of
        // eating it. When the timer ends, locomotion resumes below.
        this._hitReactT -= delta;
        this.fadeToAction(this._hitReactClip || 'hitReaction', 0.14);
      } else if ((this.isPunching && this._punchUseMocap) || (this.isKicking && this._kickUseMocap)) {
        // v3.29: a mocap strike clip owns the whole body — hold it.
        // Locomotion resumes when the strike timer ends (isPunching /
        // isKicking clear). Hit reactions (above) and stunts (wall run /
        // dropkick / roll / shootdodge, before it) still interrupt.
      } else if (!this.isGrounded) {
        // Tactical Airborne Jumping (Mixamo jump up / loop / down)
        if (this.velocityY > 1.2) {
          this.fadeToAction('jumpUp', 0.10);
        } else if (this.velocityY < -2.2) {
          this.fadeToAction('jumpDown', 0.12);
        } else {
          this.fadeToAction('jumpLoop', 0.12);
        }
      } else if (isMoving) {
        if (this.survivorModel) {
          this.survivorModel.rotation.set(0, 0, 0);
          this.survivorModel.position.y = this.survivorBaseY !== undefined ? this.survivorBaseY : 0.95;
        }

        const isAimingOrFiring = Boolean(this.isAiming || isFiring);

        if (isAimingOrFiring) {
          // COMBAT 8-WAY STRAFE MODE (Holding Right-Click ADS or Left-Click Fire):
          // Body stays locked to crosshair/camera direction, feet execute genuine 8-way mocap strafing
          // v3.54 MOBILE ADS WALK: direction was WASD-only, so joystick
          // movement always read as 'Fwd' (no back/strafe ADS anims on
          // mobile). Derive direction from joystick analog too
          // (joyY up = forward), same 8-way result as laptop WASD.
          const joyOn = Boolean(input && input.joyActive);
          const jx = joyOn ? (input.joyX || 0) : 0;
          const jy = joyOn ? (input.joyY || 0) : 0;
          const sKey = Boolean(input && (input.keys['KeyS'] || input.keys['ArrowDown'])) || jy > 0.35;
          const wKey = Boolean(input && (input.keys['KeyW'] || input.keys['ArrowUp'])) || jy < -0.35;
          const aKey = Boolean(input && (input.keys['KeyA'] || input.keys['ArrowLeft'])) || jx < -0.35;
          const dKey = Boolean(input && (input.keys['KeyD'] || input.keys['ArrowRight'])) || jx > 0.35;

          let dir = 'Fwd';
          if (wKey && aKey) dir = 'FwdLeft';
          else if (wKey && dKey) dir = 'FwdRight';
          else if (sKey && aKey) dir = 'BwdLeft';
          else if (sKey && dKey) dir = 'BwdRight';
          else if (sKey) dir = 'Bwd';
          else if (aKey) dir = 'Left';
          else if (dKey) dir = 'Right';
          else if (wKey) dir = 'Fwd';

          let actionName = 'run' + dir;
          if (this.isCrouching) {
            actionName = 'crouchWalk' + dir;
          } else if (this.isSprinting) {
            actionName = 'sprint' + dir;
          } else if (this.isAiming || (joyOn && isFiring)) {
            // ADS Aim-Walk: tactical steady footing mocap. v3.54:
            // mobile fire button = ADS+fire, so joystick+firing uses
            // the ADS directional walk anims like laptop ADS.
            actionName = 'walk' + dir;
          } else {
            // Combat run strafe
            actionName = 'run' + dir;
          }

          this.fadeToAction(actionName, 0.15);
          this._applyLocoTimeScale(); // v3.35: feet plant at this speed
        } else {
          // GTA V / UNCHARTED FREE-ROAM LOCOMOTION (Not Aiming):
          // Character body smoothly turns into WASD direction of travel and jogs forward naturally!
          let actionName = 'runFwd';
          if (this.isSprinting) {
            actionName = 'sprintFwd';
          } else if (this.isCrouching) {
            actionName = 'crouchWalkFwd';
          } else {
            actionName = 'runFwd';
          }

          this.fadeToAction(actionName, 0.15);
          this._applyLocoTimeScale(); // v3.35: feet plant at this speed
        }
      } else {
        // STATIONARY / IDLE MODE:
        if (this.survivorModel) {
          this.survivorModel.rotation.set(0, 0, 0);
          this.survivorModel.position.y = this.survivorBaseY !== undefined ? this.survivorBaseY : 0.95;
        }

        if (isFiring) {
          this.fadeToAction('rifleFire', 0.08);
        } else if (this.isCrouching) {
          this.fadeToAction(this.isAiming ? 'crouchIdleAim' : 'crouchIdle', 0.20);
        } else if (this.isAiming) {
          this.fadeToAction('idleAiming', 0.20);
        } else {
          // Free-roam idle:
          // Alert combat-ready stance for first 4.0s, relaxed environmental scan thereafter
          if (this.idleTimer >= 4.0) {
            this.fadeToAction('idle', 0.35);
          } else {
            this.fadeToAction('idleAiming', 0.20);
          }
        }
      }
    }

    // 2. v3.28 Two-Hand Gun Orientation:
    // The Mixamo rifle clips (idleAiming, run/walk forward) pose the hands
    // around a rifle carried ~30-35° diagonally across the body, but the
    // old solver forced the barrel dead-straight forward every frame, so
    // the left hand floated 19-23 cm off the handguard (probe
    // run_gun_probe.json). The gun now follows the clip's own hand line
    // whenever Leon is NOT aiming/firing; ADS/fire keep the old
    // face-aligned barrel so the crosshair stays true (fire() is hitscan
    // from the camera). Blends over ~0.22 s, no snap on aim toggle.
    // NOTE: the "Dynamic Level Weapon Alignment" block in update() also
    // writes tpRifle.quaternion every frame — for the survivor it is
    // neutralised to identity there, otherwise it would overwrite this
    // socket orientation (the gun is parented through survivorHandSocket,
    // while that block references the hidden operator's socket).
    if (this.weaponLocation === 'HAND') {
      if (this.survivorHandSocket && this.survivorRightHand) {
        const targetGunQuat = this._computeGunTargetQuat(aimPitch, delta, isAiming, isFiring);
        const handWorldQuat = new THREE.Quaternion();
        this.survivorRightHand.getWorldQuaternion(handWorldQuat);
        this.survivorHandSocket.quaternion.copy(handWorldQuat.clone().invert().multiply(targetGunQuat));
      }
    }
  }

  // v3.35 — LOCOMOTION SPEED MATCHING. Each Mixamo locomotion clip has
  // a NATURAL ground speed (the speed at which the feet plant instead of
  // sliding): measured by stepping the mixer and tracking the foot's
  // backward speed during stance. timeScale = moveSpeed / naturalSpeed,
  // applied every frame while moving (fadeToAction resets it to 1 on
  // action change, so it must be re-applied). Only locomotion clips are
  // scaled — combat/idle/hit clips keep their authored rate.
  //   v3.35 (old 16f clips): run* 4.4, walk* 1.9, sprint* 4.6, crouchWalk* 2.0.
  //   v3.39 Stage 2: runFwd is the retargeted 31f walk-forward clip
  //     (measured 2.06; plain W 2.06 -> 1.00x, firing strafe W 2.06
  //     -> 1.00x); the other 7 run directions are still the old 16f
  //     clips (4.4), so W+A / W+D play at 2.06/4.4 -> 0.47x
  //     (slow-motion run cycles — known v3.39 inconsistency, diagonals
  //     untouched).
  //     sprintFwd is the 21f Rifle Run Down (measured 3.8; sprint
  //     5.8 -> 1.53x). walkFwd 2.06 (ADS 1.6 -> 0.78x, v3.39 Stage 2);
  //     the other 7 walk* directions still use the old 1.9 estimate
  //     (unmeasured), crouchWalk* 2.0 (crouch 1.39 -> 0.70x). The
  //     other 7 sprint directions still use the old clips (sprint* 4.6).
  //   NOTE: the pre-v3.36 comment here quoted run/sprint 3.4 m/s — that was
  //     the v3.34 diagnosis estimate, WRONG; the v3.35 stepped-clip table
  //     (LOCO_NATURAL_SPEED) is the true value. Do not revive 3.4.
  _applyLocoTimeScale() {
    const natural = LOCO_NATURAL_SPEED[this.currentActionName];
    if (!natural) return;
    const action = this.actions && this.actions[this.currentActionName];
    if (!action) return;
    const speed = this._moveSpeed || this.walkSpeed;
    const ts = THREE.MathUtils.clamp(speed / natural, 0.3, 2.5);
    action.setEffectiveTimeScale(ts);
  }

  // v3.28: desired WORLD orientation for the rifle while it is in HAND.
  // ADS / firing -> barrel dead-straight on the crosshair (the old
  // behaviour; fire() is hitscan from the camera, so aim must not move).
  // Otherwise -> barrel along the clip's own two-hand line: right-palm
  // grip to the left hand. The Mixamo rifle clips pose the handguard
  // ~0.35 m from the grip, and the left hand sits ~0.34 m from the grip
  // in idle/run/walk, so pointing the barrel at the left hand lands the
  // handguard in the palm. The hand line is only trusted when it looks
  // like a real two-handed grip (0.15-0.55 m, pointing forward of the
  // body) — in the no-clip fallback pose the arms hang at the sides and
  // the face-aligned barrel is used instead. Blends over ~0.22 s.
  // v3.40: floor lowered 0.20 -> 0.15 m. The re-targeted walk-forward
  // clip's grip->LH cycle minimum is 0.1988 m (Blender; ~0.200-0.204 m
  // in game), so the old 0.20 floor sat ON the minimum and the gate
  // dropped out for one frame per cycle, snapping the barrel to 0 deg.
  // 0.15 keeps real margin below the cycle minimum; do NOT raise it
  // back toward 0.19. The residual 6-16 deg gait swing is NOT a gate
  // problem — see the pitch low-pass in the hand-line block below.
  _computeGunTargetQuat(aimPitch, delta, isAiming, isFiring) {
    // v3.28 SIGN NOTE: the face quat uses R_x(-aimPitch), NOT +aimPitch.
    // aimPitch is computed in update() from the camera direction
    // (deadzone [-0.15, +0.12], damped x0.75): camera looking DOWN gives
    // a NEGATIVE aimPitch, and R_x(-aimPitch) pitches the barrel DOWN to
    // follow it (R_x(+a) applied to +Z gives y = -sin(a)). The old solver
    // used +aimPitch, which pitched the barrel the WRONG way — but the
    // old "Dynamic Level Weapon Alignment" block applied R_x(-aimPitch)
    // on top, so the two cancelled and the gun just stayed level in ADS.
    // With that block neutralised for the survivor, the + sign would
    // have left the barrel pointing UP while aiming DOWN (measured:
    // gun +15 deg vs camera -29 deg). -aimPitch makes the barrel track
    // the crosshair pitch (damped, deadzoned) as the formula intends.
    // v3.29 release-twist guard bookkeeping: clip age ticks while the
    // gun is in hand; the post-hit hold re-arms on every hit frame.
    this._gunClipAge = (this._gunClipAge || 0) + (delta || 0);
    if (this._hitReactT > 0) this._gunPostHitT = 0.35;
    else if (this._gunPostHitT > 0) this._gunPostHitT = Math.max(0, this._gunPostHitT - (delta || 0));
    const faceQuat = this.mesh.quaternion.clone();
    if (aimPitch) {
      faceQuat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -aimPitch));
    }
    // v3.34: grip->left-hand geometry is shared by the full hand line
    // (below) and the sprint yaw-only line — hoisted so both can read it.
    let handQuat = null;
    let gripLHDist = 0, gripLHDir = null, gripLHFacing = null;
    if (this.tpRifle && this.survivorLeftHand) {
      const gripW = this.tpRifle.getWorldPosition(new THREE.Vector3());
      const lhW = this.survivorLeftHand.getWorldPosition(new THREE.Vector3());
      const toLH = new THREE.Vector3().subVectors(lhW, gripW);
      const dist = toLH.length();
      const dir = dist > 1e-6 ? toLH.clone().normalize() : null;
      const facing = new THREE.Vector3(0, 0, 1).applyQuaternion(this.mesh.quaternion);
      gripLHDist = dist; gripLHDir = dir; gripLHFacing = facing;
      if (dir && dist > 0.15 && dist < 0.55 && dir.dot(facing) > 0.25) {
        // v3.40 PITCH LOW-PASS: the clip's left hand still bobs relative
        // to the grip through the gait, so the raw hand-line pitch swings
        // 6-16 deg per step even with the gate fixed. Smooth ONLY the
        // pitch of the grip->LH direction (tau 0.10 s, first-order lag);
        // yaw is passed through untouched, so the gun cannot lag a turn.
        // The basis is rebuilt from the smoothed direction exactly as
        // before — no solver redesign, no change to the sprint yaw branch
        // or the firing marker behaviour. State resets whenever the gate
        // fails, so a stale pitch can never snap back in.
        const pitchRaw = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
        this._gunHandPitchRaw = pitchRaw;
        const tau = this._gunHandPitchTau;
        const a = tau > 0 ? 1 - Math.exp(-(delta || 0) / tau) : 1;
        if (this._gunHandPitchSm == null) this._gunHandPitchSm = pitchRaw;
        else this._gunHandPitchSm += (pitchRaw - this._gunHandPitchSm) * a;
        const yawHL = Math.atan2(dir.x, dir.z);
        const cp = Math.cos(this._gunHandPitchSm), sp = Math.sin(this._gunHandPitchSm);
        const dirSm = new THREE.Vector3(Math.sin(yawHL) * cp, sp, Math.cos(yawHL) * cp);
        const up = new THREE.Vector3(0, 1, 0);
        let x = new THREE.Vector3().crossVectors(up, dirSm);
        if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
        x.normalize();
        const y = new THREE.Vector3().crossVectors(dirSm, x);
        handQuat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, dirSm));
      } else {
        this._gunHandPitchSm = null; // v3.40: gate failed — drop stale pitch
      }
    } else {
      this._gunHandPitchSm = null; // v3.40: no gun/hand — drop stale pitch
    }
    // v3.29: the hand line is only trusted when the ACTIVE clip is a
    // real two-handed grip clip (locomotion/idle) that has been playing
    // long enough to settle out of its crossfade — NOT the frozen end
    // frame of rifleFire, NOT a hit reaction, NOT a strike/stunt clip.
    // The geometry trust check above is the second gate, not the first.
    // While the left-hand IK is active (sprint / ADS / firing) the barrel
    // stays face-aligned and the IK holds the hand on the gun instead.
    // v3.31 NOTE: letting the barrel follow the hand line during
    // sprint was tried and REVERTED — it regressed (sprint gap mean
    // 0.057 -> 0.109 m, max 0.097 -> 0.226 m; gun pitched up ~30 deg
    // and swung 46.7 deg across the transition). Root cause: the
    // IK hand is reach-limited, so it floats between the shoulder and
    // the marker instead of sitting ON the barrel — pointing the
    // barrel at a floating hand feeds back and pitches the gun up
    // (the marker sits 0.09 above the grip, so the hand line alone
    // tilts the barrel ~17 deg). The hand line is only valid when
    // the hand is actually on the gun (run/walk/idle clips).
    const _cn = this.currentActionName || '';
    const _clipOK = _cn === 'idleAiming' || _cn === 'rifleIdle' || _cn === 'idle' ||
      _cn === 'rifleRun' || _cn === 'rifleWalk' ||
      _cn === 'jumpUp' || _cn === 'jumpLoop' || _cn === 'jumpDown' ||
      _cn.indexOf('run') === 0 || _cn.indexOf('walk') === 0 || _cn.indexOf('crouch') === 0;
    const wantHand = Boolean(handQuat) && _clipOK && this._gunClipAge > 0.25 &&
      this._gunPostHitT <= 0 && !this._lhPinActive && !isAiming && !this.isAiming && !isFiring;
    const target = wantHand ? 1 : 0;
    const step = delta > 0 ? delta / 0.22 : 1;
    this._gunHandBlend = THREE.MathUtils.clamp(
      this._gunHandBlend + THREE.MathUtils.clamp(target - this._gunHandBlend, -step, step), 0, 1);
    // v3.34 YAW-ONLY HAND LINE — SPRINT ONLY. The full hand line was
    // tried in v3.31 and REVERTED (see note above): pointing the barrel
    // at the reach-limited floating hand pitched the gun ~30 deg up and
    // swung it 46.7 deg. This variant keeps ONLY the yaw component of
    // the grip->hand direction: the barrel yaws diagonally across the
    // body (the run/walk diagonal, bringing the handguard toward the
    // left hand) while its PITCH stays exactly face-aligned — the yaw
    // is a world-Y rotation premultiplied onto faceQuat, which cannot
    // change pitch by construction. The IK hand floats 0.177-0.199 m
    // from the grip in sprint (probe_sprint_gates_v331.json), just
    // under the full hand line's 0.20 m trust floor — the yaw of that
    // vector is still well-defined (the hand is distinctly left of the
    // grip), so the yaw path uses a 0.12 m floor. _lhPinActive is
    // REQUIRED here (it implies sprinting + gun in HAND + Leon loaded
    // + no pose owner, since pose owners snap it off in
    // _applyLeftHandIK, which runs earlier in this same function).
    // Blend is separate (_gunYawBlend, same 0.22 s rate) so sprint
    // start/stop ramps smoothly with no snap; the last yaw quat is
    // held while the blend decays so a one-frame gate miss cannot
    // flicker the gun.
    let yawQuat = null;
    const _isSprintClip = _cn.indexOf('sprint') === 0;
    if (gripLHDir && gripLHFacing && this._lhPinActive && this.isSprinting && _isSprintClip &&
        gripLHDist > 0.12 && gripLHDist < 0.55 && gripLHDir.dot(gripLHFacing) > 0.25 &&
        this._gunClipAge > 0.25 && this._gunPostHitT <= 0 &&
        !isAiming && !this.isAiming && !isFiring) {
      const yawDir = Math.atan2(gripLHDir.x, gripLHDir.z);
      const yawFace = Math.atan2(gripLHFacing.x, gripLHFacing.z);
      let dYaw = yawDir - yawFace;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      dYaw = THREE.MathUtils.clamp(dYaw, -0.6, 0.6);
      yawQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dYaw).multiply(faceQuat);
    }
    if (yawQuat) this._gunYawQuat = yawQuat;
    const yawTarget = yawQuat ? 1 : 0;
    const yawStep = delta > 0 ? delta / 0.22 : 1;
    this._gunYawBlend = THREE.MathUtils.clamp(
      this._gunYawBlend + THREE.MathUtils.clamp(yawTarget - this._gunYawBlend, -yawStep, yawStep), 0, 1);
    let out = faceQuat;
    if (handQuat && this._gunHandBlend > 0) {
      out = this._gunHandBlend >= 1 ? handQuat : faceQuat.clone().slerp(handQuat, this._gunHandBlend);
    }
    if (this._gunYawQuat && this._gunYawBlend > 0) {
      out = this._gunYawBlend >= 1 ? this._gunYawQuat.clone() : out.clone().slerp(this._gunYawQuat, this._gunYawBlend);
    }
    return out;
  }

  // v3.20 SURVIVOR HOLSTER: animateHolster() drives the OPERATOR's hidden
  // procedural bones, so Q showed the "switch mode" text but Leon's visible
  // arms never moved and the gun never swapped (its timer never ran in the
  // survivor path either). This mirrors the same two phases on Leon's
  // Mixamo bones — right hand reaches over the shoulder, the gun swaps
  // sockets at the midpoint, then the arm settles into a guard (HOLSTER)
  // or a two-handed grip (DRAW). Runs after mixer.update() so it wins
  // the frame; when it ends the clip resumes.
  animateSurvivorHolster(delta) {
    this.holsterTimer -= delta;
    const progress = THREE.MathUtils.clamp(1.0 - (this.holsterTimer / this.holsterDuration), 0, 1);
    const RSh = this.survivorRightShoulder, REl = this.survivorRightForeArm;
    const LSh = this.survivorLeftShoulder, LEl = this.survivorLeftForeArm;
    if (this.holsterAction === 'HOLSTER') {
      if (progress < 0.5) {
        const t = progress / 0.5;
        // v3.27: Leon's Mixamo shoulders use +X for arm-forward (measured
        // aim pose LSh/RSh X ~+1.8); the old -X values were the operator's
        // convention and swung the arms BACKWARD on Leon. X signs flipped.
        if (RSh) RSh.rotation.set(0.50 + 1.35 * t, -0.40 + 0.20 * t, -0.10 + 0.55 * t);
        if (REl) REl.rotation.set(1.60 + 0.35 * t, 0.50 - 0.20 * t, 0);
        if (LSh) LSh.rotation.set(1.30 - 0.70 * t, 0.75 - 0.50 * t, 0.20 - 0.40 * t);
        if (LEl) LEl.rotation.set(0.70 + 0.50 * t, -0.50 + 0.30 * t, 0);
      } else {
        if (!this.holsterSwapped) {
          this.holsterSwapped = true;
          this.setWeaponLocation('BACK');
          if (window.soundEngine && window.soundEngine.playWeaponSling) window.soundEngine.playWeaponSling();
        }
        const t = (progress - 0.5) / 0.5;
        if (RSh) RSh.rotation.set(1.85 - 0.70 * t, -0.20 - 0.02 * t, 0.45 - 0.13 * t);
        if (REl) REl.rotation.set(1.95 - 0.13 * t, 0.30 - 0.02 * t, 0);
        if (LSh) LSh.rotation.set(0.60 + 0.65 * t, 0.25 - 0.03 * t, -0.20 - 0.12 * t);
        if (LEl) LEl.rotation.set(1.20 + 0.42 * t, -0.20 - 0.08 * t, 0);
      }
    } else { // DRAW
      if (progress < 0.5) {
        const t = progress / 0.5;
        if (RSh) RSh.rotation.set(1.15 + 0.70 * t, -0.22 + 0.02 * t, 0.32 + 0.13 * t);
        if (REl) REl.rotation.set(1.82 + 0.13 * t, 0.28 + 0.02 * t, 0);
        if (LSh) LSh.rotation.set(1.25 - 0.65 * t, 0.22 + 0.03 * t, -0.32 + 0.12 * t);
        if (LEl) LEl.rotation.set(1.62 - 0.42 * t, -0.28 + 0.08 * t, 0);
      } else {
        if (!this.holsterSwapped) {
          this.holsterSwapped = true;
          this.setWeaponLocation('HAND');
          if (window.soundEngine && window.soundEngine.playWeaponSling) window.soundEngine.playWeaponSling();
        }
        const t = (progress - 0.5) / 0.5;
        if (RSh) RSh.rotation.set(1.85 - 1.35 * t, -0.20 - 0.20 * t, 0.45 - 0.55 * t);
        if (REl) REl.rotation.set(1.95 - 0.35 * t, 0.30 + 0.20 * t, 0);
        if (LSh) LSh.rotation.set(0.60 + 0.70 * t, 0.25 + 0.50 * t, -0.20 + 0.40 * t);
        if (LEl) LEl.rotation.set(1.20 - 0.50 * t, -0.20 - 0.30 * t, 0);
      }
    }
    if (this.holsterTimer <= 0) {
      this.isHolstering = false;
      this.setWeaponLocation(this.userWeaponPreference);
    }
  }

  // v3.20 SURVIVOR PUNCH: no punch mocap clip exists in the assets, so the
  // punch is a procedural arm extension on Leon's Mixamo shoulders/elbows.
  // v3.27: Leon's Mixamo convention is +X for arm-forward (measured aim
  // pose LSh/RSh X ~+1.8) — the old -X values were the operator's
  // convention and would have swung the arms BACKWARD on Leon. X signs
  // flipped. The punching arm starts from a guard and snaps out on a sin
  // curve; the other arm holds a guard. Runs after mixer.update() so it
  // overrides the clip's arms for the punch; the legs/body keep the
  // locomotion clip.
  animateSurvivorPunch() {
    const progress = THREE.MathUtils.clamp(1.0 - (this.punchTimer / this.punchDuration), 0, 1);
    const t = Math.sin(progress * Math.PI); // 0 -> 1 -> 0
    const LSh = this.survivorLeftShoulder, LEl = this.survivorLeftForeArm;
    const RSh = this.survivorRightShoulder, REl = this.survivorRightForeArm;
    if (!LSh || !RSh) return;
    if (this.punchCombo === 0) { // LEFT JAB
      LSh.rotation.set(1.20 + 0.30 * t, 0.05, 0);
      if (LEl) LEl.rotation.set(1.90 - 1.75 * t, 0, 0);
      RSh.rotation.set(1.20, -0.20, 0.25);
      if (REl) REl.rotation.set(1.90, 0.20, 0);
    } else if (this.punchCombo === 1) { // RIGHT CROSS
      RSh.rotation.set(1.20 + 0.30 * t, -0.05, 0);
      if (REl) REl.rotation.set(1.90 - 1.75 * t, 0, 0);
      LSh.rotation.set(1.20, 0.20, -0.25);
      if (LEl) LEl.rotation.set(1.90, -0.20, 0);
    } else { // LEFT HOOK (arm across, elbow locked 90°)
      LSh.rotation.set(1.20 + 0.20 * t, 0.15 + 0.50 * t, 0);
      if (LEl) LEl.rotation.set(1.57, 0, 0);
      RSh.rotation.set(1.20, -0.20, 0.25);
      if (REl) REl.rotation.set(1.90, 0.20, 0);
    }
  }

  // v3.27 STANDING KICK (stationary K): no standing-kick mocap clip
  // exists in the assets, so the kick is a procedural leg swing on
  // Leon's Mixamo leg bones (mirrors the operator's animateKick).
  // Combo 0 = front snap kick, combo 1 = high roundhouse. Runs after
  // mixer.update() so it overrides the kicking leg; the body keeps its
  // locomotion/idle clip (the action selection no longer forces the
  // flyingKick clip for a stationary kick).
  animateSurvivorStandingKick() {
    const progress = THREE.MathUtils.clamp(1.0 - (this.kickTimer / this.kickDuration), 0, 1);
    const t = Math.sin(progress * Math.PI); // 0 -> 1 -> 0
    const RUp = this.survivorRightUpLeg, RLeg = this.survivorRightLeg, RFoot = this.survivorRightFoot;
    if (!RUp || !RLeg) return;
    // v3.27c: Leon's Mixamo leg bones carry a large rest Z (~+2.9 right /
    // ~-2.7 left) and the knee bends with NEGATIVE X. The first version
    // copied the operator's absolute values (thigh Z 0.35, knee +1.6),
    // which swung the leg straight UP and hyperextended the knee
    // (screenshot). Drive ONLY X (plus a small Y offset for the
    // roundhouse across-motion), preserving the clip's Y/Z.
    if (this.kickCombo === 0) {
      // HIT 1: FRONT SNAP PUSH KICK (midsection strike)
      // Support leg untouched — the idle clip already holds it standing.
      RUp.rotation.x = -1.85 * t;
      RLeg.rotation.x = (progress < 0.35 ? -1.6 : -0.05) * t;
      if (RFoot) RFoot.rotation.x = -0.45 * t;
      if (this.survivorSpine2) this.survivorSpine2.rotation.x = -0.35 * t;
    } else {
      // HIT 2: HIGH NECK ROUNDHOUSE KICK
      // Support leg untouched — the idle clip already holds it standing.
      if (this.survivorHips) this.survivorHips.rotation.y = -0.85 * t;
      if (this.survivorSpine2) this.survivorSpine2.rotation.set(-0.20 * t, 0.20 * t, -0.15 * t);
      let kneeExtension = 0;
      if (progress < 0.28) {
        const chamberP = progress / 0.28;
        RUp.rotation.x = -1.50 * chamberP;
        RUp.rotation.y += 0.15 * chamberP;
        kneeExtension = 1.75 * (1.0 - Math.sin(chamberP * Math.PI * 0.5) * 0.2);
      } else if (progress < 0.65) {
        const snapP = Math.min(1.0, (progress - 0.28) / 0.18);
        RUp.rotation.x = -1.48 * t;
        RUp.rotation.y += 0.15 * t;
        kneeExtension = 1.40 * (1.0 - snapP) + 0.01 * snapP;
      } else {
        const returnP = (progress - 0.65) / 0.35;
        RUp.rotation.x = -1.48 * (1.0 - returnP);
        RUp.rotation.y += 0.15 * (1.0 - returnP);
        kneeExtension = 1.20 * (1.0 - returnP);
      }
      RLeg.rotation.x = -kneeExtension;
      if (RFoot) RFoot.rotation.x = -0.35 * t;
    }
    // Guard arms (fists up) while kicking, same as the melee guard.
    this._applyMeleeGuard();
  }

  // v3.27 MELEE GUARD: boxing stance for melee mode (gun on back) —
  // fists up in front of the chin, elbows tucked. Replaces the rifle-aim
  // arms holding an invisible rifle, which read as a frozen "boxing
  // stance" the user reported. Runs after mixer.update().
  _applyMeleeGuard() {
    const LSh = this.survivorLeftShoulder, RSh = this.survivorRightShoulder;
    const LEl = this.survivorLeftForeArm, REl = this.survivorRightForeArm;
    if (LSh) LSh.rotation.set(1.25, 0.20, -0.25);
    if (RSh) RSh.rotation.set(1.25, -0.20, 0.25);
    if (LEl) LEl.rotation.set(1.95, -0.20, 0);
    if (REl) REl.rotation.set(1.95, 0.20, 0);
  }

  // v3.30 LEFT-HAND IK: during sprint and ADS the Mixamo clips leave
  // the left hand off the gun (sprintFwd is one-handed by design — the
  // arm pumps at the side; ADS floats 20-25 cm because the barrel must
  // stay on the crosshair). The v3.29 fixed-angle pin could not track
  // the bobbing gun (sprint gap 0.21-0.40 m across the cycle, probe
  // probe_sprint_lh_ik.json). This solves the left arm in closed loop
  // every frame: two-bone IK (law of cosines) on LeftArm + LeftForeArm
  // so the left palm lands on the front-grip marker (_lhGripMarker, a
  // child of tpRifle). The elbow keeps the clip's bend side (pole from
  // the live elbow), so the arm never flips. Runs after mixer.update()
  // so it wins the frame. The gun solver stays face-aligned while the
  // IK is active (it reads _lhPinActive) — the IK moves the HAND to
  // the gun, not the gun to the hand. Skipped while a punch/kick/
  // holster/hit/stunt owns the arms, and whenever the gun is not in
  // HAND. _lhIkWeight ramps 0<->1 at 5/s so the arm blends on/off
  // instead of snapping; a pose-owner snaps the weight to 0 at once.
  _applyLeftHandIK(delta, input) {
    // Hard pose-owners snap the IK off at once (their override owns the
    // arms this frame); otherwise the weight decays smoothly and the
    // arm eases back to the clip pose.
    const poseOwned = this.isPunching || this.isKicking || this.isHolstering || this.isDropkicking ||
      this.isRolling || this.isWallRunning || this.isWallBackflipping || this.isShootdodging ||
      this._hitReactT > 0 || this.isDead || this.isDying;
    if (!this.isSurvivorLoaded || this.weaponLocation !== 'HAND' || poseOwned) {
      this._lhPinActive = false;
      this._lhIkWeight = 0;
      return;
    }
    // v3.33: IK also engages while FIRING (mouseLeftHeld) — firing-strafe
    // had the same face-aligned-vs-diagonal gap as ADS-walk (LH 0.14-0.29 m,
    // probe_strafe_clean_v332.json). The IK moves ONLY the left arm onto
    // the marker; the gun solver keeps the barrel face-aligned while the
    // IK is active (it reads _lhPinActive), so the barrel NEVER follows
    // the hand — the v3.31 hand-line regression (gun pitched up ~30 deg)
    // cannot recur through this path.
    // v3.41: IK also engages in plain-W locomotion (runFwd, the walk
    // clip). The hand-line solver re-aims the barrel at the wrist every
    // frame, so in plain W the wrist floated a constant 8.8 cm off the
    // handguard centreline and NO clip pose could close it (v3.41
    // measurement, 8-pose invariance test). The IK pins the wrist to
    // the marker instead — same as ADS/sprint/firing already do. The
    // barrel goes face-aligned in plain W (it reads _lhPinActive), so
    // it stops bobbing with the gait and the arm flexes instead.
    const plainWalkIk = this.currentActionName === 'runFwd' && this.isMoving;
    const wantIk = Boolean(input && input.mouseRightHeld) || this.isAiming || Boolean(this.isSprinting) ||
      Boolean(input && input.mouseLeftHeld) || plainWalkIk;
    this._lhPinActive = wantIk;
    const rate = 5;
    this._lhIkWeight = THREE.MathUtils.clamp(
      this._lhIkWeight + THREE.MathUtils.clamp((wantIk ? 1 : 0) - this._lhIkWeight, -(delta || 0) * rate, (delta || 0) * rate), 0, 1);
    if (this._lhIkWeight <= 0) return;
    const LArm = this.survivorLeftArm, LFore = this.survivorLeftForeArm;
    const LHand = this.survivorLeftHand, LSh = this.survivorLeftShoulder;
    if (!LArm || !LFore || !LHand || !LSh || !this._lhGripMarker) return;
    // v3.36 PER-STATE MARKER (live probes v336b/v336d/v336f, standing):
    // 0.45 puts the palm mid-handguard in ADS idle (tSeg 0.531, LH 0.033,
    // elbow 89-92), sprint (tSeg 0.33, LH 0.051, elbow 52.2) and firing
    // Left/Right/Bwd/FwdRight/BwdLeft (tSeg ~0.53, LH 0.033-0.046,
    // elbow 31-81) — but it locks the elbow nearly straight (7.2 deg,
    // the v3.34 failure mode) in ADS WALK (7.2-21.6 deg) and in firing
    // Fwd/FwdLeft/BwdRight (7.2 deg constant; at 0.30 Fwd is 27-35 deg
    // and the two diagonals are 7-18 deg — pre-existing clip poses, not
    // a v3.36 regression). Those states keep 0.30. Set every frame so
    // the marker is correct the moment the IK engages.
    const firingLock = Boolean(input && input.mouseLeftHeld) &&
      (this.currentActionName === 'runFwd' || this.currentActionName === 'runFwdLeft' || this.currentActionName === 'runBwdRight');
    // v3.41: plain-W runFwd joins the 0.30 set — 0.45 locks the elbow in
    // the walk clip, same as ADS-walk (v3.36 note).
    this._lhGripMarker.position.z = ((this.isAiming && this.isMoving) || firingLock || this.currentActionName === 'runFwd') ? 0.34 : 0.45; // v4.08 M416 handguard rear z=0.326
    // Fresh world matrices: the mixer + spine dampening already ran
    // this frame, but the gun socket quat is one frame old here (the
    // gun solver runs later in updateSurvivorKinematics) — the marker
    // lags ~1 frame, which the closed loop absorbs.
    this.survivorModel.updateMatrixWorld(true);
    const S = LArm.getWorldPosition(new THREE.Vector3());
    const E = LFore.getWorldPosition(new THREE.Vector3());
    const W = LHand.getWorldPosition(new THREE.Vector3());
    const T = this._lhGripMarker.getWorldPosition(new THREE.Vector3());
    const L1 = E.distanceTo(S);
    const L2 = W.distanceTo(E);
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
    const toT = T.clone().sub(S);
    let d = toT.length();
    const sprintCap = (this.isSprinting && !this.isAiming && !(input && input.mouseLeftHeld)) ? 0.90 : 1.0;
    const maxD = (L1 + L2) * sprintCap - 0.001, minD = Math.abs(L1 - L2) + 0.001;
    if (d > maxD) { toT.multiplyScalar(maxD / d); d = maxD; }
    else if (d < minD) { toT.multiplyScalar(minD / d); d = minD; }
    const Tc = S.clone().add(toT);
    const n = toT.clone().normalize();
    // Pole: the elbow stays on the same side the clip bends it.
    const eDir = E.clone().sub(S);
    let pole = eDir.clone().addScaledVector(n, -eDir.dot(n));
    if (pole.lengthSq() < 1e-6) {
      pole = new THREE.Vector3(0, -1, 0).addScaledVector(n, n.y);
      if (pole.lengthSq() < 1e-6) pole = new THREE.Vector3(1, 0, 0).addScaledVector(n, -n.x);
    }
    pole.normalize();
    const cosA = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    const E2 = S.clone().addScaledVector(n, L1 * cosA).addScaledVector(pole, L1 * sinA);
    // Upper arm: rotate (E-S) onto (E2-S).
    const u = eDir.clone().normalize();
    const u2 = E2.clone().sub(S).normalize();
    const qU = new THREE.Quaternion().setFromUnitVectors(u, u2);
    const qArmWorld = LArm.getWorldQuaternion(new THREE.Quaternion());
    const qArmWorldNew = qU.clone().multiply(qArmWorld);
    // Forearm: after the upper-arm rotation its direction is qU * f;
    // rotate that onto (Tc-E2).
    const f = W.clone().sub(E).normalize();
    const fAfter = f.clone().applyQuaternion(qU);
    const f2 = Tc.clone().sub(E2).normalize();
    const qF = new THREE.Quaternion().setFromUnitVectors(fAfter, f2);
    const qForeWorld = LFore.getWorldQuaternion(new THREE.Quaternion());
    const qForeWorldNew = qF.clone().multiply(qU).multiply(qForeWorld);
    // World -> local (LeftArm's parent is LeftShoulder; LeftForeArm's
    // parent is LeftArm, whose world quat is now qArmWorldNew).
    const qShWorld = LSh.getWorldQuaternion(new THREE.Quaternion());
    const qArmLocal = qShWorld.clone().invert().multiply(qArmWorldNew);
    const qForeLocal = qArmWorldNew.clone().invert().multiply(qForeWorldNew);
    // Blend: slerp the clip pose toward the IK pose by the weight.
    LArm.quaternion.slerp(qArmLocal, this._lhIkWeight);
    LFore.quaternion.slerp(qForeLocal, this._lhIkWeight);
  }

  // v3.27 T-POSE FALLBACK: no mixer action is running (Leon's FBX clips
  // failed to load or are still streaming, so activeAction is null). Drive
  // a procedural neutral pose so Leon NEVER shows the Mixamo bind pose
  // (arms straight out, T-pose) while the character controller moves him.
  // Arms hang at the sides (shoulder X ~3.3 = arm down — measured: X~0.3
  // is arm UP, X~1.86 is arm forward, so DOWN is ~3.3; Z ~±0.1 = close
  // to the body — NOT the bind pose X 1.56 / Z ±1.61, arms out).
  // LEGS — v3.27b FIX: the thigh does NOT use the shoulder convention.
  // Measured in the live idleAiming clip: thigh Z is L -2.74 / R +2.9
  // with the feet on the ground, and the wall-run code also plants the
  // legs with Z ~π-0.4. The thigh points DOWN only when Z ~±π; Z ~0
  // points it straight UP — the old code (Z ±0.05) put the feet 0.91 m
  // above the hips, so Leon read as upside down. Slight spread (π-0.25)
  // for a natural stance; X swing kept for the walk. Knee bends BACK
  // (shin X negative, as in the live clip: -0.59) — most bent when its
  // thigh swings forward, straightening when back.
  // Once a real clip loads and fadeToAction plays it, the watchdog stops
  // calling this and the mocap clip takes over.
  _applyNoClipFallbackPose(delta, isMoving) {
    if (isMoving) this._fallbackWalkPhase = (this._fallbackWalkPhase || 0) + delta * 7;
    const ph = this._fallbackWalkPhase || 0;
    const swing = isMoving ? Math.sin(ph) : 0;
    const LSh = this.survivorLeftShoulder, RSh = this.survivorRightShoulder;
    const LEl = this.survivorLeftForeArm, REl = this.survivorRightForeArm;
    // v3.27b: shoulder X is measured from UP (X~0.3 = arm straight up,
    // X~1.86 = arm forward) — so arms DOWN is X~3.3, NOT X~0.25. The
    // first version (X 0.25) put the arms straight UP (screenshot).
    if (LSh) LSh.rotation.set(3.30 - 0.20 * swing, 0, -0.10);
    if (RSh) RSh.rotation.set(3.30 + 0.20 * swing, 0, 0.10);
    if (LEl) LEl.rotation.set(0.30, 0, 0);
    if (REl) REl.rotation.set(0.30, 0, 0);
    const LUp = this.survivorLeftUpLeg, RUp = this.survivorRightUpLeg;
    const LLeg = this.survivorLeftLeg, RLeg = this.survivorRightLeg;
    if (LUp) LUp.rotation.set(0.45 * swing, 0, -(Math.PI - 0.25));
    if (RUp) RUp.rotation.set(-0.45 * swing, 0, Math.PI - 0.25);
    if (LLeg) LLeg.rotation.set(-(0.10 + 0.45 * Math.max(0, swing)), 0, 0);
    if (RLeg) RLeg.rotation.set(-(0.10 + 0.45 * Math.max(0, -swing)), 0, 0);
  }

  // Prince of Persia Side Wall Run for Leon S. Kennedy / Mixamo Skeleton
  // Exact procedural kinematics: legs plant and stick firmly to the vertical wall face with 22° athletic tilt
  animateSurvivorWallRun() {
    if (!this.survivorModel) return;

    let isLeftWall = this.wallRunSide === 'LEFT';
    if (this.wallNormal) {
      const toWallLocal = this.wallNormal.clone().negate().applyQuaternion(this.mesh.quaternion.clone().invert());
      isLeftWall = toWallLocal.x < 0;
      this.wallRunSide = isLeftWall ? 'LEFT' : 'RIGHT';
    }

    // 22° athletic body lean into the wall with forward running pitch
    const tiltZ = isLeftWall ? -0.38 : 0.38;
    this.survivorModel.rotation.z = tiltZ;
    this.survivorModel.rotation.x = 0.12;

    const runCycle = Math.sin(this.wallRunTimer * 16);

    if (isLeftWall) {
      // Wall is on player's LEFT:
      // Both legs angle towards the wall face with alternating stride cadence
      if (this.survivorLeftUpLeg) this.survivorLeftUpLeg.rotation.set(runCycle * 0.75, 0.05, Math.PI - 0.38);
      if (this.survivorLeftLeg) this.survivorLeftLeg.rotation.set(Math.max(0.20, runCycle * 0.90 + 0.35), 0, 0);

      if (this.survivorRightUpLeg) this.survivorRightUpLeg.rotation.set(-runCycle * 0.75, 0.05, Math.PI - 0.42);
      if (this.survivorRightLeg) this.survivorRightLeg.rotation.set(Math.max(0.20, -runCycle * 0.90 + 0.35), 0, 0);

      // Left arm (wall-side) reaches out towards wall for parkour stabilization
      if (this.survivorLeftArm) this.survivorLeftArm.rotation.set(0.40, 0.20, 0.80);
      if (this.survivorLeftForeArm) this.survivorLeftForeArm.rotation.set(0.30, 0, 0);

      // Right arm (outside) pumps dynamically with running cadence
      if (this.survivorRightArm) this.survivorRightArm.rotation.set(runCycle * 0.60 - 0.30, 0, -0.90);
      if (this.survivorRightForeArm) this.survivorRightForeArm.rotation.set(-0.80, 0, 0);
    } else {
      // Wall is on player's RIGHT:
      // Both legs angle towards the wall face with alternating stride cadence
      if (this.survivorRightUpLeg) this.survivorRightUpLeg.rotation.set(runCycle * 0.75, -0.05, -Math.PI + 0.38);
      if (this.survivorRightLeg) this.survivorRightLeg.rotation.set(Math.max(0.20, runCycle * 0.90 + 0.35), 0, 0);

      if (this.survivorLeftUpLeg) this.survivorLeftUpLeg.rotation.set(-runCycle * 0.75, -0.05, -Math.PI + 0.42);
      if (this.survivorLeftLeg) this.survivorLeftLeg.rotation.set(Math.max(0.20, -runCycle * 0.90 + 0.35), 0, 0);

      // Right arm (wall-side) reaches out towards wall
      if (this.survivorRightArm) this.survivorRightArm.rotation.set(0.40, -0.20, -0.80);
      if (this.survivorRightForeArm) this.survivorRightForeArm.rotation.set(0.30, 0, 0);

      // Left arm (outside) pumps dynamically
      if (this.survivorLeftArm) this.survivorLeftArm.rotation.set(runCycle * 0.60 - 0.30, 0, 0.90);
      if (this.survivorLeftForeArm) this.survivorLeftForeArm.rotation.set(-0.80, 0, 0);
    }

    if (this.survivorSpine2) {
      this.survivorSpine2.rotation.set(0.06, isLeftWall ? -0.12 : 0.12, 0);
    }
  }


  // =========================================================================
  // v4.08 M416 (Sculta model) + SKINS + SCOPES — Zakariya: purani code-wali
  // gun hata ke asal M416, menu se skin/scope select. Model Sculta axes me
  // hai (X = stock->muzzle, Y up, Z side); game gun-local frame Z forward
  // hai, isliye inner group rotation.y=-PI/2 (sculta X -> game Z, ejection
  // port game +X = right side). Origin = pistol grip centre (purani gun
  // jaisa hi), taaki right-hand socket aur gun solver bina badle chalein.
  // Left palm marker handguard ke neeche hai, IK wahi purana hai.
  // Skins shader-code se banti hain (koi texture download nahi), design
  // poori gun par ek saath flow hota hai. Scope teeno loading screen par
  // hi load hote hain (loadWithTimeout queue), match me download nahi.
  // =========================================================================
  _gunSkinGLSL() { return `
uniform int uSkin; uniform float uTime; uniform float uPart; uniform vec3 uOffset;
varying vec3 vSkinPos; varying vec3 vSkinNor;
float shash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float snoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
 return mix(mix(shash(i),shash(i+vec2(1,0)),f.x),mix(shash(i+vec2(0,1)),shash(i+vec2(1,1)),f.x),f.y);}
float sfbm(vec2 p){float v=0.0,a=0.5;for(int i=0;i<4;i++){v+=a*snoise(p);p=p*2.03+vec2(17.3,9.1);a*=0.5;}return v;}
vec3 voro(vec2 p){vec2 ip=floor(p),fp=fract(p);float f1=8.0,f2=8.0;float id=0.0;
 for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 g=vec2(float(i),float(j));
  vec2 o=vec2(shash(ip+g),shash(ip+g+19.19));vec2 r=g+o-fp;float d=dot(r,r);
  if(d<f1){f2=f1;f1=d;id=shash(ip+g+7.7);}else if(d<f2){f2=d;}}
 return vec3(sqrt(f1),sqrt(f2),id);}
float lineAt(float x,float w){return 1.0-smoothstep(w,w*2.2,abs(x));}
`; }
  _gunSkinMain() { return `
 vec3 skinCol=diffuseColor.rgb; vec3 skinGlow=vec3(0.0); float skinRough=0.42; float skinMetal=0.35;
 if(uSkin>0){
  vec3 p=vSkinPos+uOffset;
  float u=clamp((p.x+0.41)/0.92,0.0,1.0);          /* 0=stock 1=muzzle */
  float v=clamp((p.y+0.285)/0.38,0.0,1.0);
  vec2 xy=vec2(p.x,p.y);
  float grain=0.92+0.16*snoise(xy*420.0);
  float wear=smoothstep(0.72,0.95,sfbm(xy*55.0+3.0))*0.10;
  if(uSkin==1){ /* ---------- GLACIER ICE ---------- */
   vec3 deep=vec3(0.015,0.10,0.28), mid=vec3(0.05,0.42,0.78), pale=vec3(0.62,0.90,1.0), white=vec3(0.94,0.99,1.0);
   vec3 base=mix(deep,mid,smoothstep(0.0,0.55,u)); base=mix(base,pale,smoothstep(0.55,1.0,u)*0.45);
   if(uPart>1.5&&uPart<2.5) base=mix(base,pale,0.30);            /* magazine = solid ice */
   if(uPart>2.5&&uPart<3.5) base=mix(base,deep,0.35);            /* stock/grip deeper */
   vec3 vo=voro(xy*26.0);
   float facet=0.72+0.55*vo.z;
   float crack=1.0-smoothstep(0.0,0.028,vo.y-vo.x);
   float frost=smoothstep(0.45,0.85,sfbm(xy*38.0));
   skinCol=base*facet;
   skinCol=mix(skinCol,white,frost*0.18);
   skinCol=mix(skinCol,white,crack*0.65);
   float vein=lineAt(sin((p.x*2.4+p.y*5.5)*6.2831)*0.5+sfbm(xy*14.0)-0.5,0.035);
   skinGlow=vec3(0.25,0.75,1.0)*(crack*0.55+vein*0.35);
   skinRough=0.16+0.25*frost; skinMetal=0.05;
  }else if(uSkin==2){ /* ---------- CRIMSON DRAGON ---------- */
   vec3 charcoal=vec3(0.035,0.03,0.035), red=vec3(0.55,0.03,0.02), bright=vec3(0.95,0.16,0.03), gold=vec3(0.98,0.72,0.22);
   vec2 sp=vec2(p.x*34.0,p.y*34.0);
   float row=floor(sp.y); sp.x+=mod(row,2.0)*0.5;
   vec2 cell=vec2(fract(sp.x)-0.5,fract(sp.y));
   float scaleD=length(vec2(cell.x*1.15,cell.y-0.15));
   float scaleEdge=smoothstep(0.46,0.52,scaleD);
   float scaleShade=0.62+0.48*smoothstep(0.55,0.05,scaleD);
   vec3 base=mix(charcoal,red,smoothstep(0.05,0.75,u));
   if(uPart>1.5&&uPart<2.5) base=mix(red,bright,clamp((0.02-p.y)*2.4,0.0,1.0)); /* mag flame tip */
   skinCol=base*scaleShade;
   skinCol=mix(skinCol,charcoal*0.7,scaleEdge*0.8);
   float stripe=max(lineAt(p.y-0.028,0.0016),lineAt(p.y+0.052,0.0016));
   stripe*=step(0.12,u)*step(u,0.92);
   skinCol=mix(skinCol,gold,stripe);
   if(uPart>3.5&&uPart<4.5) skinCol=mix(skinCol,gold,0.75);                /* rail/barrel/muzzle gold */
   skinGlow=vec3(1.0,0.22,0.02)*pow(clamp((0.0-p.y)*2.0,0.0,1.0),2.0)*step(1.5,uPart)*step(uPart,2.5)*0.7;
   skinRough=mix(0.38,0.20,stripe); skinMetal=mix(0.45,1.0,max(stripe,step(3.5,uPart)*step(uPart,4.5)));
  }else if(uSkin==3){ /* ---------- NEON CYBER ---------- */
   vec3 base=mix(vec3(0.03,0.015,0.07),vec3(0.07,0.02,0.13),u);
   vec2 gp=xy*34.0;
   vec2 cellId=floor(gp); vec2 gf=abs(fract(gp)-0.5);
   float grid=1.0-smoothstep(0.44,0.5,max(gf.x,gf.y));
   float trace=0.0; float node=0.0;
   float h=shash(cellId);
   if(h>0.45) trace=max(trace,lineAt(fract(gp.y)-0.5,0.020));
   if(h<0.62) trace=max(trace,lineAt(fract(gp.x)-0.5,0.020));
   node=smoothstep(0.16,0.05,length(fract(gp)-0.5))*step(0.78,h);
   float hex=smoothstep(0.75,0.95,snoise(xy*16.0))*0.25;
   float strip=lineAt(p.y-0.012,0.0011)*step(0.18,u)*step(u,0.95);
   float pulse=0.75+0.45*sin(uTime*2.6-u*9.0);
   skinCol=base+vec3(0.10,0.02,0.22)*hex;
   vec3 cyan=vec3(0.05,0.95,1.0), magenta=vec3(1.0,0.10,0.75);
   vec3 traceCol=mix(cyan,magenta,step(0.5,u));
   skinCol=mix(skinCol,traceCol*0.55,clamp(trace+node,0.0,1.0));
   skinCol=mix(skinCol,cyan,strip);
   skinGlow=(traceCol*(trace*0.9+node*1.6)+cyan*strip*1.8)*pulse;
   skinRough=0.30; skinMetal=0.55;
  }else if(uSkin==4){ /* ---------- ROYAL GOLD ---------- */
   vec3 black=vec3(0.025,0.022,0.02), gold=vec3(0.98,0.70,0.20), paleGold=vec3(1.0,0.88,0.52);
   vec2 dp=vec2((p.x+p.y)*17.0,(p.x-p.y)*17.0);
   vec2 df=abs(fract(dp)-0.5);
   float lattice=smoothstep(0.455,0.5,max(df.x,df.y));
   float dotm=smoothstep(0.13,0.06,length(fract(dp)-0.5));
   float border=max(lineAt(p.y-0.034,0.0018),lineAt(p.y+0.058,0.0018))*step(0.10,u)*step(u,0.94);
   float goldMask=clamp(lattice*0.9+dotm+border,0.0,1.0);
   vec3 base=black*(0.8+0.5*sfbm(xy*30.0));
   if(uPart>1.5&&uPart<3.5){ base=mix(gold*0.75,paleGold,clamp(v,0.0,1.0)); goldMask=max(goldMask,0.85-lattice*0.55); }
   if(uPart>3.5&&uPart<4.5) goldMask=1.0;
   skinCol=mix(base,mix(gold,paleGold,sfbm(xy*60.0)),goldMask);
   skinGlow=vec3(1.0,0.72,0.25)*goldMask*0.10;
   skinRough=mix(0.42,0.18,goldMask); skinMetal=mix(0.35,1.0,goldMask);
  }else if(uSkin==5){ /* ---------- TACTICAL CAMO ---------- */
   float n1=sfbm(xy*19.0), n2=sfbm(xy*33.0+40.0), n3=sfbm(xy*61.0+80.0);
   vec3 tan=vec3(0.55,0.46,0.30), olive=vec3(0.30,0.34,0.18), brown=vec3(0.32,0.22,0.13), dark=vec3(0.13,0.13,0.11), sand=vec3(0.72,0.62,0.44);
   vec3 base=tan;
   base=mix(base,olive,smoothstep(0.42,0.52,n1));
   base=mix(base,brown,smoothstep(0.55,0.65,n2));
   base=mix(base,dark,smoothstep(0.62,0.72,n1*n2*1.7));
   base=mix(base,sand,smoothstep(0.68,0.8,n3)*0.7);
   float chev=step(0.5,fract((p.x-p.y)*22.0))*step(1.5,uPart)*step(uPart,2.5);
   base=mix(base,dark,chev*0.45);                                /* magazine chevrons */
   float stencil=lineAt(p.y-0.02,0.0015)*step(0.25,u)*step(u,0.8);
   base=mix(base,vec3(0.9,0.88,0.8),stencil*0.45);
   if(uPart>3.5&&uPart<4.5) base=mix(base,dark,0.55);
   skinCol=base; skinRough=0.82; skinMetal=0.02;
  }
  skinCol*=grain; skinCol=mix(skinCol,vec3(0.75),wear*0.35);
  diffuseColor.rgb=pow(clamp(skinCol,0.0,1.0),vec3(2.2));
 }
`; }

  setGunSkin(id) {
    this._gunSkinId = Math.max(0, Math.min(5, id | 0));
    if (this._gunSkinUniform) this._gunSkinUniform.value = this._gunSkinId;
    try { localStorage.setItem('outbreak_gun_skin', String(this._gunSkinId)); } catch (e) {}
  }
  setGunScope(key) {
    this._gunScopeKey = ['none', 'reddot', 'x2', 'x4'].includes(key) ? key : 'reddot';
    for (const k in (this._gunScopes || {})) this._gunScopes[k].visible = (k === this._gunScopeKey);
    for (const k in (this._gunScopesFp || {})) this._gunScopesFp[k].visible = (k === this._gunScopeKey);
    try { localStorage.setItem('outbreak_gun_scope', this._gunScopeKey); } catch (e) {}
  }

  loadM416() {
    if (this._m416LoadStarted || typeof THREE.GLTFLoader === 'undefined') return;
    this._m416LoadStarted = true;
    const loader = new THREE.GLTFLoader();
    const parts = {};
    let pending = 4;
    const done = () => { this._m416PartsSettled++; if (--pending === 0 && parts.rifle) this._installM416(parts); };
    const load = (key, url) => loadWithTimeout(loader, url,
      (g) => { parts[key] = g.scene; done(); },
      (err) => { console.warn('[Player] M416 part failed, purani gun rahegi:', url, err); done(); },
      { timeoutMs: 15000, retries: 2, priority: 1 });
    load('rifle', 'assets/gun/m416.glb');
    load('reddot', 'assets/gun/scope_reddot.glb');
    load('x2', 'assets/gun/scope_2x.glb');
    load('x4', 'assets/gun/scope_4x.glb');
  }

  _applyGunSkinShader(root, isScope) {
    const partOf = (name) => {
      if (isScope) return 5;
      if (/magazine|mag_rib|mag_plate/.test(name)) return 2;
      if (/stock|grip|buttpad/.test(name)) return 3;
      if (/barrel|muzzle|rail|front|rear|charging|pins|selector|trigger|bolt|forward|shell|eject|port|castle|hg_nut|buffer|mlok/.test(name)) return 4;
      return 1;
    };
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true;
      if (!o.material || o.material.name === 'glass') return;
      const m = o.material.clone();
      const part = partOf(o.name || '');
      const skinU = this._gunSkinUniform, timeU = this._gunTimeUniform;
      const glsl = this._gunSkinGLSL(), main = this._gunSkinMain();
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uSkin = skinU;
        sh.uniforms.uTime = timeU;
        sh.uniforms.uPart = { value: part };
        sh.uniforms.uOffset = { value: isScope ? new THREE.Vector3(-0.02, 0.062, 0) : new THREE.Vector3(0, 0, 0) };
        sh.vertexShader = 'varying vec3 vSkinPos; varying vec3 vSkinNor;\n' + sh.vertexShader.replace(
          '#include <begin_vertex>', '#include <begin_vertex>\n vSkinPos=position; vSkinNor=normal;');
        sh.fragmentShader = (glsl + '\n' + sh.fragmentShader)
          .replace('#include <map_fragment>', '#include <map_fragment>\n' + main)
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n if(uSkin>0) roughnessFactor=skinRough;')
          .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n if(uSkin>0) metalnessFactor=skinMetal;')
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n if(uSkin>0) totalEmissiveRadiance+=skinGlow;');
      };
      m.customProgramCacheKey = () => 'm416skin';
      o.material = m;
    });
  }

  _buildM416Inner(parts) {
    // Sculta frame: grip centre (-0.094,-0.09,0), barrel y=0.014,
    // muzzle x=0.509, stock x=-0.408, handguard x 0.12..0.356 y -0.017..0.045,
    // rail top y=0.061. Inner scale 1.526 x gunGroup net 0.636 = 0.97,
    // lambai ~0.89 m asal M416. Offset grip centre ko origin par lata hai.
    const inner = new THREE.Group();
    inner.rotation.y = -Math.PI / 2;
    inner.scale.setScalar(1.526);
    inner.position.set(0, 0.137, 0.193); // +0.05 aage: lamba stock chehre me na ghuse
    const rifle = parts.rifle;
    this._applyGunSkinShader(rifle, false);
    inner.add(rifle);
    const scopes = {};
    for (const k of ['reddot', 'x2', 'x4']) {
      if (!parts[k]) continue;
      const s = parts[k];
      s.position.set(-0.02, 0.062, 0); // rail par, skins test file jaisa
      this._applyGunSkinShader(s, true);
      s.visible = (k === this._gunScopeKey);
      inner.add(s);
      scopes[k] = s;
    }
    return { inner, scopes };
  }

  _installM416(parts) {
    // Third-person gun: purana procedural model hatao, marker/muzzle rakho.
    const tp = this._buildM416Inner(parts);
    if (this.tpRifle) {
      const old = this.tpRifle.children.filter((c) => c !== this._lhGripMarker &&
        c !== this.tpMuzzlePoint && c !== this.tpMuzzleFlash && c !== this.tpMuzzleLight);
      old.forEach((c) => this.tpRifle.remove(c));
      this.tpRifle.add(tp.inner);
      this._gunScopes = tp.scopes;
      // Muzzle ab asal barrel ke sire par: y 0.158, z 0.92 (gun-local).
      if (this.tpMuzzlePoint) this.tpMuzzlePoint.position.set(0, 0.158, 0.99);
      if (this.tpMuzzleFlash) this.tpMuzzleFlash.position.set(0, 0.158, 0.99);
      if (this.tpMuzzleLight) this.tpMuzzleLight.position.set(0, 0.158, 0.99);
      // Left palm marker: handguard ke neeche (y 0.105), z IK set karta hai.
      if (this._lhGripMarker) this._lhGripMarker.position.y = 0.105;
    }
    // First-person gun: clone (geometry share, material clone shader ke liye).
    if (this.fpRifle) {
      const cloneParts = { rifle: parts.rifle.clone(true) };
      for (const k of ['reddot', 'x2', 'x4']) if (parts[k]) cloneParts[k] = parts[k].clone(true);
      const fp = this._buildM416Inner(cloneParts);
      const oldFp = this.fpRifle.children.filter((c) =>
        c !== this.fpMuzzlePoint && c !== this.fpMuzzleFlash && c !== this.fpMuzzleLight);
      oldFp.forEach((c) => this.fpRifle.remove(c));
      this.fpRifle.add(fp.inner);
      this._gunScopesFp = fp.scopes;
      if (this.fpMuzzlePoint) this.fpMuzzlePoint.position.set(0, 0.158, 0.99);
      if (this.fpMuzzleFlash) this.fpMuzzleFlash.position.set(0, 0.158, 0.99);
      if (this.fpMuzzleLight) this.fpMuzzleLight.position.set(0, 0.158, 0.99);
    }
    this.setGunSkin(this._gunSkinId);
    this.setGunScope(this._gunScopeKey);
    this._m416Installed = true; // v4.12: gate tabhi khule jab asal gun lag jaye
    console.log('[Player] M416 installed (skin ' + this._gunSkinId + ', scope ' + this._gunScopeKey + ')');
  }

  // Create High-Detail 3D Tactical M4A1 Carbine
  createDetailedM4A1(isFirstPerson = false) {
    const gunGroup = new THREE.Group();
    const rifleOffsetGroup = new THREE.Group();
    rifleOffsetGroup.position.set(0, 0.125, 0.09);
    gunGroup.add(rifleOffsetGroup);

    // Military PBR materials
    const rifleDark = new THREE.MeshStandardMaterial({ color: 0x242830, roughness: 0.52, metalness: 0.58 });
    const rifleTan = new THREE.MeshStandardMaterial({ color: 0x8c785b, roughness: 0.70, metalness: 0.15 });
    const steelMetal = new THREE.MeshStandardMaterial({ color: 0x667080, roughness: 0.35, metalness: 0.85 });
    const opticGlass = new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.55 });
    const reticleRed = new THREE.MeshBasicMaterial({ color: 0xff1133 });

    // 1. Upper Receiver & Picatinny Rail
    const upperRec = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.085, 0.38), rifleDark);
    upperRec.position.set(0, 0.02, 0);
    upperRec.castShadow = true;

    const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.018, 0.38), rifleDark);
    topRail.position.set(0, 0.068, 0);

    const brassDeflector = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.035, 0.045), rifleDark);
    brassDeflector.position.set(0.042, 0.025, 0.02);
    const forwardAssist = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.009, 0.040, 6), steelMetal);
    forwardAssist.position.set(0.040, 0.030, -0.06);
    forwardAssist.rotation.set(0, 0, -Math.PI / 4);

    const boltCarrier = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.026, 0.08), steelMetal);
    boltCarrier.position.set(0.035, 0.022, 0.04);

    const chargingHandle = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.015, 0.024), steelMetal);
    chargingHandle.position.set(0, 0.055, -0.19);

    rifleOffsetGroup.add(upperRec, topRail, brassDeflector, forwardAssist, boltCarrier, chargingHandle);

    // 2. Lower Receiver, Trigger & Ergonomic Pistol Grip
    const lowerRec = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.080, 0.28), rifleDark);
    lowerRec.position.set(0, -0.045, 0.02);
    lowerRec.castShadow = true;

    const magwell = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.085, 0.11), rifleDark);
    magwell.position.set(0, -0.080, 0.10);

    const triggerGuard = new THREE.Mesh(new THREE.BoxGeometry(0.030, 0.032, 0.080), steelMetal);
    triggerGuard.position.set(0, -0.092, -0.02);
    const trigger = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.028, 0.012), steelMetal);
    trigger.position.set(0, -0.082, -0.01);
    trigger.rotation.x = -0.18;

    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.155, 0.075), rifleTan);
    grip.position.set(0, -0.125, -0.09);
    grip.rotation.x = -0.38;
    grip.castShadow = true;

    rifleOffsetGroup.add(lowerRec, magwell, triggerGuard, trigger, grip);

    // 3. Curved 30-Round PMAG Magazine
    const magGroup = new THREE.Group();
    magGroup.position.set(0, -0.17, 0.09);
    magGroup.rotation.x = -0.26;

    const magBody = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.22, 0.095), rifleDark);
    magBody.castShadow = true;
    magGroup.add(magBody);

    for (let r = -1.5; r <= 1.5; r++) {
      const magRib = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.012, 0.098), rifleTan);
      magRib.position.set(0, r * 0.045, 0);
      magGroup.add(magRib);
    }

    const floorplate = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.020, 0.105), rifleTan);
    floorplate.position.set(0, -0.115, 0);
    magGroup.add(floorplate);
    rifleOffsetGroup.add(magGroup);

    // 4. Free-Float Quad-Rail Handguard & Angled Foregrip (AFG)
    const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.072, 0.32), rifleDark);
    handguard.position.set(0, 0.015, 0.35);
    handguard.castShadow = true;

    for (let s of [-0.038, 0.038]) {
      const railCover = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.045, 0.22), rifleTan);
      railCover.position.set(s, 0.015, 0.35);
      rifleOffsetGroup.add(railCover);
    }

    const afg = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.052, 0.14), rifleTan);
    afg.position.set(0, -0.052, 0.32);
    afg.rotation.x = -0.22;
    afg.castShadow = true;

    const afgStop = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.030, 0.022), rifleDark);
    afgStop.position.set(0, -0.070, 0.38);
    rifleOffsetGroup.add(handguard, afg, afgStop);

    // 5. Tactical Holographic Optic Sight & PEQ-15 Laser Box
    const holoHood = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.065, 0.13), rifleDark);
    holoHood.position.set(0, 0.082, 0.06);
    const holoBase = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.020, 0.12), rifleDark);
    holoBase.position.set(0, 0.050, 0.06);
    const holoGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.042, 0.042), opticGlass);
    holoGlass.position.set(0, 0.082, 0.122);
    const holoReticle = new THREE.Mesh(new THREE.CircleGeometry(0.006, 8), reticleRed);
    holoReticle.position.set(0, 0.082, 0.123);
    rifleOffsetGroup.add(holoHood, holoBase, holoGlass, holoReticle);

    const peqBox = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.038, 0.11), rifleTan);
    peqBox.position.set(0, 0.068, 0.36);
    const peqLens = new THREE.Mesh(new THREE.CircleGeometry(0.008, 8), reticleRed);
    peqLens.position.set(0.015, 0.068, 0.416);
    rifleOffsetGroup.add(peqBox, peqLens);

    // 6. Barrel, Gas Block & Flash Hider
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.38, 8), steelMetal);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.015, 0.64);
    barrel.castShadow = true;

    const compensator = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.085, 8), steelMetal);
    compensator.rotation.x = Math.PI / 2;
    compensator.position.set(0, 0.015, 0.84);
    rifleOffsetGroup.add(barrel, compensator);

    // 7. Retractable SOPMOD Stock
    const bufferTube = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.18, 8), steelMetal);
    bufferTube.rotation.x = Math.PI / 2;
    bufferTube.position.set(0, 0.022, -0.24);

    const stockBody = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.125, 0.22), rifleTan);
    stockBody.position.set(0, 0.015, -0.32);
    stockBody.castShadow = true;

    const rubberPad = new THREE.Mesh(new THREE.BoxGeometry(0.070, 0.130, 0.025), rifleDark);
    rubberPad.position.set(0, 0.015, -0.43);
    rifleOffsetGroup.add(bufferTube, stockBody, rubberPad);

    // Physical Muzzle Point Anchor
    const muzzlePoint = new THREE.Object3D();
    muzzlePoint.position.set(0, 0.14, 0.99);
    gunGroup.add(muzzlePoint);
    gunGroup.muzzlePoint = muzzlePoint;

    // 3D Fiery Muzzle Flash Mesh
    const muzzleFlash = this.createMuzzleFlashMesh();
    muzzleFlash.position.copy(muzzlePoint.position);
    muzzleFlash.visible = false;
    gunGroup.add(muzzleFlash);
    gunGroup.muzzleFlash = muzzleFlash;

    // Muzzle Point Light
    const muzzleLight = new THREE.PointLight(0xffaa22, 0, 16);
    muzzleLight.position.copy(muzzlePoint.position);
    gunGroup.add(muzzleLight);
    gunGroup.muzzleLight = muzzleLight;

    if (isFirstPerson) {
      this.fpMuzzlePoint = muzzlePoint;
      this.fpMuzzleFlash = muzzleFlash;
      this.fpMuzzleLight = muzzleLight;
    } else {
      this.tpMuzzlePoint = muzzlePoint;
      this.tpMuzzleFlash = muzzleFlash;
      this.tpMuzzleLight = muzzleLight;
    }

    return gunGroup;
  }

  createProceduralFireTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');

    const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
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

  createMuzzleFlashMesh() {
    const flashGroup = new THREE.Group();
    const fireTex = this.createProceduralFireTexture();

    const spriteMat = new THREE.SpriteMaterial({
      map: fireTex,
      color: 0xffcc44,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.scale.set(0.7, 0.7, 0.7);
    flashGroup.add(sprite);

    const planeMat = new THREE.MeshBasicMaterial({
      map: fireTex,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const p1 = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 0.65), planeMat);
    const p2 = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 0.65), planeMat);
    p2.rotation.y = Math.PI / 2;
    flashGroup.add(p1, p2);

    return flashGroup;
  }

  buildFirstPersonWeaponRig() {
    this.fpRig = new THREE.Group();
    this.fpRifle = this.createDetailedM4A1(true);
    this.fpRifle.position.set(0.24, -0.22, -0.48);
    this.fpRifle.scale.set(0.75, 0.75, 0.75);
    this.fpRig.add(this.fpRifle);

    this.camera.add(this.fpRig);
    this.fpRig.visible = false;
  }

  initLaserSight() {
    const laserMat = new THREE.LineBasicMaterial({
      color: this.laserColor,
      transparent: true,
      opacity: 0.9,
      linewidth: 2
    });

    const laserGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 1)
    ]);

    this.laserLine = new THREE.Line(laserGeo, laserMat);
    this.scene.add(this.laserLine);

    const dotGeo = new THREE.CircleGeometry(0.08, 12);
    const dotMat = new THREE.MeshBasicMaterial({ color: this.laserColor, transparent: true, opacity: 0.9 });
    this.laserDot = new THREE.Mesh(dotGeo, dotMat);
    this.laserDot.rotation.x = -Math.PI / 2;
    this.laserDot.position.y = 0.03;
    this.scene.add(this.laserDot);
  }

  setLaserColor(hex) {
    this.laserColor = hex;
    this.laserLine.material.color.set(hex);
    this.laserDot.material.color.set(hex);
  }

  setFingersClenched(isClenched) {
    if (this.rFingers) {
      for (let i = 1; i < this.rFingers.length; i++) {
        this.rFingers[i].rotation.x = isClenched ? -0.95 : 0.0;
      }
      this.rFingers[0].rotation.set(isClenched ? 0.35 : 0.2, isClenched ? 0.8 : 0.4, isClenched ? -0.7 : -0.4);
    }
    if (this.lFingers) {
      for (let i = 1; i < this.lFingers.length; i++) {
        this.lFingers[i].rotation.x = isClenched ? -0.95 : 0.0;
      }
      this.lFingers[0].rotation.set(isClenched ? 0.35 : 0.2, isClenched ? -0.8 : -0.4, isClenched ? 0.7 : 0.4);
    }
  }

  // =========================================================================
  // CORE UPDATE LOOP
  // =========================================================================
  update(delta, input, environment, cameraMode) {
    this.cameraMode = cameraMode;
    if (this._gunTimeUniform) this._gunTimeUniform.value += delta || 0; // v4.08 neon skin pulse
    // DEAD / DYING (v3.18): no movement, no aiming, no firing while the
    // death animation plays — only the kinematics (death clip) + HUD run.
    if (this.hp <= 0 || this.isDead || this.isDying) {
      this.updateOperatorKinematics(delta, input);
      this.updateHUD();
      return;
    }
    this.handleLocomotion(delta, input, environment);
    this.handleAiming(delta, input);
    this.handleWeapon(delta, input);
    this.updateOperatorKinematics(delta, input);
    this.updateLaserSight(); // Always runs after kinematics so bone transforms & muzzle world pos are 100% updated!
    this.updateProjectilesAndCasings(delta);
    this.updateVisibilityForCameraMode();
    this.updateHUD();
  }

  handleLocomotion(delta, input, environment) {
    const moveDir = new THREE.Vector3(0, 0, 0);

    // Stunts that take full control over locomotion physics
    const fullBodyStuntActive = this.isRolling || this.isKicking || this.isDropkicking || this.isWallRunning || this.isWallBackflipping;

    // MOBILE JOYSTICK (v3.8): analog stick drives movement when active.
    // joyX/joyY are -1..1 (up = joyY -1). Deadzone 0.12.
    const joyActive = Boolean(input.joyActive && (Math.abs(input.joyX || 0) > 0.12 || Math.abs(input.joyY || 0) > 0.12));
    if (!fullBodyStuntActive) {
      if (joyActive) {
        const jx = input.joyX, jy = input.joyY;
        if (this.cameraMode === 'TOP_DOWN') {
          moveDir.set(jx, 0, jy);
        } else {
          const forward = new THREE.Vector3();
          this.camera.getWorldDirection(forward);
          forward.y = 0;
          forward.normalize();
          const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
          right.y = 0;
          right.normalize();
          moveDir.addScaledVector(forward, -jy).addScaledVector(right, jx);
        }
      } else if (this.cameraMode === 'TOP_DOWN') {
        if (input.keys['KeyW'] || input.keys['ArrowUp']) moveDir.z -= 1;
        if (input.keys['KeyS'] || input.keys['ArrowDown']) moveDir.z += 1;
        if (input.keys['KeyA'] || input.keys['ArrowLeft']) moveDir.x -= 1;
        if (input.keys['KeyD'] || input.keys['ArrowRight']) moveDir.x += 1;
      } else {
        const forward = new THREE.Vector3();
        this.camera.getWorldDirection(forward);
        forward.y = 0;
        forward.normalize();
        // True Screen-Right vector: Local +X of camera is ALWAYS true screen right in all quadrants!
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
        right.y = 0;
        right.normalize();

        if (input.keys['KeyW'] || input.keys['ArrowUp']) moveDir.add(forward);
        if (input.keys['KeyS'] || input.keys['ArrowDown']) moveDir.sub(forward);
        if (input.keys['KeyA'] || input.keys['ArrowLeft']) moveDir.sub(right);
        if (input.keys['KeyD'] || input.keys['ArrowRight']) moveDir.add(right);
      }
    }

    const isMoving = moveDir.lengthSq() > 0.01;
    if (isMoving) {
      // Keyboard: normalize to unit length. Joystick: keep analog magnitude
      // (a half-push is a walk, a full push is a run); only clamp above 1.
      if (!joyActive) moveDir.normalize();
      else if (moveDir.length() > 1) moveDir.normalize();
    }
    this.moveDir = moveDir;
    this.isMoving = isMoving;

    // Sprint & Stamina
    const shiftHeld = input.keys['ShiftLeft'] || input.keys['ShiftRight'];
    // v3.52: UNLIMITED sprint (Zakariya) — no stamina drain/limit.
    this.stamina = 100; this.staminaDepleted = false;
    if (shiftHeld && isMoving && !this.isAiming && !fullBodyStuntActive) {
      this.isSprinting = true;
      this.stamina -= this.staminaDrain * delta;
      if (this.stamina <= 0) {
        this.stamina = 0;
        this.staminaDepleted = true;
      }
    } else {
      this.isSprinting = false;
      this.stamina += this.staminaRecover * delta;
      if (this.stamina >= 100) {
        this.stamina = 100;
        this.staminaDepleted = false;
      } else if (this.stamina > 25) {
        this.staminaDepleted = false;
      }
    }

    // --- ADVANCED PARKOUR & COMBAT STUNT SYSTEM ---

    // 0. Q Trigger: Toggle Holster Rifle on Back / Draw Rifle into Hands with Authentic Animation!
    const qDown = input.keys['KeyQ'];
    if (qDown && !this._qConsumed && !fullBodyStuntActive && !this.isShootdodging && !this.isHolstering) {
      this._qConsumed = true;
      this._punchSeq = null; // manual Q owns the holster now — cancel any auto punch sequence
      const targetPref = this.userWeaponPreference === 'HAND' ? 'BACK' : 'HAND';
      this.userWeaponPreference = targetPref;
      this.isHolstering = true;
      this.holsterTimer = this.holsterDuration;
      this.holsterAction = targetPref === 'BACK' ? 'HOLSTER' : 'DRAW';
      this.holsterSwapped = false;
      if (window.soundEngine && window.soundEngine.playWeaponSling) {
        window.soundEngine.playWeaponSling();
      }
      if (window.game && window.game.notify) {
        window.game.notify(targetPref === 'BACK' ? 'HOLSTERING RIFLE // MELEE BOXING READY' : 'DRAWING M4A1 // COMBAT READY');
      }
    }
    if (!qDown) this._qConsumed = false;

    // 1. Tactical Crouch (CTRL or C while stationary) vs 360° Combat Roll (C while moving)
    const ctrlDown = Boolean(input.keys['ControlLeft'] || input.keys['ControlRight']);
    const cKeyDown = Boolean(input.keys['KeyC']);

    // Left/Right Control toggles crouch stance:
    if (ctrlDown && !this._ctrlConsumed && !fullBodyStuntActive && !this.isShootdodging && this.isGrounded) {
      this._ctrlConsumed = true;
      this.isCrouching = !this.isCrouching;
    }
    if (!ctrlDown) this._ctrlConsumed = false;

    // C Key: If running/moving -> dynamic 360° Combat Roll! If stationary -> toggle tactical crouch!
    if (cKeyDown && !this._cConsumed && !fullBodyStuntActive && !this.isShootdodging && this.isGrounded) {
      this._cConsumed = true;
      if (isMoving) {
        this.isRolling = true;
        this.isCrouching = false;
        this.rollTimer = this.rollDuration;
        this.isInvulnerable = true;

        const camFwd = new THREE.Vector3();
        this.camera.getWorldDirection(camFwd);
        camFwd.y = 0;
        camFwd.normalize();
        this.rollDir.copy(moveDir.lengthSq() > 0 ? moveDir : camFwd);

        this.setWeaponLocation('BACK');
        if (window.soundEngine && window.soundEngine.playSlide) window.soundEngine.playSlide();
      } else {
        this.isCrouching = !this.isCrouching;
      }
    }
    if (!cKeyDown) this._cConsumed = false;

    // Automatic crouch cancel when sprinting, jumping, shootdodging, or rolling
    if (this.isSprinting || !this.isGrounded || this.isRolling || this.isShootdodging) {
      this.isCrouching = false;
    }

    if (this.isRolling) {
      this.rollTimer -= delta;
      if (this.rollTimer <= 0) {
        this.isRolling = false;
        this.isInvulnerable = false;
        this.setWeaponLocation(this.userWeaponPreference);
      }
    }

    // 2. Space Trigger: Prince of Persia Wall Stunts (near wall) OR Normal Tactical Jump (open ground)
    const spaceDown = input.keys['Space'];
    if (spaceDown && !this._spaceConsumed && !fullBodyStuntActive && !this.isShootdodging && this.isGrounded) {
      this._spaceConsumed = true;

      const camForward = new THREE.Vector3();
      this.camera.getWorldDirection(camForward);
      camForward.y = 0;
      camForward.normalize();

      const fwd = isMoving ? moveDir : camForward;

      // Query walls nearby in environment for Prince of Persia wall stunts (Strict 3.5m tall walls only, max 1.05m away!)
      let wallQuery = null;
      if (environment && environment.checkWallProximity) {
        wallQuery = environment.checkWallProximity(this.position, fwd, 1.05, 3.5);
      }

      if (wallQuery && wallQuery.frontWall) {
        // [Prince of Persia]: FRONT WALL CLIMB & 360° BACKFLIP!
        this.isWallBackflipping = true;
        this.wallFlipDuration = 1.35;
        this.wallFlipTimer = this.wallFlipDuration;
        this.wallNormal.copy(wallQuery.frontWall.normal);

        // Snap player directly to wall face line so no air-backflips occur
        const snapX = wallQuery.frontWall.closestX !== undefined ? wallQuery.frontWall.closestX : this.position.x;
        const snapZ = wallQuery.frontWall.closestZ !== undefined ? wallQuery.frontWall.closestZ : this.position.z;
        this.position.x = snapX + this.wallNormal.x * 0.45;
        this.position.z = snapZ + this.wallNormal.z * 0.45;

        this.velocityY = 3.8;
        this.isGrounded = false;
        this.setWeaponLocation('BACK');
        if (window.soundEngine && window.soundEngine.playWallBackflip) window.soundEngine.playWallBackflip();
      } else if (isMoving && wallQuery && (wallQuery.leftWall || wallQuery.rightWall)) {
        // [Prince of Persia]: SIDE WALL RUN!
        this.isWallRunning = true;
        this.wallRunDuration = 1.65;
        this.wallRunTimer = this.wallRunDuration;
        const chosenWall = wallQuery.leftWall || wallQuery.rightWall;
        this.wallRunSide = chosenWall.side;
        this.activeWallObs = chosenWall.obs;
        // Project forward direction strictly onto the wall face tangent (zero wall collisions!)
        const normal = chosenWall.normal;
        this.wallNormal.copy(normal); // Save normal for dynamic outward tilt
        const tangent = new THREE.Vector3(-normal.z, 0, normal.x);
        if (tangent.dot(fwd) < 0) tangent.negate();
        this.wallRunDir.copy(tangent).normalize();

        // Snap player onto the wall surface line (at height 1.35m and 0.5m
        // from wall face — far enough that the sideways legs plant ON the
        // wall instead of clipping THROUGH it; was 0.32m, feet went inside).
        const snapX = chosenWall.closestX !== undefined ? chosenWall.closestX : this.position.x;
        const snapZ = chosenWall.closestZ !== undefined ? chosenWall.closestZ : this.position.z;
        this.position.x = snapX + normal.x * 0.5;
        this.position.z = snapZ + normal.z * 0.5;
        this.position.y = Math.max(this.position.y, 1.35);
        this.velocityY = 0; // Defy gravity on wall surface
        this.isGrounded = false;
        this.setWeaponLocation('BACK');
        if (window.soundEngine && window.soundEngine.playWallRun) window.soundEngine.playWallRun();
      } else {
        // [Tactical Jump]: ATHLETIC JUMP (Space key)!
        // Springs into the air, knees tuck up naturally, lands on feet!
        this.velocityY = 7.5;
        this.isGrounded = false;
        if (window.soundEngine && window.soundEngine.playJump) window.soundEngine.playJump();
      }
    }
    if (!spaceDown) this._spaceConsumed = false;

    // 2B. Alt Trigger: Max Payne 3 Bullet-Time Shootdodge Dive (Alt key)!
    const altDown = input.keys['AltLeft'] || input.keys['AltRight'] || input.keys['Alt'];
    if (altDown && !this._altConsumed && !fullBodyStuntActive && !this.isShootdodging && this.isGrounded) {
      this._altConsumed = true;

      const camForward = new THREE.Vector3();
      this.camera.getWorldDirection(camForward);
      camForward.y = 0;
      camForward.normalize();

      // Camera Right vector in world space: positive X of camera quaternion (A dives LEFT, D dives RIGHT)
      const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
      camRight.y = 0;
      camRight.normalize();

      const keyW = input.keys['KeyW'] || input.keys['ArrowUp'];
      const keyA = input.keys['KeyA'] || input.keys['ArrowLeft'];
      const keyD = input.keys['KeyD'] || input.keys['ArrowRight'];
      const keyS = input.keys['KeyS'] || input.keys['ArrowDown'];

      let diveDir = new THREE.Vector3();
      let diveType = 'FORWARD';

      if (keyS && !keyW) {
        diveType = 'BACKWARD';
        diveDir.copy(camForward).negate();
        if (keyA) diveDir.addScaledVector(camRight, -0.6).normalize();
        if (keyD) diveDir.addScaledVector(camRight, 0.6).normalize();
      } else if (keyA && !keyW && !keyD) {
        diveType = 'LEFT';
        diveDir.copy(camRight).negate();
      } else if (keyD && !keyW && !keyA) {
        diveType = 'RIGHT';
        diveDir.copy(camRight);
      } else {
        diveType = 'FORWARD';
        diveDir.copy(camForward);
        if (keyA) diveDir.addScaledVector(camRight, -0.6).normalize();
        if (keyD) diveDir.addScaledVector(camRight, 0.6).normalize();
      }

      this.isShootdodging = true;
      this.shootdodgeDuration = 1.65;
      this.shootdodgeTimer = this.shootdodgeDuration;
      this.shootdodgeDir.copy(diveDir.normalize());
      this.shootdodgeType = diveType;

      this.velocityY = 0; // Managed ballistically
      this.isGrounded = false;
      this.timeScale = 0.20; // Deep cinematic bullet-time!
      if (this.weaponLocation === 'HAND') {
        this.setWeaponLocation('HAND'); // Keep rifle in hand for mid-air slow-mo firing!
      }
      if (window.soundEngine && window.soundEngine.playSlowMo) window.soundEngine.playSlowMo(true);
    }
    if (!altDown) this._altConsumed = false;

    // Side Wall Run Execution with Real-Time Wall Length Tracking
    if (this.isWallRunning) {
      this.wallRunTimer -= delta;
      this.velocityY = 0;
      this.position.y = 1.35 + Math.sin(this.wallRunTimer * 12) * 0.04;

      // Real-time check: If player runs past the wall's physical end, drop off immediately!
      if (environment && environment.isStillOnWall && this.activeWallObs) {
        const stillOnWall = environment.isStillOnWall(this.position, this.activeWallObs, 0.85);
        if (!stillOnWall) {
          // Wall ended! Step off cleanly into air
          this.isWallRunning = false;
          this.velocityY = 1.5;
          this.activeWallObs = null;
          this.setWeaponLocation(this.userWeaponPreference);
        }
      }

      // Tap space during wall run to kick off wall in acrobatic leap
      if (input.keys['Space'] && !this._spaceConsumed) {
        this._spaceConsumed = true;
        this.isWallRunning = false;
        this.velocityY = 4.8;
        const pushAway = new THREE.Vector3(-this.wallRunDir.z, 0, this.wallRunDir.x);
        if (this.wallRunSide === 'LEFT') pushAway.negate();
        this.velocity.copy(this.wallRunDir).multiplyScalar(5.0).addScaledVector(pushAway, 4.0);
        this.activeWallObs = null;
        this.setWeaponLocation(this.userWeaponPreference);
      }

      if (this.wallRunTimer <= 0) {
        this.isWallRunning = false;
        this.activeWallObs = null;
        this.setWeaponLocation(this.userWeaponPreference);
      }
    }

    // Front Wall Run & Backflip Execution
    if (this.isWallBackflipping) {
      this.wallFlipTimer -= delta;
      const progress = 1.0 - (this.wallFlipTimer / this.wallFlipDuration);

      if (progress < 0.36) {
        this.position.y += 4.5 * delta;
        this.velocity.set(0, 0, 0);
      } else if (progress < 0.78) {
        this.velocity.copy(this.wallNormal).multiplyScalar(6.0);
      }

      if (this.wallFlipTimer <= 0) {
        this.isWallBackflipping = false;
        this.setWeaponLocation(this.userWeaponPreference);
      }
    }

    // Max Payne Shootdodge Dive Execution (Snappy horizontal dash leap, pavement slide, and push-up recovery)
    if (this.isShootdodging) {
      this.shootdodgeTimer -= delta / (this.timeScale || 1.0);
      const progress = 1.0 - (this.shootdodgeTimer / this.shootdodgeDuration);

      if (progress < 0.45) {
        // Snappy horizontal dash dive: low aggressive ballistic arc (apex 0.85m!)
        const airP = progress / 0.45;
        this.position.y = this.currentGroundY + Math.sin(airP * Math.PI) * 0.85;
        this.velocityY = 0;
        this.isGrounded = false;
      } else {
        // Touchdown on pavement: sliding on pavement, then pushing up to stand!
        this.position.y = this.currentGroundY;
        this.velocityY = 0;
        this.isGrounded = true;
      }

      if (this.shootdodgeTimer <= 0) {
        this.isShootdodging = false;
        this.timeScale = 1.0;
        this.setWeaponLocation(this.userWeaponPreference);
        if (window.soundEngine && window.soundEngine.playSlowMo) window.soundEngine.playSlowMo(false);
      }
    }

    // 3. Directional Martial Arts Kick & Flying Dropkick (K or F)
    const kickKeyDown = input.keys['KeyK'] || input.keys['KeyF'];
    if (kickKeyDown && !this._kickConsumed && !fullBodyStuntActive && !this.isShootdodging) {
      this._kickConsumed = true;
      const movingAny = isMoving;

      if (movingAny) {
        // [Martial Arts]: DIRECTIONAL FLYING DROPKICK LEAP!
        this.isDropkicking = true;
        this.dropkickTimer = this.dropkickDuration;
        this.dropkickDir.copy(moveDir);

        this.dropkickType = 'FORWARD';
        this.mesh.rotation.y = Math.atan2(this.dropkickDir.x, this.dropkickDir.z);

        this.velocityY = 3.2; // Controlled leap — high enough to clear a zombie's legs, not above its head.
        this.isGrounded = false;
        this.setWeaponLocation('BACK');
        this.performMeleeAttack(); // dropkick damages zombies in front
        if (window.soundEngine && window.soundEngine.playFlyingDropkick) window.soundEngine.playFlyingDropkick();
      } else {
        // [Martial Arts]: 2-HIT MARTIAL KICK COMBO (Stationary K: Hit 1 = Snap Kick, Hit 2 = Action Hero High Neck Roundhouse)
        // v3.29 MIXAMO KICK: front snap -> roundhouse from the Combat
        // Pack, replacing the procedural leg swing. Same pattern as the
        // punch: full clip at 1.75x, damage on the strike (mid-clip).
        // Falls back to the v3.27 procedural kick if a clip is missing.
        this.isKicking = true;
        this.kickCombo = (this.kickCombo + 1) % 2;
        const kickClips = ['kickFront', 'kickRoundhouse'];
        const kickStrikeFrac = [0.65, 0.41];
        const kickKey = kickClips[this.kickCombo];
        const kickAction = (this.isSurvivorLoaded && this.actions) ? this.actions[kickKey] : null;
        this._kickUseMocap = Boolean(kickAction);
        if (this._kickUseMocap) {
          const kickTs = 1.75;
          this.fadeToAction(kickKey, 0.12);
          kickAction.setEffectiveTimeScale(kickTs);
          const kickClip = kickAction.getClip();
          this.kickDuration = (kickClip ? kickClip.duration : 0.5) / kickTs;
          this._meleeStrikeT = kickStrikeFrac[this.kickCombo] * this.kickDuration;
          this._meleeStrikeDone = false;
        } else {
          this.kickDuration = this.kickCombo === 0 ? 0.48 : 0.75;
          this._meleeStrikeT = 0;
          this.performMeleeAttack(); // stationary kick damages zombies in front
        }
        this.kickTimer = this.kickDuration;
        this.setWeaponLocation('BACK');
        if (window.soundEngine && window.soundEngine.playKick) window.soundEngine.playKick();
      }
    }
    if (!kickKeyDown) this._kickConsumed = false;

    if (this.isDropkicking) {
      this.dropkickTimer -= delta;
      const kickP = 1.0 - (this.dropkickTimer / this.dropkickDuration);
      if (kickP < 0.75) {
        // High airborne flying side kick leap (Image 4)
        const airT = kickP / 0.75;
        this.position.y = this.currentGroundY + Math.sin(airT * Math.PI) * 1.65;
        this.velocityY = 0;
        this.isGrounded = false;
      } else {
        // Smooth landing onto feet
        this.position.y = this.currentGroundY;
        this.velocityY = 0;
        this.isGrounded = true;
      }

      if (this.dropkickTimer <= 0) {
        this.isDropkicking = false;
        this.setWeaponLocation(this.userWeaponPreference);
      }
    }

    if (this.isKicking) {
      this.kickTimer -= delta;
      if (this.kickTimer <= 0) {
        this.isKicking = false;
        this.setWeaponLocation(this.userWeaponPreference);
      }
    }

    // Idle Timer: resets immediately on any active player input or movement
    const hasActiveInput = isMoving || input.mouseLeftHeld || input.mouseRightHeld ||
                           input.keys['KeyW'] || input.keys['KeyA'] || input.keys['KeyS'] || input.keys['KeyD'] ||
                           input.keys['Space'] || input.keys['KeyC'] || input.keys['KeyK'] || input.keys['KeyF'] ||
                           input.keys['KeyQ'] || input.keys['KeyE'] || this.isShootdodging || fullBodyStuntActive || this.isPunching;
    if (hasActiveInput) {
      this.idleTimer = 0.0;
    } else {
      this.idleTimer += delta;
    }

    // Platform Landing Height
    const targetGround = environment ? environment.getGroundHeightAt(this.position.x, this.position.z, this.radius) : 0;
    this.currentGroundY = targetGround;

    // Gravity & Ground Snapping (Disabled during Shootdodge, Wall Runs, and Flying Dropkick to prevent premature landing aborts!)
    if (!this.isWallRunning && !this.isShootdodging && !this.isDropkicking && (!this.isWallBackflipping || (1.0 - (this.wallFlipTimer / this.wallFlipDuration)) >= 0.36)) {
      // v3.79 plate se utarte waqt chhota step-down gravity se girna
      // nahi lagega; neeche smooth snap movement ke baad hota hai.
      const plateStepDown = this.isGrounded && this.position.y > this.currentGroundY &&
        this.position.y - this.currentGroundY <= 0.42;
      if (!plateStepDown && (!this.isGrounded || this.position.y > this.currentGroundY)) {
        this.velocityY -= this.gravity * delta;
        this.position.y += this.velocityY * delta;

        if (this.position.y <= this.currentGroundY) {
          this.position.y = this.currentGroundY;
          this.velocityY = 0;
          if (!this.isGrounded) {
            if (window.soundEngine && window.soundEngine.playLand) window.soundEngine.playLand();
          }
          this.isGrounded = true;
        }
      }
    }

    // Target Velocities
    let targetVelX = 0;
    let targetVelZ = 0;

    if (this.isWallRunning) {
      targetVelX = this.wallRunDir.x * 6.8;
      targetVelZ = this.wallRunDir.z * 6.8;
    } else if (this.isWallBackflipping) {
      const p = 1.0 - (this.wallFlipTimer / this.wallFlipDuration);
      if (p >= 0.36) {
        targetVelX = this.velocity.x;
        targetVelZ = this.velocity.z;
      }
    } else if (this.isDropkicking) {
      targetVelX = this.dropkickDir.x * 8.2;
      targetVelZ = this.dropkickDir.z * 8.2;
    } else if (this.isRolling) {
      targetVelX = this.rollDir.x * 6.5;
      targetVelZ = this.rollDir.z * 6.5;
    } else if (this.isShootdodging) {
      const progress = 1.0 - (this.shootdodgeTimer / this.shootdodgeDuration);
      let diveSpeed = 18.5; // Long, heroic Max Payne 3 leap distance!
      if (progress >= 0.45 && progress < 0.78) {
        // Sliding along pavement - decelerating smoothly from friction
        const slideT = (progress - 0.45) / 0.33;
        diveSpeed = 18.5 * (1.0 - slideT * 0.82);
      } else if (progress >= 0.78) {
        // Pushing up and standing - stationary
        diveSpeed = 0;
      }
      targetVelX = this.shootdodgeDir.x * diveSpeed;
      targetVelZ = this.shootdodgeDir.z * diveSpeed;
    } else if (isMoving) {
      let speed = this.walkSpeed;
      if (this.isCrouching) speed = this.crouchSpeed; // v3.36: fixed 1.39, see above
      else if (this.isSprinting) speed = this.sprintSpeed;
      else if (this.isAiming || (joyActive && input.mouseLeftHeld)) speed = this.adsSpeed; // v3.54 mobile ADS-fire walk speed matches anim
      // v3.35: remember the ground speed for the locomotion timeScale
      // (see _applyLocoTimeScale) — the clip must play at the speed the
      // body actually moves, or the feet slide.
      this._moveSpeed = speed;
      targetVelX = moveDir.x * speed;
      targetVelZ = moveDir.z * speed;
    }

    // Velocity Interpolation
    const accelRate = isMoving || fullBodyStuntActive || this.isShootdodging ? this.acceleration : this.friction;
    this.velocity.x += (targetVelX - this.velocity.x) * Math.min(1, accelRate * delta);
    this.velocity.z += (targetVelZ - this.velocity.z) * Math.min(1, accelRate * delta);

    // Movement Position Integration with Sub-Stepping (Prevents Tunneling & Trapping at any FPS)
    const steps = (this.isShootdodging || fullBodyStuntActive) ? 3 : 2;
    const subDelta = delta / steps;
    for (let s = 0; s < steps; s++) {
      this.position.x += this.velocity.x * subDelta;
      this.position.z += this.velocity.z * subDelta;

      // Continuous Collision Resolution with Wall Sliding & Depenetration
      // Guarantees player glides smoothly along walls and NEVER gets stuck or penetrates obstacles!
      if (environment && environment.resolveCollisions) {
        environment.resolveCollisions(this.position, this.velocity, this.radius, this.position.y, this.isWallRunning ? this.activeWallObs : null);
      }
    }

    // v3.79 movement ke BAAD ground phir check karo: uthi/moti plate
    // par pair usi frame upar step-up kare, plate ke andar dhansa na
    // dikhe. Rate limited hai taaki uchhal na lage; collision nahi,
    // isliye unchi plate par atakna bhi nahi hota.
    if (environment && environment.getGroundHeightAt) {
      this.currentGroundY = environment.getGroundHeightAt(this.position.x, this.position.z, this.radius);
      if (this.isGrounded && !this.isWallRunning && !this.isShootdodging && !this.isDropkicking) {
        const diff = this.currentGroundY - this.position.y;
        const maxStep = (diff > 0 ? 6.5 : 3.4) * delta; // moti plate par bhi pair andar na ghuse
        this.position.y += Math.max(-maxStep, Math.min(maxStep, diff));
        if (Math.abs(this.currentGroundY - this.position.y) < 0.002) this.position.y = this.currentGroundY;
      }
    }

    this.mesh.position.copy(this.position);
    // Hit flinch: brief backward lean when damaged (set by playHitReaction).
    // rotation.x is free here (only rotation.y is driven elsewhere), and it
    // decays to 0 so the model never stays tilted.
    if (this.hitFlinchT > 0) {
      this.hitFlinchT -= delta;
      // v4.00: pehle pehle hi frame me poora -0.18 lean aa jata tha
      // (gun achanak peeche jhatka) — ab sin envelope, naram aana-jaana.
      const fp = 1 - Math.max(0, this.hitFlinchT / 0.25);
      this.mesh.rotation.x = -0.12 * Math.sin(Math.PI * Math.min(1, fp));
      if (this.hitFlinchT <= 0) this.mesh.rotation.x = 0;
    }
    // (Blob shadow decal removed — the moonlight shadow map is the shadow now.)

    // Footstep Foley
    if (isMoving && this.isGrounded && !fullBodyStuntActive && !this.isShootdodging) {
      this.footstepTimer += delta;
      const interval = this.isSprinting ? 0.30 : 0.52;
      if (this.footstepTimer >= interval) {
        this.footstepTimer = 0;
        if (window.soundEngine && window.soundEngine.playFootstep) window.soundEngine.playFootstep(this.isSprinting);
      }
    } else {
      this.footstepTimer = 0;
    }

    // Update Status Badge
    if (this.isWallBackflipping) this.moveState = 'WALL RUN BACKFLIP';
    else if (this.isWallRunning) this.moveState = `SIDE WALL RUN (${this.wallRunSide})`;
    else if (this.isDropkicking) this.moveState = 'FLYING DROPKICK';
    else if (this.isKicking) this.moveState = 'MARTIAL SNAP KICK';
    else if (this.isShootdodging) this.moveState = `SHOOTDODGE (${this.shootdodgeType})`;
    else if (this.isRolling) this.moveState = 'CROUCH ROLL';
    else if (this.isPunching) this.moveState = `BOXING (${this.punchCombo === 0 ? 'LEFT JAB' : this.punchCombo === 1 ? 'RIGHT CROSS' : 'LEFT HOOK'})`;
    else if (!this.isGrounded) this.moveState = 'AIRBORNE';
    else if (this.isCrouching) this.moveState = isMoving ? 'CROUCH WALKING' : 'CROUCHING';
    else if (this.isSprinting) this.moveState = 'SPRINTING';
    else if (isMoving) this.moveState = 'WALKING'; // v3.39: plain W walks now (runFwd = retargeted walk-forward, 2.06 m/s) — the v3.36 'RUNNING' badge would lie; ADS is also WALKING (tactical walk 1.6 m/s)
    else if (this.idleTimer >= 5.0) this.moveState = 'TACTICAL IDLE SCAN';
    else if (this.weaponLocation === 'BACK') this.moveState = this.boxingCombatTimer > 0 ? 'BOXING GUARD (UNARMED)' : 'UNARMED (RELAXED)';
    else this.moveState = 'COMBAT READY';
  }

  handleAiming(delta, input) {
    // SCOPE TOGGLE: tap right-click / AIM once to enter scope, tap again to
    // exit (not hold-to-aim). The toggle flips on the rising edge of the
    // right-button press, so holding it does not flicker it on/off.
    const rightHeld = Boolean(input && input.mouseRightHeld);
    if (rightHeld && !this._prevRightHeld) {
      this.aimToggled = !this.aimToggled;
    }
    this._prevRightHeld = rightHeld;
    this.isAiming = Boolean(this.aimToggled && !this.isSprinting);
    const isFiring = Boolean(input && (input.mouseLeftHeld || this.isAiming));

    if (this.cameraMode === 'TOP_DOWN') {
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(input.mouseNDC, this.camera);
      const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.position.y);
      const hitPoint = new THREE.Vector3();
      raycaster.ray.intersectPlane(groundPlane, hitPoint);
      if (hitPoint) this.aimTarget.copy(hitPoint);

      const dx = this.aimTarget.x - this.position.x;
      const dz = this.aimTarget.z - this.position.z;
      this.aimAngle = Math.atan2(dx, dz);

      const stuntsActive = this.isRolling || this.isDropkicking || this.isWallRunning || this.isWallBackflipping;
      if (this.isShootdodging) {
        this.mesh.rotation.y = this.aimAngle;
      } else if (this.isWallRunning) {
        this.mesh.rotation.y = Math.atan2(this.wallRunDir.x, this.wallRunDir.z);
      } else if (this.isDropkicking) {
        this.mesh.rotation.y = Math.atan2(this.dropkickDir.x, this.dropkickDir.z);
      } else if (this.isRolling) {
        this.mesh.rotation.y = Math.atan2(this.rollDir.x, this.rollDir.z);
      } else if (!stuntsActive) {
        if (isFiring || this.isAiming) {
          // In combat / firing: snap to cursor aim angle
          this.mesh.rotation.y = this.aimAngle;
        } else if (this.isMoving) {
          // Free roam top-down movement: smoothly turn character into WASD movement direction!
          const targetMoveAngle = Math.atan2(this.moveDir.x, this.moveDir.z);
          const diff = THREE.MathUtils.euclideanModulo(targetMoveAngle - this.mesh.rotation.y + Math.PI, Math.PI * 2) - Math.PI;
          this.mesh.rotation.y += diff * Math.min(1, 14.0 * delta);
        }
      }
    } else {
      // 3rd Person GTA & 1st Person FPS Modes:
      const camDir = new THREE.Vector3();
      this.camera.getWorldDirection(camDir);
      camDir.y = 0;
      camDir.normalize();

      const camAimAngle = Math.atan2(camDir.x, camDir.z);
      this.aimAngle = camAimAngle;

      const fullCamDir = new THREE.Vector3();
      this.camera.getWorldDirection(fullCamDir);
      this.aimTarget.copy(this.camera.position).add(fullCamDir.multiplyScalar(40));

      const stuntsActive = this.isRolling || this.isDropkicking || this.isWallRunning || this.isWallBackflipping;
      if (this.isShootdodging) {
        // Keep torso and weapon dynamically locked onto crosshair / target (Max Payne 3 style!)
        this.mesh.rotation.y = camAimAngle;
      } else if (this.isWallRunning) {
        // Body faces forward along wall tangent sprint!
        this.mesh.rotation.y = Math.atan2(this.wallRunDir.x, this.wallRunDir.z);
      } else if (this.isDropkicking) {
        // Body faces forward along flying kick leap trajectory!
        this.mesh.rotation.y = Math.atan2(this.dropkickDir.x, this.dropkickDir.z);
      } else if (this.isRolling) {
        // Body faces rolling direction!
        this.mesh.rotation.y = Math.atan2(this.rollDir.x, this.rollDir.z);
      } else if (!stuntsActive) {
        if (isFiring || this.isAiming) {
          // COMBAT STRAFE MODE (Holding Right-Click ADS or Left-Click Fire):
          // Body locks to camera/crosshair direction, enabling clean, fluid WASD tactical strafing!
          this.mesh.rotation.y = camAimAngle;
        } else if (this.isMoving) {
          // GTA V / UNCHARTED FREE-ROAM MOVEMENT MODE (Jogging with rifle held):
          // Player smoothly turns into the direction of travel!
          // Pressing A turns left, D turns right, S turns toward camera, W turns forward!
          const targetMoveAngle = Math.atan2(this.moveDir.x, this.moveDir.z);
          const diff = THREE.MathUtils.euclideanModulo(targetMoveAngle - this.mesh.rotation.y + Math.PI, Math.PI * 2) - Math.PI;
          this.mesh.rotation.y += diff * Math.min(1, 14.0 * delta);
        } else {
          // NOT moving, NOT firing: face the camera / crosshair direction.
          // So when the player drags to look around, Leon turns with the
          // camera and the gun points where the cursor points (PUBG-style),
          // instead of the gun and the cursor pointing different ways.
          const diff = THREE.MathUtils.euclideanModulo(camAimAngle - this.mesh.rotation.y + Math.PI, Math.PI * 2) - Math.PI;
          this.mesh.rotation.y += diff * Math.min(1, 10.0 * delta);
        }
      }
    }
  }

  updateLaserSight() {
    if (!this.laserLine || !this.laserDot) return;

    // Laser sight is only active when rifle is in hand!
    if (this.weaponLocation === 'BACK' || this.isHolstering) {
      this.laserLine.visible = false;
      this.laserDot.visible = false;
      return;
    }

    this.laserLine.visible = true;
    this.laserDot.visible = true;

    const muzzleWorld = this.getActiveMuzzleWorldPos();
    let endPoint;

    const isFiringOrAiming = this.isAiming || (this.fireTimer > 0) || (window.input && window.input.mouseLeftHeld);

    if (isFiringOrAiming) {
      // When aiming or firing: laser points directly towards crosshair target!
      endPoint = this.aimTarget.clone();
    } else {
      // When free-roaming: laser shoots straight forward along the rifle's barrel!
      const gunForward = new THREE.Vector3(0, 0, 1);
      if (this.tpRifle) {
        gunForward.applyQuaternion(this.tpRifle.getWorldQuaternion(new THREE.Quaternion()));
      } else {
        gunForward.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.mesh.rotation.y);
      }
      endPoint = muzzleWorld.clone().addScaledVector(gunForward, 35.0);
    }

    const positions = this.laserLine.geometry.attributes.position.array;
    positions[0] = muzzleWorld.x;
    positions[1] = muzzleWorld.y;
    positions[2] = muzzleWorld.z;
    positions[3] = endPoint.x;
    positions[4] = endPoint.y;
    positions[5] = endPoint.z;
    this.laserLine.geometry.attributes.position.needsUpdate = true;

    this.laserDot.position.copy(endPoint);
  }

  getActiveMuzzleWorldPos() {
    const isFirstPerson = this.cameraMode === 'FIRST_PERSON';
    const muzzle = isFirstPerson ? this.fpMuzzlePoint : this.tpMuzzlePoint;
    const worldPos = new THREE.Vector3();
    if (muzzle) muzzle.getWorldPosition(worldPos);
    else worldPos.copy(this.position).add(new THREE.Vector3(0, 1.2, 0));
    return worldPos;
  }

  handleWeapon(delta, input) {
    // v4.10 instant tap: button frame se pehle chhut bhi jaye to ek shot
    // queue se chalega; queue yahi consume hoti hai, delayed shot nahi.
    const fireQueued = Boolean(input && input.fireQueued);
    if (input) input.fireQueued = false;
    if (this.fireTimer > 0) this.fireTimer -= delta;

    // Recoil recovery spring
    this.recoilOffset *= Math.exp(-24.0 * delta);
    this.recoilRot *= Math.exp(-20.0 * delta);

    if (this.weaponLocation === 'BACK') {
      // MELEE MODE (weapon slung on back, boxing stance).
      // E is the TOGGLE: press E again to EXIT melee and draw the rifle.
      // (Previously E in melee just punched again, so there was no way out
      // except Q — and Q felt unresponsive. Now E toggles out cleanly.)
      // v3.29 FIX: do NOT toggle out while a punch sequence is running.
      // The armed-E punch holsters the gun to the back MID-SEQUENCE; the
      // E key is still held at that moment, so without this guard the
      // toggle fired on the same press, hijacked the holster into a
      // DRAW, and the punch played with the rifle back in the right
      // hand (proven by diag_v329 punch trace: HOLSTER swapped to BACK
      // at the midpoint, then a DRAW re-armed and returned it to HAND
      // before the punch phase).
      if (input.keys['KeyE'] && !this._eMeleeConsumed && !this.isPunching && !this._punchSeq) {
        this._eMeleeConsumed = true;
        this.userWeaponPreference = 'HAND';
        this.boxingCombatTimer = 0;
        this.isHolstering = true;
        this.holsterTimer = this.holsterDuration;
        this.holsterAction = 'DRAW';
        this.holsterSwapped = false;
        if (window.soundEngine && window.soundEngine.playWeaponSling) {
          window.soundEngine.playWeaponSling();
        }
        if (window.game && window.game.notify) {
          window.game.notify('DRAWING M4A1 // COMBAT READY');
        }
        return;
      }
      if (!input.keys['KeyE']) this._eMeleeConsumed = false;
      // UNARMED MODE: Left-Click triggers GTA-style punches with both hands!
      const canPunch = !this.isRolling && !this.isKicking && !this.isDropkicking && !this.isWallRunning && !this.isWallBackflipping && !this.isShootdodging;
      const punchTrigger = (input.mouseLeftHeld || fireQueued) && canPunch;

      if (punchTrigger && !this.isPunching) {
        this.isPunching = true;
        this.punchCombo = (this.punchCombo + 1) % 3; // 0 = Left Jab, 1 = Right Cross, 2 = Left Hook
        // v3.29 MIXAMO PUNCH (melee mode): same Combat Pack clips as the
        // armed-E sequence — the procedural punch is fully replaced in
        // both punch paths. Falls back to v3.27 procedural if unloaded.
        const punchClips = ['punchJab', 'punchCross', 'punchHook'];
        const punchStrikeFrac = [0.32, 0.55, 0.50];
        const punchKey = punchClips[this.punchCombo];
        const punchAction = this.actions && this.actions[punchKey];
        this._punchUseMocap = Boolean(punchAction);
        if (this._punchUseMocap) {
          const punchTs = 1.75;
          this.fadeToAction(punchKey, 0.12);
          punchAction.setEffectiveTimeScale(punchTs);
          const punchClip = punchAction.getClip();
          this.punchDuration = (punchClip ? punchClip.duration : 0.5) / punchTs;
          this._meleeStrikeT = punchStrikeFrac[this.punchCombo] * this.punchDuration;
          this._meleeStrikeDone = false;
        } else {
          const comboDurations = [0.38, 0.44, 0.46];
          this.punchDuration = comboDurations[this.punchCombo];
          this._meleeStrikeT = 0;
          this.performMeleeAttack();
        }
        this.punchTimer = this.punchDuration;
        this.idleTimer = 0.0;
        this.boxingCombatTimer = 2.0; // Maintain boxing stance briefly (was 5s — felt locked)

        if (window.soundEngine && window.soundEngine.playPunch) {
          window.soundEngine.playPunch();
        }
      }
      return;
    } else {
      // ARMED MODE: Pressing E starts the v3.27 punch sequence — HOLSTER
      // (gun to back, animated) -> PUNCH swing -> DRAW (gun back in hand,
      // animated). The old code slammed the gun to the back instantly and
      // punched with no draw ever, so the gun never came back. The punch
      // itself (swing + damage) fires when the holster finishes, chained
      // in updateSurvivorKinematics below.
      const canQuickPunch = !this.isRolling && !this.isKicking && !this.isDropkicking && !this.isWallRunning && !this.isWallBackflipping && !this.isShootdodging;
      if (input.keys['KeyE'] && !this._eConsumed && canQuickPunch && !this._punchSeq && !this.isHolstering) {
        this._eConsumed = true;
        // v3.29: consume the melee-mode E toggle for this same press, so
        // the melee branch (weaponLocation === 'BACK') cannot hijack the
        // punch holster into a DRAW while E is still held.
        this._eMeleeConsumed = true;
        this._punchSeq = 'holster';
        this.userWeaponPreference = 'BACK';
        this.isHolstering = true;
        this.holsterTimer = this.holsterDuration;
        this.holsterAction = 'HOLSTER';
        this.holsterSwapped = false;
        this.idleTimer = 0.0;
        if (window.soundEngine && window.soundEngine.playWeaponSling) {
          window.soundEngine.playWeaponSling();
        }
        if (window.game && window.game.notify) {
          window.game.notify('MELEE BOXING READY // E OR L-CLICK TO PUNCH');
        }
        return;
      }
      // v3.29: reset the melee E-toggle consumption here too — the
      // melee branch's own reset only runs while the weapon is on the
      // back, so a consumed flag set by an armed-E punch would otherwise
      // stick and block a later legitimate melee-exit E press.
      if (!input.keys['KeyE']) { this._eConsumed = false; this._eMeleeConsumed = false; }
    }

    // ARMED MODE: M4A1 Tactical Rifle Handling
    if (input.keys['KeyR'] && !this.isReloading && this.ammoClip < this.maxClip && this.ammoReserve > 0) {
      this.startReload();
    }

    // Firing enabled in normal stance OR mid-air during Max Payne shootdodge dive!
    const canFireStuntState = !this.isRolling && !this.isKicking && !this.isDropkicking && !this.isWallRunning && !this.isWallBackflipping;
    if ((input.mouseLeftHeld || fireQueued) && this.fireTimer <= 0 && !this.isReloading && canFireStuntState) {
      if (this.ammoClip > 0) {
        this.fire();
      } else {
        this.startReload();
      }
    }
  }

  performMeleeAttack() {
    if (!window.game || !window.game.zombies) return;
    const forward = new THREE.Vector3();
    this.mesh.getWorldDirection(forward);

    for (const zombie of window.game.zombies) {
      if (!zombie.alive) continue;
      // BUG FIX: the Zombie class stores its position in scene.position
      // (there is no zombie.position / zombie.mesh) — the old code threw
      // "Cannot read properties of undefined" and melee NEVER damaged
      // anything. That is why kicks/fists did nothing to zombies.
      const zPos = zombie.scene ? zombie.scene.position : null;
      if (!zPos) continue;
      const toZombie = new THREE.Vector3().subVectors(zPos, this.position);
      const dist = toZombie.length();
      if (dist <= 1.9) {
        toZombie.normalize();
        if (forward.dot(toZombie) > 0.35) {
          // v3.18: melee hits at chest height (zombie chest = +1.2m) so the
          // hit-location reactions see an upper-body hit.
          zombie.takeDamage(45, false, 45, zPos.y + 1.2);
          zPos.addScaledVector(forward, 0.45);
        }
      }
    }
  }

  animatePunch() {
    const progress = THREE.MathUtils.clamp(1.0 - (this.punchTimer / this.punchDuration), 0, 1);
    const t = Math.sin(progress * Math.PI);
    this.setFingersClenched(true);

    if (this.punchCombo === 0) {
      // COMBO 0: PROFESSIONAL BOXER LEAD JAB
      // Torso remains solid, compact, and aligned with orthodox boxing stance (zero wild torso rotation)
      this.hips.rotation.y = -0.32 + 0.05 * t;
      this.spine.rotation.set(0.04, -0.18, 0);
      this.chest.rotation.set(0, 0, 0);
      this.head.rotation.set(0.06, 0.16, 0);

      this.leftThigh.rotation.set(-0.16 - 0.06 * t, 0.05, -0.06);
      this.leftKnee.rotation.set(0.24 + 0.10 * t, 0, 0);
      this.rightKnee.rotation.set(0.28, 0, 0);
      this.rightAnkle.rotation.set(-0.16 + 0.06 * t, 0, 0);

      // Left arm fires dead straight forward from high chin guard:
      this.leftShoulder.rotation.set(-1.57, 0.06, 0.0);
      this.leftElbow.rotation.set(-1.65 * (1.0 - t), 0, 0);
      this.leftWrist.rotation.set(0, -0.75 * t, 0); // Quick corkscrew snap

      // Right arm: glued to right cheek/jaw in high boxing shield
      this.rightShoulder.rotation.set(-1.25, -0.20, 0.25);
      this.rightElbow.rotation.set(-1.95, 0.20, 0);
      this.rightWrist.rotation.set(0.18, 0.20, 0);

    } else if (this.punchCombo === 1) {
      // COMBO 1: PROFESSIONAL POWER CROSS
      // Compact kinetic rear hip pivot drives fist straight down centerline without wild torso spinning
      this.hips.rotation.y = -0.32 + 0.22 * t;
      this.spine.rotation.set(0.04, -0.18 + 0.10 * t, 0);
      this.chest.rotation.set(0, 0, 0);
      this.head.rotation.set(0.06, 0.16 - 0.10 * t, 0); // Head locked dead straight on opponent

      this.rightAnkle.rotation.set(0.18 * t, 0, 0); // Pivots on ball of rear right foot
      this.rightThigh.rotation.set(0.12 - 0.10 * t, -0.12, 0.08);
      this.rightKnee.rotation.set(0.28 + 0.12 * t, 0, 0);
      this.leftKnee.rotation.set(0.24, 0, 0);

      // Right fist shoots straight forward like an iron piston:
      this.rightShoulder.rotation.set(-1.57, -0.06, 0.0);
      this.rightElbow.rotation.set(-1.75 * (1.0 - t), 0, 0);
      this.rightWrist.rotation.set(0, 0.75 * t, 0); // Corkscrew snap

      // Left arm: tight guard at left jaw/temple
      this.leftShoulder.rotation.set(-1.25, 0.20, -0.25);
      this.leftElbow.rotation.set(-1.95, -0.20, 0);
      this.leftWrist.rotation.set(0.18, -0.20, 0);

    } else {
      // COMBO 2: CRISP LEAD HOOK
      // Compact core turn with locked 90° elbow whipping across jaw
      this.hips.rotation.y = -0.32 - 0.10 * t;
      this.spine.rotation.set(0.04, -0.18 - 0.06 * t, 0);
      this.chest.rotation.set(0, 0, 0);
      this.head.rotation.set(0.06, 0.16 + 0.06 * t, 0);

      this.leftAnkle.rotation.set(0.15 * t, 0, 0);
      this.leftKnee.rotation.set(0.24 + 0.10 * t, 0, 0);
      this.rightKnee.rotation.set(0.28, 0, 0);

      // Left arm horizontal hook with locked 90° elbow:
      this.leftShoulder.rotation.set(-1.55, 0.15 + 0.50 * t, 0);
      this.leftElbow.rotation.set(-1.57, 0, 0);
      this.leftWrist.rotation.set(0.15, -0.30, 0.30 * t);

      // Right arm: solid shield at right temple & jaw
      this.rightShoulder.rotation.set(-1.25, -0.20, 0.25);
      this.rightElbow.rotation.set(-1.95, 0.20, 0);
      this.rightWrist.rotation.set(0.18, 0.20, 0);
    }
  }

  // Authentic PUBG / GTA Over-the-Shoulder Rifle Slinging & Drawing Animation
  animateHolster(delta) {
    this.holsterTimer -= delta;
    const progress = THREE.MathUtils.clamp(1.0 - (this.holsterTimer / this.holsterDuration), 0, 1);

    if (this.holsterAction === 'HOLSTER') {
      // Transition from HAND to BACK
      if (progress < 0.5) {
        // Phase 1: Right hand lifts rifle up and reaches over right shoulder towards back plate
        const t = progress / 0.5;
        this.rightShoulder.rotation.set(-0.50 - 1.35 * t, -0.40 + 0.20 * t, -0.10 + 0.55 * t);
        this.rightElbow.rotation.set(-1.60 - 0.35 * t, 0.50 - 0.20 * t, 0);
        this.rightWrist.rotation.set(0.20, 0.20 * t, 0);

        // Left arm releases rifle handguard and moves naturally down into ready guard
        this.leftShoulder.rotation.set(-1.30 + 0.70 * t, 0.75 - 0.50 * t, 0.20 - 0.40 * t);
        this.leftElbow.rotation.set(-0.70 - 0.50 * t, -0.50 + 0.30 * t, 0);
        this.leftWrist.rotation.set(0.20, 0, 0);
      } else {
        // At midway point: swap weapon socket to BACK plate
        if (!this.holsterSwapped) {
          this.holsterSwapped = true;
          this.setWeaponLocation('BACK');
          if (window.soundEngine && window.soundEngine.playWeaponSling) window.soundEngine.playWeaponSling();
        }
        // Phase 2: Right hand finishes slinging rifle on back, pulls forward into boxing guard
        const t = (progress - 0.5) / 0.5;
        this.rightShoulder.rotation.set(-1.85 + 0.70 * t, -0.20 - 0.02 * t, 0.45 - 0.13 * t);
        this.rightElbow.rotation.set(-1.95 + 0.13 * t, 0.30 - 0.02 * t, 0);
        this.rightWrist.rotation.set(0.20 - 0.05 * t, 0.20, 0);

        this.leftShoulder.rotation.set(-0.60 - 0.65 * t, 0.25 - 0.03 * t, -0.20 - 0.12 * t);
        this.leftElbow.rotation.set(-1.20 - 0.42 * t, -0.20 - 0.08 * t, 0);
        this.leftWrist.rotation.set(0.20 - 0.05 * t, -0.20, 0);
      }
    } else {
      // Transition from BACK to HAND (Drawing rifle into front two-handed firing grip)
      if (progress < 0.5) {
        // Phase 1: Right hand reaches up and over shoulder to grab slung rifle from back plate
        const t = progress / 0.5;
        this.rightShoulder.rotation.set(-1.15 - 0.70 * t, -0.22 + 0.02 * t, 0.32 + 0.13 * t);
        this.rightElbow.rotation.set(-1.82 - 0.13 * t, 0.28 + 0.02 * t, 0);
        this.rightWrist.rotation.set(0.15 + 0.05 * t, 0.20, 0);

        this.leftShoulder.rotation.set(-1.25 + 0.65 * t, 0.22 + 0.03 * t, -0.32 + 0.12 * t);
        this.leftElbow.rotation.set(-1.62 + 0.42 * t, -0.28 + 0.08 * t, 0);
        this.leftWrist.rotation.set(0.15 + 0.05 * t, -0.20, 0);
      } else {
        // At midway point: swap weapon socket to HAND
        if (!this.holsterSwapped) {
          this.holsterSwapped = true;
          this.setWeaponLocation('HAND');
          if (window.soundEngine && window.soundEngine.playWeaponSling) window.soundEngine.playWeaponSling();
        }
        // Phase 2: Right hand swings rifle forward into two-handed front stance, left hand catches handguard
        const t = (progress - 0.5) / 0.5;
        this.rightShoulder.rotation.set(-1.85 + 1.35 * t, -0.20 - 0.20 * t, 0.45 - 0.55 * t);
        this.rightElbow.rotation.set(-1.95 + 0.35 * t, 0.30 + 0.20 * t, 0);
        this.rightWrist.rotation.set(0.20, -0.20 * t, 0);

        this.leftShoulder.rotation.set(-0.60 - 0.70 * t, 0.25 + 0.50 * t, -0.20 + 0.40 * t);
        this.leftElbow.rotation.set(-1.20 + 0.50 * t, -0.20 - 0.30 * t, 0);
        this.leftWrist.rotation.set(0.15 + 0.05 * t, -0.25 * t, 0.15 * t);
      }
    }

    if (this.holsterTimer <= 0) {
      this.isHolstering = false;
      this.setWeaponLocation(this.userWeaponPreference);
    }
  }

  fire() {
    this.ammoClip--;
    this.fireTimer = this.fireRate;

    // HITSCAN (fps-shooter skill: camera finds the aim point, then the bullet
    // travels muzzle -> aim point, so cover in front of the gun still blocks).
    // HIT RAY FIX: the hit-detection ray is cast from the CAMERA (what the
    // crosshair is on), not the muzzle. The muzzle sits ~1.4m high, lower
    // than the camera, so when aiming down at a close zombie's legs/shoes
    // the muzzle ray dipped below ground level and hit the DIRT just
    // before the zombie — the ground (a shootable) won the nearest-hit
    // race and the zombie took no damage at all. The camera ray is the
    // line the player is actually aiming along, so whatever pixel the
    // crosshair sits on is what gets hit. The visible tracer still
    // originates at the muzzle (spawnTracer), so the shot still looks
    // like it came from the gun.
    let hitDist = null;
    const muzzle = this.getActiveMuzzleWorldPos();
    if (muzzle && this.aimTarget) {
      const camDir = new THREE.Vector3();
      this.camera.getWorldDirection(camDir);
      this._shotRaycaster.set(this.camera.position, camDir);
      {
        const targets = [];
        if (window.game && window.game.zombieManager) {
          targets.push(...window.game.zombieManager.getZombieMeshes());
        }
        if (window.game && window.game.environment && window.game.environment.shootables) {
          targets.push(...window.game.environment.shootables);
        }
        const hits = this._shotRaycaster.intersectObjects(targets, false);
        // v3.95 near-miss: goli sprinter ke bagal se guzre (hit na ho)
        // to wo side dive karke jagah badalta hai.
        if (window.game && window.game.zombieManager) {
          const ray = this._shotRaycaster.ray;
          const hitZombie = hits.length && hits[0].object.userData ? hits[0].object.userData.zombie : null;
          for (const z of window.game.zombieManager.zombies) {
            if (z.typeKey !== 'parasite' || !z.alive || z === hitZombie) continue;
            const center = new THREE.Vector3(z.scene.position.x, z.scene.position.y + 1.1, z.scene.position.z);
            const toC = center.clone().sub(ray.origin);
            const along = toC.dot(ray.direction);
            if (along < 1 || along > 30) continue;
            if (hits.length && along > hits[0].distance + 0.5) continue;
            const closest = ray.origin.clone().addScaledVector(ray.direction, along);
            const miss = closest.distanceTo(center);
            if (miss > z.cfg.radius && miss < z.cfg.radius + 0.55) {
              const sideVec = closest.clone().sub(center);
              const side = Math.sign(ray.direction.x * sideVec.z - ray.direction.z * sideVec.x) || 1;
              if (z.onBulletNearMiss) z.onBulletNearMiss(side);
            }
          }
        }
        if (hits.length > 0) {
          const h = hits[0];
          hitDist = h.distance;
          const zb = h.object.userData ? h.object.userData.zombie : null;
          const drum = h.object.userData ? h.object.userData.explosiveDrum : null;
          if (drum && drum.active && window.game && window.game.explodeDrum) {
            // v3.88 laal drum par goli = blast
            window.game.explodeDrum(drum);
            if (window.showHitMarker) window.showHitMarker(false, true);
            this.spawnImpactSparks(h.point, 0xff7733);
          } else if (zb && zb.alive) {
            // Headshot: hit point above the zombie's shoulders = 2x damage.
            // Leg hit: hit point below hip height damages the legs too
            // (cripple system: enough leg damage -> stumble, then crawl).
            // v3.22: both thresholds scale with the zombie's body height
            // (the 2.5m boss's head is at ~2.4m — a shot at 1.8m is his
            // chest, not a headshot). Defaults keep 1.5/0.9 for normal
            // zombies.
            const headshot = h.point.y > zb.scene.position.y + (zb.headshotY !== undefined ? zb.headshotY : 1.5);
            // A leg shot does only 25% BODY damage (you hit a leg, not the
            // chest) but FULL leg damage, so the zombie survives long enough
            // to be crippled instead of just dying from the body damage —
            // otherwise the wave-2/3 crawl thresholds (60%/90%) could never
            // be reached before the body HP ran out.
            const legHit = h.point.y < zb.scene.position.y + (zb.legY !== undefined ? zb.legY : 0.9);
            const dmg = headshot ? 68 : 34;
            const bodyDmg = (legHit && !headshot) ? Math.round(dmg * 0.25) : dmg;
            // v3.18: pass the world hit height so takeDamage can play the
            // right hit-location reaction (head / shoulder / groin).
            zb.takeDamage(bodyDmg, legHit, dmg, h.point.y);
            if (window.showHitMarker) window.showHitMarker(headshot, zb.hp <= 0);
            if (window.soundEngine && window.soundEngine.playHit) window.soundEngine.playHit(headshot);
            this.spawnImpactSparks(h.point, 0xffcc44);
          } else {
            // Hit the environment: impact sparks where the bullet struck
            this.spawnImpactSparks(h.point, 0xffdd88);
          }
        }
      }
    }
    // Tracer dies exactly at the hit point (or at the aim point if nothing was hit)
    this._lastHitDist = hitDist;

    // Realistic weapon recoil kick
    this.recoilOffset = 0.085;
    this.recoilRot = 0.22;

    // Audio SFX
    if (window.soundEngine && window.soundEngine.playShoot) {
      window.soundEngine.playShoot();
    }

    // Trigger Visual Muzzle Flash & Point Light
    const isFirstPerson = this.cameraMode === 'FIRST_PERSON';
    const flash = isFirstPerson ? this.fpMuzzleFlash : this.tpMuzzleFlash;
    const light = isFirstPerson ? this.fpMuzzleLight : this.tpMuzzleLight;

    if (flash) {
      flash.visible = true;
      flash.rotation.z = Math.random() * Math.PI * 2;
      const s = 0.55 + Math.random() * 0.35;
      flash.scale.set(s, s, s);
    }
    if (light) light.intensity = 3.5;

    setTimeout(() => {
      if (flash) flash.visible = false;
      if (light) light.intensity = 0;
    }, 45);

    // Spawn 3D Tracer Ray & Physical Brass Casing
    this.spawnTracer();
    this.spawnBrassCasing();
  }

  spawnTracer() {
    const muzzle = this.getActiveMuzzleWorldPos();
    const dir = new THREE.Vector3().subVectors(this.aimTarget, muzzle);
    const aimLen = dir.length();
    if (aimLen < 0.01) return;
    dir.normalize();

    const tracerGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.75, 4);
    tracerGeo.rotateX(Math.PI / 2);
    const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffe680 });
    const tracerMesh = new THREE.Mesh(tracerGeo, tracerMat);
    tracerMesh.userData.projectile = true;

    tracerMesh.position.copy(muzzle);
    tracerMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);

    this.scene.add(tracerMesh);
    // Travel only to the hit point (or the aim point): life = distance / speed
    const travel = (this._lastHitDist !== null && this._lastHitDist !== undefined)
      ? Math.min(this._lastHitDist, aimLen) : aimLen;
    this.activeTracers.push({
      mesh: tracerMesh,
      velocity: dir.clone().multiplyScalar(140.0),
      life: Math.min(0.35, Math.max(0.02, travel / 140.0))
    });
  }

  // Small impact spark burst at a bullet hit point (tetrahedrons, gravity, fade)
  spawnImpactSparks(point, color) {
    for (let i = 0; i < 9; i++) {
      const geo = new THREE.TetrahedronGeometry(0.045);
      const mat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 1 });
      const m = new THREE.Mesh(geo, mat);
      m.userData.projectile = true;
      m.position.copy(point);
      const v = new THREE.Vector3(
        (Math.random() - 0.5) * 4,
        Math.random() * 3 + 1,
        (Math.random() - 0.5) * 4
      );
      this.scene.add(m);
      this.activeSparks.push({ mesh: m, velocity: v, life: 0.35 });
    }
  }

  spawnBrassCasing() {
    const muzzle = this.getActiveMuzzleWorldPos();

    const casingGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.04, 6);
    const casingMat = new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.25, metalness: 0.95 });
    const casingMesh = new THREE.Mesh(casingGeo, casingMat);

    casingMesh.position.copy(muzzle);

    const right = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.aimAngle);
    const vel = right.multiplyScalar(2.5 + Math.random() * 1.5);
    vel.y = 2.2 + Math.random() * 1.0;

    this.scene.add(casingMesh);
    this.activeCasings.push({
      mesh: casingMesh,
      velocity: vel,
      rotVel: new THREE.Vector3(Math.random() * 20, Math.random() * 20, Math.random() * 20),
      life: 1.2
    });
  }

  updateProjectilesAndCasings(delta) {
    for (let i = this.activeTracers.length - 1; i >= 0; i--) {
      const t = this.activeTracers[i];
      t.mesh.position.addScaledVector(t.velocity, delta);
      t.life -= delta;
      if (t.life <= 0) {
        this.scene.remove(t.mesh);
        t.mesh.geometry.dispose();
        t.mesh.material.dispose();
        this.activeTracers.splice(i, 1);
      }
    }

    for (let i = this.activeSparks.length - 1; i >= 0; i--) {
      const sp = this.activeSparks[i];
      sp.velocity.y -= 12.0 * delta;
      sp.mesh.position.addScaledVector(sp.velocity, delta);
      sp.mesh.rotation.x += 9 * delta;
      sp.mesh.rotation.y += 7 * delta;
      sp.mesh.material.opacity = Math.max(0, sp.life / 0.35);
      sp.life -= delta;
      if (sp.life <= 0) {
        this.scene.remove(sp.mesh);
        sp.mesh.geometry.dispose();
        sp.mesh.material.dispose();
        this.activeSparks.splice(i, 1);
      }
    }

    for (let i = this.activeCasings.length - 1; i >= 0; i--) {
      const c = this.activeCasings[i];
      c.velocity.y -= 18.0 * delta;
      c.mesh.position.addScaledVector(c.velocity, delta);
      c.mesh.rotation.x += c.rotVel.x * delta;
      c.mesh.rotation.y += c.rotVel.y * delta;
      c.mesh.rotation.z += c.rotVel.z * delta;

      if (c.mesh.position.y <= this.currentGroundY + 0.02) {
        c.mesh.position.y = this.currentGroundY + 0.02;
        c.velocity.y *= -0.4;
        c.velocity.x *= 0.6;
        c.velocity.z *= 0.6;
        c.rotVel.multiplyScalar(0.5);
      }

      c.life -= delta;
      if (c.life <= 0) {
        this.scene.remove(c.mesh);
        c.mesh.geometry.dispose();
        c.mesh.material.dispose();
        this.activeCasings.splice(i, 1);
      }
    }
  }

  startReload() {
    this.isReloading = true;
    if (window.soundEngine && window.soundEngine.playReload) window.soundEngine.playReload();
    const ammoEl = document.getElementById('ammo-clip');
    if (ammoEl) ammoEl.textContent = '--';

    setTimeout(() => {
      const needed = this.maxClip - this.ammoClip;
      const transfer = Math.min(needed, this.ammoReserve);
      this.ammoClip += transfer;
      this.ammoReserve -= transfer;
      this.isReloading = false;
    }, 1300);
  }

  // =========================================================================
  // MASTER PROCEDURAL KINEMATICS ENGINE
  // =========================================================================
  updateOperatorKinematics(delta, input) {
    if (!this.operatorGroup) return;

    this.breathTimer += delta;
    const speed = this.velocity.length();
    const isMoving = speed > 0.15;

    // Calculate aim pitch for upper body (Deadzone around horizon prevents gun pointing down in idle)
    let aimPitch = 0;
    const isFiringOrAiming = Boolean(input && (input.mouseLeftHeld || this.isAiming));
    if (isFiringOrAiming && this.aimTarget) {
      const camDir = new THREE.Vector3();
      this.camera.getWorldDirection(camDir);
      // Only pitch weapon vertically if player actively looks noticeably downwards or upwards!
      // Deadzone between -0.15 and 0.12 keeps gun 100% horizontal forward in normal combat
      if (camDir.y < -0.15) {
        aimPitch = (camDir.y - (-0.15)) * 0.75;
      } else if (camDir.y > 0.12) {
        aimPitch = (camDir.y - 0.12) * 0.75;
      }
      aimPitch = THREE.MathUtils.clamp(aimPitch, -0.42, 0.42);
    }
    this.aimPitch = aimPitch;

    // When 3D Survivor rigged character is loaded, update via its dedicated native engine
    if (this.isSurvivorLoaded) {
      this.updateSurvivorKinematics(delta, isMoving, input, aimPitch);
      return;
    }

    // Reset base transformations
    this.operatorGroup.position.set(0, 0, 0);
    this.operatorGroup.rotation.set(0, 0, 0);

    // Punch Timer: cleanly decrement and end punch state (Fixes permanent stuck boxing bug!)
    if (this.isPunching) {
      this.punchTimer -= delta;
      if (this.punchTimer <= 0) {
        this.punchTimer = 0;
        this.isPunching = false;
      }
    }

    // Boxing Stance Timer: decrements 5-second combat guard after throwing punches
    if (this.boxingCombatTimer > 0) {
      this.boxingCombatTimer -= delta;
      if (this.boxingCombatTimer < 0) this.boxingCombatTimer = 0;
    }

    // Full-body stunts that override both upper and lower body
    if (this.isRolling) {
      this.animateRoll();
    } else if (this.isKicking) {
      this.animateKick();
    } else if (this.isDropkicking) {
      this.animateDropkick();
    } else if (this.isWallBackflipping) {
      this.animateWallBackflip();
    } else if (this.isWallRunning) {
      this.animateWallRun();
    } else if (this.isShootdodging) {
      this.animateShootdodge(aimPitch);
    } else {
      // 1. Lower Body Locomotion: Legs ALWAYS walk, sprint, jump, or stand (never freeze during punch/holster!)
      this.updateLowerBody(delta, isMoving);

      // 2. Upper Body Posture: Tactical breathing, spine flex, and head tracking horizon & crosshair
      const breath = Math.sin(this.breathTimer * 2.2) * 0.005;
      this.spine.position.set(0, 0.05 + breath, 0);
      this.spine.rotation.set((this.isSprinting ? 0.14 : 0.0) - THREE.MathUtils.clamp(aimPitch * 0.12, -0.12, 0.12), 0, 0);
      this.chest.rotation.set(-THREE.MathUtils.clamp(aimPitch * 0.18, -0.18, 0.18), 0, 0);
      this.head.rotation.set(-THREE.MathUtils.clamp(aimPitch * 0.30, -0.22, 0.22), 0, 0);

      // 3. Combat & Weapon Upper Body Handling
      if (this.isHolstering) {
        this.animateHolster(delta);
      } else if (this.isPunching) {
        this.animatePunch();
      } else {
        this.animateNormalLocomotion(delta, isMoving, aimPitch, input);
      }
    }

    // Ensure weapon location respects user preference when not performing a forced-back stunt or active holster animation
    const isStuntForcingBack = this.isRolling || this.isKicking || this.isDropkicking || this.isWallRunning || this.isWallBackflipping;
    if (!isStuntForcingBack && !this.isHolstering && this.weaponLocation !== this.userWeaponPreference) {
      this.setWeaponLocation(this.userWeaponPreference);
    }

    // Dynamic Level Weapon Alignment (PUBG / GTA V Professional Straight Weapon Stance)
    // Eliminates all compound arm roll/yaw tilt: locks rifle 100% straight forward level with crosshair!
    // v3.28: this block only applies to the hidden OPERATOR rig. For the
    // survivor the gun is parented through survivorHandSocket and its
    // orientation is already solved in updateSurvivorKinematics
    // (_computeGunTargetQuat) — applying the chest alignment here as well
    // would overwrite it, because this block references the operator's
    // rightHandSocket. So for the survivor the rifle quaternion stays
    // neutral (the socket carries the orientation); the recoil slide
    // below still applies.
    if (this.tpRifle && this.weaponLocation === 'HAND') {
      if (this.isSurvivorLoaded) {
        this.tpRifle.quaternion.identity();
      } else if (!this.isHolstering) {
        const chestWorldQuat = new THREE.Quaternion();
        this.chest.getWorldQuaternion(chestWorldQuat);
        const pitchQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -aimPitch);
        const targetWorldQuat = chestWorldQuat.clone().multiply(pitchQuat);
        const socketWorldQuat = new THREE.Quaternion();
        this.rightHandSocket.getWorldQuaternion(socketWorldQuat);
        this.tpRifle.quaternion.copy(socketWorldQuat.clone().invert().multiply(targetWorldQuat));
      }
      this.tpRifle.position.set(0, 0, 0.05 - this.recoilOffset * 0.45);
    }

    this.mesh.updateMatrixWorld(true);
  }

  // Authentic Lower Body Locomotion: Strides, Sprints, Tactical Airborne Jump, and Grounded Ready
  updateLowerBody(delta, isMoving) {
    if (this.isGrounded && isMoving) {
      const walkRate = this.isSprinting ? 13.5 : 8.2;
      this.walkTimer += delta * walkRate;

      const stride = Math.sin(this.walkTimer);
      const cosStride = Math.cos(this.walkTimer);
      const strideAmp = this.isSprinting ? 0.95 : 0.60;
      const kneeAmp = this.isSprinting ? 1.35 : 0.85;

      this.rightThigh.rotation.x = stride * strideAmp;
      this.leftThigh.rotation.x = -stride * strideAmp;

      this.rightKnee.rotation.x = Math.max(0, -stride * kneeAmp);
      this.leftKnee.rotation.x = Math.max(0, stride * kneeAmp);

      this.rightAnkle.rotation.x = stride * 0.22;
      this.leftAnkle.rotation.x = -stride * 0.22;

      this.hips.position.y = 0.95 + Math.abs(cosStride) * (this.isSprinting ? 0.035 : 0.018);
      this.hips.rotation.y = -stride * 0.07;
      this.hips.rotation.z = stride * 0.02;
    } else if (!this.isGrounded) {
      // Airborne Athletic Tactical Jump Pose (Space key)
      this.rightThigh.rotation.set(-0.75, 0, 0.08);
      this.leftThigh.rotation.set(-0.65, 0, -0.08);
      this.rightKnee.rotation.set(1.35, 0, 0);
      this.leftKnee.rotation.set(1.25, 0, 0);
      this.rightAnkle.rotation.set(-0.25, 0, 0);
      this.leftAnkle.rotation.set(-0.25, 0, 0);
      this.hips.position.y = 0.95;
      this.hips.rotation.set(0, 0, 0);
    } else {
      // Solid Grounded Ready Stance
      this.walkTimer = 0;
      if (this.weaponLocation === 'BACK') {
        // AUTHENTIC PRO BOXING STANCE (Orthodox: Lead left foot slightly forward, rear right foot back, knees flexed, hips turned, subtle rhythm bounce)
        const bounce = Math.sin(this.breathTimer * 3.8) * 0.012;
        this.hips.position.y = 0.94 + bounce;
        this.hips.rotation.set(0, -0.32, 0);

        this.leftThigh.rotation.set(-0.16, 0.05, -0.06);
        this.leftKnee.rotation.set(0.24, 0, 0);
        this.leftAnkle.rotation.set(-0.08, 0, 0);

        this.rightThigh.rotation.set(0.12, -0.12, 0.08);
        this.rightKnee.rotation.set(0.28, 0, 0);
        this.rightAnkle.rotation.set(-0.16, 0, 0);
      } else {
        // Tactical Combat Ready Stance
        this.rightThigh.rotation.set(0.04, 0.05, 0.04);
        this.leftThigh.rotation.set(-0.04, -0.05, -0.04);
        this.rightKnee.rotation.set(0.05, 0, 0);
        this.leftKnee.rotation.set(0.05, 0, 0);
        this.rightAnkle.rotation.set(-0.04, 0, 0);
        this.leftAnkle.rotation.set(-0.04, 0, 0);
        this.hips.position.y = 0.95;
        this.hips.rotation.set(0, 0, 0);
      }
    }
  }

  // Authentic GTA V / PUBG Two-Handed Locomotion & Combat Arm Postures
  animateNormalLocomotion(delta, isMoving, aimPitch, input) {
    const isFiring = input && (input.mouseLeftHeld || this.isAiming);

    if (this.weaponLocation === 'BACK') {
      this.setFingersClenched(true);
      // [PRO BOXER COMBAT GUARD - FISTS AT JAWLINE, CHIN TUCKED]
      const bounceY = Math.sin(this.breathTimer * 3.8) * 0.015;
      const bobX = isMoving ? Math.sin(this.walkTimer) * 0.03 : 0;
      const bobY = isMoving ? Math.cos(this.walkTimer * 2) * 0.02 : bounceY;

      if (!isMoving) {
        this.spine.rotation.set(0.06, -0.18, 0);
        this.head.rotation.set(0.08, 0.16, 0);
      }

      // Right arm: rear fist glued to right jaw, elbow tight against liver/ribs
      this.rightShoulder.rotation.set(-1.18 + bobY, -0.25, 0.30 + bobX);
      this.rightElbow.rotation.set(-1.86, 0.28, 0);
      this.rightWrist.rotation.set(0.15, 0.20, 0);

      // Left arm: lead fist held high at eye/chin level protecting lead temple
      this.leftShoulder.rotation.set(-1.32 + bobY, 0.25, -0.28 - bobX);
      this.leftElbow.rotation.set(-1.68, -0.25, 0);
      this.leftWrist.rotation.set(0.15, -0.20, 0);
    } else if (this.weaponLocation === 'HAND') {
      this.setFingersClenched(false);
      if (isFiring) {
        // [HIGH-READY FIRING / ADS STANCE]
        // Weapon raised forward at chest level, stock tucked into shoulder, barrel pointing directly at crosshair!
        this.rightShoulder.rotation.set(-0.85 - aimPitch * 0.7, -0.35, -0.10);
        this.rightElbow.rotation.set(-1.50, 0.45, 0);
        this.rightWrist.rotation.set(0.25, -0.05, 0);

        if (this.recoilRot > 0) {
          this.rightShoulder.rotation.x -= this.recoilRot * 0.25;
        }

        // Left Arm: reaches forward across chest to firmly grip front handguard
        this.leftShoulder.rotation.set(-1.42 - aimPitch * 0.7, 0.65, 0.25);
        this.leftElbow.rotation.set(-0.55, -0.50, 0);
        this.leftWrist.rotation.set(0.18, -0.22, 0.12);

      } else if (this.idleTimer >= 5.0) {
        // [GTA V / MILITARY TACTICAL IDLE SCAN FIDGET (after 5 seconds of inactivity)]
        const fidgetTime = (this.idleTimer - 5.0) % 6.0;

        if (fidgetTime < 2.0) {
          // Phase 1 (0 to 2s): Scans left perimeter, right shoulder roll
          const p1 = Math.sin((fidgetTime / 2.0) * Math.PI);
          this.head.rotation.set(0, 0.55 * p1, 0);
          this.rightShoulder.rotation.set(-0.55 + 0.12 * p1, -0.35, -0.10);
          this.rightElbow.rotation.set(-1.55, 0.45, 0);
          this.rightWrist.rotation.set(0.22, 0, 0);

          this.leftShoulder.rotation.set(-1.35, 0.65, 0.22);
          this.leftElbow.rotation.set(-0.60, -0.45, 0);
          this.leftWrist.rotation.set(0.18, -0.20, 0.10);
        } else if (fidgetTime < 4.0) {
          // Phase 2 (2 to 4s): Left hand taps base of PMAG magazine (authentic military tap-rack check)
          const p2 = Math.sin(((fidgetTime - 2.0) / 2.0) * Math.PI);
          this.head.rotation.set(0.18 * p2, -0.25 * p2, 0);
          this.rightShoulder.rotation.set(-0.55, -0.35, -0.10);
          this.rightElbow.rotation.set(-1.55, 0.45, 0);
          this.rightWrist.rotation.set(0.22, 0, 0);

          this.leftShoulder.rotation.set(-1.05 + 0.35 * p2, 0.60 - 0.25 * p2, 0.10);
          this.leftElbow.rotation.set(-1.25 * p2 - 0.60 * (1.0 - p2), -0.30, 0);
          this.leftWrist.rotation.set(0.25 * p2, -0.10, 0.10);
        } else {
          // Phase 3 (4 to 6s): Deep breath, scans right, returns to combat ready
          const p3 = Math.sin(((fidgetTime - 4.0) / 2.0) * Math.PI);
          this.head.rotation.set(0, -0.35 * p3, 0);
          this.rightShoulder.rotation.set(-0.55, -0.35, -0.10);
          this.rightElbow.rotation.set(-1.55, 0.45, 0);
          this.rightWrist.rotation.set(0.22, 0, 0);

          this.leftShoulder.rotation.set(-1.35, 0.65, 0.22);
          this.leftElbow.rotation.set(-0.60, -0.45, 0);
          this.leftWrist.rotation.set(0.18, -0.20, 0.10);
        }

      } else {
        // [LOW-READY PATROL STANCE]
        // M4A1 held forward in front of chest level with horizon, both hands firmly gripping in plain sight!
        const bobX = isMoving ? Math.sin(this.walkTimer) * 0.02 : 0;
        const bobY = isMoving ? Math.cos(this.walkTimer * 2) * 0.015 : 0;

        // Right Arm: firmly holding pistol grip in front of chest
        this.rightShoulder.rotation.set(-0.55 + bobY, -0.35, -0.10 + bobX);
        this.rightElbow.rotation.set(-1.55, 0.45, 0);
        this.rightWrist.rotation.set(0.22, 0, 0);

        // Left Arm: firmly gripping forward handguard
        this.leftShoulder.rotation.set(-1.35 + bobY, 0.65, 0.22);
        this.leftElbow.rotation.set(-0.60, -0.45, 0);
        this.leftWrist.rotation.set(0.18, -0.20, 0.10);
      }
    }
  }

  // Max Payne 3 Shootdodge Dive: 4 Directional Variations Matching Image 1
  animateShootdodge(aimPitch) {
    const progress = 1.0 - (this.shootdodgeTimer / this.shootdodgeDuration);

    if (progress < 0.45) {
      // PHASE 1: SNAPPY HORIZONTAL DASH LEAP & GLIDE IN BULLET-TIME (0.0 -> 0.45)
      // Character is suspended in mid-air gliding in slow-mo while aiming/shooting downrange (Image 1)

      if (this.shootdodgeType === 'LEFT') {
        // [LEFT SIDE SHOOTDODGE DIVE - Image 1 bottom-left]
        // Body rolled 78° onto left side, torso tilted slightly back, elevated to 0.58m to prevent ground clipping
        this.operatorGroup.position.y = 0.58;
        this.operatorGroup.rotation.z = -1.35;
        this.operatorGroup.rotation.x = -0.15;
        this.operatorGroup.rotation.y = 0.10;

        this.head.rotation.set(-0.15 - aimPitch * 0.5, 0, 0.55);

        // Arms holding rifle forward towards target
        this.rightShoulder.rotation.set(-1.35 - aimPitch * 0.6, -0.15, 0.45);
        this.rightElbow.rotation.set(-0.20, 0, 0);
        this.rightWrist.rotation.set(0.10, 0, 0);

        this.leftShoulder.rotation.set(-1.15 - aimPitch * 0.6, 0.35, 0.20);
        this.leftElbow.rotation.set(-0.40, 0, 0);
        this.leftWrist.rotation.set(0.15, -0.25, 0.20);

        // Right leg extended straight horizontally; left leg tucked forward parallel to ground (ZERO ground penetration!)
        this.rightThigh.rotation.set(-0.10, 0, 0.20);
        this.rightKnee.rotation.set(0.05, 0, 0);
        this.leftThigh.rotation.set(-0.65, 0, 0.15);
        this.leftKnee.rotation.set(1.10, 0, 0);
        this.leftAnkle.rotation.set(0, 0, 0.10);

      } else if (this.shootdodgeType === 'RIGHT') {
        // [RIGHT SIDE SHOOTDODGE DIVE]
        // Body rolled 78° onto right side, torso tilted slightly back, elevated to 0.58m to prevent ground clipping
        this.operatorGroup.position.y = 0.58;
        this.operatorGroup.rotation.z = 1.35;
        this.operatorGroup.rotation.x = -0.15;
        this.operatorGroup.rotation.y = -0.10;

        this.head.rotation.set(-0.15 - aimPitch * 0.5, 0, -0.55);

        this.rightShoulder.rotation.set(-1.35 - aimPitch * 0.6, 0.15, -0.45);
        this.rightElbow.rotation.set(-0.20, 0, 0);
        this.rightWrist.rotation.set(0.10, 0, 0);

        this.leftShoulder.rotation.set(-1.15 - aimPitch * 0.6, -0.35, -0.20);
        this.leftElbow.rotation.set(-0.40, 0, 0);
        this.leftWrist.rotation.set(0.15, 0.25, -0.20);

        // Left leg extended straight; right leg tucked forward parallel to ground (ZERO ground penetration!)
        this.leftThigh.rotation.set(-0.10, 0, -0.20);
        this.leftKnee.rotation.set(0.05, 0, 0);
        this.rightThigh.rotation.set(-0.65, 0, -0.15);
        this.rightKnee.rotation.set(1.10, 0, 0);
        this.rightAnkle.rotation.set(0, 0, -0.10);

      } else if (this.shootdodgeType === 'BACKWARD') {
        // [BACKWARD SHOOTDODGE DIVE - Image 1 bottom-right]
        // Leaps backward into air, body tilted 78° onto back, feet forward/up, guns firing forward/up!
        this.operatorGroup.position.y = 0.35;
        this.operatorGroup.rotation.x = -1.35;
        this.operatorGroup.rotation.y = 0;
        this.operatorGroup.rotation.z = 0;

        this.head.rotation.set(0.55 - aimPitch * 0.4, 0, 0);

        this.rightShoulder.rotation.set(-1.45 - aimPitch * 0.7, -0.05, 0.10);
        this.rightElbow.rotation.set(-0.25, 0, 0);
        this.leftShoulder.rotation.set(-1.25 - aimPitch * 0.7, 0.35, -0.10);
        this.leftElbow.rotation.set(-0.50, 0, 0);

        // Legs kicking forward/upward in mid-air
        this.rightThigh.rotation.set(-1.15, 0, 0);
        this.rightKnee.rotation.set(0.55, 0, 0);
        this.leftThigh.rotation.set(-0.95, 0, 0);
        this.leftKnee.rotation.set(0.45, 0, 0);

      } else {
        // [FORWARD SUPERMAN DIVE - Image 1 top]
        // 100% Horizontal Superman glide forward in mid-air
        this.operatorGroup.position.y = 0.55;
        this.operatorGroup.rotation.x = 1.50;
        this.operatorGroup.rotation.y = 0;
        this.operatorGroup.rotation.z = 0;

        this.head.rotation.set(-0.40 - aimPitch * 0.4, 0, 0);

        if (this.weaponLocation === 'HAND') {
          // SHOOTING STANCE DIVE: Arms holding M4A1 rifle forward ready to shoot downrange
          this.rightShoulder.rotation.set(-1.50 - aimPitch * 0.5, -0.05, 0.08);
          this.rightElbow.rotation.set(-0.15, 0, 0);
          this.leftShoulder.rotation.set(-1.30 - aimPitch * 0.5, 0.35, -0.10);
          this.leftElbow.rotation.set(-0.30, 0, 0);
        } else {
          // UNARMED / MELEE STUNT DIVE: Athletic dive with arms forward and hands bracing
          this.rightShoulder.rotation.set(-1.10, 0.25, 0.45);
          this.rightElbow.rotation.set(-0.35, 0, 0);
          this.rightWrist.rotation.set(-0.25, 0, 0);
          this.leftShoulder.rotation.set(-1.10, -0.25, -0.45);
          this.leftElbow.rotation.set(-0.35, 0, 0);
          this.leftWrist.rotation.set(-0.25, 0, 0);
        }

        this.rightThigh.rotation.set(-0.20, 0, 0);
        this.leftThigh.rotation.set(-0.35, 0, 0);
        this.rightKnee.rotation.set(0.20, 0, 0);
        this.leftKnee.rotation.set(0.35, 0, 0);
      }

    } else if (progress < 0.78) {
      // PHASE 2: GROUND TOUCHDOWN & SLIDE ON PAVEMENT (0.45 -> 0.78)
      // Character slides flush along pavement surface without clipping into floor!

      if (this.shootdodgeType === 'LEFT') {
        // Slide on left hip and side - elevated to 0.58m so side of body, arms, and boots rest flush on pavement with ZERO ground clipping
        this.operatorGroup.position.y = 0.58;
        this.operatorGroup.rotation.z = -1.38;
        this.operatorGroup.rotation.x = -0.10;
        this.operatorGroup.rotation.y = 0;
        this.head.rotation.set(0, 0, 0.55);

        this.rightShoulder.rotation.set(-1.30, -0.10, 0.35);
        this.rightElbow.rotation.set(-0.30, 0, 0);
        this.leftShoulder.rotation.set(-1.10, 0.25, 0.25);
        this.leftElbow.rotation.set(-0.45, 0, 0);

        // Legs resting flat and parallel along pavement - ZERO ground penetration!
        this.leftThigh.rotation.set(-0.05, 0, 0.12);
        this.leftKnee.rotation.set(0.08, 0, 0);
        this.leftAnkle.rotation.set(0, 0, 0.10);

        this.rightThigh.rotation.set(-0.10, 0, 0.20);
        this.rightKnee.rotation.set(0.12, 0, 0);
        this.rightAnkle.rotation.set(0, 0, 0.05);

      } else if (this.shootdodgeType === 'RIGHT') {
        // Slide on right hip and side - elevated to 0.58m so side of body, arms, and boots rest flush on pavement with ZERO ground clipping
        this.operatorGroup.position.y = 0.58;
        this.operatorGroup.rotation.z = 1.38;
        this.operatorGroup.rotation.x = -0.10;
        this.operatorGroup.rotation.y = 0;
        this.head.rotation.set(0, 0, -0.55);

        this.rightShoulder.rotation.set(-1.10, -0.25, -0.25);
        this.rightElbow.rotation.set(-0.45, 0, 0);
        this.leftShoulder.rotation.set(-1.30, 0.10, -0.35);
        this.leftElbow.rotation.set(-0.30, 0, 0);

        // Legs resting flat and parallel along pavement - ZERO ground penetration!
        this.rightThigh.rotation.set(-0.05, 0, -0.12);
        this.rightKnee.rotation.set(0.08, 0, 0);
        this.rightAnkle.rotation.set(0, 0, -0.10);

        this.leftThigh.rotation.set(-0.10, 0, -0.20);
        this.leftKnee.rotation.set(0.12, 0, 0);
        this.leftAnkle.rotation.set(0, 0, -0.05);

      } else if (this.shootdodgeType === 'BACKWARD') {
        // Slide on upper back / shoulders
        this.operatorGroup.position.y = 0.35;
        this.operatorGroup.rotation.x = -1.48;
        this.operatorGroup.rotation.y = 0;
        this.operatorGroup.rotation.z = 0;
        this.head.rotation.set(0.65, 0, 0);

        this.rightShoulder.rotation.set(-1.35, -0.05, 0.10);
        this.leftShoulder.rotation.set(-1.15, 0.35, -0.10);

        this.rightThigh.rotation.set(-0.75, 0, 0);
        this.leftThigh.rotation.set(-0.75, 0, 0);
        this.rightKnee.rotation.set(0.20, 0, 0);
        this.leftKnee.rotation.set(0.20, 0, 0);

      } else {
        // Slide on stomach / chest
        this.operatorGroup.position.y = 0.35;
        this.operatorGroup.rotation.x = 1.54;
        this.operatorGroup.rotation.y = 0;
        this.operatorGroup.rotation.z = 0;
        this.head.rotation.set(-0.45, 0, 0);

        this.rightShoulder.rotation.set(-1.40, -0.10, 0.15);
        this.rightElbow.rotation.set(-0.30, 0, 0);
        this.leftShoulder.rotation.set(-1.20, 0.40, -0.15);
        this.leftElbow.rotation.set(-0.50, 0, 0);

        this.rightThigh.rotation.set(0.0, 0, 0);
        this.leftThigh.rotation.set(0.0, 0, 0);
        this.rightKnee.rotation.set(0.05, 0, 0);
        this.leftKnee.rotation.set(0.05, 0, 0);
        this.rightAnkle.rotation.set(-0.15, 0, 0);
        this.leftAnkle.rotation.set(-0.15, 0, 0);
      }

    } else {
      // PHASE 3: PUSH-UP / ROLL TO KNEES & STAND-UP RECOVERY (0.78 -> 1.0)
      const standT = (progress - 0.78) / 0.22;

      if (this.shootdodgeType === 'LEFT' || this.shootdodgeType === 'RIGHT') {
        // Roll from side onto knees and rise smoothly to feet
        const sideSign = this.shootdodgeType === 'LEFT' ? -1 : 1;
        const standAngle = Math.max(0, 1.0 - standT * 1.3);
        this.operatorGroup.position.y = 0.58 * standAngle;
        this.operatorGroup.rotation.z = sideSign * 1.38 * standAngle;
        this.operatorGroup.rotation.x = -0.10 * standAngle;
        this.operatorGroup.rotation.y = 0;
        this.head.rotation.set(0, 0, 0);

        const tuck = Math.sin(standT * Math.PI) * standAngle;
        this.leftThigh.rotation.set(-0.4 * tuck, 0, 0);
        this.rightThigh.rotation.set(-0.4 * tuck, 0, 0);
        this.leftKnee.rotation.set(0.5 * tuck, 0, 0);
        this.rightKnee.rotation.set(0.5 * tuck, 0, 0);

      } else if (this.shootdodgeType === 'BACKWARD') {
        // Momentum rolls body forward over hips and knees onto feet
        const standAngle = Math.max(0, 1.0 - standT * 1.3);
        this.operatorGroup.position.y = 0.35 * standAngle;
        this.operatorGroup.rotation.x = -1.48 * standAngle;
        this.operatorGroup.rotation.y = 0;
        this.operatorGroup.rotation.z = 0;
        this.head.rotation.set(0, 0, 0);

        const rollFwd = Math.sin(standT * Math.PI) * standAngle;
        this.rightThigh.rotation.set(-0.6 * rollFwd, 0, 0);
        this.leftThigh.rotation.set(-0.6 * rollFwd, 0, 0);
        this.rightKnee.rotation.set(0.7 * rollFwd, 0, 0);
        this.leftKnee.rotation.set(0.7 * rollFwd, 0, 0);

      } else {
        // Front Superman push-up and knee tuck stand
        const standAngle = Math.max(0, 1.0 - standT * 1.3);
        this.operatorGroup.position.y = 0.35 * standAngle;
        this.operatorGroup.rotation.x = 1.54 * Math.cos(standT * Math.PI * 0.5);
        this.operatorGroup.rotation.y = 0;
        this.operatorGroup.rotation.z = 0;
        this.head.rotation.set(0, 0, 0);

        const tuck = Math.sin(standT * Math.PI) * standAngle;
        this.rightThigh.rotation.set(-0.6 * tuck, 0, 0);
        this.leftThigh.rotation.set(-0.6 * tuck, 0, 0);
        this.rightKnee.rotation.set(0.7 * tuck, 0, 0);
        this.leftKnee.rotation.set(0.7 * tuck, 0, 0);
      }

      // Arms push down and return to weapon ready stance
      this.rightShoulder.rotation.set(-0.75 * (1.0 - standT) - 0.95 * standT, 0, 0.25 * (1.0 - standT));
      this.leftShoulder.rotation.set(-0.75 * (1.0 - standT) - 0.75 * standT, 0, -0.25 * (1.0 - standT));
      this.rightElbow.rotation.set(-0.55 * (1.0 - standT) - 0.35 * standT, 0, 0);
      this.leftElbow.rotation.set(-0.55 * (1.0 - standT) - 0.85 * standT, 0, 0);

      // Ramps bullet-time smoothly back to 1.0
      this.timeScale = 0.22 + 0.78 * standT;
    }
  }

  // Prince of Persia Crouch Roll (C / Ctrl + WASD)
  animateRoll() {
    const progress = 1.0 - (this.rollTimer / this.rollDuration);

    if (progress < 0.25) {
      // Phase 1: Crouch down low to the ground
      const t = progress / 0.25;
      this.operatorGroup.position.y = -0.45 * t;
      this.spine.rotation.x = 0.55 * t;
      this.rightThigh.rotation.x = -1.1 * t;
      this.leftThigh.rotation.x = -1.1 * t;
      this.rightKnee.rotation.x = 1.5 * t;
      this.leftKnee.rotation.x = 1.5 * t;
    } else if (progress < 0.80) {
      // Phase 2: Full 360° fluid ground somersault roll
      const rollP = (progress - 0.25) / 0.55;
      this.operatorGroup.position.y = -0.35 + Math.sin(rollP * Math.PI) * 0.20;
      this.operatorGroup.rotation.x = rollP * Math.PI * 2;

      this.spine.rotation.x = 0.85;
      this.head.rotation.x = 0.65;
      this.rightThigh.rotation.x = -1.45;
      this.leftThigh.rotation.x = -1.45;
      this.rightKnee.rotation.x = 1.85;
      this.leftKnee.rotation.x = 1.85;
      this.rightShoulder.rotation.set(-0.45, 0, 0.35);
      this.leftShoulder.rotation.set(-0.45, 0, -0.35);
    } else {
      // Phase 3: Spring back up to standing combat stance
      const standP = (progress - 0.80) / 0.20;
      this.operatorGroup.position.y = -0.35 * (1.0 - standP);
      this.operatorGroup.rotation.x = 0;
      this.spine.rotation.x = 0.35 * (1.0 - standP);
      this.rightThigh.rotation.x = -0.5 * (1.0 - standP);
      this.leftThigh.rotation.x = -0.5 * (1.0 - standP);
    }
  }

  // 2-Hit Martial Arts Kick Combo (Stationary K)
  animateKick() {
    const progress = 1.0 - (this.kickTimer / this.kickDuration);
    const t = Math.sin(progress * Math.PI);
    this.setFingersClenched(true);

    if (this.kickCombo === 0) {
      // HIT 1: FRONT SNAP PUSH KICK (Midsection strike)
      this.rightThigh.rotation.x = -1.85 * t;
      this.rightThigh.rotation.z = 0.08 * t;
      this.rightKnee.rotation.x = (progress < 0.35 ? 1.6 : 0.05) * t;
      this.rightAnkle.rotation.x = -0.45 * t;

      this.leftThigh.rotation.set(0.08, -0.05, -0.06);
      this.leftKnee.rotation.set(0.12, 0, 0);

      this.spine.rotation.x = -0.35 * t;
      this.rightShoulder.rotation.set(-0.45, 0.1, 0.45);
      this.rightElbow.rotation.set(-1.55, 0, 0);
      this.leftShoulder.rotation.set(-0.55, -0.1, -0.45);
      this.leftElbow.rotation.set(-1.65, 0, 0);
    } else {
      // HIT 2: ACTION HERO HIGH NECK ROUNDHOUSE KICK (Neck/Head Level Strike ~1.65m)
      // Professional action hero posture: athletic, upright torso with slight counterbalance lean,
      // hips drive horizontal whip, kicking leg strikes flat across neck level.

      this.operatorGroup.position.y = 0.0;
      this.operatorGroup.rotation.set(0, 0, 0);

      this.hips.rotation.set(0, -0.85 * t, 0);

      // Support left leg: athletic pivot on ball of foot
      this.leftThigh.rotation.set(0.05 * t, -0.75 * t, -0.05 * t);
      this.leftKnee.rotation.set(0.25 * t, 0, 0);
      this.leftAnkle.rotation.set(0.15 * t, -0.45 * t, 0);

      // Torso & head: athletic upright posture with slight back lean (NEVER 90 degrees sideways!)
      this.spine.rotation.set(-0.20 * t, 0.20 * t, -0.15 * t);
      this.chest.rotation.set(-0.10 * t, 0.15 * t, -0.10 * t);
      this.head.rotation.set(0.08 * t, -0.30 * t, 0);

      // Arms: tight high guard protecting face & chin
      this.leftShoulder.rotation.set(-0.95, 0.20, -0.35);
      this.leftElbow.rotation.set(-1.60, 0, 0);
      this.rightShoulder.rotation.set(-0.65 * t, -0.20, 0.45 * t);
      this.rightElbow.rotation.set(-1.20 * t, 0, 0);

      // Kicking right leg: whips horizontally across neck height (~1.65m)
      let kneeExtension = 0;
      if (progress < 0.28) {
        // Chamber: Knee lifts up towards chest
        const chamberP = progress / 0.28;
        this.rightThigh.rotation.set(-1.50 * chamberP, 0.15 * chamberP, 0.35 * chamberP);
        kneeExtension = 1.75 * (1.0 - Math.sin(chamberP * Math.PI * 0.5) * 0.2);
      } else if (progress < 0.65) {
        // High Neck Strike: Leg extends horizontally across neck height
        const snapP = Math.min(1.0, (progress - 0.28) / 0.18);
        this.rightThigh.rotation.set(-1.48 * t, 0.15 * t, 0.35 * t);
        kneeExtension = 1.40 * (1.0 - snapP) + 0.01 * snapP;
      } else {
        // Re-chamber & return
        const returnP = (progress - 0.65) / 0.35;
        this.rightThigh.rotation.set(-1.48 * (1.0 - returnP), 0.15 * (1.0 - returnP), 0.35 * (1.0 - returnP));
        kneeExtension = 1.20 * (1.0 - returnP);
      }

      this.rightKnee.rotation.set(kneeExtension, 0, 0);
      this.rightAnkle.rotation.set(-0.35 * t, 0, 0.15 * t); // Pointed martial arts instep
    }
  }

  // Cinematic Action Hero Flying Kick (WASD + K)
  animateDropkick() {
    const progress = 1.0 - (this.dropkickTimer / this.dropkickDuration);
    this.setFingersClenched(true);

    if (progress < 0.75) {
      // AIRBORNE PHASE (0.0 -> 0.75):
      const airT = progress / 0.75;

      if (airT < 0.32) {
        // [PHASE A: KINETIC COIL / CHAMBER]
        // Both knees pull up and tuck symmetrically to chest in mid-air (coiling explosive kinetic energy)
        const cT = Math.sin((airT / 0.32) * (Math.PI / 2));

        this.operatorGroup.rotation.set(0, 0, 0); // Strictly aligned with forward flight path!
        this.spine.rotation.set(-0.18 * cT, 0, 0);

        // BOTH legs tuck knees tightly to chest forward
        this.rightThigh.rotation.set(-1.65 * cT, 0, 0.04);
        this.rightKnee.rotation.set(2.20 * cT, 0, 0);
        this.rightAnkle.rotation.set(-0.20 * cT, 0, 0);

        this.leftThigh.rotation.set(-1.65 * cT, 0, -0.04);
        this.leftKnee.rotation.set(2.20 * cT, 0, 0);
        this.leftAnkle.rotation.set(-0.20 * cT, 0, 0);

        // Arms in tight protective aerial guard
        this.rightShoulder.rotation.set(-0.95 * cT, 0.15, 0.25 * cT);
        this.rightElbow.rotation.set(-1.75 * cT, 0, 0);
        this.leftShoulder.rotation.set(-0.95 * cT, -0.15, -0.25 * cT);
        this.leftElbow.rotation.set(-1.75 * cT, 0, 0);
        this.head.rotation.set(0.15 * cT, 0, 0);

      } else {
        // [PHASE B: EXPLOSIVE HEEL THRUST / EXTENSION]
        // Both legs explode 100% straight forward together, driving heels forward into target!
        const extP = Math.min(1.0, (airT - 0.32) / 0.20);

        this.operatorGroup.rotation.set(-0.18, 0, 0);
        this.spine.rotation.set(-0.15, 0, 0);

        this.rightThigh.rotation.set(-1.65, 0, 0.04);
        this.leftThigh.rotation.set(-1.65, 0, -0.04);
        this.rightKnee.rotation.set(2.20 * (1.0 - extP) + 0.01 * extP, 0, 0);
        this.leftKnee.rotation.set(2.20 * (1.0 - extP) + 0.01 * extP, 0, 0);
        this.rightAnkle.rotation.set(-0.35 * extP, 0, 0);
        this.leftAnkle.rotation.set(-0.35 * extP, 0, 0);

        this.rightShoulder.rotation.set(-1.25, 0.1, 0.35);
        this.leftShoulder.rotation.set(-1.25, -0.1, -0.35);
        this.rightElbow.rotation.set(-0.45, 0, 0);
        this.leftElbow.rotation.set(-0.45, 0, 0);
        this.head.rotation.set(0.18, 0, 0);
      }

    } else {
      // [PHASE C: TACTICAL LANDING & SHOCK ABSORPTION]
      const landP = (progress - 0.75) / 0.25;
      this.operatorGroup.rotation.set(0, 0, 0);
      this.spine.rotation.set(0, 0, 0);
      this.head.rotation.set(0, 0, 0);

      // Knees bend to absorb landing impact
      const absorb = Math.sin(landP * Math.PI);
      this.rightThigh.rotation.set(-0.55 * absorb, 0, 0);
      this.leftThigh.rotation.set(-0.55 * absorb, 0, 0);
      this.rightKnee.rotation.set(1.05 * absorb, 0, 0);
      this.leftKnee.rotation.set(1.05 * absorb, 0, 0);
    }
  }

  // Prince of Persia Side Wall Run (WASD + Space near wall)
  animateWallRun() {
    // 1. Determine wall side strictly relative to character's local coordinate system
    let isLeftWall = this.wallRunSide === 'LEFT';
    if (this.wallNormal) {
      // Vector pointing towards the wall:
      const toWallLocal = this.wallNormal.clone().negate().applyQuaternion(this.mesh.quaternion.clone().invert());
      isLeftWall = toWallLocal.x < 0;
      this.wallRunSide = isLeftWall ? 'LEFT' : 'RIGHT';
    }

    // 2. Athletic Prince of Persia Wall Run Posture:
    // Body tilts into the wall (22° lean) with slight forward athletic pitch
    const tiltZ = isLeftWall ? -0.38 : 0.38;
    this.operatorGroup.rotation.z = tiltZ;
    this.operatorGroup.rotation.x = 0.12;
    this.spine.rotation.set(0.06, isLeftWall ? -0.12 : 0.12, 0);

    // 3. Stride cadence along the vertical wall face
    const runCycle = Math.sin(this.wallRunTimer * 16);

    if (isLeftWall) {
      // Wall is on player's LEFT:
      // BOTH legs are angled sideways to attach and plant on the vertical wall face!
      // Left leg (wall-side): steps forward/back along the wall face
      this.leftThigh.rotation.set(runCycle * 0.75, 0.05, -0.35);
      this.leftKnee.rotation.set(Math.max(0.20, runCycle * 0.90 + 0.35), 0, 0);
      this.leftAnkle.rotation.set(0.10, 0, -0.36);

      // Right leg (outside leg): drives forward and plants firmly on the wall face too!
      this.rightThigh.rotation.set(-runCycle * 0.75, 0.05, -0.42);
      this.rightKnee.rotation.set(Math.max(0.20, -runCycle * 0.90 + 0.35), 0, 0);
      this.rightAnkle.rotation.set(0.10, 0, -0.40);

      // Left arm (wall-side): reaches towards and skims along the wall for parkour stabilization
      this.leftShoulder.rotation.set(-0.75, -0.22, -0.38);
      this.leftElbow.rotation.set(-0.35, 0, 0);
      this.leftWrist.rotation.set(0, 0, -0.20);

      // Right arm (outside): pumps dynamically with running cadence
      this.rightShoulder.rotation.set(runCycle * 0.60 - 0.25, 0, 0.28);
      this.rightElbow.rotation.set(-0.85, 0, 0);

    } else {
      // Wall is on player's RIGHT:
      // BOTH legs are angled sideways to attach and plant on the vertical wall face!
      // Right leg (wall-side): steps forward/back along the wall face
      this.rightThigh.rotation.set(runCycle * 0.75, -0.05, 0.35);
      this.rightKnee.rotation.set(Math.max(0.20, runCycle * 0.90 + 0.35), 0, 0);
      this.rightAnkle.rotation.set(0.10, 0, 0.36);

      // Left leg (outside leg): drives forward and plants firmly on the wall face too!
      this.leftThigh.rotation.set(-runCycle * 0.75, -0.05, 0.42);
      this.leftKnee.rotation.set(Math.max(0.20, -runCycle * 0.90 + 0.35), 0, 0);
      this.leftAnkle.rotation.set(0.10, 0, 0.40);

      // Right arm (wall-side): reaches towards and skims along wall
      this.rightShoulder.rotation.set(-0.75, 0.22, 0.38);
      this.rightElbow.rotation.set(-0.35, 0, 0);
      this.rightWrist.rotation.set(0, 0, 0.20);

      // Left arm (outside): pumps dynamically
      this.leftShoulder.rotation.set(runCycle * 0.60 - 0.25, 0, -0.28);
      this.leftElbow.rotation.set(-0.85, 0, 0);
    }
  }

  // Prince of Persia Front Wall Run & Full 360° Backflip
  animateWallBackflip() {
    const progress = 1.0 - (this.wallFlipTimer / this.wallFlipDuration);

    if (progress < 0.36) {
      // Step vertically up the wall face (2 strides up)
      const stepCycle = Math.sin((progress / 0.36) * Math.PI * 2);
      this.operatorGroup.rotation.x = -0.32;
      this.rightThigh.rotation.x = -stepCycle * 1.35;
      this.leftThigh.rotation.x = stepCycle * 1.35;
      this.rightKnee.rotation.x = 0.85;
      this.leftKnee.rotation.x = 0.85;
    } else if (progress < 0.78) {
      // Full 360° Aerial Backflip in mid-air
      const flipProgress = (progress - 0.36) / 0.42;
      this.operatorGroup.rotation.x = -flipProgress * Math.PI * 2;

      this.rightThigh.rotation.x = -1.45;
      this.leftThigh.rotation.x = -1.45;
      this.rightKnee.rotation.x = 1.65;
      this.leftKnee.rotation.x = 1.65;
      this.rightShoulder.rotation.set(-0.5, 0, 0.4);
      this.leftShoulder.rotation.set(-0.5, 0, -0.4);
    } else {
      // Landing squarely on feet
      this.operatorGroup.rotation.x = 0;
      this.rightThigh.rotation.set(0, 0, 0);
      this.leftThigh.rotation.set(0, 0, 0);
    }
  }

  updateVisibilityForCameraMode() {
    const isFirstPerson = this.cameraMode === 'FIRST_PERSON';
    if (isFirstPerson) {
      if (this.operatorGroup) this.operatorGroup.visible = false;
      if (this.fpRig) this.fpRig.visible = true;
    } else {
      if (this.operatorGroup) this.operatorGroup.visible = true;
      if (this.fpRig) this.fpRig.visible = false;
    }
  }

  updateHUD() {
    const hpFill = document.getElementById('hp-fill');
    const hpText = document.getElementById('hp-text');
    if (hpFill) hpFill.style.width = `${(this.hp / this.maxHp) * 100}%`;
    if (hpText) hpText.textContent = `${Math.ceil(this.hp)} / ${this.maxHp}`;

    const staminaFill = document.getElementById('stamina-fill');
    const staminaText = document.getElementById('stamina-text');
    if (staminaFill) staminaFill.style.width = `${(this.stamina / this.maxStamina) * 100}%`;
    if (staminaText) staminaText.textContent = `${Math.ceil(this.stamina)}%`;

    const ammoClipEl = document.getElementById('ammo-clip');
    const ammoResEl = document.getElementById('ammo-reserve');
    if (ammoClipEl && !this.isReloading) ammoClipEl.textContent = this.ammoClip;
    if (ammoResEl) ammoResEl.textContent = this.ammoReserve;

    const badge = document.getElementById('movement-state-badge');
    if (badge) {
      badge.textContent = this.moveState;
      badge.className = 'state-badge';
      if (this.isWallBackflipping || this.isWallRunning) badge.classList.add('parkour');
      else if (this.isShootdodging) badge.classList.add('shootdodge');
      else if (this.isRolling) badge.classList.add('rolling');
      else if (this.isDropkicking || this.isKicking) badge.classList.add('combat');
      else if (this.isSprinting) badge.classList.add('sprinting');
      else if (!this.isGrounded) badge.classList.add('airborne');
    }

    const adsInd = document.getElementById('ads-indicator');
    if (adsInd) {
      adsInd.textContent = this.isAiming ? 'OPTIC ADS' : 'HIP-FIRE';
      adsInd.classList.toggle('active', this.isAiming);
    }
  }
}
