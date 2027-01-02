// Realistic WebGL scene of a land parcel (three.js). Loaded lazily by Land3D.jsx.
// The plot is drawn 100 units wide on a 150-unit terrain block, like an architect's site model:
// sky + sun with soft shadows, textured grass and soil, compound wall with a gate, an access road,
// trees, layout strips with plot marking lines, and edge-length labels.
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { DEFAULT_ROAD_FT, archAtGate, archSize, itemBox, parkSqft, WALK_COLOR, roadStrip } from '../lib/siteFeatures.js';
import { arrowPoints, facingArrow, fitName, plotSide } from '../lib/plotPlan.js';

const S = 100; // plot side, scene units
const B = 150; // terrain block side
const T = 9; // terrain block thickness
const ROAD_Z = 62; // centre of the access road (south side)

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/** Canvas texture filled with `base` and speckled with `colors`. */
function speckle(base, colors, n, size = 512, blob = [1, 3], seed = 7) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); g.fillStyle = base; g.fillRect(0, 0, size, size);
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    g.globalAlpha = 0.25 + r() * 0.5; g.fillStyle = colors[(r() * colors.length) | 0];
    const w = blob[0] + r() * (blob[1] - blob[0]);
    g.fillRect(r() * size, r() * size, w, w * (0.6 + r() * 1.6));
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

function grassTexture(repeat) {
  const t = speckle('#5f8f3e', ['#4c7a30', '#6fa34a', '#7fb257', '#3f6b27', '#8a9e4a', '#577f36'], 60000, 512, [1, 3], 11);
  t.repeat.set(repeat, repeat); return t;
}
function soilTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 64;
  const g = c.getContext('2d');
  const bands = ['#6b4a2b', '#7a5532', '#5d3f24', '#86603a', '#4f3520'];
  let y = 0; const r = rng(5);
  while (y < 64) { const h = 6 + r() * 14; g.fillStyle = bands[(r() * bands.length) | 0]; g.fillRect(0, y, 512, h); y += h; }
  for (let i = 0; i < 3000; i++) { g.fillStyle = r() > 0.5 ? 'rgba(0,0,0,.18)' : 'rgba(255,230,190,.12)'; g.fillRect(r() * 512, r() * 64, 1 + r() * 3, 1 + r() * 2); }
  // grass lip along the top edge
  g.fillStyle = '#5a8a3a'; g.fillRect(0, 0, 512, 4);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.set(4, 1);
  return t;
}
function asphaltTexture() {
  const t = speckle('#3d4044', ['#2e3134', '#4a4e52', '#55595e', '#26282b'], 30000, 256, [1, 2], 31);
  t.repeat.set(12, 1); return t;
}

/** Fresh, even grass for the plots (like a freshly levelled plotted layout). */
function plotGrassTexture() {
  const t = speckle('#74ad45', ['#6aa23e', '#7fb84f', '#8cc25a', '#5f9638', '#79b04a'], 9000, 256, [1, 3], 41);
  return t;
}

/** Plot number painted on the ground, with the facing letter and the customer's name under it. */
function numberTexture(num, facing, ghost, buyer = null) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = ghost ? 'rgba(30,45,22,.45)' : 'rgba(18,30,12,.9)';
  g.font = `700 ${String(num).length > 3 ? 58 : 76}px Inter, "Segoe UI", system-ui, sans-serif`;
  g.fillText(String(num), 128, buyer ? 38 : facing ? 52 : 64);
  if (facing) { g.font = `600 ${buyer ? 24 : 30}px Inter, "Segoe UI", system-ui, sans-serif`; g.fillText(facing, 128, buyer ? 78 : 104); }
  const name = fitName(buyer, 248, 30, 18);
  if (name) { g.font = `700 ${name.fs}px Inter, "Segoe UI", system-ui, sans-serif`; g.lineWidth = 5; g.strokeStyle = 'rgba(18,30,12,.75)'; g.strokeText(name.text, 128, 108); g.fillStyle = '#ffffff'; g.fillText(name.text, 128, 108); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** Farmland around the site: patchwork of crop fields and fallow ground. */
function farmTexture() {
  const size = 512, c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); const r = rng(71);
  const fields = ['#7f9d4a', '#94a85a', '#a89a62', '#6f8f3e', '#b5a46e', '#89a650'];
  for (let y = 0; y < size;) {
    const h = 40 + r() * 90;
    for (let x = 0; x < size;) {
      const w = 60 + r() * 140; g.fillStyle = fields[(r() * fields.length) | 0]; g.fillRect(x, y, w, h);
      g.strokeStyle = 'rgba(0,0,0,.08)'; g.lineWidth = 1;
      for (let k = 4; k < h; k += 5) { g.beginPath(); g.moveTo(x, y + k); g.lineTo(x + w, y + k); g.stroke(); } // crop rows
      x += w;
    }
    y += h;
  }
  for (let i = 0; i < 20000; i++) { g.globalAlpha = 0.25; g.fillStyle = r() > 0.5 ? '#5c7a33' : '#b9a878'; g.fillRect(r() * size, r() * size, 1 + r() * 2, 1 + r() * 2); }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.repeat.set(2, 2);
  return t;
}

/** Text sprite that keeps the same on-screen size at any zoom. */
function label(text, { bg = 'rgba(255,255,255,.92)', fg = '#1c2733', h = 0.042 } = {}) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  const font = '600 40px Inter, "Segoe UI", system-ui, sans-serif';
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 40;
  c.width = w; c.height = 64;
  g.font = font; g.fillStyle = bg;
  g.beginPath(); g.roundRect ? g.roundRect(0, 4, w, 56, 28) : g.rect(0, 4, w, 56); g.fill();
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, 34);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false }));
  sp.scale.set(h * (w / 64), h, 1); sp.renderOrder = 10;
  return sp;
}

/**
 * A layout's name painted flat on the land, top towards the north: it stays in its layout and does not turn with the view.
 * note: a line under the name. facing (N/E/S/W): an arrow above it, pointing to that side.
 * fits(w, h): whether a sign that large fits in the layout, or { w, h } it has to fit in. max: largest letter height.
 */
