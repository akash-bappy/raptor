// RAPTOR 3D viewer: the CAD from bisg_isaac (assembly "Setup") as one glTF node per part, with an exploded view.
// three.js is vendored under ./vendor so the page works with no CDN. Loaded lazily when the section nears the viewport.
import * as THREE from 'three';
import { OrbitControls } from './vendor/jsm/controls/OrbitControls.js';
import { GLTFLoader } from './vendor/jsm/loaders/GLTFLoader.js';
import { toCreasedNormals } from './vendor/jsm/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from './vendor/jsm/environments/RoomEnvironment.js';

// glTF axes: x right, y up, z back (so the ZED Mini at the front sits at -z). Offsets are metres at full explode.
// `radial` multiplies by the sign of the part's own x and z, so each leg moves away from the centre.
// `spread` pulls a group's parts apart vertically, by that factor times their height difference.
// `order` is when the group leaves during the explode: 0 first. The frame never moves; everything else comes off it.
// `side` puts the label in the left or right column; without it the label goes on whichever side the part is on.
// `short` is the label text on the model, with the model numbers; `chip` is the list button, by role only; `name` heads
// the info panel and the hover tip. `bare` (the frame) gets no button and no label, and clicking it selects nothing.
// `tags` gives a group more than one label on the model, each on its own parts: one button in the list, a label per sensor.
const GROUPS = [
  { id: 'frame', short: 'Frame', name: 'Frame', bare: true, order: -1, off: [0, 0, 0], side: 'l',
    test: n => n.includes('bottomframe') || n === 'Component2' || n === 'left' || n === 'right' || n.includes('MountingV3')
      || /^tn__Part1_(f5|[234]_h7)$/.test(n) || n === 'tn__Part2_1_h7',
    note: 'The airframe as one piece: the bottom plate with the four duct rings (inner radius 68.6 mm), two hex-lattice side walls 40 mm tall, and the top plate over the ducts, about 353 × 295 mm, that carries the motor mounts. Underneath, a long mounting plate that the electronics bolt to, and four U-shaped legs. Everything else hangs from or sits on it. This CAD export carries the older 9.7 cm legs; the twin draws 14 cm legs over it.' },
  { id: 'compute', short: 'Jetson Orin NX', chip: 'Companion computer', name: 'Jetson Orin NX and connectors', order: 2, off: [0, -0.17, -0.01], side: 'l',
    test: n => /ORIN_NX|P3636|^HXB_|^WAIK_|MUB04HA0|HHF14A0002SAN|ADMI2E|^FIT_|^DZ$|^LED\d|^DY_|DIANYUAN|^M3X6|^MANIFOLD_SOLID/.test(n),
    note: 'Jetson Orin NX on Seeed’s A603 carrier, with its heat sink and fan. The connectors are from the CAD; the board’s print, its smaller parts and the finned heat sink are drawn from the maker’s photos and drawings. It hangs under the frame. Runs the ZED stack, MAVROS and the mission code.' },
  { id: 'fc', short: 'Pixracer Pro', chip: 'Flight controller', name: 'Pixracer Pro flight controller', order: 2, off: [0, 0.1, 0], side: 'r',
    test: n => n.startsWith('PixracerPro'),
    note: 'mRo Pixracer Pro running PX4, standing on the bottom plate in the middle of the frame, between the plates, from mRo’s CAD model, finished as the real board. Its IMU, barometer and magnetometer are the flight controller’s own sensors. Placed by hand: the Onshape assembly does not have it yet.' },
  // Herelink air unit: hidden for now (a part with no group is not drawn). Uncomment to show it again.
  // { id: 'herelink', short: 'Herelink air unit', chip: 'Radio link', name: 'Herelink air unit', order: 2, off: [0, 0.14, 0], side: 'l',
  //   test: n => n.startsWith('HerelinkAirUnit'),
  //   note: 'Herelink 1.1 air unit, the radio link for control, telemetry and video, in front of the flight controller between the plates, from its case CAD model. Placed by hand: the Onshape assembly does not have it yet.' },
  { id: 'zed', short: 'ZED Mini', chip: 'Stereo camera', name: 'ZED Mini', order: 0, off: [0, -0.005, -0.14],
    test: n => n.includes('ZEDMSTEP'),
    note: 'Stereo camera on the front, 125 mm wide with a 63 mm baseline. Gives visual-inertial odometry and depth over USB 3.' },
  { id: 'siyi', short: 'SIYI A8 Mini', chip: 'Gimbal camera', name: 'SIYI A8 Mini gimbal', order: 1, off: [0, -0.09, -0.06], side: 'r',
    test: n => n.includes('CameraMainMount'),
    note: 'SIYI A8 Mini gimbal camera on its damped mount, under the front of the frame behind the ZED Mini. Drawn from SIYI’s own model, finished as in their product photos: black anodised aluminium, rubber dampers and a glass lens. The Onshape assembly marks it hidden and the twin leaves it out.' },
  { id: 'down', short: 'LW20/C · PMW3901', tags: [{ short: 'LW20/C', test: n => n.includes('LightwareLW20') }, { short: 'PMW3901' }], chip: 'Rangefinder and optical flow', name: 'LW20/C rangefinder and PMW3901 optical flow', order: 0, off: [0, -0.07, 0.12],
    test: n => n.includes('LightwareLW20') || (/^tn__Part[2-8]_f5$|^tn__Part1_1_h7$/.test(n) && n !== 'tn__Part2_1_h7'),
    note: 'The two downward sensors at the rear. The Lightware LW20/C, 5 cm to 100 m, in its silver aluminium housing with two lenses (LightWare’s own model), gives height above the floor for the EKF. The Holybro PMW3901 flow sensor beside it gives horizontal velocity over a textured floor.' },
];
// What each part looks like on the real drone, matched by node name. The CAD colours are Onshape defaults, so they are
// replaced: a carbon-fibre top plate, matte black prints, PCBs, metal connector shells and anodised sensor housings.
// Parts that match nothing keep their CAD colour.
const PRINT = { color: 0x232427, roughness: 0.78 };                  // matte black PLA/PETG
const PLASTIC = { color: 0x161618, roughness: 0.5 };                // moulded connector bodies, sensor housings
// Component models. The ZED Mini (Stereolabs'), the LW20/C (LightWare's), the A8 Mini (SIYI's), the Pixracer Pro and the
// Herelink air unit come from detailed models (tools/export_site_model.py --vendor) in their own colours; 'maker' keeps them. Component shells
// are silver so they stand apart from the black frame; lenses stay glass.
const SILVER = { color: 0xc7c9cc, roughness: 0.35, metalness: 0.6 };   // part diffuse, so it reads silver from any side
const FINISHES = [
  [n => n === 'Component2', 'carbon'],
  [n => n.includes('bottomframe') || n === 'left' || n === 'right' || n.includes('MountingV3')
    || /^tn__Part1_(f5|[1234]_h7)$/.test(n) || n === 'tn__Part2_1_h7', PRINT],
  [n => /ZEDMSTEP|CameraMainMount|^PixracerPro/.test(n), 'exact'],                            // materials set by the export script
  [n => /ORIN_NX|P3636|^HXB_|^WAIK_|MUB04HA0|HHF14A0002SAN|ADMI2E|^FIT_|^DZ$|^LED\d|^DY_|DIANYUAN|^M3X6|^MANIFOLD_SOLID/.test(n), 'exact'],   // the Jetson, too
  [n => /LightwareLW20|^HerelinkAirUnit/.test(n), 'maker'],
  [n => /^tn__Part[23]_f5$/.test(n), { color: 0x141516, roughness: 0.45, clearcoat: 0.3 }],           // flow board, sensor
  [n => /^tn__Part[45]_f5$/.test(n), { color: 0xb08d57, roughness: 0.35, metalness: 1 }],              // brass standoffs
];

