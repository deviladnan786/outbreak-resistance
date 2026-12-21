/**
 * 3D Quarantine City Environment (Three.js)
 * Implements street grid, asphalt textures, lighting, fog, concrete jersey barriers, sandbags, and collision bounds.
 */
class CityEnvironment {
  constructor(scene, maxAnisotropy) {
    this.scene = scene;
    this._maxAniso = Math.max(4, Math.min(16, maxAnisotropy || 8)); // v3.78
    this.obstacles = []; // Array of collision boxes: { x, z, width, depth, height, mesh }
    this.explosiveDrums = []; // v3.88 laal blast drum (goli lagte phat-te hain)
    this._blastEffects = []; // v3.88 chal rahe blast effect (aag/dhuaan/chingari)
    this._groundPlates = []; // v3.79 uthi plates/malba: pair upar follow karein, andar na ghusein
    this.lights = [];
    this.initLighting();
    this.initGround();
    this.initBarricades();
    this.initDecorations();
    this.initAtmosphereParticles();
    this.collectShootables();
    // v3.55: sky AFTER collectShootables so dome/clouds/moon/bolt are
    // never bullet targets.
    this.initSky();
    // v3.68: ruined city outside the boundary (after collectShootables,
    // so buildings are never bullet targets / collision).
    this.initOutsideCity();
  }

  // Meshes bullets can hit (walls, barriers, crates, lamps, ground).
  // Collected right after the environment is built — the player and zombies
  // are added later, so they are never in this list.
  collectShootables() {
    this.shootables = [];
    this.scene.traverse((o) => {
      if (o.isMesh && !o.isPoints && !o.userData.noShoot) {
        this.shootables.push(o);
      }
    });
  }

  initLighting() {
    // Night ambient fill — brightened so zombies show their TRUE texture
    // colours (the emissive lift was washing them whitish, so it was
    // removed; visibility now comes from the light, not a self-glow).
    const ambientLight = new THREE.AmbientLight(0x2a3648, 1.2);
    this.ambientLight = ambientLight;
    this.scene.add(ambientLight);

    // v3.55: sky-bounce fill so ground light matches the night sky
    // (blue from above, near-black ground bounce).
    this.hemiLight = new THREE.HemisphereLight(0x2c4066, 0x0b0e14, 0.55);
    this.scene.add(this.hemiLight);

    // Directional moonlight with soft shadows
    const moonLight = new THREE.DirectionalLight(0x5588cc, 1.2);
    // v3.23: keep a handle so the Quality setting can toggle the
    // moonlight shadows (Low = off) and change the shadow map size.
    this.moonLight = moonLight;
    moonLight.position.set(25, 40, 20);
    moonLight.castShadow = true;
    // PERFORMANCE: shadow map was 2048 (4M pixels, re-rendered every frame).
    // 1024 is plenty for a 64m arena and 4x cheaper — a big FPS win.
    moonLight.shadow.mapSize.width = 1024;
    moonLight.shadow.mapSize.height = 1024;
    moonLight.shadow.camera.near = 0.5;
    moonLight.shadow.camera.far = 110;
    const d = 37; // v3.78 gate (32m) shadow frustum ke bahar tha -> kinare flicker
    moonLight.shadow.camera.left = -d;
    moonLight.shadow.camera.right = d;
    moonLight.shadow.camera.top = d;
    moonLight.shadow.camera.bottom = -d;
    moonLight.shadow.bias = -0.0002;
    moonLight.shadow.normalBias = 0.06; // v3.78 shadow acne flicker fix
    this.scene.add(moonLight);

    // Street Lamps with warm sodium amber glows
    this.createStreetLamp(-14, 0, -10, 0xdfe9ff);
    this.createStreetLamp(14, 0, -10, 0xdfe9ff);
    this.createStreetLamp(-14, 0, 14, 0xdfe9ff, true); // v3.74 ek lamp blink
    this.createStreetLamp(14, 0, 14, 0xdfe9ff);

    // Emergency Flashing Red/Cyan beacon
    this.emergencyLight = new THREE.PointLight(0xff0044, 1.8, 18);
    this.emergencyLight.position.set(0, 3.5, 0);
    this.scene.add(this.emergencyLight);
  }

