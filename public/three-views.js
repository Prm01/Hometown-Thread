/* 3D views for the shopper app, built with three.js (served from /vendor).
   product(): the product photo wrapped on a turning dress form.
   map():     a 3D model of the neighbourhood with one building per shop. */
import * as THREE from '/vendor/three.module.min.js';

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

function stage(el) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(35, 1, 0.1, 300);
  const size = () => {
    const w = el.clientWidth || 300, h = el.clientHeight || 300;
    renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(size); ro.observe(el); size();
  let raf = 0, alive = true;
  const loop = f => {
    const tick = t => { if (!alive) return; f(t); renderer.render(scene, cam); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
  };
  const dispose = () => {
    alive = false; cancelAnimationFrame(raf); ro.disconnect();
    scene.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) [].concat(o.material).forEach(m => { if (m.map) m.map.dispose(); m.dispose(); });
    });
    renderer.dispose(); renderer.domElement.remove();
  };
  return { renderer, scene, cam, loop, dispose };
}

// drag to turn, wheel or pinch to zoom; reports a tap (no movement) to onTap
function orbit(el, o, onTap) {
  const pts = new Map(); let start = null, pinch = 0;
  el.addEventListener('pointerdown', e => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    el.setPointerCapture(e.pointerId);
    start = { x: e.clientX, y: e.clientY, yaw: o.yaw, pitch: o.pitch, moved: 0 };
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
    o.touched = performance.now();
  });
  el.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId) || !start) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      const [a, b] = [...pts.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) o.dist = Math.max(o.minD, Math.min(o.maxD, o.dist * pinch / d)); pinch = d; start.moved = 99; return;
    }
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    start.moved = Math.max(start.moved, Math.abs(dx) + Math.abs(dy));
    o.yaw = start.yaw - dx * 0.008;
    o.pitch = Math.max(o.minP, Math.min(o.maxP, start.pitch + dy * 0.005));
    o.touched = performance.now();
  });
  const up = e => {
    if (start && start.moved < 6 && pts.size === 1 && onTap) onTap(e);
    pts.delete(e.pointerId); if (!pts.size) start = null; pinch = 0;
  };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', e => {
    e.preventDefault();
    o.dist = Math.max(o.minD, Math.min(o.maxD, o.dist * (1 + Math.sign(e.deltaY) * 0.08)));
  }, { passive: false });
}
const place = (cam, o) => {
  cam.position.set(
    o.target.x + o.dist * Math.cos(o.pitch) * Math.sin(o.yaw),
    o.target.y + o.dist * Math.sin(o.pitch),
    o.target.z + o.dist * Math.cos(o.pitch) * Math.cos(o.yaw));
  cam.lookAt(o.target);
};
function softShadow(r) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  gr.addColorStop(0, 'rgba(40,10,20,.35)'); gr.addColorStop(1, 'rgba(40,10,20,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(r * 2, r * 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.002; return m;
}

/* ---------------- product on a dress form ---------------- */
const FORMS = {
  // [radius, height] from the hem up to the neck
  flare: [[.64, 0], [.58, .18], [.46, .5], [.33, .85], [.24, 1.02], [.22, 1.12], [.27, 1.32], [.29, 1.48], [.23, 1.6], [.1, 1.68], [.07, 1.76]],
  drape: [[.46, 0], [.42, .3], [.36, .7], [.28, .98], [.25, 1.1], [.28, 1.3], [.3, 1.48], [.23, 1.6], [.1, 1.68], [.07, 1.76]],
  long: [[.36, 0], [.36, .25], [.33, .6], [.28, .95], [.26, 1.08], [.29, 1.3], [.32, 1.48], [.25, 1.61], [.1, 1.68], [.07, 1.76]],
  short: [[.33, .62], [.31, .8], [.28, .98], [.27, 1.1], [.3, 1.3], [.33, 1.48], [.26, 1.61], [.1, 1.68], [.07, 1.76]],
  legs: [[.3, 0], [.27, .4], [.29, .75], [.33, .95], [.31, 1.08], [.2, 1.12]]
};
const formFor = t => ({ lehenga: 'flare', dress: 'flare', frock: 'flare', saree: 'drape', kurta: 'long', sherwani: 'long', shirt: 'short', tshirt: 'short', jeans: 'legs' }[t] || 'long');

