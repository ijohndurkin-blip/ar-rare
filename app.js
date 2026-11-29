import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MindARThree } from './vendor/mindar/mindar-image-three.prod.js';

// ---------------------------------------------------------------------------
// One entry per printed image (order = order compiled into assets/targets.mind).
// Target units: the image is 1.0 wide, origin at its centre, +X right, +Y up
// the image, +Z out of it towards you. "Model units" = the GLB's own units.
// ---------------------------------------------------------------------------
const CHARACTERS = [
  {
    // Page 15 of the Animates book: the panda climbs out, waves, talks.
    target: 0,
    glb: './assets/bambam.glb',
    modelScale: 0.30,                 // model units -> target units
    stage: [0.08, 0.68],              // where the climb happens on the image
    ledge: 1.46,                      // climb height in model units
    pit: { x0: -0.95, x1: 0.75, z0: 1.55, z1: 2.50 }, // hole footprint, model units
    voice: './assets/voice.mp3',
    after: [{ clip: 'wave', time: 2.6 }, { clip: 'talk', audio: true }, { clip: 'idle' }],
  },
  {
    // Alpha Taxis beer mat: Ged climbs out and dances.
    target: 1,
    glb: './assets/ged.glb',
    clips: { climb: './assets/ged_climb.json', dance: './assets/ged_dance.json' },
    modelScale: 0.20,
    stage: [0.10, 1.25],
    ledge: 3.74,
    pit: { x0: -1.5, x1: 0.5, z0: 4.6, z1: 6.5 },
    grow: 4,                          // grows to 4x once he is out of the hole
    after: [{ clip: 'dance' }],
  },
];

const TIMING = { open: 0.7, close: 0.6, grow: 0.9, voiceFallback: 12.5 };

const $ = (id) => document.getElementById(id);
const startBtn = $('startBtn');
const statusEl = $('status');
const replayBtn = $('replay');

// ---------------------------------------------------------------------------
// AR setup
// ---------------------------------------------------------------------------
const mindar = new MindARThree({
  container: $('ar'),
  imageTargetSrc: './assets/targets.mind',
  maxTrack: 1,
  uiLoading: 'yes',
  uiScanning: 'yes',
  uiError: 'yes',
  filterMinCF: 0.0001,       // lower = less jitter
  filterBeta: 0.01,          // higher = less lag
  missTolerance: 8,
  warmupTolerance: 3,
});
const { renderer, scene, camera } = mindar;
renderer.outputColorSpace = THREE.SRGBColorSpace;

scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7d6e, 1.8));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(0.5, 1, 2);
scene.add(sun);

const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

function roundedRect(p, w, h, r) {
  const x = -w / 2, y = -h / 2;
  p.moveTo(x + r, y);
  p.lineTo(x + w - r, y);
  p.quadraticCurveTo(x + w, y, x + w, y + r);
  p.lineTo(x + w, y + h - r);
  p.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  p.lineTo(x + r, y + h);
  p.quadraticCurveTo(x, y + h, x, y + h - r);
  p.lineTo(x, y + r);
  p.quadraticCurveTo(x, y, x + r, y);
  return p;
}

const ease = (x) => 1 - Math.pow(1 - Math.min(Math.max(x, 0), 1), 3);

// ---------------------------------------------------------------------------
// A character that climbs out of a hole in its image, then runs its "after" steps.
// ---------------------------------------------------------------------------
class Climber {
  constructor(cfg) {
    this.cfg = cfg;
    this.state = 'waiting';
    this.t = 0;
    this.step = -1;
    this.voiceTimer = 0;
    this.tracked = false;

    this.anchor = mindar.addAnchor(cfg.target);
    // Turns model space (Y up, Z forward) into image space (Z out of image).
    // Model forward (+Z) ends up pointing down the image, towards the viewer.
    this.stage = new THREE.Group();
    this.stage.rotation.x = Math.PI / 2;
    this.stage.position.set(cfg.stage[0], cfg.stage[1], 0);
    this.anchor.group.add(this.stage);

    this.buildHole();
    this.buildShadow();
    this.pivot = new THREE.Group();     // grow point (his feet once he is out)
    this.stage.add(this.pivot);
    this.charBox = new THREE.Group();
    this.pivot.add(this.charBox);

    if (cfg.voice) {
      this.voice = new Audio(cfg.voice);
      this.voice.preload = 'auto';
      this.voice.setAttribute('playsinline', '');
      this.voice.addEventListener('ended', () => this.nextStep());
    }

    this.anchor.onTargetFound = () => {
      this.tracked = true;
      active = this;
      if (this.state === 'waiting') this.begin();
      else if (this.isTalking() && this.voiceTimer <= 0) this.voice.play().catch(() => {});
      updateReplay();
    };
    this.anchor.onTargetLost = () => {
      this.tracked = false;
      if (this.voice) this.voice.pause();
      updateReplay();
    };
  }

