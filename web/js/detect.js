// Finds a chessboard in a picture.
//
// Where four squares meet, brightness forms a saddle: dark-light-dark-light
// around the point. We find those points, grow a regular lattice through them,
// then slide an 8x8 window over the lattice to decide which part is the board.

import { fitHomography, project, homographyFromCorners, isUsableQuad } from './geometry.js';

/** Grey picture, box-averaged down so its long side is at most maxSide. */
export function toGray(frame, maxSide = 640) {
  const { data, width: W, height: H } = frame;
  const k = Math.max(1, Math.max(W, H) / maxSide);
  const w = Math.floor(W / k), h = Math.floor(H / k);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * k), y1 = Math.max(y0 + 1, Math.floor((y + 1) * k));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * k), x1 = Math.max(x0 + 1, Math.floor((x + 1) * k));
      let s = 0, n = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * W + xx) * 4;
          s += data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
          n++;
        }
      out[y * w + x] = s / n;
    }
  }
  stretch(out);
  return { g: out, w, h, k };
}

/** Spread a dim or washed-out picture over the full brightness range. */
function stretch(g) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.length; i++) hist[g[i] | 0]++;
  const at = (share) => { let n = share * g.length, v = 0; while (v < 255 && (n -= hist[v]) > 0) v++; return v; };
  const lo = at(0.02), hi = at(0.98), gain = Math.min(4, 230 / Math.max(20, hi - lo));
  if (gain > 1.05) for (let i = 0; i < g.length; i++) g[i] = (g[i] - lo) * gain;
}

function blur(src, w, h, times) {
  let a = src, b = new Float32Array(w * h);
  for (let t = 0; t < times; t++) {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        b[i] = (a[x ? i - 1 : i] + 2 * a[i] + a[x < w - 1 ? i + 1 : i]) / 4;
      }
    const c = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        c[i] = (b[y ? i - w : i] + 2 * b[i] + b[y < h - 1 ? i + w : i]) / 4;
      }
    a = c;
  }
  return a;
}

function sampler(g, w, h) {
  return (x, y) => {
    x = Math.min(w - 1.001, Math.max(0, x)); y = Math.min(h - 1.001, Math.max(0, y));
    const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy, i = iy * w + ix;
    return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy;
  };
}

const RING = 24;
const RING_COS = Float32Array.from({ length: RING }, (_, i) => Math.cos((i / RING) * 2 * Math.PI));
const RING_SIN = Float32Array.from({ length: RING }, (_, i) => Math.sin((i / RING) * 2 * Math.PI));

/** Angle between two undirected lines. */
function lineGap(a, b) {
  const d = Math.abs(a - b) % Math.PI;
  return Math.min(d, Math.PI - d);
}

/** Test the ring around a point for the dark-light-dark-light pattern. */
function ringTest(at, x, y, r) {
  const v = new Float32Array(RING);
  let mean = 0;
  for (let i = 0; i < RING; i++) { v[i] = at(x + r * RING_COS[i], y + r * RING_SIN[i]); mean += v[i]; }
  mean /= RING;
  let asym = 0, dev = 0;
  const cross = [];
  for (let i = 0; i < RING; i++) {
    const a = v[i] - mean, b = v[(i + 1) % RING] - mean;
    dev += Math.abs(a);
    asym += Math.abs(v[i] - v[(i + RING / 2) % RING]);
    if ((a > 0) !== (b > 0)) cross.push(((i + a / (a - b)) / RING) * 2 * Math.PI);
  }
  if (cross.length !== 4 || dev / RING < 6 || asym > 1.1 * dev) return null;
  // Opposite edges should form straight lines through the point.
  const bend = (p, q) => Math.abs(Math.abs(p - q) - Math.PI);
  if (bend(cross[0], cross[2]) > 0.6 || bend(cross[1], cross[3]) > 0.6) return null;
  const gap = cross[1] - cross[0];
  if (gap < 0.35 || gap > Math.PI - 0.35) return null;
  const dir = (p, q) => Math.atan2(Math.sin(p) - Math.sin(q), Math.cos(p) - Math.cos(q));
  const midway = Math.round((((cross[0] + cross[1]) / 2) / (2 * Math.PI)) * RING) % RING;
  return { d1: dir(cross[0], cross[2]), d2: dir(cross[1], cross[3]), sign: v[midway] > mean ? 1 : -1, power: dev / RING };
}

