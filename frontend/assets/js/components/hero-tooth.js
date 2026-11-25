// Hero centrepiece: a porcelain molar with gold kintsugi veins, standing on a
// rough stone slab and turning slowly under warm clinic light.
//
// The tooth is modelled as a signed distance field (crown, four cusps, a
// central fossa and three tapering roots, all blended with smooth unions) and
// meshed once with marching cubes. The gold veins are drawn per pixel in the
// fragment shader from the tooth's own coordinates, so they stay crisp at any
// size. Visitors can drag to spin it; it eases back to its slow turn.
//
// Motion rules: it only renders while on screen and the tab is visible, it
// holds still under prefers-reduced-motion, and the round control pauses it.
import * as THREE from 'three';
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const IDLE_SPEED = 0.32; // radians per second
const TOOTH_SCALE = 1.18;
const CAMERA_Z = 5.35;
const RESOLUTION = 84;

// ---------- Signed distance field of a lower molar (y is up) ----------
const len = (x, y, z) => Math.sqrt(x * x + y * y + z * z);

function sdRoundBox(px, py, pz, cx, cy, cz, hx, hy, hz, r) {
  const qx = Math.abs(px - cx) - hx + r;
  const qy = Math.abs(py - cy) - hy + r;
  const qz = Math.abs(pz - cz) - hz + r;
  return len(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

const sdSphere = (px, py, pz, cx, cy, cz, r) => len(px - cx, py - cy, pz - cz) - r;

// A capsule whose radius narrows from r1 at a to r2 at b.
function sdTaper(px, py, pz, a, b, r1, r2) {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const pax = px - a[0], pay = py - a[1], paz = pz - a[2];
  const t = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz)));
  return len(pax - bax * t, pay - bay * t, paz - baz * t) - (r1 + (r2 - r1) * t);
}

function smin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
function smax(a, b, k) {
  return -smin(-a, -b, k);
}

// Each root is a bent chain of tapering segments: [points], [radii].
const ROOTS = [
  [[[-0.24, 0.02, 0.12], [-0.32, -0.42, 0.15], [-0.27, -0.84, 0.1]], [0.21, 0.15, 0.05]],
  [[[0.25, 0.02, 0.12], [0.34, -0.42, 0.17], [0.3, -0.81, 0.13]], [0.2, 0.14, 0.05]],
  [[[0.0, 0.02, -0.17], [0.03, -0.44, -0.29], [0.0, -0.78, -0.32]], [0.21, 0.14, 0.05]],
];

function toothSdf(x, y, z) {
  // Crown: a softened block with four rounded cusps on top.
  let d = sdRoundBox(x, y, z, 0, 0.36, 0, 0.5, 0.26, 0.43, 0.24);
  for (const [cx, cz] of [[-0.24, 0.2], [0.24, 0.2], [-0.24, -0.19], [0.24, -0.19]]) {
    d = smin(d, sdSphere(x, y, z, cx, 0.57, cz, 0.21), 0.12);
  }
  // Central fossa and the two fissures between the cusps.
  d = smax(d, -sdSphere(x, y, z, 0, 0.79, 0, 0.16), 0.08);
  d = smax(d, -sdTaper(x, y, z, [-0.34, 0.77, 0], [0.34, 0.77, 0], 0.045, 0.045), 0.06);
  d = smax(d, -sdTaper(x, y, z, [0, 0.77, -0.28], [0, 0.77, 0.28], 0.045, 0.045), 0.06);

  // Root trunk, slightly waisted at the neck, then three bent roots.
  let roots = sdTaper(x, y, z, [0, 0.18, 0], [0, -0.08, 0], 0.37, 0.3);
  for (const [pts, radii] of ROOTS) {
    for (let i = 0; i < pts.length - 1; i++) {
      roots = smin(roots, sdTaper(x, y, z, pts[i], pts[i + 1], radii[i], radii[i + 1]), 0.08);
    }
  }
  return smin(d, roots, 0.14);
}

function buildToothMesh(material) {
  const mc = new MarchingCubes(RESOLUTION, material, false, false, 160000);
  const { size, field } = mc;
  const half = size / 2;
  const fit = 0.9; // keep a margin inside the [-1, 1] marching cubes volume
  for (let k = 0; k < size; k++) {
    const z = (k - half) / half / fit;
    for (let j = 0; j < size; j++) {
      const y = (j - half) / half / fit;
      for (let i = 0; i < size; i++) {
        const x = (i - half) / half / fit;
        // Marching cubes treats higher values as inside.
        field[i + j * size + k * size * size] = -toothSdf(x, y, z);
      }
    }
  }
  mc.isolation = 0;
  mc.update();
  return mc;
}