  buildHole() {
    const { pit, ledge, modelScale: S } = this.cfg;
    const w = (pit.x1 - pit.x0) * S;
    const d = (pit.z1 - pit.z0) * S;
    const depth = (ledge + 0.25) * S;
    const r = Math.min(w, d) * 0.12;
    this.hole = new THREE.Group();
    this.hole.position.set(((pit.x0 + pit.x1) / 2) * S, 0, ((pit.z0 + pit.z1) / 2) * S);
    this.stage.add(this.hole);

    // Occluder: huge sheet with a hole. Writes depth only, so anything below the
    // image is hidden except what you can see through the hole.
    const outer = new THREE.Shape();
    const big = 500;
    outer.moveTo(-big, -big); outer.lineTo(big, -big); outer.lineTo(big, big); outer.lineTo(-big, big); outer.lineTo(-big, -big);
    outer.holes.push(roundedRect(new THREE.Path(), w, d, r));
    const occ = new THREE.Mesh(
      new THREE.ShapeGeometry(outer, 8),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, side: THREE.DoubleSide })
    );
    occ.rotation.x = -Math.PI / 2;
    occ.renderOrder = -1;
    this.hole.add(occ);

    // Pit: inside-out box (top face is culled when seen from above).
    const pitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, depth, d),
      new THREE.MeshStandardMaterial({ color: 0x3a2a1d, roughness: 1, metalness: 0, side: THREE.BackSide })
    );
    pitMesh.position.y = -depth / 2;
    this.hole.add(pitMesh);

    // Dark rim so the edge reads as a cut.
    const rimShape = roundedRect(new THREE.Shape(), w + 0.025, d + 0.025, r + 0.01);
    rimShape.holes.push(roundedRect(new THREE.Path(), w, d, r));
    const rim = new THREE.Mesh(
      new THREE.ShapeGeometry(rimShape, 8),
      new THREE.MeshBasicMaterial({ color: 0x1b130d, transparent: true, opacity: 0.55, depthWrite: false })
    );
    rim.rotation.x = -Math.PI / 2;
    rim.position.y = 0.001;
    this.hole.add(rim);
    this.setHoleOpen(0);
  }

  setHoleOpen(k) {
    const s = Math.max(0.002, k);
    this.hole.scale.set(s, 1, s);
    this.hole.visible = k > 0.002;
  }

  buildShadow() {
    const S = this.cfg.modelScale;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(0,0,0,0.55)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    const size = (this.cfg.pit.x1 - this.cfg.pit.x0) * S * 0.45;
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size * 0.8),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, opacity: 0 })
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.002;
    this.shadow.visible = false;
    this.stage.add(this.shadow);
  }

  async load(onProgress) {
    const cfg = this.cfg;
    const gltf = await gltfLoader.loadAsync(cfg.glb, onProgress);
    const clips = [...gltf.animations];
    for (const [name, url] of Object.entries(cfg.clips || {})) {
      const json = await (await fetch(url)).json();
      const clip = THREE.AnimationClip.parse(json);
      clip.name = name;
      clips.push(clip);
    }
    this.model = gltf.scene;
    this.model.scale.setScalar(cfg.modelScale);
    this.model.traverse((o) => {
      if (o.isMesh) {
        o.frustumCulled = false; // skinned mesh bounds are unreliable
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) if (m) { m.metalness = 0; m.roughness = Math.max(m.roughness ?? 1, 0.6); }
      }
    });
    this.charBox.add(this.model);
    this.hips = this.model.getObjectByName('mixamorigHips');

    this.mixer = new THREE.AnimationMixer(this.model);
    this.actions = {};
    for (const clip of clips) this.actions[clip.name] = this.mixer.clipAction(clip);
    this.actions.climb.setLoop(THREE.LoopOnce, 1);
    this.actions.climb.clampWhenFinished = true;
    this.mixer.addEventListener('finished', (e) => { if (e.action === this.actions.climb) this.afterClimb(); });

    // Where the climb ends vs where the next clip starts, so he carries on from that spot.
    const end = this.hipsAt('climb', this.actions.climb.getClip().duration - 1e-4);
    const next = this.hipsAt(cfg.after[0].clip, 0);
    this.pitPos = new THREE.Vector3(0, -cfg.ledge * cfg.modelScale, 0);
    this.standPos = new THREE.Vector3(end.x - next.x, 0, end.z - next.z);
    this.feetPos = new THREE.Vector3(end.x, 0, end.z);
    this.mixer.stopAllAction();
    this.model.visible = false;
  }

  hipsAt(name, time) {
    this.mixer.stopAllAction();
    const a = this.actions[name];
    a.reset().play();
    this.mixer.setTime(time);
    this.charBox.position.set(0, 0, 0);
    this.stage.updateMatrixWorld(true);
    const p = this.hips.getWorldPosition(new THREE.Vector3());
    return this.charBox.worldToLocal(p);
  }

  play(name, fade = 0.25) {
    const next = this.actions[name];
    const prev = Object.values(this.actions).find((a) => a !== next && a.isRunning());
    next.reset().setEffectiveWeight(1).play();
    if (prev && fade > 0) prev.crossFadeTo(next, fade, false);
    else if (prev) prev.stop();
  }

  begin() {
    if (this.voice) this.voice.pause();
    this.mixer.stopAllAction();
    this.pivot.position.set(0, 0, 0);
    this.pivot.scale.setScalar(1);
    this.charBox.position.copy(this.pitPos);
    this.actions.climb.reset().play();
    this.actions.climb.paused = true;
    this.model.visible = true;
    this.shadow.visible = false;
    this.shadow.material.opacity = 0;
    this.shadow.scale.setScalar(1);
    this.setHoleOpen(0);
    this.state = 'opening';
    this.step = -1;
    this.t = 0;
    updateReplay();
  }

  afterClimb() {
    this.actions.climb.stop();
    this.pivot.position.copy(this.feetPos);
    this.charBox.position.copy(this.standPos).sub(this.feetPos);
    this.shadow.visible = true;
    this.state = 'after';
    this.closeT = 0;
    this.nextStep(0);
  }

  isTalking() {
    return this.state === 'after' && this.cfg.after[this.step]?.audio;
  }

  nextStep(fade = 0.35) {
    if (this.state !== 'after') return;
    this.step++;
    const s = this.cfg.after[this.step];
    if (!s) return;
    this.play(s.clip, fade);
    this.t = 0;
    if (s.audio && this.voice) {
      this.voiceTimer = 0;
      this.voice.currentTime = 0;
      this.voice.play().catch(() => { this.voiceTimer = TIMING.voiceFallback; });
    }
    if (this.step === this.cfg.after.length - 1) updateReplay();
  }

  isFinal() {
    return this.state === 'after' && this.step >= this.cfg.after.length - 1;
  }

  reset() {
    if (this.voice) this.voice.pause();
    this.mixer.stopAllAction();
    this.model.visible = false;
    this.shadow.visible = false;
    this.setHoleOpen(0);
    this.state = 'waiting';
  }

  update(dt) {
    this.t += dt;
    if (this.state === 'opening') {
      this.setHoleOpen(ease(this.t / TIMING.open));
      if (this.t >= TIMING.open) { this.actions.climb.paused = false; this.state = 'climbing'; }
    } else if (this.state === 'after') {
      this.closeT += dt;
      this.setHoleOpen(this.closeT < TIMING.close ? 1 - ease(this.closeT / TIMING.close) : 0);
      const g = 1 + ((this.cfg.grow || 1) - 1) * ease((this.closeT - TIMING.close) / TIMING.grow);
      this.pivot.scale.setScalar(g);
      this.shadow.scale.setScalar(g);
      const s = this.cfg.after[this.step];
      if (s?.time && this.t >= s.time) this.nextStep();
      if (s?.audio && this.voiceTimer > 0) { this.voiceTimer -= dt; if (this.voiceTimer <= 0) this.nextStep(); }
    }
    this.mixer.update(dt);

    if (this.shadow.visible) {
      this.shadow.material.opacity = Math.min(1, this.shadow.material.opacity + dt * 2);
      const p = this.hips.getWorldPosition(new THREE.Vector3());
      this.stage.worldToLocal(p);
      this.shadow.position.x = p.x;
      this.shadow.position.z = p.z;
    }
  }
}