function groundName(text, { bg, note = null, facing = null, fits, max = 5, over = false }) {
  const PX = 80, face = 'Inter, "Segoe UI", system-ui, sans-serif';
  const c = document.createElement('canvas'), g = c.getContext('2d');
  const wide = (t, px, weight) => { g.font = `${weight} ${px}px ${face}`; return g.measureText(t).width / PX; };
  const ok = typeof fits === 'function' ? fits : (w, h) => w <= fits.w && h <= fits.h;
  const plan = lines => { // sizes in letter heights
    const w = Math.max(...lines.map(t => wide(t, PX, 700) + 1.1), note ? wide(note, PX * 0.78, 700) + 0.3 : 0), top = facing ? 1.9 : 0;
    const h = top + lines.length * 1.35 + 0.1 + (note ? 1.15 : 0);
    let size = max;
    while (size > 0.3 && !ok(w * size, h * size)) size *= 0.95;
    return { lines, w, h, top, size };
  };
  // on one line, or on two where that lets the letters be larger (narrow layouts)
  const at = text.indexOf(' ('), one = plan([text]), two = at > 0 ? plan([text.slice(0, at), text.slice(at + 1)]) : null;
  const p = two && two.size > one.size * 1.1 ? two : one;
  c.width = Math.ceil(p.w * PX); c.height = Math.ceil(p.h * PX);
  g.scale(PX, PX); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  const mid = p.w / 2;
  if (facing) {
    g.save(); g.translate(mid, 0.95); g.rotate({ N: 0, E: Math.PI / 2, S: Math.PI, W: -Math.PI / 2 }[facing]);
    g.beginPath(); [[0, -0.78], [0.62, 0.02], [0.24, 0.02], [0.24, 0.74], [-0.24, 0.74], [-0.24, 0.02], [-0.62, 0.02]].forEach(([x, y]) => g.lineTo(x, y)); g.closePath();
    g.strokeStyle = '#ffffff'; g.lineWidth = 0.28; g.stroke(); g.fillStyle = bg; g.fill(); g.restore();
  }
  const bw = Math.max(...p.lines.map(t => wide(t, PX, 700))) + 1, bh = p.lines.length * 1.35, r = Math.min(0.68, bh / 2);
  g.fillStyle = bg; g.beginPath(); g.roundRect ? g.roundRect(mid - bw / 2, p.top, bw, bh, r) : g.rect(mid - bw / 2, p.top, bw, bh); g.fill();
  g.fillStyle = '#ffffff'; g.font = `700 1px ${face}`;
  p.lines.forEach((t, i) => g.fillText(t, mid, p.top + 1.35 * (i + 0.5) + 0.05));
  if (note) { g.font = `700 0.78px ${face}`; g.strokeStyle = '#ffffff'; g.lineWidth = 0.24; g.fillStyle = '#1f2d16'; const y = p.top + bh + 0.65; g.strokeText(note, mid, y); g.fillText(note, mid, y); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(p.w * p.size, p.h * p.size),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: !over, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -6 }));
  mesh.rotation.x = -Math.PI / 2; mesh.renderOrder = 9; // under the upright labels (edge lengths, parks, the arch)
  return mesh;
}
/** Whether a point is inside a polygon of [x, z] corners. */
const inPoly = (x, z, pts) => pts.reduce((c, [ax, az], i) => { const [bx, bz] = pts[(i + 1) % pts.length]; return (az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax ? !c : c; }, false);

function addTrees(scene, spots, seed) {
  if (!spots.length) return;
  const r = rng(seed);
  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.18, 1, 7); trunkGeo.translate(0, 0.5, 0);
  const crownGeo = new THREE.IcosahedronGeometry(1, 1);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: '#5b3a22', roughness: 1 }), spots.length);
  const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }), spots.length * 2);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  const greens = ['#2f6b2a', '#3a7a30', '#4a8a36', '#2c5e27', '#567f2c'];
  spots.forEach((p, i) => {
    const h = p.h * (0.75 + r() * 0.5);
    m.compose(new THREE.Vector3(p.x, 0, p.z), q.identity(), new THREE.Vector3(h * 0.9, h * 0.55, h * 0.9)); trunks.setMatrixAt(i, m);
    for (let k = 0; k < 2; k++) {
      const s = h * (k ? 0.3 : 0.4) * (0.85 + r() * 0.3);
      q.setFromEuler(new THREE.Euler(r() * 3, r() * 3, r() * 3));
      m.compose(new THREE.Vector3(p.x + (r() - 0.5) * h * 0.15, h * (k ? 0.85 : 0.62), p.z + (r() - 0.5) * h * 0.15), q, new THREE.Vector3(s, s * 0.9, s));
      crowns.setMatrixAt(i * 2 + k, m);
      crowns.setColorAt(i * 2 + k, col.set(greens[(r() * greens.length) | 0]));
    }
  });
  [trunks, crowns].forEach(o => { o.castShadow = true; o.receiveShadow = true; scene.add(o); });
}

/**
 * sideFt: side of the square plot in feet.
 * areas: [{ label, color, x0, x1, z0, z1 }] layout rectangles as fractions of the side (x: west → east, z: north → south).
 * free: { x0, x1, z0, z1 } the land left after the layouts (trees grow there), or null when none is left.
 * plan: optional plot plan instead of layout areas: { roads: [{ x0, x1, z0, z1 }], plots: [{ x0, x1, z0, z1, color, label,
 *   facing: 'NORTH'|'SOUTH'|'EAST'|'WEST', ghost, highlight, dims: { x: '30 ft', z: '40 ft' } }], focus: { x, z } } — fractions
 *   of the side like `areas`. `dims` puts measurement labels on a plot's north and west edges; `focus` centres the camera there.
 * features: decorations (lib/siteFeatures.js readFeatures): parks, drains, street lights, the entrance arch, road width between layouts.
 * shape: the land's real outline instead of the square: { pts: [{ x, z }], edges: [{ key, len, mid: { x, z }, nx, nz, ra, rb, label }],
 *   layouts: [{ label, color, current, pts, tag: { x, z }, roads: [corners], plots: [{ number, ghost, highlight, label, color, opacity, angle, pts }] }], free: the outline of the land in no layout (null: none) }, clockwise,
 *   centred on 0,0 as fractions of sideFt (then the land's longest extent); edges as lib/landShape.js shapeEdges.
 * resetKey: change it to put the camera back. onAzimuth(rad): called every frame for a compass.
 */