/** Points where four squares appear to meet. */
export function findSaddles(gray) {
  const { w, h } = gray;
  const g = blur(gray.g, w, h, 2);
  const at = sampler(g, w, h);
  const S = new Float32Array(w * h);
  let top = 0;
  for (let y = 3; y < h - 3; y++)
    for (let x = 3; x < w - 3; x++) {
      const i = y * w + x;
      const xx = g[i - 2] - 2 * g[i] + g[i + 2];
      const yy = g[i - 2 * w] - 2 * g[i] + g[i + 2 * w];
      const xy = (g[i + 2 * w + 2] - g[i + 2 * w - 2] - g[i - 2 * w + 2] + g[i - 2 * w - 2]) / 4;
      const s = xy * xy - xx * yy;
      if (s > 0) { S[i] = s; if (s > top) top = s; }
    }
  const found = [];
  for (let y = 5; y < h - 5; y++)
    for (let x = 5; x < w - 5; x++) {
      const i = y * w + x, s = S[i];
      if (s < 25 || s < top * 0.002) continue;
      let peak = true;
      for (let dy = -3; dy <= 3 && peak; dy++)
        for (let dx = -3; dx <= 3; dx++) if (S[i + dy * w + dx] > s) { peak = false; break; }
      if (!peak) continue;
      // A real crossing looks the same at every radius; print and thin lines do not.
      const near = ringTest(at, x, y, 3.5);
      if (!near) continue;
      const far = ringTest(at, x, y, 6);
      if (far && (far.sign !== near.sign || lineGap(far.d1, near.d1) > 0.35 || lineGap(far.d2, near.d2) > 0.35)) continue;
      const t = far || near;
      // Sub-pixel position: centre of mass of the saddle response.
      let sx = 0, sy = 0, sw = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) { const v = S[i + dy * w + dx]; sx += v * dx; sy += v * dy; sw += v; }
      found.push({ x: x + sx / sw, y: y + sy / sw, s: Math.sqrt(s) * (far ? 1.5 : 0.6), firm: !!far, ...t });
    }
  found.sort((a, b) => b.s - a.s);
  return { points: found.slice(0, 260), at, S };
}

function nearestAlong(points, p, angle, maxDist) {
  let best = null, bd = Infinity;
  const c = Math.cos(angle), s = Math.sin(angle);
  for (const q of points) {
    if (q === p) continue;
    const dx = q.x - p.x, dy = q.y - p.y;
    const along = dx * c + dy * s;
    if (along < 7 || along > maxDist) continue;
    const off = Math.abs(dy * c - dx * s);
    if (off > 0.18 * along) continue;
    const cost = along + 3 * off;
    if (cost < bd) { bd = cost; best = q; }
  }
  return best;
}

const cellSize = (H, i, j) => {
  const [x, y] = project(H, i, j), [a, b] = project(H, i + 1, j), [c, d] = project(H, i, j + 1);
  return Math.min(Math.hypot(a - x, b - y), Math.hypot(c - x, d - y));
};

/** Which way round the light and dark squares lie at lattice point (i, j). */
function polarity(at, H, i, j) {
  const d = 0.22;
  const v = (a, b) => at(...project(H, i + a, j + b));
  return (v(d, d) + v(-d, -d) - v(d, -d) - v(-d, d)) * ((i + j) % 2 === 0 ? 1 : -1);
}

/** Grow a lattice from a starting cell; returns matched points and their fit. */
function growLattice(at, points, seed, right, down, diag) {
  const used = new Map([['0,0', seed], ['1,0', right], ['0,1', down], ['1,1', diag]]);
  const fit = () => {
    const src = [], dst = [];
    for (const [k, p] of used) { src.push(k.split(',').map(Number)); dst.push([p.x, p.y]); }
    return fitHomography(src, dst);
  };
  let H = fit();
  if (!H) return null;
  const sense = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => polarity(at, H, i, j));
  if (!sense.every((v) => v * sense[0] > 0)) return null;
  for (let round = 0; round < 14; round++) {
    const frontier = new Set();
    for (const k of used.keys()) {
      const [i, j] = k.split(',').map(Number);
      for (let di = -2; di <= 2; di++)
        for (let dj = -2; dj <= 2; dj++)
          if ((di || dj) && Math.abs(di) + Math.abs(dj) <= 2) {
            const key = `${i + di},${j + dj}`;
            if (!used.has(key)) frontier.add(key);
          }
    }
    const taken = new Set(used.values());
    let added = 0;
    for (const key of frontier) {
      const [i, j] = key.split(',').map(Number);
      const [x, y] = project(H, i, j);
      if (!Number.isFinite(x)) continue;
      const size = cellSize(H, i, j);
      if (!(size > 5)) continue;
      let best = null, bd = Math.max(2, size * (used.size < 9 ? 0.22 : 0.14));
      for (const q of points) {
        if (taken.has(q)) continue;
        const d = Math.hypot(q.x - x, q.y - y);
        if (d < bd) { bd = d; best = q; }
      }
      if (best && polarity(at, H, i, j) * sense[0] > 0) { used.set(key, best); taken.add(best); added++; }
    }
    const next = fit();
    if (!next) return null;
    H = next;
    // Drop points that no longer agree with the fit.
    for (const [k, p] of used) {
      const [i, j] = k.split(',').map(Number);
      const [x, y] = project(H, i, j);
      if (Math.hypot(p.x - x, p.y - y) > Math.max(2, 0.16 * cellSize(H, i, j))) { used.delete(k); added--; }
    }
    if (used.size < 4) return null;
    H = fit();
    if (!H) return null;
    if (added <= 0) break;
  }
  return { H, used };
}