  createStreetLamp(x, y, z, color, blink = false) {
    const group = new THREE.Group();
    group.position.set(x, y, z);

    // Metal Pole
    const poleGeo = new THREE.CylinderGeometry(0.12, 0.16, 5.5, 8);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x1c2128, roughness: 0.6, metalness: 0.8 });
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.y = 2.75;
    pole.castShadow = true;
    group.add(pole);

    // Lamp Arm & Housing
    const armGeo = new THREE.BoxGeometry(1.2, 0.15, 0.25);
    const arm = new THREE.Mesh(armGeo, poleMat);
    arm.position.set(x > 0 ? -0.5 : 0.5, 5.4, 0);
    group.add(arm);

    // Glowing Bulb
    const bulbGeo = new THREE.SphereGeometry(0.2, 8, 8);
    const bulbMat = new THREE.MeshBasicMaterial({ color: color });
    const bulb = new THREE.Mesh(bulbGeo, bulbMat);
    bulb.position.set(x > 0 ? -1.0 : 1.0, 5.25, 0);
    group.add(bulb);

    // Real-time Point Light — NO shadow. A shadow-casting point light renders
    // the whole scene 6 times (cube map) every frame; 4 lamps = 24 extra
    // scene renders, which is why the game ran at 10-13 FPS. The moonlight
    // directional still casts the main shadows; the lamps just light.
    const pointLight = new THREE.PointLight(color, 2.2, 22);
    pointLight.position.copy(bulb.position);
    pointLight.castShadow = false;
    pointLight.shadow.bias = -0.002;
    group.add(pointLight);

    this.scene.add(group);
    (this._insideLamps = this._insideLamps || []).push({ light: pointLight, bulbMat, blink, phase: Math.random() * 10 });

    // Add pole to obstacles (cylinder radius 0.16m -> collision box 0.35m)
    this.obstacles.push({
      x: x,
      z: z,
      width: 0.35,
      depth: 0.35,
      height: 6.0,
      rotY: 0,
      isVaultable: false
    });
  }

  initGround() {
    // v3.75 — Zakariya: ground par line-line markings weird lag rahi thi.
    // Ab koi road line / zebra / hazard stripe nahi: toota hua concrete
    // floor hai — bade daag, asal daraarein (gehri kaali core + kinare par
    // tooti halki parat), jale nishan, aur geometry me upar-neeche uthi
    // hui tooti slab plates taaki floor chapta na lage.
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d');
    let seed = 987654;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const rr = (a, b) => a + rnd() * (b - a);

    // dark broken-concrete base with large tonal patches (no lines)
    ctx.fillStyle = '#11151a';
    ctx.fillRect(0, 0, 1024, 1024);
    for (let i = 0; i < 130; i++) {
      const x = rnd() * 1024, y = rnd() * 1024, r = rr(50, 230);
      const tones = ['rgba(28,34,42,A)', 'rgba(16,20,26,A)', 'rgba(34,36,38,A)',
        'rgba(22,24,28,A)', 'rgba(38,36,32,A)'];
      const col = tones[Math.floor(rnd() * tones.length)];
      for (const ox of [0, -1024, 1024]) for (const oy of [0, -1024, 1024]) {
        const gr = ctx.createRadialGradient(x + ox, y + oy, 2, x + ox, y + oy, r);
        gr.addColorStop(0, col.replace('A', rr(0.25, 0.6).toFixed(2)));
        gr.addColorStop(1, col.replace('A', '0'));
        ctx.fillStyle = gr;
        ctx.beginPath(); ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2); ctx.fill();
      }
    }
    // aggregate grain (bareek, line nahi)
    for (let i = 0; i < 26000; i++) {
      const v = Math.floor(rr(18, 62));
      ctx.fillStyle = `rgba(${v},${v + 3},${v + 7},${rr(0.25, 0.7).toFixed(2)})`;
      ctx.fillRect(rnd() * 1024, rnd() * 1024, rr(1, 2.6), rr(1, 2.6));
    }
    // oil / scorch stains
    for (let i = 0; i < 52; i++) {
      const x = rnd() * 1024, y = rnd() * 1024, r = rr(26, 130);
      const gr = ctx.createRadialGradient(x, y, 2, x, y, r);
      gr.addColorStop(0, `rgba(4,4,6,${rr(0.4, 0.85).toFixed(2)})`);
      gr.addColorStop(1, 'rgba(4,4,6,0)');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    // Proper cracks: jagged branching paths, pehle halki tooti kinari
    // (chipped edge), phir gehri kaali core — crack asal daraar lage,
    // pencil line nahi.
    const drawCrack = (x, y, angle, len, width, depth) => {
      const pts = [[x, y]];
      let cx = x, cy = y, a = angle;
      const steps = Math.max(4, Math.floor(len / 26));
      for (let i = 0; i < steps; i++) {
        a += rr(-0.55, 0.55);
        cx += Math.cos(a) * rr(16, 34);
        cy += Math.sin(a) * rr(16, 34);
        pts.push([cx, cy]);
        if (depth < 2 && rnd() < 0.30) {
          drawCrack(cx, cy, a + (rnd() > 0.5 ? 1 : -1) * rr(0.6, 1.2), len * 0.42, width * 0.55, depth + 1);
        }
      }
      const stroke = (style, w, ox, oy) => {
        ctx.strokeStyle = style; ctx.lineWidth = w;
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.beginPath();
        pts.forEach(([px, py], i) => i === 0 ? ctx.moveTo(px + ox, py + oy) : ctx.lineTo(px + ox, py + oy));
        ctx.stroke();
      };
      stroke('rgba(82,86,90,0.20)', width + 1.6, 1.1, 1.1); // tooti halki kinari
      stroke('rgba(40,42,46,0.5)', width + 0.7, 0.5, 0.5);
      stroke('rgba(3,3,5,0.95)', width, 0, 0); // gehri core
      // chhote tukde crack ke saath-saath
      for (const [px, py] of pts) {
        if (rnd() < 0.6) {
          const v = Math.floor(rr(46, 86));
          ctx.fillStyle = `rgba(${v},${v},${v + 4},0.8)`;
          ctx.fillRect(px + rr(-9, 9), py + rr(-9, 9), rr(2, 6), rr(2, 5));
        }
      }
    };
    for (let i = 0; i < 10; i++) {
      drawCrack(rnd() * 1024, rnd() * 1024, rnd() * Math.PI * 2, rr(170, 420), rr(1.8, 3.6), 0);
    }
    // potholes: kaala gaddha + toota kinara
    for (let i = 0; i < 7; i++) {
      const x = rnd() * 1024, y = rnd() * 1024, r = rr(16, 40);
      ctx.fillStyle = 'rgba(52,54,58,0.4)';
      ctx.beginPath();
      for (let k = 0; k <= 9; k++) {
        const a = (k / 9) * Math.PI * 2, rad = r * rr(0.8, 1.25);
        const px = x + Math.cos(a) * rad, py = y + Math.sin(a) * rad * 0.78;
        k === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      }
      ctx.fill();
      ctx.fillStyle = 'rgba(5,5,7,0.96)';
      ctx.beginPath(); ctx.ellipse(x, y, r * 0.78, r * 0.6, 0, 0, Math.PI * 2); ctx.fill();
    }
    // scattered debris flecks
    for (let i = 0; i < 900; i++) {
      const v = Math.floor(rr(28, 64));
      ctx.fillStyle = `rgba(${v},${v},${v + 6},${rr(0.2, 0.5).toFixed(2)})`;
      ctx.fillRect(rnd() * 1024, rnd() * 1024, rr(2, 7), rr(2, 5));
    }

    const groundTexture = new THREE.CanvasTexture(canvas);
    groundTexture.wrapS = THREE.RepeatWrapping;
    groundTexture.wrapT = THREE.RepeatWrapping;
    groundTexture.repeat.set(3.5, 3.5);
    groundTexture.anisotropy = this._maxAniso;

    const groundGeo = new THREE.PlaneGeometry(80, 80);
    const groundMat = new THREE.MeshStandardMaterial({
      map: groundTexture,
      bumpMap: groundTexture,
      bumpScale: 0.08, // v3.78 zyada bump camera move par shimmer karta tha
      roughness: 0.96,
      metalness: 0.0
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // Upar-neeche toota floor: uthi/jhuki hui tooti slab plates (geometry,
    // sirf texture nahi). Halki unchai taaki pair na phanse, collision nahi.
    const slabTex = groundTexture.clone();
    slabTex.repeat.set(0.6, 0.6);
    slabTex.needsUpdate = true;
    const slabMat = new THREE.MeshStandardMaterial({
      color: 0x20262f, bumpMap: slabTex, bumpScale: 0.06, roughness: 0.97
    });
    const slabGeo = new THREE.CylinderGeometry(1, 1.06, 0.06, 7);
    const slabs = new THREE.InstancedMesh(slabGeo, slabMat, 80);
    const dummy = new THREE.Object3D();
    let placed = 0, guard = 0;
    while (placed < 80 && guard++ < 4000) {
      const x = (rnd() - 0.5) * 60, z = (rnd() - 0.5) * 60;
      if (Math.hypot(x, z) < 4.5) continue; // spawn saaf
      const sc = rr(0.45, 1.35);
      dummy.position.set(x, rr(0.035, 0.07), z); // v3.78
      dummy.rotation.set(rr(-0.045, 0.045), rnd() * Math.PI, rr(-0.045, 0.045));
      dummy.scale.set(sc, rr(0.7, 1.5), sc * rr(0.65, 1.05));
      dummy.updateMatrix();
      slabs.setMatrixAt(placed++, dummy.matrix);
      // v3.79 plate ki asal top surface yaad rakho: player/zombie ke
      // pair is par step-up karenge, plate ke andar nahi ghusenge.
      this._groundPlates.push({
        kind: 'slab', x, z, reach: sc * 1.3 + 0.25, topLocal: 0.03,
        matrix: dummy.matrix.clone(),
        inverse: new THREE.Matrix4().getInverse(dummy.matrix)
      });
    }
    slabs.count = placed;
    slabs.receiveShadow = true;
    slabs.castShadow = false;
    slabs.userData.noShoot = true;
    this.scene.add(slabs);
    this._floorSlabs = slabs;
  }

  initBarricades() {
    // Concrete Jersey Barriers (Low vaultable barricades: height 1.1m)
    const barrierMat = new THREE.MeshStandardMaterial({ color: 0x485563, roughness: 0.85 });

    const createJerseyBarrier = (x, z, rotY = 0) => {
      const width = 3.2;
      const height = 1.1;
      const depth = 0.8;

      const group = new THREE.Group();
      group.position.set(x, height / 2, z);
      group.rotation.y = rotY;

      const geo = new THREE.BoxGeometry(width, height, depth);
      const mesh = new THREE.Mesh(geo, barrierMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);

      // Warning stripes on barrier
      const stripeMat = new THREE.MeshBasicMaterial({ color: 0xffb703 });
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(width * 0.9, 0.15, depth + 0.02), stripeMat);
      stripe.position.y = 0.15;
      group.add(stripe);

      this.scene.add(group);

      // Add to obstacle registry with exact local dimensions and rotation (OBB)
      this.obstacles.push({
        x: x,
        z: z,
        width: width,
        depth: depth,
        height: height,
        rotY: rotY,
        isVaultable: true // Player can jump over this!
      });
    };

    // Strategic tactical layout
    createJerseyBarrier(-6, -4, 0);
    createJerseyBarrier(6, -4, 0);
    createJerseyBarrier(-5.2, 7.5, Math.PI / 4);
    createJerseyBarrier(5.2, 7.5, -Math.PI / 4);
    createJerseyBarrier(0, -12, Math.PI / 2);

    // Sandbag Fortifications (Low height: 0.8m)
    const createSandbagWall = (x, z, rotY = 0) => {
      const sandbagMat = new THREE.MeshStandardMaterial({ color: 0x7a6b52, roughness: 0.95 });
      const width = 2.4;
      const height = 0.8;
      const depth = 0.9;

      const group = new THREE.Group();
      group.position.set(x, height / 2, z);
      group.rotation.y = rotY;

      for (let row = 0; row < 3; row++) {
        for (let col = -1; col <= 1; col++) {
          const bagGeo = new THREE.CylinderGeometry(0.22, 0.24, 0.75, 8);
          const bag = new THREE.Mesh(bagGeo, sandbagMat);
          bag.rotation.z = Math.PI / 2;
          bag.position.set(col * 0.75, (row - 1) * 0.25, 0);
          bag.castShadow = true;
          bag.receiveShadow = true;
          group.add(bag);
        }
      }

      this.scene.add(group);

      this.obstacles.push({
        x: x,
        z: z,
        width: width,
        depth: depth,
        height: height,
        rotY: rotY,
        isVaultable: true
      });
    };

    createSandbagWall(-4, 4, -Math.PI / 6);
    createSandbagWall(4, 4, Math.PI / 6);

    // Military Supply Crates (High obstacle: 1.5m, non-vaultable without high jump)
    const createCrate = (x, z) => {
      const crateMat = new THREE.MeshStandardMaterial({ color: 0x2e3d30, roughness: 0.7 });
      const geo = new THREE.BoxGeometry(1.4, 1.4, 1.4);
      const mesh = new THREE.Mesh(geo, crateMat);
      mesh.position.set(x, 0.7, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);

      this.obstacles.push({
        x: x,
        z: z,
        width: 1.4,
        depth: 1.4,
        height: 1.4,
        isVaultable: false
      });
    };

    createCrate(-10, -8);
    createCrate(-11.5, -8);
    createCrate(11, -7);

    // High Tactical Quarantine Blast Walls (Height 4.5m - Perfect for Wall Runs & Wall Flips)
    const createBlastWall = (x, z, length, rotY = 0) => {
      const wallH = 4.5;
      const wallD = 0.8;
      const group = new THREE.Group();
      group.position.set(x, wallH / 2, z);
      group.rotation.y = rotY;

      // Reinforced blast concrete
      const wallMesh = new THREE.Mesh(
        new THREE.BoxGeometry(wallD, wallH, length),
        new THREE.MeshStandardMaterial({ color: 0x1f2732, roughness: 0.85, metalness: 0.3 })
      );
      wallMesh.castShadow = true;
      wallMesh.receiveShadow = true;
      group.add(wallMesh);

      // Warning hazard stripes along middle
      const hazardMesh = new THREE.Mesh(
        new THREE.BoxGeometry(wallD + 0.02, 0.35, length * 0.95),
        new THREE.MeshBasicMaterial({ color: 0xffaa00 })
      );
      hazardMesh.position.y = 0.2;
      group.add(hazardMesh);

      // Glowing Cyan Run-Guide Rail
      const railMesh = new THREE.Mesh(
        new THREE.BoxGeometry(wallD + 0.04, 0.10, length * 0.95),
        new THREE.MeshBasicMaterial({ color: 0x00f0ff })
      );
      railMesh.position.y = 1.0;
      group.add(railMesh);

      this.scene.add(group);

      // Add blast wall to registry with exact local dimensions and rotation (OBB)
      this.obstacles.push({
        x: x,
        z: z,
        width: wallD,
        depth: length,
        height: wallH,
        rotY: rotY,
        isVaultable: false,
        isHighWall: true
      });
    };

    // Place high blast walls on runway flanks (easily accessible for testing)
    createBlastWall(-8.5, 0, 16, 0); // West Blast Wall
    createBlastWall(8.5, 0, 16, 0);  // East Blast Wall
  }

  initDecorations() {
    // v3.74 — TOOTE HUE GATES + ANDAR APOCALYPSE DRESSING.
    // Boundary wall me har taraf ek toota hua gate: zombie bahar andheri
    // gali se CHAL KE andar aata hai, pop-in nahi. Player gate se bahar
    // nahi ja sakta — gap par invisible player-only wall.
    // Sab procedural, koi nayi download nahi.
    // v3.76 — Zakariya: gap bahut bade the, darwaza lagte the. Ab gap
    // chhota patla (2.1m) hai, zombie tooti deewaar se nikalta lagta hai;
    // peeche andheri gufa hai (koi roshni nahi), aur gap ke saamne malba
    // + tedhi tooti salaiyaan hain taaki player ko lage rasta band hai.
    // Boss ka bada gap abhi NAHI — wo entry scene me deewaar todega.
    // v3.75 boundary wall — Zakariya: har inch line-line texture weird thi
    // (panel seams + horizontal line + red band). Ab natural concrete:
    // bade naram daag, bareek grain, paani ke nishan, kuch daraarein,
    // neeche grime — koi seam/line/band nahi.
    const makeWallTex = (seedStart, tint) => {
      let seed = seedStart;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
      const rr = (a, b) => a + rnd() * (b - a);
      const wc = document.createElement('canvas'); wc.width = 512; wc.height = 256;
      const g = wc.getContext('2d');
      const base = g.createLinearGradient(0, 0, 0, 256);
      base.addColorStop(0, tint[0]); base.addColorStop(0.55, tint[1]); base.addColorStop(1, tint[2]);
      g.fillStyle = base; g.fillRect(0, 0, 512, 256);
      // bade naram tonal daag (wrap-safe: x par dohra kar)
      for (let i = 0; i < 90; i++) {
        const x = rnd() * 512, y = rnd() * 256, r = rr(30, 150);
        const tones = ['rgba(66,76,88,A)', 'rgba(44,52,62,A)', 'rgba(78,80,82,A)',
          'rgba(54,56,58,A)', 'rgba(88,82,72,A)'];
        const col = tones[Math.floor(rnd() * tones.length)];
        for (const ox of [0, -512, 512]) {
          const gr = g.createRadialGradient(x + ox, y, 2, x + ox, y, r);
          gr.addColorStop(0, col.replace('A', rr(0.2, 0.5).toFixed(2)));
          gr.addColorStop(1, col.replace('A', '0'));
          g.fillStyle = gr;
          g.beginPath(); g.arc(x + ox, y, r, 0, Math.PI * 2); g.fill();
        }
      }
      // bareek concrete grain
      for (let i = 0; i < 15000; i++) {
        const v = Math.floor(rr(38, 96));
        g.fillStyle = `rgba(${v},${v + 4},${v + 9},${rr(0.2, 0.55).toFixed(2)})`;
        g.fillRect(rnd() * 512, rnd() * 256, rr(1, 2.2), rr(1, 2.2));
      }
      // chhote gaddhe / air holes
      for (let i = 0; i < 110; i++) {
        g.fillStyle = `rgba(16,19,24,${rr(0.18, 0.42).toFixed(2)})`;
        g.beginPath(); g.arc(rnd() * 512, rnd() * 256, rr(0.8, 2.6), 0, Math.PI * 2); g.fill();
      }
      // paani / grime ke behte nishan (naram, line nahi)
      for (let i = 0; i < 34; i++) {
        const x = rnd() * 512, wdt = rr(10, 46), len = rr(60, 256);
        const gr = g.createLinearGradient(0, 0, 0, len);
        gr.addColorStop(0, `rgba(10,13,17,${rr(0.14, 0.32).toFixed(2)})`);
        gr.addColorStop(1, 'rgba(10,13,17,0)');
        g.fillStyle = gr;
        for (const ox of [0, -512, 512]) g.fillRect(x + ox, 0, wdt, len);
      }
      // kuch asal daraarein (jagged, branching)
      const crack = (x, y, a, len, wdt, depth) => {
        let cx = x, cy = y;
        g.strokeStyle = 'rgba(8,10,13,0.42)'; g.lineWidth = wdt; g.lineJoin = 'round';
        g.beginPath(); g.moveTo(cx, cy);
        const steps = Math.max(3, Math.floor(len / 22));
        for (let i = 0; i < steps; i++) {
          a += rr(-0.5, 0.5);
          cx += Math.cos(a) * rr(12, 26); cy += Math.sin(a) * rr(12, 26);
          g.lineTo(cx, cy);
          if (depth < 1 && rnd() < 0.25) crack(cx, cy, a + rr(0.6, 1.1), len * 0.4, wdt * 0.6, depth + 1);
        }
        g.stroke();
      };
      for (let i = 0; i < 4; i++) crack(rnd() * 512, rnd() * 90, Math.PI / 2 + rr(-0.5, 0.5), rr(80, 190), rr(0.9, 1.7), 0);
      // toote hue patches jahan plaster ukhda hai
      for (let i = 0; i < 16; i++) {
        const x = rnd() * 512, y = rnd() * 256, r = rr(12, 44);
        g.fillStyle = `rgba(88,84,78,${rr(0.10, 0.24).toFixed(2)})`;
        g.beginPath();
        for (let k = 0; k <= 8; k++) {
          const a = (k / 8) * Math.PI * 2, rad = r * rr(0.55, 1.15);
          const px = x + Math.cos(a) * rad, py = y + Math.sin(a) * rad * 0.75;
          k === 0 ? g.moveTo(px, py) : g.lineTo(px, py);
        }
        g.fill();
      }
      // neeche grime / upar halki weathering (gradient, band nahi)
      const bot = g.createLinearGradient(0, 256 * 0.62, 0, 256);
      bot.addColorStop(0, 'rgba(8,10,12,0)'); bot.addColorStop(1, 'rgba(8,10,12,0.72)');
      g.fillStyle = bot; g.fillRect(0, 256 * 0.62, 512, 256 * 0.38);
      const top = g.createLinearGradient(0, 0, 0, 256 * 0.2);
      top.addColorStop(0, 'rgba(10,12,15,0.5)'); top.addColorStop(1, 'rgba(10,12,15,0)');
      g.fillStyle = top; g.fillRect(0, 0, 512, 256 * 0.2);
      const tex = new THREE.CanvasTexture(wc);
      tex.wrapS = THREE.RepeatWrapping;
      tex.repeat.set(3, 1);
      tex.anisotropy = this._maxAniso;
      return tex;
    };
    // teen halke alag variants taaki chaaron deewarein ek jaisi na lagein
    const wallMats = [
      makeWallTex(424243, ['#4a5563', '#414c59', '#333c47']),
      makeWallTex(777001, ['#4d545e', '#454e58', '#363e48']),
      makeWallTex(135791, ['#47525e', '#3f4a56', '#323b45'])
    ].map((tex) => new THREE.MeshStandardMaterial({
      map: tex, bumpMap: tex, bumpScale: 0.025, // v3.79 camera-move texture shimmer aur kam roughness: 0.96, metalness: 0.02
    }));
    let wallMatIdx = 0;
    const wallMat = wallMats[0];
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x11161e, roughness: 0.95 });
    const rubbleMat = new THREE.MeshStandardMaterial({ color: 0x1d242e, roughness: 0.97 });
    // v3.77 toote kinare/malba: plain flat grey nahi, asal concrete texture.
    // (Zakariya v3.76: gap ke agal-bagal texture nahi dikh raha tha.)
    const brokenTex = makeWallTex(99173, ['#525e6b', '#47525f', '#39434f']);
    brokenTex.repeat.set(0.4, 1);
    const plainConcreteMat = new THREE.MeshStandardMaterial({
      map: brokenTex, bumpMap: brokenTex, bumpScale: 0.035, // v3.79 kinare stable
      color: 0xc9d2dc, roughness: 0.97, metalness: 0.02
    });
    const wallThickness = 1.5;
    const wallHeight = 5.0;
    const boundary = 32;
    const gapHalf = 1.05; // v3.76 patla gap (2.1m) — zombie nikalta lage
    // gufa ka kaala rang: MeshBasic (unlit) taaki andar roshni bilkul na dikhe
    const caveMat = new THREE.MeshBasicMaterial({ color: 0x020304 });
    const caveMat2 = new THREE.MeshBasicMaterial({ color: 0x05070a });
    this.gates = [];
    // gate: gap centre (gx,gz), inward direction (ix,iz)
    const gateDefs = [
      { gx: -14, gz: -boundary, ix: 0, iz: 1 },   // north
      { gx: 14, gz: boundary, ix: 0, iz: -1 },    // south
      { gx: -boundary, gz: 14, ix: 1, iz: 0 },    // west
      { gx: boundary, gz: -14, ix: -1, iz: 0 }    // east
    ];
    const addBox = (mat, w, h, d, x, y, z, rotY = 0, rotZ = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z); m.rotation.y = rotY; m.rotation.z = rotZ;
      m.castShadow = true; m.receiveShadow = true;
      this.scene.add(m); return m;
    };
    for (const g of gateDefs) {
      const horiz = g.iz !== 0; // wall runs along X (north/south)
      // v3.81 STEP 3 boss entry: is gate ke toodne wale hisse (daant,
      // lintel, salaiyaan, saamne ka malba) + deewaar ke dono tukde —
      // boss pehli baar aaye to ye sab tod ke bada gap banata hai.
      const breakables = [];
      const wallSegs = [];
      const caveParts = [];
      const c = horiz ? g.gx : g.gz; // gap centre along wall axis
      const fixed = horiz ? g.gz : g.gx;
      // wall segments either side of the breach
      for (const [a, b] of [[-boundary - 0.75, c - gapHalf], [c + gapHalf, boundary + 0.75]]) {
        const len = b - a, mid = (a + b) / 2;
        const segMat = wallMats[wallMatIdx++ % wallMats.length];
        // v3.77: gap ki taraf wala kinara (end cap) aur upar wala hissa
        // broken concrete texture se — pehle poori deewaar wala texture
        // 1.5m kinare par sikud ke grey/sky jaisa lagta tha. Neeche 0.06
        // dhansa diya taaki zameen ke saath kinara flicker na kare.
        const segMats = horiz
          ? [plainConcreteMat, plainConcreteMat, plainConcreteMat, plainConcreteMat, segMat, segMat]
          : [segMat, segMat, plainConcreteMat, plainConcreteMat, plainConcreteMat, plainConcreteMat];
        const segMesh = horiz
          ? addBox(segMats, len, wallHeight + 0.12, wallThickness, mid, wallHeight / 2 - 0.06, fixed)
          : addBox(segMats, wallThickness, wallHeight + 0.12, len, fixed, wallHeight / 2 - 0.06, mid);
        const segObs = horiz
          ? { x: mid, z: fixed, width: len, depth: wallThickness, height: wallHeight, isVaultable: false }
          : { x: fixed, z: mid, width: wallThickness, depth: len, height: wallHeight, isVaultable: false };
        this.obstacles.push(segObs);
        // v3.81: boss breach par ye tukda bahar ki taraf sarak ke gap
        // chauda karega (side = gap ke kis taraf hai ye tukda)
        wallSegs.push({ mesh: segMesh, obs: segObs, len, mid, side: mid < c ? -1 : 1 });
      }
      // jagged broken teeth at breach edges — kinare andar ki taraf
      // ghuse hue taaki gap patla aur toota lage, darwaza nahi
      for (const side of [-1, 1]) {
        const heights = [4.5, 3.6, 2.6];
        heights.forEach((h, i) => {
          const along = c + side * (gapHalf + 0.08 - i * 0.27);
          const toothMat = plainConcreteMat;
          // v3.79 FLICKER ROOT CAUSE: teeno daant ek dusre ke upar
          // overlap karte hain aur v3.78 tak teeno ki aage wali satah
          // bilkul ek hi plane par thi — camera hilte hi overlap wale
          // hisse me z-fighting flicker hota tha (Zakariya ne phir
          // pakda). Ab har daant ki motai alag hai, isliye aage wali
          // satahein 5cm ke farak par hain; koi do satah chipki nahi.
          const toothDepth = wallThickness - 0.22 - i * 0.1; // 1.28 / 1.18 / 1.08
          breakables.push(horiz
            ? addBox(toothMat, 0.36, h + 0.12, toothDepth, along, h / 2 - 0.06, fixed)
            : addBox(toothMat, toothDepth, h + 0.12, 0.36, fixed, h / 2 - 0.06, along));
        });
        // rubble pile at breach foot (sides only, path centre clear)
        for (let i = 0; i < 7; i++) {
          const along = c + side * (gapHalf - 0.15 - Math.random() * 0.7);
          const out = (Math.random() - 0.5) * 2.2;
          const sz = 0.3 + Math.random() * 0.6;
          const rx = horiz ? along : fixed + out, rz = horiz ? fixed + out : along;
          addBox(plainConcreteMat, sz, sz * 0.55, sz * 0.8, rx, sz * 0.24, rz, Math.random() * 3, (Math.random() - 0.5) * 0.5);
        }
        // exposed rebar rods leaning out of the breach edges
        for (let i = 0; i < 3; i++) {
          const along = c + side * (gapHalf - 0.1);
          const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.5, 5),
            new THREE.MeshStandardMaterial({ color: 0x4a3428, roughness: 0.7, metalness: 0.6 }));
          rod.position.set(horiz ? along : fixed, 3.1 - i * 0.8, horiz ? fixed : along);
          rod.rotation.z = side * (horiz ? 0.95 : 0.2); rod.rotation.x = horiz ? 0.2 : side * 0.95;
          this.scene.add(rod); breakables.push(rod);
        }
      }
      // v3.77 gap ke upar tooti hui patti (lintel) + latke hue tukde:
      // pehle gap upar tak khula tha, upar se aasmaan/building dikhti thi.
      // Motai deewaar se kam hai taaki aage wala hissa chipka na ho.
      // v3.79: lintel/latke tukde bhi daanton se alag plane par —
      // pehle lintel ki satah daanton wali plane par thi aur latke
      // tukde sirf 3mm peeche the, wahi upar flicker karta tha.
      breakables.push(horiz
        ? addBox(plainConcreteMat, gapHalf * 2 + 0.9, 0.8, wallThickness - 0.48, c, wallHeight - 0.34, fixed)
        : addBox(plainConcreteMat, wallThickness - 0.48, 0.8, gapHalf * 2 + 0.9, fixed, wallHeight - 0.34, c));
      [[-0.72, 0.55], [-0.25, 0.34], [0.3, 0.62], [0.78, 0.4]].forEach(([off, hh], ci) => {
        const along = c + off;
        const y = wallHeight - 0.74 - hh / 2 + 0.06;
        const chunkDepth = wallThickness - 0.62 - ci * 0.07; // har tukda alag plane
        breakables.push(horiz
          ? addBox(plainConcreteMat, 0.42, hh, chunkDepth, along, y, fixed)
          : addBox(plainConcreteMat, chunkDepth, hh, 0.42, fixed, y, along));
      });
      // v3.76 gap ke saamne malba + tedhi salaiyaan: player ko dekh ke
      // lage rasta band hai, bahar nahi nikal sakta. Beech me neeche
      // wala hissa rakha hai jahan se zombie nikalta dikhe.
      for (let i = 0; i < 11; i++) {
        const t = (i / 10 - 0.5) * 2; // -1..1 across gap
        const along = c + t * (gapHalf - 0.12);
        const pileH = 0.2 + Math.abs(t) * 0.55 + Math.random() * 0.18;
        const sz = 0.34 + Math.random() * 0.4;
        const inOff = 0.55 + Math.random() * 0.5; // andar ki taraf
        const rx = horiz ? along : fixed + g.ix * inOff;
        const rz = horiz ? fixed + g.iz * inOff : along;
        // v3.77: malba textured concrete, neeche zameen me dhansa hua
        // (pehle flat grey tha aur neeche wala kinara flicker karta tha)
        breakables.push(addBox(plainConcreteMat, horiz ? sz : sz * 0.8, pileH + 0.1, horiz ? sz * 0.8 : sz,
          rx, pileH / 2 - 0.05, rz, Math.random() * 3, (Math.random() - 0.5) * 0.45));
      }
      // tedhi tooti salaiyaan gap ke aar-paar (X shape) — rasta band lage
      const rodMat = new THREE.MeshStandardMaterial({ color: 0x3d2c22, roughness: 0.65, metalness: 0.6 });
      const crossRods = [
        { y: 1.55, tilt: 0.62, len: 2.5 }, { y: 1.75, tilt: -0.58, len: 2.4 },
        { y: 2.45, tilt: 0.5, len: 2.3 }, { y: 0.95, tilt: -0.42, len: 2.2 }
      ];
      for (const cr of crossRods) {
        const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, cr.len, 5), rodMat);
        rod.position.set(g.gx + g.ix * 0.25, cr.y, g.gz + g.iz * 0.25);
        if (horiz) rod.rotation.z = Math.PI / 2 + cr.tilt;
        else rod.rotation.x = Math.PI / 2 + cr.tilt;
        this.scene.add(rod); breakables.push(rod);
      }
      // v3.76 andheri gufa: patli gali, upar chhat, sab kaala unlit —
      // andar koi roshni nahi dikhti, zombie andhere se nikalta hai.
      // v3.77 flicker fix: pehle gufa ki side deewaarein gap ke kinare
      // wali satah se bilkul chipki (coplanar) thi aur deewaar ke andar
      // tak ghusi thi — kinaron par kaala/concrete flicker hota tha.
      // Ab gufa deewaar ke peeche se shuru hoti hai, andar ki chaudaai
      // gap se thodi zyada hai, koi satah kisi se chipki nahi hai.
      const caveOut = 4.35, caveDepth = 7.25; // aage wala kinara deewaar ke peeche
      for (const side of [-1, 1]) {
        const along = c + side * (gapHalf + 0.9);
        const ax = horiz ? along : fixed - g.ix * caveOut;
        const az = horiz ? fixed - g.iz * caveOut : along;
        const wall = horiz ? addBox(caveMat2, 1.1, 6.4, caveDepth, ax, 3.2, az)
          : addBox(caveMat2, caveDepth, 6.4, 1.1, ax, 3.2, az);
        wall.castShadow = false; wall.receiveShadow = false;
        caveParts.push({ mesh: wall, side }); // v3.81 breach par bahar sarkegi
      }
      // gufa ki chhat (aasmaan/roshni andar na dikhe)
      const roof = horiz
        ? addBox(caveMat, gapHalf * 2 + 2.72, 0.5, caveDepth, g.gx, 4.35, g.gz - g.iz * caveOut)
        : addBox(caveMat, caveDepth, 0.5, gapHalf * 2 + 2.72, g.gx - g.ix * caveOut, 4.35, g.gz);
      roof.castShadow = false; roof.receiveShadow = false;
      caveParts.push({ mesh: roof, side: 0 });
      const bx = g.gx - g.ix * 5.6, bz = g.gz - g.iz * 5.6;
      const back = horiz ? addBox(caveMat, 6.5, 6.5, 1, bx, 3.25, bz)
        : addBox(caveMat, 1, 6.5, 6.5, bx, 3.25, bz);
      back.castShadow = false; back.receiveShadow = false;
      // gufa ka farsh — kaala dabba (pehle patli plane zameen se 2cm upar
      // thi, gap ke saamne neeche flicker karti thi)
      const floor = horiz
        ? addBox(caveMat, gapHalf * 2 + 0.9, 0.09, caveDepth, g.gx, -0.065, g.gz - g.iz * caveOut)
        : addBox(caveMat, caveDepth, 0.09, gapHalf * 2 + 0.9, g.gx - g.ix * caveOut, -0.065, g.gz);
      floor.castShadow = false; floor.receiveShadow = false;
      caveParts.push({ mesh: floor, side: 0 });
      // invisible wall: player gate se bahar nahi (zombie ke liye khula)
      const playerWallObs = horiz
        ? { x: g.gx, z: g.gz, width: gapHalf * 2, depth: wallThickness, height: wallHeight, isVaultable: false, playerOnly: true }
        : { x: g.gx, z: g.gz, width: wallThickness, depth: gapHalf * 2, height: wallHeight, isVaultable: false, playerOnly: true };
      this.obstacles.push(playerWallObs);
      // warning beacon above breach (blink jab zombie is gate se aa raha ho)
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2233 });
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 10), beaconMat);
      beacon.position.set(g.gx + g.iz * 1.62 + g.ix * 0.85, 3.7, g.gz + g.ix * 1.62 + g.iz * 0.85);
      this.scene.add(beacon);
      // v3.81: asal jagah yaad rakho taaki restart par deewaar wapas ban sake
      for (const m of breakables) {
        m.userData._orig = { p: m.position.clone(), r: m.rotation.clone() };
      }
      this.gates.push({ x: g.gx, z: g.gz, ix: g.ix, iz: g.iz, warnT: 0, beaconMat,
        phase: Math.random() * 10, horiz, breakables, wallSegs, caveParts,
        playerWallObs, broken: false });
    }

    this._initInsideDressing(addBox, rubbleMat, darkMat);

    // Biohazard Quarantine Warning Billboard
    const signGroup = new THREE.Group();
    signGroup.position.set(0, 4.2, -31);

    const boardGeo = new THREE.BoxGeometry(12, 2.2, 0.4);
    const boardMat = new THREE.MeshStandardMaterial({ color: 0x0f141c });
    const board = new THREE.Mesh(boardGeo, boardMat);
    signGroup.add(board);

    // Glowing Neon Text Canvas
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0f141c';
    ctx.fillRect(0, 0, 512, 128);
    ctx.font = 'bold 28px Orbitron, sans-serif';
    ctx.fillStyle = '#ff0055';
    ctx.textAlign = 'center';
    ctx.fillText('QUARANTINE SECTOR 04', 256, 52);
    ctx.font = '600 20px Rajdhani, sans-serif';
    ctx.fillStyle = '#ffb703';
    ctx.fillText('BIOHAZARD LEVEL 5 // LETHAL FORCE AUTHORIZED', 256, 92);

    const signTexture = new THREE.CanvasTexture(canvas); signTexture.anisotropy = this._maxAniso;
    const textPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(11.8, 2.0),
      new THREE.MeshBasicMaterial({ map: signTexture })
    );
    textPlane.position.z = 0.22;
    signGroup.add(textPlane);

    this.scene.add(signGroup);
  }


  // v3.75 andar ka apocalypse dressing — Zakariya v3.74 reject fix:
  // drum safed cylinder lag rahe the aur car toy jaisi, jalti hi nahi thi.
  // Ab drum asal rusty/jala hua hai (texture, rings/ribs, khula muh,
  // andar angaare, muh se laptein, kuch me dhuaan, aas-paas roshni) aur
  // car asal tooti/jali gaadi hai (sedan shape, tooti khidkiyaan, tyre,
  // jala rang, kuch gaadiyon me cabin/engine se laptein + dhuaan).
  // Sab procedural canvas textures, koi download nahi.
  _initInsideDressing(addBox, rubbleMat, darkMat) {
    let seed = 1234567;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const rr = (a, b) => a + rnd() * (b - a);
    const makeTex = (w, h, draw) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      draw(c.getContext('2d'), w, h);
      const t = new THREE.CanvasTexture(c);
      t.anisotropy = Math.min(8, this._maxAniso);
      return t;
    };
    const blotch = (g, w, h, n, cols, rMin, rMax, aMax) => {
      for (let i = 0; i < n; i++) {
        const x = rnd() * w, y = rnd() * h, r = rr(rMin, rMax);
        const gr = g.createRadialGradient(x, y, 1, x, y, r);
        const col = cols[Math.floor(rnd() * cols.length)];
        gr.addColorStop(0, col.replace('A', String(rr(0.15, aMax).toFixed(2))));
        gr.addColorStop(1, col.replace('A', '0'));
        g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      }
    };

    // ---- shared fire textures ----
    // Multi-tongue flame: kai laptein ek saath, base neeche pinned.
    const flameTex = makeTex(128, 192, (g) => {
      const tongues = [
        { x: 64, w: 34, h: 186 }, { x: 38, w: 24, h: 140 }, { x: 90, w: 26, h: 152 },
        { x: 20, w: 16, h: 96 }, { x: 108, w: 17, h: 104 }, { x: 52, w: 20, h: 164 },
        { x: 78, w: 19, h: 128 }
      ];
      for (const t of tongues) {
        const grad = g.createLinearGradient(0, 192, 0, 192 - t.h);
        grad.addColorStop(0, 'rgba(255,138,42,0.98)');
        grad.addColorStop(0.35, 'rgba(250,96,14,0.95)');
        grad.addColorStop(0.75, 'rgba(214,44,3,0.66)');
        grad.addColorStop(1, 'rgba(170,28,0,0.05)');
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(t.x, 192 - t.h);
        g.bezierCurveTo(t.x + t.w * 0.62, 192 - t.h * 0.62, t.x + t.w * 0.55, 192 - t.h * 0.22, t.x + t.w * 0.34, 188);
        g.bezierCurveTo(t.x + t.w * 0.16, 194, t.x - t.w * 0.16, 194, t.x - t.w * 0.34, 188);
        g.bezierCurveTo(t.x - t.w * 0.55, 192 - t.h * 0.22, t.x - t.w * 0.62, 192 - t.h * 0.62, t.x, 192 - t.h);
        g.fill();
      }
      // bright core at the base (orange, not yellow)
      const core = g.createRadialGradient(64, 184, 2, 64, 178, 44);
      core.addColorStop(0, 'rgba(255,152,58,0.92)');
      core.addColorStop(0.5, 'rgba(248,102,22,0.5)');
      core.addColorStop(1, 'rgba(255,80,10,0)');
      g.fillStyle = core; g.fillRect(0, 120, 128, 72);
    });
    const glowTex = makeTex(128, 128, (g) => {
      const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
      grad.addColorStop(0, 'rgba(255,150,60,0.85)');
      grad.addColorStop(0.35, 'rgba(240,90,20,0.42)');
      grad.addColorStop(1, 'rgba(255,60,0,0)');
      g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
    });
    const smokeTex = makeTex(128, 128, (g) => {
      for (let i = 0; i < 30; i++) {
        const bx = 64 + rr(-28, 28), by = 64 + rr(-28, 28), br = rr(14, 36);
        const sg = g.createRadialGradient(bx, by, 1, bx, by, br);
        sg.addColorStop(0, 'rgba(30,33,42,0.22)');
        sg.addColorStop(1, 'rgba(30,33,42,0)');
        g.fillStyle = sg; g.beginPath(); g.arc(bx, by, br, 0, Math.PI * 2); g.fill();
      }
    });
    const coalTex = makeTex(128, 128, (g) => {
      g.fillStyle = '#120b08'; g.fillRect(0, 0, 128, 128);
      blotch(g, 128, 128, 60, ['rgba(46,30,22,A)', 'rgba(20,16,14,A)', 'rgba(74,44,26,A)'], 6, 22, 0.9);
      // glowing cracks between coals
      for (let i = 0; i < 46; i++) {
        g.strokeStyle = `rgba(255,${Math.floor(rr(80, 140))},24,${rr(0.5, 1).toFixed(2)})`;
        g.lineWidth = rr(1, 2.6);
        const x = rnd() * 128, y = rnd() * 128;
        g.beginPath(); g.moveTo(x, y);
        g.lineTo(x + rr(-16, 16), y + rr(-10, 10)); g.stroke();
      }
      blotch(g, 128, 128, 26, ['rgba(255,110,26,A)'], 3, 10, 0.85);
    });

    this._blastTex = { flame: flameTex, glow: glowTex, smoke: smokeTex }; // v3.88 blast effect wahi procedural texture, koi download nahi
    this._insideFlames = [];
    this._insideSmoke = [];
    this._insideGlows = [];
    this._fireLights = [];
    this._coalMats = [];
    const emberOrigins = [];
    const flameMat = new THREE.MeshBasicMaterial({
      map: flameTex, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, opacity: 0.84, side: THREE.DoubleSide
    });
    // Crossed flame planes, origin at flame base — laptein muh/khidki se
    // nikalti hain, hawa me float nahi karti.
    const addFlame = (parent, x, y, z, w, h) => {
      const grp = new THREE.Group();
      grp.position.set(x, y, z);
      const geo = new THREE.PlaneGeometry(w, h);
      geo.translate(0, h / 2, 0);
      for (let i = 0; i < 3; i++) {
        const m = new THREE.Mesh(geo, flameMat);
        m.rotation.y = i * Math.PI / 3 + rr(-0.15, 0.15);
        m.renderOrder = 6;
        m.userData.noShoot = true;
        grp.add(m);
      }
      parent.add(grp);
      this._insideFlames.push({ grp, phase: rnd() * 10, speed: rr(8, 12) });
      return grp;
    };
    const addGlow = (parent, x, y, z, s, op) => {
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, transparent: true, opacity: op, depthWrite: false,
        blending: THREE.AdditiveBlending
      }));
      spr.position.set(x, y, z); spr.scale.set(s, s * 0.85, 1); spr.renderOrder = 5;
      parent.add(spr);
      this._insideGlows.push({ spr, base: s, op, phase: rnd() * 10 });
    };
    const addSmoke = (parent, x, y, z, n, rise, size) => {
      for (let i = 0; i < n; i++) {
        const spr = new THREE.Sprite(new THREE.SpriteMaterial({
          map: smokeTex, transparent: true, opacity: 0.4, depthWrite: false
        }));
        spr.position.set(x, y, z); spr.renderOrder = 7;
        parent.add(spr);
        this._insideSmoke.push({
          spr, x, y, z, t: i / n, rise, size: size * rr(0.8, 1.25),
          drift: rr(0.6, 1.4), speed: rr(0.10, 0.16)
        });
      }
    };
    const addFireLight = (parent, x, y, z, intensity, dist) => {
      const pl = new THREE.PointLight(0xff7722, intensity, dist);
      pl.position.set(x, y, z);
      parent.add(pl);
      this._fireLights.push({ pl, base: intensity, phase: rnd() * 10 });
    };
    const groundGlow = (x, z, r, rotY, stretch) => {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 24),
        new THREE.MeshBasicMaterial({
          map: glowTex, transparent: true, opacity: 0.5, depthWrite: false,
          blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3
        }));
      disc.rotation.x = -Math.PI / 2; disc.rotation.z = rotY || 0;
      disc.position.set(x, 0.045, z);
      disc.scale.set(stretch || 1, 1, 1);
      disc.renderOrder = 2; disc.userData.noShoot = true;
      this.scene.add(disc);
      this._insideGlows.push({ spr: disc, base: 1, op: 0.5, phase: rnd() * 10, disc: true });
    };
    const box = (parent, mat, w, h, d, x, y, z, rx, ry, rz) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.rotation.set(rx || 0, ry || 0, rz || 0);
      m.castShadow = true; m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    // ================= wrecked / burning cars =================
    const carPaintTex = (base, burnt) => {
      const t = makeTex(512, 256, (g, w, h) => {
        g.fillStyle = base; g.fillRect(0, 0, w, h);
        blotch(g, w, h, 90, ['rgba(24,20,18,A)', 'rgba(90,52,30,A)', 'rgba(52,46,42,A)'], 12, 70, burnt ? 0.75 : 0.45);
        blotch(g, w, h, burnt ? 70 : 26, ['rgba(8,8,10,A)'], 16, 90, 0.8);
        // rust streaks running down
        for (let i = 0; i < 46; i++) {
          const x = rnd() * w, y = rnd() * h * 0.6, len = rr(24, 110);
          const gr = g.createLinearGradient(0, y, 0, y + len);
          gr.addColorStop(0, 'rgba(96,52,28,0.55)'); gr.addColorStop(1, 'rgba(96,52,28,0)');
          g.fillStyle = gr; g.fillRect(x, y, rr(2, 7), len);
        }
        // scratches / bare metal
        g.strokeStyle = 'rgba(150,152,150,0.5)';
        for (let i = 0; i < 34; i++) {
          g.lineWidth = rr(0.6, 1.8);
          const x = rnd() * w, y = rnd() * h;
          g.beginPath(); g.moveTo(x, y); g.lineTo(x + rr(-60, 60), y + rr(-14, 14)); g.stroke();
        }
        // soot towards the top (fire licked upwards)
        const soot = g.createLinearGradient(0, 0, 0, h * 0.55);
        soot.addColorStop(0, `rgba(6,6,8,${burnt ? 0.85 : 0.45})`);
        soot.addColorStop(1, 'rgba(6,6,8,0)');
        g.fillStyle = soot; g.fillRect(0, 0, w, h * 0.55);
      });
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(0.24, 0.5); t.offset.set(0.5, 0.05);
      return t;
    };
    // side detail overlay: door seams, handles, wheel arches, skirt
    const sideDetailTex = makeTex(1024, 160, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      blotch(g, w, h, 60, ['rgba(10,10,12,A)', 'rgba(92,54,30,A)'], 14, 80, 0.55);
      g.strokeStyle = 'rgba(8,9,11,0.85)'; g.lineWidth = 4;
      for (const fx of [0.30, 0.52, 0.74]) { // door shut lines
        g.beginPath(); g.moveTo(w * fx, 8); g.lineTo(w * fx, h - 26); g.stroke();
      }
      g.beginPath(); g.moveTo(10, 14); g.lineTo(w - 10, 14); g.stroke(); // waist line
      g.fillStyle = 'rgba(12,13,15,0.9)';
      for (const fx of [0.46, 0.68]) g.fillRect(w * fx, 30, 44, 9); // handles
      g.fillRect(0, h - 24, w, 24); // dark sill / skirt
      // wheel arches
      for (const fx of [0.165, 0.835]) {
        g.fillStyle = 'rgba(5,6,7,0.96)';
        g.beginPath(); g.arc(w * fx, h - 6, 86, Math.PI, 0); g.fill();
        g.strokeStyle = 'rgba(20,20,22,0.9)'; g.lineWidth = 7;
        g.beginPath(); g.arc(w * fx, h - 6, 88, Math.PI, 0); g.stroke();
      }
    });
    const windowTex = makeTex(256, 160, (g, w, h) => {
      const grad = g.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#111a23'); grad.addColorStop(0.5, '#080d13'); grad.addColorStop(1, '#030507');
      g.fillStyle = grad; g.fillRect(0, 0, w, h);
      blotch(g, w, h, 26, ['rgba(6,6,8,A)'], 12, 60, 0.8); // soot
      // cracked glass: impact point + radiating cracks
      const ix = w * rr(0.3, 0.7), iy = h * rr(0.3, 0.65);
      g.strokeStyle = 'rgba(190,214,232,0.75)';
      for (let i = 0; i < 15; i++) {
        const a = (i / 15) * Math.PI * 2 + rr(-0.2, 0.2), len = rr(34, 120);
        g.lineWidth = rr(0.7, 1.6);
        g.beginPath(); g.moveTo(ix, iy);
        g.lineTo(ix + Math.cos(a) * len, iy + Math.sin(a) * len * 0.7); g.stroke();
      }
      for (const r of [16, 34, 56]) {
        g.lineWidth = 1;
        g.beginPath(); g.ellipse(ix, iy, r, r * 0.66, 0, 0, Math.PI * 2); g.stroke();
      }
      // smashed-out corner (black hole)
      g.fillStyle = '#020304';
      g.beginPath();
      g.moveTo(w, h); g.lineTo(w * 0.62, h); g.lineTo(w * 0.8, h * 0.55); g.lineTo(w, h * 0.72);
      g.closePath(); g.fill();
    });
    const tyreTex = makeTex(128, 64, (g, w, h) => {
      g.fillStyle = '#0b0c0e'; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(52,55,60,0.9)';
      for (let x = 0; x < w; x += 10) g.fillRect(x, 4, 4, h - 8);
      blotch(g, w, h, 18, ['rgba(80,62,44,A)'], 4, 16, 0.6);
    });
    tyreTex.wrapS = THREE.RepeatWrapping; tyreTex.repeat.set(4, 1);

    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.85, metalness: 0.45 });
    const charMat = new THREE.MeshStandardMaterial({ color: 0x111114, roughness: 1, metalness: 0.1 });
    const chromeDull = new THREE.MeshStandardMaterial({ color: 0x5c6066, roughness: 0.55, metalness: 0.7 });

    const makeCar = (x, z, rotY, paint, opts) => {
      opts = opts || {};
      const grp = new THREE.Group();
      grp.position.set(x, opts.flipped ? 1.02 : 0, z);
      grp.rotation.y = rotY;
      if (opts.flipped) grp.rotation.z = Math.PI * 0.94;
      if (opts.tilt) grp.rotation.z = opts.tilt;
      const paintMat = new THREE.MeshStandardMaterial({
        map: carPaintTex(paint, opts.burnt !== false), color: 0xa79c94, roughness: 0.78, metalness: 0.28
      });
      const frameMat = new THREE.MeshStandardMaterial({
        map: carPaintTex(paint, true), color: 0x5f5a56, roughness: 0.9, metalness: 0.2
      });
      // lower body: sedan side profile extruded (bonnet slope, trunk, nose)
      const bodyShape = new THREE.Shape();
      bodyShape.moveTo(-2.28, 0.34);
      bodyShape.lineTo(-2.34, 0.78); bodyShape.lineTo(-2.18, 0.92);
      bodyShape.lineTo(-1.35, 0.96); bodyShape.lineTo(0.95, 0.94);
      bodyShape.lineTo(1.78, 0.86); bodyShape.lineTo(2.3, 0.66);
      bodyShape.lineTo(2.34, 0.4); bodyShape.lineTo(2.1, 0.3);
      bodyShape.lineTo(-2.05, 0.3); bodyShape.closePath();
      const bodyGeo = new THREE.ExtrudeGeometry(bodyShape,
        { depth: 1.72, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.06, bevelSegments: 2 });
      bodyGeo.translate(0, 0, -0.86);
      const body = new THREE.Mesh(bodyGeo, paintMat);
      body.castShadow = true; body.receiveShadow = true; grp.add(body);
      // cabin / greenhouse profile
      const cabShape = new THREE.Shape();
      cabShape.moveTo(-1.32, 0.9);
      cabShape.lineTo(-0.92, 1.36); cabShape.lineTo(-0.72, 1.43);
      cabShape.lineTo(0.42, 1.44); cabShape.lineTo(0.72, 1.36);
      cabShape.lineTo(1.18, 0.9); cabShape.closePath();
      const cabGeo = new THREE.ExtrudeGeometry(cabShape,
        { depth: 1.5, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 2 });
      cabGeo.translate(0, 0, -0.75);
      const cabin = new THREE.Mesh(cabGeo, frameMat);
      cabin.castShadow = true; cabin.receiveShadow = true; grp.add(cabin);
      box(grp, paintMat, 1.3, 0.07, 1.52, -0.14, 1.45, 0, 0, 0, -0.015); // roof skin
      // interior (seen through smashed glass)
      box(grp, charMat, 0.5, 0.55, 1.3, -0.55, 1.05, 0); // rear bench
      box(grp, charMat, 0.42, 0.6, 0.55, 0.18, 1.06, 0.38); // seats
      box(grp, charMat, 0.42, 0.6, 0.55, 0.18, 1.06, -0.38);
      box(grp, darkMetal, 0.34, 0.3, 1.42, 0.88, 1.02, 0); // dashboard
      const wheel2 = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.028, 8, 20), charMat);
      wheel2.position.set(0.68, 1.1, 0.4); wheel2.rotation.y = Math.PI / 2.4; grp.add(wheel2);
      // side glass (cracked) + pillars
      const glassShape = new THREE.Shape();
      glassShape.moveTo(-1.16, 0.97); glassShape.lineTo(-0.84, 1.33);
      glassShape.lineTo(0.5, 1.35); glassShape.lineTo(1.02, 0.97); glassShape.closePath();
      const glassGeo = new THREE.ShapeGeometry(glassShape);
      const glassMat = new THREE.MeshStandardMaterial({
        map: windowTex, color: 0x7e8b94, roughness: 0.32, metalness: 0.45, side: THREE.DoubleSide
      });
      for (const s of [1, -1]) {
        const gl = new THREE.Mesh(glassGeo, glassMat);
        gl.position.z = s * 0.825; if (s < 0) gl.rotation.y = Math.PI;
        grp.add(gl);
        box(grp, frameMat, 0.09, 0.46, 0.05, -0.08, 1.16, s * 0.83); // B-pillar
        const detail = new THREE.Mesh(new THREE.PlaneGeometry(4.42, 0.66),
          new THREE.MeshStandardMaterial({
            map: sideDetailTex, transparent: true, roughness: 0.8, metalness: 0.25,
            polygonOffset: true, polygonOffsetFactor: -1
          }));
        detail.position.set(0, 0.62, s * 0.945);
        if (s < 0) detail.rotation.y = Math.PI;
        grp.add(detail);
        // mirrors (ek toota hua latka hua)
        box(grp, paintMat, 0.2, 0.13, 0.05, 0.86, s > 0 ? 1.06 : 0.98, s * 0.95, s > 0 ? 0 : 0.7, 0, 0);
      }
      // windshield + rear glass (slanted, cracked)
      const shieldGeo = new THREE.PlaneGeometry(1.42, 0.66);
      shieldGeo.rotateY(Math.PI / 2);
      const shield = new THREE.Mesh(shieldGeo, glassMat);
      shield.position.set(0.9, 1.17, 0); shield.rotation.z = 0.72; grp.add(shield);
      const rearGlass = new THREE.Mesh(shieldGeo, glassMat);
      rearGlass.position.set(-1.06, 1.16, 0); rearGlass.rotation.z = -0.78; grp.add(rearGlass);
      // bumpers, grille, lights
      box(grp, darkMetal, 0.22, 0.3, 1.86, 2.34, 0.44, 0);
      box(grp, darkMetal, 0.22, 0.3, 1.86, -2.34, 0.46, 0);
      box(grp, charMat, 0.06, 0.2, 0.9, 2.42, 0.66, 0);
      for (const s of [1, -1]) {
        const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.145, 0.07, 16),
          s > 0
            ? new THREE.MeshStandardMaterial({ color: 0x9fb4bc, roughness: 0.3, metalness: 0.4, emissive: 0x2a3438 })
            : charMat); // dusri headlight tooti/kali
        hl.rotation.z = Math.PI / 2; hl.position.set(2.38, 0.68, s * 0.62); grp.add(hl);
        box(grp, new THREE.MeshStandardMaterial({ color: 0x4a0d10, roughness: 0.4 }),
          0.06, 0.15, 0.42, -2.4, 0.7, s * 0.6); // tail light
      }
      // exhaust + bent antenna
      const exh = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.34, 10), chromeDull);
      exh.rotation.z = Math.PI / 2; exh.position.set(-2.48, 0.26, -0.55); grp.add(exh);
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.62, 6), darkMetal);
      ant.position.set(-1.95, 1.2, 0.7); ant.rotation.z = 0.5; grp.add(ant);
      // wheels with hubs; ek flat / ek gayab variants
      const tyreMat = new THREE.MeshStandardMaterial({ map: tyreTex, roughness: 0.96 });
      const hubMat = new THREE.MeshStandardMaterial({ color: 0x3d3833, roughness: 0.65, metalness: 0.55 });
      const wheelSpots = [[1.48, 0.86], [1.48, -0.86], [-1.48, 0.86], [-1.48, -0.86]];
      wheelSpots.forEach(([wx, wz], wi) => {
        if (opts.missingWheel === wi) { // sirf brake disc bacha
          const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.06, 16), chromeDull);
          disc.rotation.x = Math.PI / 2; disc.position.set(wx, 0.3, wz * 0.94); grp.add(disc);
          return;
        }
        const wg = new THREE.Group();
        const flat = opts.flatWheel === wi;
        wg.position.set(wx, flat ? 0.27 : 0.37, wz);
        if (wi < 2 && opts.turnedWheels) wg.rotation.y = 0.42;
        const tyreCapMat = new THREE.MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.97 });
        const tyre = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.27, 20),
          [tyreMat, tyreCapMat, tyreCapMat]);
        tyre.rotation.x = Math.PI / 2; tyre.castShadow = true;
        if (flat) tyre.scale.set(1, 1, 0.74);
        wg.add(tyre);
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.185, 0.285, 14), hubMat);
        hub.rotation.x = Math.PI / 2; wg.add(hub);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.3, 10), darkMetal);
        cap.rotation.x = Math.PI / 2; wg.add(cap);
        for (let i = 0; i < 5; i++) { // lug nuts
          const a = (i / 5) * Math.PI * 2;
          const lug = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.3, 6), chromeDull);
          lug.rotation.x = Math.PI / 2;
          lug.position.set(Math.cos(a) * 0.115, Math.sin(a) * 0.115, 0);
          wg.add(lug);
        }
        grp.add(wg);
      });
      // open door latka hua
      if (opts.openDoor) {
        const hinge = new THREE.Group();
        hinge.position.set(0.52, 0.62, 0.94); hinge.rotation.y = -0.92;
        box(hinge, paintMat, 0.98, 0.66, 0.06, -0.49, 0, 0);
        box(hinge, frameMat, 0.9, 0.4, 0.045, -0.49, 0.52, 0);
        const dg = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.32), glassMat);
        dg.position.set(-0.49, 0.52, 0.035); hinge.add(dg);
        grp.add(hinge);
      }
      // bonnet: khula hua (engine dikhe) ya dented band
      if (opts.hoodOpen) {
        box(grp, charMat, 1.15, 0.34, 1.3, 1.55, 0.72, 0); // engine block
        for (let i = 0; i < 4; i++) {
          const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.2, 10), darkMetal);
          cyl.position.set(1.28 + i * 0.2, 0.95, 0.3); grp.add(cyl);
        }
        const hose = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.045, 8, 18, Math.PI), charMat);
        hose.position.set(1.7, 0.92, -0.35); hose.rotation.y = Math.PI / 2; grp.add(hose);
        const hoodPivot = new THREE.Group();
        hoodPivot.position.set(0.98, 0.95, 0); hoodPivot.rotation.z = 0.62;
        box(hoodPivot, paintMat, 1.3, 0.055, 1.58, 0.65, 0, 0);
        grp.add(hoodPivot);
      } else {
        box(grp, paintMat, 1.32, 0.05, 1.6, 1.58, 0.92, 0, 0, 0, opts.flipped ? 0.06 : -0.045);
      }
      // glass shards + debris around the car
      const shardMat = new THREE.MeshStandardMaterial({ color: 0x8fb2c4, roughness: 0.2, metalness: 0.5 });
      for (let i = 0; i < 9; i++) {
        const sh = new THREE.Mesh(new THREE.CircleGeometry(rr(0.05, 0.14), 3), shardMat);
        sh.rotation.x = -Math.PI / 2; sh.rotation.z = rnd() * 6;
        sh.position.set(rr(-2.4, 2.4), -grp.position.y + 0.035, rr(-1.7, 1.7));
        if (!opts.flipped) grp.add(sh);
      }
      this.scene.add(grp);
      grp.updateMatrixWorld(true);
      this.obstacles.push({ x, z, width: 4.5, depth: 2.0, height: 1.5, rotY, isVaultable: false });
      // ---- fire / smoke ----
      if (opts.burning) {
        const big = opts.burning > 1;
        addFlame(grp, -0.15, 0.95, 0, big ? 1.65 : 1.25, big ? 2.1 : 1.6); // cabin se laptein
        addFlame(grp, 0.45, 1.0, 0.35, 0.95, big ? 1.5 : 1.15);
        addFlame(grp, 1.58, 0.82, -0.15, big ? 1.15 : 0.85, big ? 1.55 : 1.2); // engine/bonnet
        addFlame(grp, -1.15, 0.95, -0.3, 0.8, 1.1); // rear seat / trunk side
        addGlow(grp, 0.2, 1.65, 0, big ? 4.6 : 3.6, 0.6);
        addSmoke(grp, -0.1, 2.2, 0, 5, 7.5, 2.6);
        addFireLight(grp, 0.2, 1.9, 0, big ? 2.4 : 1.9, 14);
        groundGlow(x, z, 3.4, -rotY, 1.45);
        for (const p of [[-0.15, 1.1, 0], [1.58, 1.0, -0.15], [0.45, 1.15, 0.35]]) {
          emberOrigins.push(grp.localToWorld(new THREE.Vector3(p[0], p[1], p[2])));
        }
      } else if (opts.smokeWisp) {
        addSmoke(grp, 0.6, 1.5, 0, 3, 4.5, 1.7);
      }
      return grp;
    };
    makeCar(-18, -17, 0.6, '#6e3a2c', { burning: 2, hoodOpen: true, openDoor: true, flatWheel: 3 });
    makeCar(18, 17, -0.45, '#33566e', { smokeWisp: true, turnedWheels: true, missingWheel: 1, tilt: 0.035 });
    makeCar(-19, 19, 1.15, '#5d5a44', { flipped: true, flatWheel: 0 });
    makeCar(20, -19, 2.4, '#71392c', { burning: 1, openDoor: true, flatWheel: 2 });

    // ================= burning drums =================
    const drumTex = (base, band) => makeTex(256, 256, (g, w, h) => {
      g.fillStyle = base; g.fillRect(0, 0, w, h);
      blotch(g, w, h, 110, ['rgba(96,54,28,A)', 'rgba(60,38,24,A)', 'rgba(28,26,28,A)', 'rgba(120,74,40,A)'], 8, 52, 0.8);
      // faded painted band
      g.fillStyle = band; g.globalAlpha = 0.5; g.fillRect(0, h * 0.42, w, h * 0.13); g.globalAlpha = 1;
      blotch(g, w, h, 50, ['rgba(70,44,26,A)'], 6, 30, 0.85);
      // vertical rust / soot streaks
      for (let i = 0; i < 60; i++) {
        const x = rnd() * w, y = rnd() * h * 0.5, len = rr(30, 150);
        const gr = g.createLinearGradient(0, y, 0, y + len);
        gr.addColorStop(0, rnd() > 0.5 ? 'rgba(92,50,26,0.6)' : 'rgba(10,10,12,0.65)');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr; g.fillRect(x, y, rr(2, 8), len);
      }
      // rib shading lines (geometry ribs ke saath align)
      for (const fy of [0.30, 0.64]) {
        g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(0, h * fy, w, 5);
        g.fillStyle = 'rgba(190,170,150,0.28)'; g.fillRect(0, h * fy + 5, w, 3);
      }
      // soot-black top (aag ke paas wala hissa)
      const soot = g.createLinearGradient(0, 0, 0, h * 0.42);
      soot.addColorStop(0, 'rgba(5,5,7,0.96)');
      soot.addColorStop(0.6, 'rgba(8,7,8,0.55)');
      soot.addColorStop(1, 'rgba(8,7,8,0)');
      g.fillStyle = soot; g.fillRect(0, 0, w, h * 0.42);
      // scratches
      g.strokeStyle = 'rgba(165,158,148,0.45)';
      for (let i = 0; i < 26; i++) {
        g.lineWidth = rr(0.6, 1.6);
        const x = rnd() * w, y = rnd() * h;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + rr(-34, 34), y + rr(-8, 8)); g.stroke();
      }
    });
    const drumMats = [
      new THREE.MeshStandardMaterial({ map: drumTex('#3d4c5c', '#7a2e22'), color: 0x8f857c, color: 0x8a8d84, roughness: 0.92, metalness: 0.3 }),
      new THREE.MeshStandardMaterial({ map: drumTex('#54402c', '#33566e'), color: 0x877d72, roughness: 0.93, metalness: 0.28 }),
      new THREE.MeshStandardMaterial({ map: drumTex('#424a42', '#6e5a26'), color: 0x8a8d84, roughness: 0.92, metalness: 0.3 })
    ];
    const drumInnerMat = new THREE.MeshStandardMaterial({ color: 0x16100c, roughness: 1, side: THREE.BackSide });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x2b2320, roughness: 0.8, metalness: 0.5 });

    const makeDrum = (x, z, di, opts) => {
      opts = opts || {};
      const grp = new THREE.Group();
      grp.position.set(x, 0, z);
      grp.rotation.y = rnd() * Math.PI * 2;
      const H = 1.08 * (opts.scale || 1), R = 0.44 * (opts.scale || 1);
      if (opts.tipped) { grp.rotation.z = Math.PI / 2; grp.position.y = R; }
      const side = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 0.98, H, 22, 1, true),
        drumMats[di % drumMats.length]);
      side.position.y = H / 2; side.castShadow = true; side.receiveShadow = true; grp.add(side);
      const inner = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.93, R * 0.93, H * 0.96, 18, 1, true), drumInnerMat);
      inner.position.y = H / 2; grp.add(inner);
      // ribs / rings
      for (const fy of [0.36, 0.70]) {
        const rib = new THREE.Mesh(new THREE.TorusGeometry(R * 1.015, 0.028, 8, 28), rimMat);
        rib.rotation.x = Math.PI / 2; rib.position.y = H * fy; rib.castShadow = true; grp.add(rib);
      }
      const topRim = new THREE.Mesh(new THREE.TorusGeometry(R, 0.04, 9, 28), rimMat);
      topRim.rotation.x = Math.PI / 2; topRim.position.y = H; grp.add(topRim);
      const botRim = new THREE.Mesh(new THREE.TorusGeometry(R * 0.99, 0.035, 8, 28), rimMat);
      botRim.rotation.x = Math.PI / 2; botRim.position.y = 0.04; grp.add(botRim);
      if (opts.cold) { // band dhakkan wala thanda drum
        const lid = new THREE.Mesh(new THREE.CircleGeometry(R * 0.97, 22), rimMat);
        lid.rotation.x = -Math.PI / 2; lid.position.y = H - 0.01; grp.add(lid);
      } else {
        // andar angaare (glowing coals)
        const coalMat = new THREE.MeshStandardMaterial({
          map: coalTex, emissive: 0xff5a14, emissiveMap: coalTex, emissiveIntensity: 0.85, roughness: 1
        });
        this._coalMats.push({ mat: coalMat, phase: rnd() * 10 });
        const coals = new THREE.Mesh(new THREE.CircleGeometry(R * 0.94, 22), coalMat);
        coals.rotation.x = -Math.PI / 2; coals.position.y = H - 0.13; grp.add(coals);
        for (let i = 0; i < 7; i++) { // angaare ke tukde
          const chunk = new THREE.Mesh(new THREE.DodecahedronGeometry(rr(0.045, 0.09)),
            new THREE.MeshStandardMaterial({ color: 0x1c1210, roughness: 1, emissive: 0xcc4408, emissiveIntensity: 0.55 }));
          const a = rnd() * Math.PI * 2, rad = rnd() * R * 0.62;
          chunk.position.set(Math.cos(a) * rad, H - 0.1, Math.sin(a) * rad);
          grp.add(chunk);
        }
        // laptein drum ke muh se nikalti hui
        addFlame(grp, 0, H - 0.08, 0, R * 1.85, rr(1.25, 1.65));
        addFlame(grp, R * 0.3, H - 0.06, -R * 0.25, R * 1.1, rr(0.85, 1.1));
        addGlow(grp, 0, H + 0.55, 0, 2.5, 0.55);
        if (opts.smoke) addSmoke(grp, 0, H + 1.15, 0, 4, 5.5, 1.6);
        if (opts.light) addFireLight(grp, 0, H + 0.75, 0, 1.7, 12);
        emberOrigins.push(new THREE.Vector3(x, H + 0.1, z));
      }
      this.scene.add(grp);
      if (!opts.cold && !opts.tipped) {
        this.obstacles.push({ x, z, width: 0.95, depth: 0.95, height: 1.08, rotY: 0, isVaultable: true });
        groundGlow(x, z, 1.65, 0, 1);
        // raakh / jala nishan drum ke chaaron taraf
        const ash = new THREE.Mesh(new THREE.CircleGeometry(rr(0.8, 1.05), 20),
          new THREE.MeshBasicMaterial({ color: 0x0a0a0b, transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
        ash.rotation.x = -Math.PI / 2; ash.position.set(x, 0.035, z);
        ash.renderOrder = 1; ash.userData.noShoot = true; this.scene.add(ash);
      }
      return grp;
    };
    const drumSpots = [[-13, 6], [13, -6], [-6, 20], [7, -20], [22, 6]];
    drumSpots.forEach(([x, z], di) => {
      makeDrum(x, z, di, { smoke: di === 1 || di === 3, light: di < 2, scale: rr(0.95, 1.08) });
    });
    // saath me thande / gire hue drum (asal jagah jaisa lage)
    makeDrum(-12.1, 6.9, 1, { cold: true, scale: 0.96 });
    makeDrum(7.95, -19.3, 2, { cold: true, tipped: true, scale: 0.98 });
    makeDrum(21.2, 5.1, 0, { cold: true, scale: 0.9 });

    // ================= v3.88 EXPLOSIVE (laal) DRUMS =================
    // Zakariya approved: kuch laal drum goli lagte zor se blast hon.
    // Band dhakkan + safed hazard patti taaki jalte drum se alag dikhen
    // aur player pehchan sake. Gate ke raaston ke paas rakhe hain taaki
    // zombie ki bheed par chaal ke taur par istemal hon. Sab procedural,
    // loading/size par zero asar. Blast ke baad jala-kuchla drum bachta
    // hai; har wave ki shuruaat par resetExplosiveDrums() wapas laata hai.
    const hazardTex = makeTex(256, 64, (g, w, h) => {
      g.fillStyle = '#e8e0cc'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#17120e';
      for (let x = -h; x < w + h; x += 42) {
        g.beginPath(); g.moveTo(x, h); g.lineTo(x + 20, h); g.lineTo(x + 20 + h, 0); g.lineTo(x + h, 0); g.closePath(); g.fill();
      }
      blotch(g, w, h, 45, ['rgba(70,44,26,A)', 'rgba(20,16,14,A)'], 4, 18, 0.7);
    });
    hazardTex.wrapS = THREE.RepeatWrapping; hazardTex.repeat.set(2, 1);
    const redDrumMat = new THREE.MeshStandardMaterial({
      map: drumTex('#a82418', '#5d130e'), color: 0xe8d8ce, emissive: 0x2a0503, roughness: 0.72, metalness: 0.35
    });
    const hazardMat = new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.8, metalness: 0.2 });
    const charredMat = new THREE.MeshStandardMaterial({ color: 0x17110e, roughness: 1, metalness: 0.15 });
    // v3.90 Zakariya: blast ke baad ekdum kaala perfect circle NAHI —
    // jala hua gehra nishan, phate kinare, beech ghana aur bahar halka
    // phailta hua, jaise asal zameen jalti hai. Ek shared texture.
    const scorchTex = makeTex(256, 256, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      const cx = w / 2, cy = h / 2;
      for (let i = 0; i < 260; i++) {
        const a = rnd() * Math.PI * 2;
        const rad = Math.pow(rnd(), 1.6) * w * 0.46; // beech ghana
        const x = cx + Math.cos(a) * rad * rr(0.75, 1.15);
        const y = cy + Math.sin(a) * rad * rr(0.7, 1.05);
        const r = rr(9, 34) * (1 - rad / (w * 0.62));
        if (r <= 1) continue;
        const dark = rnd() < 0.72;
        g.fillStyle = dark ? 'rgb(16,12,9)' : 'rgb(46,32,20)';
        g.globalAlpha = rr(0.20, 0.52) * (1 - rad / (w * 0.58));
        g.beginPath();
        g.ellipse(x, y, r * rr(0.8, 1.5), r * rr(0.55, 1), rnd() * 3, 0, Math.PI * 2);
        g.fill();
      }
      // phate hue kinare ki lakeerein bahar ki taraf
      for (let i = 0; i < 46; i++) {
        const a = rnd() * Math.PI * 2;
        const r0 = w * rr(0.16, 0.30), r1 = r0 + w * rr(0.08, 0.24);
        g.strokeStyle = 'rgba(20,14,10,1)';
        g.globalAlpha = rr(0.10, 0.30);
        g.lineWidth = rr(2, 7);
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0 * 0.9);
        g.lineTo(cx + Math.cos(a + rr(-0.15, 0.15)) * r1, cy + Math.sin(a) * r1 * 0.9);
        g.stroke();
      }
      g.globalAlpha = 1;
    });
    const blastScorchMat = new THREE.MeshBasicMaterial({ map: scorchTex, transparent: true, opacity: 1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const makeExplosiveDrum = (x, z, id) => {
      const grp = new THREE.Group();
      grp.position.set(x, 0, z);
      grp.rotation.y = rnd() * Math.PI * 2;
      const H = 1.12, R = 0.46;
      const side = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 0.98, H, 24, 1, true), redDrumMat);
      side.position.y = H / 2; side.castShadow = true; side.receiveShadow = true; grp.add(side);
      const lid = new THREE.Mesh(new THREE.CircleGeometry(R * 0.98, 24), redDrumMat);
      lid.rotation.x = -Math.PI / 2; lid.position.y = H; lid.castShadow = true; grp.add(lid);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.055, 14), rimMat);
      cap.position.set(R * 0.48, H + 0.025, R * 0.2); grp.add(cap);
      for (const fy of [0.30, 0.72]) {
        const rib = new THREE.Mesh(new THREE.TorusGeometry(R * 1.018, 0.03, 8, 30), rimMat);
        rib.rotation.x = Math.PI / 2; rib.position.y = H * fy; rib.castShadow = true; grp.add(rib);
      }
      const band = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.012, R * 1.012, 0.24, 24, 1, true), hazardMat);
      band.position.y = H * 0.52; grp.add(band);
      const topRim = new THREE.Mesh(new THREE.TorusGeometry(R, 0.042, 9, 30), rimMat);
      topRim.rotation.x = Math.PI / 2; topRim.position.y = H; grp.add(topRim);
      const botRim = new THREE.Mesh(new THREE.TorusGeometry(R * 0.99, 0.036, 8, 30), rimMat);
      botRim.rotation.x = Math.PI / 2; botRim.position.y = 0.04; grp.add(botRim);
      this.scene.add(grp);
      // blast ke baad ka jala-kuchla bacha hua drum (reset tak dikhega)
      const remains = new THREE.Group();
      remains.position.set(x, 0, z); remains.rotation.y = grp.rotation.y;
      const crushed = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.08, R * 1.18, H * 0.42, 18, 1, true), charredMat);
      crushed.position.y = H * 0.2; crushed.rotation.z = 0.22; crushed.scale.z = 0.72;
      crushed.castShadow = true; crushed.receiveShadow = true; remains.add(crushed);
      const bentLid = new THREE.Mesh(new THREE.CircleGeometry(R * 0.95, 20), charredMat);
      bentLid.rotation.set(-Math.PI / 2 + 0.55, 0, 0.4);
      bentLid.position.set(0.85, 0.16, 0.45); remains.add(bentLid);
      for (let i = 0; i < 6; i++) {
        const chunk = new THREE.Mesh(new THREE.DodecahedronGeometry(rr(0.05, 0.13)), charredMat);
        const a = rnd() * Math.PI * 2, rad = rr(0.45, 1.25);
        chunk.position.set(Math.cos(a) * rad, 0.05, Math.sin(a) * rad);
        chunk.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
        remains.add(chunk);
      }
      remains.traverse((o) => { if (o.isMesh) o.userData.noShoot = true; });
      remains.visible = false;
      this.scene.add(remains);
      const scorch = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 5.0), blastScorchMat);
      scorch.rotation.x = -Math.PI / 2; scorch.rotation.z = rnd() * Math.PI * 2;
      scorch.position.set(x, 0.038, z);
      scorch.renderOrder = 1; scorch.userData.noShoot = true; scorch.visible = false;
      this.scene.add(scorch);
      const obstacle = { x, z, width: 0.98, depth: 0.98, height: H, rotY: 0, isVaultable: true, disabled: false };
      this.obstacles.push(obstacle);
      const drum = { id, x, z, group: grp, remains, scorch, obstacle, active: true, meshes: [] };
      grp.traverse((o) => { if (o.isMesh) { o.userData.explosiveDrum = drum; drum.meshes.push(o); } });
      this.explosiveDrums.push(drum);
      return drum;
    };
    // chaar gate-raaston ke paas + ek beech ke raaste me
    makeExplosiveDrum(-10.5, -24, 0);
    makeExplosiveDrum(10.5, 24, 1);
    makeExplosiveDrum(-24, 10.5, 2);
    makeExplosiveDrum(24, -10.5, 3);
    makeExplosiveDrum(3.5, -18.5, 4); // barrier ki seedh se hata ke, dikhe aur goli lage
    this._buildBlastPool(); // v3.90 blast effect pehle se bana rakho (lag fix)

    // ---- embers (chingariyaan) ek hi Points me ----
    if (emberOrigins.length) {
      const N = 170;
      const pos = new Float32Array(N * 3);
      const col = new Float32Array(N * 3);
      this._embers = [];
      for (let i = 0; i < N; i++) {
        const o = emberOrigins[i % emberOrigins.length];
        this._embers.push({
          ox: o.x + rr(-0.3, 0.3), oy: o.y, oz: o.z + rr(-0.3, 0.3),
          t: rnd(), speed: rr(0.22, 0.5), sway: rr(0.1, 0.42), phase: rnd() * 10
        });
        const warm = rr(0.55, 1);
        col[i * 3] = 1; col[i * 3 + 1] = 0.42 * warm; col[i * 3 + 2] = 0.1 * warm;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({
        size: 0.075, map: glowTex, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, vertexColors: true
      }));
      pts.frustumCulled = false; pts.renderOrder = 7;
      this.scene.add(pts);
      this._emberPoints = pts;
    }
    // purane naam (capture scripts / compat)
    this._drumFlames = this._insideFlames;
    this._drumLights = this._fireLights;

    // --- rubble slabs scattered (one InstancedMesh, no collision) ---
    const rubbleGeo = new THREE.BoxGeometry(1, 0.32, 0.75);
    const rubble = new THREE.InstancedMesh(rubbleGeo, rubbleMat, 150);
    const dummy = new THREE.Object3D();
    let placed = 0, guard = 0;
    while (placed < 150 && guard++ < 3000) {
      const x = (Math.random() - 0.5) * 58, z = (Math.random() - 0.5) * 58;
      if (Math.hypot(x, z) < 5) continue; // spawn area saaf
      dummy.position.set(x, 0.06, z);
      dummy.rotation.set((Math.random() - 0.5) * 0.35, Math.random() * Math.PI, (Math.random() - 0.5) * 0.35);
      const sc = 0.3 + Math.random() * 0.8;
      dummy.scale.set(sc, sc * (0.5 + Math.random() * 0.8), sc);
      dummy.updateMatrix();
      rubble.setMatrixAt(placed++, dummy.matrix);
      // v3.79 moti/unchi malba-plate par bhi pair upar step-up kare,
      // andar na ghuse aur atakna bhi na ho (collision nahi hai).
      const rubbleTop = new THREE.Vector3(0, 0.16, 0).applyMatrix4(dummy.matrix).y;
      if (rubbleTop > 0.07) this._groundPlates.push({
        kind: 'rubble', x, z, reach: sc * 1.05 + 0.25, topLocal: 0.16,
        matrix: dummy.matrix.clone(),
        inverse: new THREE.Matrix4().getInverse(dummy.matrix)
      });
    }
    rubble.count = placed;
    rubble.receiveShadow = true;
    this.scene.add(rubble);

    // --- scorch decals on ground ---
    const scorchMat = new THREE.MeshBasicMaterial({ map: scorchTex, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); // v3.90 natural jala nishan
    for (let i = 0; i < 10; i++) {
      const r = 1.8 + Math.random() * 3.2;
      const disc = new THREE.Mesh(new THREE.PlaneGeometry(r, r * 0.9), scorchMat);
      disc.rotation.x = -Math.PI / 2; disc.rotation.z = Math.random() * Math.PI * 2;
      disc.position.set((Math.random() - 0.5) * 52, 0.04, (Math.random() - 0.5) * 52); disc.renderOrder = 1;
      disc.userData.noShoot = true;
      this.scene.add(disc);
    }

    // --- broken inner wall chunks near corners ---
    addBox(darkMat, 5.5, 2.6, 0.7, -25, 1.3, -25, 0.5);
    addBox(darkMat, 4.2, 1.7, 0.7, -22.5, 0.85, -27.5, 0.5);
    addBox(darkMat, 5.5, 2.2, 0.7, 25, 1.1, 25, -0.4);
    addBox(darkMat, 3.6, 3.1, 0.7, 26, 1.55, -24, 0.9);
  }


  // v3.88: laal drum phata — drum gayab, jala bacha hua hissa + kaala
  // nishan, aur badi aag/dhuaan/chingari ka effect. Damage/knockback
  // game.js + zombies.js sambhalte hain; ye sirf visual + haalat hai.
  // Ek drum ek wave me ek hi baar phatega (active flag).
  detonateExplosiveDrum(drum) {
    if (!drum || !drum.active) return false;
    drum.active = false;
    drum.group.visible = false;
    drum.remains.visible = true;
    drum.scorch.visible = true;
    if (drum.obstacle) drum.obstacle.disabled = true;
    // phata drum goli nahi rokega (invisible mesh raycast me na aaye)
    if (this.shootables) {
      const gone = new Set(drum.meshes);
      this.shootables = this.shootables.filter((m) => !gone.has(m));
    }
    this._spawnExplosionEffect(drum.x, drum.z);
    return true;
  }

  // v3.88: har wave ki shuruaat par saare laal drum wapas (Zakariya:
  // har wave drum wapas aayenge). Chal rahe purane effect saaf.
  resetExplosiveDrums() {
    if (this._blastPool) for (const fx of this._blastPool) this._deactivateBlast(fx);
    for (const drum of this.explosiveDrums || []) {
      drum.active = true;
      drum.group.visible = true;
      drum.remains.visible = false;
      drum.scorch.visible = false;
      if (drum.obstacle) drum.obstacle.disabled = false;
      if (this.shootables) {
        for (const m of drum.meshes) if (!this.shootables.includes(m)) this.shootables.push(m);
      }
    }
  }

  // v3.90 LAG FIX (Zakariya: drum hit par laptop par bhi freeze):
  // pehle blast ke pal naya PointLight + darjanon mesh/material bante
  // the — naya light scene ke saare shader dobara compile karata hai,
  // wahi freeze tha. Ab 2 blast effect pehle se bane pool me rehte
  // hain, light hamesha scene me hai (intensity 0), blast par sirf
  // position/velocity reset hoti hai — kuch naya nahi banta. Dikhne
  // me blast utna hi bada hai (aag/dhuaan aur bade, ginti kam).
  _buildBlastPool() {
    if (this._blastPool) return;
    this._blastPool = [this._makeBlastEffect(), this._makeBlastEffect()];
  }

  _makeBlastEffect() {
    const tex = this._blastTex || {};
    const grp = new THREE.Group();
    const fireball = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex.glow, color: 0xff7a26, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending
    }));
    fireball.position.y = 1.15; fireball.scale.set(1.4, 1.25, 1); fireball.renderOrder = 9;
    fireball.visible = false; grp.add(fireball);
    const flames = new THREE.Group();
    if (tex.flame) {
      const fmat = new THREE.MeshBasicMaterial({
        map: tex.flame, color: 0xff9a4d, transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide
      });
      const fgeo = new THREE.PlaneGeometry(3.8, 5.2);
      fgeo.translate(0, 2.6, 0);
      for (let i = 0; i < 4; i++) {
        const m = new THREE.Mesh(fgeo, fmat);
        m.rotation.y = i * Math.PI / 4;
        m.renderOrder = 9; m.userData.noShoot = true;
        flames.add(m);
      }
      flames.userData.mat = fmat;
    }
    flames.visible = false; grp.add(flames);
    const smokes = [];
    if (tex.smoke) {
      for (let i = 0; i < 6; i++) {
        const spr = new THREE.Sprite(new THREE.SpriteMaterial({
          map: tex.smoke, transparent: true, opacity: 0, depthWrite: false
        }));
        spr.renderOrder = 10; spr.visible = false;
        grp.add(spr);
        smokes.push({ spr, delay: 0, rise: 3, driftX: 0, driftZ: 0, size: 4 });
      }
    }
    const N = 80;
    const pos = new Float32Array(N * 3);
    const vel = new Float32Array(N * 3);
    const sgeo = new THREE.BufferGeometry();
    sgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const sparks = new THREE.Points(sgeo, new THREE.PointsMaterial({
      size: 0.15, map: tex.glow, color: 0xffb347, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending
    }));
    sparks.frustumCulled = false; sparks.renderOrder = 10; sparks.visible = false;
    grp.add(sparks);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 36),
      new THREE.MeshBasicMaterial({ color: 0xff8a3c, transparent: true, opacity: 0,
        depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.07; ring.renderOrder = 8;
    ring.userData.noShoot = true; ring.visible = false;
    grp.add(ring);
    const debris = [];
    const dmat = new THREE.MeshStandardMaterial({ color: 0x241a14, roughness: 1 });
    const dgeo = new THREE.BoxGeometry(0.16, 0.09, 0.16);
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(dgeo, dmat);
      m.visible = false; m.userData.noShoot = true;
      grp.add(m);
      debris.push({ mesh: m, vx: 0, vy: 0, vz: 0, rx: 0, rz: 0 });
    }
    // light hamesha scene me (intensity 0) — blast par naya light
    // judne se shader recompile wala freeze nahi hoga
    const light = new THREE.PointLight(0xff7722, 0, 26);
    light.position.y = 1.7;
    grp.add(light);
    grp.traverse((o) => { o.userData.noShoot = true; });
    this.scene.add(grp);
    return { grp, t: 99, dur: 2.6, active: false, fireball, flames, smokes, sparks, vel, ring, debris, light };
  }

  _deactivateBlast(fx) {
    fx.active = false; fx.t = 99;
    fx.fireball.visible = false; fx.flames.visible = false;
    fx.sparks.visible = false; fx.ring.visible = false;
    for (const sm of fx.smokes) sm.spr.visible = false;
    for (const d of fx.debris) d.mesh.visible = false;
    fx.light.intensity = 0;
  }

  _spawnExplosionEffect(x, z) {
    this._buildBlastPool();
    let fx = this._blastPool.find((f) => !f.active) || this._blastPool[0];
    fx.grp.position.set(x, 0, z);
    fx.t = 0; fx.active = true;
    fx.fireball.visible = true;
    fx.fireball.position.y = 1.15; fx.fireball.scale.set(1.4, 1.25, 1);
    fx.flames.visible = true;
    fx.flames.rotation.y = Math.random() * Math.PI;
    for (const sm of fx.smokes) {
      const a = Math.random() * Math.PI * 2, rad = Math.random() * 0.9;
      sm.spr.position.set(Math.cos(a) * rad, 1.1 + Math.random() * 0.8, Math.sin(a) * rad);
      sm.spr.visible = true; sm.spr.material.opacity = 0;
      sm.delay = Math.random() * 0.22; sm.rise = 2.4 + Math.random() * 1.7;
      sm.driftX = (Math.random() - 0.5) * 1.4; sm.driftZ = (Math.random() - 0.5) * 1.4;
      sm.size = 3.4 + Math.random() * 2.6; // kam gubbaare, bade size — dhuaan utna hi
    }
    const arr = fx.sparks.geometry.attributes.position.array;
    for (let j = 0; j < arr.length; j += 3) {
      const a = Math.random() * Math.PI * 2;
      const sp = 3.5 + Math.random() * 8.5;
      arr[j] = 0; arr[j + 1] = 0.75; arr[j + 2] = 0;
      fx.vel[j] = Math.cos(a) * sp;
      fx.vel[j + 1] = 3.2 + Math.random() * 6.5;
      fx.vel[j + 2] = Math.sin(a) * sp;
    }
    fx.sparks.geometry.attributes.position.needsUpdate = true;
    fx.sparks.visible = true; fx.sparks.material.opacity = 1;
    fx.ring.visible = true;
    for (const d of fx.debris) {
      const a = Math.random() * Math.PI * 2, sp = 2.5 + Math.random() * 6;
      d.mesh.position.set(0, 0.8, 0);
      d.mesh.scale.setScalar(0.7 + Math.random() * 1.1);
      d.mesh.visible = true;
      d.vx = Math.cos(a) * sp; d.vy = 4 + Math.random() * 5; d.vz = Math.sin(a) * sp;
      d.rx = (Math.random() - 0.5) * 14; d.rz = (Math.random() - 0.5) * 14;
    }
    fx.light.intensity = 7.5;
  }

  _updateExplosionEffects(delta) {
    if (!this._blastPool) return;
    for (const fx of this._blastPool) {
      if (!fx.active) continue;
      fx.t += delta;
      const t = fx.t;
      // fireball: tez phail ke bujhta hai
      const fb = Math.min(1, t / 0.55);
      const fbs = 1.4 + fb * 7.4;
      fx.fireball.scale.set(fbs, fbs * 0.88, 1);
      fx.fireball.position.y = 1.15 + t * 1.5;
      fx.fireball.material.opacity = 0.98 * Math.max(0, 1 - t / 0.6);
      // laptein: uth ke sikudti hain
      const fl = t < 0.16 ? t / 0.16 : Math.max(0, 1 - (t - 0.16) / 0.85);
      fx.flames.scale.set(0.55 + fl * 0.65, 0.35 + fl * 0.95, 0.55 + fl * 0.65);
      if (fx.flames.userData.mat) fx.flames.userData.mat.opacity = 0.95 * Math.min(1, fl * 1.6);
      fx.flames.rotation.y += delta * 1.7;
      // dhuaan: dheere uth ke phailta, aakhir me gayab
      for (const sm of fx.smokes) {
        const lt = Math.max(0, t - sm.delay);
        const k = Math.min(1, lt / 2.1);
        sm.spr.position.y += delta * sm.rise * (1 - k * 0.55);
        sm.spr.position.x += delta * sm.driftX;
        sm.spr.position.z += delta * sm.driftZ;
        const sc = sm.size * (0.45 + k * 1.35);
        sm.spr.scale.set(sc, sc * 0.9, 1);
        sm.spr.material.opacity = 0.5 * Math.sin(Math.PI * Math.min(1, k * 1.06));
      }
      // chingariyaan gravity ke saath girti hain
      const arr = fx.sparks.geometry.attributes.position.array;
      for (let j = 0; j < arr.length; j += 3) {
        fx.vel[j + 1] -= 13.5 * delta;
        arr[j] += fx.vel[j] * delta;
        arr[j + 1] = Math.max(0.04, arr[j + 1] + fx.vel[j + 1] * delta);
        arr[j + 2] += fx.vel[j + 2] * delta;
      }
      fx.sparks.geometry.attributes.position.needsUpdate = true;
      fx.sparks.material.opacity = Math.max(0, 1 - t / 1.15);
      // shockwave ring phail ke gayab
      const rk = Math.min(1, t / 0.65);
      const rs = 0.6 + rk * 8.6;
      fx.ring.scale.set(rs, rs, 1);
      fx.ring.material.opacity = 0.75 * (1 - rk);
      // malba ud ke girta hai
      for (const d of fx.debris) {
        d.vy -= 15 * delta;
        d.mesh.position.x += d.vx * delta;
        d.mesh.position.y = Math.max(0.05, d.mesh.position.y + d.vy * delta);
        d.mesh.position.z += d.vz * delta;
        d.mesh.rotation.x += d.rx * delta;
        d.mesh.rotation.z += d.rz * delta;
      }
      fx.light.intensity = 7.5 * Math.max(0, 1 - t / 0.85);
      if (t >= fx.dur) this._deactivateBlast(fx);
    }
  }

  // v3.74 gate warning: zombie is gate se aa raha hai
  warnGate(i) {
    if (this.gates && this.gates[i]) this.gates[i].warnT = 2.6;
  }

  // v3.81 STEP 3 — BOSS BREACH: boss pehli baar gate ki deewaar tod ke
  // ghusta hai. Daant/lintel/salaiyaan/malba andar ki taraf ud ke girte
  // hain, deewaar ke dono tukde bahar sarak ke gap 2.1m se ~4.3m chauda
  // ho jata hai, dhool ka gubbaar uthta hai. Gap us match ke liye bada
  // hi rehta hai (boss ne tod diya); restart par resetBossBreach()
  // deewaar wapas bana deta hai. Player wali invisible wall naye gap
  // ke hisaab se chaudi ho jati hai — player phir bhi bahar nahi ja sakta.
  breakGate(i) {
    const g = this.gates && this.gates[i];
    if (!g || g.broken) return false;
    g.broken = true;
    this._breachDebris = this._breachDebris || [];
    this._breachDust = this._breachDust || [];
    const widen = 1.1; // har taraf itna aur gap
    for (const seg of g.wallSegs) {
      const newLen = seg.len - widen;
      const newMid = seg.mid + seg.side * (widen / 2);
      if (g.horiz) { seg.mesh.scale.x = newLen / seg.len; seg.mesh.position.x = newMid; seg.obs.x = newMid; seg.obs.width = newLen; }
      else { seg.mesh.scale.z = newLen / seg.len; seg.mesh.position.z = newMid; seg.obs.z = newMid; seg.obs.depth = newLen; }
    }
    if (g.horiz) g.playerWallObs.width = (1.05 + widen) * 2;
    else g.playerWallObs.depth = (1.05 + widen) * 2;
    for (const cp of g.caveParts) {
      if (cp.side === 0) { // chhat/farsh chauda karo taaki kinare na dikhen
        if (g.horiz) cp.mesh.scale.x = 1.55; else cp.mesh.scale.z = 1.55;
      } else if (g.horiz) cp.mesh.position.x += cp.side * (widen + 0.25);
      else cp.mesh.position.z += cp.side * (widen + 0.25);
    }
    // toote hisse andar ki taraf udte hain
    for (const m of g.breakables) {
      const hgt = (m.geometry && m.geometry.parameters && m.geometry.parameters.height) || 0.4;
      // bade tukde (daant/lintel) side me giren, boss ke saamne nahi —
      // pehle andar ud ke boss ko dhak dete the (screenshot me pakda)
      const alongOff = g.horiz ? (m.position.x - g.x) : (m.position.z - g.z);
      const sideSign = alongOff >= 0 ? 1 : -1;
      const big = hgt > 1.2;
      const inward = big ? 0.7 + Math.random() * 0.9 : 1.6 + Math.random() * 2.4;
      const sideways = big ? sideSign * (1.8 + Math.random() * 1.4) : (Math.random() - 0.5) * 1.8;
      this._breachDebris.push({
        mesh: m, restY: Math.min(0.4, hgt * 0.28),
        vx: g.ix * inward + (g.horiz ? sideways : (Math.random() - 0.5) * 0.8),
        vy: big ? 0.3 + Math.random() * 0.7 : 1.0 + Math.random() * 2.0,
        vz: g.iz * inward + (g.horiz ? (Math.random() - 0.5) * 0.8 : sideways),
        rx: (Math.random() - 0.5) * (big ? 3.2 : 7),
        rz: (Math.random() - 0.5) * (big ? 3.2 : 7),
        settled: false
      });
    }
    // chhote tukde aur (malba udta dikhe)
    if (!this._breachChunkMat) {
      this._breachChunkMat = new THREE.MeshStandardMaterial({ color: 0x4b5766, roughness: 0.97 });
      this._breachChunkGeo = new THREE.BoxGeometry(1, 1, 1);
    }
    for (let k = 0; k < 26; k++) {
      const sz = 0.12 + Math.random() * 0.34;
      const m = new THREE.Mesh(this._breachChunkGeo, this._breachChunkMat);
      m.scale.set(sz, sz * (0.5 + Math.random() * 0.7), sz * 0.8);
      const along = (Math.random() - 0.5) * 3.4;
      m.position.set(
        g.x + (g.horiz ? along : (Math.random() - 0.5) * 0.8),
        0.4 + Math.random() * 3.6,
        g.z + (g.horiz ? (Math.random() - 0.5) * 0.8 : along));
      m.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      m.castShadow = true;
      this.scene.add(m);
      this._breachDebris.push({
        mesh: m, extra: true, restY: sz * 0.3,
        vx: g.ix * (2.6 + Math.random() * 4.2) + (Math.random() - 0.5) * 2.2,
        vy: 1.6 + Math.random() * 3.0,
        vz: g.iz * (2.6 + Math.random() * 4.2) + (Math.random() - 0.5) * 2.2,
        rx: (Math.random() - 0.5) * 11, rz: (Math.random() - 0.5) * 11,
        settled: false
      });
    }
    // dhool ka gubbaar
    if (!this._dustTex) {
      const cv = document.createElement('canvas'); cv.width = cv.height = 128;
      const ctx = cv.getContext('2d');
      const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
      grad.addColorStop(0, 'rgba(150,142,130,0.55)');
      grad.addColorStop(0.55, 'rgba(128,120,110,0.28)');
      grad.addColorStop(1, 'rgba(140,132,120,0)');
      ctx.fillStyle = grad; ctx.fillRect(0, 0, 128, 128);
      this._dustTex = new THREE.CanvasTexture(cv);
    }
    for (let k = 0; k < 14; k++) {
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this._dustTex, transparent: true, depthWrite: false, opacity: 0
      }));
      const along = (Math.random() - 0.5) * 3.8;
      spr.position.set(
        g.x + (g.horiz ? along : g.ix * Math.random() * 1.6),
        0.5 + Math.random() * 3.4,
        g.z + (g.horiz ? g.iz * Math.random() * 1.6 : along));
      this.scene.add(spr);
      this._breachDust.push({
        spr, t: -Math.random() * 0.35, dur: 1.5 + Math.random() * 1.1,
        vx: g.ix * (0.7 + Math.random() * 1.3), vy: 0.35 + Math.random() * 0.6,
        vz: g.iz * (0.7 + Math.random() * 1.3),
        size: 1.1 + Math.random() * 1.5
      });
    }
    if (this.warnGate) this.warnGate(i);
    return true;
  }

  // Skip dabane par: malba turant gira hua, dhool gayab, gap bada.
  finishBossBreach(i) {
    const g = this.gates && this.gates[i];
    if (!g) return;
    if (!g.broken) this.breakGate(i);
    for (let k = 0; k < 90; k++) this._updateBreach(1 / 30);
    if (this._breachDust) for (const d of this._breachDust) this.scene.remove(d.spr);
    this._breachDust = [];
  }

  // Restart: deewaar wapas jaisi thi (gap patla, daant/salaiyaan apni jagah)
  resetBossBreach() {
    if (this._breachDebris) {
      for (const d of this._breachDebris) if (d.extra) this.scene.remove(d.mesh);
    }
    this._breachDebris = [];
    if (this._breachDust) for (const d of this._breachDust) this.scene.remove(d.spr);
    this._breachDust = [];
    if (!this.gates) return;
    for (const g of this.gates) {
      if (!g.broken) continue;
      g.broken = false;
      for (const m of g.breakables) {
        if (m.userData._orig) {
          m.position.copy(m.userData._orig.p);
          m.rotation.copy(m.userData._orig.r);
        }
        m.visible = true;
      }
      for (const seg of g.wallSegs) {
        seg.mesh.scale.set(1, 1, 1);
        if (g.horiz) { seg.mesh.position.x = seg.mid; seg.obs.x = seg.mid; seg.obs.width = seg.len; }
        else { seg.mesh.position.z = seg.mid; seg.obs.z = seg.mid; seg.obs.depth = seg.len; }
      }
      if (g.horiz) g.playerWallObs.width = 2.1; else g.playerWallObs.depth = 2.1;
      for (const cp of g.caveParts) {
        cp.mesh.scale.set(1, 1, 1);
        if (cp.side !== 0) {
          if (g.horiz) cp.mesh.position.x -= cp.side * 1.35;
          else cp.mesh.position.z -= cp.side * 1.35;
        }
      }
    }
  }

  // v3.96 boss jump land: pairon ke chaaron taraf dhool ka gubbaar
  // (breach wali dust hi reuse, koi naya download/texture nahi).
  spawnDustBurst(x, z, power = 1) {
    this._breachDust = this._breachDust || [];
    if (!this._dustTex) {
      const cv = document.createElement('canvas'); cv.width = cv.height = 128;
      const ctx = cv.getContext('2d');
      const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
      grad.addColorStop(0, 'rgba(150,142,130,0.55)');
      grad.addColorStop(0.55, 'rgba(128,120,110,0.28)');
      grad.addColorStop(1, 'rgba(140,132,120,0)');
      ctx.fillStyle = grad; ctx.fillRect(0, 0, 128, 128);
      this._dustTex = new THREE.CanvasTexture(cv);
    }
    for (let k = 0; k < 16; k++) {
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this._dustTex, transparent: true, depthWrite: false, opacity: 0
      }));
      const a = (k / 16) * Math.PI * 2 + Math.random() * 0.4;
      spr.position.set(x + Math.cos(a) * 0.5, 0.25 + Math.random() * 0.5, z + Math.sin(a) * 0.5);
      this.scene.add(spr);
      this._breachDust.push({
        spr, t: -Math.random() * 0.12, dur: 1.1 + Math.random() * 0.7,
        vx: Math.cos(a) * (1.6 + Math.random() * 1.6) * power,
        vy: 0.5 + Math.random() * 0.8,
        vz: Math.sin(a) * (1.6 + Math.random() * 1.6) * power,
        size: (1.2 + Math.random() * 1.2) * power
      });
    }
  }

  _updateBreach(delta) {
    if (this._breachDebris) {
      for (const d of this._breachDebris) {
        if (d.settled) continue;
        d.vy -= 13.5 * delta;
        d.mesh.position.x += d.vx * delta;
        d.mesh.position.y += d.vy * delta;
        d.mesh.position.z += d.vz * delta;
        d.mesh.rotation.x += d.rx * delta;
        d.mesh.rotation.z += d.rz * delta;
        if (d.mesh.position.y <= d.restY) {
          d.mesh.position.y = d.restY;
          if (Math.abs(d.vy) > 2.2) { d.vy = -d.vy * 0.28; d.vx *= 0.55; d.vz *= 0.55; d.rx *= 0.5; d.rz *= 0.5; }
          else d.settled = true;
        }
      }
    }
    if (this._breachDust) {
      for (let k = this._breachDust.length - 1; k >= 0; k--) {
        const d = this._breachDust[k];
        d.t += delta;
        if (d.t < 0) continue;
        const f = d.t / d.dur;
        if (f >= 1) { this.scene.remove(d.spr); this._breachDust.splice(k, 1); continue; }
        d.spr.position.x += d.vx * delta;
        d.spr.position.y += d.vy * delta;
        d.spr.position.z += d.vz * delta;
        const sc = d.size * (0.55 + f * 1.7);
        d.spr.scale.set(sc, sc * 0.82, 1);
        d.spr.material.opacity = 0.34 * Math.sin(Math.PI * Math.min(1, f * 1.12));
      }
    }
  }

  // v3.60 — APOCALYPSE SKY REDESIGN. Cloud SPRITES REMOVED entirely:
  // huge billboards near the map were the dark polygon shape, and they
  // appeared to move/hide/show with the camera. Clouds now live INSIDE
  // the sky-dome shader (3D fbm noise on the view direction), so they
  // cover every direction, sit at infinity, never change position when
  // the camera moves, and only drift slowly with time. Moon is in the
  // shader too, dimmed by cloud density (behind the clouds). No stars.
  initSky() {
    this.skyUniforms = {
      uFlash: { value: 0 },
      uTime: { value: 0 },
      uBoltAz: { value: new THREE.Vector2(0, -1) },
      uBoltH: { value: 0.6 } // v3.66 bolt top ki unchai (sin elevation) — cloud glow wahi
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec3 vDir;
        uniform float uFlash;
        uniform float uTime;
        uniform vec2 uBoltAz;
        uniform float uBoltH;

        float hash(vec3 p) {
          p = fract(p * 0.3183099 + vec3(0.1, 0.17, 0.13));
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }
        float noise(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x),
                mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
            mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
                mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
            f.z);
        }
        float fbm(vec3 p) {
          float v = 0.0;
          float a = 0.55;
          for (int i = 0; i < 5; i++) {
            v += a * noise(p);
            p = p * 2.03 + vec3(11.3, 7.1, 5.7);
            a *= 0.55;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vDir);
          float h = clamp(dir.y, -0.08, 1.0);

          // Base apocalypse gradient: smoky horizon -> storm grey-blue
          // -> near-black zenith.
          vec3 horizon = vec3(0.17, 0.145, 0.14);
          vec3 mid     = vec3(0.085, 0.095, 0.125);
          vec3 zenith  = vec3(0.04, 0.05, 0.075);
          vec3 col = mix(horizon, mid, smoothstep(0.0, 0.30, h));
          col = mix(col, zenith, smoothstep(0.28, 0.85, h));

          // Orange-red glow of a distant burning city all around the
          // horizon, stronger on one side.
          vec2 horizDir = normalize(dir.xz + vec2(0.0001));
          float side = 0.55 + 0.45 * max(dot(horizDir, normalize(vec2(-0.7, -0.7))), 0.0);
          float band = pow(clamp(1.0 - abs(h - 0.015) / 0.17, 0.0, 1.0), 2.0);
          col += vec3(0.45, 0.16, 0.045) * band * side;
          col += vec3(0.20, 0.07, 0.02) * pow(clamp(1.0 - h / 0.42, 0.0, 1.0), 2.0) * side;

          // Moon behind the clouds: pale disc + halo, added BEFORE the
          // cloud layer and dimmed by it below.
          vec3 moonDir = normalize(vec3(25.0, 40.0, 20.0));
          float md = dot(dir, moonDir);
          float moonDisc = smoothstep(0.99855, 0.99895, md);
          float moonHalo = pow(max(md, 0.0), 220.0) * 0.35 + pow(max(md, 0.0), 24.0) * 0.10;
          vec3 moonCol = vec3(0.82, 0.87, 0.96) * (moonDisc * 0.75 + moonHalo);

          // Storm clouds: two fbm layers sampled on the direction
          // (seamless on the sphere, fixed in the sky). Slow time drift
          // only — camera movement cannot move or hide them.
          vec3 drift = vec3(uTime * 0.006, 0.0, uTime * 0.0025);
          float n1 = fbm(dir * 3.1 + drift);
          float n2 = fbm(dir * 6.4 - drift * 1.7 + vec3(4.7));
          float cover = n1 * 0.72 + n2 * 0.42;
          float density = smoothstep(0.42, 0.78, cover);
          // Clouds thin out right at the horizon into the smoke haze,
          // but stay present in every direction.
          float horizonFade = smoothstep(-0.02, 0.16, h);
          density *= mix(0.45, 1.0, horizonFade);

          // Cloud shading: dark storm bases, lighter billowing tops,
          // warm underlight near the burning horizon.
          float billow = smoothstep(0.35, 0.95, n2 + (n1 - 0.5) * 0.6);
          vec3 cloudDark = vec3(0.10, 0.11, 0.14);
          vec3 cloudLit  = vec3(0.24, 0.26, 0.32);
          vec3 cloudCol = mix(cloudDark, cloudLit, billow);
          cloudCol += vec3(0.30, 0.10, 0.03) * band * side * (1.0 - billow);

          // Lightning flash: strongest around the bolt azimuth and
          // inside the cloud layer, plus a general sky lift.
          // v3.64 (Zakariya): baadalon ke ANDAR chamak — bolt ke
          // aas-paas clouds internally light up (tight bright core
          // around the strike, density-weighted so thick cloud glows
          // most), phir flash seq ke saath andhera wapas.
          float azDot = max(dot(horizDir, uBoltAz), 0.0);
          float azGlow = pow(azDot, 2.5);
          float azCore = pow(azDot, 10.0);
          // v3.66: glow band bolt ke top par (baadalon ke andar jahan
          // se bijli nikalti hai), purana 0.26 bahut neeche tha.
          float hBand = exp(-pow((h - uBoltH) / 0.26, 2.0));
          float flashHere = uFlash * (0.35 + 0.85 * azGlow);
          cloudCol += vec3(0.30, 0.34, 0.48) * flashHere * (0.35 + 0.65 * density);
          cloudCol += vec3(0.62, 0.68, 0.90) * uFlash * azCore * hBand * (0.25 + 0.95 * density);
          cloudCol += vec3(0.38, 0.43, 0.62) * uFlash * azGlow * hBand * density * 0.8;
          col += vec3(0.20, 0.24, 0.38) * flashHere * (0.25 + 0.75 * pow(1.0 - h, 2.0));
          col += vec3(0.30, 0.35, 0.55) * uFlash * azCore * hBand;

          // Moon sits behind clouds: cloud density covers it.
          col += moonCol * (1.0 - density * 0.88);
          col = mix(col, cloudCol, density * 0.92);

          gl_FragColor = vec4(col, 1.0);
        }`
    });
    // v3.61 BLACK SHAPE FIX: dome radius was 120 with camera far=140,
    // centred on origin — near the map edge the far side of the dome
    // (120+32=152) crossed the far plane and got CLIPPED, leaving a
    // huge black polygon hole in the sky. Dome now radius 90 and
    // follows the camera every frame, so it can never clip.
    const dome = new THREE.Mesh(new THREE.SphereGeometry(90, 32, 18), skyMat);
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    this._skyDome = dome;
    this.scene.add(dome);
    this.clouds = null; // v3.60 sprites gone — shader clouds only

    // Lightning bolt group (rebuilt per strike, hidden between).
    this._boltGroup = new THREE.Group();
    this._boltGroup.visible = false;
    this._boltGroup.renderOrder = -5;
    this.scene.add(this._boltGroup);

    this._nextLightning = 4 + Math.random() * 4; // v3.61 first strike jaldi (4-8s)
    this._flashSeq = null;
    this._flashStart = 0;
    this._skyTime = 0;
    this._baseAmbient = this.ambientLight ? this.ambientLight.intensity : 1.2;
    this._baseHemi = this.hemiLight ? this.hemiLight.intensity : 0.55;
    this._baseMoon = this.moonLight ? this.moonLight.intensity : 1.2;
  }

  // Jagged branching bolt as additive ribbons (LineBasicMaterial
  // linewidth is ignored on most GPUs, so build triangle strips).
  _buildBolt(force) {
    while (this._boltGroup.children.length) {
      const ch = this._boltGroup.children.pop();
      ch.geometry.dispose(); ch.material.dispose();
      this._boltGroup.remove(ch);
    }
    // v3.60: strike mostly in front of where the player is looking
    // (random offset), so it is clearly seen from the ground.
    let ang = Math.random() * Math.PI * 2;
    const cam = window.game && window.game.camera;
    if (cam) {
      const fwd = new THREE.Vector3();
      cam.getWorldDirection(fwd);
      ang = Math.atan2(fwd.z, fwd.x) + (Math.random() - 0.5) * 0.9; // v3.62 door bolt frame me dikhe
    }
    // v3.64 DISTANCE TIERS (Zakariya approved plan): zyadatar door,
    // kabhi beech, bahut kam paas. Bolt hamesha baadalon se shuru
    // hokar door zameen/horizon tak — map ke just upar se nahi.
    // Door = patli halki lakeer + der se goonj; paas = moti tez
    // lakeer + turant kadak. Sound tier bhi yahi decide hota hai.
    const roll = Math.random();
    const tier = (force && force.tier) || (roll < 0.60 ? 'far' : roll < 0.90 ? 'mid' : 'near');
    this._boltTier = tier;
    // v3.65 tiers visually saaf alag — FAR horizon ke bilkul paas
    // patli lakeer, NEAR map ke paas unchi moti tez, MID beech me.
    // v3.66 (Zakariya: bijli aasmaan ke ekdum upar se nikalti nahi
    // dikh rahi, hawa me float karti hai, map ke just thoda upar
    // height se shuru hoti hai): topY bahut uncha — bolt ka top
    // baadalon ke ANDAR ghusa hua (far ~35-40deg unchai par, frame
    // ke upar tak), top dikhta hi nahi, lakeer baadalon se nikal
    // kar door zameen tak aati hai. Distance tiers waisi hi.
    const T = {
      far:  { rad: 87 + Math.random() * 2,  topY: 62 + Math.random() * 10, botY: 0,
              core: 0.10, inner: 0.28, glow: 0.60, glowOp: 0.08, flash: 0.45 },
      mid:  { rad: 72 + Math.random() * 6,  topY: 66 + Math.random() * 10, botY: 0,
              core: 0.24, inner: 0.62, glow: 1.30, glowOp: 0.11, flash: 0.85 },
      near: { rad: 44 + Math.random() * 10, topY: 70 + Math.random() * 12, botY: 0,
              core: 0.50, inner: 1.25, glow: 2.30, glowOp: 0.14, flash: 1.20 }
    }[tier];
    this._flashScale = T.flash;
    const rad = T.rad;
    if (this.skyUniforms) {
      this.skyUniforms.uBoltAz.value.set(Math.cos(ang), Math.sin(ang));
      // Cloud-glow band bolt top ki unchai par (sin of elevation).
      this.skyUniforms.uBoltH.value = T.topY / Math.hypot(rad, T.topY);
    }
    const cx = cam ? cam.position.x : 0, cz = cam ? cam.position.z : 0;
    // v3.66 CLOUD-TO-CLOUD (Zakariya: har bijli neeche nahi girti,
    // kuch baadalon ke beech kadakti hain): ~1/3 strikes zameen tak
    // nahi jaati — aasmaan me ek baadal se dusre tak tedhi lakeer,
    // dono sire baadalon me ghule hue, andar chamak ke saath.
    const c2c = force && force.c2c !== undefined ? force.c2c : Math.random() < 0.32;
    this._boltC2C = c2c;
    const segs = 26; // v3.66 lambi bolt (baadalon se zameen tak)
    const pts = [];
    if (c2c) {
      const radC = tier === 'near' ? 52 + Math.random() * 8 : 76 + Math.random() * 10;
      const spread = 0.34 + Math.random() * 0.28;
      const y0 = 56 + Math.random() * 16, y1 = 56 + Math.random() * 16;
      const sag = -7 + Math.random() * 9;
      if (this.skyUniforms) {
        const yAvg = (y0 + y1) / 2;
        this.skyUniforms.uBoltH.value = yAvg / Math.hypot(radC, yAvg);
      }
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const a = ang - spread + spread * 2 * t;
        const p = new THREE.Vector3(
          cx + Math.cos(a) * radC,
          y0 + (y1 - y0) * t + Math.sin(t * Math.PI) * sag,
          cz + Math.sin(a) * radC);
        if (i > 0 && i < segs) {
          const jitter = 2.6 * Math.sin(t * Math.PI);
          p.x += (Math.random() - 0.5) * jitter * 2;
          p.y += (Math.random() - 0.5) * jitter * 1.6;
          p.z += (Math.random() - 0.5) * jitter * 2;
        }
        pts.push(p);
      }
    } else {
      const top = new THREE.Vector3(cx + Math.cos(ang) * rad, T.topY, cz + Math.sin(ang) * rad);
      const bottom = new THREE.Vector3(
        top.x + (Math.random() - 0.5) * 6, T.botY,
        top.z + (Math.random() - 0.5) * 8);
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const p = top.clone().lerp(bottom, t);
        if (i > 0 && i < segs) {
          const jitter = 3.4 * Math.sin(t * Math.PI); // v3.66 lambi bolt par tedhi-medhi lakeer
          p.x += (Math.random() - 0.5) * jitter * 2;
          p.z += (Math.random() - 0.5) * jitter * 2;
        }
        pts.push(p);
      }
    }
    const ribbon = (points, width, opacity, endFade) => {
      const pos = [];
      const idx = [];
      const side = new THREE.Vector3(-Math.sin(ang), 0, Math.cos(ang));
      points.forEach((p, i) => {
        // v3.66: top baadalon me ghulta hua (width top par ~0) —
        // kata hua kinara/float wala look nahi, lakeer cloud se
        // nikalti hui lagti hai.
        let topFade = Math.min(1, i / (points.length * 0.30));
        // Cloud-to-cloud: dusra sira bhi baadal me ghulta hua.
        if (endFade) topFade = Math.min(topFade,
          (points.length - 1 - i) / (points.length * 0.30));
        const w = width * (1 - (i / points.length) * 0.55) * (0.02 + 0.98 * Math.max(0, topFade));
        pos.push(p.x - side.x * w, p.y, p.z - side.z * w);
        pos.push(p.x + side.x * w, p.y, p.z + side.z * w);
        if (i > 0) {
          const a = (i - 1) * 2;
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xdfe9ff, transparent: true, opacity,
        blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true,
        side: THREE.DoubleSide, fog: false
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = -5;
      this._boltGroup.add(mesh);
      return mat;
    };
    // v3.64: saaf lakeer — blur/glow sheath bahut kam, tier ke hisaab
    // se width (door patli, paas moti).
    this._boltMats = [
      ribbon(pts, T.core, 1.0, c2c),
      ribbon(pts, T.inner, 0.65, c2c),
      ribbon(pts, T.glow, T.glowOp, c2c)
    ];
    // 2-3 branches splitting off the main channel.
    const branches = 2 + (Math.random() < 0.6 ? 1 : 0);
    for (let b = 0; b < branches; b++) {
      const startIdx = 6 + Math.floor(Math.random() * 11); // v3.66 lambi bolt ke beech se
      const start = pts[startIdx].clone();
      const bpts = [start];
      const dir = new THREE.Vector3((Math.random() - 0.5) * 1.6, -1, (Math.random() - 0.5) * 1.6);
      const blen = c2c ? 3 + Math.floor(Math.random() * 3)
        : 5 + Math.floor(Math.random() * 4); // c2c branches chhoti, zameen ki taraf nahi
      let cur = start.clone();
      for (let i = 1; i <= blen; i++) {
        cur = cur.clone().add(dir.clone().multiplyScalar(2.0 + Math.random() * 1.4));
        cur.x += (Math.random() - 0.5) * 2.4;
        cur.z += (Math.random() - 0.5) * 2.4;
        bpts.push(cur.clone());
      }
      this._boltMats.push(ribbon(bpts, T.core * 0.8, 0.85));
      this._boltMats.push(ribbon(bpts, T.inner * 0.9, 0.10));
    }
    this._boltBaseOpacity = this._boltMats.map(m => m.opacity);
  }

  _triggerLightning(force) {
    this._buildBolt(force);
    this._boltGroup.visible = true;
    const seq = [[0, 1.0], [0.14, 0.45], [0.26, 1.0], [0.48, 0.55], [0.66, 0.9], [0.92, 0.35], [1.25, 0.0]];
    this._flashSeq = seq;
    this._flashStart = this._skyTime;
    // v3.64: garaj ka delay doori ke hisaab se — paas turant kadak,
    // door der se goonj (asli toofan jaisa mel).
    const tier = this._boltTier || 'far';
    // Cloud-to-cloud upar door kadakti hai — goonj der se, kadak nahi.
    const delay = this._boltC2C ? 800 + Math.random() * 900
      : tier === 'near' ? 80 + Math.random() * 170
      : tier === 'mid' ? 700 + Math.random() * 500
      : 1400 + Math.random() * 800;
    const soundTier = this._boltC2C && tier === 'near' ? 'mid' : tier;
    setTimeout(() => {
      if (window.soundEngine && window.soundEngine.playThunder) {
        window.soundEngine.playThunder(soundTier);
      }
    }, delay);
  }

  // v3.84 STEP 4 intro: ek pakki bijli + garaj intro ke dauraan
  // (Zakariya: baadal/aasmaan, bijli kadakti awaaz ke saath, jala
  // sheher — mahaul bane). Mid tier: bolt camera ke saamne sheher
  // ke peeche baadalon se zameen tak, garaj ~1s baad asal recording.
  triggerIntroLightning() {
    this._triggerLightning({ tier: 'mid', c2c: false });
    const r = Math.random();
    this._nextLightning = this._skyTime + (r < 0.5 ? 10 + Math.random() * 8 : 18 + Math.random() * 14);
  }

  _updateSky(delta) {
    if (!this.skyUniforms) return;
    this._skyTime += delta;
    // v3.61: sky dome camera ke saath chalta hai (far-plane clip = black shape)
    const _cam = window.game && window.game.camera;
    if (_cam && this._skyDome) this._skyDome.position.copy(_cam.position);

    this.skyUniforms.uTime.value = this._skyTime; // slow cloud drift

    let flash = 0;
    if (this._flashSeq) {
      const t = this._skyTime - this._flashStart;
      const seq = this._flashSeq;
      if (t >= seq[seq.length - 1][0]) {
        this._flashSeq = null;
        if (this._boltGroup) this._boltGroup.visible = false;
      } else {
        for (let i = 0; i < seq.length - 1; i++) {
          if (t >= seq[i][0] && t < seq[i + 1][0]) {
            const k = (t - seq[i][0]) / (seq[i + 1][0] - seq[i][0]);
            flash = seq[i][1] + (seq[i + 1][1] - seq[i][1]) * k;
            break;
          }
        }
      }
    } else if (this._skyTime >= this._nextLightning) {
      this._triggerLightning();
      // v3.61 professional random interval: kabhi jaldi, kabhi der,
      // fixed/predictable nahi, pareshan bhi nahi.
      const r = Math.random();
      const gap = r < 0.5 ? 8 + Math.random() * 8
        : r < 0.85 ? 16 + Math.random() * 14
        : 30 + Math.random() * 18;
      this._nextLightning = this._skyTime + gap;
    }

    // v3.64: flash ki taakat bhi tier se — door halki, paas tez.
    const fs = flash * (this._flashScale || 0.55);
    this.skyUniforms.uFlash.value = fs;
    if (this._boltMats && this._boltGroup.visible) {
      this._boltMats.forEach((m, i) => { m.opacity = Math.min(1, this._boltBaseOpacity[i] * flash * 1.15); });
    }
    if (this.ambientLight) this.ambientLight.intensity = this._baseAmbient + fs * 0.55;
    if (this.hemiLight) this.hemiLight.intensity = this._baseHemi + fs * 0.8;
    if (this.moonLight) this.moonLight.intensity = this._baseMoon + fs * 1.0;
  }

  initAtmosphereParticles() {
    // Subtle night ash/rain embers floating in the spotlight
    const particleCount = 200;
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(particleCount * 3);

    for (let i = 0; i < particleCount * 3; i += 3) {
      positions[i] = (Math.random() - 0.5) * 60;
      positions[i + 1] = Math.random() * 12;
      positions[i + 2] = (Math.random() - 0.5) * 60;
    }

    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const material = new THREE.PointsMaterial({
      color: 0x00e5ff,
      size: 0.1,
      transparent: true,
      opacity: 0.45
    });

    this.particles = new THREE.Points(geometry, material);
    this.scene.add(this.particles);
  }

  // v3.68 — OUTSIDE CITY. Ruined apocalypse buildings beyond the boundary
  // wall so the arena sits inside a burnt city instead of floating in sky.
  // Two rings (near detailed, far silhouettes), procedural canvas facades
  // in the map's own palette, fire-lit windows, smoke, rubble and outside
  // ground. All merged into a handful of draw calls; no collision, no
  // shadow, not shootable (built after collectShootables), no downloads.
  initOutsideCity() {
    // Deterministic RNG so the skyline is the same every load.
    let seed = 1337;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const rr = (a, b) => a + rnd() * (b - a);

    // ---- Facade textures: map + emissive (fire windows only) ----
    const makeFacade = (base, fireChance, style = {}) => {
      const W = 256, H = 512;
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const e = document.createElement('canvas'); e.width = W; e.height = H;
      const x = c.getContext('2d'), ex = e.getContext('2d');
      x.fillStyle = base; x.fillRect(0, 0, W, H);
      ex.fillStyle = '#000'; ex.fillRect(0, 0, W, H);
      // concrete grime: vertical streaks + patches
      for (let i = 0; i < 260; i++) {
        x.fillStyle = `rgba(${24 + rnd() * 36},${32 + rnd() * 38},${44 + rnd() * 42},${0.08 + rnd() * 0.18})`;
        x.fillRect(rnd() * W, rnd() * H, rr(2, 26), rr(8, 90));
      }
      // floor slabs
      const cols = style.cols || 5, rows = style.rows || 11, cw = W / cols, ch = H / rows;
      const fireWindows = [], litWindows = [];
      // style bands: vertical piers / horizontal balcony slabs / plain
      if (style.bands === 'v') { x.fillStyle='rgba(0,0,0,0.28)';
        for (let i=0;i<=cols;i++) x.fillRect(i*cw-3,0,6,H); }
      if (style.bands === 'h') { x.fillStyle='rgba(255,255,255,0.07)';
        for (let i=0;i<=rows;i++) x.fillRect(0,i*ch-2,W,5); }
      for (let r2 = 0; r2 < rows; r2++) {
        x.fillStyle = 'rgba(0,0,0,0.35)'; x.fillRect(0, r2 * ch, W, 2);
        for (let c2 = 0; c2 < cols; c2++) {
          const wf = style.winW || 0.52, hf = style.winH || 0.58;
          const wx = c2 * cw + cw * (1 - wf) / 2, wy = r2 * ch + ch * (1 - hf) / 2;
          const ww = cw * wf, wh = ch * hf;
          // v3.72 inset frame: dark recess + sill so windows read with depth
          x.fillStyle = 'rgba(0,0,0,0.62)'; x.fillRect(wx-2.5, wy-2.5, ww+5, wh+5);
          x.fillStyle = 'rgba(255,255,255,0.13)'; x.fillRect(wx-3, wy+wh+2, ww+6, 3);
          x.fillStyle = 'rgba(0,0,0,0.45)'; x.fillRect(wx-3, wy-4, ww+6, 2.5);
          const roll = rnd();
          if (roll < fireChance) { // burning room: dark interior, real flame shapes
            fireWindows.push({ u:(wx+ww/2)/W, vTop:wy/H, wFrac:ww/W, hFrac:wh/H });
            x.fillStyle = '#1a0803'; x.fillRect(wx, wy, ww, wh);
            const g = x.createRadialGradient(wx+ww/2, wy+wh, 2, wx+ww/2, wy+wh, ww*1.15);
            g.addColorStop(0, 'rgba(255,118,28,0.95)');
            g.addColorStop(0.45, 'rgba(230,80,10,0.75)');
            g.addColorStop(1, 'rgba(90,15,0,0.10)');
            x.fillStyle = g; x.fillRect(wx, wy, ww, wh);
            ex.fillStyle = g; ex.fillRect(wx, wy, ww, wh);
            // flame tongues inside the room, bases on the sill
            for (let fi=0; fi<6; fi++) {
              const fx3 = wx + ww*(0.14+0.72*(fi/5)) + rr(-2,2);
              const fh = wh*rr(0.45,0.95), fw2 = ww*rr(0.13,0.22);
              const fg2 = x.createLinearGradient(0, wy+wh, 0, wy+wh-fh);
              fg2.addColorStop(0,'rgba(255,140,38,0.98)');
              fg2.addColorStop(0.5,'rgba(255,115,20,0.92)');
              fg2.addColorStop(1,'rgba(200,40,0,0.25)');
              x.fillStyle = fg2; ex.fillStyle = fg2;
              for (const ctx of [x, ex]) {
                ctx.beginPath();
                ctx.moveTo(fx3, wy+wh-fh);
                ctx.bezierCurveTo(fx3+fw2, wy+wh-fh*0.55, fx3+fw2*0.8, wy+wh-fh*0.2, fx3+fw2*0.55, wy+wh);
                ctx.lineTo(fx3-fw2*0.55, wy+wh);
                ctx.bezierCurveTo(fx3-fw2*0.8, wy+wh-fh*0.2, fx3-fw2, wy+wh-fh*0.55, fx3, wy+wh-fh);
                ctx.fill();
              }
            }
            // embers + broken mullion cross over the fire
            x.fillStyle='rgba(255,155,65,0.9)';
            for (let ei=0;ei<7;ei++) x.fillRect(wx+rnd()*ww, wy+wh*rnd()*0.7, 1.6, 1.6);
            x.fillStyle='rgba(10,5,2,0.85)';
            x.fillRect(wx+ww/2-1, wy, 2, wh); x.fillRect(wx, wy+wh*0.45, ww, 2);
            // soot above the fire window
            x.fillStyle = 'rgba(0,0,0,0.34)';
            x.beginPath(); x.moveTo(wx, wy); x.lineTo(wx + ww, wy);
            x.lineTo(wx + ww * 0.68, wy - ch * 0.42); x.lineTo(wx + ww * 0.32, wy - ch * 0.42);
            x.closePath(); x.fill();
          } else if (roll < fireChance + 0.03) { // cool-white lit window (yellow banned v3.72)
            litWindows.push({ u:(wx+ww/2)/W, vTop:wy/H, wFrac:ww/W, hFrac:wh/H });
            x.fillStyle = '#93a9bc'; x.fillRect(wx, wy, ww, wh);
            ex.fillStyle = '#1c2f42'; ex.fillRect(wx, wy, ww, wh);
          } else { // broken dark window
            x.fillStyle = rnd() < 0.5 ? '#1a2636' : '#2b3c52';
            x.fillRect(wx, wy, ww, wh);
            if (style.boarded && rnd() < 0.35) { x.fillStyle='rgba(96,74,50,0.9)';
              x.fillRect(wx, wy+wh*0.25, ww, 3); x.fillRect(wx, wy+wh*0.65, ww, 3); }
            if (rnd() < 0.4) { // cracked shard highlight
              x.fillStyle = 'rgba(120,150,180,0.20)';
              x.beginPath(); x.moveTo(wx, wy + wh); x.lineTo(wx + ww * rnd(), wy);
              x.lineTo(wx + ww, wy + wh); x.closePath(); x.fill();
            }
          }
          x.strokeStyle = 'rgba(0,0,0,0.6)'; x.lineWidth = 2;
          x.strokeRect(wx, wy, ww, wh);
        }
      }
      // cracks
      x.strokeStyle = 'rgba(0,0,0,0.5)'; x.lineWidth = 1.5;
      for (let i = 0; i < 7; i++) {
        let px = rnd() * W, py = rnd() * H * 0.5;
        x.beginPath(); x.moveTo(px, py);
        for (let s = 0; s < 6; s++) { px += rr(-16, 16); py += rr(14, 42); x.lineTo(px, py); }
        x.stroke();
      }
      // burnt top edge
      const tg = x.createLinearGradient(0, 0, 0, 70);
      tg.addColorStop(0, 'rgba(0,0,0,0.55)'); tg.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = tg; x.fillRect(0, 0, W, 70);
      const map = new THREE.CanvasTexture(c);
      map.encoding = THREE.sRGBEncoding; map.anisotropy = this._maxAniso;
      const emissiveMap = new THREE.CanvasTexture(e);
      emissiveMap.encoding = THREE.sRGBEncoding; emissiveMap.anisotropy = this._maxAniso;
      return { map, emissiveMap, fireWindows, litWindows, style };
    };

    // MeshBasicMaterial (like the approved concept): standard material +
    // fog turned the facades into black silhouettes in screenshot check.
    // Colours are baked to match the map's night palette; fog still
    // applies so distance reads correctly.
    // v3.69: brighter facades so buildings read clearly at night;
    // far ring uses the same facade textures (tinted down), not blank grey.
    // v3.71: fewer burning windows in the texture (kuch khidkiyon me aag
    // nahi) so nearly every burning window can carry an animated flame or
    // flickering glow instead of static orange.
    // v3.72: NO yellow/warm facades or lit windows (Zakariya mana kiya tha).
    // v3.73: aag kam khidkiyon me (fireChance 0.10-0.16) — baki khidkiyon
    // me aag nahi; jin me aag hai un par laptein bahar nikalti dikhen.
    const facadeVariants = [
      ['#6d7f94', 0.13, { cols:5, rows:11 }],
      ['#707a88', 0.11, { cols:4, rows:9, winW:0.46, winH:0.66, boarded:true }],
      ['#5f7f88', 0.15, { cols:6, rows:13, winW:0.58, winH:0.5, bands:'h' }],
      ['#718294', 0.10, { cols:4, rows:8, winW:0.62, winH:0.62, bands:'v' }],
      ['#5a6d84', 0.14, { cols:7, rows:14, winW:0.5, winH:0.48 }],
      ['#7d8a99', 0.12, { cols:5, rows:10, winW:0.44, winH:0.72, boarded:true }],
      ['#687785', 0.16, { cols:6, rows:11, winW:0.66, winH:0.44, bands:'h' }],
      ['#6e7082', 0.10, { cols:4, rows:12, winW:0.48, winH:0.56, bands:'v' }]
    ].map(([base, fire, style]) => makeFacade(base, fire, style));
    const facadeMats = facadeVariants.map(v =>
      new THREE.MeshBasicMaterial({ map: v.map, fog: false }));
    const farMats = facadeVariants.map(v =>
      new THREE.MeshBasicMaterial({ map: v.map, color: 0x8d9cae, fog: false }));
    const roofMat = new THREE.MeshBasicMaterial({ color: 0x2a3648, fog: false });
    // v3.72 depth: side walls darker tinted facade, front full brightness
    const facadeSideMats = facadeVariants.map(v =>
      new THREE.MeshBasicMaterial({ map: v.map, color: 0x8296ad, fog: false }));
    const farSideMats = facadeVariants.map(v =>
      new THREE.MeshBasicMaterial({ map: v.map, color: 0x5a6e84, fog: false }));
    const ledgeMat = new THREE.MeshBasicMaterial({ color: 0x4a5a6e, fog: false });
    ledgeMat.color.convertSRGBToLinear();
    facadeSideMats.concat(farSideMats).forEach(m => m.color.convertSRGBToLinear());
    const sideMatOf = new Map();
    facadeMats.forEach((m, i) => sideMatOf.set(m, facadeSideMats[i]));
    farMats.forEach((m, i) => sideMatOf.set(m, farSideMats[i]));
    const poleDarkMat = new THREE.MeshBasicMaterial({ color: 0x1a222e, fog: false });
    // v3.71: basic-material colours are treated as linear and brightened
    // on output — roof slabs/poles rendered light grey (the grey border
    // along building tops). Convert so hex = what you see.
    [roofMat, poleDarkMat].forEach(m => m.color.convertSRGBToLinear());
    farMats.forEach(m => m.color.convertSRGBToLinear());

    // ---- Merge helper: transformed boxes -> one geometry per material ----
    const buckets = new Map();
    const pushBox = (mat, w, h, d, px, py, pz, rotY = 0, tiltZ = 0) => {
      if (!buckets.has(mat)) buckets.set(mat, []);
      const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
      // v3.72: facade boxes split by face — front bright, sides darker,
      // top roof colour — so buildings have depth, chapti nahi lagti.
      if (sideMatOf.has(mat)) {
        const m4 = new THREE.Matrix4()
          .makeRotationFromEuler(new THREE.Euler(0, rotY, tiltZ))
          .setPosition(px, py, pz);
        const nor0 = g.attributes.normal;
        const groups = new Map();
        for (let f = 0; f < nor0.count; f += 3) {
          const ny = nor0.getY(f), nz = nor0.getZ(f);
          const fm = ny > 0.9 ? roofMat : (nz > 0.9 ? mat : sideMatOf.get(mat));
          if (!groups.has(fm)) groups.set(fm, []);
          groups.get(fm).push(f);
        }
        groups.forEach((faces, fm) => {
          const n = faces.length * 3;
          const sub = new THREE.BufferGeometry();
          for (const name of ['position', 'normal', 'uv']) {
            const src = g.attributes[name], item = src.itemSize;
            const arr = new Float32Array(n * item);
            faces.forEach((f, fi) => {
              for (let k = 0; k < 3; k++)
                for (let j = 0; j < item; j++)
                  arr[(fi * 3 + k) * item + j] = src.array[(f + k) * item + j];
            });
            sub.setAttribute(name, new THREE.BufferAttribute(arr, item));
          }
          sub.applyMatrix4(m4);
          if (!buckets.has(fm)) buckets.set(fm, []);
          buckets.get(fm).push(sub);
        });
        g.dispose();
        return;
      }
      // v3.71: roof face must not show the facade texture — that read as a
      // grey/sky border along the top edge of some buildings. Sample the
      // burnt-dark top strip of the facade canvas for upward faces.
      {
        const nor = g.attributes.normal, uvA = g.attributes.uv;
        for (let vi = 0; vi < nor.count; vi++) {
          if (nor.getY(vi) > 0.9) uvA.setXY(vi, 0.5, 0.995);
        }
      }
      const m = new THREE.Matrix4()
        .makeRotationFromEuler(new THREE.Euler(0, rotY, tiltZ))
        .setPosition(px, py, pz);
      g.applyMatrix4(m);
      buckets.get(mat).push(g);
    };
    const fireSpots = []; // {x,y,z} for glow sprites + smoke
    const blinkSpots = []; // room lights blinking on/off on facades

    const addBuilding = (px, pz, rotY, far) => {
      // Distinct archetypes so no two buildings read the same.
      const arch = rnd();
      let w, d, h;
      if (far) { w = rr(12, 24); d = rr(10, 16); h = rr(18, 42); }
      else if (arch < 0.25) { w = rr(16, 23); d = rr(10, 15); h = rr(8, 14); }       // low wide slab
      else if (arch < 0.5) { w = rr(8, 11); d = rr(8, 12); h = rr(20, 30); }        // tall narrow tower
      else if (arch < 0.75) { w = rr(11, 16); d = rr(9, 14); h = rr(13, 22); }      // mid block
      else { w = rr(9, 14); d = rr(12, 18); h = rr(10, 18); }                        // deep block
      const tilt = rnd() < 0.10 ? rr(-0.03, 0.03) : 0;
      const vi = Math.floor(rnd() * facadeVariants.length);
      const variant = facadeVariants[vi];
      const mat = far ? farMats[vi] : facadeMats[vi];
      pushBox(mat, w, h, d, px, h / 2 - 0.5, pz, rotY, tilt);
      const cosR = Math.cos(rotY), sinR = Math.sin(rotY);
      // v3.72 cornices/ledges: top + floor bands protrude past the facade
      pushBox(ledgeMat, w + 0.8, 0.5, d + 0.8, px, h - 0.75, pz, rotY, tilt);
      if (h > 13) for (const fy of [0.36, 0.66])
        pushBox(ledgeMat, w + 0.45, 0.3, d + 0.45, px, h * fy, pz, rotY, tilt);
      const local = (lx, ly, lz) => ({
        x: px + lx * cosR + lz * sinR, y: ly, z: pz - lx * sinR + lz * cosR });
      if (!far) {
        // v3.72 side annex: attached lower block breaks the flat slab read
        if (rnd() < 0.45) {
          const aw = rr(3.5, 6.5), ah = h * rr(0.4, 0.72), ad = d * rr(0.6, 0.9);
          const sideSign = rnd() < 0.5 ? -1 : 1;
          const ac = local(sideSign * (w / 2 + aw / 2 - 0.6), 0, rr(-d / 6, d / 6));
          pushBox(mat, aw, ah, ad, ac.x, ah / 2 - 0.5, ac.z, rotY);
          pushBox(ledgeMat, aw + 0.5, 0.35, ad + 0.5, ac.x, ah - 0.7, ac.z, rotY);
        }
        // v3.72 balconies on some buildings: slab + railing bars, aligned
        // to actual window columns/rows of this facade variant.
        if (rnd() < 0.8) {
          const cols2 = variant.style.cols || 5, rows2 = variant.style.rows || 11;
          const hf2 = variant.style.winH || 0.58;
          const nBal = 3 + Math.floor(rnd() * 5);
          for (let bi = 0; bi < nBal; bi++) {
            const bc = Math.floor(rnd() * cols2);
            const br = 1 + Math.floor(rnd() * (rows2 - 2));
            const lx = ((bc + 0.5) / cols2 - 0.5) * w;
            const yB = h - 0.5 - ((br + (1 + hf2) / 2) / rows2) * h;
            if (yB < 3) continue;
            const bw2 = (w / cols2) * 0.98;
            const slab = local(lx, 0, d / 2 + 0.55);
            pushBox(ledgeMat, bw2, 0.2, 1.15, slab.x, yB - 0.12, slab.z, rotY);
            const rail = local(lx, 0, d / 2 + 1.08);
            pushBox(poleDarkMat, bw2, 0.1, 0.09, rail.x, yB + 0.78, rail.z, rotY);
            for (let vb = 0; vb < 6; vb++) {
              const vx = lx - bw2 / 2 + bw2 * (vb / 5);
              const vc = local(vx, 0, d / 2 + 1.08);
              pushBox(poleDarkMat, 0.07, 0.78, 0.07, vc.x, yB + 0.38, vc.z, rotY);
            }
            for (const sgn of [-1, 1]) {
              const sc = local(lx + sgn * bw2 / 2, 0, d / 2 + 0.55);
              pushBox(poleDarkMat, 0.08, 0.1, 1.1, sc.x, yB + 0.78, sc.z, rotY);
            }
          }
        }
        // Roof variety: setback floor / water tank / antenna / broken slab / parapet
        const roofKind = rnd();
        if (roofKind < 0.3) { // setback top floor
          const sw = w * rr(0.45, 0.7), sh = rr(2.5, 4.5);
          const c = local(rr(-w / 6, w / 6), 0, rr(-d / 6, d / 6));
          pushBox(mat, sw, sh, d * rr(0.5, 0.75), c.x, h - 0.5 + sh / 2, c.z, rotY);
        } else if (roofKind < 0.5) { // water tank block on legs slab
          const c = local(rr(-w / 4, w / 4), 0, rr(-d / 4, d / 4));
          pushBox(roofMat, 2.6, 3.2, 2.6, c.x, h + 1.1, c.z, rotY + rr(-0.3, 0.3));
        } else if (roofKind < 0.68) { // antenna mast
          const c = local(rr(-w / 3, w / 3), 0, rr(-d / 3, d / 3));
          pushBox(poleDarkMat, 0.16, rr(4, 7), 0.16, c.x, h + 2, c.z, rotY);
          pushBox(poleDarkMat, 1.1, 0.12, 0.12, c.x, h + rr(3, 5), c.z, rotY + rr(0, 1.5));
        } else if (roofKind < 0.86) { // collapsed tilted slab
          const c = local(rr(-w / 5, w / 5), 0, rr(-d / 5, d / 5));
          pushBox(roofMat, w * rr(0.4, 0.65), 0.5, d * rr(0.4, 0.6),
            c.x, h - 0.2, c.z, rotY + rr(-0.25, 0.25), rr(-0.22, 0.22));
        }
        // v3.71: parapet lip removed — the front-only grey bar across the
        // top of some buildings read as a sky/grey border.
        // Fire on (nearly) EVERY burning window of this facade, each with
        // a kind: 'glow' = orange flicker only (door se bhi hilti lage),
        // 'small' = chhoti laptein bahar, 'big' = badi laptein bahar.
        // Flame base sits exactly on that window's sill, on the facade plane.
        if (variant.fireWindows.length) {
          const usable = variant.fireWindows.filter(fw => {
            const yB = h - 0.5 - (fw.vTop + fw.hFrac) * h;
            return yB > 2.5 && yB < h - 2;
          });
          const pool = (usable.length ? usable : variant.fireWindows)
            .slice().sort(() => rnd() - 0.5).slice(0, 10);
          for (const fw of pool) {
            const lx = (fw.u - 0.5) * w;
            const yBottom = h - 0.5 - (fw.vTop + fw.hFrac) * h;
            const winW = fw.wFrac * w, winH = fw.hFrac * h;
            const c = local(lx, yBottom, d / 2);
            const kr = rnd();
            const kind = kr < 0.15 ? 'glow' : (kr < 0.62 ? 'small' : 'big'); // v3.73 kuch hi glow-only
            // v3.72 laptein bahar nikalne ki length vary: thodi / zyada / bahut zyada
            const reach = [0.65, 1.0, 1.45, 2.0][Math.min(3, Math.floor(rnd() * rnd() * 4.6))];
            fireSpots.push({
              x: c.x, y: yBottom, z: c.z, winW, winH, rotY, kind, reach,
              nx: sinR, nz: cosR, tx: cosR, tz: -sinR,
              smoke: kind === 'big' && rnd() < 0.30 // dhuaan sirf kisi-kisi me
            });
          }
        }
        // Blinking room lights on actual lit windows
        if (rnd() < 0.7 && variant.litWindows.length) {
          const lw = variant.litWindows[Math.floor(rnd() * variant.litWindows.length)];
          const lx = (lw.u - 0.5) * w;
          const yC = h - 0.5 - (lw.vTop + lw.hFrac / 2) * h;
          const c = local(lx, yC, d / 2 + 0.25);
          blinkSpots.push({ x: c.x, y: yC, z: c.z, w: lw.wFrac * w, h: lw.hFrac * h });
        }
      } else if (variant.fireWindows.length) {
        // Far ring: flickering glow on a burning window so distant orange
        // windows also move instead of sitting static.
        const farPool = variant.fireWindows.slice().sort(() => rnd() - 0.5).slice(0, 3);
        for (const fw of farPool) {
          const lx = (fw.u - 0.5) * w;
          const yBottom = h - 0.5 - (fw.vTop + fw.hFrac) * h;
          const c = local(lx, yBottom, d / 2);
          fireSpots.push({
            x: c.x, y: yBottom, z: c.z, winW: fw.wFrac * w, winH: fw.hFrac * h,
            rotY, kind: rnd() < 0.7 ? 'small' : 'glow', reach: rr(0.8, 1.6),
            nx: sinR, nz: cosR, tx: cosR, tz: -sinR, smoke: false
          });
        }
      }
    };

    // Two rings around the square arena (boundary wall at 32).
    const ring = (offsetMin, offsetMax, step, far) => {
      for (let side = 0; side < 4; side++) {
        for (let t = -offsetMax; t <= offsetMax; t += step * rr(0.85, 1.2)) {
          if (rnd() < 0.10) continue; // gap: sky/lightning through
          const off = rr(offsetMin, offsetMax);
          let px, pz, rotY;
          if (side === 0) { px = t; pz = -off; rotY = 0; }
          else if (side === 1) { px = t; pz = off; rotY = Math.PI; }
          else if (side === 2) { px = -off; pz = t; rotY = Math.PI / 2; }
          else { px = off; pz = t; rotY = -Math.PI / 2; }
          addBuilding(px, pz, rotY + rr(-0.06, 0.06), far);
        }
      }
    };
    ring(44, 54, 15, false);  // near ring, detailed facades
    ring(68, 84, 19, true);   // far ring, dark silhouettes

    // Rubble just outside the wall + scattered wreckage slabs.
    const rubbleMat = new THREE.MeshBasicMaterial({ color: 0x3d4a5c, fog: false }); rubbleMat.color.convertSRGBToLinear();
    for (let i = 0; i < 90; i++) {
      const side = Math.floor(rnd() * 4), t = rr(-38, 38), off = rr(34.5, 44);
      let px, pz;
      if (side === 0) { px = t; pz = -off; } else if (side === 1) { px = t; pz = off; }
      else if (side === 2) { px = -off; pz = t; } else { px = off; pz = t; }
      const s = rr(0.8, 3.2);
      pushBox(rubbleMat, s, s * rr(0.3, 0.7), s * rr(0.6, 1.2),
        px, s * 0.18, pz, rnd() * Math.PI, rr(-0.15, 0.15));
    }

    // v3.69: street lights outside the wall — poles merged, glow sprites
    // added later; some flicker/blink on-off.
    const poleMat = new THREE.MeshBasicMaterial({ color: 0x243040, fog: false }); poleMat.color.convertSRGBToLinear();
    const streetSpots = [];
    for (let side = 0; side < 4; side++) {
      for (let t = -36; t <= 36; t += 16) {
        const off = 38.5;
        let px, pz, dx, dz;
        if (side === 0) { px = t; pz = -off; dx = 0; dz = 1; }
        else if (side === 1) { px = t; pz = off; dx = 0; dz = -1; }
        else if (side === 2) { px = -off; pz = t; dx = 1; dz = 0; }
        else { px = off; pz = t; dx = -1; dz = 0; }
        pushBox(poleMat, 0.28, 7.5, 0.28, px, 3.75, pz);
        pushBox(poleMat, Math.abs(dx) * 2.2 + 0.28, 0.24, Math.abs(dz) * 2.2 + 0.28,
          px + dx * 1.1, 7.5, pz + dz * 1.1);
        streetSpots.push({ x: px + dx * 2.2, y: 7.35, z: pz + dz * 2.2, blink: rnd() < 0.35 });
      }
    }

    // Build merged meshes (~8 draw calls total).
    buckets.forEach((geos, mat) => {
      let total = 0;
      geos.forEach(g => { total += g.attributes.position.count; });
      const pos = new Float32Array(total * 3);
      const nor = new Float32Array(total * 3);
      const uv = new Float32Array(total * 2);
      let o = 0;
      geos.forEach(g => {
        pos.set(g.attributes.position.array, o * 3);
        nor.set(g.attributes.normal.array, o * 3);
        uv.set(g.attributes.uv.array, o * 2);
        o += g.attributes.position.count;
        g.dispose();
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    });

    // Outside ground so the arena sits on earth, not sky.
    const outGround = new THREE.Mesh(
      new THREE.CircleGeometry(110, 40),
      new THREE.MeshBasicMaterial({ color: 0x232e3d, fog: false })
    );
    outGround.rotation.x = -Math.PI / 2;
    outGround.position.y = -0.06;
    this.scene.add(outGround);

    // ---- Fire glow + smoke sprites ----
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = glowCanvas.height = 128;
    const gx = glowCanvas.getContext('2d');
    const grad = gx.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,150,60,0.85)');
    grad.addColorStop(0.35, 'rgba(240,90,20,0.45)');
    grad.addColorStop(1, 'rgba(255,60,0,0)');
    gx.fillStyle = grad; gx.fillRect(0, 0, 128, 128);
    const glowTex = new THREE.CanvasTexture(glowCanvas);

    const smokeCanvas = document.createElement('canvas');
    smokeCanvas.width = smokeCanvas.height = 128;
    const sx = smokeCanvas.getContext('2d');
    for (let i = 0; i < 26; i++) {
      const bx = 64 + rr(-26, 26), by = 64 + rr(-26, 26), br = rr(14, 34);
      const sg = sx.createRadialGradient(bx, by, 1, bx, by, br);
      sg.addColorStop(0, 'rgba(38,42,52,0.20)');
      sg.addColorStop(1, 'rgba(38,42,52,0)');
      sx.fillStyle = sg;
      sx.beginPath(); sx.arc(bx, by, br, 0, Math.PI * 2); sx.fill();
    }
    const smokeTex = new THREE.CanvasTexture(smokeCanvas);

    // Flame texture: teardrop, orange-red (not yellow blob)
    const flameCanvas = document.createElement('canvas');
    flameCanvas.width = 64; flameCanvas.height = 128;
    const fx2 = flameCanvas.getContext('2d');
    const fg = fx2.createLinearGradient(0, 128, 0, 0);
    fg.addColorStop(0, 'rgba(255,150,45,0.98)');
    fg.addColorStop(0.35, 'rgba(248,85,8,0.94)');
    fg.addColorStop(0.75, 'rgba(205,38,2,0.62)');
    fg.addColorStop(1, 'rgba(170,30,0,0.08)');
    fx2.fillStyle = fg;
    fx2.beginPath();
    fx2.moveTo(32, 2);
    fx2.bezierCurveTo(46, 40, 50, 80, 44, 106);
    fx2.bezierCurveTo(44, 122, 20, 122, 14, 104);
    fx2.bezierCurveTo(14, 80, 18, 40, 32, 2);
    fx2.fill();
    const cg = fx2.createLinearGradient(0, 128, 0, 30);
    cg.addColorStop(0, 'rgba(255,165,60,0.95)');
    cg.addColorStop(1, 'rgba(255,110,25,0.15)');
    fx2.fillStyle = cg;
    fx2.beginPath();
    fx2.moveTo(32, 34);
    fx2.bezierCurveTo(40, 62, 42, 92, 38, 112);
    fx2.bezierCurveTo(36, 122, 26, 122, 24, 110);
    fx2.bezierCurveTo(22, 90, 25, 60, 32, 34);
    fx2.fill();
    const flameTex = new THREE.CanvasTexture(flameCanvas);

    // Cool white street-light glow (no yellow)
    const lampCanvas = document.createElement('canvas');
    lampCanvas.width = lampCanvas.height = 128;
    const lx = lampCanvas.getContext('2d');
    const lg = lx.createRadialGradient(64, 64, 2, 64, 64, 64);
    lg.addColorStop(0, 'rgba(235,245,255,0.95)');
    lg.addColorStop(0.3, 'rgba(180,210,240,0.45)');
    lg.addColorStop(1, 'rgba(140,180,230,0)');
    lx.fillStyle = lg; lx.fillRect(0, 0, 128, 128);
    const lampTex = new THREE.CanvasTexture(lampCanvas);

    this._cityFires = [];
    this._citySmoke = [];
    this._cityFlames = [];
    this._cityBlink = [];
    this._cityLamps = [];
    this._cityFireSpots = fireSpots;
    // Flame tongues are PLANES pinned to the facade: origin at the window
    // sill, growing up through the window and licking out above it.
    // No floating sprites in front of the building.
    const tongueGeo = new THREE.PlaneGeometry(1, 1);
    tongueGeo.translate(0, 0.5, 0); // origin = flame base
    const tongueDefs = [];
    fireSpots.forEach((f, i) => {
      const showGlow = f.kind === 'glow' || (f.kind === 'big' && i % 2 === 0);
      if (showGlow) {
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.6, fog: false
      }));
      glow.position.set(f.x + f.nx * 0.4, f.y + f.winH * 0.55, f.z + f.nz * 0.4);
      const gs = Math.max(2.2, f.winW * (f.kind === 'glow' ? 2.8 : 2.4));
      glow.scale.set(gs, gs * 0.85, 1);
      this.scene.add(glow);
      this._cityFires.push({ sprite: glow, base: gs, phase: i * 1.7, kind: f.kind });
      }
      // Tongues by kind: glow = none (flicker only), small = chhoti laptein,
      // big = badi laptein + 1 licking outward.
      const R = f.reach || 1;
      const tongues = f.kind === 'glow' ? [] : f.kind === 'small' ? [
        { off: -0.16, wF: 0.60, hF: 1.35 * R, out: 0.08 + R * 0.10, lean: -0.10 * R },
        { off: 0.17,  wF: 0.52, hF: 1.05 * R, out: 0.10 + R * 0.16, lean: -0.30 * R, lift: 0.28 }
      ] : [
        { off: -0.28, wF: 0.82, hF: 2.0 * R, out: 0.08 + R * 0.10, lean: -0.06 * R },
        { off: 0,     wF: 1.0,  hF: 2.7 * R, out: 0.12 + R * 0.14, lean: -0.12 * R },
        { off: 0.05,  wF: 0.78, hF: 1.9 * R, out: 0.16 + R * 0.30, lean: -0.42 * R, lift: 0.40 }
      ];
      tongues.forEach((tg, k) => {
        const off = tg.off * f.winW;
        tongueDefs.push({
          x: f.x + f.tx * off + f.nx * tg.out,
          y: f.y + (tg.lift ? f.winH * tg.lift : 0.02),
          z: f.z + f.tz * off + f.nz * tg.out,
          rotY: f.rotY, lean: tg.lean,
          bw: f.winW * tg.wF * 1.18, bh: f.winH * tg.hF * 1.28,
          phase: i * 2.3 + k * 1.9, speed: rr(7, 11)
        });
      });
      // Smoke only on some fires, rising from the window top
      if (f.smoke) {
        for (let k = 0; k < 2; k++) {
          const sm = new THREE.Sprite(new THREE.SpriteMaterial({
            map: smokeTex, transparent: true, depthWrite: false, opacity: 0.5
          }));
          sm.position.set(f.x, f.y + f.winH + 1 + k * 4, f.z);
          const ss = rr(5, 9);
          sm.scale.set(ss, ss, 1);
          this.scene.add(sm);
          this._citySmoke.push({ sprite: sm, x: f.x, y0: f.y + f.winH, z: f.z, t: rnd(), speed: rr(0.02, 0.04) });
        }
      }
    });
    // v3.72 flames as ONE InstancedMesh — kai khidkiyon par laptein bina
    // hundreds of draw calls ke.
    if (tongueDefs.length) {
      const inst = new THREE.InstancedMesh(tongueGeo, new THREE.MeshBasicMaterial({
        map: flameTex, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.92, fog: false,
        side: THREE.DoubleSide
      }), tongueDefs.length);
      inst.renderOrder = 5;
      inst.frustumCulled = false;
      this.scene.add(inst);
      this._cityFlameInst = inst;
      this._cityFlames = tongueDefs;
    }
    // Blinking room lights (cool-white rectangles on facades, yellow banned)
    blinkSpots.slice(0, 36).forEach((b, i) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: lampTex, color: 0xcfe2f5, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.8, fog: false
      }));
      sp.position.set(b.x, b.y, b.z);
      sp.scale.set(Math.max(1.2,(b.w||1.2)*1.15), Math.max(1.6,(b.h||1.6)*1.15), 1);
      this.scene.add(sp);
      this._cityBlink.push({ sprite: sp, phase: i * 2.39, period: rr(2.5, 7) });
    });
    // Street light glows
    streetSpots.forEach((b, i) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: lampTex, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.85, fog: false
      }));
      sp.position.set(b.x, b.y, b.z);
      sp.scale.set(3.6, 3.6, 1);
      this.scene.add(sp);
      this._cityLamps.push({ sprite: sp, blink: b.blink, phase: i * 1.93 });
    });
  }

  _updateOutsideCity(delta, time) {
    if (this._cityFires) {
      for (const f of this._cityFires) {
        // Glow-only windows flicker hard so the orange visibly moves even
        // from far; flame windows keep a gentler breathing glow.
        const amp = f.kind === 'glow' ? 0.45 : 0.18;
        const flick = (1 - amp) + amp * Math.sin(time * 7 + f.phase) * Math.sin(time * 3.1 + f.phase * 2)
          + (f.kind === 'glow' ? 0.18 * Math.sin(time * 13.7 + f.phase * 3.3) : 0);
        f.sprite.material.opacity = (f.kind === 'glow' ? 0.72 : 0.55) * Math.max(0.25, flick);
        const s = f.base * (0.90 + 0.16 * flick);
        f.sprite.scale.set(s, s * 0.8, 1);
      }
    }
    if (this._cityFlameInst && this._cityFlames) {
      if (!this._flameDummy) this._flameDummy = new THREE.Object3D();
      const d = this._flameDummy;
      this._cityFlames.forEach((f, idx) => {
        const n = Math.sin(time * f.speed + f.phase) * 0.6
                + Math.sin(time * f.speed * 1.7 + f.phase * 2.1) * 0.4;
        d.position.set(f.x, f.y, f.z);
        d.rotation.order = 'YXZ';
        d.rotation.y = f.rotY;
        d.rotation.x = f.lean;
        d.rotation.z = Math.sin(time * f.speed * 0.8 + f.phase) * 0.07;
        d.scale.set(f.bw * (1 - n * 0.10), f.bh * (1 + n * 0.20), 1);
        d.updateMatrix();
        this._cityFlameInst.setMatrixAt(idx, d.matrix);
      });
      this._cityFlameInst.instanceMatrix.needsUpdate = true;
    }
    if (this._cityBlink) {
      for (const b of this._cityBlink) {
        const cyc = ((time + b.phase) % b.period) / b.period;
        // on most of cycle, off/flicker in a window
        let o = 0.8;
        if (cyc > 0.72 && cyc < 0.9) o = (Math.sin(time * 40 + b.phase) > 0 ? 0.75 : 0.05);
        else if (cyc >= 0.9) o = 0.05;
        b.sprite.material.opacity = o;
      }
    }
    if (this._cityLamps) {
      for (const l of this._cityLamps) {
        if (!l.blink) { l.sprite.material.opacity = 0.85; continue; }
        const cyc = ((time * 0.5 + l.phase) % 3);
        l.sprite.material.opacity = cyc > 2.2
          ? (Math.sin(time * 34 + l.phase) > -0.2 ? 0.85 : 0.08) : 0.85;
      }
    }
    if (this._citySmoke) {
      for (const s of this._citySmoke) {
        s.t += delta * s.speed;
        if (s.t > 1) s.t -= 1;
        s.sprite.position.set(
          s.x + s.t * 6, s.y0 + s.t * 16, s.z + s.t * 2);
        s.sprite.material.opacity = 0.55 * Math.sin(Math.PI * s.t);
      }
    }
  }

  update(delta, time) {
    this._updateBreach(delta); // v3.81 boss breach malba/dhool
    this._updateExplosionEffects(delta); // v3.88 laal drum blast effect
    // v3.55: clouds drift + distant lightning.
    this._updateSky(delta);
    this._updateOutsideCity(delta, time);
    // v3.74 gate beacons + v3.75 drum/car fire + ek blink lamp
    if (this.gates) for (const g of this.gates) {
      if (g.warnT > 0) {
        g.warnT -= delta;
        g.beaconMat.color.setHex(Math.sin(time * 16 + g.phase) > 0 ? 0xff2233 : 0x550a12);
      } else {
        g.beaconMat.color.setHex(Math.sin(time * 2 + g.phase) > 0.55 ? 0xaa1626 : 0x3d0a10);
      }
    }
    // v3.75 drum/car aag: laptein hilti-dulti, dhuaan uthta, angaare chamakte
    if (this._insideFlames) for (const f of this._insideFlames) {
      const n = Math.sin(time * f.speed + f.phase) * 0.6
              + Math.sin(time * f.speed * 1.73 + f.phase * 2.1) * 0.4;
      f.grp.scale.set(1 - n * 0.10, 1 + n * 0.20, 1 - n * 0.08);
      f.grp.rotation.z = Math.sin(time * f.speed * 0.62 + f.phase) * 0.055;
      f.grp.rotation.x = Math.cos(time * f.speed * 0.53 + f.phase * 1.7) * 0.04;
    }
    if (this._insideGlows) for (const gl of this._insideGlows) {
      const w = Math.sin(time * 9 + gl.phase) * 0.5 + Math.sin(time * 21 + gl.phase * 2) * 0.5;
      gl.spr.material.opacity = gl.op * (0.82 + w * 0.22);
      if (!gl.disc) { const sc = gl.base * (0.94 + w * 0.09); gl.spr.scale.set(sc, sc * 0.85, 1); }
    }
    if (this._fireLights) for (const d of this._fireLights) {
      d.pl.intensity = d.base * (0.86 + Math.sin(time * 13 + d.phase) * 0.16 + Math.sin(time * 29 + d.phase) * 0.09);
    }
    if (this._coalMats) for (const c of this._coalMats) {
      c.mat.emissiveIntensity = 0.8 + Math.sin(time * 3.2 + c.phase) * 0.22 + Math.sin(time * 11 + c.phase) * 0.08;
    }
    if (this._insideSmoke) for (const sm of this._insideSmoke) {
      sm.t += delta * sm.speed;
      if (sm.t > 1) sm.t -= 1;
      const t = sm.t;
      sm.spr.position.set(sm.x + t * sm.drift * 2.2, sm.y + t * sm.rise, sm.z + t * sm.drift * 0.7);
      const sc = sm.size * (0.55 + t * 1.5);
      sm.spr.scale.set(sc, sc, 1);
      sm.spr.material.opacity = 0.42 * Math.sin(Math.PI * Math.min(1, t * 1.08));
    }
    if (this._emberPoints && this._embers) {
      const arr = this._emberPoints.geometry.attributes.position.array;
      this._embers.forEach((e, i) => {
        e.t += delta * e.speed;
        if (e.t > 1) e.t -= 1;
        arr[i * 3] = e.ox + Math.sin(time * 2.4 + e.phase) * e.sway * e.t + e.t * 0.7;
        arr[i * 3 + 1] = e.oy + e.t * 3.1;
        arr[i * 3 + 2] = e.oz + Math.cos(time * 2.0 + e.phase) * e.sway * e.t;
      });
      this._emberPoints.geometry.attributes.position.needsUpdate = true;
    }
    if (this._insideLamps) for (const l of this._insideLamps) {
      if (!l.blink) continue;
      const cyc = (time * 0.45 + l.phase) % 3;
      const on = cyc > 2.25 ? (Math.sin(time * 36 + l.phase) > -0.25) : true;
      l.light.intensity = on ? 2.2 : 0.15;
      l.bulbMat.color.setHex(on ? 0xdfe9ff : 0x39424e);
    }

    // Pulse emergency beacon
    if (this.emergencyLight) {
      this.emergencyLight.intensity = 1.0 + Math.sin(time * 6) * 0.8;
      this.emergencyLight.position.x = Math.sin(time * 3) * 0.5;
    }

    // Drift particles downward
    if (this.particles) {
      const positions = this.particles.geometry.attributes.position.array;
      for (let i = 1; i < positions.length; i += 3) {
        positions[i] -= delta * 0.8;
        if (positions[i] < 0) positions[i] = 12;
      }
      this.particles.geometry.attributes.position.needsUpdate = true;
    }
  }

  // Returns the ground/platform altitude at (x, z)
  getGroundHeightAt(x, z, playerRadius = 0.35) {
    let highestGround = 0.0;
    for (const obs of this.obstacles) {
      if (!obs.isWalkablePlatform) continue; // Barriers, sandbags, and perimeter walls are solid covers, not platforms!
      const halfW = obs.width / 2;
      const halfD = obs.depth / 2;
      const rot = obs.rotY || 0;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);

      const dx = x - obs.x;
      const dz = z - obs.z;
      const localX = dx * cos - dz * sin;
      const localZ = dx * sin + dz * cos;

      if (Math.abs(localX) <= halfW && Math.abs(localZ) <= halfD) {
        if (obs.height > highestGround) {
          highestGround = obs.height;
        }
      }
    }
    // v3.79 uthi hui plates / mota malba: kinare par height dheere
    // badhti hai (smooth step-up), beech me pair plate ki asal top
    // surface par rehta hai. Koi horizontal collision nahi, isliye
    // unchi plate par bhi atakna nahi hota.
    if (this._groundPlates) {
      const local = new THREE.Vector3();
      const topPoint = new THREE.Vector3();
      for (const plate of this._groundPlates) {
        const dx = x - plate.x, dz = z - plate.z;
        if (dx * dx + dz * dz > plate.reach * plate.reach) continue;
        local.set(x, 0, z).applyMatrix4(plate.inverse);
        let edge;
        if (plate.kind === 'slab') {
          edge = Math.hypot(local.x, local.z); // cylinder top radius = 1 local
          if (edge > 1.30) continue;
          topPoint.set(
            Math.max(-1, Math.min(1, local.x)), plate.topLocal,
            Math.max(-1, Math.min(1, local.z)));
        } else {
          edge = Math.max(Math.abs(local.x) / 0.5, Math.abs(local.z) / 0.375);
          if (edge > 1.30) continue;
          topPoint.set(
            Math.max(-0.5, Math.min(0.5, local.x)), plate.topLocal,
            Math.max(-0.375, Math.min(0.375, local.z)));
        }
        const topY = topPoint.applyMatrix4(plate.matrix).y;
        if (topY <= highestGround) continue;
        // kinare ke paas 0 -> 1 smooth ramp: pair achanak upar nahi
        // uchhalta, chalte hue plate par chadh jata hai.
        let t = Math.max(0, Math.min(1, (1.30 - edge) / 0.34)); // kinara aane se pehle poori unchai
        t = t * t * (3 - 2 * t);
        highestGround = Math.max(highestGround, topY * t);
      }
    }
    return highestGround;
  }

  // Continuous Sliding Collision Resolution with Depenetration
  // Prevents player from EVER getting stuck inside or penetrating obstacles!
  resolveCollisions(playerPos, playerVelocity, playerRadius, playerY, ignoreObs = null, forZombie = false) {
    const effectiveRadius = playerRadius;

    // Up to 4 relaxation passes to resolve corner pinches and multiple adjacent obstacles
    for (let pass = 0; pass < 4; pass++) {
      let resolvedAny = false;

      for (const obs of this.obstacles) {
        if (ignoreObs && obs === ignoreObs) {
          continue;
        }
        // v3.74 invisible gate wall sirf player ke liye, zombie gate se ghusta hai
        if (forZombie && obs.playerOnly) continue;
        if (obs.disabled) continue; // v3.88 phata drum raasta nahi rokta

        // If player has jumped completely on top or over the obstacle, skip horizontal collision
        if (playerY >= obs.height - 0.05) {
          continue;
        }

        const halfW = obs.width / 2;
        const halfD = obs.depth / 2;
        const rot = obs.rotY || 0;
        const dx = playerPos.x - obs.x;
        const dz = playerPos.z - obs.z;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        const localX = dx * cos - dz * sin;
        const localZ = dx * sin + dz * cos;

        // Clamp to find nearest point on local OBB
        const nearestLocalX = Math.max(-halfW, Math.min(localX, halfW));
        const nearestLocalZ = Math.max(-halfD, Math.min(localZ, halfD));

        const diffX = localX - nearestLocalX;
        const diffZ = localZ - nearestLocalZ;
        const distSq = diffX * diffX + diffZ * diffZ;

        // Check if player is penetrating or within effective radius
        const isInside = Math.abs(localX) < halfW && Math.abs(localZ) < halfD;

        if (isInside || distSq < effectiveRadius * effectiveRadius) {
          resolvedAny = true;
          let localNormX = 0;
          let localNormZ = 0;
          let penetration = 0;

          if (isInside) {
            // Player center is INSIDE obstacle box: calculate shortest exit distance
            const overlapX = halfW - Math.abs(localX);
            const overlapZ = halfD - Math.abs(localZ);

            if (overlapX < overlapZ) {
              localNormX = localX >= 0 ? 1 : -1;
              localNormZ = 0;
              penetration = overlapX + effectiveRadius;
            } else {
              localNormX = 0;
              localNormZ = localZ >= 0 ? 1 : -1;
              penetration = overlapZ + effectiveRadius;
            }
          } else {
            // Player is outside but within effective radius
            const dist = Math.sqrt(distSq);
            if (dist > 0.0001) {
              localNormX = diffX / dist;
              localNormZ = diffZ / dist;
            } else {
              localNormX = 1;
              localNormZ = 0;
            }
            penetration = effectiveRadius - dist;
          }

          // Convert local normal to world space (Three.js Y-rotation)
          const worldNormX = localNormX * cos + localNormZ * sin;
          const worldNormZ = -localNormX * sin + localNormZ * cos;

          // 1. Immediate Depenetration: Push player completely out to obstacle exterior!
          if (penetration > 0) {
            playerPos.x += worldNormX * (penetration + 0.01);
            playerPos.z += worldNormZ * (penetration + 0.01);
          }

          // 2. Velocity Deflection (Wall Sliding): Remove velocity component directed into obstacle
          const velDot = playerVelocity.x * worldNormX + playerVelocity.z * worldNormZ;
          if (velDot < 0) {
            playerVelocity.x -= worldNormX * velDot;
            playerVelocity.z -= worldNormZ * velDot;
          }
        }
      }

      if (!resolvedAny) break;
    }
  }

  // Check horizontal collision for player capsule using exact Oriented Bounding Boxes (OBB)
  checkCollision(newX, newZ, playerRadius, playerY) {
    for (const obs of this.obstacles) {
      if (obs.disabled) continue; // v3.88 phata drum
      if (playerY >= obs.height - 0.05) {
        continue;
      }

      const halfW = obs.width / 2;
      const halfD = obs.depth / 2;
      const rot = obs.rotY || 0;

      const dx = newX - obs.x;
      const dz = newZ - obs.z;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const localX = dx * cos - dz * sin;
      const localZ = dx * sin + dz * cos;

      const nearestLocalX = Math.max(-halfW, Math.min(localX, halfW));
      const nearestLocalZ = Math.max(-halfD, Math.min(localZ, halfD));

      const diffX = localX - nearestLocalX;
      const diffZ = localZ - nearestLocalZ;
      const distSq = diffX * diffX + diffZ * diffZ;

      if (distSq < playerRadius * playerRadius) {
        return { collided: true, obs: obs };
      }
    }
    return { collided: false };
  }

  // Check if player position is still along the wall span (checks length axis accurately in local space)
  isStillOnWall(playerPos, obs, endMargin = 1.0) {
    if (!obs) return false;
    const rot = obs.rotY || 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const dx = playerPos.x - obs.x;
    const dz = playerPos.z - obs.z;
    const localX = dx * cos - dz * sin;
    const localZ = dx * sin + dz * cos;

    const isXLong = obs.width >= obs.depth;
    if (isXLong) {
      const halfW = obs.width / 2 + endMargin;
      const halfD = obs.depth / 2 + 1.2;
      return Math.abs(localX) <= halfW && Math.abs(localZ) <= halfD;
    } else {
      const halfW = obs.width / 2 + 1.2;
      const halfD = obs.depth / 2 + endMargin;
      return Math.abs(localX) <= halfW && Math.abs(localZ) <= halfD;
    }
  }

  // Query walls nearby for Prince of Persia wall run & backflip (Calculates true closest-point distance on tall walls)
  checkWallProximity(playerPos, forwardDir, maxDist = 1.05, minWallHeight = 3.5) {
    const result = {
      frontWall: null,
      leftWall: null,
      rightWall: null
    };

    let closestDist = maxDist + 1;

    for (const obs of this.obstacles) {
      const wallLength = Math.max(obs.width, obs.depth);
      if (wallLength < 4.0 || obs.height < minWallHeight) continue;

      const halfW = obs.width / 2;
      const halfD = obs.depth / 2;
      const rot = obs.rotY || 0;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);

      // Player in wall local coordinates
      const dx = playerPos.x - obs.x;
      const dz = playerPos.z - obs.z;
      const localX = dx * cos - dz * sin;
      const localZ = dx * sin + dz * cos;

      // Nearest point on wall local box
      const nearestLocalX = Math.max(-halfW, Math.min(localX, halfW));
      const nearestLocalZ = Math.max(-halfD, Math.min(localZ, halfD));

      const diffLocalX = localX - nearestLocalX;
      const diffLocalZ = localZ - nearestLocalZ;
      const dist = Math.hypot(diffLocalX, diffLocalZ);

      if (dist <= maxDist && dist < closestDist) {
        let localNormal = new THREE.Vector3(diffLocalX, 0, diffLocalZ);
        if (localNormal.lengthSq() > 0.0001) {
          localNormal.normalize();
        } else {
          if (halfW > halfD) localNormal.set(0, 0, Math.sign(diffLocalZ) || 1);
          else localNormal.set(Math.sign(diffLocalX) || 1, 0, 0);
        }

        // Convert local nearest point and local normal back to world coordinates
        const closestX = obs.x + (nearestLocalX * cos + nearestLocalZ * sin);
        const closestZ = obs.z + (-nearestLocalX * sin + nearestLocalZ * cos);

        const normal = new THREE.Vector3(
          localNormal.x * cos + localNormal.z * sin,
          0,
          -localNormal.x * sin + localNormal.z * cos
        ).normalize();

        const approachDot = forwardDir.dot(normal);

        // 1. Strict Front Wall: player must be directly facing the wall face (approachDot < -0.75) and touching it (dist <= 0.95m)
        if (approachDot < -0.75 && dist <= 0.95) {
          result.frontWall = { obs, normal, closestX, closestZ, dist };
          closestDist = dist;
        }
        // 2. Strict Side Wall: player must be moving ALONGSIDE the wall (flank/diagonal, approachDot between -0.75 and 0.25)
        // Never trigger if moving away from wall (approachDot > 0.25)!
        else if (approachDot >= -0.75 && approachDot <= 0.25 && dist <= 0.95) {
          const crossY = forwardDir.x * normal.z - forwardDir.z * normal.x;
          if (crossY > 0) {
            result.leftWall = { obs, side: 'LEFT', normal, closestX, closestZ, dist };
            closestDist = dist;
          } else {
            result.rightWall = { obs, side: 'RIGHT', normal, closestX, closestZ, dist };
            closestDist = dist;
          }
        }
      }
    }

    return result;
  }
}