// Twill weave for the carbon plate, drawn once on a canvas. Tows alternate direction in a 2/2 twill.
function carbonTexture() {
  const c = document.createElement('canvas'), N = 8, S = 16;
  c.width = c.height = N * S;
  const x = c.getContext('2d');
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const warp = (i + j) % 4 < 2, gr = warp ? x.createLinearGradient(0, j * S, 0, j * S + S) : x.createLinearGradient(i * S, 0, i * S + S, 0);
    gr.addColorStop(0, '#0b0b0d'); gr.addColorStop(0.5, '#2c2d31'); gr.addColorStop(1, '#0b0b0d');
    x.fillStyle = gr; x.fillRect(i * S, j * S, S, S);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
let carbonMap = null;
function finish(name, cad, geo) {
  const f = (FINISHES.find(([t]) => t(name)) || [])[1];
  const base = { side: THREE.DoubleSide, roughness: 0.6, metalness: 0.05 };
  if (f === 'exact') return new THREE.MeshPhysicalMaterial({ ...base, color: cad.color, map: cad.map, roughness: cad.roughness,
    metalness: cad.metalness, userData: { real: true } });     // 'real' parts carry no CAD edge lines unless ghosted
  if (f === 'maker') {             // the maker's colour; on the sensors, glass for blue lenses and steel for grey screws
    const c = cad.color, hsl = c.getHSL({}), sensor = /LightwareLW20|HerelinkAirUnit/.test(name);
    if (sensor && c.b > c.r + 0.2) return new THREE.MeshPhysicalMaterial({ ...base, color: c, roughness: 0.05, metalness: 0.3, clearcoat: 1 });
    if (sensor && hsl.s < 0.1 && hsl.l > 0.2) return new THREE.MeshPhysicalMaterial({ ...base, ...SILVER, color: c });
    return new THREE.MeshPhysicalMaterial({ ...base, color: c, roughness: 0.45, metalness: 0.3 });
  }
  if (f === 'carbon') {
    carbonMap ||= carbonTexture();
    const p = geo.attributes.position, nrm = geo.attributes.normal, uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {                 // one weave repeat per 12 mm, seen from above; cut edges stay plain
      if (Math.abs(nrm.getY(i)) < 0.5) continue;
      uv[2 * i] = p.getX(i) / 0.012; uv[2 * i + 1] = p.getZ(i) / 0.012;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return new THREE.MeshPhysicalMaterial({ ...base, map: carbonMap, roughness: 0.55, clearcoat: 0.8, clearcoatRoughness: 0.18 });
  }
  if (f) return new THREE.MeshPhysicalMaterial({ ...base, ...f });
  return new THREE.MeshPhysicalMaterial({ ...base, color: cad.color });
}
const LAST = Math.max(...GROUPS.map(g => g.order));
const STAGGER = 0.42;                                 // share of the explode over which the groups set off in turn

const $ = id => document.getElementById(id);
const root = $('model-viewer');
if (!root) throw new Error('no #model-viewer');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
// In the home page's scroll tour the page drives the model (hero-tour.js): it does not spin or take the pointer, and it
// is drawn only when the scroll position changes, so a still page costs nothing.
const tour = !reduced && !!root.closest('[data-tour]');
const stage = $('mv-stage'), status = $('mv-status'), tip = $('mv-tip'), labelLayer = $('mv-labels');

function fail(msg) { status.textContent = msg; status.hidden = false; }

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch (e) {
  fail('The 3D view needs WebGL, which this browser does not offer.');
  throw e;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, tour ? 1.5 : 2));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = !tour;                    // no floor shadow in the home page's tour
renderer.shadowMap.type = THREE.VSMShadowMap;         // soft contact shadow on the floor; only the floor receives
renderer.domElement.setAttribute('role', 'img');
renderer.domElement.setAttribute('aria-label', tour ? '3D model of the RAPTOR airframe. Scrolling turns it and brings out one part at a time.'
  : 'Interactive 3D model of the RAPTOR airframe. Drag to rotate. Use the Explode button to pull it apart.');
stage.prepend(renderer.domElement);

// ---- scene: image-based light, a key light that casts the floor shadow, a cool rim from behind -----
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.85;
scene.add(new THREE.HemisphereLight(0xffffff, 0x3a4250, 0.45));
const sun = new THREE.DirectionalLight(0xffffff, 1.5);
sun.position.set(0.35, 1.4, -0.45);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -0.5, right: 0.5, top: 0.5, bottom: -0.5, near: 0.4, far: 3 });
sun.shadow.radius = 10;
sun.shadow.blurSamples = 20;
sun.shadow.bias = -0.0004;
scene.add(sun);
const rim = new THREE.DirectionalLight(0xcfe8ff, 0.7);
rim.position.set(-0.7, 0.45, 1);
scene.add(rim);
const under = new THREE.DirectionalLight(0xffffff, 0);  // lit by the tour for the frame, which it shows from below
under.position.set(0.55, -1, -0.35);
scene.add(under);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.ShadowMaterial({ opacity: 0.3 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
floor.visible = !tour;
scene.add(floor);

const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 20);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.enablePan = false;
controls.enableZoom = false;            // wheel zoom would hijack page scroll; turned on after a click
controls.autoRotate = !reduced && !tour;
controls.autoRotateSpeed = 0.8;
renderer.domElement.style.touchAction = 'pan-y';   // vertical swipes still scroll the page on phones

const BASE_DIR = new THREE.Vector3(0.62, 0.42, -0.66).normalize();
camera.position.copy(BASE_DIR);
controls.target.set(0, 0, 0);

const groups = GROUPS.map(g => ({ ...g, parts: [], meshes: [], prog: 0, box: new THREE.Box3() }));
const meshes = [];
const allBox = new THREE.Box3();
let explode = 0, anim = null, viewAnim = null, visible = false, raf = 0, hoverGroup = null, selGroup = null;
let focusFrom = null, focusTo = null, focusT = 0;      // the scroll tour: the part the focus leaves and the one it goes to
let frameK = 1;                                        // and how far back the camera stands
let focusFit = [null, null];                            // and the free area on screen for each of them (see fitView)
let turnDeg = 43, tiltDeg = 25;                        // and where it looks from: degrees round from the front, and above level
let PARTS = [], shadowBase = 0.3, loaded = false, labelsOn = true, zoomK = 1, lastZoom = -1e9, lastT = 0, snapCam = true;

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = w / h < 1 ? 40 : 30;                  // a little wider on portrait screens
  camera.updateProjectionMatrix();
  invalidate();
}
new ResizeObserver(resize).observe(stage);

