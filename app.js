import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MindARThree } from './vendor/mindar/mindar-image-three.prod.js';

// ---------------------------------------------------------------------------
// Tuning. All page units: the page-15 target is 1.0 wide, ~1.42 tall, origin
// at the centre, +X right, +Y up the page, +Z out of the page towards you.
// ---------------------------------------------------------------------------
const CFG = {
  modelScale: 0.30,          // model units -> page units (character ~37% of page width tall)
  stageX: 0.08,              // where the climb happens on the page
  stageY: 0.68,
  ledge: 1.46,               // height of the climb's ledge in model units (from the Mixamo clip)
  pit: { x0: -0.95, x1: 0.75, z0: 1.55, z1: 2.50 }, // hole footprint in model units
  openTime: 0.7,             // hole opening (s)
  closeTime: 0.6,            // hole closing (s)
  waveTime: 2.6,             // how long Bam Bam waves before talking (s)
  voiceFallback: 12.5,       // used only if the browser refuses to play audio
};

const $ = (id) => document.getElementById(id);
const startBtn = $('startBtn');
const statusEl = $('status');
const replayBtn = $('replay');

const voice = new Audio('./assets/voice.mp3');
voice.preload = 'auto';
voice.setAttribute('playsinline', '');

// ---------------------------------------------------------------------------
// AR setup
// ---------------------------------------------------------------------------
const mindar = new MindARThree({
  container: $('ar'),
  imageTargetSrc: './assets/page15.mind',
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

const anchor = mindar.addAnchor(0);

// "stage" turns model space (Y up, Z forward) into page space (Z out of page).
// Model forward (+Z) ends up pointing down the page, towards the reader.
const stage = new THREE.Group();
stage.rotation.x = Math.PI / 2;
stage.position.set(CFG.stageX, CFG.stageY, 0);
anchor.group.add(stage);

// ---------------------------------------------------------------------------
// The hole in the page: invisible occluder with a cut-out + dark pit below.
// ---------------------------------------------------------------------------
const S = CFG.modelScale;
const holeW = (CFG.pit.x1 - CFG.pit.x0) * S;
const holeD = (CFG.pit.z1 - CFG.pit.z0) * S;
const holeCX = ((CFG.pit.x0 + CFG.pit.x1) / 2) * S;
const holeCZ = ((CFG.pit.z0 + CFG.pit.z1) / 2) * S;
const pitDepth = (CFG.ledge + 0.25) * S;

function roundedRect(shapeOrPath, w, h, r) {
  const x = -w / 2, y = -h / 2;
  shapeOrPath.moveTo(x + r, y);
  shapeOrPath.lineTo(x + w - r, y);
  shapeOrPath.quadraticCurveTo(x + w, y, x + w, y + r);
  shapeOrPath.lineTo(x + w, y + h - r);
  shapeOrPath.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shapeOrPath.lineTo(x + r, y + h);
  shapeOrPath.quadraticCurveTo(x, y + h, x, y + h - r);
  shapeOrPath.lineTo(x, y + r);
  shapeOrPath.quadraticCurveTo(x, y, x + r, y);
  return shapeOrPath;
}

const hole = new THREE.Group();
hole.position.set(holeCX, 0, holeCZ);
stage.add(hole);

// Occluder: huge sheet with a hole. Writes depth only, so anything below the
// page is hidden except what you can see through the hole.
{
  const outer = new THREE.Shape();
  const big = 500;
  outer.moveTo(-big, -big); outer.lineTo(big, -big); outer.lineTo(big, big); outer.lineTo(-big, big); outer.lineTo(-big, -big);
  outer.holes.push(roundedRect(new THREE.Path(), holeW, holeD, 0.03));
  const occ = new THREE.Mesh(
    new THREE.ShapeGeometry(outer, 8),
    new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, side: THREE.DoubleSide })
  );
  occ.rotation.x = -Math.PI / 2;
  occ.renderOrder = -1;
  hole.add(occ);
}