export default function LandScene({ sideFt, areas = [], free = { x0: 0, x1: 1, z0: 0, z1: 1 }, plan = null, roadSides = [], entrance = null, features = null, shape = null, height = 340, resetKey = 0, onAzimuth, onError }) {
  const host = useRef(null);
  const api = useRef(null);
  const gl = useRef(null); // one graphics context for as long as the view is open: a new one per redraw can make the browser turn WebGL off
  const failed = useRef(onError); failed.current = onError;

  useEffect(() => {
    const el = host.current;
    let renderer = gl.current?.renderer;
    if (!renderer) try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    } catch {
      // some graphics drivers refuse the high-performance / antialiased context: try once more with the plainest one
      try { renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false }); } catch (e) { onError?.(e); return undefined; }
    }
    if (!gl.current) {
      const lost = e => { e.preventDefault(); failed.current?.(new Error('The graphics context was lost')); };
      renderer.domElement.addEventListener('webglcontextlost', lost);
      gl.current = { renderer, lost };
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.55;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';

    const scene = new THREE.Scene();
    const k = S / sideFt; // scene units per foot
    const disposables = [];
    const track = o => { disposables.push(o); return o; };

    // Sky and sun
    const sky = new Sky(); sky.scale.setScalar(20000); scene.add(sky);
    const sun = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(55), THREE.MathUtils.degToRad(150));
    sky.material.uniforms.turbidity.value = 5; sky.material.uniforms.rayleigh.value = 1.2;
    sky.material.uniforms.mieCoefficient.value = 0.004; sky.material.uniforms.mieDirectionalG.value = 0.8;
    sky.material.uniforms.sunPosition.value.copy(sun);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene(); const sky2 = new Sky(); sky2.scale.setScalar(1000); sky2.material.uniforms.sunPosition.value.copy(sun);
    ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG'].forEach(u => { sky2.material.uniforms[u].value = sky.material.uniforms[u].value; });
    envScene.add(sky2);
    const envMap = track(pmrem.fromScene(envScene)); scene.environment = envMap.texture; track(pmrem); track(sky2.geometry); track(sky2.material);
    scene.fog = new THREE.Fog('#cfdbe6', 600, 2200);

    const sunLight = new THREE.DirectionalLight('#fff4e0', 3.2);
    sunLight.position.copy(sun).multiplyScalar(200);
    sunLight.castShadow = true; sunLight.shadow.mapSize.set(2048, 2048);
    Object.assign(sunLight.shadow.camera, { left: -110, right: 110, top: 110, bottom: -110, near: 10, far: 500 });
    sunLight.shadow.bias = -0.0005; sunLight.shadow.normalBias = 0.4;
    scene.add(sunLight);
    scene.add(new THREE.HemisphereLight('#cfe6ff', '#6b5a3a', 0.6));

    // Terrain block: earth on top, layered soil on the sides
    const soil = track(soilTexture());
    const soilMat = new THREE.MeshStandardMaterial({ map: soil, roughness: 1 });
    const earthMat = new THREE.MeshStandardMaterial({ map: track(farmTexture()), roughness: 1 }); // farmland around the site
    const block = new THREE.Mesh(new THREE.BoxGeometry(B, T, B), [soilMat, soilMat, earthMat, soilMat, soilMat, soilMat]);
    block.position.y = -T / 2; block.receiveShadow = true; scene.add(block);
    // soft contact shadow under the block
    const shadowTex = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
      const gr = g.createRadialGradient(64, 64, 20, 64, 64, 64); gr.addColorStop(0, 'rgba(0,0,0,.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
    })();
    const under = new THREE.Mesh(new THREE.PlaneGeometry(B * 1.5, B * 1.5), new THREE.MeshBasicMaterial({ map: track(shadowTex), transparent: true, depthWrite: false }));
    under.rotation.x = -Math.PI / 2; under.position.y = -T - 0.5; scene.add(under);

    // The plot: grass
    /** A flat polygon on the ground from scene points [x, z]; uvOf(x, z) places the texture. */
    const polyGeo = (pts, uvOf) => {
      const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z))));
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) g.attributes.uv.setXY(i, ...uvOf(p.getX(i), -p.getY(i)));
      return g;
    };
    const outline = shape?.pts.map(p => [p.x * S, p.z * S]);
    const grass = new THREE.Mesh(outline ? polyGeo(outline, (x, z) => [x / S + 0.5, 0.5 - z / S]) : new THREE.PlaneGeometry(S, S),
      new THREE.MeshStandardMaterial({ map: track(grassTexture(clamp(sideFt / 30, 3, 40))), roughness: 0.95 }));
    grass.rotation.x = -Math.PI / 2; grass.position.y = 0.04; grass.receiveShadow = true; scene.add(grass);

    // the layouts of a land drawn in its real shape: a wash of colour, a white boundary line and a name tag
    const shapeRoad = shape && new THREE.MeshStandardMaterial({ color: '#45494e', roughness: 0.95 }), shapeGrass = shape && new THREE.MeshStandardMaterial({ map: track(plotGrassTexture()), roughness: 0.95 });
    shape?.layouts?.forEach(l => {
      const pts = l.pts.map(p => [p.x * S, p.z * S]);
      const mesh = new THREE.Mesh(polyGeo(pts, () => [0, 0]), new THREE.MeshStandardMaterial({ color: l.color, roughness: 0.85, transparent: true, opacity: l.current ? 0.7 : 0.45, polygonOffset: true, polygonOffsetFactor: -1 }));
      mesh.rotation.x = -Math.PI / 2; mesh.position.y = 0.12; mesh.receiveShadow = true; scene.add(mesh);
      pts.forEach(([ax, az], i) => {
        const [bx, bz] = pts[(i + 1) % pts.length], line = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(bx - ax, bz - az), 0.16, 0.4), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.7 }));
        line.position.set((ax + bx) / 2, 0.2, (az + bz) / 2); line.rotation.y = -Math.atan2(bz - az, bx - ax); scene.add(line);
      });
      const flatPoly = (q, y, mat) => { const m = new THREE.Mesh(polyGeo(q, (x, z) => [x / 20, z / 20]), mat); m.rotation.x = -Math.PI / 2; m.position.y = y; m.receiveShadow = true; scene.add(m); };
      l.roads.forEach(q => flatPoly(q.map(p => [p.x * S, p.z * S]), 0.14, shapeRoad));
      l.plots.forEach(q => {
        const c = q.pts.map(p => [p.x * S, p.z * S]), [a, b, d] = c, mx = (a[0] + d[0]) / 2, mz = (a[1] + d[1]) / 2;
        flatPoly(c, 0.17, shapeGrass);
        const wash = q.ghost ? ['#ffffff', 0.3] : q.color ? [q.color, q.highlight ? 0.7 : q.opacity ?? 0.5] : null;
        if (wash) flatPoly(c, 0.19, new THREE.MeshStandardMaterial({ color: wash[0], roughness: 0.9, transparent: true, opacity: wash[1], polygonOffset: true, polygonOffsetFactor: -2 }));
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(c.flatMap(([x, z]) => [x, 0.24, z]), 3));
        scene.add(new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color: q.highlight ? '#ffb703' : '#ffffff' })));
        const w = Math.hypot(b[0] - a[0], b[1] - a[1]), h = Math.hypot(d[0] - b[0], d[1] - b[1]), tw = Math.min(w * 0.7, h * 1.1);
        if (q.number && tw > 0.4 && l.plots.length <= 600) {
          const decal = new THREE.Mesh(new THREE.PlaneGeometry(tw, tw / 2), new THREE.MeshBasicMaterial({ map: track(numberTexture(q.number, '', q.ghost, q.buyer)), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
          decal.rotation.set(-Math.PI / 2, 0, -Math.atan(Math.tan(q.angle))); decal.position.set(mx, 0.26, mz); scene.add(decal); // along the rows, never upside down from the south
        }
        if (q.highlight && q.label) { const t = label(q.label, { bg: q.color, fg: '#fff', h: 0.05 }); t.position.set(mx, 7, mz); t.renderOrder = 15; scene.add(t); }
      });
      const tx = l.tag.x * S, tz = l.tag.z * S, edge = l.pts.map(q => [q.x * S, q.z * S]), [name, ...rest] = l.label.split(' · ');
      const tag = groundName(name, { bg: l.color, note: rest.join(' · ') || null, max: 4.5, over: true,
        fits: (w, h) => [-0.55, 0, 0.55].every(i => [-0.55, 0.55].every(j => inPoly(tx + i * w, tz + j * h, edge))) });
      tag.position.set(tx, 0.4, tz); scene.add(tag);
    });

    // Layouts: each is a rectangle with an asphalt border (the roads between layouts) and plot marking lines.
    const W = f => f * S - S / 2; // fraction → scene coordinate
    const flat = (x0, x1, z0, z1, y, mat) => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), mat);
      mesh.rotation.x = -Math.PI / 2; mesh.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); mesh.receiveShadow = true; scene.add(mesh);
    };
    const halfRoad = ((features?.roadWidthFt || DEFAULT_ROAD_FT) / 2) * k; // each layout keeps half the road between it and its neighbour
    const asphalt = new THREE.MeshStandardMaterial({ map: track(asphaltTexture()), roughness: 0.9 });
    areas.forEach(a => {
      const x0 = W(a.x0), x1 = W(a.x1), z0 = W(a.z0), z1 = W(a.z1);
      const w = x1 - x0, d = z1 - z0;
      if (w <= 0.05 || d <= 0.05) return;
      const h = roadStrip(halfRoad, w, d); // half a road on each side, so neighbours share one road
      // asphalt along the roads inside the land (the main road lies outside it; all four sides when not given)
      const rs = a.cuts || a.roads || ['N', 'E', 'S', 'W'];
      if (a.plotted) flat(x0, x1, z0, z1, 0.1, asphalt); // the land inside its roads is drawn over it below
      else {
        if (rs.includes('N')) flat(x0, x1, z0, z0 + h, 0.1, asphalt);
        if (rs.includes('S')) flat(x0, x1, z1 - h, z1, 0.1, asphalt);
        if (rs.includes('W')) flat(x0, x0 + h, z0, z1, 0.1, asphalt);
        if (rs.includes('E')) flat(x1 - h, x1, z0, z1, 0.1, asphalt);
      }
      const fx0 = x0 + (rs.includes('W') ? h : 0), fx1 = x1 - (rs.includes('E') ? h : 0), fz0 = z0 + (rs.includes('N') ? h : 0), fz1 = z1 - (rs.includes('S') ? h : 0);
      if (a.plotted) { // its plots are drawn by the plan: roads along its sides, then a pale wash of the layout's colour and its name
        const q = a.inner ? [W(a.inner.x0), W(a.inner.x1), W(a.inner.z0), W(a.inner.z1)] : [x0, x1, z0, z1];
        flat(q[0], q[1], q[2], q[3], 0.104, new THREE.MeshStandardMaterial({ color: '#e4dcc4', roughness: 1 })); // levelled open land
        flat(q[0], q[1], q[2], q[3], 0.106, new THREE.MeshStandardMaterial({ color: a.color, roughness: 1, transparent: true, opacity: 0.18 }));
        const off = Math.min(d * 0.12, 8), tag = groundName(a.label, { bg: a.color, over: true, fits: { w: w * 0.92, h: off * 1.8 } }); tag.position.set((x0 + x1) / 2, 0.4, z1 - off); scene.add(tag); // near its south edge, clear of the plots
        return;
      }
      flat(fx0, fx1, fz0, fz1, 0.12,
        new THREE.MeshStandardMaterial({ color: a.color, roughness: 0.85, transparent: true, opacity: 0.6, polygonOffset: true, polygonOffsetFactor: -1 }));
      // plot marking (chalk) lines about every 40 ft, longer plots along the layout's long side
      const cell = clamp(40 * k, 1.2, 12);
      const [cx, cz] = fx1 - fx0 >= fz1 - fz0 ? [cell, cell * 1.5] : [cell * 1.5, cell];
      const pts = [];
      for (let x = fx0 + cx; x < fx1 - cx * 0.3; x += cx) pts.push(x, 0.15, fz0, x, 0.15, fz1);
      for (let z = fz0 + cz; z < fz1 - cz * 0.3; z += cz) pts.push(fx0, 0.15, z, fx1, 0.15, z);
      if (pts.length) {
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        scene.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55 })));
      }
      const faces = { N: 'North', E: 'East', S: 'South', W: 'West' }[a.facing];
      const tag = groundName(a.label, { bg: a.color, note: faces && `Faces ${faces}`, facing: faces && a.facing, fits: { w: (fx1 - fx0) * 0.9, h: (fz1 - fz0) * 0.85 } });
      tag.position.set((fx0 + fx1) / 2, 0.2, (fz0 + fz1) / 2); scene.add(tag);
    });
    // Plot plan, drawn like an aerial photo of a plotted layout: grass plots with white kerb borders and the plot number
    // painted on the ground, kerbed roads lined with avenue trees. Status shows as a tint; the focused plot gets a gold border.
    if (plan) {
      const roadsF = plan.roads || [];
      roadsF.forEach(r => flat(W(r.x0), W(r.x1), W(r.z0), W(r.z1), 0.1, asphalt));
      const walkMat = new THREE.MeshStandardMaterial({ color: WALK_COLOR, roughness: 0.9 });
      (plan.walks || []).forEach(r => flat(W(r.x0), W(r.x1), W(r.z0), W(r.z1), 0.11, walkMat));
      const plots = plan.plots || [];
      const plotGrass = new THREE.MeshStandardMaterial({ map: track(plotGrassTexture()), roughness: 0.95 });
      const mtx = new THREE.Matrix4(), qI = new THREE.Quaternion();
      const kerbW = clamp(0.9 * k, 0.12, 0.45), kerbH = clamp(0.5 * k, 0.06, 0.25);
      const kerbs = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: '#eeece4', roughness: 0.7 }), Math.max(1, plots.length * 4 + roadsF.length * 2));
      let ki = 0;
      const kerb = (x0, x1, z0, z1) => { // a thin raised strip from (x0,z0) to (x1,z1), axis aligned
        const w = Math.max(kerbW, x1 - x0), d = Math.max(kerbW, z1 - z0);
        mtx.compose(new THREE.Vector3((x0 + x1) / 2, kerbH / 2 + 0.1, (z0 + z1) / 2), qI, new THREE.Vector3(w, kerbH, d)); kerbs.setMatrixAt(ki++, mtx);
      };
      const showNumbers = plots.length <= 600; // each number is its own small texture
      const arrowMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -5 });
      const tintCache = new Map();
      const tint = (color, opacity) => {
        const key = `${color}|${opacity}`;
        if (!tintCache.has(key)) tintCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.9, transparent: true, opacity, polygonOffset: true, polygonOffsetFactor: -2 }));
        return tintCache.get(key);
      };
      plots.forEach(p => {
        const x0 = W(p.x0), x1 = W(p.x1), z0 = W(p.z0), z1 = W(p.z1);
        flat(x0, x1, z0, z1, 0.12, plotGrass);
        if (p.ghost && !p.tint) flat(x0, x1, z0, z1, 0.13, tint('#ffffff', 0.22)); // room for more: paler grass
        else if (p.highlight) flat(x0, x1, z0, z1, 0.13, tint(p.color, 0.62));
        else if (p.tint) flat(x0, x1, z0, z1, 0.13, tint(p.tint, p.tintOpacity ?? 0.5));
        kerb(x0, x1, z0, z0); kerb(x0, x1, z1, z1); kerb(x0, x0, z0, z1); kerb(x1, x1, z0, z1);
        // number painted on the ground (reads from the south, like the aerial photo)
        if (p.number && showNumbers) {
          const pw = x1 - x0, pd = z1 - z0;
          const tw = Math.min(pw * 0.7, pd * 1.1), th = tw / 2;
          if (tw > 0.4) {
            const decal = new THREE.Mesh(new THREE.PlaneGeometry(tw, th), new THREE.MeshBasicMaterial({
              map: track(numberTexture(p.number, p.facingShort, p.ghost, p.buyer)), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
            decal.rotation.x = -Math.PI / 2; decal.position.set((x0 + x1) / 2, 0.16, (z0 + z1) / 2); scene.add(decal);
          }
        }
        if (showNumbers) { // an arrow on the ground pointing to the road or direction the plot faces
          const pw = x1 - x0, pd = z1 - z0, band = (pd - Math.min(pw * 0.35, pd * 0.55)) / 2, ar = facingArrow(plotSide(p), pw, pd, band, band, kerbW * 1.5);
          if (ar && ar.s > 0.15) {
            const mesh = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(arrowPoints(ar.s).map(([x, y]) => new THREE.Vector2(x, -y)))), arrowMat);
            mesh.rotation.x = -Math.PI / 2; mesh.rotation.z = (-ar.deg * Math.PI) / 180; mesh.position.set(x0 + ar.x, 0.17, z0 + ar.y); scene.add(mesh);
          }
        }
        if (p.label && p.highlight) {
          const tag = label(p.label, { bg: p.color, fg: '#fff', h: 0.05 });
          tag.position.set((x0 + x1) / 2, p.dims ? Math.max(6, (z1 - z0) * 0.9) : Math.max(4, (z1 - z0) * 0.6), (z0 + z1) / 2); tag.renderOrder = 15; scene.add(tag);
        }
        if (p.dims) {
          const off = Math.max(1.2, kerbW * 6);
          const dimStyle = { bg: '#ffb703', fg: '#1c2733', h: 0.036 };
          const ax = label(p.dims.x, dimStyle); ax.position.set((x0 + x1) / 2, 0.6, z0 - off); ax.renderOrder = 20; scene.add(ax); // along the north edge
          const az = label(p.dims.z, dimStyle); az.position.set(x1 + off, 0.6, (z0 + z1) / 2); az.renderOrder = 20; scene.add(az); // along the east edge
        }
        if (p.highlight) { // raised gold border so the plot stands out from its neighbours
          const bt = Math.max(0.15, kerbW * 1.4), bh = kerbH * 3, bm = new THREE.MeshStandardMaterial({ color: '#ffb703', emissive: '#7a4a00', roughness: 0.6 });
          [[x0, x1, z0, z0], [x0, x1, z1, z1], [x0, x0, z0, z1], [x1, x1, z0, z1]].forEach(([a1, b1, c1, d1]) => {
            const m = new THREE.Mesh(new THREE.BoxGeometry(Math.max(bt, b1 - a1), bh, Math.max(bt, d1 - c1)), bm);
            m.position.set((a1 + b1) / 2, bh / 2 + 0.1, (c1 + d1) / 2); m.castShadow = true; scene.add(m);
          });
        }
      });
      // kerbs along both long edges of every road
      roadsF.forEach(r => {
        const x0 = W(r.x0), x1 = W(r.x1), z0 = W(r.z0), z1 = W(r.z1);
        if (x1 - x0 >= z1 - z0) { kerb(x0, x1, z0, z0); kerb(x0, x1, z1, z1); } else { kerb(x0, x0, z0, z1); kerb(x1, x1, z0, z1); }
      });
      kerbs.count = ki; kerbs.receiveShadow = true; scene.add(kerbs);
      // avenue trees on the verges of the roads
      const tH = clamp(13 * k, 1.2, 3.6), gapT = clamp(40 * k, 3, 12);
      const avenue = [];
      roadsF.forEach((r, i) => {
        const x0 = W(r.x0), x1 = W(r.x1), z0 = W(r.z0), z1 = W(r.z1);
        const inset = Math.min(tH * 0.3, Math.min(x1 - x0, z1 - z0) * 0.12);
        const alongX = x1 - x0 >= z1 - z0;
        const len = alongX ? x1 - x0 : z1 - z0;
        for (let t = gapT / 2 + (i % 2) * gapT / 3; t < len - gapT / 3 && avenue.length < 320; t += gapT) {
          if (alongX) { avenue.push({ x: x0 + t, z: z0 + inset, h: tH }, { x: x0 + t, z: z1 - inset, h: tH }); }
          else { avenue.push({ x: x0 + inset, z: z0 + t, h: tH }, { x: x1 - inset, z: z0 + t, h: tH }); }
        }
      });
      addTrees(scene, avenue, 977);
    }
    // Decorations: parks (lawn, hedge, trees), drains (open channel with concrete edges), street lights
    const items = features?.items || [];
    const parkTrees = [];
    const lawnMat = new THREE.MeshStandardMaterial({ map: track(plotGrassTexture()), color: '#b8f08a', roughness: 0.95 });
    const hedgeMat = new THREE.MeshStandardMaterial({ color: '#2f6b2a', roughness: 1 });
    const pathMat = new THREE.MeshStandardMaterial({ color: '#e6d6aa', roughness: 1 });
    items.filter(it => it.type === 'park').forEach((it, n) => {
      const b = itemBox(it, sideFt), s2 = b.w * S / 2;
      if (s2 < 0.3) return;
      const cx = W(it.x), cz = W(it.z);
      flat(cx - s2, cx + s2, cz - s2, cz + s2, 0.18, lawnMat);
      const ring = new THREE.Mesh(new THREE.RingGeometry(s2 * 0.55, s2 * 0.62, 40), pathMat); // walking track
      ring.rotation.x = -Math.PI / 2; ring.position.set(cx, 0.19, cz); ring.receiveShadow = true; scene.add(ring);
      const hh = clamp(3 * k, 0.25, 1), ht = clamp(2 * k, 0.15, 0.6);
      [[0, -s2, s2 * 2, ht], [0, s2, s2 * 2, ht], [-s2, 0, ht, s2 * 2], [s2, 0, ht, s2 * 2]].forEach(([dx, dz, w, d]) => {
        const hg = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), hedgeMat); hg.position.set(cx + dx, hh / 2 + 0.18, cz + dz); hg.castShadow = true; scene.add(hg);
      });
      const rr = rng(97 + n * 31), th = clamp(22 * k, 1.2, 8), nT = Math.min(16, Math.max(3, Math.round((s2 * s2) / (th * th) * 1.2)));
      for (let i = 0; i < nT; i++) { const a = rr() * Math.PI * 2, rad = s2 * (0.72 + rr() * 0.18); parkTrees.push({ x: cx + Math.cos(a) * rad, z: cz + Math.sin(a) * rad, h: th }); }
      const sq = parkSqft(it);
      const tag = label(`Park · ${it.unit === 'CENT' ? `${Number(it.area).toLocaleString('en-IN')} cents` : `${Math.round(sq).toLocaleString('en-IN')} sq.ft`}`, { bg: '#2f6b2a', fg: '#fff', h: 0.036 });
      tag.position.set(cx, Math.max(3, th * 1.3), cz); scene.add(tag);
    });
    addTrees(scene, parkTrees, 4242);
    const waterMat = new THREE.MeshStandardMaterial({ color: '#3d7fb0', roughness: 0.25, metalness: 0.1 });
    const edgeMat = new THREE.MeshStandardMaterial({ color: '#b9b7ad', roughness: 0.9 });
    items.filter(it => it.type === 'drain').forEach(it => {
      const b = itemBox(it, sideFt), cx = W(it.x), cz = W(it.z), hw = clamp(1.5 * k, 0.12, 0.8);
      const hx = (b.w * S) / 2, hz = (b.h * S) / 2;
      if (hx + hz < 0.1) return;
      const v = it.dir === 'v';
      flat(cx - (v ? hw : hx), cx + (v ? hw : hx), cz - (v ? hz : hw), cz + (v ? hz : hw), 0.185, waterMat);
      const eh = clamp(0.8 * k, 0.06, 0.3), ew = hw * 0.35;
      [-1, 1].forEach(sd => {
        const e = new THREE.Mesh(new THREE.BoxGeometry(v ? ew : hx * 2, eh, v ? hz * 2 : ew), edgeMat);
        e.position.set(cx + (v ? sd * (hw + ew / 2) : 0), eh / 2 + 0.12, cz + (v ? 0 : sd * (hw + ew / 2))); e.receiveShadow = true; scene.add(e);
      });
    });
    const lights = items.filter(it => it.type === 'light');
    if (lights.length) {
      const lh = clamp(25 * k, 1.5, 7), pr = clamp(0.25 * k, 0.04, 0.15);
      const poleGeo = new THREE.CylinderGeometry(pr * 0.7, pr, lh, 6); poleGeo.translate(0, lh / 2, 0);
      const armGeo = new THREE.BoxGeometry(lh * 0.22, pr * 0.8, pr * 0.8); armGeo.translate(lh * 0.11, lh, 0);
      const lampGeo = new THREE.SphereGeometry(pr * 2.4, 10, 8); lampGeo.translate(lh * 0.2, lh - pr * 1.2, 0);
      const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: '#4a4f55', metalness: 0.6, roughness: 0.4 }), lights.length);
      const arms = new THREE.InstancedMesh(armGeo, new THREE.MeshStandardMaterial({ color: '#4a4f55', metalness: 0.6, roughness: 0.4 }), lights.length);
      const lamps = new THREE.InstancedMesh(lampGeo, new THREE.MeshStandardMaterial({ color: '#fff3c4', emissive: '#ffd23f', emissiveIntensity: 1.6 }), lights.length);
      const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
      lights.forEach((it, i) => {
        qq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ((i % 2) ? Math.PI : 0));
        m4.compose(new THREE.Vector3(W(it.x), 0.1, W(it.z)), qq, one);
        poles.setMatrixAt(i, m4); arms.setMatrixAt(i, m4); lamps.setMatrixAt(i, m4);
      });
      [poles, arms].forEach(o => { o.castShadow = true; scene.add(o); });
      scene.add(lamps);
    }

    const freeBox = free && free.x1 - free.x0 > 0.01 && free.z1 - free.z0 > 0.01
      ? { x0: W(free.x0), x1: W(free.x1), z0: W(free.z0), z1: W(free.z1) } : null;

    // Compound wall on all four sides, an access road along each side that touches one, and the gate on the first of S, E, W, N.
    // Each side is built as if it were the south side, in a group turned to face its direction.
    const sides = new Set(roadSides.length ? roadSides : ['S']); // not entered: assume a road on the south
    if (entrance) sides.add(entrance); // the main entrance always has a road
    const gateSide = entrance || ['S', 'E', 'W', 'N'].find(x => sides.has(x));
    // each side's frame: turned to face outward and moved so its wall is at z = +S/2, centred on x = 0; L = the wall's length.
    // ra / rb: see shapeEdges (its corner a is at the frame's +x end)
    const frame = Object.fromEntries(shape
      ? shape.edges.map(e => [e.key, { L: e.len * S, rot: Math.atan2(e.nx, e.nz), x: e.mid.x * S - e.nx * S / 2, z: e.mid.z * S - e.nz * S / 2, ra: e.ra, rb: e.rb }])
      : [['S', 0], ['E', Math.PI / 2], ['N', Math.PI], ['W', -Math.PI / 2]].map(([key, rot]) => [key, { L: S, rot, x: 0, z: 0, ra: 0, rb: 0 }]));
    // world (x, z) → that side's own frame, and back
    const toLocal = (side, x, z) => { const f = frame[side], c = Math.cos(f.rot), s = Math.sin(f.rot), dx = x - f.x, dz = z - f.z; return [dx * c - dz * s, dx * s + dz * c]; };
    const toWorld = (side, x, z) => { const f = frame[side], c = Math.cos(f.rot), s = Math.sin(f.rot); return [f.x + x * c + z * s, f.z - x * s + z * c]; };
    // how far a side's road runs either way at depth z: past the terrain's edge, or up to the next road at an inward corner
    const roadEnds = (side, z) => { const f = frame[side], d = z - S / 2; return [f.rb ? -f.L / 2 + d * f.rb : -B * 2, f.ra ? f.L / 2 - d * f.ra : B * 2]; };
    const nearRoad = (side, x, z, m) => { const [lx, lz] = toLocal(side, x, z), [lo, hi] = roadEnds(side, lz); return Math.abs(lz - ROAD_Z) < m && lx > lo && lx < hi; };
    const freeLand = shape?.layouts ? shape.free?.map(p => [p.x * S, p.z * S]) : outline; // where the trees inside the land go
    /** Is (x, z) in the land (or a part of it), at least m inside its boundary (m < 0: or up to -m outside it)? */
    const inLand = (x, z, m, poly = outline) => {
      let odd = false, dist = Infinity;
      poly.forEach(([ax, az], i) => {
        const [bx, bz] = poly[(i + 1) % poly.length], dx = bx - ax, dz = bz - az;
        if ((az > z) !== (bz > z) && x < ax + ((z - az) / dz) * dx) odd = !odd;
        const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        dist = Math.min(dist, Math.hypot(x - ax - t * dx, z - az - t * dz));
      });
      return (odd ? dist : -dist) > m;
    };
    const wallH = clamp(5 * k, 0.9, 4), wallT = clamp(0.75 * k, 0.35, 1.2);
    const wallMat = new THREE.MeshStandardMaterial({ color: '#d9d3c7', roughness: 0.95 });
    const capMat = new THREE.MeshStandardMaterial({ color: '#b5aa96', roughness: 0.9 });
    const gateMat = new THREE.MeshStandardMaterial({ color: '#2b2f33', metalness: 0.7, roughness: 0.4 });
    const dashMat = new THREE.MeshBasicMaterial({ color: '#f2f2e8' });
    const arch = features?.arch ? archSize(features.arch) : null;
    const archGate = arch && archAtGate(arch); // over the main entrance, else where it was dropped on the plan
    const gate = archGate ? clamp(arch.widthFt * k, 3, frame[gateSide].L * 0.4) : Math.min(frame[gateSide].L * (shape ? 0.3 : 0.12), clamp(24 * k, 3, 14));
    /** An arch `span` wide (scene units), centred on the origin and spanning along x: two pillars, a curved arch, a beam and a name board. */
    const makeArch = (span, text) => {
      const grp = new THREE.Group();
      const ah = clamp(arch.heightFt * k, 1.5, 60), pw = clamp(5 * k, 1, 3.5);
      const pillarMat = new THREE.MeshStandardMaterial({ color: '#c96f3b', roughness: 0.8 });
      const trimMat = new THREE.MeshStandardMaterial({ color: '#8c3b1e', roughness: 0.7 });
      const put = (m, x, y) => { m.position.set(x, y, 0); m.castShadow = true; grp.add(m); return m; };
      [-1, 1].forEach(sx => {
        put(new THREE.Mesh(new THREE.BoxGeometry(pw, ah, pw), pillarMat), sx * (span / 2 + pw / 2), ah / 2);
        put(new THREE.Mesh(new THREE.BoxGeometry(pw * 1.35, pw * 0.4, pw * 1.35), trimMat), sx * (span / 2 + pw / 2), ah + pw * 0.2);
      });
      put(new THREE.Mesh(new THREE.BoxGeometry(span + pw * 2, pw * 0.9, pw * 0.8), trimMat), 0, ah - pw * 0.45);
      const rise = Math.min(span / 2, ah * 0.3);
      const curve = put(new THREE.Mesh(new THREE.TorusGeometry(span / 2, pw * 0.22, 8, 32, Math.PI), trimMat), 0, ah - pw * 0.9 - rise);
      curve.scale.y = rise / (span / 2);
      const board = label(text, { bg: '#8c3b1e', fg: '#ffffff', h: 0.04 }); board.position.set(0, ah + pw * 1.6, 0); grp.add(board);
      return grp;
    };
    if (arch && !archGate) { // dropped elsewhere on the plan: across the road there
      const a = makeArch(clamp(arch.widthFt * k, 1, S), 'ENTRANCE ARCH');
      a.position.set(arch.x * S - S / 2, 0.1, arch.z * S - S / 2); a.rotation.y = arch.dir === 'v' ? Math.PI / 2 : 0; scene.add(a);
    }
    const pil = new THREE.BoxGeometry(wallT * 2, wallH * 1.35, wallT * 2);
    const zebraHalf = gate * 0.6;
    ['S', 'E', 'N', 'W'].forEach(side => {
      const g = new THREE.Group(); const { L, rot, x: gx, z: gz } = frame[side]; g.rotation.y = rot; g.position.set(gx, 0, gz); scene.add(g);
      const add = m => { g.add(m); return m; };
      const isGate = side === gateSide;
      const segs = isGate
        ? [[-(L / 2 + gate / 2) / 2, L / 2 - gate / 2 + wallT / 2], [(L / 2 + gate / 2) / 2, L / 2 - gate / 2 + wallT / 2]]
        : [[0, L + wallT]];
      segs.forEach(([x, w]) => {
        const m = add(new THREE.Mesh(new THREE.BoxGeometry(w, wallH, wallT), wallMat)); m.position.set(x, wallH / 2, S / 2); m.castShadow = m.receiveShadow = true;
        const cap = add(new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, wallH * 0.08, wallT * 1.4), capMat)); cap.position.set(x, wallH, S / 2); cap.castShadow = true;
      });
      [-L / 2, ...(isGate ? [-gate / 2, gate / 2] : [])].forEach(x => { // a corner pillar per side (its left end) and the gate pillars
        const m = add(new THREE.Mesh(pil, capMat)); m.position.set(x, wallH * 0.675, S / 2); m.castShadow = true;
      });
      if (isGate) {
        const bars = Math.max(4, Math.round(gate / 0.8));
        for (let i = 1; i < bars; i++) {
          const b = add(new THREE.Mesh(new THREE.BoxGeometry(0.08, wallH * 0.95, 0.08), gateMat)); b.position.set(-gate / 2 + (gate / bars) * i, wallH * 0.5, S / 2); b.castShadow = true;
        }
        const rail = add(new THREE.Mesh(new THREE.BoxGeometry(gate, 0.12, 0.1), gateMat)); rail.position.set(0, wallH * 0.9, S / 2);
        if (archGate) { const a = makeArch(gate, 'MAIN ENTRANCE'); a.position.z = S / 2 + wallT * 2.5; add(a); } // the entrance arch, just outside the gate
        const drive = add(new THREE.Mesh(new THREE.PlaneGeometry(gate * 0.9, ROAD_Z - S / 2 - 4), asphalt));
        drive.rotation.x = -Math.PI / 2; drive.position.set(0, 0.06, (S / 2 + ROAD_Z - 4) / 2); drive.receiveShadow = true;
      }
      if (!sides.has(side)) return;
      if (shape) { // the road follows the side's own direction, cut off at the terrain's edge
        const [i0, i1] = roadEnds(side, ROAD_Z - 4.5), [o0, o1] = roadEnds(side, ROAD_Z + 4.5);
        let poly = [[i0, ROAD_Z - 4.5], [i1, ROAD_Z - 4.5], [o1, ROAD_Z + 4.5], [o0, ROAD_Z + 4.5]].map(([x, z]) => toWorld(side, x, z));
        [[0, 1], [0, -1], [1, 1], [1, -1]].forEach(([ax, sg]) => { // keep what is within ±B/2 on each axis
          const over = q => q[ax] * sg - B / 2;
          poly = poly.flatMap((q, i) => {
            const n = poly[(i + 1) % poly.length], a = over(q), b = over(n), t = a / (a - b);
            return [...(a <= 0 ? [q] : []), ...((a < 0 && b > 0) || (a > 0 && b < 0) ? [[q[0] + (n[0] - q[0]) * t, q[1] + (n[1] - q[1]) * t]] : [])];
          });
        });
        if (poly.length > 2) {
          const road = new THREE.Mesh(polyGeo(poly, (x, z) => { const [lx, lz] = toLocal(side, x, z); return [lx / B, (lz - ROAD_Z) / 9 + 0.5]; }), asphalt);
          road.rotation.x = -Math.PI / 2; road.position.y = 0.05; road.receiveShadow = true; scene.add(road);
        }
      } else {
        const road = add(new THREE.Mesh(new THREE.PlaneGeometry(B, 9), asphalt));
        road.rotation.x = -Math.PI / 2; road.position.set(0, 0.05, ROAD_Z); road.receiveShadow = true;
      }
      const reach = shape ? B : B / 2; // a slanted road can run on further than the terrain is wide
      const [d0, d1] = roadEnds(side, ROAD_Z);
      for (let x = -reach + 2; x < reach - 2; x += 6) {
        if (shape) {
          const [wx, wz] = toWorld(side, x + 1.5, ROAD_Z);
          if (x < d0 || x + 3 > d1 || Math.max(Math.abs(wx), Math.abs(wz)) > B / 2 - 2 || [...sides].some(o => o !== side && nearRoad(o, wx, wz, 6))) continue;
        } else if (Math.abs(x + 1.5) > ROAD_Z - 6 && Math.abs(x + 1.5) < ROAD_Z + 6) continue; // where a road on the next side crosses
        if (isGate && Math.abs(x + 1.5) < zebraHalf + 2) continue;
        const d = add(new THREE.Mesh(new THREE.PlaneGeometry(3, 0.35), dashMat)); d.rotation.x = -Math.PI / 2; d.position.set(x + 1.5, 0.08, ROAD_Z);
      }
      if (isGate) {
        for (let x = -zebraHalf; x <= zebraHalf; x += Math.max(0.9, zebraHalf / 4)) {
          const bar = add(new THREE.Mesh(new THREE.PlaneGeometry(Math.max(0.45, zebraHalf / 9), 7.5), dashMat)); bar.rotation.x = -Math.PI / 2; bar.position.set(x, 0.09, ROAD_Z);
        }
      }
    });

    // Trees: in unused land inside the plot, and around it on the terrain
    const r = rng(Math.round(sideFt * 97));
    const treeH = clamp(28 * k, 3, 11);
    const spots = [];
    const inside = Math.round(clamp(sideFt / 18, 1, 26));
    for (let i = 0; i < 600 && spots.length < inside; i++) {
      const x = -S / 2 + r() * S, z = -S / 2 + r() * S;
      if (!freeBox) break;
      const m = treeH * 0.6;
      if (shape) { if (!freeLand || !inLand(x, z, m, freeLand)) continue; }
      else if (x < freeBox.x0 + m || x > freeBox.x1 - m || z < freeBox.z0 + m || z > freeBox.z1 - m) continue;
      if (!shape && (x > S / 2 - treeH * 0.5 || z < -S / 2 + treeH * 0.5 || z > S / 2 - treeH * 0.8)) continue;
      const [gx, gz] = toLocal(gateSide, x, z);
      if (Math.abs(gx) < gate && gz > S / 2 - 12) continue; // keep the way in from the gate clear
      spots.push({ x, z, h: treeH });
    }
    for (let i = 0; i < 400 && spots.length < inside + 34; i++) {
      const x = -B / 2 + 4 + r() * (B - 8), z = -B / 2 + 4 + r() * (B - 8);
      const insidePlot = shape ? inLand(x, z, -6) : Math.abs(x) < S / 2 + 6 && Math.abs(z) < S / 2 + 6;
      const onRoad = [...sides].some(sd => nearRoad(sd, x, z, 7));
      if (insidePlot || onRoad) continue;
      spots.push({ x, z, h: clamp(treeH, 4, 9) });
    }
    addTrees(scene, spots, Math.round(sideFt));

    // Edge-length labels and a north marker
    const dim = `${Math.round(sideFt).toLocaleString('en-IN')} ft`;
    if (shape) shape.edges.forEach(e => { // every side's own length, clear of the gate
      const [x, z] = toWorld(e.key, e.key === gateSide ? -frame[e.key].L * 0.3 : 0, S / 2 + 5), l = label(e.label); l.position.set(x, wallH + 1, z); scene.add(l);
    });
    else [[0, wallH + 1, -S / 2 - 5], [-S / 2 - 5, wallH + 1, 0]].forEach(p => { const l = label(dim); l.position.set(...p); scene.add(l); });

    // Camera and controls
    const camera = new THREE.PerspectiveCamera(38, 1, 1, 30000);
    const fit = () => {
      const w = el.clientWidth, h = el.clientHeight;
      renderer.setSize(w, h, false); renderer.domElement.style.width = '100%'; renderer.domElement.style.height = `${h}px`;
      camera.aspect = w / h; camera.updateProjectionMatrix();
    };
    // plot plans: an aerial view from the entrance (south), held still so the painted numbers read; other views orbit slowly
    if (plan) camera.position.setFromSphericalCoords(150, THREE.MathUtils.degToRad(42), 0);
    else camera.position.setFromSphericalCoords(185, THREE.MathUtils.degToRad(58), THREE.MathUtils.degToRad(-30));
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, -3, 6);
    if (plan?.focus) { // centre on the highlighted plot and come closer
      const fx = plan.focus.x * S - S / 2, fz = plan.focus.z * S - S / 2;
      controls.target.set(fx, 0, fz);
      camera.position.copy(new THREE.Vector3(fx, 0, fz)).add(new THREE.Vector3().setFromSphericalCoords(70, THREE.MathUtils.degToRad(46), 0));
    }
    controls.enableDamping = true; controls.dampingFactor = 0.08;
    controls.minDistance = 40; controls.maxDistance = 520; controls.maxPolarAngle = THREE.MathUtils.degToRad(82);
    const spin = !plan && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    controls.autoRotate = spin; controls.autoRotateSpeed = 0.5;
    controls.enablePan = true; controls.screenSpacePanning = false;
    controls.update(); controls.saveState();
    const stopSpin = () => { controls.autoRotate = false; };
    controls.addEventListener('start', stopSpin);
    api.current = { reset: () => { controls.reset(); controls.autoRotate = spin; } };

    fit();
    const ro = new ResizeObserver(fit); ro.observe(el);
    let visible = true;
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); io.observe(el);

    renderer.setAnimationLoop(() => {
      if (!visible) return;
      controls.update();
      onAzimuth?.(controls.getAzimuthalAngle());
      renderer.render(scene, camera);
    });

    return () => {
      renderer.setAnimationLoop(null); ro.disconnect(); io.disconnect(); controls.dispose();
      scene.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        mats.forEach(m => { Object.values(m).forEach(t => { if (t?.isTexture) t.dispose(); }); m.dispose(); });
        if (o.isLight || o.isInstancedMesh) o.dispose(); // shadow maps and instance buffers
      });
      disposables.forEach(d => d.dispose?.());
      renderer.renderLists.dispose();
    };
  }, [sideFt, JSON.stringify(areas), JSON.stringify(free), JSON.stringify(plan), roadSides.join(), entrance, JSON.stringify(features), JSON.stringify(shape)]); // eslint-disable-line react-hooks/exhaustive-deps

  // the view is closed: free the graphics context now, browsers allow only a few at a time
  useEffect(() => () => {
    if (!gl.current) return;
    const { renderer, lost } = gl.current; gl.current = null;
    renderer.domElement.removeEventListener('webglcontextlost', lost);
    renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
  }, []);

  useEffect(() => { if (resetKey) api.current?.reset(); }, [resetKey]);

  return <div ref={host} className="land3d-canvas" style={{ height }} />;
}