export function product(el, d) {
  const S = stage(el), { scene, cam } = S;
  scene.add(new THREE.HemisphereLight(0xfff6ee, 0x6b4a45, 1.25));
  const key = new THREE.DirectionalLight(0xffffff, 2.1); key.position.set(2.5, 3.5, 3); scene.add(key);
  const rim = new THREE.DirectionalLight(0xffd7a8, 1.1); rim.position.set(-3, 2, -2.5); scene.add(rim);

  const kind = formFor(d.type);
  const pts = FORMS[kind].map(([r, h]) => new THREE.Vector2(r, h));
  const geo = new THREE.LatheGeometry(pts, 120);
  const mat = new THREE.MeshStandardMaterial({ color: d.img ? 0xffffff : (d.col || '#a33a5a'), roughness: .82, metalness: 0, side: THREE.DoubleSide });
  if (d.img) {
    new THREE.TextureLoader().load(d.img, tex => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.MirroredRepeatWrapping;
      tex.repeat.set(2, 1); tex.offset.set(0.5, 0); // photo across the front half, mirrored across the back, no seam
      tex.anisotropy = S.renderer.capabilities.getMaxAnisotropy();
      mat.map = tex; mat.needsUpdate = true;
    });
  }
  const body = new THREE.Mesh(geo, mat); scene.add(body);
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4226, roughness: .55 });
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(.06, .07, .14, 24), wood); neck.position.y = 1.83; scene.add(neck);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(.07, 24, 16), wood); knob.position.y = 1.92; scene.add(knob);
  const lowest = FORMS[kind][0][1];
  if (lowest > 0.05) { const pole = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, lowest, 16), wood); pole.position.y = lowest / 2; scene.add(pole); }
  const base = new THREE.Mesh(new THREE.CylinderGeometry(.42, .46, .05, 48), wood); base.position.y = .025; scene.add(base);
  scene.add(softShadow(1.1));

  const o = { yaw: 0.5, pitch: .12, dist: 4.6, minD: 2.6, maxD: 7, minP: -.2, maxP: .9, target: new THREE.Vector3(0, .95, 0), touched: 0 };
  orbit(el, o);
  S.loop(() => {
    if (!reduced && performance.now() - o.touched > 1800) o.yaw += 0.006;
    place(cam, o);
  });
  return { dispose: S.dispose, update() {} };
}

/* ---------------- 3D map of the shops ---------------- */
const W = 360, H = 340, U = 20; // the 2D map's size, and map pixels per 3D unit
const at = (x, y) => new THREE.Vector3((x - W / 2) / U, 0, (y - H / 2) / U);