// ---------- Materials ----------
const VEIN_GLSL = /* glsl */ `
  varying vec3 vToothPos;
  float tHash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float tNoise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(tHash(i), tHash(i + vec3(1, 0, 0)), f.x), mix(tHash(i + vec3(0, 1, 0)), tHash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(tHash(i + vec3(0, 0, 1)), tHash(i + vec3(1, 0, 1)), f.x), mix(tHash(i + vec3(0, 1, 1)), tHash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  // One crack layer: the 0.5 isoline of a warped noise field, antialiased
  // with fwidth so the line stays crisp at any size.
  float crack(vec3 p, float scale, float width, float seed) {
    vec3 w = vec3(tNoise(p * 1.6 + seed), tNoise(p * 1.6 + seed + 3.1), tNoise(p * 1.6 + seed + 5.7));
    vec3 q = p * scale + w * 0.9;
    float n = tNoise(q) * 0.7 + tNoise(q * 2.1) * 0.3;
    float d = abs(n - 0.5);
    return 1.0 - smoothstep(width, width + fwidth(n) * 1.25, d);
  }
  // Kintsugi: bold main veins over most of the tooth, plus fine hairline
  // branches that only show where a slower mask allows.
  float kintsugi(vec3 p) {
    float main = crack(p, 2.1, 0.03, 0.0) * smoothstep(0.16, 0.34, tNoise(p * 1.1 + 11.0));
    float fine = crack(p, 4.2, 0.014, 21.0) * smoothstep(0.45, 0.62, tNoise(p * 1.4 + 37.0));
    return max(main, fine);
  }
`;