// ---- explode ----------------------------------------------------------------------------------
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp01 = v => Math.min(1, Math.max(0, v));
const tmpBox = new THREE.Box3(), tmpV = new THREE.Vector3();

function applyExplode() {
  allBox.makeEmpty();
  for (const g of groups) {
    g.prog = g.order < 0 ? 0 : clamp01((explode - (g.order / LAST) * STAGGER) / (1 - STAGGER));
    const e = ease(g.prog);
    const o = g.off, r = g.radial || [0, 0, 0];
    g.box.makeEmpty();
    for (const p of g.parts) {
      const sx = Math.sign(p.c.x) || 1, sz = Math.sign(p.c.z) || 1;
      p.off.set(
        (o[0] + r[0] * sx) * e,
        (o[1] + (g.spread ? (p.c.y - g.meanY) * g.spread : 0)) * e,
        (o[2] + r[2] * sz) * e,
      );
      p.node.position.copy(p.base).add(p.off);
      p.node.scale.copy(p.scale0);
      tmpBox.copy(p.box).translate(p.off);
      g.box.union(tmpBox);
    }
    allBox.union(g.box);
  }
  floor.position.y = allBox.min.y - 0.012;
  floor.material.opacity = shadowBase * (1 - 0.5 * explode);   // the stacked shadows of a spread model get muddy
  updateTraces();
}

function setExplode(v) {
  explode = clamp01(v);
  if (loaded) applyExplode();
  toggle.textContent = explode > 0.5 ? 'Assemble' : 'Explode';
  invalidate();
}

function tweenExplode(to) {
  if (reduced) return setExplode(to);
  anim = { from: explode, to, t0: performance.now(), dur: 900 + 900 * Math.abs(to - explode) };
  invalidate();
}

// Dashed leaders from where each part sits in the assembly to where it is now, as in a drawn exploded view.
// One per part for groups that split outward (walls, legs), one per group centre otherwise.
const traceGeo = new THREE.BufferGeometry();
const traceMat = new THREE.LineDashedMaterial({ dashSize: 0.007, gapSize: 0.005, transparent: true, opacity: 0.55, depthWrite: false });
const traces = new THREE.LineSegments(traceGeo, traceMat);
traces.renderOrder = 2;
traces.frustumCulled = false;
scene.add(traces);
let traceSrc = [];

function buildTraces() {
  traceSrc = [];
  for (const g of groups) {
    if (g.order < 0) continue;
    if (g.radial) for (const p of g.parts) traceSrc.push({ g, parts: [p] });
    else traceSrc.push({ g, parts: g.parts });
  }
  traceGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(traceSrc.length * 6), 3));
}

function updateTraces() {
  const pos = traceGeo.getAttribute('position');
  if (!pos) return;
  traceSrc.forEach((t, i) => {
    const a = tmpV.set(0, 0, 0);
    for (const p of t.parts) a.add(p.c);
    a.divideScalar(t.parts.length);
    pos.setXYZ(i * 2, a.x, a.y, a.z);
    for (const p of t.parts) a.add(p.off.clone().divideScalar(t.parts.length));
    pos.setXYZ(i * 2 + 1, a.x, a.y, a.z);
  });
  pos.needsUpdate = true;
  traces.computeLineDistances();
  traces.visible = explode > 0.01;
}

// ---- focusing on one group (the scroll tour) ----------------------------------------------------
// The camera closes in on one group, which stays where it belongs (updateRig), and the others turn nearly clear. The
// focus moves straight from focusFrom to focusTo as focusT runs from 0 to 1; null stands for the whole drone.
// The printed mount is a satin grey while the frame is in focus, so that it stands out from the black plates.
const mountLit = { color: new THREE.Color(0x9aa3ae), roughness: 0.34, metalness: 0.45 };
const GHOST = 0.03;                                   // how solid the other groups stay (0.03: 97% clear)

// Each mesh has two materials: its finish and a see-through copy. The copy is swapped in, rather than the finish turned
// transparent and back, so nothing about a material changes while the model is on screen.
function setLook(mesh, ghost, opacity) {
  mesh.material = mesh.userData[ghost ? 'ghost' : 'solid'];
  if (ghost) mesh.material.opacity = opacity;
}

// The model with one group in focus, or whole for null.
function showFocus(focus) {
  const bare = !!focus?.bare;                           // the frame: the other groups go altogether, not just see-through
  under.intensity = bare ? 1.3 : 0;
  for (const g of groups) {
    const ghost = !!focus && g !== focus, line = ghost ? edgeDim : focus && g.bare ? edgeBold : edgeMat;
    // Green outline on the part in focus, off for now. To show it again: line = g === focus && !g.bare ? edgeHot : ...
    for (const m of g.meshes) {
      setLook(m, ghost, bare ? 0 : GHOST);
      if (m.userData.edges) {
        m.userData.edges.material = line;
        m.userData.edges.visible = ghost ? !bare : !m.material.userData.real;
      }
      if (m.userData.mount) {
        const { color, roughness, metalness } = g === focus ? mountLit : mountBase;
        m.material.color.copy(color);
        Object.assign(m.material, { roughness, metalness });
      }
    }
  }
}
const mountBase = { color: new THREE.Color(PRINT.color), roughness: PRINT.roughness, metalness: 0.05 };