const climbers = CHARACTERS.map((cfg) => new Climber(cfg));
let active = null;

function updateReplay() {
  replayBtn.style.display = active && active.tracked && active.isFinal() ? 'block' : 'none';
}

replayBtn.addEventListener('click', () => {
  if (!active) return;
  if (active.tracked) active.begin();
  else active.reset();
  updateReplay();
});

// ---------------------------------------------------------------------------
// Start (needs a tap so iPhones allow camera + sound)
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();

(async () => {
  try {
    for (let i = 0; i < climbers.length; i++) {
      await climbers[i].load((e) => {
        if (e.total) statusEl.textContent = `Loading ${i + 1}/${climbers.length}… ${Math.round((e.loaded / e.total) * 100)}%`;
      });
    }
    statusEl.textContent = '';
    startBtn.disabled = false;
    startBtn.textContent = 'Start';
  } catch (err) {
    console.error(err);
    statusEl.textContent = 'Could not load the characters. Please refresh.';
  }
})();

startBtn.addEventListener('click', async () => {
  startBtn.disabled = true;
  startBtn.textContent = 'Starting camera…';
  // Unlock audio inside the tap so it can play later.
  for (const c of climbers) {
    if (!c.voice) continue;
    try { c.voice.muted = true; await c.voice.play(); c.voice.pause(); } catch (e) { /* ignore */ }
    c.voice.muted = false;
    c.voice.currentTime = 0;
  }
  try {
    await mindar.start();
    $('start').style.display = 'none';
    clock.getDelta();
    renderer.setAnimationLoop(() => {
      const dt = Math.min(clock.getDelta(), 0.1);
      for (const c of climbers) if (c.tracked) c.update(dt);
      renderer.render(scene, camera);
    });
  } catch (err) {
    console.error(err);
    startBtn.disabled = false;
    startBtn.textContent = 'Try again';
    statusEl.textContent = 'Camera not available. Allow camera access in your browser settings and try again.';
  }
});