/**
 * Checker evidence for the edge between two neighbouring cells: the signed
 * brightness step across it, oriented so a real board gives one sign throughout.
 */
function edgeStep(at, H, i, j, vertical) {
  let s = 0, n = 0;
  for (const t of [0.2, 0.35, 0.5, 0.65, 0.8]) {
    const [ax, ay] = vertical ? project(H, i - 0.16, j + t) : project(H, i + t, j - 0.16);
    const [bx, by] = vertical ? project(H, i + 0.16, j + t) : project(H, i + t, j + 0.16);
    s += at(ax, ay) - at(bx, by); n++;
  }
  return (s / n) * ((i + j) % 2 === 0 ? 1 : -1);
}

/** Pick the 8x8 window of the lattice that behaves like a chessboard. */
function placeWindow(at, lattice, w, h) {
  const { H, used } = lattice;
  let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
  for (const k of used.keys()) {
    const [i, j] = k.split(',').map(Number);
    i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
  }
  // The lattice may run on into lettering or pieces beyond the board; the
  // window below sorts that out as long as it is not hopeless.
  if (i1 - i0 > 16 || j1 - j0 > 16) return null;
  const lo = [i0 - 8, j0 - 8], N = 27;
  const inside = (x, y) => x > 1 && y > 1 && x < w - 2 && y < h - 2;
  const steps = [];
  const V = new Float32Array(N * N), U = new Float32Array(N * N);
  for (let a = 0; a < N; a++)
    for (let b = 0; b < N; b++) {
      const i = lo[0] + a, j = lo[1] + b;
      const den = H[6] * i + H[7] * j + H[8];
      if (!(den * H[8] > 0)) continue;
      const [x, y] = project(H, i, j), [x2, y2] = project(H, i, j + 1), [x3, y3] = project(H, i + 1, j);
      if (inside(x, y) && inside(x2, y2)) V[a * N + b] = edgeStep(at, H, i, j, true);
      if (inside(x, y) && inside(x3, y3)) U[a * N + b] = edgeStep(at, H, i, j, false);
    }
  for (const k of used.keys()) {
    const [i, j] = k.split(',').map(Number);
    const a = i - lo[0], b = j - lo[1];
    steps.push(V[a * N + b], U[a * N + b]);
  }
  steps.sort((a, b) => a - b);
  const typical = steps[steps.length >> 1];
  if (Math.abs(typical) < 4) return null;
  const evidence = (v) => Math.max(-0.6, Math.min(1, v / typical));
  const hits = new Uint8Array(N * N);
  for (const k of used.keys()) { const [i, j] = k.split(',').map(Number); hits[(i - lo[0]) * N + j - lo[1]] = 1; }

  // A grid line inside the board alternates along its whole length. A border
  // line only steps next to every other square, so score the weaker half.
  const line = (E, at0, stride) => {
    let even = 0, odd = 0;
    for (let q = 0; q < 8; q++) { const v = evidence(E[at0 + q * stride]); if (q % 2) odd += v; else even += v; }
    return { sum: even + odd, weak: 2 * Math.min(even, odd) };
  };
  let best = null;
  for (let a = 0; a <= N - 9; a++)
    for (let b = 0; b <= N - 9; b++) {
      let inner = 0;
      for (let p = 1; p < 8; p++) for (let q = 1; q < 8; q++) inner += hits[(a + p) * N + b + q];
      if (inner < 0.5 * used.size) continue;
      const corners = [[a, b], [a + 8, b], [a + 8, b + 8], [a, b + 8]].map(([p, q]) => project(H, lo[0] + p, lo[1] + q));
      if (!isUsableQuad(corners, (w * h) / 60)) continue;
      const slack = 0.015 * Math.max(w, h);
      if (corners.some(([x, y]) => x < -slack || y < -slack || x > w + slack || y > h + slack)) continue;
      let score = 0, solid = 0;
      for (let p = 0; p <= 8; p++) {
        const v = line(V, (a + p) * N + b, 1), u = line(U, a * N + b + p, N);
        const rim = p === 0 || p === 8;
        score += rim ? -0.5 * (Math.max(0, v.weak) + Math.max(0, u.weak)) : 0.5 * (v.sum + u.sum) + 0.5 * (v.weak + u.weak);
        if (!rim) solid += Math.max(0, v.sum) + Math.max(0, u.sum);
      }
      score += 0.8 * inner - 1.5 * (used.size - inner);
      if (!best || score > best.score) best = { score, corners, inner, solid: solid / 112 };
    }
  return best;
}