// Between two parts the tour cross-fades two finished pictures: the model focused on the one and on the other. Fading
// each mesh on its own looked wrong part way, with insides showing through shells and parts popping in and out.
let fadeFrom = null;                                   // a copy of the first picture, at the size of the canvas
const bufferSize = new THREE.Vector2();
const fadeQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  uniforms: { map: { value: null } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: 'uniform sampler2D map; varying vec2 vUv; void main() { gl_FragColor = texture2D(map, vUv); }',
  depthTest: false, depthWrite: false, transparent: true,
  blending: THREE.CustomBlending, blendSrc: THREE.ConstantAlphaFactor, blendDst: THREE.OneMinusConstantAlphaFactor,
}));
fadeQuad.frustumCulled = false;

function draw() {
  if (!focusFrom && !focusTo && !tour) return renderer.render(scene, camera);      // paint() has set the materials
  const mix = focusFrom === focusTo ? 1 : focusT;
  if (mix <= 0 || mix >= 1) {                           // holding on one view: a single picture
    showFocus(mix >= 1 ? focusTo : focusFrom);
    return renderer.render(scene, camera);
  }
  renderer.getDrawingBufferSize(bufferSize);
  if (!fadeFrom || fadeFrom.image.width !== bufferSize.x || fadeFrom.image.height !== bufferSize.y) {
    fadeFrom?.dispose();
    fadeFrom = fadeQuad.material.uniforms.map.value = new THREE.FramebufferTexture(bufferSize.x, bufferSize.y);
  }
  showFocus(focusFrom);
  renderer.render(scene, camera);
  renderer.copyFramebufferToTexture(fadeFrom);
  showFocus(focusTo);
  renderer.render(scene, camera);
  fadeQuad.material.blendAlpha = 1 - mix;               // the first picture over the second, fading away
  renderer.autoClear = false;
  renderer.render(fadeQuad, camera);
  renderer.autoClear = true;
}
const sphere = new THREE.Sphere();

// ---- camera framing ---------------------------------------------------------------------------
// The distance that fits the corners of the given parts' boxes, checked from eight headings around the vertical at
// the current elevation. Taking the worst heading keeps the distance still while the model spins. `gutter` is the
// share of the width kept free on each side for the label columns.
const camDir = new THREE.Vector3(), wantTarget = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), fR = new THREE.Vector3(), fU = new THREE.Vector3(), fD = new THREE.Vector3(), fQ = new THREE.Vector3();
const corner = new THREE.Vector3();

// ---- fitting a part to the free area (the scroll tour) ----------------------------------------
// The tour tells the viewer, for each part, the rectangle of the screen that its caption leaves free (hero-tour.js: fit):
// centre, half size and how much of it the part may fill, in screen units (-1 to 1, up and right). The camera then stands
// at the distance where the part's projected box fills that share of it, and the picture is moved to put the box in the
// middle of it. The box is found from some of the part's own vertices, seen from the direction the part's own step looks
// from (fit.turn, fit.tilt): so the fit changes smoothly while the camera swings between steps, and is exact where it holds.
const fitCam = new THREE.PerspectiveCamera(), fitV = new THREE.Vector3(), fitDir = new THREE.Vector3(), groupPoints = new Map();
function extents(points, centre, dist, dir) {
  Object.assign(fitCam, { fov: camera.fov, aspect: camera.aspect, near: camera.near, far: camera.far });
  fitCam.updateProjectionMatrix();
  fitCam.position.copy(centre).addScaledVector(dir, dist);
  fitCam.lookAt(centre);
  fitCam.updateMatrixWorld();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [mesh, v] of points) {
    fitV.copy(v).applyMatrix4(mesh.matrixWorld).project(fitCam);
    if (fitV.x < x0) x0 = fitV.x; if (fitV.x > x1) x1 = fitV.x;
    if (fitV.y < y0) y0 = fitV.y; if (fitV.y > y1) y1 = fitV.y;
  }
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, hw: (x1 - x0) / 2, hh: (y1 - y0) / 2 };
}
// A group (null: the whole drone) seen from `centre` along `dir`: [the distance that fills fit.fill of the area (the
// distance given, if fit.fill is 0), and how far to move the picture to put the part in the middle of the area].
function fitView(g, fit, centre, dist, dir) {
  const key = g || 'all';
  if (!groupPoints.has(key)) groupPoints.set(key, samplePoints(g ? g.meshes : meshes, 2500));
  const points = groupPoints.get(key);
  let e = extents(points, centre, dist, dir);
  for (let i = 0; fit.fill && i < 2; i++) {            // sizes go as 1 / distance: the second pass takes out what that gets wrong
    dist /= fit.fill * Math.min(fit.hw / e.hw, fit.hh / e.hh);
    e = extents(points, centre, dist, dir);
  }
  return [dist, fit.cx - e.cx, fit.cy - e.cy];
}
function applyOffset(ox, oy) {                          // the picture moved right by ox and up by oy, in screen units
  const w = stage.clientWidth, h = stage.clientHeight, v = camera.view;
  if (!w || !h) return;
  const X = -ox / 2 * w, Y = oy / 2 * h;
  if (v && v.enabled ? v.fullWidth === w && v.fullHeight === h && v.offsetX === X && v.offsetY === Y : !ox && !oy) return;
  camera.setViewOffset(w, h, X, Y, w, h);               // the size of the canvas, so that its aspect is kept
}
function fitDistance(parts, centre, gutter = 0, look = camDir) {
  const vt = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2), ht = vt * camera.aspect * (1 - 2 * gutter);
  let need = 0;
  for (let a = 0; a < 8; a++) {
    fD.copy(look).applyAxisAngle(UP, (a * Math.PI) / 4);
    fR.crossVectors(UP, fD);
    if (fR.lengthSq() < 1e-6) fR.set(1, 0, 0); else fR.normalize();
    fU.crossVectors(fD, fR);
    for (const p of parts) {
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? p.box.max.x : p.box.min.x, i & 2 ? p.box.max.y : p.box.min.y, i & 4 ? p.box.max.z : p.box.min.z);
        fQ.copy(corner).add(p.off).sub(centre);
        const d = fQ.dot(fD);
        need = Math.max(need, Math.abs(fQ.dot(fR)) / ht + d, Math.abs(fQ.dot(fU)) / vt + d);
      }
    }
  }
  return need * 1.05;
}
const allParts = () => groups.flatMap(g => g.parts);
// Labels on the model need side room; they fade in with the explode, so the room opens up with them.
const labelRoom = () => (stage.clientWidth >= 540 ? (selGroup ? 1 : labelsOn ? clamp01((explode - 0.3) / 0.4) : 0) : 0);

