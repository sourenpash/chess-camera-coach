// What the camera should see for a given position.
//
// We watch a grid of points painted on the board. Seen from an angle, a piece
// hides points on its own square and on the squares behind it. For each point
// we follow the line of sight up towards the camera and note which squares'
// pieces it would pass through. Given a position, that says whether the point
// should show bare board, a white piece or a black piece.

import { project, cameraPosition } from './geometry.js';

export const GRID = 6;                        // points per square side
export const POINTS = 64 * GRID * GRID;
export const LIGHT = 0, DARK = 1, WHITE = 2, BLACK = 3, UNSURE = 4;

// Height and widest radius per piece type, in squares: P N B R Q K.
const HEIGHT = [0.85, 1.05, 1.2, 0.9, 1.45, 1.65];
const RADIUS = [0.27, 0.31, 0.3, 0.31, 0.34, 0.35];
// Outline from foot to top: [fraction of height, fraction of widest radius].
const PROFILE = [[0, 1], [0.12, 0.95], [0.25, 0.68], [0.5, 0.52], [0.72, 0.62], [0.9, 0.6], [1, 0.3]];
const PROFILE_WIDE = { 1: 0.85, 3: 0.8 };     // knights and rooks have thicker bodies

function radiusAt(type, t) {
  let r = 0;
  for (let i = 1; i < PROFILE.length; i++) {
    if (t <= PROFILE[i][0]) {
      const [a, ra] = PROFILE[i - 1], [b, rb] = PROFILE[i];
      r = ra + ((rb - ra) * (t - a)) / (b - a);
      break;
    }
  }
  return RADIUS[type] * Math.max(r, PROFILE_WIDE[type] || 0);
}

// Per type: [height, sure radius squared, doubtful radius squared] up the piece.
// Pieces are rarely centred and sets differ, so the rim stays doubtful.
const STEPS = 14;
const SLICES = HEIGHT.map((h, t) => Array.from({ length: STEPS + 1 }, (_, s) => {
  const z = (s / STEPS) * h * 1.15, frac = z / h, r = radiusAt(t, Math.min(1, frac));
  return [z, frac <= 0.92 ? Math.max(0, r - 0.07) ** 2 : 0, (r + 0.12) ** 2];
}));

const PX = new Float32Array(POINTS), PY = new Float32Array(POINTS), OWN = new Uint8Array(POINTS);
for (let s = 0, i = 0; s < 64; s++)
  for (let b = 0; b < GRID; b++)
    for (let a = 0; a < GRID; a++, i++) {
      PX[i] = (s % 8) + (a + 0.5) / GRID;
      PY[i] = (s >> 3) + (b + 0.5) / GRID;
      OWN[i] = s;
    }
export { PX, PY, OWN };

/** Average the picture around every watched point. Fills out with RGB triples. */
export function samplePoints(frame, H, out) {
  const { data, width: W, height: Ht } = frame;
  const d = 0.25 / GRID;
  const offs = [[-d, -d], [d, -d], [-d, d], [d, d]];
  for (let i = 0; i < POINTS; i++) {
    let r = 0, g = 0, b = 0;
    for (const [ox, oy] of offs) {
      let [x, y] = project(H, PX[i] + ox, PY[i] + oy);
      x = x < 0 ? 0 : x > W - 1.01 ? W - 1.01 : x;
      y = y < 0 ? 0 : y > Ht - 1.01 ? Ht - 1.01 : y;
      const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy;
      const p = (iy * W + ix) * 4, q = p + W * 4;
      const w0 = (1 - fx) * (1 - fy), w1 = fx * (1 - fy), w2 = (1 - fx) * fy, w3 = fx * fy;
      r += data[p] * w0 + data[p + 4] * w1 + data[q] * w2 + data[q + 4] * w3;
      g += data[p + 1] * w0 + data[p + 5] * w1 + data[q + 1] * w2 + data[q + 5] * w3;
      b += data[p + 2] * w0 + data[p + 6] * w1 + data[q + 2] * w2 + data[q + 6] * w3;
    }
    out[i * 3] = r / 4; out[i * 3 + 1] = g / 4; out[i * 3 + 2] = b / 4;
  }
  return out;
}

export class SightLines {
  constructor(H, width, height) {
    this.camera = cameraPosition(H, width, height);
    const { x: cx, y: cy, z: cz } = this.camera;
    // hits[i] lists [square, sure[6], maybe[6]] with the height of each hit or -1.
    this.hits = new Array(POINTS);
    this.pointsOf = Array.from({ length: 64 }, () => []);
    // Points beyond the edge of the picture tell us nothing.
    this.inView = new Uint8Array(POINTS);
    for (let i = 0; i < POINTS; i++) {
      const [x, y] = project(H, PX[i], PY[i]);
      this.inView[i] = x >= 1 && y >= 1 && x < width - 2 && y < height - 2 ? 1 : 0;
    }
    const TOP = 1.75;
    for (let i = 0; i < POINTS; i++) {
      const list = [];
      const dx = (cx - PX[i]) / cz, dy = (cy - PY[i]) / cz;
      const reach = Math.min(4, Math.ceil(Math.hypot(dx, dy) * TOP) + 1);
      const f0 = OWN[i] % 8, r0 = OWN[i] >> 3;
      for (let r = Math.max(0, r0 - reach); r <= Math.min(7, r0 + reach); r++)
        for (let f = Math.max(0, f0 - reach); f <= Math.min(7, f0 + reach); f++) {
          const qx = f + 0.5, qy = r + 0.5;
          // Closest approach of the line of sight to the square's centre.
          const l2 = dx * dx + dy * dy;
          const zc = l2 ? Math.max(0, Math.min(TOP, ((qx - PX[i]) * dx + (qy - PY[i]) * dy) / l2)) : 0;
          const nx = PX[i] + dx * zc - qx, ny = PY[i] + dy * zc - qy;
          if (nx * nx + ny * ny > 0.3) continue;
          const sure = new Float32Array(6).fill(-1), maybe = new Float32Array(6).fill(-1);
          let any = false;
          for (let t = 0; t < 6; t++)
            for (const [z, in2, out2] of SLICES[t]) {
              const ex = PX[i] + dx * z - qx, ey = PY[i] + dy * z - qy, d2 = ex * ex + ey * ey;
              if (d2 < in2) { sure[t] = z; any = true; } else if (d2 < out2) { maybe[t] = z; any = true; }
            }
          if (any) { list.push({ sq: f + 8 * r, sure, maybe }); this.pointsOf[f + 8 * r].push(i); }
        }
      this.hits[i] = list;
    }
  }

  /** Expected label of point i. get(square) returns the piece code there. */
  label(i, get) {
    if (!this.inView[i]) return UNSURE;
    let zs = -1, zm = -1, seen = ((OWN[i] % 8) + (OWN[i] >> 3)) % 2 ? LIGHT : DARK, doubt = -1;
    for (const h of this.hits[i]) {
      const pc = get(h.sq);
      if (!pc) continue;
      const t = (pc - 1) % 6, c = pc <= 6 ? WHITE : BLACK;
      if (h.sure[t] > zs) { zs = h.sure[t]; seen = c; }
      if (h.maybe[t] > zm) { zm = h.maybe[t]; doubt = c; }
    }
    return zm > zs && doubt !== seen ? UNSURE : seen;
  }

  labels(pos, out = new Uint8Array(POINTS)) {
    const get = (s) => pos[s];
    for (let i = 0; i < POINTS; i++) out[i] = this.label(i, get);
    return out;
  }
}