/**
 * Find the board. Returns { corners, confidence } with corners in the frame's
 * own pixels, in order around the board but with no idea which one is a1.
 */
export function detectBoard(frame, maxSide = 640) {
  const gray = toGray(frame, maxSide);
  const { w, h, k } = gray;
  const { points, at } = findSaddles(gray);
  if (points.length < 8) return null;
  let best = null;
  const seen = new Set();
  const maxDist = Math.max(w, h) / 4;
  for (const seed of points.filter((p) => p.firm).slice(0, 70)) {
    if (seen.has(seed)) continue;
    for (const flip of [0, Math.PI]) {
      const right = nearestAlong(points, seed, seed.d1, maxDist);
      const down = nearestAlong(points, seed, seed.d2 + flip, maxDist);
      if (!right || !down || right === down) continue;
      const ex = right.x + down.x - seed.x, ey = right.y + down.y - seed.y;
      const reach = 0.35 * Math.min(Math.hypot(right.x - seed.x, right.y - seed.y), Math.hypot(down.x - seed.x, down.y - seed.y));
      let diag = null, dd = reach;
      for (const q of points) {
        const d = Math.hypot(q.x - ex, q.y - ey);
        if (d < dd && q !== right && q !== down && q !== seed) { dd = d; diag = q; }
      }
      if (!diag) continue;
      const lattice = growLattice(at, points, seed, right, down, diag);
      if (!lattice || lattice.used.size < 8) continue;
      const placed = placeWindow(at, lattice, w, h);
      if (!placed) continue;
      if (!best || placed.score > best.score) best = { ...placed, H: lattice.H };
      if (lattice.used.size > 24) for (const p of lattice.used.values()) seen.add(p);
    }
  }
  if (!best || best.solid < 0.35) return null;
  let corners = best.corners;
  const refined = refineCorners({ points }, corners);
  if (refined) corners = refined;
  return {
    corners: corners.map(([x, y]) => [(x + 0.5) * k - 0.5, (y + 0.5) * k - 0.5]),
    confidence: Math.max(0, Math.min(1, (best.solid - 0.3) / 0.5)),
    matched: best.inner,
  };
}

/** Pull corners onto the saddle points that lie near the inner crossings. */
function refineCorners({ points }, corners) {
  let H = homographyFromCorners(corners);
  if (!H) return null;
  let count = 0;
  for (const tol of [0.16, 0.1]) {
    const src = [], dst = [];
    for (let i = 1; i < 8; i++)
      for (let j = 1; j < 8; j++) {
        const [x, y] = project(H, i, j), size = cellSize(H, i, j);
        let best = null, bd = Math.max(1.5, tol * size);
        for (const q of points) { const d = Math.hypot(q.x - x, q.y - y); if (d < bd) { bd = d; best = q; } }
        if (best) { src.push([i, j]); dst.push([best.x, best.y]); }
      }
    if (src.length < 10) return null;
    const next = fitHomography(src, dst);
    if (!next) return null;
    H = next; count = src.length;
  }
  const out = [[0, 0], [8, 0], [8, 8], [0, 8]].map(([x, y]) => project(H, x, y));
  return count >= 10 && isUsableQuad(out) ? out : null;
}

/**
 * Re-fit known corners to the squares visible now. Used to stop slow drift
 * during a game. Returns null when too few crossings are visible.
 */
export function snapCorners(frame, corners, maxSide = 800) {
  const gray = toGray(frame, maxSide);
  const { points } = findSaddles(gray);
  const out = refineCorners({ points }, corners.map(([x, y]) => [(x + 0.5) / gray.k - 0.5, (y + 0.5) / gray.k - 0.5]));
  return out && out.map(([x, y]) => [(x + 0.5) * gray.k - 0.5, (y + 0.5) * gray.k - 0.5]);
}