// Ease the camera toward its framing every frame. A wheel or pinch zoom changes zoomK, a factor on top of the fit,
// so the user's zoom survives exploding and selecting.
function updateRig(dt, now) {
  camDir.copy(camera.position).sub(controls.target);
  let dist = camDir.length();
  camDir.divideScalar(dist || 1);
  if (tour) {
    const a = THREE.MathUtils.degToRad(turnDeg), e = THREE.MathUtils.degToRad(tiltDeg);
    camDir.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
  }
  const gutter = 125 / Math.max(stage.clientWidth, 1) * labelRoom();
  allBox.getCenter(wantTarget);
  const full = fitDistance(PARTS, wantTarget, gutter, tour ? BASE_DIR : camDir);     // in the tour, one size from every angle
  let want = full * frameK;
  if (selGroup) {
    selGroup.box.getCenter(wantTarget);
    want = THREE.MathUtils.clamp(fitDistance(selGroup.parts, wantTarget, gutter) * 1.8, full * 0.42, full);
  }
  let offset = [0, 0];
  if (focusFrom || focusTo) {
    // The sphere round a group looks the same size from any angle, so the camera can turn about it and the part never
    // leaves the frame: at most 2/3 of the height and, on wide screens, 2/5 of the width, clear of the caption cards.
    const vt = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2), ht = vt * camera.aspect, all = want, mid = wantTarget.clone();
    const look = (g, fit) => {
      let centre = mid, dist = all;
      if (g) {
        g.box.getBoundingSphere(sphere);
        const close = sphere.radius / Math.min(vt * 0.66, ht * (camera.aspect > 1 ? 0.4 : 0.8));
        // never farther than the whole drone (the frame, its full width, is as far as that: data-zoom brings it nearer)
        centre = sphere.center.clone();
        dist = Math.min(close, all * (g.bare ? (camera.aspect > 1 ? 1 : 0.9) : 0.85));
      }
      if (!fit) return [centre, dist, 0, 0];
      const a = THREE.MathUtils.degToRad(fit.turn), t = THREE.MathUtils.degToRad(fit.tilt);
      fitDir.set(Math.sin(a) * Math.cos(t), Math.sin(t), -Math.cos(a) * Math.cos(t));
      const [d, ox, oy] = fitView(g, fit, centre, dist, fitDir);
      return [centre, d, ox, oy];
    };
    const e = focusT, [from, near, ax, ay] = look(focusFrom, focusFit[0]), [to, far, bx, by] = look(focusTo, focusFit[1]);
    offset = [ax + (bx - ax) * e, ay + (by - ay) * e];
    wantTarget.lerpVectors(from, to, e);
    // on the way from one part to the next, stand back by the distance between them, so neither is lost (not into a step
    // that says glide: the camera then goes straight there, at the sizes the two have)
    const back = focusFit[1] && focusFit[1].glide ? 0 : 1;
    want = near * Math.pow(far / near, e) + back * from.distanceTo(to) * Math.sin(Math.PI * e) ** 2;
  }
  if (tour) applyOffset(offset[0], offset[1]);
  controls.minDistance = want * 0.35;
  controls.maxDistance = want * 2.6;
  const k = snapCam || reduced || tour ? 1 : 1 - Math.exp(-dt * 6);
  if (now - lastZoom < 450) zoomK = THREE.MathUtils.clamp(dist / want, 0.35, 2.6);
  else dist += (want * zoomK - dist) * k;
  const moved = controls.target.distanceTo(wantTarget);
  controls.target.lerp(wantTarget, k);
  camera.position.copy(controls.target).addScaledVector(camDir, dist);
  snapCam = false;
  return moved > 1e-4 || Math.abs(dist - want * zoomK) > 1e-4;
}

const VIEWS = { iso: [0.62, 0.42, -0.66], top: [0, 1, 0.02], front: [0, 0.12, -1], side: [1, 0.12, 0], under: [0.25, -1, -0.35] };
function goView(name) {
  setSpin(false);
  const to = new THREE.Vector3(...VIEWS[name]).normalize();
  const from = camera.position.clone().sub(controls.target).normalize();
  viewAnim = { from, q: new THREE.Quaternion().setFromUnitVectors(from, to), t0: performance.now(), dur: reduced ? 0 : 750 };
  invalidate();
}
const qI = new THREE.Quaternion(), qT = new THREE.Quaternion();
function stepView(now) {
  const k = viewAnim.dur ? ease(Math.min(1, (now - viewAnim.t0) / viewAnim.dur)) : 1;
  const d = camera.position.distanceTo(controls.target);
  qT.copy(qI).slerp(viewAnim.q, k);
  camera.position.copy(controls.target).addScaledVector(viewAnim.from.clone().applyQuaternion(qT), d);
  if (k >= 1) { viewAnim = null; return false; }
  return true;
}

// ---- appearance of hover and selection --------------------------------------------------------
// With a part selected the rest turns to an x-ray: near-clear faces with faint edges, so the part reads in context.
const accent = new THREE.Color();
const edgeMat = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.32 });
const edgeGhost = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.28, depthWrite: false });
const edgeHot = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.95 });
const edgeDim = new THREE.LineBasicMaterial({ transparent: true, depthWrite: false });      // tour: out of focus
const edgeBold = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.32 });         // tour: the frame in focus
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function paint() {
  accent.set(css('--accent') || '#0f766e');
  const dark = new THREE.Color(css('--bg') || '#fff').getHSL({}).l < 0.5;
  edgeGhost.color.set(css('--muted') || '#888');
  edgeMat.color.set(dark ? 0xffffff : 0x000000);          // the parts are mostly black: light edges on a dark page
  edgeMat.opacity = dark ? 0.14 : 0.32;
  edgeHot.color.copy(accent);
  edgeDim.color.copy(edgeMat.color);
  edgeDim.opacity = edgeMat.opacity * 0.25;
  edgeBold.color.copy(edgeMat.color);
  traceMat.color.copy(accent);
  traceMat.opacity = selGroup ? 0.25 : 0.6;
  shadowBase = dark ? 0.55 : 0.22;
  floor.material.opacity = shadowBase * (1 - 0.5 * explode);
  for (const g of groups) {
    const sel = g === selGroup, hot = sel || g === hoverGroup, ghost = !!selGroup && !hot;
    for (const m of g.meshes) {
      const mat = m.userData.solid;
      // Green tint on the picked or hovered part, off for now.
      // mat.emissive.copy(accent);
      // mat.emissiveIntensity = sel ? 0.22 : hot ? 0.45 : 0;
      setLook(m, ghost, 0.06);
      m.castShadow = !ghost;
      // Green outline on the picked or hovered part, off for now:  hot ? edgeHot : ghost ? edgeGhost : edgeMat
      if (m.userData.edges) {
        m.userData.edges.material = ghost ? edgeGhost : edgeMat;
        m.userData.edges.visible = !mat.userData.real || ghost;
      }
    }
    for (const t of g.marks || []) { t.label.classList.toggle('on', hot); t.leader.classList.toggle('on', hot); }
  }
  document.querySelectorAll('#mv-list button').forEach(b => {
    const g = groups.find(x => x.id === b.dataset.id);
    b.classList.toggle('hover', g === hoverGroup);
    b.setAttribute('aria-pressed', String(g === selGroup));
  });
  invalidate();
}
new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paint);

