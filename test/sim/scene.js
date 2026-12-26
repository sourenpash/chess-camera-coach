// A rendered chess table to test the tracker against: real perspective,
// shadows, hands, sensor noise and a phone that is not perfectly still.
import * as THREE from 'three';

export function rng(seed) {
  let s = seed >>> 0;
  return () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Sensor grain, drawn once and replayed from random offsets.
const GRAIN = (() => { const r = rng(99), g = new Float32Array(1 << 19); for (let i = 0; i < g.length; i++) g[i] = (r() + r() + r() - 1.5) * 2; return g; })();

const OUTLINE = {
  p: [[0.27, 0], [0.27, 0.07], [0.2, 0.13], [0.11, 0.3], [0.1, 0.45], [0.17, 0.49], [0.1, 0.53], [0.15, 0.62], [0.16, 0.7], [0.1, 0.8], [0, 0.82]],
  r: [[0.31, 0], [0.31, 0.1], [0.23, 0.17], [0.19, 0.55], [0.25, 0.65], [0.25, 0.86], [0.17, 0.86], [0.17, 0.78], [0, 0.78]],
  n: [[0.31, 0], [0.31, 0.1], [0.23, 0.17], [0.2, 0.32], [0, 0.34]],
  b: [[0.3, 0], [0.3, 0.1], [0.21, 0.17], [0.11, 0.5], [0.12, 0.72], [0.19, 0.76], [0.12, 0.8], [0.17, 0.95], [0.09, 1.1], [0.05, 1.16], [0, 1.2]],
  q: [[0.34, 0], [0.34, 0.11], [0.25, 0.19], [0.13, 0.6], [0.14, 0.95], [0.21, 1.0], [0.15, 1.05], [0.23, 1.32], [0.12, 1.33], [0.06, 1.42], [0, 1.45]],
  k: [[0.35, 0], [0.35, 0.12], [0.26, 0.2], [0.14, 0.65], [0.15, 1.08], [0.23, 1.13], [0.16, 1.18], [0.21, 1.4], [0.1, 1.46], [0, 1.47]],
};

export const SETS = {
  vinyl: { light: '#e9e2c4', dark: '#2f6b46', white: '#eadfbd', black: '#1d1b1a', table: '#a98e6d', frame: '#e9e2c4', gloss: 0.35 },
  wood: { light: '#d9b98a', dark: '#8a5432', white: '#d8b27a', black: '#4a2413', table: '#6b5a49', frame: '#5a3018', gloss: 0.5 },
  plastic: { light: '#f1f1ee', dark: '#3a3a3c', white: '#f6f4ee', black: '#141416', table: '#4c5a66', frame: '#222222', gloss: 0.7 },
  redebony: { light: '#e8cfa0', dark: '#7b4a2a', white: '#e6cf9c', black: '#1e1512', table: '#cfcac2', frame: '#7b4a2a', gloss: 0.6 },
};

function boardTexture(set, rand) {
  const c = document.createElement('canvas'); c.width = c.height = 1024;
  const g = c.getContext('2d'), m = 1024 * (0.5 / 9), q = (1024 - 2 * m) / 8;
  g.fillStyle = set.frame; g.fillRect(0, 0, 1024, 1024);
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    g.fillStyle = (r + f) % 2 ? set.dark : set.light;
    g.fillRect(m + f * q, m + r * q, q + 0.5, q + 0.5);
    g.globalAlpha = 0.05;                                 // grain
    for (let k = 0; k < 10; k++) { g.fillStyle = rand() < 0.5 ? '#000' : '#fff'; g.fillRect(m + f * q, m + r * q + rand() * q, q, 1 + rand() * 4); }
    g.globalAlpha = 1;
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export class Table {
  constructor(opts) {
    this.o = { width: 800, height: 600, set: 'vinyl', elevation: 50, azimuth: 0, distance: 13, fov: 48, light: [4, 9, 3], warm: 0, noise: 4, scale: 1, wobble: 0, offCentre: 0.08, exposure: 0, seed: 1, ...opts };
    const o = this.o;
    this.rand = rng(o.seed);
    const set = SETS[o.set];
    this.renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
    this.renderer.setSize(o.width, o.height, false);
    this.renderer.shadowMap.enabled = true;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#55504a');
    this.camera = new THREE.PerspectiveCamera(o.fov, o.width / o.height, 0.1, 100);
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#8a7a6a', 1.3));
    const sun = new THREE.DirectionalLight(o.warm ? '#ffdcb0' : '#ffffff', 2.1);
    sun.position.set(...o.light); sun.castShadow = true;
    sun.shadow.mapSize.set(768, 768); sun.shadow.radius = 5;
    Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
    this.scene.add(sun);
    if (o.lamp) { const l = new THREE.PointLight('#ffe0b0', 60); l.position.set(...o.lamp); this.scene.add(l); }
    const table = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshLambertMaterial({ color: set.table }));
    table.rotation.x = -Math.PI / 2; table.position.y = -0.12; table.receiveShadow = true; this.scene.add(table);
    const board = new THREE.Mesh(new THREE.BoxGeometry(9, 0.1, 9), [1, 1, 0, 1, 1, 1].map((x) => x
      ? new THREE.MeshStandardMaterial({ color: set.frame }) : new THREE.MeshStandardMaterial({ map: boardTexture(set, this.rand), roughness: 1 - set.gloss * 0.6 })));
    board.position.y = -0.05; board.receiveShadow = true; this.scene.add(board);
    this.mats = {
      w: new THREE.MeshStandardMaterial({ color: set.white, roughness: 1 - set.gloss }),
      b: new THREE.MeshStandardMaterial({ color: set.black, roughness: 1 - set.gloss }),
    };
    this.pieces = new Map();
    this.graves = { w: 0, b: 0 };
    this.hand = this.#makeHand(); this.scene.add(this.hand); this.hand.visible = false;
    this.canvas = document.createElement('canvas'); this.canvas.width = o.width; this.canvas.height = o.height;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.t = 0; this.bump = { az: 0, el: 0, x: 0, y: 0 };
  }

  #makeHand() {
    const g = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: this.o.skin || '#c98f6b', roughness: 0.8 }), sleeve = new THREE.MeshStandardMaterial({ color: this.o.sleeve || '#34465e', roughness: 1 });
    const add = (geo, mat, p, r) => { const m = new THREE.Mesh(geo, mat); m.position.set(...p); if (r) m.rotation.set(...r); m.castShadow = true; g.add(m); };
    add(new THREE.SphereGeometry(0.75, 16, 12), skin, [0, 1.9, 0.9]);
    add(new THREE.CapsuleGeometry(0.17, 0.8, 4, 8), skin, [-0.15, 1.5, 0.25], [0.6, 0, 0]);
    add(new THREE.CapsuleGeometry(0.17, 0.8, 4, 8), skin, [0.2, 1.5, 0.3], [0.6, 0, 0]);
    add(new THREE.CapsuleGeometry(0.45, 3, 4, 12), skin, [0, 2.4, 3.0], [1.35, 0, 0]);
    add(new THREE.CapsuleGeometry(0.75, 9, 4, 12), sleeve, [0, 3.4, 8.8], [1.4, 0, 0]);
    return g;
  }

  #mesh(color, type) {
    const g = new THREE.Group(), mat = this.mats[color];
    const body = new THREE.Mesh(new THREE.LatheGeometry(OUTLINE[type].map(([r, y]) => new THREE.Vector2(r, y)), 24), mat);
    body.castShadow = body.receiveShadow = true; g.add(body);
    if (type === 'n') {
      const s = new THREE.Shape([[-0.2, 0.3], [0.17, 0.3], [0.2, 0.7], [0.06, 1.05], [-0.06, 1.08], [-0.3, 0.8], [-0.27, 0.68], [-0.06, 0.7]].map(([x, y]) => new THREE.Vector2(x, y)));
      const head = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.16, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 2 }), mat);
      head.position.z = -0.08; head.castShadow = true; g.add(head);
    }
    if (type === 'k') for (const [w, h, y] of [[0.05, 0.22, 1.57], [0.16, 0.05, 1.6]]) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), mat); c.position.y = y; g.add(c);
    }
    g.scale.setScalar(this.o.scale);
    g.rotation.y = this.rand() * 6.28;
    return g;
  }

  // Square centres: a1 is at x=-3.5, z=+3.5, so white sits on the +z side.
  #place(mesh, sq) {
    const j = () => (this.rand() - 0.5) * 2 * this.o.offCentre;
    mesh.position.set((sq % 8) - 3.5 + j(), 0, 3.5 - (sq >> 3) + j());
  }

  setPosition(pos) {
    for (const m of this.pieces.values()) this.scene.remove(m);
    this.pieces.clear();
    pos.forEach((p, sq) => { if (p) this.#put(sq, p); });
  }

  #put(sq, code) {
    const m = this.#mesh(code <= 6 ? 'w' : 'b', 'pnbrqk'[(code - 1) % 6]);
    m.userData.color = code <= 6 ? 'w' : 'b';
    this.#place(m, sq); this.scene.add(m); this.pieces.set(sq, m);
  }

  /** The instant result of a move, given [square, piece] changes. */
  apply(changes) {
    const [from, to] = [changes[0][0], changes[1][0]];
    const mover = this.pieces.get(from), type = changes[1][1];
    for (const [sq, p] of changes) {
      const m = this.pieces.get(sq);
      if (!m) continue;
      this.pieces.delete(sq);
      const gone = (sq === to && p) || (sq !== from && !p && !changes.some(([s, q]) => q && s !== to && Math.abs(s - sq) <= 3 && s >> 3 === sq >> 3));
      if (gone) this.#bury(m); else if (m !== mover) this.scene.remove(m);
    }
    this.scene.remove(mover);
    for (const [sq, p] of changes) if (p) this.#put(sq, p);
    this.lastMoved = to; void type;
  }

  #bury(m) {
    const c = m.userData.color, n = this.graves[c]++;
    m.position.set((c === 'w' ? -1 : 1) * (5.3 + 0.8 * (n >> 3)), -0.1, (c === 'w' ? -1 : 1) * (3.5 - (n % 8) * 0.8));
  }

  /** Put the hand over a square, reaching from white's or black's side. */
  handAt(sq, color, lift = 0) {
    if (sq === null) { this.hand.visible = false; return; }
    this.hand.visible = true;
    const s = color === 'w' ? 1 : -1;
    this.hand.position.set((sq % 8) - 3.5, lift, 3.5 - (sq >> 3));
    this.hand.rotation.y = (s === 1 ? 0 : Math.PI) + (this.o.handAngle ?? 0.35);
  }

  #aim() {
    const o = this.o, w = o.wobble, t = this.t;
    const az = ((o.azimuth + this.bump.az + w * 0.35 * Math.sin(t * 1.9 + 1)) * Math.PI) / 180;
    const el = ((o.elevation + this.bump.el + w * 0.3 * Math.sin(t * 1.3)) * Math.PI) / 180;
    const x = w * 0.05 * Math.sin(t * 2.3) + this.bump.x, z = w * 0.05 * Math.cos(t * 1.7) + this.bump.y;
    this.camera.position.set(o.distance * Math.cos(el) * Math.sin(az) + x, o.distance * Math.sin(el), o.distance * Math.cos(el) * Math.cos(az) + z);
    this.camera.lookAt(x, 0, z + (o.lookZ || 0));
    this.camera.updateMatrixWorld();
  }

  /** True board corners in the picture: a1, h1, h8, a8. */
  corners() {
    this.#aim();
    return [[-4, 4], [4, 4], [4, -4], [-4, -4]].map(([x, z]) => {
      const v = new THREE.Vector3(x, 0, z).project(this.camera);
      return [((v.x + 1) / 2) * this.o.width, ((1 - v.y) / 2) * this.o.height];
    });
  }

  /** Render one camera frame as RGBA pixels, dt seconds after the last. */
  frame(dt = 0.1) {
    this.t += dt;
    this.#aim();
    this.renderer.render(this.scene, this.camera);
    this.ctx.filter = `blur(${this.o.blur ?? 0.6}px)`;
    this.ctx.drawImage(this.renderer.domElement, 0, 0);
    this.ctx.filter = 'none';
    const img = this.ctx.getImageData(0, 0, this.o.width, this.o.height), d = img.data;
    const gain = (this.o.dimmer ?? 1) * (1 + this.o.exposure * ((this.hand.visible ? 0.6 : 0) + 0.4 * Math.sin(this.t * 0.35)));
    const n = this.o.noise, G = GRAIN, len = G.length - 4;
    for (let i = 0, k = (this.rand() * len) | 0; i < d.length; i += 4) {
      if ((k += 3) >= len) k = (this.rand() * 997) | 0;
      const y = G[k] * n;
      d[i] = d[i] * gain + y + G[k + 1] * n * 0.5; d[i + 1] = d[i + 1] * gain + y; d[i + 2] = d[i + 2] * gain + y + G[k + 2] * n * 0.5;
    }
    this.ctx.putImageData(img, 0, 0);
    return img;
  }

  dispose() { this.renderer.dispose(); this.renderer.forceContextLoss(); }
}