function makeToothMaterial(envMap) {
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xf3ede2,
    roughness: 0.34,
    metalness: 0,
    clearcoat: 0.85,
    clearcoatRoughness: 0.18,
    sheen: 0.35,
    sheenColor: new THREE.Color(0xfff6e8),
    envMap,
    envMapIntensity: 0.55,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying vec3 vToothPos;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vToothPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${VEIN_GLSL}\nvoid main() {`)
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n  float gild = kintsugi(vToothPos);\n  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.5, 0.16), gild);'
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, 0.24, gild);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = mix(metalnessFactor, 1.0, gild);')
      // A little self light so the gold reads as gold even facing away from the lamp.
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vec3(0.42, 0.24, 0.05) * gild;');
  };
  return material;
}

// Smooth 3D value noise and fractal sum, for sculpting the stone in JS.
function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
function noise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const lerp = (a, b, t) => a + (b - a) * t;
  const c = (dx, dy, dz) => hash3(ix + dx, iy + dy, iz + dz);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), ux), lerp(c(0, 1, 0), c(1, 1, 0), ux), uy),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), ux), lerp(c(0, 1, 1), c(1, 1, 1), ux), uy),
    uz
  );
}
function fbm(x, y, z, octaves = 4) {
  let sum = 0, amp = 0.5, freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * (noise3(x * freq, y * freq, z * freq) - 0.5);
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

// A rough-hewn stone slab: a dense box with its corners worn round, its sides
// pushed in and out by layered noise (with faint horizontal strata) and a
// top kept nearly level so the tooth stands true. Vertex colours add the
// mottling of real rock.
const SLAB = { w: 1.9, h: 0.44, d: 1.55 };
function buildPlinth(envMap) {
  const hx = SLAB.w / 2, hy = SLAB.h / 2, hz = SLAB.d / 2;
  const raw = new THREE.BoxGeometry(SLAB.w, SLAB.h, SLAB.d, 56, 14, 46);
  raw.deleteAttribute('normal');
  raw.deleteAttribute('uv');
  const geometry = mergeVertices(raw);
  const pos = geometry.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const light = new THREE.Color(0x707270);
  const dark = new THREE.Color(0x2b2d2c);
  const c = new THREE.Color();
  const v = new THREE.Vector3();
  const dir = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const nx = v.x / hx, ny = v.y / hy, nz = v.z / hz;
    // Wear the vertical corners round (a superellipse footprint).
    const edge = Math.max(Math.abs(nx), Math.abs(nz));
    const corner = Math.min(Math.abs(nx), Math.abs(nz));
    if (edge > 0.98 && corner > 0.72) {
      const pull = (corner - 0.72) * 0.22;
      v.x -= Math.sign(v.x) * pull;
      v.z -= Math.sign(v.z) * pull;
    }
    // Outward direction from the slab's core, flattened so sides push sideways.
    dir.set(nx, ny * 0.7, nz).normalize();
    const top = ny > 0.98;
    const rim = top ? Math.max(0, edge - 0.8) / 0.2 : 1;
    let amp = top ? 0.012 + rim * 0.06 : 0.085;
    if (ny < -0.98) amp = 0.03;
    let d = fbm(v.x * 2.4, v.y * 2.4, v.z * 2.4) * amp * 2.2;
    d += fbm(v.x * 7.5 + 9, v.y * 7.5, v.z * 7.5) * amp * 0.7;
    if (!top) d += Math.sin(v.y * 46 + fbm(v.x * 3, 0, v.z * 3) * 9) * 0.006; // strata
    // Chip the top edge down a little where the rock has broken away.
    if (top && rim > 0) v.y -= rim * rim * (0.05 + Math.max(0, fbm(v.x * 3.1, 0, v.z * 3.1)) * 0.3);
    v.addScaledVector(dir, d);
    pos.setXYZ(i, v.x, v.y, v.z);

    const tone = 0.5 + fbm(v.x * 3.2 + 4, v.y * 5, v.z * 3.2) * 1.6 + fbm(v.x * 14, v.y * 14, v.z * 14) * 0.5;
    c.copy(dark).lerp(light, Math.max(0, Math.min(1, tone)));
    if (top) c.multiplyScalar(1.08);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0, envMap, envMapIntensity: 0.3 })
  );
}

function buildShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(0,0,0,0.65)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.25)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(3.3, 2.7),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false })
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

/**
 * Mounts the tooth into `stage` (a sized element). Returns a controller with
 * setPaused(bool), or null when WebGL is unavailable.
 */
export function mountHeroTooth(stage, { onPausedChange, floating = false } = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'tooth-canvas';
  canvas.setAttribute('aria-hidden', 'true');

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = floating ? 1.12 : 1.05;
  renderer.setClearColor(0x000000, 0);
  stage.append(canvas);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const baseCamZ = floating ? 4.85 : CAMERA_Z;
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
  camera.position.set(0, floating ? 0.28 : 0.55, baseCamZ);
  camera.lookAt(0, floating ? 0.02 : -0.1, 0);

  // Warm key light from the upper left, a cool sage-cyan rim from behind that lifts
  // the silhouette off the architectural sky, and a soft hemisphere fill.
  const key = new THREE.DirectionalLight(0xffe6c2, floating ? 2.85 : 2.6);
  key.position.set(-3.2, 4.2, 3.6);
  const rim = new THREE.DirectionalLight(floating ? 0x9ee6c8 : 0xc4e2d8, floating ? 2.6 : 2.2);
  rim.position.set(3.6, 2.4, -4.2);
  const underRim = new THREE.DirectionalLight(0x38b6c2, floating ? 1.1 : 0);
  underRim.position.set(-2.4, -3.2, 2.2);
  const fill = new THREE.HemisphereLight(0xfff5e6, 0x0f2629, floating ? 0.62 : 0.5);
  scene.add(key, rim, underRim, fill);

  const turntable = new THREE.Group();
  turntable.rotation.x = floating ? 0.11 : 0.06;
  turntable.rotation.z = floating ? -0.05 : 0;
  scene.add(turntable);

  const tooth = buildToothMesh(makeToothMaterial(envMap));
  tooth.scale.setScalar(floating ? 1.24 : TOOTH_SCALE);
  tooth.position.y = floating ? 0.06 : 0.1;
  turntable.add(tooth);

  if (!floating) {
    const plinth = buildPlinth(envMap);
    // Roots sink a few millimetres into the stone.
    plinth.position.y = -0.82 - SLAB.h / 2;
    turntable.add(plinth);

    const shadow = buildShadow();
    shadow.position.y = -0.82 - SLAB.h - 0.02;
    scene.add(shadow);
  }

  // ---------- Sizing ----------
  const resize = () => {
    const { width, height } = stage.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Keep the whole piece in frame on tall, narrow stages.
    camera.position.z = camera.aspect < 0.95 ? baseCamZ / Math.max(camera.aspect / 0.95, 0.58) : baseCamZ;
    camera.updateProjectionMatrix();
    renderOnce();
  };

  // ---------- Motion ----------
  const reducedQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reduced = () => Boolean(reducedQuery?.matches);
  let paused = false;
  let held = false; // the intro holds the tooth front on until it lands
  let visible = true;
  let angle = -0.45;
  let floatTime = 0;
  let velocity = 0;
  let dragging = false;
  let lastX = 0;
  let lastMoveTime = 0;
  let frame = 0;
  let lastTime = 0;

  const renderOnce = () => {
    turntable.rotation.y = angle;
    turntable.position.y = floating && !reduced() ? Math.sin(floatTime * 1.45) * 0.055 : 0;
    if (floating && !reduced()) {
      turntable.rotation.z = -0.05 + Math.cos(floatTime * 1.1) * 0.025;
    }
    renderer.render(scene, camera);
  };

  const shouldRun = () => visible && !document.hidden && (dragging || Math.abs(velocity) > 0.001 || (!paused && !reduced()));

  const tick = (now) => {
    frame = 0;
    const dt = lastTime ? Math.min((now - lastTime) / 1000, 0.05) : 0;
    lastTime = now;
    const idle = paused || held || reduced() ? 0 : (floating ? 0.48 : IDLE_SPEED);
    if (!paused && !held && !reduced()) {
      floatTime += dt;
    }
    if (!dragging) {
      // Ease a flick back toward the idle turn.
      velocity += (idle - velocity) * Math.min(1, dt * 1.8);
      angle += velocity * dt;
    }
    renderOnce();
    if (shouldRun()) frame = requestAnimationFrame(tick);
    else lastTime = 0;
  };

  const start = () => {
    if (!frame && shouldRun()) {
      lastTime = 0;
      frame = requestAnimationFrame(tick);
    }
  };

  // ---------- Drag to spin ----------
  canvas.addEventListener('pointerdown', (event) => {
    dragging = true;
    lastX = event.clientX;
    lastMoveTime = performance.now();
    velocity = 0;
    canvas.setPointerCapture(event.pointerId);
    stage.classList.add('is-dragging');
    start();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const now = performance.now();
    const dx = event.clientX - lastX;
    const delta = (dx / Math.max(stage.clientWidth, 1)) * Math.PI * 1.6;
    angle += delta;
    velocity = delta / Math.max((now - lastMoveTime) / 1000, 0.016);
    lastX = event.clientX;
    lastMoveTime = now;
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    // A pause before release means no flick.
    if (performance.now() - lastMoveTime > 90) velocity = 0;
    velocity = Math.max(-8, Math.min(8, velocity));
    stage.classList.remove('is-dragging');
    start();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // ---------- Lifecycle ----------
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(stage);
  else window.addEventListener('resize', resize, { passive: true });

  if (typeof IntersectionObserver !== 'undefined') {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      start();
    }).observe(stage);
  }
  document.addEventListener('visibilitychange', start);
  reducedQuery?.addEventListener?.('change', start);

  resize();
  renderOnce();
  stage.classList.add('is-ready');
  start();

  // ---------- Intro hand-off (components/home-intro.js) ----------
  // The intro flies a flat porcelain tooth into the niche, so it needs to know
  // where the 3D tooth stands on screen, front on.
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  const toScreen = (x, y, z, rect) => {
    point.set(x, y, z).project(camera);
    return { x: rect.left + ((point.x + 1) / 2) * rect.width, y: rect.top + ((1 - point.y) / 2) * rect.height };
  };

  return {
    /** Faces the tooth front on and returns its centre and height in viewport px. */
    getToothRect() {
      held = true;
      velocity = 0;
      angle = 0;
      renderOnce();
      const rect = stage.getBoundingClientRect();
      scene.updateMatrixWorld(true);
      box.setFromObject(tooth);
      const cx = (box.min.x + box.max.x) / 2;
      const cz = (box.min.z + box.max.z) / 2;
      const top = toScreen(cx, box.max.y, cz, rect);
      const bottom = toScreen(cx, box.min.y, cz, rect);
      return { x: (top.x + bottom.x) / 2, y: (top.y + bottom.y) / 2, height: bottom.y - top.y };
    },
    /** A quick flourish of spin as the tooth lands, easing back to the idle turn. */
    playEntrance() {
      held = false;
      if (reduced()) return;
      velocity = 6.2;
      start();
    },
    /** Gentle rotational impulse during choreographed flight beats. */
    pulseSpin(impulse = 3.6) {
      held = false;
      if (reduced() || paused) return;
      velocity = impulse;
      start();
    },
    get paused() {
      return paused || reduced();
    },
    setPaused(next) {
      paused = Boolean(next);
      onPausedChange?.(paused);
      start();
    },
  };
}