// Pit: inside-out box (top face is culled when seen from above).
{
  const pit = new THREE.Mesh(
    new THREE.BoxGeometry(holeW, pitDepth, holeD),
    new THREE.MeshStandardMaterial({ color: 0x3a2a1d, roughness: 1, metalness: 0, side: THREE.BackSide })
  );
  pit.position.y = -pitDepth / 2;
  hole.add(pit);
}

// Dark rim so the edge reads as a cut in the paper.
{
  const rimShape = roundedRect(new THREE.Shape(), holeW + 0.025, holeD + 0.025, 0.04);
  rimShape.holes.push(roundedRect(new THREE.Path(), holeW, holeD, 0.03));
  const rim = new THREE.Mesh(
    new THREE.ShapeGeometry(rimShape, 8),
    new THREE.MeshBasicMaterial({ color: 0x1b130d, transparent: true, opacity: 0.55, depthWrite: false })
  );
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = 0.001;
  hole.add(rim);
}

function setHoleOpen(k) {
  const s = Math.max(0.002, k);
  hole.scale.set(s, 1, s);
  hole.visible = k > 0.002;
}
setHoleOpen(0);

// Soft contact shadow once he is standing on the page.
const shadow = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(0,0,0,0.55)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(0.75 * S, 0.6 * S),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, opacity: 0 })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.002;
  m.visible = false;
  stage.add(m);
  return m;
})();

// ---------------------------------------------------------------------------
// Character
// ---------------------------------------------------------------------------
const charBox = new THREE.Group();     // moved to keep the climb's root motion continuous
stage.add(charBox);

let model, mixer, actions = {}, hips;
let pitPos = new THREE.Vector3(), standPos = new THREE.Vector3();

async function loadCharacter() {
  const gltf = await new GLTFLoader().loadAsync('./assets/bambam.glb', (e) => {
    if (e.total) statusEl.textContent = `Loading Bam Bam… ${Math.round((e.loaded / e.total) * 100)}%`;
  });
  model = gltf.scene;
  model.scale.setScalar(S);
  model.traverse((o) => {
    if (o.isMesh) {
      o.frustumCulled = false; // skinned mesh bounds are unreliable
      if (o.material) { o.material.metalness = 0; o.material.roughness = 0.75; }
    }
  });
  charBox.add(model);
  hips = model.getObjectByName('mixamorigHips');

  mixer = new THREE.AnimationMixer(model);
  for (const clip of gltf.animations) actions[clip.name] = mixer.clipAction(clip);
  actions.climb.setLoop(THREE.LoopOnce, 1);
  actions.climb.clampWhenFinished = true;

  // Work out where the climb ends so idle/talk can carry on from that spot.
  const hipsTrack = (name) => gltf.animations.find((c) => c.name === name)
    .tracks.find((t) => t.name === 'mixamorigHips.position').values;
  const cv = hipsTrack('climb');
  const iv = hipsTrack('idle');
  const endX = cv[cv.length - 3], endZ = cv[cv.length - 1];
  pitPos.set(0, -CFG.ledge * S, 0);
  standPos.set((endX - iv[0]) * S, 0, (endZ - iv[2]) * S);

  mixer.addEventListener('finished', (e) => { if (e.action === actions.climb) afterClimb(); });
  model.visible = false;
}

// ---------------------------------------------------------------------------
// Sequence: open hole -> climb out -> close hole -> wave -> talk -> idle
// ---------------------------------------------------------------------------
let state = 'waiting';
let t = 0;
let tracked = false;
let voiceTimer = 0;

function play(name, fade = 0.25) {
  const next = actions[name];
  const prev = Object.values(actions).find((a) => a !== next && a.isRunning());
  next.reset().setEffectiveWeight(1).play();
  if (prev && fade > 0) prev.crossFadeTo(next, fade, false);
  else if (prev) prev.stop();
}