function select(g) {
  selGroup = g === selGroup ? null : g;
  const info = $('mv-info');
  if (selGroup) {
    info.innerHTML = '';
    const h = document.createElement('b'); h.textContent = selGroup.name;
    const p = document.createElement('span'); p.textContent = selGroup.note;
    const n = document.createElement('em'); n.textContent = `${selGroup.parts.length} CAD part${selGroup.parts.length === 1 ? '' : 's'} · Esc or click empty space to clear`;
    info.append(h, p, n);
  } else {
    info.textContent = 'Pick a part above or click it in the model. Pick it again, press Esc or click empty space to see the whole drone.';
  }
  paint();
}

function setHover(g) {
  if (g === hoverGroup) return;
  hoverGroup = g;
  paint();
}

// ---- labels -----------------------------------------------------------------------------------
// Callouts as in a drawn exploded view: a dot on each group, a leader to a label in a column beside the model.
// Shown once a group has come off the frame, and always for the selected one. They duplicate the list buttons for
// pointer users, so they stay out of the tab order and the accessibility tree.
const SVGNS = 'http://www.w3.org/2000/svg';
const leaders = document.createElementNS(SVGNS, 'svg');
leaders.setAttribute('class', 'mv-leaders');
labelLayer.appendChild(leaders);
const proj = new THREE.Vector3();
function buildLabels() {
  for (const g of groups) {
    if (g.bare) continue;
    // A tag without a test takes the parts the tags before it left.
    let rest = g.parts;
    g.marks = (g.tags || [{ short: g.short }]).map(t => {
      const parts = t.test ? rest.filter(p => t.test(p.node.name)) : rest;
      rest = rest.filter(p => !parts.includes(p));
      const el = document.createElement('div');
      el.className = 'mv-label';
      el.textContent = t.short;
      el.addEventListener('click', () => select(g));
      el.addEventListener('pointerenter', () => setHover(g));
      el.addEventListener('pointerleave', () => setHover(null));
      labelLayer.appendChild(el);
      const leader = document.createElementNS(SVGNS, 'path'), dot = document.createElementNS(SVGNS, 'circle');
      dot.setAttribute('r', '3.5');
      leaders.append(leader, dot);
      return { g, parts, side: t.side || g.side, label: el, leader, dot };
    });
  }
}
const toScreen = (v, w, h) => [(v.x + 1) / 2 * w, (1 - v.y) / 2 * h];
function updateLabels() {
  const w = stage.clientWidth, h = stage.clientHeight, roomy = w >= 540;
  leaders.setAttribute('viewBox', `0 0 ${w} ${h}`);
  // Screen extent of the model, from the projected part boxes, so the columns sit just clear of it.
  let minX = Infinity, maxX = -Infinity;
  for (const p of selGroup ? selGroup.parts : PARTS) {
    for (let i = 0; i < 8; i++) {
      proj.set(i & 1 ? p.box.max.x : p.box.min.x, i & 2 ? p.box.max.y : p.box.min.y, i & 4 ? p.box.max.z : p.box.min.z).add(p.off).project(camera);
      const x = (proj.x + 1) / 2 * w;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
  }
  const mid = (minX + maxX) / 2, cols = { l: [], r: [] };
  for (const g of groups) {
    if (g.bare) continue;
    const show = roomy && (selGroup ? g === selGroup : labelsOn && (g.order < 0 ? explode : g.prog) > 0.65);
    for (const t of g.marks) {
      t.label.classList.toggle('show', show);
      t.leader.style.display = t.dot.style.display = show ? '' : 'none';
      if (!show || !t.parts.length) continue;
      proj.set(0, 0, 0);
      for (const p of t.parts) proj.add(p.c).add(p.off);
      const [x, y] = toScreen(proj.divideScalar(t.parts.length).project(camera), w, h);
      let side = t.side;
      if (!side || selGroup) {                        // auto side, with a little hysteresis so it does not flicker
        if (!t.autoSide || Math.abs(x - mid) > 12) t.autoSide = x < mid ? 'l' : 'r';
        side = t.autoSide;
      }
      cols[side].push({ t, x, y, lw: t.label.offsetWidth });
    }
  }
  const GAP = 26, PAD = 14;
  for (const side of ['l', 'r']) {
    const col = cols[side].sort((a, b) => a.y - b.y);
    for (let i = 0; i < col.length; i++) col[i].ly = Math.max(col[i].y, i ? col[i - 1].ly + GAP : PAD);   // push down past the one above
    for (let i = col.length - 1; i >= 0; i--) col[i].ly = Math.min(col[i].ly, i < col.length - 1 ? col[i + 1].ly - GAP : h - PAD);   // and back up off the bottom
    for (const c of col) {
      const edge = side === 'l' ? Math.max(c.lw + 8, minX - 18) : Math.min(w - c.lw - 8, maxX + 18);
      const knee = side === 'l' ? edge + 10 : edge - 10;
      c.t.label.classList.toggle('l', side === 'l');
      c.t.label.style.transform = `translate(${(side === 'l' ? edge - c.lw : edge).toFixed(1)}px, ${c.ly.toFixed(1)}px)`;
      c.t.leader.setAttribute('d', `M${c.x.toFixed(1)} ${c.y.toFixed(1)}L${knee.toFixed(1)} ${c.ly.toFixed(1)}H${edge.toFixed(1)}`);
      c.t.dot.setAttribute('cx', c.x.toFixed(1));
      c.t.dot.setAttribute('cy', c.y.toFixed(1));
    }
  }
}

// ---- pins (the scroll tour's callout lines) ----------------------------------------------------
function samplePoints(list, max = 1500) {
  const total = list.reduce((s, m) => s + m.geometry.attributes.position.count, 0), step = Math.max(1, Math.ceil(total / max));
  return list.flatMap(mesh => {
    const p = mesh.geometry.attributes.position, out = [];
    for (let i = 0; i < p.count; i += step) out.push([mesh, new THREE.Vector3().fromBufferAttribute(p, i)]);
    return out;
  });
}
const meshesOf = parts => parts.flatMap(p => { const list = []; p.node.traverse(o => { if (o.isMesh) list.push(o); }); return list; });
// A point on the surface of a group for each caption's line to end at: the downward sensors have two captions, and the
// frame's is about the printed mount. It is found once, as the step sees the part when it holds (fit, from hero-tour.js):
// going from the line's start (canvas pixels) to the middle of the part, a little way in from where the part is first met,
// or, with `middle`, as near its middle as there is something to point at.
const pinRay = new THREE.Raycaster(), pinAt = new THREE.Vector2();
function pin(id, fit, starts, middle) {
  const g = groups.find(x => x.id === id);
  if (!g) return [];
  const lists = g.bare ? [g.meshes.filter(m => m.userData.mount)] : g.marks.map(t => meshesOf(t.parts));
  const w = stage.clientWidth, h = stage.clientHeight, a = THREE.MathUtils.degToRad(fit.turn), t = THREE.MathUtils.degToRad(fit.tilt);
  const dir = new THREE.Vector3(Math.sin(a) * Math.cos(t), Math.sin(t), -Math.cos(a) * Math.cos(t));
  const centre = g.box.getBoundingSphere(sphere).center.clone();
  scene.updateMatrixWorld();
  const [dist, ox, oy] = fitView(g, fit, centre, sphere.radius * 4, dir);
  return starts.map((s, i) => {
    const list = lists[Math.min(i, lists.length - 1)];
    const e = extents(samplePoints(list, 800), centre, dist, dir);           // this also leaves fitCam where the step looks from
    const mx = (e.cx + ox + 1) / 2 * w, my = (1 - e.cy - oy) / 2 * h, len = Math.hypot(mx - s.x, my - s.y), IN = 16;
    const hit = d => {
      const x = s.x + (mx - s.x) * d / len, y = s.y + (my - s.y) * d / len;
      pinRay.setFromCamera(pinAt.set(x / w * 2 - 1 - ox, 1 - y / h * 2 - oy), fitCam);
      return pinRay.intersectObjects(list, false)[0];
    };
    let found = null;
    if (middle) for (let d = len; d > 0 && !found; d -= 6) found = hit(d);
    else for (let d = 0; d <= len && !found; d += 6) { found = hit(d); if (found) found = hit(Math.min(len, d + IN)) || found; }
    return found ? [found.object, found.object.worldToLocal(found.point.clone())] : null;
  });
}
function where(pins) {                                  // where they are on the canvas now
  camera.updateMatrixWorld();
  return pins.map(p => p && toScreen(proj.copy(p[1]).applyMatrix4(p[0].matrixWorld).project(camera), stage.clientWidth, stage.clientHeight));
}

// ---- picking ----------------------------------------------------------------------------------
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function pick(ev) {
  scene.updateMatrixWorld();
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObjects(selGroup ? selGroup.meshes : meshes, false)[0];
  const g = hit && hit.object.userData.group;
  return g && !g.bare ? g : null;
}
let down = null, pending = null;
const canvas = renderer.domElement;
canvas.addEventListener('pointerdown', e => {
  down = { x: e.clientX, y: e.clientY, t: performance.now() };
  controls.enableZoom = true;
  viewAnim = null;
});
canvas.addEventListener('pointerup', e => {
  if (!down) return;
  const click = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5 && performance.now() - down.t < 400;
  down = null;
  if (click) { const g = pick(e); if (g) select(g); else if (selGroup) select(selGroup); }
});
canvas.addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse' || e.buttons) return;
  pending = e;
  if (!raf) invalidate();
  const r = stage.getBoundingClientRect();
  tip.style.transform = `translate(${e.clientX - r.left + 14}px, ${e.clientY - r.top + 14}px)`;
});
canvas.addEventListener('pointerleave', () => {
  pending = null;
  controls.enableZoom = false;
  tip.hidden = true;
  setHover(null);
});
canvas.addEventListener('wheel', () => { if (controls.enableZoom) lastZoom = performance.now(); }, { passive: true });
canvas.addEventListener('touchmove', e => { if (e.touches.length > 1) lastZoom = performance.now(); }, { passive: true });
controls.addEventListener('start', () => setSpin(false));
root.addEventListener('keydown', e => { if (e.key === 'Escape' && selGroup) select(selGroup); });