function groundTexture() {
  const k = 4, c = document.createElement('canvas'); c.width = W * k; c.height = H * k;
  const g = c.getContext('2d'); g.scale(k, k);
  g.fillStyle = '#efe7da'; g.fillRect(0, 0, W, H);
  // blocks of houses
  g.fillStyle = '#e6dccb';
  for (let y = 8; y < H; y += 26) for (let x = 6 + (y / 26 % 2) * 10; x < W; x += 30) g.fillRect(x, y, 22, 17);
  g.fillStyle = '#d7e6c8';
  [[250, 250, 38, 24], [62, 180, 26, 18]].forEach(([x, y, rx, ry]) => { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); g.fill(); });
  g.lineCap = 'round';
  g.strokeStyle = '#a9cbe0'; g.lineWidth = 16; g.stroke(new Path2D('M-10 118 C60 98 120 128 190 112 S300 70 370 96'));
  ['M0 210 C80 200 160 215 360 190', 'M175 0 C180 120 170 260 190 420', 'M40 40 L320 380', 'M0 300 C120 280 220 300 360 270']
    .forEach(p => { g.strokeStyle = '#d6cbbb'; g.lineWidth = 9; g.stroke(new Path2D(p)); g.strokeStyle = '#fffdf8'; g.lineWidth = 7; g.stroke(new Path2D(p)); });
  g.fillStyle = '#5f8aa6'; g.font = '700 8px Manrope, sans-serif'; g.fillText('Mula-Mutha river', 278, 84);
  g.fillStyle = '#6f855c'; g.fillText('Empress Garden', 222, 254);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function label(text, sub, col, big) {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  const f1 = `800 ${big ? 34 : 28}px Manrope, sans-serif`, f2 = '600 22px Manrope, sans-serif';
  g.font = f1; const w1 = g.measureText(text).width; g.font = f2; const w2 = sub ? g.measureText(sub).width : 0;
  c.width = Math.ceil(Math.max(w1, w2) + 36); c.height = sub ? 92 : 56;
  g.fillStyle = big ? col : '#ffffff'; g.strokeStyle = big ? '#ffffff' : col; g.lineWidth = 4;
  g.beginPath(); g.roundRect(2, 2, c.width - 4, c.height - 4, 16); g.fill(); g.stroke();
  g.fillStyle = big ? '#fff' : '#1d1418'; g.font = f1; g.textBaseline = 'top'; g.fillText(text, 18, 12);
  if (sub) { g.font = f2; g.fillStyle = big ? '#ffe7ee' : '#6f6268'; g.fillText(sub, 18, 54); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  const h = big ? 1.05 : .62; s.scale.set(h * c.width / c.height, h, 1); s.renderOrder = big ? 3 : 2; return s;
}

export function map(el, d) {
  const S = stage(el), { scene, cam } = S;
  scene.add(new THREE.HemisphereLight(0xfffaf2, 0x8b7a68, 1.3));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(-6, 14, 8); scene.add(sun);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(W / U, H / U), new THREE.MeshStandardMaterial({ map: groundTexture(), roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; scene.add(ground);
  const slab = new THREE.Mesh(new THREE.BoxGeometry(W / U + .3, .5, H / U + .3), new THREE.MeshStandardMaterial({ color: 0xcdbca6, roughness: .9 }));
  slab.position.y = -.26; scene.add(slab);

  // you
  const home = at(d.home.x, d.home.y);
  const you = new THREE.Mesh(new THREE.SphereGeometry(.2, 24, 16), new THREE.MeshStandardMaterial({ color: 0x2f6fd6, emissive: 0x1a3f80, emissiveIntensity: .4 }));
  you.position.copy(home).setY(.2); scene.add(you);
  const ring = new THREE.Mesh(new THREE.RingGeometry(.3, .4, 40), new THREE.MeshBasicMaterial({ color: 0x2f6fd6, transparent: true, opacity: .5, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.position.copy(home).setY(.02); scene.add(ring);
  const youTag = label('You', d.home.label || 'Deccan', '#2f6fd6', false); youTag.position.copy(home).setY(.85); scene.add(youTag);

  // shops: height shows how many items are in stock
  const shops = d.stores.map(s => {
    const h = .7 + Math.min(10, s.n) * .28, p = at(s.x, s.y);
    const g = new THREE.Group(); g.position.copy(p);
    const mat = new THREE.MeshStandardMaterial({ color: s.col, roughness: .6, emissive: 0x000000 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(.62, h, .62), mat); box.position.y = h / 2; box.userData.id = s.id;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(.7, .08, .7), new THREE.MeshStandardMaterial({ color: 0xfff6ea, roughness: .7 })); roof.position.y = h + .04;
    const win = new THREE.MeshStandardMaterial({ color: 0xffe2a8, emissive: 0xffc46b, emissiveIntensity: .35 });
    for (let y = .35; y < h - .2; y += .32) [-1, 1].forEach(sx => { const w = new THREE.Mesh(new THREE.PlaneGeometry(.12, .14), win); w.position.set(sx * .14, y, .311); g.add(w); });
    g.add(box, roof); g.add(softShadow(.75));
    const tag = label(s.short, null, s.col, false); tag.position.y = h + .55; g.add(tag);
    scene.add(g);
    return { s, g, box, mat, tag, h, p };
  });
  const pick = shops.map(x => x.box);

  // route line from you to the chosen shop
  let route = null, bigTag = null, sel = null;
  const halo = new THREE.Mesh(new THREE.RingGeometry(.5, .66, 48), new THREE.MeshBasicMaterial({ color: 0xc9a045, side: THREE.DoubleSide, transparent: true, opacity: .9 }));
  halo.rotation.x = -Math.PI / 2; scene.add(halo);
  function select(id) {
    if (sel === id) return; sel = id;
    shops.forEach(x => { const on = x.s.id === id; x.mat.emissive.set(on ? 0x553300 : 0x000000); x.tag.visible = !on; });
    if (route) { scene.remove(route); route.geometry.dispose(); route = null; }
    if (bigTag) { scene.remove(bigTag); bigTag.material.map.dispose(); bigTag.material.dispose(); bigTag = null; }
    const x = shops.find(v => v.s.id === id); if (!x) { halo.visible = false; return; }
    halo.visible = true; halo.position.copy(x.p).setY(.03);
    const mid = home.clone().lerp(x.p, .5).setY(1.4 + home.distanceTo(x.p) * .12);
    const curve = new THREE.QuadraticBezierCurve3(home.clone().setY(.2), mid, x.p.clone().setY(x.h + .1));
    route = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(50)), new THREE.LineDashedMaterial({ color: 0x7b1535, dashSize: .18, gapSize: .1 }));
    route.computeLineDistances(); scene.add(route);
    bigTag = label(x.s.name, x.s.km + ' km · ' + x.s.n + ' items', x.s.col, true); bigTag.position.copy(x.p).setY(x.h + .9); scene.add(bigTag);
  }
  select(d.sel);

  const o = { yaw: .25, pitch: .9, dist: 27, minD: 7, maxD: 34, minP: .25, maxP: 1.35, target: new THREE.Vector3(0, 0, .6), touched: 0 };
  const ray = new THREE.Raycaster(), v2 = new THREE.Vector2();
  orbit(el, o, e => {
    const r = el.getBoundingClientRect();
    v2.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(v2, cam);
    const hit = ray.intersectObjects(pick)[0];
    if (hit && d.onPick) d.onPick(hit.object.userData.id);
  });
  el.addEventListener('pointermove', e => {
    const r = el.getBoundingClientRect();
    v2.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(v2, cam); el.style.cursor = ray.intersectObjects(pick).length ? 'pointer' : '';
  });
  const t0 = performance.now();
  S.loop(t => {
    const k = (t - t0) / 1000;
    if (!reduced) {
      if (performance.now() - o.touched > 4000) o.yaw += .0012;
      ring.scale.setScalar(1 + (k % 1.6) * .8); ring.material.opacity = .55 * (1 - (k % 1.6) / 1.6);
      halo.rotation.z = k * .6;
    }
    place(cam, o);
  });
  return { dispose: S.dispose, update(nd) { if (nd && nd.sel) select(nd.sel); } };
}