function beginSequence() {
  replayBtn.style.display = 'none';
  mixer.stopAllAction();
  charBox.position.copy(pitPos);
  actions.climb.reset().play();
  actions.climb.paused = true;
  model.visible = true;
  shadow.visible = false;
  shadow.material.opacity = 0;
  setHoleOpen(0);
  state = 'opening';
  t = 0;
}

function afterClimb() {
  actions.climb.stop();
  charBox.position.copy(standPos);
  play('wave', 0);
  shadow.visible = true;
  state = 'waving';
  t = 0;
}

function startTalking() {
  play('talk', 0.35);
  state = 'talking';
  voiceTimer = 0;
  voice.currentTime = 0;
  voice.play().catch(() => { voiceTimer = CFG.voiceFallback; });
}

function finishTalking() {
  if (state !== 'talking') return;
  play('idle', 0.4);
  state = 'done';
  replayBtn.style.display = 'block';
}
voice.addEventListener('ended', finishTalking);

const ease = (x) => 1 - Math.pow(1 - Math.min(Math.max(x, 0), 1), 3);
const tmp = new THREE.Vector3();

function update(dt) {
  t += dt;
  switch (state) {
    case 'opening':
      setHoleOpen(ease(t / CFG.openTime));
      if (t >= CFG.openTime) { actions.climb.paused = false; state = 'climbing'; }
      break;
    case 'waving':
      if (t < CFG.closeTime) setHoleOpen(1 - ease(t / CFG.closeTime));
      else setHoleOpen(0);
      if (t >= CFG.waveTime) startTalking();
      break;
    case 'talking':
      if (voiceTimer > 0) { voiceTimer -= dt; if (voiceTimer <= 0) finishTalking(); }
      break;
  }
  mixer.update(dt);

  if (shadow.visible && hips) {
    shadow.material.opacity = Math.min(1, shadow.material.opacity + dt * 2);
    hips.getWorldPosition(tmp);
    stage.worldToLocal(tmp);
    shadow.position.x = tmp.x;
    shadow.position.z = tmp.z;
  }
}

anchor.onTargetFound = () => {
  tracked = true;
  if (state === 'waiting') beginSequence();
  else if (state === 'talking' && voiceTimer <= 0) voice.play().catch(() => {});
};
anchor.onTargetLost = () => {
  tracked = false;
  voice.pause();
};

replayBtn.addEventListener('click', () => {
  voice.pause();
  if (tracked) beginSequence();
  else { mixer.stopAllAction(); model.visible = false; setHoleOpen(0); state = 'waiting'; replayBtn.style.display = 'none'; }
});

// ---------------------------------------------------------------------------
// Start (needs a tap so iPhones allow camera + sound)
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();

loadCharacter().then(() => {
  statusEl.textContent = '';
  startBtn.disabled = false;
  startBtn.textContent = 'Start';
}).catch((err) => {
  console.error(err);
  statusEl.textContent = 'Could not load Bam Bam. Please refresh.';
});

startBtn.addEventListener('click', async () => {
  startBtn.disabled = true;
  startBtn.textContent = 'Starting camera…';
  // Unlock audio inside the tap so it can play later.
  try { voice.muted = true; await voice.play(); voice.pause(); } catch (e) { /* ignore */ }
  voice.muted = false;
  voice.currentTime = 0;
  try {
    await mindar.start();
    $('start').style.display = 'none';
    clock.getDelta();
    renderer.setAnimationLoop(() => {
      const dt = Math.min(clock.getDelta(), 0.1);
      if (tracked) update(dt);
      renderer.render(scene, camera);
    });
  } catch (err) {
    console.error(err);
    startBtn.disabled = false;
    startBtn.textContent = 'Try again';
    statusEl.textContent = 'Camera not available. Allow camera access in your browser settings and try again.';
  }
});