// ---- loop -------------------------------------------------------------------------------------
function invalidate() { if (!raf && visible) raf = requestAnimationFrame(frame); }
function frame(now) {
  raf = 0;
  const dt = Math.min(0.05, (now - (lastT || now)) / 1000);
  lastT = now;
  let again = false;
  if (anim) {
    const k = Math.min(1, (now - anim.t0) / anim.dur);
    setExplode(anim.from + (anim.to - anim.from) * k);   // linear here; each group eases on its own leg of the run
    if (k < 1) again = true; else anim = null;
  }
  if (pending) {
    const g = pick(pending); pending = null;
    if (g !== hoverGroup) {
      tip.hidden = !g;
      if (g) tip.textContent = g.name;
      canvas.style.cursor = g ? 'pointer' : '';
      setHover(g);
    }
  }
  if (loaded) {
    if (viewAnim && stepView(now)) again = true;
    if (updateRig(dt, now)) again = true;
  }
  if (controls.update() || controls.autoRotate) again = true;
  draw();
  if (loaded) updateLabels();
  if (tour && loaded) root.dispatchEvent(new Event('mv-draw'));       // the tour redraws its callout lines
  if (again) invalidate(); else lastT = 0;
}
new IntersectionObserver(es => { visible = es[0].isIntersecting; if (visible) invalidate(); }, { rootMargin: '100px' }).observe(stage);

// ---- controls ---------------------------------------------------------------------------------
const toggle = $('mv-toggle'), spinBtn = $('mv-spin'), labelBtn = $('mv-labels-btn');
toggle.addEventListener('click', () => tweenExplode(explode > 0.5 ? 0 : 1));

// Showcase (a [data-demo] section, on the home page): take the model apart once, shortly after most
// of it comes into view, so the components show without a click. Not for visitors who ask for
// reduced motion, and not once the visitor has used the viewer.
let touched = false;
root.addEventListener('pointerdown', () => { touched = true; }, { once: true });
root.addEventListener('keydown', () => { touched = true; }, { once: true });
function demo() {
  if (!root.closest('[data-demo]') || reduced || touched || new URLSearchParams(location.search).has('explode')) return;
  new IntersectionObserver((es, o) => {
    if (!es[0].isIntersecting) return;
    o.disconnect();
    setTimeout(() => { if (!touched && explode < 0.5) tweenExplode(1); }, 900);
  }, { threshold: 0.6 }).observe(stage);
}
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => goView(b.dataset.view)));
function setSpin(on) {
  controls.autoRotate = on;
  spinBtn.setAttribute('aria-pressed', String(on));
  invalidate();
}
spinBtn.addEventListener('click', () => setSpin(!controls.autoRotate));
setSpin(controls.autoRotate);
function setLabels(on) {
  labelsOn = on;
  labelBtn.setAttribute('aria-pressed', String(on));
  invalidate();
}
labelBtn.addEventListener('click', () => setLabels(!labelsOn));
setLabels(true);

const list = $('mv-list');
for (const g of groups) {
  if (g.bare) continue;
  const li = document.createElement('li'), b = document.createElement('button');
  b.type = 'button'; b.dataset.id = g.id; b.textContent = g.chip; b.title = g.name; b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => select(g));
  b.addEventListener('pointerenter', () => setHover(g));
  b.addEventListener('pointerleave', () => setHover(null));
  b.addEventListener('focus', () => setHover(g));
  b.addEventListener('blur', () => setHover(null));
  li.appendChild(b); list.appendChild(li);
}

// CAD feature edges, built a few meshes at a time after the first frame so the model shows up without waiting.
function buildEdges(queue) {
  const t0 = performance.now();
  while (queue.length && performance.now() - t0 < 12) {
    const { mesh, geo } = queue.pop();
    const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 35), edgeMat);
    lines.raycast = () => {};
    mesh.add(lines);
    mesh.userData.edges = lines;
    geo.dispose();
  }
  paint();
  if (queue.length) setTimeout(() => buildEdges(queue), 0);
}

// ---- load -------------------------------------------------------------------------------------
const CREASE_ZED = Math.PI / 3;           // the ZED Mini's body is a thinned thin shell: at 30 degrees its rounded corners shade in facets
new GLTFLoader().load('model/raptor.glb', gltf => {
  const unmatched = [], edgeQueue = [];
  let top = gltf.scene;                                   // trimesh wraps the parts in one 'world' node
  while (top.children.length === 1 && top.children[0].children.length) top = top.children[0];
  gltf.scene.updateMatrixWorld(true);
  for (const node of [...top.children]) {
    const g = groups.find(x => x.test(node.name));
    if (!g) { unmatched.push(node.name); node.visible = false; continue; }
    const box = new THREE.Box3().setFromObject(node);
    g.parts.push({ node, box, c: box.getCenter(new THREE.Vector3()), base: node.position.clone(), scale0: node.scale.clone(), off: new THREE.Vector3() });
    node.traverse(o => {
      if (!o.isMesh) return;
      edgeQueue.push({ mesh: o, geo: o.geometry });
      // Crisp CAD edges, smooth curves. toCreasedNormals joins points within 0.01 units, so it is given millimetres:
      // in the model's metres it would join everything within 1 cm, which is wrong and takes many seconds.
      o.geometry = toCreasedNormals(o.geometry.clone().scale(1000, 1000, 1000), /ZEDM/.test(node.name) ? CREASE_ZED : Math.PI / 6).scale(0.001, 0.001, 0.001);
      o.material = o.userData.solid = finish(node.name, o.material, o.geometry);
      // forceSinglePass: three.js would otherwise draw a see-through two-sided mesh twice, rebuilding it each time
      o.userData.ghost = Object.assign(o.material.clone(), { transparent: true, depthWrite: false, forceSinglePass: true });
      o.castShadow = true;
      o.userData.group = g;
      o.userData.mount = node.name.includes('MountingV3');        // the 3D-printed mount, shown lighter when the frame is in focus
      g.meshes.push(o); meshes.push(o);
    });
  }
  for (const g of groups) g.meanY = g.parts.length ? g.parts.reduce((s, p) => s + p.c.y, 0) / g.parts.length : 0;
  if (unmatched.length) console.warn('RAPTOR viewer: parts with no group', unmatched);
  scene.add(gltf.scene);
  PARTS = allParts();
  loaded = true;
  buildTraces();
  buildLabels();
  status.hidden = true;
  root.classList.add('mv-ready');                          // fades the poster out
  document.querySelectorAll('.mv-ui').forEach(e => { e.hidden = false; });
  const q = new URLSearchParams(location.search);
  if (q.get('spin') === '0') setSpin(false);              // for screenshots and tests
  if (q.get('labels') === '0') setLabels(false);
  select(null);
  setExplode(q.has('explode') ? Number(q.get('explode')) / 100 : 0);   // deep link: ?explode=100#model
  if (q.get('select')) select(groups.find(x => x.id === q.get('select')) || null);
  if (q.get('view') in VIEWS) { camera.position.copy(new THREE.Vector3(...VIEWS[q.get('view')]).normalize()); }
  snapCam = true;
  resize();
  setTimeout(() => buildEdges(edgeQueue), 50);
  demo();
  // Scroll tour (the home page's [data-tour] section): hero-tour.js drives the model through this as the page scrolls.
  // It waits for the 'mv-ready' event if the model is still loading.
  root.mvApi = {
    focus(fromId, toId, t) {                                // from one group to the next, t from 0 to 1
      const find = id => groups.find(x => x.id === id) || null, a = find(fromId), b = find(toId), f = a === b ? 1 : clamp01(t);
      if (a === focusFrom && b === focusTo && f === focusT) return;
      focusFrom = a; focusTo = b; focusT = f;
      invalidate();
    },
    frame(k) { if (k !== frameK) { frameK = k; invalidate(); } },          // above 1, the model is drawn smaller
    pin, where,
    fit(from, to) {                                         // the free area for each of the two parts, or null for none
      const same = (a, b) => a === b || (a && b && Object.keys(a).every(k => a[k] === b[k]));
      if (same(from, focusFit[0]) && same(to, focusFit[1])) return;
      focusFit = [from, to];
      invalidate();
    },
    view(turn, tilt) { if (turn !== turnDeg || tilt !== tiltDeg) { turnDeg = turn; tiltDeg = tilt; invalidate(); } },
  };
  root.dispatchEvent(new Event('mv-ready'));
}, ev => {
  if (ev.total) status.textContent = `Loading the 3D model… ${Math.round(100 * ev.loaded / ev.total)}%`;
}, err => { console.error(err); fail('The 3D model did not load.'); });
